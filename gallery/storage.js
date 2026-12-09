/* =========================================================================
   MOSAIC — storage.js (데이터 어댑터)
   -------------------------------------------------------------------------
   앱(app.js)은 아래 두 네임스페이스만 사용합니다. 저장소를 바꿔도 앱은 그대로입니다.

     MosaicStore.init()                 저장소 준비
     MosaicStore.listPosts()            전체 사진 목록 (최신순)
     MosaicStore.addPost(input)         사진 1장 저장 → 저장된 레코드 반환
     MosaicStore.deletePost(id)         사진 1장 삭제
     MosaicStore.configure({mode})      'local' | 'r2' 전환
     MosaicStore.mode                   현재 어댑터 이름

     MosaicAuth.signup(id, pw)          회원가입 (+ 자동 로그인)
     MosaicAuth.login(id, pw)           로그인
     MosaicAuth.logout()                로그아웃
     MosaicAuth.currentUser()           현재 로그인 사용자 {id, displayId} | null

   ── 어댑터 2종 ───────────────────────────────────────────────────────────
   1) local  : 지금 바로 동작. 게시물 IndexedDB(Blob) → 실패 시 localStorage(dataURL),
               회원/세션 localStorage. 서버 없이 프로토타입 검수용.
   2) r2     : Cloudflare R2(이미지) + Worker/D1(메타데이터·인증)용 어댑터.
               업로드할 때 이미 만들어진 thumb/full WebP Blob 2종을 그대로 받아
               multipart로 보내고, 서버가 돌려준 공개 URL + 메타데이터를 레코드로 사용.

   ── R2 어댑터가 기대하는 Worker API 계약 ────────────────────────────────
   Base: MOSAIC_CONFIG.r2.endpoint (예: https://mosaic-api.example.workers.dev)

   POST   /posts                 multipart/form-data
          thumb : Blob(image/webp)   썸네일 (가로 ≤600)
          full  : Blob(image/webp)   고화질 (긴 변 ≤1800)
          meta  : JSON 문자열 {category,tags,text,width,height,thumbWidth,thumbHeight,
                               fullWidth,fullHeight,bytes:{original,thumb,full}}
          → 201 {post:{id,userId,displayId,avatar,category,tags,text,width,height,
                       createdAt,thumbUrl,fullUrl,bytes}}
   GET    /posts?limit=20&cursor=...   → 200 {posts:[...], nextCursor}
   DELETE /posts/:id                    → 204
   POST   /auth/signup {id,password,avatar} → 200 {token, user:{id,displayId,avatar}}
   POST   /auth/login  {id,password}       → 200 {token, user:{id,displayId,avatar}}
   PATCH  /auth/me     {avatar}            → 200 {user:{id,displayId,avatar}}
   POST   /auth/logout                     → 204
   GET    /auth/me                         → 200 {user:{id,displayId,avatar}}

   R2 오브젝트 키 규칙(권장):
     mosaic/{userId}/{postId}/thumb.webp
     mosaic/{userId}/{postId}/full.webp
   thumbUrl/fullUrl 은 R2 커스텀 도메인(또는 Worker 프록시)의 공개 URL.

   서버 연동 시 app.js는 손대지 않습니다. 아래 configure만 호출하세요.
     MosaicStore.configure({mode:'r2', r2:{endpoint:'https://...'}})
   ========================================================================= */
(function (global) {
  'use strict';

  var DB_NAME = 'mosaic-gallery';
  var DB_VERSION = 1;
  var STORE = 'posts';
  var LS_POSTS = 'mosaic.posts.v1';
  var LS_USERS = 'mosaic.users.v1';
  var LS_SESSION = 'mosaic.session.v1';
  var LS_CONFIG = 'mosaic.config.v1';
  var LS_REMOTE_SESSION = 'mosaic.remote.session.v1';
  var LS_SETTINGS = 'mosaic.settings.v1';
  var LS_RESETS = 'mosaic.resets.v1';
  var NICKNAME_LIMIT = 3;
  var CATEGORY_IDS = ['all', 'bjd', 'doll', 'plush', 'lookup', 'figure', 'mixed', 'event'];

  /* 관리자는 오직 luce0723 계정 하나뿐입니다. 가입 순서·저장된 값과 무관하게 아이디로만 판정합니다. */
  var ADMIN_ACCOUNT_ID = 'luce0723';

  function isAdminAccountId(raw) {
    return String(raw || '').trim().replace(/^@+/, '').toLowerCase() === ADMIN_ACCOUNT_ID;
  }

  function roleForId(raw) {
    return isAdminAccountId(raw) ? 'admin' : 'member';
  }

  function cleanCategory(raw) {
    var value = String(raw || 'all');
    return CATEGORY_IDS.indexOf(value) !== -1 ? value : 'all';
  }

  function cleanHandle(raw) {
    return String(raw || '').trim().replace(/^@+/, '').replace(/[^A-Za-z0-9._]/g, '').slice(0, 30);
  }

  /* ------------------------------------------------------------------ utils */
  function uid() {
    return 'p_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function toHex(buffer) {
    var bytes = new Uint8Array(buffer);
    var out = '';
    for (var i = 0; i < bytes.length; i++) out += ('0' + bytes[i].toString(16)).slice(-2);
    return out;
  }

  function blobToDataURL(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result)); };
      reader.onerror = function () { reject(reader.error || new Error('파일을 읽지 못했어요.')); };
      reader.readAsDataURL(blob);
    });
  }

  function safeParse(raw, fallback) {
    try {
      var value = JSON.parse(raw);
      return value == null ? fallback : value;
    } catch (err) {
      return fallback;
    }
  }

  function merge(base, extra) {
    var out = {};
    var key;
    for (key in base) if (Object.prototype.hasOwnProperty.call(base, key)) out[key] = base[key];
    for (key in extra) if (Object.prototype.hasOwnProperty.call(extra, key)) out[key] = extra[key];
    return out;
  }

  /* ======================================================================
     LocalAdapter — 브라우저 저장소 (지금 바로 동작)
     ====================================================================== */

  var dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!global.indexedDB) { reject(new Error('IndexedDB를 쓸 수 없어요.')); return; }
      var request = global.indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = function () {
        var db = request.result;
        if (!db.objectStoreNames.contains(STORE)) {
          var store = db.createObjectStore(STORE, { keyPath: 'id' });
          store.createIndex('createdAt', 'createdAt', { unique: false });
        }
      };
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () { reject(request.error || new Error('IndexedDB를 열지 못했어요.')); };
      request.onblocked = function () { reject(new Error('IndexedDB가 다른 탭에서 사용 중이에요.')); };
    }).catch(function (err) {
      dbPromise = null;
      throw err;
    });
    return dbPromise;
  }

  function idbGetAll() {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, 'readonly');
        var request = tx.objectStore(STORE).getAll();
        request.onsuccess = function () { resolve(request.result || []); };
        request.onerror = function () { reject(request.error); };
      });
    });
  }

  function idbKeys() {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, 'readonly');
        var request = tx.objectStore(STORE).getAllKeys();
        request.onsuccess = function () { resolve(request.result || []); };
        request.onerror = function () { reject(request.error); };
      });
    });
  }

  function idbPut(record) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(record);
        tx.oncomplete = function () { resolve(record); };
        tx.onerror = function () { reject(tx.error); };
        tx.onabort = function () { reject(tx.error); };
      });
    });
  }

  function idbDelete(id) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).delete(id);
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }

  function LocalAdapter() {
    this.kind = 'local';
    this._mode = null;
  }

  LocalAdapter.prototype._detect = function () {
    if (this._mode) return Promise.resolve(this._mode);
    var self = this;
    return openDB().then(function () {
      self._mode = 'idb';
      return self._mode;
    }).catch(function () {
      self._mode = 'ls';
      return self._mode;
    });
  };

  LocalAdapter.prototype.init = function () { return this._detect(); };

  LocalAdapter.prototype.listPosts = function () {
    return this._detect().then(function (kind) {
      if (kind === 'idb') {
        return idbGetAll().then(function (rows) {
          return rows.sort(function (a, b) { return b.createdAt - a.createdAt; });
        });
      }
      var rows = safeParse(global.localStorage.getItem(LS_POSTS), []);
      rows = Array.isArray(rows) ? rows : [];
      return rows.sort(function (a, b) { return b.createdAt - a.createdAt; });
    });
  };

  LocalAdapter.prototype.addPost = function (input) {
    return this._detect().then(function (kind) {
      var post = {
        id: uid(),
        userId: input.userId,
        accountId: input.accountId || input.userId,
        displayId: input.displayId,
        nickname: input.nickname || input.displayId,
        avatar: input.avatar || '',
        xHandle: input.xHandle || '',
        igHandle: input.igHandle || '',
        category: input.category || 'doll',
        tags: Array.isArray(input.tags) ? input.tags : [],
        text: input.text || '',
        mediaType: input.mediaType === 'video' ? 'video' : 'image',
        hidden: Boolean(input.hidden),
        width: input.width,
        height: input.height,
        thumbWidth: input.thumbWidth || input.width,
        thumbHeight: input.thumbHeight || input.height,
        thumb: input.thumb,
        full: input.full || null,
        video: input.video || null,
        thumbType: input.thumbType || 'image/webp',
        fullType: input.fullType || 'image/webp',
        videoType: input.videoType || '',
        bytes: input.bytes || {},
        createdAt: Date.now()
      };

      if (kind === 'idb') {
        return idbPut(post).then(function () { return post; });
      }

      var jobs = [blobToDataURL(post.thumb)];
      jobs.push(post.full ? blobToDataURL(post.full) : Promise.resolve(''));
      jobs.push(post.video ? blobToDataURL(post.video) : Promise.resolve(''));

      return Promise.all(jobs).then(function (urls) {
        var record = {
          id: post.id,
          userId: post.userId,
          accountId: post.accountId,
          displayId: post.displayId,
          nickname: post.nickname,
          avatar: post.avatar,
          xHandle: post.xHandle,
          igHandle: post.igHandle,
          category: post.category,
          tags: post.tags,
          text: post.text,
          mediaType: post.mediaType,
          hidden: post.hidden,
          width: post.width,
          height: post.height,
          thumbWidth: post.thumbWidth,
          thumbHeight: post.thumbHeight,
          thumbDataUrl: urls[0],
          fullDataUrl: urls[1],
          videoDataUrl: urls[2],
          thumbType: post.thumbType,
          fullType: post.fullType,
          videoType: post.videoType,
          bytes: post.bytes,
          createdAt: post.createdAt
        };
        var rows = safeParse(global.localStorage.getItem(LS_POSTS), []);
        if (!Array.isArray(rows)) rows = [];
        rows.push(record);
        try {
          global.localStorage.setItem(LS_POSTS, JSON.stringify(rows));
        } catch (err) {
          throw new Error('브라우저 저장 공간이 가득 찼어요. 오래된 사진을 정리하거나 R2 모드로 전환해 주세요.');
        }
        return record;
      });
    });
  };

  LocalAdapter.prototype.updatePost = function (id, patch) {
    return this._detect().then(function (kind) {
      if (kind === 'idb') {
        return openDB().then(function (db) {
          return new Promise(function (resolve, reject) {
            var tx = db.transaction(STORE, 'readwrite');
            var store = tx.objectStore(STORE);
            var request = store.get(id);
            request.onsuccess = function () {
              var row = request.result;
              if (!row) { reject(new Error('사진을 찾지 못했어요.')); return; }
              Object.assign(row, patch || {});
              store.put(row);
            };
            tx.oncomplete = function () { resolve(true); };
            tx.onerror = function () { reject(tx.error); };
            tx.onabort = function () { reject(tx.error); };
          });
        });
      }
      var rows = safeParse(global.localStorage.getItem(LS_POSTS), []);
      rows = Array.isArray(rows) ? rows : [];
      var found = rows.filter(function (row) { return row.id === id; })[0];
      if (!found) return Promise.reject(new Error('사진을 찾지 못했어요.'));
      Object.assign(found, patch || {});
      global.localStorage.setItem(LS_POSTS, JSON.stringify(rows));
      return true;
    });
  };

  LocalAdapter.prototype.getSettings = function () {
    var saved = safeParse(global.localStorage.getItem(LS_SETTINGS), null);
    return Promise.resolve(saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {});
  };

  LocalAdapter.prototype.saveSettings = function (patch) {
    var current = safeParse(global.localStorage.getItem(LS_SETTINGS), {});
    if (!current || typeof current !== 'object' || Array.isArray(current)) current = {};
    var next = merge(current, patch || {});
    try {
      global.localStorage.setItem(LS_SETTINGS, JSON.stringify(next));
    } catch (err) {
      return Promise.reject(new Error('설정을 저장하지 못했어요.'));
    }
    return Promise.resolve(next);
  };

  LocalAdapter.prototype.deletePost = function (id) {
    return this._detect().then(function (kind) {
      if (kind === 'idb') return idbDelete(id);
      var rows = safeParse(global.localStorage.getItem(LS_POSTS), []);
      rows = (Array.isArray(rows) ? rows : []).filter(function (row) { return row.id !== id; });
      global.localStorage.setItem(LS_POSTS, JSON.stringify(rows));
    });
  };

  /* 내 분류는 서버 계정 기준 기능이라 로컬 모드에서는 비워 둡니다. */
  LocalAdapter.prototype.listCategories = function () {
    return Promise.resolve({ categories: [], uncategorized: 0, unavailable: true });
  };
  LocalAdapter.prototype.createCategory = function () {
    return Promise.reject(new Error('내 분류는 서버 연결(R2) 상태에서만 쓸 수 있어요.'));
  };
  LocalAdapter.prototype.renameCategory = function () {
    return Promise.reject(new Error('내 분류는 서버 연결(R2) 상태에서만 쓸 수 있어요.'));
  };
  LocalAdapter.prototype.deleteCategory = function () {
    return Promise.reject(new Error('내 분류는 서버 연결(R2) 상태에서만 쓸 수 있어요.'));
  };

  /* ------------------------------------------------------------------ auth */
  var ID_RE = /^[A-Za-z0-9._-]{4,20}$/;

  function readUsers() {
    var users = safeParse(global.localStorage.getItem(LS_USERS), []);
    if (!Array.isArray(users)) return [];
    // 예전에 저장된 역할(첫 가입자 admin 등)을 아이디 기준으로 보정합니다.
    var changed = false;
    users.forEach(function (user) {
      if (!user || typeof user !== 'object') return;
      var want = roleForId(user.id);
      if (user.role !== want) {
        user.role = want;
        changed = true;
      }
    });
    if (changed) writeUsers(users);
    return users;
  }

  function writeUsers(users) {
    global.localStorage.setItem(LS_USERS, JSON.stringify(users));
  }

  function cleanHandle(raw) {
    return String(raw || '').trim().replace(/^@+/, '').replace(/[^A-Za-z0-9._]/g, '').slice(0, 30);
  }

  var EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;
  /* 빈 값은 ''(지움), 형식이 틀리면 null */
  function cleanEmail(raw) {
    var value = String(raw == null ? '' : raw).trim().toLowerCase();
    if (!value) return '';
    if (value.length > 254 || !EMAIL_RE.test(value) || value.indexOf('..') !== -1) return null;
    return value;
  }

  function maskEmail(value) {
    var email = String(value || '').trim().toLowerCase();
    var at = email.lastIndexOf('@');
    if (at < 1) return '';
    var name = email.slice(0, at);
    var stars = new Array(Math.max(2, Math.min(8, name.length - 1)) + 1).join('*');
    return name.slice(0, 1) + stars + email.slice(at);
  }

  function cleanIntro(raw) {
    return String(raw || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 30);
  }

  var LINK_KEYS = ['bluesky', 'youtube', 'tiktok', 'blog', 'postype', 'website'];

  function cleanLinkValue(raw) {
    var value = String(raw || '').trim();
    if (!value) return '';
    if (/^(javascript|data|vbscript|file):/i.test(value)) return '';
    if (!/^https?:\/\//i.test(value)) value = 'https://' + value.replace(/^\/+/, '');
    try {
      var url = new global.URL(value);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
      return url.href;
    } catch (err) { return ''; }
  }

  function cleanLinks(raw) {
    var out = {};
    LINK_KEYS.forEach(function (key) {
      if (!raw || !raw[key]) return;
      var value = cleanLinkValue(raw[key]);
      if (value) out[key] = value;
    });
    return out;
  }

  function publicUser(user) {
    var used = Math.max(0, Number(user.nicknameChangesUsed) || 0);
    return {
      id: user.id,
      displayId: user.displayId,
      nickname: user.displayId,
      avatar: user.avatar || '',
      intro: String(user.intro || '').slice(0, 30),
      role: roleForId(user.id),
      banned: Boolean(user.banned),
      suspendedUntil: Number(user.suspendedUntil) || 0,
      xHandle: user.xHandle || '',
      igHandle: user.igHandle || '',
      links: cleanLinks(user.links),
      email: user.email || '',
      emailMasked: maskEmail(user.email || ''),
      defaultCategory: cleanCategory(user.defaultCategory),
      nicknameChangesUsed: used,
      nicknameChangesLeft: Math.max(0, NICKNAME_LIMIT - used),
      deletedAt: Number(user.deletedAt) || 0,
      restoreUntil: Number(user.restoreUntil) || 0
    };
  }

  var RESTORE_DAYS = 7;
  var RESTORE_MS = RESTORE_DAYS * 24 * 60 * 60 * 1000;

  function deleteAllPostsOf(userId) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, 'readwrite');
        var store = tx.objectStore(STORE);
        var request = store.getAll();
        request.onsuccess = function () {
          (request.result || []).forEach(function (row) {
            if (row.userId === userId) store.delete(row.id);
          });
        };
        tx.oncomplete = function () { resolve(true); };
        tx.onerror = function () { reject(tx.error); };
        tx.onabort = function () { reject(tx.error); };
      });
    }).catch(function () {
      var rows = safeParse(global.localStorage.getItem(LS_POSTS), []);
      rows = (Array.isArray(rows) ? rows : []).filter(function (row) { return row.userId !== userId; });
      global.localStorage.setItem(LS_POSTS, JSON.stringify(rows));
    });
  }

  function normalizeId(id) { return String(id || '').trim().toLowerCase(); }

  function randomSalt() {
    var bytes = new Uint8Array(16);
    if (global.crypto && global.crypto.getRandomValues) global.crypto.getRandomValues(bytes);
    else for (var i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    return toHex(bytes.buffer);
  }

  function fallbackHash(message) {
    var h = 5381;
    for (var i = 0; i < message.length; i++) h = ((h * 33) ^ message.charCodeAt(i)) >>> 0;
    return 'fnv1:' + h.toString(16);
  }

  function hashPassword(password, salt) {
    var message = salt + ':' + password;
    if (global.crypto && global.crypto.subtle && global.crypto.subtle.digest) {
      return global.crypto.subtle.digest('SHA-256', new TextEncoder().encode(message))
        .then(function (digest) { return 'sha256:' + toHex(digest); })
        .catch(function () { return fallbackHash(message); });
    }
    return Promise.resolve(fallbackHash(message));
  }

  function setLocalSession(user, remember) {
    var payload = JSON.stringify({
      userId: user.id, displayId: user.displayId, avatar: user.avatar || '', at: Date.now()
    });
    if (remember === false) {
      global.sessionStorage.setItem(LS_SESSION, payload);
      global.localStorage.removeItem(LS_SESSION);
    } else {
      global.localStorage.setItem(LS_SESSION, payload);
      global.sessionStorage.removeItem(LS_SESSION);
    }
  }

  function readLocalSession() {
    return safeParse(global.localStorage.getItem(LS_SESSION), null) ||
      safeParse(global.sessionStorage.getItem(LS_SESSION), null);
  }

  function clearLocalSession() {
    global.localStorage.removeItem(LS_SESSION);
    global.sessionStorage.removeItem(LS_SESSION);
  }

  LocalAdapter.prototype.currentUser = function () {
    var session = readLocalSession();
    if (!session || !session.userId) return null;
    var user = readUsers().filter(function (u) { return u.id === session.userId; })[0];
    if (!user || user.deletedAt || user.banned) return null;
    if (Number(user.suspendedUntil) > Date.now()) return null;
    return publicUser(user);
  };

  LocalAdapter.prototype.signup = function (rawId, password, profile) {
    var id = normalizeId(rawId);
    var nickname = String((profile && profile.nickname) || '').trim();
    if (!ID_RE.test(String(rawId || '').trim())) {
      return Promise.reject(new Error('아이디는 영문·숫자·._- 4~20자로 입력해 주세요. (가입 후 변경 불가)'));
    }
    if (!nickname) {
      return Promise.reject(new Error('닉네임을 입력해 주세요.'));
    }
    if (nickname.length > 20) {
      return Promise.reject(new Error('닉네임은 20자 이하로 입력해 주세요.'));
    }
    if (String(password || '').length < 4) {
      return Promise.reject(new Error('비밀번호는 4자 이상이어야 해요.'));
    }
    var email = cleanEmail(profile && profile.email);
    if (email === null) {
      return Promise.reject(new Error('이메일 주소 형식이 맞지 않아요.'));
    }
    var users = readUsers();
    if (users.some(function (u) { return u.id === id && u.banned; })) {
      return Promise.reject(new Error('강퇴된 아이디입니다. 다시 가입할 수 없어요. 운영자에게 문의해 주세요.'));
    }
    if (users.some(function (u) { return u.id === id; })) {
      return Promise.reject(new Error('이미 사용 중인 아이디예요.'));
    }
    if (email && users.some(function (u) { return String(u.email || '').toLowerCase() === email; })) {
      return Promise.reject(new Error('이미 다른 계정에서 쓰는 이메일이에요. 다른 주소로 가입하거나 비워 두세요.'));
    }

    var salt = randomSalt();
    return hashPassword(password, salt).then(function (hash) {
      var user = {
        id: id,
        displayId: nickname,
        role: roleForId(id),
        nicknameChangesUsed: 0,
        salt: salt,
        hash: hash,
        avatar: (profile && profile.avatar) || '',
        intro: cleanIntro(profile && profile.intro),
        links: cleanLinks(profile && profile.links),
        xHandle: cleanHandle(profile && profile.xHandle),
        igHandle: cleanHandle(profile && profile.igHandle),
        email: email || '',
        defaultCategory: cleanCategory(profile && profile.defaultCategory),
        createdAt: Date.now()
      };
      users.push(user);
      writeUsers(users);
      setLocalSession(user, !(profile && profile.rememberMe === false));
      return publicUser(user);
    });
  };

  function dayLabel(ts) {
    var d = new Date(Number(ts) || Date.now());
    var pad = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '.' + pad(d.getMonth() + 1) + '.' + pad(d.getDate());
  }

  LocalAdapter.prototype.login = function (rawId, password, remember) {
    var id = normalizeId(rawId);
    var user = readUsers().filter(function (u) { return u.id === id; })[0];
    if (!user) return Promise.reject(new Error('아이디 또는 비밀번호가 맞지 않아요.'));
    return hashPassword(password, user.salt).then(function (hash) {
      if (hash !== user.hash) throw new Error('아이디 또는 비밀번호가 맞지 않아요.');
      if (user.banned) {
        var bannedErr = new Error('강퇴된 계정입니다. 운영자에게 문의해 주세요.');
        bannedErr.code = 'banned';
        throw bannedErr;
      }
      if (Number(user.suspendedUntil) > Date.now()) {
        var suspendedErr = new Error('정지된 계정입니다. ' + dayLabel(user.suspendedUntil) + '까지 이용할 수 없어요.');
        suspendedErr.code = 'suspended';
        suspendedErr.suspendedUntil = Number(user.suspendedUntil);
        throw suspendedErr;
      }
      if (user.deletedAt) {
        if (Number(user.restoreUntil) <= Date.now()) {
          return deleteAllPostsOf(user.id).then(function () {
            writeUsers(readUsers().filter(function (u) { return u.id !== user.id; }));
            throw new Error('탈퇴 후 7일이 지나 계정이 영구 삭제됐어요.');
          });
        }
        var err = new Error('탈퇴 유예 중인 계정입니다.');
        err.code = 'soft_deleted';
        err.restoreUntil = Number(user.restoreUntil);
        err.userId = user.id;
        throw err;
      }
      setLocalSession(user, remember !== false);
      return publicUser(user);
    });
  };

  LocalAdapter.prototype.updateProfile = function (patch) {
    var session = readLocalSession();
    if (!session || !session.userId) return Promise.reject(new Error('로그인이 필요해요.'));
    var users = readUsers();
    var user = users.filter(function (u) { return u.id === session.userId; })[0];
    if (!user) return Promise.reject(new Error('계정을 찾지 못했어요.'));
    var remember = Boolean(global.localStorage.getItem(LS_SESSION));

    patch = patch || {};
    if (Object.prototype.hasOwnProperty.call(patch, 'avatar')) {
      user.avatar = patch.avatar || '';
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'intro')) {
      user.intro = cleanIntro(patch.intro);
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'links')) {
      user.links = cleanLinks(patch.links);
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'xHandle')) {
      user.xHandle = cleanHandle(patch.xHandle);
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'igHandle')) {
      user.igHandle = cleanHandle(patch.igHandle);
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'defaultCategory')) {
      user.defaultCategory = cleanCategory(patch.defaultCategory);
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'email')) {
      var email = cleanEmail(patch.email);
      if (email === null) return Promise.reject(new Error('이메일 주소 형식이 맞지 않아요.'));
      if (email && users.some(function (u) { return u.id !== user.id && String(u.email || '').toLowerCase() === email; })) {
        return Promise.reject(new Error('이미 다른 계정에서 쓰는 이메일이에요.'));
      }
      user.email = email || '';
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'nickname')) {
      var nickname = String(patch.nickname || '').trim();
      if (!nickname) return Promise.reject(new Error('닉네임을 입력해 주세요.'));
      if (nickname.length > 20) return Promise.reject(new Error('닉네임은 20자 이하로 입력해 주세요.'));
      if (nickname !== user.displayId) {
        var used = Math.max(0, Number(user.nicknameChangesUsed) || 0);
        if (used >= NICKNAME_LIMIT) {
          return Promise.reject(new Error('닉네임 변경 횟수(총 ' + NICKNAME_LIMIT + '회)를 모두 사용했습니다.'));
        }
        user.displayId = nickname;
        user.nicknameChangesUsed = used + 1;
      }
    }
    writeUsers(users);
    setLocalSession(user, remember);
    return Promise.resolve(publicUser(user));
  };

  LocalAdapter.prototype.logout = function () {
    clearLocalSession();
  };

  LocalAdapter.prototype.setBanned = function (userId, banned) {
    var users = readUsers();
    var target = users.filter(function (u) { return u.id === userId; })[0];
    if (!target) return Promise.reject(new Error('회원을 찾지 못했어요.'));
    if (target.role === 'admin') return Promise.reject(new Error('관리자는 강퇴할 수 없어요.'));
    target.banned = Boolean(banned);
    if (target.banned) target.suspendedUntil = 0;
    writeUsers(users);
    var session = readLocalSession();
    if (target.banned && session && session.userId === userId) clearLocalSession();
    return Promise.resolve(publicUser(target));
  };

  LocalAdapter.prototype.setSuspended = function (userId, days) {
    var users = readUsers();
    var target = users.filter(function (u) { return u.id === userId; })[0];
    if (!target) return Promise.reject(new Error('회원을 찾지 못했어요.'));
    if (target.role === 'admin') return Promise.reject(new Error('관리자는 정지할 수 없어요.'));
    var span = Math.max(0, Math.min(365, Math.floor(Number(days) || 0)));
    target.suspendedUntil = span > 0 ? Date.now() + span * 24 * 60 * 60 * 1000 : 0;
    if (span > 0) target.banned = false;
    writeUsers(users);
    var session = readLocalSession();
    if (span > 0 && session && session.userId === userId) clearLocalSession();
    return Promise.resolve(publicUser(target));
  };

  LocalAdapter.prototype.changePassword = function (currentPassword, newPassword) {
    var session = readLocalSession();
    if (!session || !session.userId) return Promise.reject(new Error('로그인이 필요해요.'));
    var users = readUsers();
    var user = users.filter(function (u) { return u.id === session.userId; })[0];
    if (!user) return Promise.reject(new Error('계정을 찾지 못했어요.'));
    if (String(currentPassword || '') === String(newPassword || '')) {
      return Promise.reject(new Error('지금 쓰는 비밀번호와 다른 값을 입력해 주세요.'));
    }
    return hashPassword(currentPassword, user.salt).then(function (hash) {
      if (hash !== user.hash) throw new Error('현재 비밀번호가 맞지 않아요.');
      var salt = randomSalt();
      return hashPassword(newPassword, salt).then(function (nextHash) {
        user.salt = salt;
        user.hash = nextHash;
        writeUsers(users);
        return true;
      });
    });
  };

  /* 오프라인(local) 모드 — 메일 대신 이 브라우저에만 인증코드를 만듭니다.
     서버 모드와 같은 흐름을 시험할 수 있도록 코드를 응답에 담아 돌려줍니다. */
  LocalAdapter.prototype.forgotPassword = function (rawId, rawEmail) {
    var id = normalizeId(rawId);
    var email = cleanEmail(rawEmail);
    if (email === null) return Promise.reject(new Error('이메일 주소 형식이 맞지 않아요.'));
    if (!id || !email) return Promise.reject(new Error('아이디와 이메일을 모두 입력해 주세요.'));
    var user = readUsers().filter(function (u) { return u.id === id; })[0];
    if (!user || user.banned || user.deletedAt) {
      return Promise.resolve({ sent: false, code: 'no_match', message: '아이디와 복구 이메일이 일치하는 계정을 찾지 못했어요.' });
    }
    if (!user.email) {
      return Promise.resolve({ sent: false, code: 'no_email', message: '이 계정에는 복구 이메일이 등록되어 있지 않아요. 로그인한 뒤 내 프로필에서 이메일을 먼저 등록해 주세요.' });
    }
    if (String(user.email).toLowerCase() !== email) {
      return Promise.resolve({ sent: false, code: 'no_match', message: '아이디와 복구 이메일이 일치하는 계정을 찾지 못했어요.' });
    }
    var code = ('00000' + Math.floor(Math.random() * 1000000)).slice(-6);
    var resets = safeParse(global.localStorage.getItem(LS_RESETS), {}) || {};
    resets[id] = { code: code, expiresAt: Date.now() + 15 * 60 * 1000, attempts: 0 };
    global.localStorage.setItem(LS_RESETS, JSON.stringify(resets));
    return Promise.resolve({
      sent: true,
      maskedEmail: maskEmail(user.email),
      expiresInMinutes: 15,
      offline: true,
      debugCode: code,
      message: maskEmail(user.email) + ' 로 인증코드를 보냈어요.'
    });
  };

  LocalAdapter.prototype.resetPassword = function (rawId, code, newPassword) {
    var id = normalizeId(rawId);
    var cleanCode = String(code || '').replace(/[\s-]+/g, '');
    if (!/^\d{6}$/.test(cleanCode)) return Promise.reject(new Error('인증코드는 숫자 6자리예요.'));
    if (String(newPassword || '').length < 4) return Promise.reject(new Error('새 비밀번호는 4자 이상이어야 해요.'));
    var resets = safeParse(global.localStorage.getItem(LS_RESETS), {}) || {};
    var entry = resets[id];
    if (!entry) return Promise.reject(new Error('인증코드 요청 기록이 없어요. 인증코드를 다시 받아 주세요.'));
    if (Number(entry.expiresAt) <= Date.now()) {
      delete resets[id];
      global.localStorage.setItem(LS_RESETS, JSON.stringify(resets));
      return Promise.reject(new Error('인증코드가 만료됐어요(15분). 인증코드를 다시 받아 주세요.'));
    }
    var attempts = Math.max(0, Number(entry.attempts) || 0);
    if (attempts >= 5) {
      delete resets[id];
      global.localStorage.setItem(LS_RESETS, JSON.stringify(resets));
      return Promise.reject(new Error('인증코드를 5번 틀렸어요. 인증코드를 다시 받아 주세요.'));
    }
    if (String(entry.code) !== cleanCode) {
      entry.attempts = attempts + 1;
      global.localStorage.setItem(LS_RESETS, JSON.stringify(resets));
      return Promise.reject(new Error('인증코드가 맞지 않아요. ' + (5 - entry.attempts) + '번 더 입력할 수 있어요.'));
    }
    var users = readUsers();
    var user = users.filter(function (u) { return u.id === id; })[0];
    if (!user) return Promise.reject(new Error('계정을 찾지 못했어요.'));
    var salt = randomSalt();
    return hashPassword(newPassword, salt).then(function (hash) {
      user.salt = salt;
      user.hash = hash;
      writeUsers(users);
      delete resets[id];
      global.localStorage.setItem(LS_RESETS, JSON.stringify(resets));
      clearLocalSession();
      return { ok: true, id: id, changedAt: Date.now() };
    });
  };

  LocalAdapter.prototype.updateEmail = function (email) {
    return this.updateProfile({ email: email });
  };

  /* 오프라인 모드는 메일 대신 화면에 코드를 보여 주므로 항상 사용 가능 */
  LocalAdapter.prototype.resetAvailability = function () {
    return Promise.resolve({ resetAvailable: true, offline: true });
  };

  LocalAdapter.prototype.deleteAccount = function (password) {
    var session = readLocalSession();
    if (!session || !session.userId) return Promise.reject(new Error('로그인이 필요해요.'));
    var user = readUsers().filter(function (u) { return u.id === session.userId; })[0];
    if (!user) return Promise.reject(new Error('계정을 찾지 못했어요.'));
    return hashPassword(password, user.salt).then(function (hash) {
      if (hash !== user.hash) throw new Error('비밀번호가 맞지 않아요.');
      var users = readUsers();
      var target = users.filter(function (u) { return u.id === user.id; })[0];
      var now = Date.now();
      target.deletedAt = now;
      target.restoreUntil = now + RESTORE_MS;
      writeUsers(users);
      clearLocalSession();
      return { restoreUntil: target.restoreUntil };
    });
  };

  LocalAdapter.prototype.restoreAccount = function (rawId, password, remember) {
    var id = normalizeId(rawId);
    var user = readUsers().filter(function (u) { return u.id === id; })[0];
    if (!user) return Promise.reject(new Error('아이디 또는 비밀번호가 맞지 않아요.'));
    return hashPassword(password, user.salt).then(function (hash) {
      if (hash !== user.hash) throw new Error('아이디 또는 비밀번호가 맞지 않아요.');
      if (user.banned) {
        var bannedErr = new Error('강퇴된 계정입니다. 운영자에게 문의해 주세요.');
        bannedErr.code = 'banned';
        throw bannedErr;
      }
      if (Number(user.suspendedUntil) > Date.now()) {
        var suspendedErr = new Error('정지된 계정입니다. ' + dayLabel(user.suspendedUntil) + '까지 이용할 수 없어요.');
        suspendedErr.code = 'suspended';
        suspendedErr.suspendedUntil = Number(user.suspendedUntil);
        throw suspendedErr;
      }
      if (user.deletedAt) {
        if (Number(user.restoreUntil) <= Date.now()) {
          return deleteAllPostsOf(user.id).then(function () {
            writeUsers(readUsers().filter(function (u) { return u.id !== user.id; }));
            throw new Error('복구 기한(7일)이 지나 계정이 영구 삭제됐어요.');
          });
        }
        delete user.deletedAt;
        delete user.restoreUntil;
        writeUsers(readUsers().map(function (u) { return u.id === user.id ? user : u; }));
      }
      setLocalSession(user, remember !== false);
      return publicUser(user);
    });
  };

  LocalAdapter.prototype.purgeExpired = function () {
    var users = readUsers();
    var expired = users.filter(function (u) {
      return u.deletedAt && Number(u.restoreUntil) <= Date.now();
    });
    if (!expired.length) return Promise.resolve([]);
    writeUsers(users.filter(function (u) { return expired.indexOf(u) === -1; }));
    return Promise.all(expired.map(function (u) { return deleteAllPostsOf(u.id); }))
      .then(function () { return expired.map(function (u) { return u.id; }); });
  };

  LocalAdapter.prototype.deletedUserIds = function () {
    return readUsers().filter(function (u) { return u.deletedAt; }).map(function (u) { return u.id; });
  };

  LocalAdapter.prototype.listUsers = function () {
    // 관리자 '회원별 관리'에서 가입 일시를 보여주려면 createdAt이 필요합니다.
    return Promise.resolve(readUsers().map(function (user) {
      var pub = publicUser(user);
      pub.createdAt = Number(user.createdAt) || 0;
      return pub;
    }));
  };

  /* ======================================================================
     R2Adapter — Cloudflare R2 + Worker(D1) + 인증
     ----------------------------------------------------------------------
     · 이미지 2종(thumb/full WebP)은 브라우저에서 만들어 그대로 업로드합니다.
     · 서버는 R2에 저장하고 공개 URL을 돌려줍니다.
     · 인증 토큰은 localStorage에 보관하고 Authorization 헤더로 보냅니다.
     · 서버가 401을 돌려주면 세션을 지우고 로그인 화면으로 돌아갑니다.
     ====================================================================== */

  function R2Adapter(config) {
    this.kind = 'r2';
    this.config = config || {};
    this.base = String(this.config.endpoint || '').replace(/\/+$/, '');
    this.token = null;
    this.user = null;
    this._restoreSession();
  }

  R2Adapter.prototype._restoreSession = function () {
    var saved = safeParse(global.localStorage.getItem(LS_REMOTE_SESSION), null) ||
      safeParse(global.sessionStorage.getItem(LS_REMOTE_SESSION), null);
    if (saved && saved.token) {
      this.token = saved.token;
      this.user = saved.user || null;
    }
  };

  R2Adapter.prototype._storeSession = function (token, user, remember) {
    this.token = token || null;
    this.user = user || null;
    if (token) {
      var payload = JSON.stringify({ token: token, user: user });
      if (remember === false) {
        global.sessionStorage.setItem(LS_REMOTE_SESSION, payload);
        global.localStorage.removeItem(LS_REMOTE_SESSION);
      } else {
        global.localStorage.setItem(LS_REMOTE_SESSION, payload);
        global.sessionStorage.removeItem(LS_REMOTE_SESSION);
      }
    } else {
      global.localStorage.removeItem(LS_REMOTE_SESSION);
      global.sessionStorage.removeItem(LS_REMOTE_SESSION);
    }
  };

  R2Adapter.prototype._ready = function () {
    if (!this.base) {
      return Promise.reject(new Error('R2 Adapter: MOSAIC_CONFIG.r2.endpoint 가 설정되지 않았어요.'));
    }
    return Promise.resolve();
  };

  R2Adapter.prototype._request = function (path, options) {
    var self = this;
    return this._ready().then(function () {
      var opts = options || {};
      var headers = merge({ Accept: 'application/json' }, opts.headers || {});
      if (self.token) headers.Authorization = 'Bearer ' + self.token;

      var init = { method: opts.method || 'GET', headers: headers };
      if (opts.body !== undefined) init.body = opts.body;

      return fetch(self.base + path, init).then(function (response) {
        if (response.status === 204) return null;
        return response.json().catch(function () { return null; }).then(function (data) {
          if (!response.ok) {
            var message = data && (data.message || data.error);
            var error = new Error(message || '서버 요청에 실패했어요. (' + response.status + ')');
            if (data && data.code) {
              error.code = data.code;
              error.restoreUntil = data.restoreUntil;
              error.suspendedUntil = data.suspendedUntil;
            }
            // 세션이 사라진 401 만 로그아웃 처리합니다.
            // (로그인 실패의 401 은 bad_credentials 로 그대로 전달)
            if (response.status === 401 && !(data && data.code && data.code !== 'unauthorized')) {
              self._storeSession(null, null);
              error.message = '로그인이 만료됐어요. 다시 로그인해 주세요.';
              error.code = 'unauthorized';
            }
            throw error;
          }
          return data;
        });
      }).catch(function (err) {
        if (err && err.name === 'TypeError') {
          throw new Error('이미지 서버에 연결하지 못했어요. 네트워크를 확인해 주세요.');
        }
        throw err;
      });
    });
  };

  R2Adapter.prototype.init = function () {
    // 서버 연결 확인 + 저장된 세션이 아직 유효한지(/auth/me) 검사합니다.
    var self = this;
    if (!this.base) return Promise.resolve('local');
    if (!this.token) return Promise.resolve('r2');
    return this._request('/auth/me').then(function (data) {
      if (data && data.user) self._storeSession(self.token, data.user);
      return 'r2';
    }).catch(function () {
      self._storeSession(null, null);
      return 'r2';
    });
  };

  R2Adapter.prototype.listPosts = function () {
    return this._request('/posts?limit=500').then(function (data) {
      var list = (data && data.posts) || [];
      return list.slice().sort(function (a, b) { return b.createdAt - a.createdAt; });
    });
  };

  /**
   * 업로드: 앱에서 만든 썸네일/고화질 WebP Blob 두 개를 한 번의 multipart로 보냅니다.
   * 서버 응답의 thumbUrl/fullUrl(+메타데이터)이 그대로 피드 레코드가 됩니다.
   */
  R2Adapter.prototype.addPost = function (input) {
    var form = new FormData();
    form.append('thumb', input.thumb, 'thumb.webp');
    if (input.full) form.append('full', input.full, 'full.webp');
    if (input.video) form.append('video', input.video, 'video.mp4');
    form.append('meta', JSON.stringify({
      category: input.category || 'doll',
      categoryId: input.categoryId || null,
      tags: Array.isArray(input.tags) ? input.tags : [],
      text: input.text || '',
      mediaType: input.mediaType === 'video' ? 'video' : 'image',
      hidden: Boolean(input.hidden),
      width: input.width,
      height: input.height,
      thumbType: input.thumbType,
      fullType: input.fullType,
      bytes: input.bytes || {},
      createdAt: input.createdAt || undefined
    }));

    return this._request('/posts', { method: 'POST', body: form }).then(function (data) {
      if (!data || !data.post) throw new Error('서버가 사진 정보를 돌려주지 않았어요.');
      return data.post;
    });
  };

  R2Adapter.prototype.deletePost = function (id) {
    return this._request('/posts/' + encodeURIComponent(id), { method: 'DELETE' });
  };

  R2Adapter.prototype.updatePost = function (id, patch) {
    return this._request('/posts/' + encodeURIComponent(id), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch || {})
    }).then(function (data) { return (data && data.post) || null; });
  };

  /* ------------------------------------------------ 내 갤러리 분류(카테고리)
     계정마다 완전히 분리됩니다. 서버가 본인 분류만 돌려줍니다. */
  R2Adapter.prototype.listCategories = function () {
    return this._request('/gallery/categories').then(function (data) {
      return {
        categories: (data && data.categories) || [],
        uncategorized: Number(data && data.uncategorized) || 0
      };
    });
  };

  R2Adapter.prototype.createCategory = function (name) {
    return this._request('/gallery/categories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: String(name || '') })
    }).then(function (data) { return (data && data.category) || null; });
  };

  R2Adapter.prototype.renameCategory = function (id, name) {
    return this._request('/gallery/categories/' + encodeURIComponent(id), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: String(name || '') })
    }).then(function (data) { return (data && data.category) || null; });
  };

  R2Adapter.prototype.deleteCategory = function (id) {
    return this._request('/gallery/categories/' + encodeURIComponent(id), {
      method: 'DELETE'
    }).then(function (data) { return (data && data.moved) || 0; });
  };

  R2Adapter.prototype.getSettings = function () {
    return this._request('/settings').then(function (data) { return (data && data.settings) || {}; });
  };

  R2Adapter.prototype.saveSettings = function (patch) {
    return this._request('/settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch || {})
    }).then(function (data) { return (data && data.settings) || patch || {}; });
  };

  R2Adapter.prototype.changePassword = function (currentPassword, newPassword) {
    return this._request('/auth/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: currentPassword, newPassword: newPassword })
    }).then(function (data) { return Boolean(data && data.ok); });
  };

  R2Adapter.prototype.updateEmail = function (email) {
    var self = this;
    return this._request('/auth/email', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: String(email || '') })
    }).then(function (data) {
      if (data && data.user) self._storeSession(self.token, data.user);
      return data && data.user ? data.user : self.user;
    });
  };

  R2Adapter.prototype.forgotPassword = function (id, email) {
    return this._request('/auth/forgot-password', {      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: String(id || ''), email: String(email || '') })
    }).then(function (data) { return data || {}; });
  };

  R2Adapter.prototype.resetAvailability = function () {
    var self = this;
    if (!this._resetAvail) {
      this._resetAvail = this._request('/auth/config')
        .then(function (data) { return { resetAvailable: Boolean(data && data.resetAvailable) }; })
        .catch(function () { self._resetAvail = null; return { resetAvailable: false }; });
    }
    return this._resetAvail;
  };

  R2Adapter.prototype.resetPassword = function (id, code, newPassword) {
    var self = this;
    return this._request('/auth/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: String(id || ''), code: String(code || ''), newPassword: String(newPassword || '') })
    }).then(function (data) {
      /* 서버가 기존 세션을 모두 지우므로 이 기기의 세션도 내립니다. */
      self._storeSession(null, null);
      return data || {};
    });
  };

  R2Adapter.prototype.deleteAccount = function (password) {
    var self = this;
    return this._request('/auth/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: password })
    }).then(function (data) {
      self._storeSession(null, null);
      return data || {};
    });
  };

  R2Adapter.prototype.restoreAccount = function (id, password, remember) {
    var self = this;
    return this._request('/auth/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: id, password: password })
    }).then(function (data) {
      self._storeSession(data && data.token, data && data.user, remember !== false);
      return data && data.user;
    });
  };

  R2Adapter.prototype.purgeExpired = function () { return Promise.resolve([]); };
  R2Adapter.prototype.deletedUserIds = function () { return []; };

  R2Adapter.prototype.listUsers = function () {
    var me = this.user;
    var path = (me && roleForId(me.id) === 'admin') ? '/admin/users' : '/users';
    return this._request(path).then(function (data) {
      var list = Array.isArray(data && data.users) ? data.users : [];
      list.forEach(function (user) {
        if (user && typeof user === 'object') user.role = roleForId(user.id);
      });
      return list;
    });
  };

  R2Adapter.prototype.currentUser = function () {
    if (this.user && typeof this.user === 'object') this.user.role = roleForId(this.user.id);
    return this.user;
  };

  R2Adapter.prototype.signup = function (id, password, profile) {
    var self = this;
    return this._request('/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: id,
        password: password,
        avatar: (profile && profile.avatar) || '',
        nickname: (profile && profile.nickname) || '',
        intro: (profile && profile.intro) || '',
        links: cleanLinks(profile && profile.links),
        xHandle: (profile && profile.xHandle) || '',
        igHandle: (profile && profile.igHandle) || '',
        email: (profile && profile.email) || '',
        defaultCategory: (profile && profile.defaultCategory) || 'all'
      })
    }).then(function (data) {
      self._storeSession(data.token, data.user, !(profile && profile.rememberMe === false));
      return data.user;
    });
  };

  R2Adapter.prototype.login = function (id, password, remember) {
    var self = this;
    return this._request('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: id, password: password, rememberMe: remember !== false })
    }).then(function (data) {
      self._storeSession(data.token, data.user, remember !== false);
      return data.user;
    });
  };

  R2Adapter.prototype.logout = function () {
    var self = this;
    if (this.token) {
      this._request('/auth/logout', { method: 'POST' }).catch(function () {});
    }
    self._storeSession(null, null);
  };

  R2Adapter.prototype.setBanned = function (userId, banned) {
    return this._request('/admin/users/' + encodeURIComponent(userId) + '/ban', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ banned: Boolean(banned) })
    }).then(function (data) { return data && data.user ? data.user : null; });
  };

  R2Adapter.prototype.setSuspended = function (userId, days) {
    return this._request('/admin/users/' + encodeURIComponent(userId) + '/suspend', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ days: Number(days) || 0 })
    }).then(function (data) { return data && data.user ? data.user : null; });
  };

  R2Adapter.prototype.updateProfile = function (patch) {
    var self = this;
    return this._request('/auth/me', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch || {})
    }).then(function (data) {
      if (data && data.user) self._storeSession(self.token, data.user);
      return data && data.user ? data.user : self.user;
    });
  };

  /* ------------------------------------------------------------------ social API
     좋아요·즐겨찾기·보관함·댓글·교실·문의·회원 목록은 Worker/D1이 원본입니다.
     앱은 화면을 먼저 갱신하고(낙관적 UI) 아래 호출로 서버에 반영합니다. */

  function jsonRequest(adapter, path, method, body) {
    return adapter._request(path, {
      method: method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  }

  R2Adapter.prototype.sync = function () {
    return this._request('/sync');
  };

  R2Adapter.prototype.like = function (postId, on) {
    var path = '/posts/' + encodeURIComponent(postId) + '/likes';
    return this._request(path, { method: on ? 'POST' : 'DELETE' });
  };

  R2Adapter.prototype.likers = function (postId) {
    return this._request('/posts/' + encodeURIComponent(postId) + '/likes');
  };

  R2Adapter.prototype.favorites = function () {
    return this._request('/me/favorites');
  };

  R2Adapter.prototype.favorite = function (targetId, on) {
    if (on) return jsonRequest(this, '/me/favorites', 'POST', { targetId: targetId });
    return this._request('/me/favorites/' + encodeURIComponent(targetId), { method: 'DELETE' });
  };

  R2Adapter.prototype.saves = function () {
    return this._request('/me/saves');
  };

  R2Adapter.prototype.savePost = function (postId, on) {
    return this._request('/me/saves/' + encodeURIComponent(postId), { method: on ? 'POST' : 'DELETE' });
  };

  R2Adapter.prototype.myLikes = function () {
    return this._request('/me/likes');
  };

  R2Adapter.prototype.comments = function (postId) {
    return this._request('/posts/' + encodeURIComponent(postId) + '/comments');
  };

  R2Adapter.prototype.addComment = function (postId, body) {
    return jsonRequest(this, '/posts/' + encodeURIComponent(postId) + '/comments', 'POST', { body: body });
  };

  R2Adapter.prototype.deleteComment = function (commentId) {
    return this._request('/comments/' + encodeURIComponent(commentId), { method: 'DELETE' });
  };

  R2Adapter.prototype.hideComment = function (commentId, hidden) {
    return jsonRequest(this, '/comments/' + encodeURIComponent(commentId) + '/hide', 'POST', { hidden: Boolean(hidden) });
  };

  R2Adapter.prototype.commentLike = function (commentId, on) {
    return this._request('/comments/' + encodeURIComponent(commentId) + '/likes', { method: on ? 'POST' : 'DELETE' });
  };

  R2Adapter.prototype.users = function (query) {
    var q = query ? ('?q=' + encodeURIComponent(query)) : '';
    return this._request('/users' + q);
  };

  R2Adapter.prototype.inquiries = function () {
    return this._request('/me/inquiries');
  };

  R2Adapter.prototype.adminInquiries = function () {
    return this._request('/admin/inquiries');
  };

  R2Adapter.prototype.addInquiry = function (payload) {
    return jsonRequest(this, '/inquiries', 'POST', payload || {});
  };

  R2Adapter.prototype.setInquiryStatus = function (id, status) {
    return jsonRequest(this, '/admin/inquiries/' + encodeURIComponent(id), 'PATCH', { status: status });
  };

  R2Adapter.prototype.classroom = function () {
    return this._request('/classroom');
  };

  R2Adapter.prototype.saveClassroom = function (classes) {
    return jsonRequest(this, '/classroom', 'PATCH', { classes: classes || [] });
  };

  R2Adapter.prototype.addClassroomClass = function (label) {
    return jsonRequest(this, '/classroom/classes', 'POST', { label: label || '' });
  };

  R2Adapter.prototype.reorderClassroomClasses = function (order) {
    return jsonRequest(this, '/classroom/classes/order', 'POST', { order: order || [] });
  };

  R2Adapter.prototype.deleteClassroomClass = function (classNo) {
    return jsonRequest(this, '/classroom/classes/' + Number(classNo), 'DELETE');
  };

  R2Adapter.prototype.saveTeacherLines = function (teacherLines) {
    return jsonRequest(this, '/classroom/teachers', 'PUT', { teacherLines: teacherLines || {} });
  };

  /* 관리자(luce0723) 전용 — 다른 회원 캐릭터 자리 이동/맞바꿈 */
  R2Adapter.prototype.classroomAdminMove = function (targetUserId, classNo, seatNo, swap) {
    return jsonRequest(this, '/classroom/admin/move', 'POST', {
      targetUserId: targetUserId,
      classNo: Number(classNo),
      seatNo: Number(seatNo),
      swap: swap !== false
    });
  };

  /* 관리자(luce0723) 전용 — 캐릭터 이름표 숨김 토글 */
  R2Adapter.prototype.classroomHideName = function (targetUserId, hideName) {
    return jsonRequest(this, '/classroom/admin/hide-name', 'POST', {
      targetUserId: targetUserId,
      hideName: Boolean(hideName)
    });
  };

  R2Adapter.prototype.notices = function () {
    return this._request('/notices');
  };

  R2Adapter.prototype.createNotice = function (payload) {
    return jsonRequest(this, '/notices', 'POST', payload || {});
  };

  R2Adapter.prototype.updateNotice = function (id, patch) {
    return jsonRequest(this, '/notices/' + encodeURIComponent(id), 'PATCH', patch || {});
  };

  R2Adapter.prototype.deleteNotice = function (id) {
    return this._request('/notices/' + encodeURIComponent(id), { method: 'DELETE' });
  };

  /* ======================================================================
     MosaicCloud — 서버 전용 기능의 단일 창구
     local 모드에서는 on=false 이고 모든 호출이 null로 끝납니다(앱은 기존 localStorage 경로 사용).
     ====================================================================== */

  function adapterCall(name, args) {
    if (active.kind !== 'r2' || typeof active[name] !== 'function') return Promise.resolve(null);
    return active[name].apply(active, args || []);
  }

  var MosaicCloud = {
    get on() { return active.kind === 'r2'; },
    sync: function () { return adapterCall('sync'); },
    like: function (postId, on) { return adapterCall('like', [postId, on]); },
    likers: function (postId) { return adapterCall('likers', [postId]); },
    favorites: function () { return adapterCall('favorites'); },
    favorite: function (targetId, on) { return adapterCall('favorite', [targetId, on]); },
    saves: function () { return adapterCall('saves'); },
    savePost: function (postId, on) { return adapterCall('savePost', [postId, on]); },
    myLikes: function () { return adapterCall('myLikes'); },
    comments: function (postId) { return adapterCall('comments', [postId]); },
    addComment: function (postId, body) { return adapterCall('addComment', [postId, body]); },
    deleteComment: function (commentId) { return adapterCall('deleteComment', [commentId]); },
    hideComment: function (commentId, hidden) { return adapterCall('hideComment', [commentId, hidden]); },
    commentLike: function (commentId, on) { return adapterCall('commentLike', [commentId, on]); },
    users: function (query) { return adapterCall('users', [query]); },
    inquiries: function () { return adapterCall('inquiries'); },
    adminInquiries: function () { return adapterCall('adminInquiries'); },
    addInquiry: function (payload) { return adapterCall('addInquiry', [payload]); },
    setInquiryStatus: function (id, status) { return adapterCall('setInquiryStatus', [id, status]); },
    classroom: function () { return adapterCall('classroom'); },
    saveClassroom: function (classes) { return adapterCall('saveClassroom', [classes]); },
    addClassroomClass: function (label) { return adapterCall('addClassroomClass', [label]); },
    reorderClassroomClasses: function (order) { return adapterCall('reorderClassroomClasses', [order]); },
    deleteClassroomClass: function (classNo) { return adapterCall('deleteClassroomClass', [classNo]); },
    saveTeacherLines: function (teacherLines) { return adapterCall('saveTeacherLines', [teacherLines]); },
    classroomAdminMove: function (targetUserId, classNo, seatNo, swap) { return adapterCall('classroomAdminMove', [targetUserId, classNo, seatNo, swap]); },
    classroomHideName: function (targetUserId, hideName) { return adapterCall('classroomHideName', [targetUserId, hideName]); },
    notices: function () { return adapterCall('notices'); },
    createNotice: function (payload) { return adapterCall('createNotice', [payload]); },
    updateNotice: function (id, patch) { return adapterCall('updateNotice', [id, patch]); },
    deleteNotice: function (id) { return adapterCall('deleteNotice', [id]); }
  };

  /* 로그인 세션이 서버에서 사라졌을 때(401) 앱이 로그인 상태를 정리해야 합니다. */
  MosaicCloud.isAuthError = function (err) {
    return Boolean(err && /만료|로그인이 필요/.test(String(err.message || '')));
  };

  /* ======================================================================
     MosaicMigration — 예전 브라우저(local) 저장을 R2·D1 실서버로 이관
     ----------------------------------------------------------------------
     · 프로필: mosaic.users.v1 의 아이디/닉네임/소개/아바타/X·IG/링크/기본 카테고리
     · 게시물: IndexedDB(mosaic-gallery/posts) Blob 또는 mosaic.posts.v1(dataURL)
     · 교실:   mosaic.classroom.v1 → classroom_classes / classroom_seats
     · 설정:   mosaic.settings.v1 → settings
     이관이 끝나면 mosaic.r2.migrated.v1 = '1'.
     이미 서버에 있는 게시물(같은 아이디·시각·본문·종류)은 다시 올리지 않습니다.
     ====================================================================== */
  var LS_MIGRATED = 'mosaic.r2.migrated.v1';
  var LS_MIGRATED_POSTS = 'mosaic.r2.migratedPosts.v1';
  var LS_CLASSROOM = 'mosaic.classroom.v1';
  var MIGRATION_SEATS = 25;

  /* 서버 동기화가 로컬 교실·설정을 덮어쓰기 전에 원본을 한 번 떠둡니다. */
  var MIGRATION_BACKUP = (function () {
    try {
      var classroom = global.localStorage.getItem(LS_CLASSROOM);
      var settings = global.localStorage.getItem(LS_SETTINGS);
      if (!classroom && !settings) return null;
      return { classroom: classroom, settings: settings };
    } catch (err) { return null; }
  })();

  function localClassroomRaw() {
    if (MIGRATION_BACKUP && MIGRATION_BACKUP.classroom) return safeParse(MIGRATION_BACKUP.classroom, null);
    return safeParse(global.localStorage.getItem(LS_CLASSROOM), null);
  }

  function localSettingsRaw() {
    if (MIGRATION_BACKUP && MIGRATION_BACKUP.settings) return safeParse(MIGRATION_BACKUP.settings, null);
    return safeParse(global.localStorage.getItem(LS_SETTINGS), null);
  }

  function dataUrlToBlob(dataUrl) {
    var s = String(dataUrl || '');
    var comma = s.indexOf(',');
    if (comma === -1) return null;
    var meta = /^data:([^;]+);base64$/.exec(s.slice(0, comma));
    if (!meta) return null;
    try {
      var bin = atob(s.slice(comma + 1));
      var buf = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
      return new Blob([buf], { type: meta[1] });
    } catch (err) { return null; }
  }

  function localUserById(rawId) {
    var id = normalizeId(rawId);
    var rows = safeParse(global.localStorage.getItem(LS_USERS), []);
    if (!Array.isArray(rows)) return null;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i] && normalizeId(rows[i].id) === id) return rows[i];
    }
    return null;
  }

  function readLocalPostsDetailed() {
    var detail = { rows: [], idb: 0, ls: 0, idbError: '' };
    return idbGetAll().then(function (rows) {
      detail.rows = Array.isArray(rows) ? rows.slice() : [];
      detail.idb = detail.rows.length;
    }).catch(function (err) {
      detail.idbError = (err && err.message) || 'IndexedDB를 읽지 못했어요.';
    }).then(function () {
      var lsRows = safeParse(global.localStorage.getItem(LS_POSTS), []);
      if (Array.isArray(lsRows)) { detail.ls = lsRows.length; detail.rows = detail.rows.concat(lsRows); }
      detail.rows = detail.rows.filter(function (row) { return row && row.id; });
      return detail;
    });
  }

  function readLocalPosts() {
    return readLocalPostsDetailed().then(function (detail) { return detail.rows; });
  }

  function localPostMedia(row) {
    return {
      thumb: (row.thumb instanceof Blob) ? row.thumb : dataUrlToBlob(row.thumbDataUrl),
      full: (row.full instanceof Blob) ? row.full : dataUrlToBlob(row.fullDataUrl),
      video: (row.video instanceof Blob) ? row.video : dataUrlToBlob(row.videoDataUrl)
    };
  }

  function localSettingsPatch() {
    var saved = localSettingsRaw();
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return null;
    var patch = {};
    if (Array.isArray(saved.suggestTags)) patch.suggestTags = saved.suggestTags;
    if (saved.seedTags && typeof saved.seedTags === 'object') patch.seedTags = saved.seedTags;
    if (Array.isArray(saved.hiddenSeeds)) patch.hiddenSeeds = saved.hiddenSeeds;
    return Object.keys(patch).length ? patch : null;
  }

  function localPostOwnerKey(row) {
    return normalizeId(row && (row.userId || row.accountId));
  }

  function localSummary(rawId) {
    var user = localUserById(rawId);
    return readLocalPostsDetailed().then(function (detail) {
      var id = normalizeId(rawId);
      var byUser = {};
      detail.rows.forEach(function (row) {
        var key = localPostOwnerKey(row) || '(아이디 없음)';
        byUser[key] = (byUser[key] || 0) + 1;
      });
      var mine = detail.rows.filter(function (row) { return localPostOwnerKey(row) === id; });
      var cls = localClassroomRaw();
      var seatCount = 0;
      var seatUserIds = [];
      if (cls && Array.isArray(cls.classes)) {
        cls.classes.forEach(function (entry) {
          (entry.seats || []).forEach(function (seat) {
            if (seat && seat.userId) { seatCount++; seatUserIds.push(normalizeId(seat.userId)); }
          });
        });
      }
      var settings = localSettingsPatch();
      return {
        exists: Boolean(user),
        user: user,
        posts: mine.length,
        postsTotal: detail.rows.length,
        postsByUser: byUser,
        rowOwners: Object.keys(byUser),
        idbPosts: detail.idb,
        lsPosts: detail.ls,
        idbError: detail.idbError,
        seatUserIds: seatUserIds,
        classroomSeats: seatCount,
        hasClassroom: Boolean(cls && Array.isArray(cls.classes) && cls.classes.length),
        hasSettings: Boolean(settings),
        settings: settings
      };
    });
  }

  /* 이 브라우저에만 있는(아직 실서버에 없는) 로컬 아이디를 찾아 "내 예전 아이디"로 묶습니다.
     관리자(luce0723)는 예전 브라우저에서 다른 아이디로 올렸던 자기 사진·자리를
     지금 계정으로 옮길 수 있어야 합니다. (서버에 이미 있는 다른 회원의 자료는 건드리지 않음) */
  function buildOwnerContext(myId, admin, extraIds, serverIds) {
    var mine = {};
    var mapped = [];
    mine[myId] = true;

    function consider(rawId) {
      var nid = normalizeId(rawId);
      if (!nid || mine[nid] || serverIds[nid]) return;
      mine[nid] = true;
      mapped.push(nid);
    }

    if (admin) {
      var users = safeParse(global.localStorage.getItem(LS_USERS), []);
      (Array.isArray(users) ? users : []).forEach(function (u) { if (u && u.id) consider(u.id); });
      (extraIds || []).forEach(consider);
      var cls = localClassroomRaw();
      if (cls && Array.isArray(cls.classes)) {
        cls.classes.forEach(function (entry) {
          (entry.seats || []).forEach(function (seat) { if (seat && seat.userId) consider(seat.userId); });
        });
      }
    }

    return {
      mapped: mapped,
      mine: function (rawId) { return Boolean(mine[normalizeId(rawId)]); },
      /* 내 것(또는 내 예전 아이디 것)이면 내 계정으로, 서버에 있는 다른 회원이면 그대로, 아니면 null */
      resolve: function (rawId) {
        var nid = normalizeId(rawId);
        if (!nid) return null;
        if (mine[nid]) return myId;
        return serverIds[nid] ? nid : null;
      }
    };
  }

  /* 교실 로컬 상태 → 서버 PATCH 형식. 서버에 없는 회원의 좌석은 건너뜁니다. */
  function migrateClassroom(ctx) {
    var raw = localClassroomRaw();
    if (!raw || !Array.isArray(raw.classes) || !raw.classes.length) return Promise.resolve(0);
    var seated = 0;
    var payload = raw.classes.map(function (cls, index) {
      var no = Number(String(cls.id || '').replace(/^c/, '')) || (index + 1);
      var used = {};
      var seats = [];
      for (var j = 0; j < MIGRATION_SEATS; j++) {
        var seat = (cls.seats || [])[j];
        if (!seat || !seat.userId) { seats.push(null); continue; }
        var target = ctx.resolve(seat.userId);
        if (!target || used[target]) { seats.push(null); continue; }
        used[target] = true;
        var msgs = Array.isArray(seat.msgs) ? seat.msgs.slice(0, 3) : (seat.msg ? [seat.msg] : []);
        seats.push({
          userId: target,
          skin: seat.skin || 'mint',
          msgs: msgs,
          msg: msgs[0] || '',
          accessory: (seat.accessory && typeof seat.accessory === 'object') ? seat.accessory : {}
        });
        seated++;
      }
      return { classNo: no, label: cls.label || cls.name || (no + '반'), seats: seats };
    });
    if (!seated) return Promise.resolve(0);
    return MosaicCloud.saveClassroom(payload).then(function () { return seated; }).catch(function () { return 0; });
  }

  function migrateLocal(user, options) {
    var opts = options || {};
    var report = { ok: false, profile: false, posts: 0, postsSkipped: 0, postsFailed: 0, classroom: 0, settings: false, has: null, mappedFrom: [], firstError: '' };
    if (active.kind !== 'r2') { report.reason = 'local_mode'; return Promise.resolve(report); }
    if (!user || !user.id) { report.reason = 'no_user'; return Promise.resolve(report); }

    var myId = normalizeId(user.id);
    var admin = roleForId(myId) === 'admin';

    return Promise.all([
      localSummary(myId),
      MosaicCloud.users('').then(function (res) {
        var ids = {};
        ((res && res.users) || []).forEach(function (u) { if (u && u.id) ids[normalizeId(u.id)] = true; });
        return ids;
      }).catch(function () { return {}; })
    ]).then(function (both) {
      var info = both[0];
      var serverIds = both[1];
      /* 내 계정 + (관리자면) 이 브라우저에만 있었던 예전 아이디를 내 것으로 묶습니다. */
      var ctx = buildOwnerContext(myId, admin, info.rowOwners, serverIds);
      report.mappedFrom = ctx.mapped;
      var migratable = 0;
      Object.keys(info.postsByUser).forEach(function (key) { if (ctx.mine(key)) migratable += info.postsByUser[key]; });
      report.has = {
        posts: migratable,
        postsTotal: info.postsTotal,
        postsByUser: info.postsByUser,
        idbPosts: info.idbPosts,
        lsPosts: info.lsPosts,
        idbError: info.idbError,
        classroomSeats: info.classroomSeats,
        hasSettings: info.hasSettings,
        profile: info.exists
      };
      var chain = Promise.resolve();

      /* 1) 프로필 */
      var lu = info.user;
      if (lu) {
        var patch = {};
        if (lu.avatar) patch.avatar = lu.avatar;
        if (lu.intro) patch.intro = cleanIntro(lu.intro);
        if (lu.links) patch.links = cleanLinks(lu.links);
        if (lu.xHandle) patch.xHandle = cleanHandle(lu.xHandle);
        if (lu.igHandle) patch.igHandle = cleanHandle(lu.igHandle);
        if (lu.defaultCategory && cleanCategory(lu.defaultCategory) !== 'all') patch.defaultCategory = cleanCategory(lu.defaultCategory);
        if (lu.displayId && lu.displayId !== user.displayId && Number(user.nicknameChangesLeft) > 0) patch.nickname = lu.displayId;
        if (Object.keys(patch).length) {
          chain = chain.then(function () {
            return MosaicAuth.updateProfile(patch).then(function () { report.profile = true; }).catch(function () { /* 무시 */ });
          });
        }
      }

      /* 2) 게시물 */
      chain = chain.then(function () {
        return readLocalPosts().then(function (rows) {
          var mine = rows.filter(function (row) { return ctx.mine(localPostOwnerKey(row)); });
          if (!mine.length) return null;
          return MosaicStore.listPosts().then(function (serverPosts) {
            var migratedIds = safeParse(global.localStorage.getItem(LS_MIGRATED_POSTS), {});
            if (!migratedIds || typeof migratedIds !== 'object') migratedIds = {};
            var queue = [];
            mine.sort(function (a, b) { return (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0); });
            mine.forEach(function (row) {
              // 자동 이관은 한 번 올린 게시물을 다시 올리지 않고,
              // 관리자의 '다시 가져오기'(force)는 서버에 없는 것만 다시 올립니다.
              if (migratedIds[row.id] && opts.force !== true) { report.postsSkipped++; return; }
              var dup = (serverPosts || []).some(function (saved) {
                return normalizeId(saved.userId) === myId &&
                  Math.abs((Number(saved.createdAt) || 0) - (Number(row.createdAt) || 0)) < 5000 &&
                  String(saved.text || '') === String(row.text || '') &&
                  (saved.mediaType || 'image') === (row.mediaType || 'image');
              });
              if (dup) { migratedIds[row.id] = 1; report.postsSkipped++; return; }
              queue.push(row);
            });
            var run = Promise.resolve();
            queue.forEach(function (row) {
              run = run.then(function () {
                var media = localPostMedia(row);
                if (!media.thumb) { report.postsFailed++; return null; }
                var payload = {
                  userId: myId,
                  displayId: user.displayId,
                  avatar: user.avatar || '',
                  category: cleanCategory(row.category || 'doll'),
                  tags: Array.isArray(row.tags) ? row.tags : [],
                  text: row.text || '',
                  mediaType: row.mediaType === 'video' ? 'video' : 'image',
                  hidden: Boolean(row.hidden),
                  width: row.width,
                  height: row.height,
                  thumbWidth: row.thumbWidth || row.width,
                  thumbHeight: row.thumbHeight || row.height,
                  thumbType: row.thumbType || 'image/webp',
                  fullType: row.fullType || 'image/webp',
                  bytes: row.bytes || {},
                  createdAt: Number(row.createdAt) || undefined,
                  thumb: media.thumb,
                  full: media.full,
                  video: media.video
                };
                return MosaicStore.addPost(payload).then(function () {
                  report.posts++;
                  migratedIds[row.id] = 1;
                  if (typeof opts.onProgress === 'function') {
                    try { opts.onProgress(report.posts, queue.length); } catch (err) { /* 무시 */ }
                  }
                }).catch(function (err) { report.postsFailed++; if (!report.firstError) report.firstError = (err && err.message) || '업로드 실패'; });
              });
            });
            return run.then(function () {
              try { global.localStorage.setItem(LS_MIGRATED_POSTS, JSON.stringify(migratedIds)); } catch (err) { /* 무시 */ }
            });
          });
        });
      });

      /* 3) 관리자 설정 + 교실(칠반 문구·좌석 배정) */
      chain = chain.then(function () {
        if (!admin) return null;
        var settingsPatch = info.settings;
        var step = Promise.resolve();
        if (settingsPatch) {
          step = MosaicStore.saveSettings(settingsPatch).then(function () { report.settings = true; }).catch(function () { /* 무시 */ });
        }
        return step.then(function () {
          return migrateClassroom(ctx).then(function (seated) { report.classroom = seated || 0; });
        });
      });

      return chain.then(function () {
        var did = report.posts > 0 || report.classroom > 0 || report.settings || report.profile;
        if (opts.force !== true && report.postsFailed === 0 && did) {
          try { global.localStorage.setItem(LS_MIGRATED, '1'); } catch (err) { /* 무시 */ }
        }
        report.ok = true;
        return report;
      });
    });
  }

  var MosaicMigration = {
    get on() { return active.kind === 'r2'; },
    flagKey: LS_MIGRATED,
    summary: function (id) { return localSummary(id); },
    /* 이 기기에 남아 있는 예전 프로필(닉네임·아바타 dataURL) — 사진 손상 시 복구용 */
    localProfile: function (id) {
      var direct = localUserById(id);
      if (direct) return Promise.resolve(direct);
      if (roleForId(normalizeId(id)) !== 'admin') return Promise.resolve(null);
      var users = safeParse(global.localStorage.getItem(LS_USERS), []);
      if (!Array.isArray(users) || !users.length) return Promise.resolve(null);
      var withAvatar = users.filter(function (u) { return u && u.avatar; });
      return Promise.resolve(withAvatar.length ? withAvatar[0] : users[0]);
    },
    run: function (user, options) { return migrateLocal(user, options); },
    done: function () {
      try { return global.localStorage.getItem(LS_MIGRATED) === '1'; } catch (err) { return false; }
    },
    reset: function () {
      try { global.localStorage.removeItem(LS_MIGRATED); } catch (err) { /* 무시 */ }
    },
    /* 이 기기에 아직 서버로 안 올라간 내 사진이 남아 있는지 (부팅 때 자동 재시도 판단) */
    pending: function (user) {
      if (active.kind !== 'r2' || !user || !user.id) return Promise.resolve(false);
      var myId = normalizeId(user.id);
      var admin = roleForId(myId) === 'admin';
      var migrated = safeParse(global.localStorage.getItem(LS_MIGRATED_POSTS), {});
      if (!migrated || typeof migrated !== 'object') migrated = {};
      var lsRows = safeParse(global.localStorage.getItem(LS_POSTS), []);
      var lsIds = Array.isArray(lsRows) ? lsRows.map(function (r) { return r && r.id; }).filter(Boolean) : [];
      /* 사진 Blob을 읽기 전에 키만 비교합니다(부팅 속도 보호). */
      return idbKeys().catch(function () { return []; }).then(function (keys) {
        var fresh = keys.concat(lsIds).filter(function (id) { return id && !migrated[id]; });
        if (!fresh.length) return false;
        return readLocalPostsDetailed().then(function (detail) {
        if (!detail.rows.length) return false;
        var byUser = {};
        detail.rows.forEach(function (row) {
          var key = localPostOwnerKey(row) || '(없음)';
          byUser[key] = (byUser[key] || 0) + 1;
        });
        return MosaicCloud.users('').then(function (res) {
          var ids = {};
          ((res && res.users) || []).forEach(function (u) { if (u && u.id) ids[normalizeId(u.id)] = true; });
          return ids;
        }).catch(function () { return {}; }).then(function (serverIds) {
          var ctx = buildOwnerContext(myId, admin, Object.keys(byUser), serverIds);
          return detail.rows.some(function (row) {
            return ctx.mine(localPostOwnerKey(row)) && !migrated[row.id];
          });
        });
        });
      }).catch(function () { return false; });
    },
    /* 이 아이디가 실서버에 이미 있는지 */
    onServer: function (id) {
      if (active.kind !== 'r2') return Promise.resolve(false);
      return MosaicCloud.users(id).then(function (res) {
        return ((res && res.users) || []).some(function (u) { return normalizeId(u.id) === normalizeId(id); });
      }).catch(function () { return false; });
    }
  };

  /* ======================================================================
     Facade — 앱이 쓰는 유일한 창구
     ====================================================================== */

  var savedConfig = safeParse(global.localStorage.getItem(LS_CONFIG), {});
  var pageConfig = window.MOSAIC_CONFIG || {};
  var config = merge({ mode: 'local', r2: { endpoint: '' } }, pageConfig);
  // 저장된 설정은 '실서버(r2)'를 고른 경우에만 우선합니다.
  // 예전 방문 때 local 로 저장돼 있어도 새 페이지가 r2를 지정하면 실서버로 연결됩니다.
  if (savedConfig && (savedConfig.mode === 'r2' || (savedConfig.r2 && savedConfig.r2.endpoint))) {
    config = merge(config, savedConfig);
  }
  // endpoint 없이 r2로 저장돼 있으면 local로 안전하게 되돌립니다.
  if (config.mode === 'r2' && !(config.r2 && config.r2.endpoint)) config.mode = 'local';

  var adapters = {
    local: new LocalAdapter(),
    r2: new R2Adapter(config.r2 || {})
  };
  var active = adapters[config.mode] ? adapters[config.mode] : adapters.local;

  var MosaicStore = {
    init: function () { return active.init(); },

    listPosts: function () { return active.listPosts(); },

    addPost: function (input) { return active.addPost(input); },

    deletePost: function (id) { return active.deletePost(id); },

    updatePost: function (id, patch) { return active.updatePost(id, patch); },

    listCategories: function () { return active.listCategories(); },

    createCategory: function (name) { return active.createCategory(name); },

    renameCategory: function (id, name) { return active.renameCategory(id, name); },

    deleteCategory: function (id) { return active.deleteCategory(id); },

    getSettings: function () { return active.getSettings(); },

    saveSettings: function (patch) { return active.saveSettings(patch); },

    /** 런타임 전환: MosaicStore.configure({mode:'r2', r2:{endpoint:'https://...'}}) */
    configure: function (options) {
      var next = merge({}, options || {});
      if (next.r2 && next.r2.endpoint) {
        adapters.r2 = new R2Adapter(merge(config.r2 || {}, next.r2));
        config.r2 = next.r2;
      }
      if (next.mode && adapters[next.mode]) {
        active = adapters[next.mode];
        config.mode = next.mode;
      }
      global.localStorage.setItem(LS_CONFIG, JSON.stringify({ mode: config.mode, r2: config.r2 }));
      return active.kind;
    },

    get mode() { return active.kind; }
  };

  var MosaicAuth = {
    signup: function (id, password, profile) { return active.signup(id, password, profile); },
    login: function (id, password, remember) { return active.login(id, password, remember); },
    logout: function () { return active.logout(); },
    currentUser: function () { return active.currentUser(); },
    updateProfile: function (patch) { return active.updateProfile(patch); },
    updateEmail: function (email) { return active.updateEmail(email); },
    forgotPassword: function (id, email) { return active.forgotPassword(id, email); },
    resetAvailability: function () { return active.resetAvailability(); },
    resetPassword: function (id, code, newPassword) { return active.resetPassword(id, code, newPassword); },
    changePassword: function (currentPassword, newPassword) { return active.changePassword(currentPassword, newPassword); },
    deleteAccount: function (password) { return active.deleteAccount(password); },
    restoreAccount: function (id, password, remember) { return active.restoreAccount(id, password, remember); },
    purgeExpired: function () { return active.purgeExpired(); },
    deletedUserIds: function () { return active.deletedUserIds(); },
    listUsers: function () { return active.listUsers(); },
    setBanned: function (userId, banned) { return active.setBanned(userId, banned); },
    setSuspended: function (userId, days) { return active.setSuspended(userId, days); }
  };

  global.MosaicStore = MosaicStore;
  global.MosaicAuth = MosaicAuth;
  global.MosaicCloud = MosaicCloud;
  global.MosaicMigration = MosaicMigration;
})(window);
