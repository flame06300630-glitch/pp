/* =========================================================================
   MOSAIC — classroom.js
   주술고전 가상 교실 (갤러리 상단 `교실` 탭)

   · 5×5 = 25석 × 기본 3반(1·2·3반) = 75석. 가득 차면 다음 반을 자동으로 만듭니다.
   · 가입한 아이디(userId)는 교실 전체에서 오직 1석만 차지합니다(이동 시 기존 자리 즉시 비움).
   · 저장 키: mosaic.classroom.v1 (갤러리의 mosaic.posts/users/... 키와 분리)
   · 좌석 한 칸: { userId | seedId, nick, skin, msg, at }
       userId  — 가입 회원의 아이디. 이름표는 항상 계정 닉네임(displayId)으로 동기화.
       seedId  — 시드 갤러리 작성자(계정 없음). 갤러리 보기는 displayId로 이동.
   · app.js가 교실 탭 진입/이탈과 가입·탈퇴·닉네임 변경 시 이 모듈을 호출합니다.
   ========================================================================= */
(function (global) {
  'use strict';

  var STORE_KEY = 'mosaic.classroom.v1';
  var ADMIN_KEY = 'mosaic.admin.session.v1';
  var SEATS_PER_CLASS = 25;
  var BASE_CLASSES = 3;

  /* 5행 × 5열 실측 좌표 (%) — 1024×1024 교실 이미지 기준 */
  var ROW_Y = [34.5, 47.3, 60.2, 74.6, 89.2];
  var ROW_X = [
    [22.1, 35.4, 48.6, 61.9, 75.2],
    [20.8, 34.7, 48.6, 62.5, 76.4],
    [19.4, 34.0, 48.6, 63.2, 77.8],
    [18.1, 33.3, 48.6, 63.8, 79.1],
    [16.8, 32.6, 48.6, 64.5, 80.4]
  ];
  var SEATS = [];
  for (var r = 0; r < 5; r++) {
    for (var c = 0; c < 5; c++) {
      SEATS.push({ id: r * 5 + c, row: r, col: c, x: ROW_X[r][c], y: ROW_Y[r] });
    }
  }

  var SKINS = [
    { id: 'mint', name: '민트', body: '#74d6b5', cheek: '#ff9eb5', glasses: false, hair: '' },
    { id: 'pink', name: '핑크', body: '#ff9ec7', cheek: '#ff66a3', glasses: false, hair: '' },
    { id: 'gold', name: '골드', body: '#f7c948', cheek: '#ff9070', glasses: false, hair: '' },
    { id: 'violet', name: '라일락', body: '#b592f7', cheek: '#ffa6c9', glasses: false, hair: '' },
    { id: 'blue', name: '블루', body: '#60a8ff', cheek: '#ffb0c8', glasses: false, hair: '' },
    { id: 'coral', name: '코랄', body: '#ff7f73', cheek: '#ffd0b8', glasses: false, hair: '' },
    { id: 'sky', name: '스카이', body: '#7ec8f5', cheek: '#ffc2d8', glasses: false, hair: '' },
    { id: 'orange', name: '오렌지', body: '#ff9a3c', cheek: '#ffd0b8', glasses: false, hair: '' },
    { id: 'gray', name: '회색', body: '#c3c8d0', cheek: '#ffa2bc', glasses: false, hair: '', eye: '#1b1b20', outline: 'rgba(255,255,255,0.75)' },
    { id: 'navy', name: '네이비', body: '#2f4a7a', cheek: '#ff9fb8', glasses: false, hair: '', eye: '#ffffff', outline: 'rgba(255,255,255,0.35)' },
    { id: 'black', name: '블랙', body: '#2b2b30', cheek: '#ff9fb8', glasses: false, hair: '', eye: '#ffffff', outline: 'rgba(255,255,255,0.35)' }
  ];

  /* 꾸미기 옵션 — 얼굴(안대·고죠 안대·안경) · 표정 · 머리 리본 · 두건·모자 */
  var EYE_STYLES = [
    { id: '', name: '없음' },
    { id: 'eyepatch', name: '안대' },
    { id: 'blindfold', name: '고죠 안대' },
    { id: 'glasses', name: '안경' },
    { id: 'glasses_white', name: '흰 안경' },
    { id: 'glasses_red', name: '빨간 안경' }
  ];
  var MASKS = [
    { id: '', name: '없음', color: '' },
    { id: 'white', name: '흰 마스크', color: '#ffffff' },
    { id: 'black', name: '검은 마스크', color: '#1b1b1f' }
  ];
  var BANGS = [
    { id: '', name: '없음' },
    { id: 'geto', name: '게토 앞머리' },
    { id: 'bowl', name: '바가지 앞머리' },
    { id: 'kkaennip', name: '깻잎 머리' }
  ];
  var RIBBONS = [
    { id: '', name: '없음', color: '' },
    { id: 'white', name: '흰색', color: '#ffffff' },
    { id: 'black', name: '검정', color: '#1b1b1f' },
    { id: 'red', name: '빨강', color: '#e5484d' },
    { id: 'pink', name: '분홍', color: '#ff8fbe' },
    { id: 'sky', name: '하늘', color: '#8fd0f7' }
  ];
  var HEADS = [
    { id: '', name: '없음', color: '' },
    { id: 'hood', name: '두건', color: '#2fb3a6' },
    { id: 'cap', name: '모자', color: '#3f4c6b' }
  ];
  var EXPRESSIONS = [
    { id: 'default', name: '기본' },
    { id: 'smile', name: '활짝' },
    { id: 'wink', name: '윙크' },
    { id: 'sparkle', name: '반짝' },
    { id: 'playful', name: '메롱' },
    { id: 'cool', name: '시크' }
  ];
  var EYE_IDS = EYE_STYLES.map(function (x) { return x.id; }).filter(Boolean);
  var RIBBON_IDS = RIBBONS.map(function (x) { return x.id; }).filter(Boolean);
  var HEAD_IDS = HEADS.map(function (x) { return x.id; }).filter(Boolean);
  var MASK_IDS = MASKS.map(function (x) { return x.id; }).filter(Boolean);
  var BANGS_IDS = BANGS.map(function (x) { return x.id; }).filter(Boolean);
  var EXPR_IDS = EXPRESSIONS.map(function (x) { return x.id; });

  function cleanAccessory(raw) {
    var obj = raw;
    if (typeof raw === 'string') {
      try { obj = raw ? JSON.parse(raw) : {}; } catch (err) { obj = {}; }
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) obj = {};
    var out = {};
    var eye = String(obj.eye || '').toLowerCase();
    if (EYE_IDS.indexOf(eye) !== -1) out.eye = eye;
    var ribbon = String(obj.ribbon || '').toLowerCase();
    if (RIBBON_IDS.indexOf(ribbon) !== -1) out.ribbon = ribbon;
    var head = String(obj.head || '').toLowerCase();
    if (HEAD_IDS.indexOf(head) !== -1) out.head = head;
    var mask = String(obj.mask || '').toLowerCase();
    if (MASK_IDS.indexOf(mask) !== -1) out.mask = mask;
    var bangs = String(obj.bangs || '').toLowerCase();
    if (BANGS_IDS.indexOf(bangs) !== -1) out.bangs = bangs;
    var expr = String(obj.expr || '').toLowerCase();
    if (expr && expr !== 'default' && EXPR_IDS.indexOf(expr) !== -1) out.expr = expr;
    return out;
  }

  function ribbonColor(id) {
    for (var i = 0; i < RIBBONS.length; i++) if (RIBBONS[i].id === id) return RIBBONS[i].color;
    return '';
  }

  var TEACHERS = {
    gojo: {
      id: 'gojo', name: '고죠 사토루', body: '#e8eef8', cheek: '#b9d3ff', glasses: true, hair: '#f7fbff',
      lines: ['자, 오늘 수업 시작할까~', '다들 집중 잘 하고 있네!', '질문 있는 사람 손 들어 봐', '조금만 더 하면 쉬는 시간~', '이 반 분위기 최고네!']
    },
    geto: {
      id: 'geto', name: '게토 스구루', body: '#f7ece6', cheek: '#f2b8b5', glasses: false, hair: '#181822',
      lines: ['사토루, 또 애들 두고 어디 간 건 아니지?', '자, 2반도 수업 시작할까', '다들 오늘 컨디션 어때?', '차 한 잔 마시면서 천천히 하자', '훌륭한 마음가짐이네']
    },
    shoko: {
      id: 'shoko', name: '이에이리 쇼코', body: '#f7ece6', cheek: '#e8b6b3', glasses: false, hair: '#7d563f',
      lines: ['다치면 바로 보건실로 와', '사토루랑 스구루, 또 말썽 피우지 마', '오늘 야근은 사양할게...', '다들 무리하지 말고 쉬면서 해', '반전술식은 만능이 아니라고']
    }
  };

  var TEACHER_LINE_KEY = 'mosaic.teacherLines.v1';

  /* 선생님별 말풍선 대사 — 서버(classroom_meta)에 저장된 값이 있으면 그것을,
     없으면 기본 대사를 씁니다. (로컬 모드는 localStorage) */
  function normalizeTeacherLines(raw) {
    var out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    Object.keys(TEACHERS).forEach(function (id) {
      if (!Array.isArray(raw[id])) return;
      var lines = [];
      raw[id].forEach(function (item) {
        var text = String(item == null ? '' : item).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 60);
        if (!text || lines.indexOf(text) !== -1 || lines.length >= 10) return;
        lines.push(text);
      });
      out[id] = lines;
    });
    return out;
  }

  function defaultTeacherLines() {
    var out = {};
    Object.keys(TEACHERS).forEach(function (id) { out[id] = TEACHERS[id].lines.slice(); });
    return out;
  }

  function linesFor(id) {
    var saved = teacherLines && Array.isArray(teacherLines[id]) ? teacherLines[id] : [];
    if (saved.length) return saved;
    var base = TEACHERS[id];
    return (base && base.lines && base.lines.length) ? base.lines : TEACHER_LINES;
  }

  function loadTeacherLines() {
    teacherLines = normalizeTeacherLines(safeParse(global.localStorage.getItem(TEACHER_LINE_KEY)));
  }

  function saveTeacherLinesLocal() {
    try { global.localStorage.setItem(TEACHER_LINE_KEY, JSON.stringify(teacherLines || {})); } catch (err) { /* 무시 */ }
  }

  function teacherForClass(cls, index) {
    if (cls && cls.id === 'c2') return TEACHERS.geto;
    if (cls && cls.id === 'c3') return TEACHERS.shoko;
    var order = [TEACHERS.gojo, TEACHERS.geto, TEACHERS.shoko];
    return order[(index || 0) % order.length];
  }

  /* 첫 화면이 휑하지 않도록 1반에 미리 앉아 있는 시드 갤러리 회원 7명 */
  var SEED_MEMBERS = {
    2: { seedId: 'bjd.atelier', nick: '흑장미 아뜰리에', skin: 'coral', msg: '흑장미 컨셉 준비 중' },
    6: { seedId: 'gojo.archive', nick: '고죠 아카이브', skin: 'blue', msg: '눈가리는 다음 컷에' },
    8: { seedId: 'plush.sukuna', nick: '솜쿠나', skin: 'gold', msg: '솜인형은 이불 위가 최고' },
    12: { seedId: 'doll.room', nick: '돌룸', skin: 'violet', msg: '새 BJD 첫 촬영 중' },
    14: { seedId: 'joint.diary', nick: '관절 일기', skin: 'mint', msg: '관절 라인 집중 관찰' },
    16: { seedId: 'yuji_doll', nick: '이타도리 덕질방', skin: 'blue', msg: '액션 포즈 연습 중' },
    22: { seedId: 'doll.bag', nick: '가방 속 친구들', skin: 'mint', msg: '키링 두 개 데리고 등교' }
  };

  var TEACHER_LINES = [
    '자, 오늘 수업 시작할까~',
    '다들 집중 잘 하고 있네!',
    '질문 있는 사람 손 들어 봐',
    '조금만 더 하면 쉬는 시간~',
    '이 반 분위기 최고네!'
  ];
  var CHAT_LINES = [
    '오늘도 열공 중!',
    '고죠 쌤 수업 재밌다',
    '매점 같이 가실 분~',
    '방금 출석 체크 완료!',
    '교실 분위기 너무 좋다',
    '잠깐 물 마시고 올게요',
    '새로 들어왔어요 👋'
  ];
  var TEACHER_SPOTS = [
    { x: 47.6, y: 21.6 }, { x: 36.0, y: 23.0 }, { x: 59.5, y: 23.0 },
    { x: 42.0, y: 24.4 }, { x: 54.0, y: 24.4 }, { x: 28.0, y: 23.4 }, { x: 67.0, y: 23.4 }
  ];

  var state = null;
  var teacherLines = null;
  var activeId = 'c1';
  var chat = true;
  var entered = false;
  var sheetMode = null;
  var sheetSeat = null;
  var draftSkin = null;
  var draftAccessory = {};
  var chatTimer = null;
  var teacherTimer = null;
  var els = {};

  /* 관리자(luce0723) 전용 자리 이동 모드
     moveMode  — 이동 모드 켜짐(상단 배너 표시)
     moveTarget — 옮길 캐릭터 { userId, nick }. 선택 전이면 null
     pendingSwap — 목적지에 다른 캐릭터가 있을 때 맞바꿈 확인 대기 { classNo, seatNo, nick } */
  var moveMode = false;
  var moveTarget = null;
  var pendingSwap = null;
  var movingBusy = false;

  /* ------------------------------------------------------------------ utils */
  function $(id) { return document.getElementById(id); }

  function safeParse(raw) {
    try {
      var value = JSON.parse(raw);
      return value == null ? null : value;
    } catch (err) { return null; }
  }

  function randomOf(list) { return list[Math.floor(Math.random() * list.length)]; }

  function hashStr(text) {
    var h = 5381;
    for (var i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
    return h;
  }

  function skinFor(key) {
    return SKINS[hashStr(String(key || 'guest')) % SKINS.length].id;
  }

  function skinById(id) {
    for (var i = 0; i < SKINS.length; i++) if (SKINS[i].id === id) return SKINS[i];
    return SKINS[0];
  }

  function skinName(id) {
    var s = skinById(id);
    return s ? s.name : '민트';
  }

  function seatKey(seat) {
    if (!seat) return '';
    return seat.userId ? 'u:' + seat.userId : seat.seedId ? 's:' + seat.seedId : '';
  }

  function memberKey(seat) {
    return seat && seat.userId ? seat.userId : seat && seat.seedId ? seat.seedId : '';
  }

  function isAdmin() {
    try {
      if (!global.MosaicAuth) return false;
      var me = global.MosaicAuth.currentUser();
      // 관리자는 luce0723 계정 하나뿐입니다. (예전 PIN 세션 키는 인정하지 않습니다)
      return Boolean(me && me.role === 'admin' &&
        String(me.id || '').trim().replace(/^@+/, '').toLowerCase() === 'luce0723');
    } catch (err) { return false; }
  }

  /* ---------------------------------------------------- 앞줄 금지 규칙(서버) */
  /* 서버 classroom_user_rules 의 no_front_row 회원은 앞줄(1~5번)에 앉을 수 없습니다.
     좌석 정보에 실려 오는 noFrontRow 로 판단하고, 규칙을 모르면 막지 않습니다(서버가 다시 거부). */
  var FRONT_SEATS = 5;

  function isFrontIndex(index) {
    return index >= 0 && index < FRONT_SEATS;
  }

  /* 지금 앞줄을 막아야 하는 대상 — 내가 규칙 회원이거나, 관리자가 규칙 회원을 옮기는 중 */
  function frontBlockFor() {
    if (isAdmin() && moveMode && moveTarget) {
      return Boolean(moveTarget.noFrontRow);
    }
    var me = global.MosaicAuth ? global.MosaicAuth.currentUser() : null;
    if (!me || !state) return false;
    var found = findUserSeat(me.id);
    return Boolean(found && found.seat && found.seat.noFrontRow);
  }

  /* ------------------------------------------------------------------ store */
  function makeClass(number) {
    return { id: 'c' + number, name: number + '반', label: number + '반', seats: new Array(SEATS_PER_CLASS).fill(null) };
  }

  function defaultStore() {
    var classes = [];
    for (var n = 1; n <= BASE_CLASSES; n++) classes.push(makeClass(n));
    Object.keys(SEED_MEMBERS).forEach(function (key) {
      var index = Number(key);
      var member = SEED_MEMBERS[key];
      classes[0].seats[index] = {
        seedId: member.seedId,
        nick: member.nick,
        skin: member.skin,
        msg: member.msg,
        at: 0
      };
    });
    return { v: 1, classes: classes, activeClassId: classes[0].id, chat: true, updatedAt: 0 };
  }

  function cleanSeat(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var seat = {};
    if (raw.userId) {
      seat.userId = String(raw.userId);
      seat.nick = String(raw.nick || raw.userId).slice(0, 20);
    } else if (raw.seedId) {
      seat.seedId = String(raw.seedId);
      seat.nick = String(raw.nick || raw.seedId).slice(0, 20);
    } else {
      return null;
    }
    seat.skin = skinById(raw.skin).id;
    var list = [];
    if (Array.isArray(raw.msgs)) {
      list = raw.msgs.map(function (m) { return String(m || '').trim().slice(0, 30); }).filter(Boolean).slice(0, 3);
    } else if (raw.msg) {
      var single = String(raw.msg || '').trim().slice(0, 30);
      if (single) list = [single];
    }
    seat.msgs = list;
    seat.msg = list[0] || '';
    seat.accessory = cleanAccessory(raw.accessory);
    seat.hideName = Boolean(raw.hideName);
    seat.hideNameLocked = Boolean(raw.hideNameLocked);
    seat.noFrontRow = Boolean(raw.noFrontRow);
    seat.at = Number(raw.at) || 0;
    return seat;
  }

  function seatMsgs(seat) {
    if (!seat) return [];
    if (Array.isArray(seat.msgs) && seat.msgs.length) return seat.msgs.filter(Boolean).slice(0, 3);
    return seat.msg ? [seat.msg] : [];
  }

  function pickSeatMsg(seat) {
    var list = seatMsgs(seat);
    if (!list.length) return '';
    return list[Math.floor(Math.random() * list.length)];
  }

  function dedupeSeats() {
    var seen = {};
    var changed = false;
    state.classes.forEach(function (cls) {
      cls.seats.forEach(function (seat, index) {
        if (!seat) return;
        var key = seatKey(seat);
        if (!key) { cls.seats[index] = null; changed = true; return; }
        if (seen[key]) { cls.seats[index] = null; changed = true; return; }
        seen[key] = true;
      });
    });
    return changed;
  }

  function normalizeStore(raw) {
    if (!raw || !Array.isArray(raw.classes) || !raw.classes.length) raw = defaultStore();
    var classes = [];
    raw.classes.forEach(function (entry, i) {
      if (!entry || typeof entry !== 'object') return;
      var seats = new Array(SEATS_PER_CLASS).fill(null);
      var source = Array.isArray(entry.seats) ? entry.seats : [];
      for (var j = 0; j < SEATS_PER_CLASS; j++) seats[j] = cleanSeat(source[j]);
      var name = String(entry.name || (i + 1) + '반').slice(0, 12);
      classes.push({
        id: String(entry.id || 'c' + (i + 1)),
        name: name,
        label: String(entry.label || name).slice(0, 16),
        seats: seats
      });
    });
    while (classes.length < BASE_CLASSES) classes.push(makeClass(classes.length + 1));

    var ids = {};
    classes.forEach(function (cls, i) {
      if (ids[cls.id]) cls.id = cls.id + '_' + i;
      ids[cls.id] = true;
    });

    var active = raw.activeClassId;
    if (!classes.some(function (cls) { return cls.id === active; })) active = classes[0].id;

    return {
      v: 1,
      classes: classes,
      activeClassId: active,
      chat: raw.chat !== false,
      updatedAt: Number(raw.updatedAt) || 0
    };
  }

  function load() {
    state = normalizeStore(safeParse(global.localStorage.getItem(STORE_KEY)));
    activeId = state.activeClassId;
    chat = state.chat;
    dedupeSeats();
    save();
  }

  function save() {
    if (!state) return;
    state.activeClassId = activeId;
    state.chat = chat;
    state.updatedAt = Date.now();
    try { global.localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (err) { /* 저장 실패는 무시 */ }
    if (cloudReady) pushCloudState();
  }

  /* ---------------------------------------------------- 실서버(R2/D1) 연동 */
  function cloudOn() {
    return Boolean(global.MosaicCloud && global.MosaicCloud.on);
  }

  var cloudReady = false;
  var cloudPushTimer = null;

  function classNoOf(cls) {
    var raw = String(cls && cls.id ? cls.id : '').replace(/^c/, '');
    var no = Number(raw);
    return no > 0 ? no : 0;
  }

  function buildPayload() {
    if (!state) return [];
    return state.classes.map(function (cls) {
      return {
        classNo: classNoOf(cls),
        label: cls.label || cls.name,
        seats: cls.seats.map(function (seat) {
          if (!seat || !seat.userId) return null;
          return { userId: seat.userId, skin: seat.skin, msgs: seatMsgs(seat), msg: seat.msg || '', accessory: seat.accessory || {} };
        })
      };
    }).filter(function (entry) { return entry.classNo > 0; });
  }

  function pushCloudState() {
    if (!cloudOn() || !state) return;
    if (cloudPushTimer) global.clearTimeout(cloudPushTimer);
    cloudPushTimer = global.setTimeout(function () {
      cloudPushTimer = null;
      var payload = buildPayload();
      global.MosaicCloud.saveClassroom(payload).then(function (res) {
        if (res && Array.isArray(res.classes)) applyServerState(res.classes);
      }).catch(function (err) {
        /* 앞줄 금지 규칙에 걸린 저장 — 서버 상태로 다시 맞춥니다(화면에 먼저 옮겨진 자리 되돌리기). */
        if (err && err.code === 'front_row_blocked') {
          adminToast((err && err.message) || '이 회원은 앞줄에 앉을 수 없어요.');
          refreshFromServer();
          return;
        }
        /* 다음 동기화에서 서버 상태로 돌아갑니다 */
      });
    }, 250);
  }

  /* 서버가 준 교실 상태를 그대로 화면·로컬 캐시에 반영합니다. */
  function applyServerState(classes, lines) {
    if (lines && typeof lines === 'object') {
      teacherLines = normalizeTeacherLines(lines);
      saveTeacherLinesLocal();
      if (entered && state) render();
    }
    if (!Array.isArray(classes) || !classes.length) return state;
    var list = classes.map(function (entry) {
      var no = Number(entry.classNo) || 0;
      var seats = new Array(SEATS_PER_CLASS).fill(null);
      var src = Array.isArray(entry.seats) ? entry.seats : [];
      for (var i = 0; i < SEATS_PER_CLASS; i++) {
        var seat = src[i];
        if (!seat || !seat.userId) continue;
        seats[i] = cleanSeat({
          userId: seat.userId, nick: seat.nick, skin: seat.skin,
          msgs: seat.msgs, msg: seat.msg, accessory: seat.accessory,
          hideName: seat.hideName, hideNameLocked: seat.hideNameLocked,
          noFrontRow: seat.noFrontRow, at: seat.at
        });
      }
      var label = String(entry.label || (no + '반')).slice(0, 16);
      return { id: 'c' + no, name: label, label: label, seats: seats };
    });
    var keep = state ? state.activeClassId : '';
    state = {
      v: 1,
      classes: list,
      activeClassId: keep,
      chat: state ? state.chat : true,
      updatedAt: Date.now()
    };
    if (!state.classes.some(function (cls) { return cls.id === state.activeClassId; })) state.activeClassId = state.classes[0].id;
    activeId = state.activeClassId;
    cloudReady = false;
    save();
    cloudReady = true;
    if (entered) render();
    return state;
  }

  function refreshFromServer() {
    if (!cloudOn()) return Promise.resolve(state);
    return global.MosaicCloud.classroom().then(function (res) {
      if (res && Array.isArray(res.classes)) applyServerState(res.classes, res.teacherLines);
      return state;
    }).catch(function () { return state; });
  }

  function currentClass() {
    for (var i = 0; i < state.classes.length; i++) {
      if (state.classes[i].id === activeId) return state.classes[i];
    }
    return state.classes[0];
  }

  function allEmptySeats() {
    var out = [];
    state.classes.forEach(function (cls) {
      cls.seats.forEach(function (seat, index) {
        if (!seat) out.push({ cls: cls, index: index });
      });
    });
    return out;
  }

  function findUserSeat(userId) {
    for (var i = 0; i < state.classes.length; i++) {
      var cls = state.classes[i];
      for (var j = 0; j < cls.seats.length; j++) {
        var seat = cls.seats[j];
        if (seat && seat.userId === userId) return { cls: cls, index: j, seat: seat };
      }
    }
    return null;
  }

  function occupiedCount(cls) {
    var n = 0;
    cls.seats.forEach(function (seat) { if (seat) n++; });
    return n;
  }

  function totalOccupied() {
    var n = 0;
    state.classes.forEach(function (cls) { n += occupiedCount(cls); });
    return n;
  }

  function addClass() {
    var number = 1;
    state.classes.forEach(function (cls) {
      var no = classNoOf(cls);
      if (no >= number) number = no + 1;
    });
    var id = 'c' + number;
    while (state.classes.some(function (cls) { return cls.id === id; })) {
      number += 1;
      id = 'c' + number;
    }
    var cls = makeClass(number);
    cls.id = id;
    state.classes.push(cls);
    return cls;
  }

  function removeUserEverywhere(userId) {
    var removed = false;
    state.classes.forEach(function (cls) {
      cls.seats.forEach(function (seat, index) {
        if (seat && seat.userId === userId) { cls.seats[index] = null; removed = true; }
      });
    });
    return removed;
  }

  /* 빈 좌석 중 무작위 1석. 자리가 없으면 다음 반을 만들고 그 반에서 고릅니다. */
  function assignUser(user) {
    var existing = findUserSeat(user.id);
    if (existing) {
      if (existing.seat.nick !== user.displayId) {
        existing.seat.nick = user.displayId;
        save();
      }
      return existing;
    }
    var empties = allEmptySeats();
    if (!empties.length) {
      addClass();
      empties = allEmptySeats();
    }
    var pick = randomOf(empties);
    var seat = {
      userId: user.id,
      nick: user.displayId,
      skin: skinFor(user.id),
      msg: '',
      accessory: {},
      at: Date.now()
    };
    pick.cls.seats[pick.index] = seat;
    return { cls: pick.cls, index: pick.index, seat: seat };
  }

  function syncUsers() {
    var auth = global.MosaicAuth;
    if (!auth || !state) return Promise.resolve(state);
    if (cloudOn()) return refreshFromServer();
    return Promise.resolve(auth.listUsers()).then(function (users) {
      var list = Array.isArray(users) ? users : [];
      var active = {};
      list.forEach(function (user) {
        if (!user || !user.id || user.deletedAt || user.banned) return;
        if (Number(user.suspendedUntil) > Date.now()) return;
        active[user.id] = user;
      });

      var changed = false;
      state.classes.forEach(function (cls) {
        cls.seats.forEach(function (seat, index) {
          if (!seat || !seat.userId) return;
          var user = active[seat.userId];
          if (!user) { cls.seats[index] = null; changed = true; return; }
          if (seat.nick !== user.displayId) { seat.nick = user.displayId; changed = true; }
        });
      });
      if (dedupeSeats()) changed = true;

      Object.keys(active).forEach(function (id) {
        if (!findUserSeat(id)) { assignUser(active[id]); changed = true; }
      });

      if (changed) {
        save();
        if (entered) render();
      }
      return state;
    }).catch(function () { return state; });
  }

  function releaseUser(userId) {
    if (!state || !userId) return;
    if (removeUserEverywhere(userId)) {
      save();
      if (entered) render();
    }
  }

  function moveUserTo(user, cls, index) {
    if (!user || !cls || cls.seats[index]) return false;
    var existing = findUserSeat(user.id);
    var skin = existing ? existing.seat.skin : skinFor(user.id);
    var accessory = existing ? cleanAccessory(existing.seat.accessory) : {};
    var msgs = existing ? seatMsgs(existing.seat) : [];
    var msg = msgs[0] || '';
    /* 이름표 숨김·앞줄 금지 규칙도 함께 옮겨 화면이 깜박이지 않게 합니다. */
    var hideName = existing ? Boolean(existing.seat.hideName) : false;
    var hideNameLocked = existing ? Boolean(existing.seat.hideNameLocked) : false;
    var noFrontRow = existing ? Boolean(existing.seat.noFrontRow) : false;
    removeUserEverywhere(user.id);
    cls.seats[index] = {
      userId: user.id,
      nick: user.displayId,
      skin: skin,
      msgs: msgs,
      msg: msg,
      accessory: accessory,
      hideName: hideName,
      hideNameLocked: hideNameLocked,
      noFrontRow: noFrontRow,
      at: Date.now()
    };
    activeId = cls.id;
    save();
    return true;
  }

  /* ------------------------------------------------ 관리자 자리 이동 모드 */
  /* 관리자(luce0723)가 다른 회원 캐릭터를 옮깁니다.
     · 상단 `자리 이동` 버튼 → 옮길 캐릭터 클릭 → 빈 책상(이동) 또는 다른 캐릭터 책상(맞바꿈 확인)
     · 서버에서는 POST /classroom/admin/move 한 번으로 끝납니다. */
  function armMove() {
    if (!isAdmin()) return;
    moveMode = true;
    moveTarget = null;
    pendingSwap = null;
    closeSheet();
    render();
  }

  function startMove(seat) {
    if (!isAdmin()) return;
    if (!seat || !seat.userId) {
      adminToast('계정이 있는 캐릭터만 옮길 수 있어요.');
      return;
    }
    moveMode = true;
    moveTarget = { userId: seat.userId, nick: seat.nick, noFrontRow: Boolean(seat.noFrontRow) };
    pendingSwap = null;
    closeSheet();
    render();
    adminToast(moveTarget.nick + ' 님 캐릭터를 옮기는 중이에요. 옮길 책상을 눌러 주세요.');
  }

  function cancelMove(quiet) {
    if (!moveMode) return;
    moveMode = false;
    moveTarget = null;
    pendingSwap = null;
    movingBusy = false;
    render();
    if (!quiet) adminToast('자리 이동을 취소했어요.');
  }

  /* 관리자(luce0723) 전용 — 캐릭터 이름표 숨김/보이기 */
  function toggleHideName(seat) {
    if (!isAdmin() || !seat || !seat.userId) return;
    if (seat.hideNameLocked) {
      adminToast('이 회원은 이름 숨김이 영구 고정되어 있어요.');
      return;
    }
    var next = !seat.hideName;
    var name = seat.nick;
    var done = function (shown) {
      render();
      if (sheetMode === 'other' && sheetSeat != null) openSheet('other', sheetSeat);
      adminToast(name + ' 님 이름표를 ' + (shown ? '다시 보여요.' : '가렸어요.'));
    };
    if (!cloudOn()) {
      seat.hideName = next;
      save();
      done(!next);
      return;
    }
    global.MosaicCloud.classroomHideName(seat.userId, next).then(function (res) {
      if (res && Array.isArray(res.classes)) applyServerState(res.classes);
      done(!next);
    }).catch(function (err) {
      adminToast((err && err.message) || '이름표 상태를 바꾸지 못했어요.');
    });
  }

  function askMove(cls, index, seat) {
    if (!moveTarget || movingBusy) return;
    var classNo = classNoOf(cls);
    var seatNo = index + 1;
    if (!classNo) return;
    if (seat && seat.userId) {
      /* 다른 캐릭터가 앉은 책상 → 두 사람 자리를 맞바꿉니다(배너에서 한 번 더 확인). */
      pendingSwap = { classNo: classNo, seatNo: seatNo, nick: seat.nick };
      render();
      return;
    }
    commitAdminMove(classNo, seatNo, false);
  }

  function commitAdminMove(classNo, seatNo, swap) {
    var target = moveTarget;
    if (!target || movingBusy) return;
    var where = '';
    state.classes.forEach(function (item) {
      if (classNoOf(item) === classNo) where = (item.label || item.name) + ' ' + seatNo + '번';
    });
    movingBusy = true;
    if (els.moveConfirm) els.moveConfirm.disabled = true;

    if (!cloudOn()) {
      var ok = localAdminMove(target.userId, classNo, seatNo);
      movingBusy = false;
      if (els.moveConfirm) els.moveConfirm.disabled = false;
      moveMode = false;
      moveTarget = null;
      pendingSwap = null;
      render();
      adminToast(ok ? (target.nick + ' 님을 ' + where + '으로 옮겼어요' + (swap ? ' (자리 맞바꿈)' : '')) : '자리를 옮기지 못했어요.');
      return;
    }

    global.MosaicCloud.classroomAdminMove(target.userId, classNo, seatNo, swap).then(function (res) {
      movingBusy = false;
      if (els.moveConfirm) els.moveConfirm.disabled = false;
      moveMode = false;
      moveTarget = null;
      pendingSwap = null;
      if (res && Array.isArray(res.classes)) applyServerState(res.classes);
      else render();
      var swapped = res && res.swappedWith && res.swappedWith.userId;
      adminToast(target.nick + ' 님을 ' + where + '으로 옮겼어요' + (swapped ? ' · 자리를 맞바꿨어요' : ''));
    }).catch(function (err) {
      movingBusy = false;
      if (els.moveConfirm) els.moveConfirm.disabled = false;
      if (err && err.code === 'seat_taken') {
        /* 화면이 낡아 다른 캐릭터가 앉아 있던 자리 — 맞바꿈 확인 단계로 안내 */
        pendingSwap = { classNo: classNo, seatNo: seatNo, nick: (err.occupant && err.occupant.nick) || '다른 캐릭터' };
        render();
        adminToast('그 자리에는 ' + pendingSwap.nick + ' 님이 앉아 있어요. 맞바꾸기로 다시 시도해 주세요.');
        return;
      }
      moveMode = false;
      moveTarget = null;
      pendingSwap = null;
      render();
      adminToast((err && err.message) || '자리를 옮기지 못했어요.');
      refreshFromServer();
    });
  }

  /* 로컬(단독 실행) 모드용 — 서버 없이 화면·localStorage에서 자리 이동/맞바꿈 */
  function localAdminMove(userId, classNo, seatNo) {
    if (!state) return false;
    var destCls = null;
    var from = null;
    state.classes.forEach(function (cls) {
      if (classNoOf(cls) === classNo) destCls = cls;
      cls.seats.forEach(function (seat, index) {
        if (seat && seat.userId === userId) from = { cls: cls, index: index, seat: seat };
      });
    });
    if (!destCls || !from) return false;
    var destIndex = seatNo - 1;
    var occupant = destCls.seats[destIndex] || null;
    if (occupant && occupant.userId === userId) return true;
    destCls.seats[destIndex] = from.seat;
    from.cls.seats[from.index] = occupant;
    activeId = destCls.id;
    save();
    return true;
  }

  function renderMoveBar() {
    var admin = isAdmin();
    if (els.moveBtn) {
      els.moveBtn.hidden = !admin;
      els.moveBtn.setAttribute('aria-pressed', String(Boolean(moveMode && admin)));
      els.moveBtn.textContent = moveMode && admin ? '이동 취소' : '자리 이동';
    }
    if (!els.moveBar) return;
    if (!admin || !moveMode) {
      els.moveBar.hidden = true;
      if (els.moveConfirm) els.moveConfirm.hidden = true;
      return;
    }
    els.moveBar.hidden = false;
    var text = '';
    var canConfirm = false;
    if (pendingSwap) {
      var clsLabel = '';
      state.classes.forEach(function (item) {
        if (classNoOf(item) === pendingSwap.classNo) clsLabel = item.label || item.name;
      });
      text = (clsLabel ? clsLabel + ' ' : '') + pendingSwap.seatNo + '번에는 ' + pendingSwap.nick +
        ' 님이 앉아 있어요. ' + (moveTarget ? moveTarget.nick + ' 님과 ' : '') + '자리를 맞바꿀까요?';
      canConfirm = true;
    } else if (moveTarget) {
      text = moveTarget.nick + ' 님을 옮기는 중 · 빈 책상 또는 다른 캐릭터 책상을 누르세요.';
    } else {
      text = '자리 이동 · 옮길 캐릭터를 먼저 눌러 주세요.';
    }
    if (els.moveBarText) els.moveBarText.textContent = text;
    if (els.moveConfirm) els.moveConfirm.hidden = !canConfirm;
  }

  /* ------------------------------------------------------------------- svg */
  /* 표정별 눈·입 */
  function memberFace(eyeColor, expr) {
    var glint = '<circle cx="17.8" cy="20" r="0.9" fill="#ffffff"/><circle cx="31.8" cy="20" r="0.9" fill="#ffffff"/>';
    if (expr === 'smile') {
      return '<path d="M13.6 21.8 Q17 17.6 20.4 21.8" fill="none" stroke="' + eyeColor + '" stroke-width="2.2" stroke-linecap="round"/>' +
        '<path d="M27.6 21.8 Q31 17.6 34.4 21.8" fill="none" stroke="' + eyeColor + '" stroke-width="2.2" stroke-linecap="round"/>' +
        '<path d="M19.4 25.4 Q24 30.6 28.6 25.4 Z" fill="' + eyeColor + '"/>';
    }
    if (expr === 'wink') {
      return '<circle cx="17" cy="21" r="2.6" fill="' + eyeColor + '"/><circle cx="17.8" cy="20" r="0.9" fill="#ffffff"/>' +
        '<path d="M27.4 21.6 Q31 17.4 34.6 21.6" fill="none" stroke="' + eyeColor + '" stroke-width="2.2" stroke-linecap="round"/>' +
        '<path d="M21 26.2 Q24 29 27 26.2" fill="none" stroke="' + eyeColor + '" stroke-width="1.8" stroke-linecap="round"/>';
    }
    if (expr === 'sparkle') {
      function star(cx, cy) {
        return '<path d="M' + cx + ' ' + (cy - 4.3) + ' L' + (cx + 1.5) + ' ' + (cy - 1.5) + ' L' + (cx + 4.3) + ' ' + cy +
          ' L' + (cx + 1.5) + ' ' + (cy + 1.5) + ' L' + cx + ' ' + (cy + 4.3) + ' L' + (cx - 1.5) + ' ' + (cy + 1.5) +
          ' L' + (cx - 4.3) + ' ' + cy + ' L' + (cx - 1.5) + ' ' + (cy - 1.5) + ' Z" fill="' + eyeColor + '"/>';
      }
      return star(17, 21) + star(31, 21) +
        '<path d="M20 26 Q24 30 28 26" fill="none" stroke="' + eyeColor + '" stroke-width="1.8" stroke-linecap="round"/>';
    }
    if (expr === 'playful') {
      return '<circle cx="17" cy="21" r="2.6" fill="' + eyeColor + '"/>' +
        '<circle cx="31" cy="21" r="2.6" fill="' + eyeColor + '"/>' + glint +
        '<path d="M19.6 25.4 Q24 30.2 28.4 25.4 Z" fill="#ef7f92"/>' +
        '<path d="M22.4 28.2 Q24 31.8 25.6 28.2 Z" fill="#ff9fb0"/>';
    }
    if (expr === 'cool') {
      return '<rect x="14" y="19.6" width="6" height="2.4" rx="1.2" fill="' + eyeColor + '"/>' +
        '<rect x="28" y="19.6" width="6" height="2.4" rx="1.2" fill="' + eyeColor + '"/>' +
        '<path d="M21 27.4 Q24 27 27 27.4" fill="none" stroke="' + eyeColor + '" stroke-width="1.8" stroke-linecap="round"/>';
    }
    return '<circle cx="17" cy="21" r="2.6" fill="' + eyeColor + '"/>' +
      '<circle cx="31" cy="21" r="2.6" fill="' + eyeColor + '"/>' + glint +
      '<path d="M21 26.5 Q24 29 27 26.5" fill="none" stroke="' + eyeColor + '" stroke-width="1.8" stroke-linecap="round"/>';
  }

  /* 두건(머리끈) · 모자(니트캡) — 검정·네이비 몸통 위에서도 윤곽이 보이도록 진한 테두리를 둡니다. */
  function headwearSvg(id) {
    if (id === 'hood') {
      return '<g stroke="#14655f" stroke-width="0.9" stroke-linejoin="round" stroke-linecap="round">' +
        '<path d="M9 23 A15 15 0 0 1 39 23 Q37 15.8 31.4 13.6 Q27.4 17.2 24 14 Q20.6 17.2 16.6 13.6 Q11 15.8 9 23 Z" fill="#2fb3a6"/>' +
        '<circle cx="37.6" cy="17.2" r="2.3" fill="#2fb3a6"/>' +
        '<path d="M38.6 18.6 Q41.4 20.6 42 24.4 Q39.6 23 38 21 Z" fill="#2fb3a6"/>' +
        '<path d="M36.4 18.8 Q35.4 21.8 33.4 23.6 Q35.6 22.4 37.4 22.2 Z" fill="#2fb3a6"/>' +
        '</g>' +
        '<path d="M13.2 12.4 Q18.4 10.4 23.6 10.6" fill="none" stroke="rgba(255,255,255,0.4)" stroke-width="0.8" stroke-linecap="round"/>';
    }
    if (id === 'cap') {
      /* 귀여운 야구 모자(볼캡) — 살짝 옆으로 쓴 모양: 챙을 먼저 깔고 그 위에 둥근 크라운을 덮어 챙이 자연스럽게 뻗어 나옵니다 */
      return '<g stroke-linejoin="round" stroke-linecap="round">' +
        '<path d="M28.6 10.8 C35.0 11.4 40.6 13.0 43.0 16.0 C44.0 17.2 43.2 18.6 41.6 18.8 C37.0 19.4 32.8 18.6 29.6 17.2 Z" fill="#32405e" stroke="#1f2739" stroke-width="0.95"/>' +
        '<path d="M10.6 14.8 C10.0 6.2 16.4 3.2 23.4 3.4 C30.6 3.6 36.8 6.6 36.4 15.0 C32.2 15.8 28.0 16.0 23.6 15.8 C18.4 15.6 13.8 15.4 10.6 14.8 Z" fill="#41527a" stroke="#232d44" stroke-width="0.95"/>' +
        '<path d="M35.6 12.2 C38.4 13.2 40.8 14.6 42.4 16.4" fill="none" stroke="rgba(255,255,255,0.24)" stroke-width="0.9"/>' +
        '<path d="M35.8 12.8 C38.2 13.9 40.2 15.2 41.8 16.9" fill="none" stroke="rgba(0,0,0,0.14)" stroke-width="0.9"/>' +
        '<path d="M23.2 3.8 C23.2 8.0 23.2 12.2 23.4 15.6" fill="none" stroke="rgba(255,255,255,0.18)" stroke-width="0.8"/>' +
        '<path d="M15.6 5.8 C13.8 8.2 12.8 10.8 12.8 14.0" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="0.7"/>' +
        '<path d="M30.8 6.4 C32.6 8.4 33.6 10.6 33.8 12.8" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="0.7"/>' +
        '<path d="M13.2 8.4 C16.4 6.2 19.6 5.4 22.4 5.4" fill="none" stroke="rgba(255,255,255,0.3)" stroke-width="0.9"/>' +
        '<circle cx="23.4" cy="3.4" r="1.7" fill="#41527a" stroke="#232d44" stroke-width="0.8"/>' +
        '</g>';
    }
    return '';
  }

  /* 앞머리 — 게토(오른쪽 한 가닥) · 바가지(bowl) · 깻잎(kkaennip)
     인형(치비) 비율에 맞춘 통통하고 동글동글한 볼륨. 어두운 캐릭터 위에서도 윤곽이
     뭉개지지 않도록 밝은 테두리를 깔고, 모든 모서리는 같은 색 테두리로 둥글립니다. */
  function bangsPalette(skin) {
    var dark = !!(skin && skin.eye === '#ffffff');
    var hairUrl = skin && skin.id ? 'crh_' + skin.id : '';
    if (dark) {
      return {
        dark: true,
        hairUrl: hairUrl,
        fill: '#4a4a5c',
        rim: '',
        gloss: 'rgba(255,255,255,0.34)',
        soft: 'rgba(255,255,255,0.22)',
        sep: 'rgba(255,255,255,0.16)'
      };
    }
    return {
      dark: false,
      hairUrl: hairUrl,
      fill: '#26262f',
      rim: '',
      gloss: 'rgba(255,255,255,0.26)',
      soft: 'rgba(255,255,255,0.15)',
      sep: 'rgba(0,0,0,0.22)'
    };
  }

  /* 머리카락 한 덩어리 — 뒤에 밝은 테두리를 깔고, 같은 색 굵은 테두리로 모서리를 둥글게 */
  function hairBlob(path, pal) {
    var out = '';
    if (pal.rim) {
      out += '<path d="' + path + '" fill="none" stroke="' + pal.rim + '" stroke-width="2.9" stroke-linejoin="round" stroke-linecap="round"/>';
    }
    var paint = pal.hairUrl ? 'url(#' + pal.hairUrl + ')' : pal.fill;
    out += '<path d="' + path + '" fill="' + paint + '" stroke="' + paint + '" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/>';
    return out;
  }

  function bangsSvg(id, skin) {
    if (!id) return '';
    var pal = bangsPalette(skin);
    var gloss = pal.gloss;
    var soft = pal.soft;
    var open = '<g stroke-linejoin="round" stroke-linecap="round">';

    if (id === 'bowl') {
      /* 통통한 몽글 바가지 — 머리 윗곡선을 넉넉히 덮고 앞단은 동글동글 물결 */
      var bowlCap = 'M8.2 18.6 C7.4 12.6 14.4 5.4 24 5.4 C33.6 5.4 40.6 12.6 39.8 18.6 ' +
        'C39.2 17.4 37.8 16.8 35.8 16.8 ' +
        'C33.2 16.8 31.2 17.5 28.8 17.5 ' +
        'C26.8 17.5 25.2 16.5 24.0 16.5 ' +
        'C22.8 16.5 21.2 17.5 19.2 17.5 ' +
        'C16.8 17.5 14.8 16.8 12.4 16.8 ' +
        'C10.2 16.8 8.8 17.4 8.2 18.6 Z';
      return open +
        hairBlob(bowlCap, pal) +
        '<path d="M12.2 13.4 C15.6 9.4 20.0 7.6 24.4 7.6" fill="none" stroke="' + gloss + '" stroke-width="1.3"/>' +
        '<path d="M29.8 8.2 C33.2 9.8 35.6 12.6 36.6 16.0" fill="none" stroke="' + soft + '" stroke-width="0.9"/>' +
        '<path d="M20.4 12.2 C19.6 13.6 19.4 14.8 19.6 16.0" fill="none" stroke="' + soft + '" stroke-width="0.8"/>' +
        '</g>';
    }

    if (id === 'kkaennip') {
      /* 깻잎머리 — 정수리 오른쪽에서 왼쪽 관자까지 사선으로 한 번에 덮는 한 덩어리(꼬리·삐죽 없음) */
      var leafSweep = 'M8.7 24.4 ' +
        'C8.5 15.8 14.8 8.0 24.0 8.0 ' +
        'C28.9 8.0 32.7 9.7 34.9 12.3 ' +
        'C31.6 14.1 28.6 16.3 24.6 18.7 ' +
        'C20.3 21.3 15.3 23.3 11.2 24.5 ' +
        'C10.2 24.8 9.2 24.8 8.7 24.4 Z';
      return open +
        hairBlob(leafSweep, pal) +
        '<path d="M14.6 14.8 C16.6 11.8 19.2 10.4 22.6 10.6" fill="none" stroke="' + gloss + '" stroke-width="1.2" stroke-linecap="round"/>' +
        '</g>';
    }

    if (id !== 'geto') return '';
    /* 게토 — 윗머리(정수리 덮개) 없이, 정수리 살짝 오른쪽에서 오른쪽 눈 옆을 스치며
       아래로 살짝 휘어 끝이 가늘고 뾰족하게 떨어지는 딱 한 가닥 */
    var getoStrand = 'M26.2 8.3 ' +
      'C30.0 8.8 34.0 10.6 35.0 13.4 ' +
      'C35.8 15.8 35.9 18.8 35.6 21.2 ' +
      'C35.2 24.2 34.6 27.2 34.2 29.2 ' +
      'C33.9 30.6 33.4 31.5 32.8 32.2 ' +
      'C33.2 30.6 33.6 28.6 33.8 26.4 ' +
      'C34.1 23.2 34.0 19.8 33.6 16.6 ' +
      'C33.0 12.8 30.0 9.7 26.2 8.3 Z';
    var getoEdge = pal.dark
      ? '<path d="' + getoStrand + '" fill="none" stroke="rgba(255,255,255,0.18)" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>'
      : '';
    return open +
      getoEdge +
      hairBlob(getoStrand, pal) +
      '<path d="M30.6 12.4 C32.8 14.1 33.8 17.0 33.7 20.2" fill="none" stroke="' + gloss + '" stroke-width="0.75"/>' +
      '<path d="M33.7 23.4 C33.4 26.0 33.1 28.0 32.8 29.4" fill="none" stroke="' + pal.sep + '" stroke-width="0.55"/>' +
      '</g>';
  }

  /* 리본 — 각지지 않은 몽글몽글한 곡선(통통한 날개 + 동그란 매듭 + 부드러운 꼬리) */
  function ribbonSvg(color, edge) {
    var glow = color === '#ffffff' ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.38)';
    return '<g transform="translate(32.2,9.2)" stroke="' + edge + '" stroke-width="0.85">' +
      '<ellipse cx="-4.4" cy="5.8" rx="2.3" ry="3.4" transform="rotate(-14 -4.4 5.8)" fill="' + color + '"/>' +
      '<ellipse cx="4.4" cy="5.8" rx="2.3" ry="3.4" transform="rotate(14 4.4 5.8)" fill="' + color + '"/>' +
      '<ellipse cx="-5.2" cy="0.2" rx="5.3" ry="4.1" transform="rotate(-15 -5.2 0.2)" fill="' + color + '"/>' +
      '<ellipse cx="5.2" cy="0.2" rx="5.3" ry="4.1" transform="rotate(15 5.2 0.2)" fill="' + color + '"/>' +
      '<ellipse cx="0" cy="1.2" rx="2.9" ry="2.7" fill="' + color + '"/>' +
      '<ellipse cx="-6" cy="-1.1" rx="2.1" ry="1.2" fill="' + glow + '" stroke="none"/>' +
      '<ellipse cx="6" cy="-1.1" rx="2.1" ry="1.2" fill="' + glow + '" stroke="none"/>' +
      '<ellipse cx="-0.9" cy="0.2" rx="1.1" ry="0.7" fill="' + glow + '" stroke="none"/>' +
      '</g>';
  }

  /* 안대 · 고죠 안대 · 안경(검정·흰·빨강) · 마스크(흙·검) · 두건 · 모자 · 머리 리본 */
  function accessorySvg(accessory, skin) {
    var acc = cleanAccessory(accessory);
    var out = '';
    out += headwearSvg(acc.head);
    if (acc.ribbon) {
      var color = ribbonColor(acc.ribbon) || '#ff8fbe';
      var edge = acc.ribbon === 'white' ? 'rgba(20,20,20,0.35)' : 'rgba(0,0,0,0.18)';
      out += ribbonSvg(color, edge);
    }
    if (acc.eye === 'eyepatch') {
      out += '<path d="M10.2 15.4 L36.4 11.8" stroke="#1b1b1f" stroke-width="2.2" stroke-linecap="round"/>' +
        '<ellipse cx="30.4" cy="21" rx="5.8" ry="4.8" fill="#1b1b1f"/>' +
        '<ellipse cx="28.8" cy="19.6" rx="1.6" ry="1.1" fill="rgba(255,255,255,0.22)"/>';
    }
    if (acc.eye === 'blindfold') {
      /* 고죠 사토루 스타일 — 두 눈을 가로지르는 검정 천 안대 */
      out += '<path d="M9.4 18.2 Q24 15.4 38.6 18.2 L38.6 22.6 Q24 25.2 9.4 22.6 Z" fill="#15151b"/>' +
        '<path d="M11 18.9 Q24 16.9 37 18.9" fill="none" stroke="rgba(255,255,255,0.24)" stroke-width="0.9" stroke-linecap="round"/>' +
        '<path d="M11.6 22.2 Q24 24 36.4 22.2" fill="none" stroke="rgba(255,255,255,0.1)" stroke-width="0.8" stroke-linecap="round"/>';
    }
    if (acc.eye === 'glasses' || acc.eye === 'glasses_white' || acc.eye === 'glasses_red') {
      var frame = acc.eye === 'glasses_white' ? '#ffffff' : (acc.eye === 'glasses_red' ? '#e5342f' : '#1b1b1f');
      var rim = acc.eye === 'glasses_white' ? '<g fill="none" stroke="#9aa0a8" stroke-width="2.6">' +
        '<rect x="11.4" y="17.8" width="10.4" height="7.2" rx="2.4"/>' +
        '<rect x="26.2" y="17.8" width="10.4" height="7.2" rx="2.4"/>' +
        '<line x1="21.8" y1="21" x2="26.2" y2="21"/>' +
        '<line x1="11.4" y1="19.4" x2="8.8" y2="18.2"/>' +
        '<line x1="36.6" y1="19.4" x2="39.2" y2="18.2"/>' +
        '</g>' : '';
      out += rim + '<g fill="none" stroke="' + frame + '" stroke-width="1.4">' +
        '<rect x="11.4" y="17.8" width="10.4" height="7.2" rx="2.4"/>' +
        '<rect x="26.2" y="17.8" width="10.4" height="7.2" rx="2.4"/>' +
        '<line x1="21.8" y1="21" x2="26.2" y2="21"/>' +
        '<line x1="11.4" y1="19.4" x2="8.8" y2="18.2"/>' +
        '<line x1="36.6" y1="19.4" x2="39.2" y2="18.2"/>' +
        '</g>';
    }
    if (acc.mask === 'white' || acc.mask === 'black') {
      /* 원래의 귀여운 곡선형 마스크 — 볼록한 코 부분과 둥근 턱선 */
      var isWhite = acc.mask === 'white';
      var maskFill = isWhite ? '#ffffff' : '#1b1b1f';
      var maskEdge = isWhite ? '#b9bec6' : 'rgba(255,255,255,0.26)';
      out += '<path d="M14.8 23.6 Q24 22.4 33.2 23.6 Q33.2 30.6 24 32.2 Q14.8 30.6 14.8 23.6 Z" fill="' + maskFill + '" stroke="' + maskEdge + '" stroke-width="0.9" stroke-linejoin="round"/>' +
        '<path d="M15.8 24.4 Q24 23.4 32.2 24.4" fill="none" stroke="' + (isWhite ? '#dcdfe4' : 'rgba(255,255,255,0.22)') + '" stroke-width="0.8" stroke-linecap="round"/>' +
        '<path d="M16.4 25.6 Q18.4 29.4 21 30.8" fill="none" stroke="' + (isWhite ? '#e4e7eb' : 'rgba(255,255,255,0.14)') + '" stroke-width="0.7" stroke-linecap="round"/>' +
        '<path d="M31.6 25.6 Q29.6 29.4 27 30.8" fill="none" stroke="' + (isWhite ? '#e4e7eb' : 'rgba(255,255,255,0.14)') + '" stroke-width="0.7" stroke-linecap="round"/>' +
        '<path d="M14.9 25 L11.4 23.6" fill="none" stroke="' + maskEdge + '" stroke-width="0.8" stroke-linecap="round"/>' +
        '<path d="M33.1 25 L36.6 23.6" fill="none" stroke="' + maskEdge + '" stroke-width="0.8" stroke-linecap="round"/>';
    }
    return out;
  }

  function skinSvg(skinId, accessory) {
    var skin = TEACHERS[skinId] || skinById(skinId);
    var acc = cleanAccessory(accessory);
    var isGeto = skinId === 'geto';
    var isShoko = skinId === 'shoko';
    /* 네이비·블랙처럼 진한 몸통은 눈·입을 밝게 그립니다. */
    var eyeColor = skin.eye || '#1e1b18';
    var darkSkin = eyeColor === '#ffffff';

    var backHair = isShoko
      ? '<path d="M8 14 Q6 32 9 43 L39 43 Q42 32 40 14 Q36 5 24 6 Q12 5 8 14 Z" fill="#6b3e2e"/>'
      : (isGeto
        ? '<circle cx="24" cy="6" r="4.8" fill="#181822"/>' +
          '<path d="M9 17 Q8 30 12 36 L36 36 Q40 30 39 17 Z" fill="#181822"/>'
        : '');

    var outfit = '';
    if (isGeto) {
      /* 검은 원형 귀 피어싱만 유지 (입 아래 옷은 제거) */
      outfit = '<circle cx="9.2" cy="24" r="2.1" fill="#111116" stroke="#ffffff" stroke-width="0.5"/>' +
        '<circle cx="38.8" cy="24" r="2.1" fill="#111116" stroke="#ffffff" stroke-width="0.5"/>';
    } else if (isShoko) {
      /* 하얀 의사 가운(백의)만 깔끔하게 */
      outfit = '<path d="M10 32 Q24 42 38 32 L36 40 Q24 43 12 40 Z" fill="#ffffff" stroke="#d4d4d8" stroke-width="0.8"/>';
    }

    var glasses = skin.glasses
      ? '<rect x="11" y="18" width="10" height="6" fill="#171c26"/>' +
        '<rect x="27" y="18" width="10" height="6" fill="#171c26"/>' +
        '<line x1="21" y1="21" x2="27" y2="21" stroke="#171c26" stroke-width="2"/>'
      : (isGeto
        ? '<path d="M13 21 Q16.5 19.2 20 21" fill="none" stroke="#181822" stroke-width="2" stroke-linecap="round"/>' +
          '<path d="M28 21 Q31.5 19.2 35 21" fill="none" stroke="#181822" stroke-width="2" stroke-linecap="round"/>'
        : (isShoko
          ? '<path d="M14 23.8 Q17 25 20 23.8" fill="none" stroke="#9e8780" stroke-width="1" opacity="0.7"/>' +
            '<path d="M28 23.8 Q31 25 34 23.8" fill="none" stroke="#9e8780" stroke-width="1" opacity="0.7"/>' +
            '<path d="M14.2 20.5 L19.8 20.5 A2.8 2.6 0 0 1 14.2 20.5 Z" fill="#1e1b18"/>' +
            '<path d="M28.2 20.5 L33.8 20.5 A2.8 2.6 0 0 1 28.2 20.5 Z" fill="#1e1b18"/>' +
            '<line x1="13.5" y1="20.5" x2="20.5" y2="20.5" stroke="#1e1b18" stroke-width="1.4" stroke-linecap="round"/>' +
            '<line x1="27.5" y1="20.5" x2="34.5" y2="20.5" stroke="#1e1b18" stroke-width="1.4" stroke-linecap="round"/>' +
            '<circle cx="17.6" cy="21.4" r="0.65" fill="#ffffff"/>' +
            '<circle cx="31.6" cy="21.4" r="0.65" fill="#ffffff"/>'
          : memberFace(eyeColor, acc.expr || 'default')));

    var hair = '';
    if (isGeto) {
      /* 올백 흑발 + 화면 오른쪽(오른쪽 눈 바깥쪽 위)으로 뚝 떨어지는 게토 특유 S자 앞머리 가닥 */
      hair = '<path d="M9 17 Q14 7 24 8 Q34 7 39 17 Q32 11 24 11 Q16 11 9 17 Z" fill="' + skin.hair + '"/>' +
        '<path d="M32.5 11.5 Q36.2 17.5 34.4 23.8 Q33.2 26.2 35.0 27.2 Q31.8 25.8 31.8 21.5 Q32.5 16.5 30.5 11.5 Z" fill="' + skin.hair + '"/>';
    } else if (isShoko) {
      /* 사진 기준: 중앙 가르마로 이마가 드러나고, 화면 왼쪽(오른쪽 눈 위)에만 뾰족한 앞머리 가닥 3줄 + 긴 갈색 옆머리 */
      hair = '<path d="M8.5 17 Q11 5 24 6.5 Q37 5 39.5 17 Q37 11 33 10 Q28 9.5 24 10.5 Q20 9.5 15 10 Q11 11 8.5 17 Z" fill="#7c4734"/>' +
        '<path d="M13 10.5 Q12 16 14 20 Q15 15 15.5 10 Z" fill="#7c4734"/>' +
        '<path d="M16.2 10 Q15.8 15.5 17.5 19.5 Q18.2 14.5 18.2 9.8 Z" fill="#7c4734"/>' +
        '<path d="M19.2 9.8 Q19.2 14 20.6 17.2 Q21.2 13.5 21 9.8 Z" fill="#7c4734"/>';
    } else if (skin.hair) {
      hair = '<path d="M10 15 Q16 4 24 8 Q32 4 38 15 Q31 11 24 12 Q17 11 10 15 Z" fill="' + skin.hair + '"/>';
    } else if (!acc.bangs && !acc.head) {
      hair = '<circle cx="24" cy="7" r="3" fill="' + skin.body + '"/>';
    }

    var faceExtra = '';
    if (isShoko) {
      /* 오른쪽 눈(화면 왼쪽 눈) 밑 눈물점 + 나른한 입 */
      faceExtra = '<circle cx="15.5" cy="24.5" r="1" fill="#2b211c"/>' +
        '<path d="M21 27.5 Q24 26.8 27 27.5" fill="none" stroke="#1e1b18" stroke-width="1.6" stroke-linecap="round"/>';
    } else if (TEACHERS[skinId]) {
      faceExtra = '<path d="M21 26.5 Q24 29 27 26.5" fill="none" stroke="' + eyeColor + '" stroke-width="1.8" stroke-linecap="round"/>';
    }

    var gradientId = 'crg_' + skin.id;
    var hairId = 'crh_' + skin.id;
    var hairTop = darkSkin ? '#565669' : '#31313c';
    var hairBottom = darkSkin ? '#42424f' : '#20202a';
    return '<svg viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">' +
      '<defs><radialGradient id="' + gradientId + '" cx="35%" cy="30%" r="70%">' +
      '<stop offset="0%" stop-color="#ffffff" stop-opacity="0.45"/>' +
      '<stop offset="100%" stop-color="' + skin.body + '" stop-opacity="0"/>' +
      '</radialGradient>' +
      '<linearGradient id="' + hairId + '" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="' + hairTop + '"/>' +
      '<stop offset="100%" stop-color="' + hairBottom + '"/>' +
      '</linearGradient></defs>' +
      backHair +
      '<rect x="9" y="8" width="30" height="33" rx="15" fill="' + skin.body + '" stroke="' + (skin.outline || 'rgba(255,255,255,0.4)') + '" stroke-width="1.2"/>' +
      '<rect x="9" y="8" width="30" height="33" rx="15" fill="url(#' + gradientId + ')"/>' +
      outfit + hair +
      (TEACHERS[skinId] ? '' : bangsSvg(acc.bangs, skin)) +
      glasses +
      '<ellipse cx="13" cy="25.5" rx="2.8" ry="1.6" fill="' + skin.cheek + '" opacity="0.75"/>' +
      '<ellipse cx="35" cy="25.5" rx="2.8" ry="1.6" fill="' + skin.cheek + '" opacity="0.75"/>' +
      faceExtra +
      (TEACHERS[skinId] ? '' : accessorySvg(acc, skin)) +
      '</svg>';
  }

  /* ------------------------------------------------------------------ render */
  function render() {
    if (!state) return;
    if (els.chalkBtn) els.chalkBtn.hidden = !isAdmin();
    if (els.teacherBtn) els.teacherBtn.hidden = !isAdmin();
    renderMoveBar();
    renderNav();
    renderClassAdmin();
    renderStage();
    renderNote();
  }

  function renderNav() {
    var cls = currentClass();
    els.nav.textContent = '';
    state.classes.forEach(function (item) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'cr-classbtn';
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-selected', String(item.id === cls.id));
      button.dataset.classId = item.id;
      var tabName = item.label || item.name;
      button.textContent = tabName;
      button.title = tabName + ' · ' + occupiedCount(item) + '/25석';
      button.addEventListener('click', function () { switchClass(item.id); });
      els.nav.appendChild(button);
    });
  }

  /* 관리자(luce0723) 전용 — 반 추가·순서 이동·삭제 컨트롤 */
  function adminIconBtn(text, title, disabled, onClick) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = text;
    btn.title = title;
    btn.setAttribute('aria-label', title);
    btn.disabled = Boolean(disabled);
    btn.addEventListener('click', onClick);
    return btn;
  }

  function renderClassAdmin() {
    var box = els.classAdmin;
    if (!box) return;
    var admin = isAdmin();
    box.hidden = !admin;
    box.textContent = '';
    if (!admin) return;

    var heading = document.createElement('span');
    heading.className = 'cr-classadmin-label';
    heading.textContent = '반 관리';
    box.appendChild(heading);

    state.classes.forEach(function (cls, index) {
      var chip = document.createElement('span');
      chip.className = 'cr-adminchip';
      var name = document.createElement('b');
      name.textContent = cls.label || cls.name;
      chip.appendChild(name);
      var count = document.createElement('i');
      count.textContent = occupiedCount(cls) + '명';
      chip.appendChild(count);
      chip.appendChild(adminIconBtn('◀', '이 반을 앞으로 옮기기', index === 0, function () { moveClass(cls, -1); }));
      chip.appendChild(adminIconBtn('▶', '이 반을 뒤로 옮기기', index === state.classes.length - 1, function () { moveClass(cls, 1); }));
      var del = adminIconBtn('✕', '이 반 지우기', state.classes.length <= 1, function () { deleteClass(cls); });
      del.className = 'cr-del';
      chip.appendChild(del);
      box.appendChild(chip);
    });

    var add = document.createElement('button');
    add.type = 'button';
    add.className = 'cr-classadd';
    add.id = 'crClassAdd';
    add.textContent = '+ 반 추가';
    add.title = '관리자: 새 반을 하나 만듭니다';
    add.addEventListener('click', addAdminClass);
    box.appendChild(add);
  }

  function adminToast(text) {
    if (global.MosaicApp && global.MosaicApp.toast) global.MosaicApp.toast(text);
    else if (els.note && text) els.note.textContent = text;
  }

  /* 서버 응답을 기다리지 않고 화면을 먼저 바꿀 때(순서 이동·로컬 모드) 사용합니다. */
  function applyClassesLocally(list) {
    if (!list || !list.length) return;
    var keep = activeId;
    state.classes = list;
    if (!state.classes.some(function (cls) { return cls.id === keep; })) keep = state.classes[0].id;
    activeId = keep;
    cloudReady = false;
    save();
    cloudReady = true;
    render();
  }

  function classIndexOf(cls) {
    for (var i = 0; i < state.classes.length; i++) if (state.classes[i].id === cls.id) return i;
    return -1;
  }

  function addAdminClass() {
    if (!isAdmin()) return;
    if (cloudOn()) {
      global.MosaicCloud.addClassroomClass('').then(function (res) {
        if (res && Array.isArray(res.classes)) {
          applyServerState(res.classes);
          var no = Number(res.classNo) || 0;
          if (no && state.classes.some(function (cls) { return cls.id === 'c' + no; })) switchClass('c' + no);
        }
        adminToast('새 반을 추가했어요.');
      }).catch(function (err) {
        adminToast((err && err.message) || '반을 추가하지 못했어요.');
      });
      return;
    }
    var made = addClass();
    save();
    switchClass(made.id);
  }

  function moveClass(cls, step) {
    if (!isAdmin()) return;
    var index = classIndexOf(cls);
    var target = index + step;
    if (index < 0 || target < 0 || target >= state.classes.length) return;
    var list = state.classes.slice();
    var moved = list.splice(index, 1)[0];
    list.splice(target, 0, moved);
    var order = list.map(classNoOf);
    applyClassesLocally(list);
    if (cloudOn()) {
      global.MosaicCloud.reorderClassroomClasses(order).then(function (res) {
        if (res && Array.isArray(res.classes)) applyServerState(res.classes);
      }).catch(function (err) {
        adminToast((err && err.message) || '반 순서를 저장하지 못했어요.');
        refreshFromServer();
      });
    }
  }

  function deleteClass(cls) {
    if (!isAdmin()) return;
    if (state.classes.length <= 1) { adminToast('마지막 반은 지울 수 없어요.'); return; }
    var count = occupiedCount(cls);
    var name = cls.label || cls.name;
    var question = count
      ? name + '에 ' + count + '명이 앉아 있어요. 자리를 다른 반으로 옮기고 이 반을 지울까요?'
      : name + '을(를) 지울까요?'; 
    var ok = true;
    try { ok = global.confirm(question); } catch (err) { ok = true; }
    if (!ok) return;
    if (cloudOn()) {
      global.MosaicCloud.deleteClassroomClass(classNoOf(cls)).then(function (res) {
        if (res && Array.isArray(res.classes)) applyServerState(res.classes);
        adminToast(name + '을(를) 지웠어요.');
      }).catch(function (err) {
        adminToast((err && err.message) || '반을 지우지 못했어요.');
        refreshFromServer();
      });
      return;
    }
    var list = state.classes.filter(function (item) { return item.id !== cls.id; });
    applyClassesLocally(list);
  }

  function renderStage() {
    var cls = currentClass();
    var me = global.MosaicAuth ? global.MosaicAuth.currentUser() : null;
    var moving = isAdmin() && moveMode;
    var targetId = moving && moveTarget ? moveTarget.userId : '';
    /* 앞줄 금지 규칙 대상이면 1~5번을 회색·클릭 불가로 보여 줍니다. */
    var frontBlocked = frontBlockFor();
    var frontNote = '이 회원은 앞줄에 앉을 수 없어요.';
    els.chalk.textContent = cls.label || cls.name;
    els.seats.textContent = '';
    els.avatars.textContent = '';
    teacherNode = null;
    if (els.stage) els.stage.classList.toggle('is-move-mode', moving);

    SEATS.forEach(function (def) {
      var seat = cls.seats[def.id];
      var mine = Boolean(seat && seat.userId && me && seat.userId === me.id);
      var isTarget = Boolean(targetId && seat && seat.userId === targetId);
      var moveCls = '';
      if (moving) {
        if (isTarget) moveCls = ' is-moving-seat';
        else if (seat) moveCls = ' is-move-swap';
        else moveCls = ' is-move-dest';
      }

      var button = document.createElement('button');
      button.type = 'button';
      var blockedSeat = frontBlocked && isFrontIndex(def.id);
      button.className = 'cr-seat' + (mine ? ' is-mine' : '') + moveCls + (blockedSeat ? ' is-front-blocked' : '');
      button.dataset.seat = String(def.id);
      button.style.left = def.x + '%';
      button.style.top = def.y + '%';
      button.title = blockedSeat ? frontNote : cls.name + ' ' + (def.id + 1) + '번 자리';
      if (blockedSeat) button.setAttribute('aria-disabled', 'true');
      button.setAttribute('aria-label',
        cls.name + ' ' + (def.id + 1) + '번 자리, ' +
        (blockedSeat ? '앞줄 사용 불가' : seat ? (seat.hideName ? '이름 비공개 캐릭터' : seat.nick) : '빈 자리'));
      button.addEventListener('click', function () { onSeatClick(def.id); });
      els.seats.appendChild(button);

      if (seat) els.avatars.appendChild(makeAvatar(cls, def, seat, mine));
    });

    els.avatars.appendChild(makeTeacher());
    els.count.textContent = occupiedCount(cls) + ' / 25석 · 전체 ' + totalOccupied() + '석';
  }

  function makeAvatar(cls, def, seat, mine) {
    var node = document.createElement('button');
    node.type = 'button';
    var movingThis = Boolean(isAdmin() && moveMode && moveTarget && seat && seat.userId === moveTarget.userId);
    node.className = 'cr-avatar' + (mine ? ' is-mine' : '') + (movingThis ? ' is-moving' : '');
    node.dataset.seat = String(def.id);
    node.dataset.member = memberKey(seat);
    node.style.left = def.x + '%';
    node.style.top = def.y + '%';
    node.setAttribute('aria-label', seat.hideName
      ? '이름 비공개 캐릭터 · ' + cls.name + ' ' + (def.id + 1) + '번'
      : seat.nick + ' 캐릭터 · ' + cls.name + ' ' + (def.id + 1) + '번');

    var bubble = document.createElement('span');
    bubble.className = 'cr-bubble';
    bubble.textContent = pickSeatMsg(seat) || CHAT_LINES[0];

    var body = document.createElement('span');
    body.className = 'cr-avatar-body';
    body.innerHTML = skinSvg(seat.skin, seat.accessory);

    var nick = document.createElement('span');
    nick.className = 'cr-nick';
    nick.textContent = seat.nick;

    node.appendChild(bubble);
    node.appendChild(body);
    /* 관리자가 이름을 숨긴 캐릭터는 이름표를 그리지 않습니다(시트에서 확인·토글) */
    if (!seat.hideName) node.appendChild(nick);
    node.addEventListener('click', function (event) {
      event.stopPropagation();
      onSeatClick(def.id);
    });
    return node;
  }

  var teacherNode = null;

  function makeTeacher() {
    var cls = currentClass();
    var idx = state.classes.indexOf(cls);
    var teacher = teacherForClass(cls, idx);
    var node = document.createElement('button');
    node.type = 'button';
    node.className = 'cr-avatar is-teacher';
    node.dataset.teacher = teacher.id;
    node.style.left = TEACHER_SPOTS[0].x + '%';
    node.style.top = TEACHER_SPOTS[0].y + '%';
    node.setAttribute('aria-label', teacher.name + ' · 누르면 한마디');

    var bubble = document.createElement('span');
    bubble.className = 'cr-bubble';
    bubble.textContent = linesFor(teacher.id)[0];

    var body = document.createElement('span');
    body.className = 'cr-avatar-body';
    body.innerHTML = skinSvg(teacher.id);

    node.appendChild(bubble);
    node.appendChild(body);
    node.addEventListener('click', function (event) {
      event.stopPropagation();
      showBubble(node, randomOf(linesFor(teacher.id)));
    });
    teacherNode = node;
    return node;
  }

  function renderNote() {
    var me = global.MosaicAuth ? global.MosaicAuth.currentUser() : null;
    if (!els.note) return;
    if (!me) {
      els.note.textContent = '로그인하면 빈 책상에 앉아 캐릭터와 한마디를 남길 수 있어요.';
      return;
    }
    var found = findUserSeat(me.id);
    els.note.textContent = found
      ? '내 자리 · ' + found.cls.name + ' ' + (found.index + 1) + '번 · 빈 책상을 누르면 그 자리로 옮겨 앉아요.'
      : '빈 책상을 누르면 내 자리로 정해져요.';
  }

  function showBubble(node, text, ms) {
    if (!node) return;
    var bubble = node.querySelector('.cr-bubble');
    if (!bubble) return;
    bubble.textContent = text;
    bubble.classList.add('is-on');
    global.clearTimeout(node._bubbleTimer);
    node._bubbleTimer = global.setTimeout(function () { bubble.classList.remove('is-on'); }, ms || 3200);
  }

  /* ------------------------------------------------------------------ sheet */
  function openSheet(mode, index) {
    sheetMode = mode;
    sheetSeat = typeof index === 'number' ? index : null;
    els.sheet.hidden = false;
    hideSheetPreview();
    resetSheetScroll();
    if (mode === 'chalk') renderChalkSheet();
    else if (mode === 'teachers') renderTeacherLinesSheet();
    else if (mode === 'own') renderOwnSheet(sheetSeat);
    else renderOtherSheet(sheetSeat);
  }

  function resetSheetScroll() {
    if (els.body) els.body.scrollTop = 0;
  }

  /* 시트 상단 고정 미리보기 — 본문을 아래로 내려도 내 캐릭터가 항상 보입니다 */
  function hideSheetPreview() {
    if (els.sheetPreview) els.sheetPreview.hidden = true;
  }

  function showSheetPreview(title, skinId, accessory) {
    if (!els.sheetPreview) return;
    els.sheetPreview.hidden = false;
    if (els.sheetPreviewTitle) els.sheetPreviewTitle.textContent = title || '내 캐릭터 미리보기';
    draftSkin = skinId || draftSkin || 'mint';
    draftAccessory = cleanAccessory(accessory || draftAccessory);
    paintSheetPreview();
  }

  function paintSheetPreview() {
    if (!els.sheetPreviewAvatar) return;
    var skin = draftSkin || 'mint';
    els.sheetPreviewAvatar.innerHTML = skinSvg(skin, draftAccessory);
    if (els.sheetPreviewMeta) els.sheetPreviewMeta.textContent = previewMetaText(skin, draftAccessory);
  }

  function nameOf(list, id) {
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === (id || '')) return list[i].name;
    }
    return '';
  }

  function previewMetaText(skinId, acc) {
    var a = acc || {};
    var parts = [nameOf(SKINS, skinId) || '민트'];
    if (a.eye) parts.push(nameOf(EYE_STYLES, a.eye));
    if (a.mask) parts.push(nameOf(MASKS, a.mask));
    if (a.bangs) parts.push(nameOf(BANGS, a.bangs));
    if (a.expr) parts.push(nameOf(EXPRESSIONS, a.expr));
    if (a.ribbon) parts.push('리본 ' + nameOf(RIBBONS, a.ribbon));
    if (a.head) parts.push(nameOf(HEADS, a.head));
    return parts.filter(Boolean).join(' · ');
  }

  function closeSheet() {
    els.sheet.hidden = true;
    sheetMode = null;
    sheetSeat = null;
    draftSkin = null;
  }

  function bodyStart(kicker, name, sub) {
    els.sheetKicker.textContent = kicker;
    els.body.textContent = '';
    var title = document.createElement('h3');
    title.className = 'cr-sh-name';
    title.textContent = name;
    els.body.appendChild(title);
    if (sub) {
      var subline = document.createElement('p');
      subline.className = 'cr-sh-sub';
      subline.textContent = sub;
      els.body.appendChild(subline);
    }
  }

  function addMessage(text) {
    var quote = document.createElement('p');
    quote.className = 'cr-sh-msg';
    quote.textContent = text || '아직 한마디가 없어요.';
    els.body.appendChild(quote);
  }

  function addSkinPicker(selected, accessory) {
    draftAccessory = cleanAccessory(accessory);
    var label = document.createElement('p');
    label.className = 'cr-sh-label';
    label.textContent = '캐릭터 색';
    els.body.appendChild(label);

    /* 미리보기는 시트 상단 고정 영역(.cr-sheet-preview)에 그립니다 */
    draftSkin = selected;
    paintSheetPreview();

    var grid = document.createElement('div');
    grid.className = 'cr-skins';
    grid.setAttribute('role', 'radiogroup');
    grid.setAttribute('aria-label', '캐릭터 선택');
    SKINS.forEach(function (skin) {
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'cr-skin' + (skin.id === selected ? ' is-on' : '');
      chip.dataset.skin = skin.id;
      chip.setAttribute('role', 'radio');
      chip.setAttribute('aria-checked', String(skin.id === selected));
      chip.innerHTML = skinSvg(skin.id, draftAccessory) + '<span>' + skin.name + '</span>';
      chip.addEventListener('click', function () {
        draftSkin = skin.id;
        Array.prototype.forEach.call(grid.children, function (child) {
          var on = child.dataset.skin === skin.id;
          child.classList.toggle('is-on', on);
          child.setAttribute('aria-checked', String(on));
        });
        paintSheetPreview();
      });
      grid.appendChild(chip);
    });
    els.body.appendChild(grid);
    return els.sheetPreviewAvatar;
  }

  /* 얼굴 장식(안대·고죠 안대·안경) · 표정 · 머리 리본 · 두건·모자 */
  function addAccessoryPicker() {
    function repaint() {
      paintSheetPreview();
    }
    function group(title, items, key) {
      var label = document.createElement('p');
      label.className = 'cr-sh-label';
      label.textContent = title;
      els.body.appendChild(label);

      var row = document.createElement('div');
      row.className = 'cr-chips';
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', title);
      items.forEach(function (item) {
        var current = key === 'expr' ? (draftAccessory.expr || 'default') : (draftAccessory[key] || '');
        var chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'cr-chip' + (current === item.id ? ' is-on' : '');
        chip.dataset.accKey = key;
        chip.dataset.accVal = item.id;
        chip.setAttribute('aria-pressed', String(current === item.id));
        if ((key === 'ribbon' || key === 'head' || key === 'mask') && item.color) {
          chip.innerHTML = '<span class="cr-chip-dot" style="background:' + item.color + '"></span>' + item.name;
        } else {
          chip.textContent = item.name;
        }
        chip.addEventListener('click', function () {
          if (item.id && item.id !== 'default') draftAccessory[key] = item.id;
          else delete draftAccessory[key];
          Array.prototype.forEach.call(row.children, function (child) {
            var on = child.dataset.accVal === item.id;
            child.classList.toggle('is-on', on);
            child.setAttribute('aria-pressed', String(on));
          });
          repaint();
        });
        row.appendChild(chip);
      });
      els.body.appendChild(row);
    }
    group('얼굴 장식', EYE_STYLES, 'eye');
    group('마스크', MASKS, 'mask');
    group('앞머리', BANGS, 'bangs');
    group('표정', EXPRESSIONS, 'expr');
    group('머리 리본', RIBBONS, 'ribbon');
    group('두건 · 모자', HEADS, 'head');
  }

  function addMessageField(msgsOrValue, id) {
    var list = Array.isArray(msgsOrValue) ? msgsOrValue : (msgsOrValue ? [msgsOrValue] : []);
    var label = document.createElement('p');
    label.className = 'cr-sh-label';
    label.textContent = '한마디 (최대 3개 · 클릭할 때 랜덤 표시)';
    els.body.appendChild(label);
    var wrap = document.createElement('div');
    wrap.className = 'cr-sh-inputs';
    var inputs = [];
    var placeholders = ['예: 오늘도 파이팅!', '두 번째 한마디 (선택)', '세 번째 한마디 (선택)'];
    for (var i = 0; i < 3; i++) {
      var input = document.createElement('input');
      input.type = 'text';
      input.id = i === 0 ? id : id + '_' + (i + 1);
      input.className = 'cr-sh-input';
      input.dataset.field = 'msg';
      input.maxLength = 30;
      input.autocomplete = 'off';
      input.placeholder = placeholders[i];
      input.value = list[i] || '';
      wrap.appendChild(input);
      inputs.push(input);
    }
    els.body.appendChild(wrap);
    return {
      getValues: function () {
        return inputs.map(function (el) { return String(el.value || '').trim().slice(0, 30); }).filter(Boolean).slice(0, 3);
      }
    };
  }

  function addActions(actions) {
    var row = document.createElement('div');
    row.className = 'cr-sh-actions';
    actions.forEach(function (item) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'cr-btn' + (item.kind ? ' cr-btn-' + item.kind : '') + (item.wide ? ' cr-btn-wide' : '');
      button.id = item.id || '';
      button.textContent = item.label;
      if (item.onClick) button.addEventListener('click', item.onClick);
      row.appendChild(button);
    });
    els.body.appendChild(row);
  }

  function addHint(text) {
    var hint = document.createElement('p');
    hint.className = 'cr-sh-hint';
    hint.textContent = text;
    els.body.appendChild(hint);
  }

  function renderOwnSheet(index) {
    var cls = currentClass();
    var me = global.MosaicAuth ? global.MosaicAuth.currentUser() : null;
    if (!me) { closeSheet(); return; }
    var seat = cls.seats[index];
    if (!seat || seat.userId !== me.id) { closeSheet(); return; }

    bodyStart('MY SEAT', '내 자리 · ' + cls.name + ' ' + (index + 1) + '번',
      '@' + me.id + ' · 이름표는 계정 닉네임(' + me.displayId + ')으로 고정돼요.');
    addMessage(pickSeatMsg(seat));
    showSheetPreview('내 캐릭터 미리보기', seat.skin, seat.accessory);
    addSkinPicker(seat.skin, seat.accessory);
    addAccessoryPicker();
    var msgField = addMessageField(seatMsgs(seat), 'crMsgInput');

    addActions([
      {
        id: 'crSaveSeat', label: '저장', kind: 'primary', onClick: function () {
          var live = currentClass().seats[index];
          if (!live || live.userId !== me.id) { closeSheet(); return; }
          live.skin = draftSkin || live.skin;
          live.accessory = cleanAccessory(draftAccessory);
          var nextMsgs = msgField.getValues();
          live.msgs = nextMsgs;
          live.msg = nextMsgs[0] || '';
          live.nick = me.displayId;
          save();
          render();
          if (global.MosaicApp && MosaicApp.toast) MosaicApp.toast('내 자리를 저장했어요.');
        }
      },
      {
        id: 'crMyGallery', label: '내 갤러리 보기', kind: 'wide', onClick: function () {
          closeSheet();
          if (global.MosaicApp) MosaicApp.openMine();
        }
      },
      {
        id: 'crLeaveSeat', label: '자리 비우기', kind: 'ghost', onClick: function () {
          if (removeUserEverywhere(me.id)) {
            save();
            render();
            closeSheet();
            if (global.MosaicApp && MosaicApp.toast) MosaicApp.toast('자리를 비웠어요. 빈 책상을 눌러 다시 앉을 수 있어요.');
          }
        }
      }
    ]);
    addHint('이름표는 프로필 닉네임으로만 바뀌어요(총 3회 제한). 캐릭터 색·장식·표정·리본·두건·모자와 한마디, 자리 이동만 여기서 고칠 수 있어요.');
  }

  function renderOtherSheet(index) {
    var cls = currentClass();
    var seat = cls.seats[index];
    if (!seat) { closeSheet(); return; }
    var key = memberKey(seat);
    var admin = isAdmin();
    /* 관리자가 이름을 가린 캐릭터는 다른 회원에게 이름·아이디를 보여 주지 않습니다 */
    var masked = Boolean(seat.hideName) && !admin;

    bodyStart(admin ? 'MEMBER SEAT · ADMIN' : 'CLASSMATE',
      masked ? '이름 비공개 캐릭터' : seat.nick,
      (masked ? '' : '@' + key + ' · ') + cls.name + ' ' + (index + 1) + '번');
    addMessage(pickSeatMsg(seat));

    if (!admin) {
      if (masked) {
        addHint('이 자리는 주인이 이름표를 가렸어요. 자리 정보만 볼 수 있습니다.');
        return;
      }
      addActions([
        {
          id: 'crUserGallery', label: '갤러리 보기 →', kind: 'primary', wide: true, onClick: function () {
            closeSheet();
            if (global.MosaicApp) MosaicApp.openUser(key);
          }
        }
      ]);
      addHint('이 자리는 ' + seat.nick + ' 님 자리예요. 수정은 본인만 할 수 있어요.');
      return;
    }

    showSheetPreview(seat.nick + ' 님 캐릭터', seat.skin, seat.accessory);
    addSkinPicker(seat.skin, seat.accessory);
    addAccessoryPicker();
    var msgField = addMessageField(seatMsgs(seat), 'crAdminMsgInput');
    addActions([
      {
        id: 'crUserGallery', label: '갤러리 보기 →', kind: 'primary', wide: true, onClick: function () {
          closeSheet();
          if (global.MosaicApp) MosaicApp.openUser(key);
        }
      },
      {
        id: 'crAdminMove', label: '이 캐릭터 자리 이동', wide: true, onClick: function () {
          startMove(seat);
        }
      },
      {
        id: 'crAdminHideName', label: seat.hideNameLocked ? '이름 숨김 (영구 고정)' : (seat.hideName ? '이름 보이기' : '이름 숨김'), onClick: function () {
          toggleHideName(seat);
        }
      },
      {
        id: 'crAdminSave', label: '관리자 저장', onClick: function () {
          var live = currentClass().seats[index];
          if (!live) { closeSheet(); return; }
          live.skin = draftSkin || live.skin;
          live.accessory = cleanAccessory(draftAccessory);
          var nextMsgs = msgField.getValues();
          live.msgs = nextMsgs;
          live.msg = nextMsgs[0] || '';
          save();
          render();
          if (global.MosaicApp && MosaicApp.toast) MosaicApp.toast('좌석을 수정했어요.');
        }
      },
      {
        id: 'crAdminClear', label: '자리 비우기', kind: 'ghost', onClick: function () {
          var live = currentClass().seats[index];
          if (live) {
            currentClass().seats[index] = null;
            save();
            render();
            closeSheet();
            if (global.MosaicApp && MosaicApp.toast) MosaicApp.toast('좌석을 비웠어요.');
          }
        }
      }
    ]);
    addHint('관리자 모드: 캐릭터·한마디 수정, 자리 이동, 이름표 숨김, 자리 비우기가 가능해요. 이름표는 회원 계정 닉네임으로 고정됩니다.');
  }

  function renderChalkSheet() {
    var cls = currentClass();
    bodyStart('CHALKBOARD', '칠판 문구', cls.name + ' 칠판에만 저장돼요. 반을 바꾸면 그 반의 칠판이 보여요.');
    var label = document.createElement('p');
    label.className = 'cr-sh-label';
    label.textContent = '칠판에 쓸 이름';
    els.body.appendChild(label);

    var input = document.createElement('input');
    input.type = 'text';
    input.id = 'crChalkInput';
    input.className = 'cr-sh-input';
    input.maxLength = 16;
    input.autocomplete = 'off';
    input.value = cls.label || cls.name;
    els.body.appendChild(input);

    addActions([
      {
        id: 'crChalkSave', label: '칠판에 쓰기', kind: 'primary', onClick: function () {
          var live = currentClass();
          live.label = String(input.value || '').trim().slice(0, 16) || live.name;
          save();
          render();
          closeSheet();
          if (global.MosaicApp && MosaicApp.toast) MosaicApp.toast(live.name + ' 칠판을 고쳤어요.');
        }
      }
    ]);
    addHint('반을 전환하면 각 반에 저장된 칠판 문구가 그대로 나타나요.');
  }

  /* 관리자(luce0723) 전용 — 고죠·게토·쇼코 말풍선 대사 편집 */
  function renderTeacherLinesSheet() {
    var draft = defaultTeacherLines();
    var current = normalizeTeacherLines(teacherLines || {});
    Object.keys(draft).forEach(function (id) {
      if (Array.isArray(current[id]) && current[id].length) draft[id] = current[id].slice(0, 10);
    });

    bodyStart('TEACHER BUBBLES', '선생님 말풍선',
      '고죠 · 게토 · 쇼코가 교실에서 건네는 말을 직접 고칩니다. 저장하면 모든 방문자 화면에 바로 보여요.');

    var boxes = {};

    Object.keys(TEACHERS).forEach(function (id) {
      var teacher = TEACHERS[id];
      var box = document.createElement('div');
      box.className = 'cr-sh-block';
      box.dataset.teacher = id;

      var head = document.createElement('div');
      head.className = 'cr-sh-block-head';
      var name = document.createElement('b');
      name.textContent = teacher.name;
      var count = document.createElement('span');
      count.className = 'cr-sh-count';
      head.appendChild(name);
      head.appendChild(count);
      box.appendChild(head);

      var list = document.createElement('div');
      list.className = 'cr-sh-lines';
      box.appendChild(list);

      var addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'cr-btn cr-btn-ghost cr-btn-wide';
      addBtn.textContent = '+ 대사 추가';
      box.appendChild(addBtn);

      function refresh() {
        count.textContent = draft[id].length + ' / 10';
        addBtn.disabled = draft[id].length >= 10;
      }

      function addRow(value) {
        if (draft[id].length >= 10) return;
        var index = draft[id].length;
        draft[id].push(value || '');
        var row = document.createElement('div');
        row.className = 'cr-sh-line';
        var input = document.createElement('input');
        input.type = 'text';
        input.className = 'cr-sh-input';
        input.maxLength = 60;
        input.autocomplete = 'off';
        input.placeholder = '예: 자, 오늘 수업 시작할까~';
        input.value = value || '';
        input.dataset.teacher = id;
        input.dataset.index = String(index);
        input.addEventListener('input', function () {
          draft[id][index] = String(input.value || '').slice(0, 60);
        });
        var del = document.createElement('button');
        del.type = 'button';
        del.className = 'cr-sh-del';
        del.setAttribute('aria-label', teacher.name + ' 대사 ' + (index + 1) + ' 삭제');
        del.textContent = '×';
        del.addEventListener('click', function () {
          draft[id].splice(index, 1);
          repaint();
        });
        row.appendChild(input);
        row.appendChild(del);
        list.appendChild(row);
        refresh();
      }

      function repaint() {
        list.textContent = '';
        var values = draft[id].slice();
        draft[id].length = 0;
        values.forEach(function (value) { addRow(value); });
        if (!draft[id].length) {
          var empty = document.createElement('p');
          empty.className = 'cr-sh-hint';
          empty.textContent = '대사가 없으면 기본 대사를 씁니다.';
          list.appendChild(empty);
        }
        refresh();
      }

      addBtn.addEventListener('click', function () { addRow(''); });
      boxes[id] = repaint;
      repaint();
      els.body.appendChild(box);
    });

    function cleanedDraft() {
      var out = {};
      Object.keys(TEACHERS).forEach(function (id) {
        out[id] = draft[id].map(function (line) { return String(line || '').trim(); }).filter(Boolean).slice(0, 10);
      });
      return normalizeTeacherLines(out);
    }

    function applyLines(next) {
      teacherLines = normalizeTeacherLines(next || {});
      saveTeacherLinesLocal();
      render();
    }

    addActions([
      {
        id: 'crTeacherSave', label: '말풍선 저장', kind: 'primary', wide: true, onClick: function () {
          var clean = cleanedDraft();
          var button = $('crTeacherSave');
          if (button) button.disabled = true;
          if (!cloudOn()) {
            applyLines(clean);
            closeSheet();
            if (global.MosaicApp && MosaicApp.toast) MosaicApp.toast('선생님 말풍선을 저장했어요.');
            return;
          }
          global.MosaicCloud.saveTeacherLines(clean).then(function (res) {
            applyLines(res && res.teacherLines ? res.teacherLines : clean);
            closeSheet();
            if (global.MosaicApp && MosaicApp.toast) MosaicApp.toast('선생님 말풍선을 저장했어요. 모든 방문자 화면에 바로 보여요.');
          }).catch(function (err) {
            if (button) button.disabled = false;
            addHint((err && err.message) || '저장하지 못했어요.');
          });
        }
      },
      {
        id: 'crTeacherReset', label: '기본 대사 불러오기', kind: 'ghost', onClick: function () {
          draft = defaultTeacherLines();
          Object.keys(boxes).forEach(function (id) { boxes[id](); });
        }
      }
    ]);
    addHint('비우고 저장하면 그 선생님은 기본 대사로 돌아갑니다. 대사는 선생님당 10개, 한 줄 60자까지예요.');
  }

  /* ----------------------------------------------------------------- events */
  function onSeatClick(index) {
    var cls = currentClass();
    var seat = cls.seats[index];
    var me = global.MosaicAuth ? global.MosaicAuth.currentUser() : null;

    /* 앞줄 금지 규칙 대상 — 앞줄 좌석은 눌러도 아무것도 바꾸지 않습니다. */
    if (frontBlockFor() && isFrontIndex(index)) {
      adminToast('이 회원은 앞줄에 앉을 수 없어요.');
      return;
    }

    /* 관리자 자리 이동 모드에서는 책상 클릭이 이동/선택으로 동작합니다. */
    if (moveMode && isAdmin()) {
      if (pendingSwap) return;
      if (!moveTarget) {
        if (!seat || !seat.userId) { adminToast('옮길 캐릭터를 먼저 눌러 주세요.'); return; }
        startMove(seat);
        return;
      }
      if (seat && seat.userId === moveTarget.userId) {
        adminToast(moveTarget.nick + ' 님은 이미 ' + cls.name + ' ' + (index + 1) + '번에 있어요. 옮길 책상을 눌러 주세요.');
        return;
      }
      askMove(cls, index, seat);
      return;
    }

    if (seat) {
      if (seat.userId && me && seat.userId === me.id) openSheet('own', index);
      else openSheet('other', index);
      return;
    }

    if (!me) {
      closeSheet();
      if (global.MosaicApp) {
        if (MosaicApp.toast) MosaicApp.toast('로그인하면 빈 책상에 앉을 수 있어요.');
        if (MosaicApp.openAuth) MosaicApp.openAuth('signup');
      }
      return;
    }

    var moved = moveUserTo(me, cls, index);
    if (moved) {
      closeSheet();
      render();
      renderNote();
      if (global.MosaicApp && MosaicApp.toast) {
        MosaicApp.toast(me.displayId + ' 님, ' + cls.name + ' ' + (index + 1) + '번 자리로 옮겼어요.');
      }
    }
  }

  function switchClass(id) {
    if (!state.classes.some(function (cls) { return cls.id === id; })) return;
    activeId = id;
    save();
    closeSheet();
    render();
  }

  function mySeatAction() {
    var me = global.MosaicAuth ? global.MosaicAuth.currentUser() : null;
    if (!me) {
      if (global.MosaicApp) {
        if (MosaicApp.toast) MosaicApp.toast('로그인하면 내 자리를 볼 수 있어요.');
        if (MosaicApp.openAuth) MosaicApp.openAuth('login');
      }
      return;
    }
    syncUsers().then(function () {
      var found = findUserSeat(me.id);
      if (!found) {
        if (global.MosaicApp && MosaicApp.toast) MosaicApp.toast('아직 자리가 없어요. 빈 책상을 눌러 앉아 보세요.');
        return;
      }
      activeId = found.cls.id;
      save();
      render();
      openSheet('own', found.index);
      if (els.stageWrap && els.stageWrap.scrollIntoView) {
        els.stageWrap.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    });
  }

  function bind() {
    els.sheetClose.addEventListener('click', closeSheet);
    els.mySeatBtn.addEventListener('click', mySeatAction);
    if (els.moveBtn) els.moveBtn.addEventListener('click', function () {
      if (moveMode) cancelMove();
      else armMove();
    });
    if (els.moveCancel) els.moveCancel.addEventListener('click', function () { cancelMove(); });
    if (els.moveConfirm) els.moveConfirm.addEventListener('click', function () {
      if (!pendingSwap) return;
      commitAdminMove(pendingSwap.classNo, pendingSwap.seatNo, true);
    });
    els.chatBtn.addEventListener('click', function () {
      chat = !chat;
      state.chat = chat;
      save();
      updateChatButton();
    });

    document.addEventListener('keydown', function (event) {
      if (event.key !== 'Escape') return;
      if (moveMode) { cancelMove(); return; }
      if (!els.sheet.hidden) { closeSheet(); }
    });
  }

  function updateChatButton() {
    els.chatBtn.setAttribute('aria-pressed', String(chat));
    els.chatBtn.textContent = chat ? '수다 ON' : '수다 OFF';
  }

  /* --------------------------------------------------------------- chat loop */
  function startLoops() {
    if (!chatTimer) {
      chatTimer = global.setInterval(function () {
        if (!entered || chat !== true || !els.view || els.view.hidden) return;
        var nodes = els.avatars.querySelectorAll('.cr-avatar:not(.is-teacher)');
        if (!nodes.length) return;
        var node = nodes[Math.floor(Math.random() * nodes.length)];
        var seat = currentClass().seats[Number(node.dataset.seat)];
        var picked = pickSeatMsg(seat);
        showBubble(node, picked || randomOf(CHAT_LINES));
      }, 4200);
    }
    if (!teacherTimer) {
      teacherTimer = global.setInterval(function () {
        if (!entered || !teacherNode || !els.view || els.view.hidden) return;
        var spot = randomOf(TEACHER_SPOTS);
        teacherNode.style.left = spot.x + '%';
        teacherNode.style.top = spot.y + '%';
        var cls = currentClass();
        var teacher = teacherForClass(cls, state.classes.indexOf(cls));
        if (chat && Math.random() < 0.5) showBubble(teacherNode, randomOf(linesFor(teacher.id)));
      }, 5600);
    }
  }

  /* ------------------------------------------------------------------- init */
  function cacheEls() {
    els.view = $('classroomView');
    els.stage = $('crStage');
    els.stageWrap = document.querySelector('.cr-stage-wrap');
    els.chalk = $('crChalk');
    els.seats = $('crSeats');
    els.avatars = $('crAvatars');
    els.nav = $('crClassNav');
    els.classAdmin = $('crClassAdmin');
    els.count = $('crSeatCount');
    els.note = $('crNote');
    els.sheet = $('crSheet');
    els.sheetKicker = $('crSheetKicker');
    els.sheetClose = $('crSheetClose');
    els.sheetPreview = $('crSheetPreview');
    els.sheetPreviewAvatar = $('crSheetPreviewAvatar');
    els.sheetPreviewTitle = $('crSheetPreviewTitle');
    els.sheetPreviewMeta = $('crSheetPreviewMeta');
    els.body = $('crSheetBody');
    els.mySeatBtn = $('crMySeatBtn');
    els.chatBtn = $('crChatBtn');
    els.chalkBtn = $('crChalkBtn');
    els.teacherBtn = $('crTeacherBtn');
    els.moveBtn = $('crMoveBtn');
    els.moveBar = $('crMoveBar');
    els.moveBarText = $('crMoveBarText');
    els.moveConfirm = $('crMoveConfirm');
    els.moveCancel = $('crMoveCancel');
    return Boolean(els.view && els.stage && els.seats && els.avatars);
  }

  function init() {
    if (!cacheEls()) return;
    load();
    loadTeacherLines();
    bind();
    updateChatButton();
    render();
    startLoops();
    syncUsers();
    /* 칠판 문구(반 이름)는 관리자(luce0723)만 — 헤더의 버튼으로 엽니다. */
    if (els.chalkBtn) {
      els.chalkBtn.addEventListener('click', function () {
        if (!isAdmin()) return;
        openSheet('chalk');
      });
    }
    if (els.chalk) {
      els.chalk.addEventListener('click', function () {
        if (!isAdmin()) return;
        openSheet('chalk');
      });
    }
    /* 선생님 말풍선 대사도 관리자(luce0723)만 편집합니다. */
    if (els.teacherBtn) {
      els.teacherBtn.addEventListener('click', function () {
        if (!isAdmin()) return;
        openSheet('teachers');
      });
    }
  }

  function enter() {
    entered = true;
    render();
    syncUsers();
  }

  function leave() {
    entered = false;
    if (moveMode) { moveMode = false; moveTarget = null; pendingSwap = null; }
    closeSheet();
  }

  function seatLabelOf(userId) {
    var found = state && findUserSeat(userId);
    return found ? found.cls.name + ' ' + (found.index + 1) + '번' : '';
  }

  function debug() {
    if (!state) return null;
    var seen = {};
    var duplicates = [];
    var map = state.classes.map(function (cls) {
      return {
        id: cls.id,
        name: cls.name,
        label: cls.label,
        seats: cls.seats.map(function (seat) {
          if (!seat) return null;
          var key = seatKey(seat);
          if (seen[key]) duplicates.push(key);
          seen[key] = true;
          return { key: memberKey(seat), userId: seat.userId || '', seedId: seat.seedId || '', nick: seat.nick, skin: seat.skin, msg: seat.msg };
        })
      };
    });
    return {
      key: STORE_KEY,
      activeClassId: activeId,
      classes: map,
      duplicates: duplicates,
      occupied: totalOccupied(),
      chat: chat
    };
  }

  global.MosaicClassroom = {
    init: init,
    enter: enter,
    leave: leave,
    refresh: function () { if (entered) render(); },
    syncUsers: syncUsers,
    applyServerState: applyServerState,
    refreshFromServer: refreshFromServer,
    releaseUser: releaseUser,
    seatLabelOf: seatLabelOf,
    skinSvg: skinSvg,
    openSeat: function (index) { openSheet('own', index); },
    openClassroom: function () { if (global.MosaicApp) MosaicApp.openClassroom(); },
    debug: debug,
    storeKey: STORE_KEY
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window);
