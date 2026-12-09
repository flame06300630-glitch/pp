/* =========================================================================
   MOSAIC — app
   원본 비율 유지 모자이크 피드 · 라이트박스 · 회원가입/로그인 · 사진 올리기
   데이터 계층은 storage.js (MosaicStore / MosaicAuth)만 사용합니다.
   ========================================================================= */
(function () {
  'use strict';

  /* ------------------------------------------------------------- helpers */
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var PAGE_SIZE = 20;
  var MAX_FULL = 1800;      // 고화질: 긴 변 최대 1800px
  var MAX_THUMB_W = 600;    // 썸네일: 가로 최대 600px
  var MAX_THUMB_LONG = 900; // (세로 사진이 지나치게 커지지 않도록 긴 변 900px)
  var VIDEO_MAX_BYTES = 50 * 1024 * 1024; // 동영상 50MB 제한 (길이 제한 없음)

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes)) return '-';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function formatDate(ts) {
    var d = new Date(ts);
    var pad = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '.' + pad(d.getMonth() + 1) + '.' + pad(d.getDate());
  }

  /* 가입 일시: 기기 시간대와 관계없이 한국 시간(UTC+9) YYYY.MM.DD HH:MM */
  function formatJoinDate(ts) {
    var t = Number(ts) || 0;
    if (t <= 0) return '';
    var d = new Date(t + 9 * 60 * 60 * 1000);
    var pad = function (n) { return String(n).padStart(2, '0'); };
    return d.getUTCFullYear() + '.' + pad(d.getUTCMonth() + 1) + '.' + pad(d.getUTCDate()) +
      ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes());
  }

  function gcd(a, b) { return b ? gcd(b, a % b) : a; }

  function ratioLabel(w, h) {
    var g = gcd(w, h) || 1;
    var rw = Math.round(w / g);
    var rh = Math.round(h / g);
    if (rw > 40 || rh > 40) {
      var value = w / h;
      if (Math.abs(value - 1) < 0.01) return '1:1';
      if (Math.abs(value - 16 / 9) < 0.02) return '16:9';
      if (Math.abs(value - 4 / 3) < 0.02) return '4:3';
      if (Math.abs(value - 3 / 2) < 0.02) return '3:2';
      return value.toFixed(2) + ':1';
    }
    return rw + ':' + rh;
  }

  function assetUrl(path) {
    if (!path) return '';
    return (window.MOSAIC_INLINE && window.MOSAIC_INLINE[path]) || path;
  }

  function blobToDataURL(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result)); };
      reader.onerror = function () { reject(reader.error || new Error('파일을 읽지 못했어요.')); };
      reader.readAsDataURL(blob);
    });
  }

  function initialFor(name) {
    var text = String(name || '').trim();
    return text ? text.charAt(0).toUpperCase() : '?';
  }

  function paintAvatar(el, url, name) {
    el.textContent = '';
    el.classList.add('avatar');
    if (url) {
      var img = document.createElement('img');
      img.src = url;
      img.alt = '';
      img.decoding = 'async';
      el.appendChild(img);
    } else {
      var span = document.createElement('span');
      span.className = 'avatar-initial';
      span.textContent = initialFor(name);
      el.appendChild(span);
    }
  }

  function postNickname(post) {
    return (post && (post.nickname || post.displayId)) || '';
  }

  function postAccountId(post) {
    return (post && (post.accountId || post.userId || post.displayId)) || '';
  }

  /** 게시물 소유자 키: 실제 회원은 userId, 시드 사진은 displayId를 씁니다. */
  function ownerKey(post) {
    return (post && (post.userId || post.accountId || post.displayId)) || '';
  }

  function bannedIds() {
    var set = {};
    usersCache.forEach(function (user) {
      if (user && user.id && user.banned) set[user.id] = true;
    });
    return set;
  }

  function isBannedOwner(post) {
    return Boolean(post && post.userId && bannedIds()[post.userId]);
  }

  function parseTagList(raw) {
    var out = [];
    String(raw || '').split(/[,\s#]+/).forEach(function (part) {
      var tag = normalizeTag(part);
      if (!tag) return;
      if (tag.length > 20) tag = tag.slice(0, 20);
      if (!out.some(function (t) { return sameTag(t, tag); })) out.push(tag);
    });
    return out;
  }

  /* ----------------------------------------------------------- categories */
  var CATEGORIES = [
    { id: 'bjd', label: '구관인형' },
    { id: 'doll', label: '인형' },
    { id: 'plush', label: '솜인형' },
    { id: 'lookup', label: '룩업' },
    { id: 'figure', label: '피규어' },
    { id: 'mixed', label: '혼합' },
    { id: 'event', label: '행사' }
  ];

  function categoryLabel(id) {
    if (id === 'all') return '전체';
    var found = CATEGORIES.filter(function (c) { return c.id === id; })[0];
    return found ? found.label : '기타';
  }

  /* --------------------------------------------------- site settings (admin) */
  var DEFAULT_SUGGEST_TAGS = ['고죠사토루', '게토스구루', '오비츠', '10cm', '개조', '솜인형', '룩업'];
  var NICKNAME_LIMIT = 3;
  var ADMIN_ACCOUNT_ID = 'luce0723';   // 관리자는 이 계정 하나뿐입니다.
  var LS_ADMIN_SESSION = 'mosaic.admin.session.v1';   // 예전 PIN 세션 키 — 남아 있으면 지웁니다.

  var settings = {
    suggestTags: DEFAULT_SUGGEST_TAGS.slice(),
    seedTags: {},
    hiddenSeeds: []
  };

  function applySettings(raw) {
    raw = raw || {};
    settings.suggestTags = Array.isArray(raw.suggestTags)
      ? raw.suggestTags.map(function (t) { return String(t).trim(); }).filter(Boolean)
      : DEFAULT_SUGGEST_TAGS.slice();
    settings.seedTags = (raw.seedTags && typeof raw.seedTags === 'object' && !Array.isArray(raw.seedTags))
      ? raw.seedTags
      : {};
    settings.hiddenSeeds = Array.isArray(raw.hiddenSeeds) ? raw.hiddenSeeds.slice() : [];
  }

  async function loadSettings() {
    try {
      applySettings(await MosaicStore.getSettings());
    } catch (err) {
      applySettings(null);
    }
  }

  async function persistSettings(patch) {
    var saved = await MosaicStore.saveSettings(patch);
    applySettings(saved);
    return settings;
  }

  function seedPosts() {
    return SEED_POSTS.filter(function (post) {
      return settings.hiddenSeeds.indexOf(post.id) === -1;
    }).map(function (post) {
      var tags = settings.seedTags[post.id];
      return Array.isArray(tags) ? Object.assign({}, post, { tags: tags }) : post;
    });
  }

  /* ---------------------------------------------------------------- seeds */
  /* 샘플 사진 없음 — 갤러리는 사용자가 직접 올린 사진으로만 채워집니다.
     2026-12-08 지시: 기본 제공 샘플 사진 전체 삭제(사진 파일 포함). */
  var SEED_POSTS = [];

  /* ---------------------------------------------------------------- state */
  var posts = [];
  var activeCategory = 'all';
  var viewMine = false;
  var viewUserKey = null;      // 다른 회원 갤러리 보기
  var bestMode = false;        // ♥ 베스트 (마음 10개 이상)
  var mineTab = 'uploads';     // 내 갤러리: uploads | liked | saves
  var userCategories = [];     // 내 갤러리 분류(서버 저장 · 계정별 분리)
  var userCatsUncategorized = 0;
  var userCatsLoaded = false;
  var activeUserCategory = 'all';   // all | uncategorized | 분류 id
  var editCategoryId = null;
  var editPostOwner = null;
  var editMyCatField = $('#editMyCatField');
  var usersCache = [];         // 가입 회원 목록
  var seedOwnerIndex = {};     // 시드 사진 작성자(계정 없는 시드 회원)
  var BEST_MIN_LIKES = 10;
  var selectedCategory = null;
  var editPostId = null;
  var editCategory = null;
  var uploadTags = [];
  var tagPrefs = { include: [], exclude: [] };
  var signupAvatar = null;
  var renderedCount = 0;
  var loadingMore = false;
  var lightboxPost = null;
  var lightboxList = [];
  var lightboxIndex = 0;
  var lightboxReturnFocus = null;
  var swipeGuardUntil = 0;
  var lastLikePulse = 0;       // 더블탭 마음: 터치·마우스 이벤트 중복 방지
  var navGuardUntil = 0;       // 좌우 화살표 연속 클릭을 마음으로 오인하지 않기 위한 대기
  var lbTap = { time: 0, x: 0, y: 0 };  // 모바일 터치 두 번 탭 감지
  var authMode = 'login';
  var resetAvailable = true;
  var pendingUpload = false;
  var picked = null;
  var watermarkBusy = false;
  var wmStyle = readWatermarkStyle();
  var previewObjectUrl = null;
  var videoSession = null;
  var thumbCaptureTimer = null;
  var thumbFromImage = false;
  var objectUrls = new Map();
  var focusReturn = new WeakMap();
  var confirmResolve = null;
  var toastTimer = null;

  /* ------------------------------------------------------------- elements */
  var feed = $('#feed');
  var feedMore = $('#feedMore');
  var moreBtn = $('#moreBtn');
  var moreNote = $('#moreNote');
  var feedEnd = $('#feedEnd');
  var emptyState = $('#empty');
  var emptyTitle = $('#emptyTitle');
  var emptySub = $('#emptySub');
  var emptyClear = $('#emptyClear');
  var sentinel = $('#sentinel');
  var catbar = $('#catbar');
  var authArea = $('#authArea');
  var fab = $('#fab');
  var mainEl = $('#main');
  var tagbarEl = document.querySelector('.tagbar');
  var classroomView = $('#classroomView');
  var classroomMode = false;
  var noticeView = $('#noticeView');
  var noticeMode = false;
  var noticeList = $('#noticeList');
  var noticeAdminTools = $('#noticeAdminTools');
  var noticeAddBtn = $('#noticeAddBtn');

  var tagStatus = $('#tagStatus');
  var tagClear = $('#tagClear');
  var tagOptionsBtn = $('#tagOptionsBtn');
  var tagModal = $('#tagModal');
  var includePool = $('#includePool');
  var excludePool = $('#excludePool');
  var tagPoolEmpty = $('#tagPoolEmpty');
  var tagReset = $('#tagReset');

  var lightbox = $('#lightbox');
  var lbPanel = $('#lbPanel');
  var lbClose = $('#lbClose');
  var lbImage = $('#lbImage');
  var lbVideo = $('#lbVideo');
  var lbAuthor = $('#lbAuthor');
  var lbCat = $('#lbCat');
  var lbDate = $('#lbDate');
  var lbText = $('#lbText');
  var lbDim = $('#lbDim');
  var lbTags = $('#lbTags');
  var lbAvatar = $('#lbAvatar');
  var lbDelete = $('#lbDelete');
  var lbPin = $('#lbPin');
  var lbEdit = $('#lbEdit');
  var lbDownload = $('#lbDownload');
  var lbPrev = $('#lbPrev');
  var lbNext = $('#lbNext');
  var lbHeartPop = $('#lbHeartPop');
  var lbIndex = $('#lbIndex');

  var authModal = $('#authModal');
  var authTitle = $('#authTitle');
  var authSub = $('#authSub');
  var authForm = $('#authForm');
  var authId = $('#authId');
  var authPw = $('#authPw');
  var authError = $('#authError');
  var authSubmit = $('#authSubmit');
  var authSwitch = $('#authSwitch');
  var authSwitchText = $('#authSwitchText');
  var pwToggle = $('#pwToggle');
  var authEmail = $('#authEmail');
  var authForgotRow = $('#authForgotRow');
  var forgotLink = $('#forgotLink');

  var resetModal = $('#resetModal');
  var resetSub = $('#resetSub');
  var resetSteps = $('#resetSteps');
  var resetId = $('#resetId');
  var resetEmail = $('#resetEmail');
  var resetSend = $('#resetSend');
  var resetError1 = $('#resetError1');
  var resetSentTo = $('#resetSentTo');
  var resetCode = $('#resetCode');
  var resetPw = $('#resetPw');
  var resetPw2 = $('#resetPw2');
  var resetPwToggle = $('#resetPwToggle');
  var resetSave = $('#resetSave');
  var resetError2 = $('#resetError2');
  var resetResend = $('#resetResend');
  var resetEdit = $('#resetEdit');
  var resetLoginBtn = $('#resetLoginBtn');
  var resetBackLogin = $('#resetBackLogin');

  var uploadModal = $('#uploadModal');
  var uploadForm = $('#uploadForm');
  var drop = $('#drop');
  var pickBtn = $('#pickBtn');
  var fileInput = $('#fileInput');
  var preview = $('#preview');
  var previewImg = $('#previewImg');
  var pvName = $('#pvName');
  var pvDims = $('#pvDims');
  var pvSizes = $('#pvSizes');
  var pvSave = $('#pvSave');
  var rePick = $('#rePick');
  var uploadProgress = $('#uploadProgress');
  var uploadText = $('#uploadText');
  var textCount = $('#textCount');
  var uploadError = $('#uploadError');
  var uploadSubmit = $('#uploadSubmit');
  var catChips = $('#catChips');
  var tagEditor = $('#tagEditor');
  var tagInput = $('#tagInput');
  var uploadTagList = $('#uploadTagList');
  var suggestTags = $('#suggestTags');
  var myTagsBox = $('#myTags');
  var uploadHidden = $('#uploadHidden');
  var uploadWatermark = $('#uploadWatermark');
  var watermarkWho = $('#watermarkWho');
  var watermarkLine = $('#watermarkLine');
  var watermarkTitle = $('#watermarkTitle');
  var watermarkHint = $('#watermarkHint');
  var watermarkStyles = $('#watermarkStyles');
  var videoPick = $('#videoPick');
  var videoSeek = $('#videoSeek');
  var vpTime = $('#vpTime');
  var vpNote = $('#vpNote');
  var thumbPick = $('#thumbPick');
  var thumbReset = $('#thumbReset');
  var thumbInput = $('#thumbInput');

  var signupAvatarField = $('#signupAvatarField');
  var signupAvatarPreview = $('#signupAvatarPreview');
  var avatarPickBtn = $('#avatarPickBtn');
  var avatarInput = $('#avatarInput');

  var profileModal = $('#profileModal');
  var profileId = $('#profileId');
  var profileAvatar = $('#profileAvatar');
  var profilePick = $('#profilePick');
  var profileRemove = $('#profileRemove');
  var profileInput = $('#profileInput');
  var profileError = $('#profileError');
  var nickInput = $('#nickInput');
  var nickSave = $('#nickSave');
  var nickLimitText = $('#nickLimitText');
  var nickNote = $('#nickNote');
  var nickError = $('#nickError');
  var pwCurrent = $('#pwCurrent');
  var pwNext = $('#pwNext');
  var pwNext2 = $('#pwNext2');
  var pwSave = $('#pwSave');
  var pwStatus = $('#pwStatus');
  var profileEmail = $('#profileEmail');
  var emailSave = $('#emailSave');
  var emailStatus = $('#emailStatus');
  var emailState = $('#emailState');
  var authNick = $('#authNick');
  var authNickField = $('#authNickField');
  var authDefaultCat = $('#authDefaultCat');
  var rememberMe = $('#rememberMe');
  var authX = $('#authX');
  var authIg = $('#authIg');
  var authBluesky = $('#authBluesky');
  var authYoutube = $('#authYoutube');
  var authTiktok = $('#authTiktok');
  var authBlog = $('#authBlog');
  var authPostype = $('#authPostype');
  var authWebsite = $('#authWebsite');
  var lbSocialRow = $('#lbSocialRow');
  var profileX = $('#profileX');
  var profileIntro = $('#profileIntro');
  var profileIg = $('#profileIg');
  var profileBluesky = $('#profileBluesky');
  var profileYoutube = $('#profileYoutube');
  var profileTiktok = $('#profileTiktok');
  var profileBlog = $('#profileBlog');
  var profilePostype = $('#profilePostype');
  var profileWebsite = $('#profileWebsite');
  var profileDefaultCat = $('#profileDefaultCat');
  var socialSave = $('#socialSave');
  var socialStatus = $('#socialStatus');

  var confirmModal = $('#confirmModal');
  var confirmOk = $('#confirmOk');
  var confirmCancel = $('#confirmCancel');

  var toastEl = $('#toast');

  var inquiryModal = $('#inquiryModal');
  var inquiryForm = $('#inquiryForm');
  var inquirySubject = $('#inquirySubject');
  var inquiryBody = $('#inquiryBody');
  var inquiryContact = $('#inquiryContact');
  var inquiryContactField = $('#inquiryContactField');
  var inquirySender = $('#inquirySender');
  var inquiryError = $('#inquiryError');
  var inquirySubmit = $('#inquirySubmit');
  var inquiryHistoryBox = $('#inquiryHistoryBox');
  var inquiryList = $('#inquiryList');
  var inquiryEmpty = $('#inquiryEmpty');
  var inquiryBtn = $('#inquiryBtn');
  var adminInquiries = $('#adminInquiries');
  var adminInquiriesEmpty = $('#adminInquiriesEmpty');

  var mineHeader = $('#mineHeader');
  var mineAvatar = $('#mineAvatar');
  var mineName = $('#mineName');
  var mineIntro = $('#mineIntro');
  var mineSocial = $('#mineSocial');
  var mineTabUploads = $('#mineTabUploads');
  var mineTabLiked = $('#mineTabLiked');
  var mineTabSaves = $('#mineTabSaves');
  var mineMediaFilter = $('#mineMediaFilter');
  var mineCats = $('#mineCats');
  var mineCatsList = $('#mineCatsList');
  var mineCatAdd = $('#mineCatAdd');
  var mineCatManage = $('#mineCatManage');
  var catModal = $('#catModal');
  var catManageList = $('#catManageList');
  var catManageEmpty = $('#catManageEmpty');
  var catCreateForm = $('#catCreateForm');
  var catNameInput = $('#catNameInput');
  var catCreateBtn = $('#catCreateBtn');
  var catError = $('#catError');
  var uploadCatSelect = $('#uploadCatSelect');
  var editCatSelect = $('#editCatSelect');
  var userMediaFilter = $('#userMediaFilter');
  var mediaFilter = 'all';
  var mineProfile = $('#mineProfile');
  var mineShare = $('#mineShare');
  var mineClose = $('#mineClose');
  var lbActions = $('.lb-actions');

  var userHeader = $('#userHeader');
  var userAvatar = $('#userAvatar');
  var userName = $('#userName');
  var userSocial = $('#userSocial');
  var userIntro = $('#userIntro');
  var userFav = $('#userFav');
  var userShare = $('#userShare');
  var userClose = $('#userClose');

  var lbWho = $('#lbWho');
  var lbFav = $('#lbFav');
  var lbLike = $('#lbLike');
  var lbLikeMark = $('#lbLikeMark');
  var lbLikeCount = $('#lbLikeCount');
  var lbSave = $('#lbSave');
  var lbShare = $('#lbShare');
  var lbSaveMark = $('#lbSaveMark');
  var lbSaveText = $('#lbSaveText');
  var lbLikers = $('#lbLikers');
  var lbCommentList = $('#lbCommentList');
  var lbCommentEmpty = $('#lbCommentEmpty');
  var lbCommentForm = $('#lbCommentForm');
  var lbCommentInput = $('#lbCommentInput');
  var lbCommentSubmit = $('#lbCommentSubmit');
  var lbCommentLogin = $('#lbCommentLogin');
  var lbCommentLoginBtn = $('#lbCommentLoginBtn');

  var favUsersBtn = $('#favUsersBtn');
  var usersModal = $('#usersModal');
  var favListEl = $('#favList');
  var favEmpty = $('#favEmpty');
  var favCount = $('#favCount');
  var userSearchInput = $('#userSearchInput');
  var userResults = $('#userResults');
  var userResultsEmpty = $('#userResultsEmpty');

  var likersModal = $('#likersModal');
  var likersList = $('#likersList');
  var likersEmpty = $('#likersEmpty');

  var editModal = $('#editModal');
  var editChips = $('#editChips');
  var editTags = $('#editTags');
  var editText = $('#editText');
  var editError = $('#editError');
  var editSave = $('#editSave');
  var editHidden = $('#editHidden');
  var lbHidden = $('#lbHidden');

  var accountDelete = $('#accountDelete');
  var withdrawModal = $('#withdrawModal');
  var withdrawPw = $('#withdrawPw');
  var withdrawError = $('#withdrawError');
  var withdrawOk = $('#withdrawOk');
  var restoreModal = $('#restoreModal');
  var restoreBody = $('#restoreBody');
  var restoreOk = $('#restoreOk');

  var adminPanel = $('#adminPanel');
  var adminLoginModal = $('#adminLoginModal');
  var adminForm = $('#adminForm');
  var adminId = $('#adminId');
  var adminPin = $('#adminPin');
  var adminError = $('#adminError');
  var adminGoLogin = $('#adminGoLogin');
  var adminClose = $('#adminClose');
  var adminLogout = $('#adminLogout');
  var adminTagList = $('#adminTagList');
  var adminTagEmpty = $('#adminTagEmpty');
  var adminTagInput = $('#adminTagInput');
  var adminTagAdd = $('#adminTagAdd');
  var adminTagReset = $('#adminTagReset');
  var adminTagSave = $('#adminTagSave');
  var adminMigrate = $('#adminMigrate');
  var adminMigrateStatus = $('#adminMigrateStatus');
  var adminTagStatus = $('#adminTagStatus');
  var adminPosts = $('#adminPosts');
  var adminPostsEmpty = $('#adminPostsEmpty');
  var adminNotices = $('#adminNotices');
  var adminNoticesEmpty = $('#adminNoticesEmpty');
  var adminNoticeCard = $('#adminNoticeCard');
  var adminNoticeForm = $('#adminNoticeForm');
  var adminNoticeFormTitle = $('#adminNoticeFormTitle');
  var adminNoticeBadge = $('#adminNoticeBadge');
  var adminNoticeDate = $('#adminNoticeDate');
  var adminNoticeTitle = $('#adminNoticeTitle');
  var adminNoticeBody = $('#adminNoticeBody');
  var adminNoticePinned = $('#adminNoticePinned');
  var adminNoticeError = $('#adminNoticeError');
  var adminNoticeStatus = $('#adminNoticeStatus');
  var adminNoticeCancel = $('#adminNoticeCancel');
  var adminNoticeSave = $('#adminNoticeSave');
  var adminPostStatus = $('#adminPostStatus');
  var adminSeedRestore = $('#adminSeedRestore');
  var adminMembers = $('#adminMembers');
  var adminMembersEmpty = $('#adminMembersEmpty');

  /* ----------------------------------------------------------- image src */
  function objectUrl(key, blob) {
    if (!objectUrls.has(key)) {
      objectUrls.set(key, URL.createObjectURL(blob));
    }
    return objectUrls.get(key);
  }

  function thumbSrc(post) {
    if (post.thumb instanceof Blob) return objectUrl(post.id + ':thumb', post.thumb);
    if (post.thumbUrl) return post.thumbUrl;        // R2 어댑터가 돌려준 공개 URL
    if (post.thumbDataUrl) return post.thumbDataUrl; // localStorage 폴백
    return assetUrl(post.thumb);                    // 시드 이미지(로컬 경로)
  }

  function videoSrc(post) {
    if (post.video instanceof Blob) return objectUrl(post.id + ':video', post.video);
    if (post.videoUrl) return post.videoUrl;
    if (post.videoDataUrl) return post.videoDataUrl;
    return '';
  }

  function fullSrc(post) {
    if (post.full instanceof Blob) return objectUrl(post.id + ':full', post.full);
    if (post.fullUrl) return post.fullUrl;
    if (post.fullDataUrl) return post.fullDataUrl;
    return assetUrl(post.full);
  }

  function releasePostUrls(id) {
    Array.from(objectUrls.keys()).forEach(function (key) {
      if (key.indexOf(id + ':') === 0) {
        URL.revokeObjectURL(objectUrls.get(key));
        objectUrls.delete(key);
      }
    });
  }

  /* ----------------------------------------------------------- feed render */
  function createTile(post) {
    var tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'tile';
    tile.dataset.id = post.id;
    tile.setAttribute('aria-label', '@' + post.displayId + ' 님의 사진 크게 보기');

    var img = document.createElement('img');
    img.width = post.thumbWidth || post.width;
    img.height = post.thumbHeight || post.height;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.draggable = false;
    img.alt = post.text ? post.text.slice(0, 80) : postNickname(post) + ' 님의 사진';
    img.addEventListener('error', function () { tile.classList.add('is-broken'); });
    img.src = thumbSrc(post);
    tile.appendChild(img);

    if (post.mediaType === 'video') {
      var badge = document.createElement('span');
      badge.className = 'tile-badge';
      badge.setAttribute('aria-hidden', 'true');
      badge.textContent = '▶';
      tile.appendChild(badge);
      tile.setAttribute('aria-label', postNickname(post) + ' 님의 동영상 재생');
    }

    if (post.hidden) {
      var lock = document.createElement('span');
      lock.className = 'tile-badge tile-badge-hidden';
      lock.setAttribute('aria-hidden', 'true');
      lock.textContent = '🔒';
      tile.appendChild(lock);
    }

    if (isPersonalGalleryView() && isPostPinned(post)) {
      var pin = document.createElement('span');
      pin.className = 'tile-badge tile-badge-pin';
      pin.setAttribute('aria-hidden', 'true');
      pin.textContent = '📌 고정';
      tile.appendChild(pin);
    }

    tile.addEventListener('click', function () { openLightbox(post.id); });
    return tile;
  }

  /* ------------------------------------------------------------- tag prefs */
  var LS_TAG_PREFS = 'mosaic.tagPrefs.v1';

  function sameTag(a, b) {
    return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  }

  function normalizeTag(raw) {
    return String(raw || '').replace(/^#+/, '').replace(/[,\s]+/g, '').trim();
  }

  function loadTagPrefs() {
    try {
      var saved = JSON.parse(window.localStorage.getItem(LS_TAG_PREFS) || 'null');
      if (saved) {
        tagPrefs.include = Array.isArray(saved.include) ? saved.include.filter(Boolean) : [];
        tagPrefs.exclude = Array.isArray(saved.exclude) ? saved.exclude.filter(Boolean) : [];
      }
    } catch (err) { /* 무시 */ }
  }

  function saveTagPrefs() {
    try {
      window.localStorage.setItem(LS_TAG_PREFS, JSON.stringify(tagPrefs));
    } catch (err) { /* 저장 실패는 무시 */ }
  }

  function tagFilterActive() {
    return tagPrefs.include.length > 0 || tagPrefs.exclude.length > 0;
  }

  function applyTagPrefs(list) {
    if (!tagFilterActive()) return list;
    return list.filter(function (post) {
      var tags = post.tags || [];
      var dropped = tagPrefs.exclude.some(function (t) {
        return tags.some(function (x) { return sameTag(x, t); });
      });
      if (dropped) return false;
      if (tagPrefs.include.length) {
        return tagPrefs.include.some(function (t) {
          return tags.some(function (x) { return sameTag(x, t); });
        });
      }
      return true;
    });
  }

  function updateTagStatus() {
    var inc = tagPrefs.include;
    var exc = tagPrefs.exclude;
    if (!inc.length && !exc.length) {
      tagStatus.textContent = '';
      tagClear.hidden = true;
      tagOptionsBtn.classList.remove('is-active');
      return;
    }
    var parts = [];
    if (inc.length) parts.push('#' + inc[0] + (inc.length > 1 ? ' 외 ' + (inc.length - 1) + '개' : '') + ' 포함');
    if (exc.length) parts.push('#' + exc[0] + (exc.length > 1 ? ' 외 ' + (exc.length - 1) + '개' : '') + ' 숨김');
    tagStatus.textContent = parts.join(' · ');
    tagClear.hidden = false;
    tagOptionsBtn.classList.add('is-active');
  }

  function allTagCounts() {
    var map = {};
    visibleBasePosts().forEach(function (post) {
      (post.tags || []).forEach(function (tag) {
        var key = String(tag).toLowerCase();
        if (!map[key]) map[key] = { tag: tag, count: 0 };
        map[key].count += 1;
      });
    });
    return Object.keys(map).map(function (key) { return map[key]; }).sort(function (a, b) {
      return b.count - a.count || String(a.tag).localeCompare(String(b.tag), 'ko');
    });
  }

  function makeTagChip(item, kind) {
    var chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'tag-chip';
    chip.dataset.tag = item.tag;
    chip.dataset.kind = kind;
    var pressed = tagPrefs[kind].some(function (t) { return sameTag(t, item.tag); });
    chip.setAttribute('aria-pressed', String(pressed));
    if (kind === 'exclude' && pressed) chip.classList.add('is-excluded');

    chip.appendChild(document.createTextNode('#' + item.tag));
    var count = document.createElement('span');
    count.className = 'cnt';
    count.textContent = item.count;
    chip.appendChild(count);
    return chip;
  }

  function renderTagPools() {
    var tags = allTagCounts();
    includePool.textContent = '';
    excludePool.textContent = '';
    tagPoolEmpty.hidden = tags.length > 0;
    tags.forEach(function (item) {
      includePool.appendChild(makeTagChip(item, 'include'));
      excludePool.appendChild(makeTagChip(item, 'exclude'));
    });
  }

  function toggleTagPref(kind, tag) {
    var pick = tagPrefs[kind];
    var exists = pick.some(function (t) { return sameTag(t, tag); });
    if (exists) {
      tagPrefs[kind] = pick.filter(function (t) { return !sameTag(t, tag); });
    } else {
      tagPrefs[kind] = pick.concat([tag]);
      var other = kind === 'include' ? 'exclude' : 'include';
      tagPrefs[other] = tagPrefs[other].filter(function (t) { return !sameTag(t, tag); });
    }
    saveTagPrefs();
    updateTagStatus();
    renderTagPools();
    renderFeed(true);
  }

  function clearTagPrefs(options) {
    tagPrefs.include = [];
    tagPrefs.exclude = [];
    saveTagPrefs();
    updateTagStatus();
    renderTagPools();
    renderFeed(true);
    if (!options || options.toast !== false) showToast('태그 필터를 해제했어요.');
  }

  function openTagFromLightbox(tag) {
    tagPrefs.include = [tag];
    tagPrefs.exclude = tagPrefs.exclude.filter(function (t) { return !sameTag(t, tag); });
    saveTagPrefs();
    updateTagStatus();
    closeLightbox();
    activeCategory = 'all';
    setActiveCategory('all', { scroll: false });
    window.scrollTo({ top: 0, behavior: 'auto' });
    showToast('#' + tag + ' 사진만 모아봤어요.');
  }

  function postMatchesTagPrefs(post) {
    if (!tagFilterActive()) return true;
    var tags = post.tags || [];
    var excluded = tagPrefs.exclude.some(function (t) {
      return tags.some(function (x) { return sameTag(x, t); });
    });
    if (excluded) return false;
    if (!tagPrefs.include.length) return true;
    return tagPrefs.include.some(function (t) {
      return tags.some(function (x) { return sameTag(x, t); });
    });
  }

  /* -------------------------------------------- 회원 · 즐겨찾기 · 마음(좋아요) */
  var LS_FAVS = 'mosaic.favs.v1';
  var LS_LIKES = 'mosaic.likes.v1';
  var LS_SAVES = 'mosaic.saves.v1';
  var LS_COMMENTS = 'mosaic.comments.v1';
  var LS_INQUIRIES = 'mosaic.inquiries.v1';

  // 즐겨찾기: { byUser: { '계정ID': ['회원키', ...] } } — 나만 보는 목록입니다.
  var favStore = { byUser: {} };
  // 마음: { posts: { '게시물ID': ['계정ID', ...] } } — 누가 눌렀는지는 작성자 본인만 볼 수 있습니다.
  var likeStore = { posts: {} };
  // 보관: { byUser: { '계정ID': ['게시물ID', ...] } } — 완전 비공개. 숫자·목록을 어디에도 노출하지 않습니다.
  var saveStore = { byUser: {} };
  // 댓글: { byPost: { '게시물ID': [{ id, userId|seedId, nick, avatar, body, at }] } }
  var commentStore = { byPost: {} };
  var commentSeedReady = false;

  function accountKey() {
    var user = MosaicAuth.currentUser();
    return user && user.id ? user.id : 'guest';
  }

  function readJson(key, fallback) {
    try {
      var raw = JSON.parse(window.localStorage.getItem(key) || 'null');
      return raw && typeof raw === 'object' ? raw : fallback;
    } catch (err) { return fallback; }
  }

  function loadPeopleStores() {
    var favs = readJson(LS_FAVS, {});
    favStore.byUser = (favs.byUser && typeof favs.byUser === 'object') ? favs.byUser : {};
    var likes = readJson(LS_LIKES, {});
    likeStore.posts = (likes.posts && typeof likes.posts === 'object') ? likes.posts : {};
    var saves = readJson(LS_SAVES, {});
    saveStore.byUser = (saves.byUser && typeof saves.byUser === 'object') ? saves.byUser : {};
    var comments = readJson(LS_COMMENTS, {});
    commentStore.byPost = (comments.byPost && typeof comments.byPost === 'object') ? comments.byPost : {};
    commentSeedReady = Boolean(comments.seeded);
    seedCommentsIfNeeded();
  }

  function saveFavs() {
    try { window.localStorage.setItem(LS_FAVS, JSON.stringify(favStore)); } catch (err) { /* 무시 */ }
  }

  function saveLikes() {
    try { window.localStorage.setItem(LS_LIKES, JSON.stringify(likeStore)); } catch (err) { /* 무시 */ }
  }

  function saveSaves() {
    try { window.localStorage.setItem(LS_SAVES, JSON.stringify(saveStore)); } catch (err) { /* 무시 */ }
  }

  function saveComments() {
    try {
      window.localStorage.setItem(LS_COMMENTS, JSON.stringify({ v: 1, seeded: true, byPost: commentStore.byPost }));
    } catch (err) { /* 무시 */ }
  }

  function favList() {
    var list = favStore.byUser[accountKey()];
    return Array.isArray(list) ? list : [];
  }

  function isFav(key) {
    return Boolean(key) && favList().indexOf(key) !== -1;
  }

  function toggleFav(key) {
    if (!key) return false;
    var list = favList().slice();
    var at = list.indexOf(key);
    if (at === -1) list.push(key); else list.splice(at, 1);
    favStore.byUser[accountKey()] = list;
    saveFavs();
    var on = at === -1;
    if (window.MosaicCloud && MosaicCloud.on && MosaicAuth.currentUser()) {
      MosaicCloud.favorite(key, on).then(function (res) {
        if (res && Array.isArray(res.ids)) { favStore.byUser[accountKey()] = res.ids; saveFavs(); }
      }).catch(function (err) {
        favStore.byUser[accountKey()] = list.filter(function (k) { return k !== key; }).concat(on ? [] : [key]);
        saveFavs();
        showToast(err && err.message ? err.message : '즐겨찾기를 저장하지 못했어요.');
      });
    }
    return on;
  }

  function likersOf(post) {
    var keys = likeStore.posts[post.id];
    return Array.isArray(keys) ? keys : [];
  }

  function likeCount(post) {
    if (window.MosaicCloud && MosaicCloud.on && post && typeof post.likeCount === 'number') {
      var guestOn = likersOf(post).indexOf('guest') !== -1 ? 1 : 0;
      return post.likeCount + guestOn;
    }
    return (Number(post.likes) || 0) + likersOf(post).length;
  }

  function isLiked(post) {
    return likersOf(post).indexOf(accountKey()) !== -1;
  }

  function toggleLike(post) {
    var keys = likersOf(post).slice();
    var key = accountKey();
    var at = keys.indexOf(key);
    var next = at === -1;
    if (next) keys.push(key); else keys.splice(at, 1);
    likeStore.posts[post.id] = keys;
    saveLikes();
    if (window.MosaicCloud && MosaicCloud.on && key !== 'guest') {
      MosaicCloud.like(post.id, next).then(function (res) {
        if (res && typeof res.likes === 'number') {
          post.likeCount = res.likes;
          if (lightboxPost && lightboxPost.id === post.id) { updateLightboxLike(); syncLikeSurfaces(); }
          if (bestMode) renderFeed(true);
        }
      }).catch(function (err) {
        var revert = likersOf(post).filter(function (k) { return k !== key; });
        if (!next) revert.push(key);
        likeStore.posts[post.id] = revert;
        saveLikes();
        if (!lightbox.hidden) updateLightboxLike();
        showToast(err && err.message ? err.message : '마음을 저장하지 못했어요.');
      });
    }
    return next;
  }

  /* 보관함 — 계정별 완전 비공개. 보관 수·사람 목록은 어디에도 그리지 않습니다. */
  function savedList() {
    var user = MosaicAuth.currentUser();
    if (!user) return [];
    var list = saveStore.byUser[user.id];
    return Array.isArray(list) ? list : [];
  }

  function isSaved(post) {
    return Boolean(post) && savedList().indexOf(post.id) !== -1;
  }

  function toggleSave(post) {
    var user = MosaicAuth.currentUser();
    if (!user) {
      openAuth('login');
      showToast('로그인하면 보관함에 담을 수 있어요.');
      return null;
    }
    var list = savedList().slice();
    var at = list.indexOf(post.id);
    if (at === -1) list.unshift(post.id); else list.splice(at, 1);
    saveStore.byUser[user.id] = list;
    saveSaves();
    var on = at === -1;
    if (window.MosaicCloud && MosaicCloud.on) {
      MosaicCloud.savePost(post.id, on).then(function (res) {
        if (res && Array.isArray(res.postIds)) { saveStore.byUser[user.id] = res.postIds; saveSaves(); }
      }).catch(function (err) {
        saveStore.byUser[user.id] = list.filter(function (id) { return id !== post.id; });
        if (!on) saveStore.byUser[user.id].unshift(post.id);
        saveSaves();
        showToast(err && err.message ? err.message : '보관함에 저장하지 못했어요.');
      });
    }
    return on;
  }

  /* 댓글 */
  /* 샘플 사진 댓글도 함께 삭제(2026-12-08) — 빈 객체만 유지해 저장 로직은 그대로 동작합니다. */
  var SEED_COMMENTS = {};

  function seedCommentsIfNeeded() {
    if (commentSeedReady) return;
    Object.keys(SEED_COMMENTS).forEach(function (postId) {
      if (commentStore.byPost[postId] && commentStore.byPost[postId].length) return;
      commentStore.byPost[postId] = SEED_COMMENTS[postId].map(function (item, i) {
        return {
          id: 'seedc-' + postId + '-' + i,
          userId: '',
          seedId: item.seedId,
          nick: item.nick,
          avatar: '',
          body: item.body,
          at: item.at,
          likes: [],
          hidden: false
        };
      });
    });
    commentSeedReady = true;
    saveComments();
  }

  function commentsOf(post) {
    if (!post) return [];
    var list = commentStore.byPost[post.id];
    return Array.isArray(list) ? list.slice() : [];
  }

  function commentAuthor(comment) {
    if (comment.userId) {
      var info = ownerInfo(comment.userId);
      if (info) return info;
    }
    if (comment.seedId) {
      var seed = ownerInfo(comment.seedId);
      if (seed) return seed;
      return { key: comment.seedId, id: comment.seedId, nickname: comment.nick || comment.seedId, avatar: comment.avatar || '' };
    }
    return { key: '', id: '', nickname: comment.nick || '게스트', avatar: comment.avatar || '' };
  }

  function canDeleteComment(comment, post) {
    var me = MosaicAuth.currentUser();
    if (!me) return !adminPanel.hidden && hasAdminSession();
    if (comment.userId && comment.userId === me.id) return true;
    if (post && post.userId && post.userId === me.id) return true;
    return !adminPanel.hidden || hasAdminSession();
  }

  function addComment(post, body) {
    var me = MosaicAuth.currentUser();
    if (!me || !post) return false;
    var text = String(body || '').trim().slice(0, 300);
    if (!text) return false;
    var list = commentsOf(post);
    var localId = 'c_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    list.push({
      id: localId,
      userId: me.id,
      seedId: '',
      nick: me.displayId,
      avatar: me.avatar || '',
      body: text,
      at: Date.now(),
      likes: [],
      hidden: false
    });
    commentStore.byPost[post.id] = list;
    saveComments();
    if (window.MosaicCloud && MosaicCloud.on) {
      MosaicCloud.addComment(post.id, text).then(function (res) {
        var saved = res && res.comment ? res.comment : null;
        var current = commentsOf(post).map(function (comment) {
          return comment.id === localId && saved ? saved : comment;
        });
        commentStore.byPost[post.id] = current;
        saveComments();
        if (lightboxPost && lightboxPost.id === post.id) renderComments(post);
      }).catch(function (err) {
        commentStore.byPost[post.id] = commentsOf(post).filter(function (comment) { return comment.id !== localId; });
        saveComments();
        if (lightboxPost && lightboxPost.id === post.id) renderComments(post);
        showToast(err && err.message ? err.message : '댓글을 저장하지 못했어요.');
      });
    }
    return true;
  }

  function deleteComment(post, commentId) {
    if (!post) return false;
    var list = commentsOf(post).filter(function (comment) { return comment.id !== commentId; });
    commentStore.byPost[post.id] = list;
    saveComments();
    if (window.MosaicCloud && MosaicCloud.on) {
      MosaicCloud.deleteComment(commentId).catch(function (err) {
        showToast(err && err.message ? err.message : '댓글을 삭제하지 못했어요.');
      });
    }
    return true;
  }

  function commentLikes(comment) {
    return Array.isArray(comment && comment.likes) ? comment.likes : [];
  }

  function toggleCommentLike(post, commentId) {
    var list = commentsOf(post);
    var target = null;
    list.forEach(function (comment) { if (comment.id === commentId) target = comment; });
    if (!target) return null;
    var likes = commentLikes(target).slice();
    var key = accountKey();
    var at = likes.indexOf(key);
    if (at === -1) likes.push(key); else likes.splice(at, 1);
    target.likes = likes;
    commentStore.byPost[post.id] = list;
    saveComments();
    var on = at === -1;
    if (window.MosaicCloud && MosaicCloud.on && key !== 'guest') {
      MosaicCloud.commentLike(commentId, on).then(function (res) {
        if (!res || !Array.isArray(res.likes)) return;
        var current = commentsOf(post);
        current.forEach(function (comment) { if (comment.id === commentId) comment.likes = res.likes; });
        commentStore.byPost[post.id] = current;
        saveComments();
        if (lightboxPost && lightboxPost.id === post.id) renderComments(post);
      }).catch(function () { /* 무시 */ });
    }
    return on;
  }

  function setCommentHidden(post, commentId, hidden) {
    var list = commentsOf(post);
    var target = null;
    list.forEach(function (comment) { if (comment.id === commentId) target = comment; });
    if (!target) return false;
    target.hidden = Boolean(hidden);
    commentStore.byPost[post.id] = list;
    saveComments();
    if (window.MosaicCloud && MosaicCloud.on) {
      MosaicCloud.hideComment(commentId, hidden).catch(function (err) {
        showToast(err && err.message ? err.message : '댓글을 숨기지 못했어요.');
      });
    }
    return true;
  }

  function renderComments(post) {
    if (!lbCommentList || !post) return;
    var me = MosaicAuth.currentUser();
    var isOwner = Boolean(me && post.userId && post.userId === me.id);
    var adminView = !adminPanel.hidden || hasAdminSession();
    var canModerate = isOwner || adminView;
    var banned = bannedIds();
    var list = commentsOf(post).sort(function (a, b) { return a.at - b.at; });
    var visible = list.filter(function (comment) {
      if (comment.userId && banned[comment.userId] && !adminView) return false;
      return !comment.hidden || canModerate;
    });

    lbCommentList.textContent = '';
    visible.forEach(function (comment) {
      var author = commentAuthor(comment);
      var row = document.createElement('article');
      row.className = 'lb-comment' + (comment.hidden ? ' is-hidden' : '');
      row.dataset.commentId = comment.id;

      var avatar = document.createElement('span');
      avatar.className = 'avatar avatar-xs';
      paintAvatar(avatar, author.avatar || '', author.nickname || author.id || 'm');

      var copy = document.createElement('div');
      copy.className = 'lb-comment-copy';

      var head = document.createElement('div');
      head.className = 'lb-comment-head';

      var who = document.createElement('button');
      who.type = 'button';
      who.className = 'lb-comment-who';
      who.title = '이 회원의 갤러리 보기';
      var nick = document.createElement('b');
      nick.textContent = author.nickname || author.id || comment.nick || '게스트';
      who.appendChild(nick);
      var acc = author.id || author.key || '';
      if (acc) {
        var handle = document.createElement('span');
        handle.className = 'lb-comment-account';
        handle.textContent = ' (' + acc + ')';
        who.appendChild(handle);
      }
      if (author.key) {
        who.addEventListener('click', function () {
          closeLightbox();
          if (me && author.key === me.id) openMineGallery();
          else openUserGallery(author.key);
        });
      } else {
        who.disabled = true;
      }

      var date = document.createElement('time');
      date.className = 'lb-comment-date';
      date.textContent = formatDate(comment.at);

      head.appendChild(who);
      head.appendChild(date);

      var actions = document.createElement('div');
      actions.className = 'lb-comment-actions';

      if (comment.userId && banned[comment.userId]) {
        var bannedTag = document.createElement('span');
        bannedTag.className = 'lb-comment-hidden-tag';
        bannedTag.textContent = '강퇴';
        actions.appendChild(bannedTag);
      }
      if (comment.hidden) {
        var hiddenTag = document.createElement('span');
        hiddenTag.className = 'lb-comment-hidden-tag';
        hiddenTag.textContent = '숨김';
        actions.appendChild(hiddenTag);
      }

      var likeBtn = document.createElement('button');
      likeBtn.type = 'button';
      likeBtn.className = 'lb-comment-like';
      var liked = commentLikes(comment).indexOf(accountKey()) !== -1;
      likeBtn.setAttribute('aria-pressed', String(liked));
      likeBtn.setAttribute('aria-label', liked ? '댓글 마음 취소' : '댓글 마음');
      likeBtn.textContent = (liked ? '♥ ' : '♡ ') + commentLikes(comment).length;
      likeBtn.addEventListener('click', function () {
        var next = toggleCommentLike(post, comment.id);
        if (next === null) return;
        renderComments(post);
      });
      actions.appendChild(likeBtn);

      if (canModerate) {
        var hideBtn = document.createElement('button');
        hideBtn.type = 'button';
        hideBtn.className = 'lb-comment-action';
        hideBtn.textContent = comment.hidden ? '숨김 해제' : '숨김';
        hideBtn.addEventListener('click', function () {
          setCommentHidden(post, comment.id, !comment.hidden);
          renderComments(post);
          showToast(comment.hidden ? '댓글을 다시 보이게 했어요.' : '댓글을 숨겼어요.');
        });
        actions.appendChild(hideBtn);
      }

      if (canDeleteComment(comment, post)) {
        var del = document.createElement('button');
        del.type = 'button';
        del.className = 'lb-comment-action is-delete';
        del.textContent = '삭제';
        del.addEventListener('click', function () {
          deleteComment(post, comment.id);
          renderComments(post);
          showToast('댓글을 삭제했어요.');
        });
        actions.appendChild(del);
      }

      var body = document.createElement('p');
      body.className = 'lb-comment-body';
      body.textContent = comment.body;

      head.appendChild(actions);
      copy.appendChild(head);
      copy.appendChild(body);
      row.appendChild(avatar);
      row.appendChild(copy);
      lbCommentList.appendChild(row);
    });

    lbCommentEmpty.hidden = visible.length > 0;
    lbCommentEmpty.textContent = visible.length ? '' : (list.length && !canModerate
      ? '아직 댓글이 없어요.' : '아직 댓글이 없어요. 첫 댓글을 남겨보세요.');
    lbCommentForm.hidden = !me;
    lbCommentLogin.hidden = Boolean(me);

    if (lbCommentInput) lbCommentInput.value = '';
  }

  /* 문의 — 로그인 여부와 관계없이 보낼 수 있습니다. */
  var inquiryStore = { items: [] };

  function loadInquiries() {
    var raw = readJson(LS_INQUIRIES, {});
    inquiryStore.items = Array.isArray(raw.items) ? raw.items : [];
  }

  function saveInquiries() {
    try { window.localStorage.setItem(LS_INQUIRIES, JSON.stringify({ v: 1, items: inquiryStore.items })); }
    catch (err) { /* 무시 */ }
  }

  /* --- 예전 브라우저(local) 저장 → R2 실서버 이관 -------------------------- */
  function runLocalMigration(options) {
    var opts = options || {};
    if (!window.MosaicMigration || !MosaicMigration.on) return Promise.resolve(null);
    var me = MosaicAuth.currentUser();
    if (!me || !me.id) return Promise.resolve(null);
    return MosaicMigration.run(me, {
      force: Boolean(opts.force),
      onProgress: function (done, total) {
        if (opts.onProgress) { opts.onProgress(done, total); return; }
        showToast('예전 사진을 옮기는 중… ' + done + ' / ' + total);
      }
    }).then(function (report) {
      if (!report || !report.ok) return report;
      var moved = report.posts + report.postsSkipped;
      if (report.posts > 0) {
        showToast('예전 기기에 있던 사진 ' + report.posts + '장을 실서버로 옮겼어요!');
      } else if (opts.force && report.postsFailed > 0) {
        showToast('사진 이관에 실패했어요. 잠시 후 다시 시도해 주세요.');
      } else if (opts.force && moved > 0) {
        showToast('이미 실서버에 있는 사진이에요.');
      } else if (opts.force) {
        showToast('이 브라우저에 옮길 예전 사진이 없어요.');
      }
      return (report.posts > 0 || report.classroom || report.settings)
        ? Promise.all([refreshPosts(), syncCloud()]).then(function () { return report; })
        : report;
    }).catch(function () { return null; });
  }

  /* 서버 프로필 사진이 깨졌을 때(404 등) 이 기기에 남은 예전 프로필 사진으로 되살립니다. */
  function healLocalAvatar() {
    var me = MosaicAuth.currentUser();
    if (!me || !me.id || !window.MosaicMigration || !MosaicMigration.on) return Promise.resolve(null);
    if (typeof MosaicMigration.localProfile !== 'function') return Promise.resolve(null);
    var current = me.avatar || '';
    function restore() {
      return MosaicMigration.localProfile(me.id).then(function (local) {
        if (!local || !local.avatar) return null;
        return MosaicAuth.updateProfile({ avatar: local.avatar }).then(function () {
          renderHeader();
          renderMineHeader();
          showToast('프로필 사진을 이 기기에 있던 원본으로 되살렸어요.');
        });
      }).catch(function () { return null; });
    }
    if (!current) return restore();
    return new Promise(function (resolve) {
      var img = new Image();
      img.onload = function () { resolve(null); };
      img.onerror = function () { restore().then(function () { resolve(null); }, function () { resolve(null); }); };
      img.src = current.replace(/[?&]v=\d+/, '') + (current.indexOf('?') === -1 ? '?' : '&') + 'v=' + Date.now();
    });
  }

  /* 부팅 시: 아직 안 옮긴 내 사진이 이 기기에 남아 있으면 자동으로 다시 시도 */
  function maybeMigrateOnBoot() {
    if (!window.MosaicMigration || !MosaicMigration.on) return Promise.resolve(null);
    var me = MosaicAuth.currentUser();
    if (!me || !me.id) return Promise.resolve(null);
    if (!MosaicMigration.done()) return runLocalMigration();
    return MosaicMigration.pending(me).then(function (pending) {
      return pending ? runLocalMigration() : null;
    }).catch(function () { return null; });
  }

  /* 이관 결과를 관리자 화면에 자세히 보여 줄 문장으로 만듭니다. */
  function migrationReportText(info, report) {
    var lines = [];
    if (info) {
      lines.push('로컬에서 찾은 사진 ' + (Number(info.postsTotal) || 0) + '장 (IndexedDB ' +
        (Number(info.idbPosts) || 0) + ' · localStorage ' + (Number(info.lsPosts) || 0) + ')');
      var owners = info.postsByUser ? Object.keys(info.postsByUser) : [];
      if (owners.length) {
        lines.push('로컬 아이디별: ' + owners.map(function (key) {
          return key + ' ' + info.postsByUser[key] + '장';
        }).join(', '));
      }
      if (info.idbError) lines.push('IndexedDB 읽기 오류: ' + info.idbError);
      if (!info.classroomSeats) lines.push('로컬 교실 좌석 0석');
    }
    if (report && report.mappedFrom && report.mappedFrom.length) {
      lines.push('예전 로컬 아이디(' + report.mappedFrom.join(', ') + ')의 사진·자리를 내 계정으로 합쳤어요.');
    }
    if (report) {
      lines.push('결과: 업로드 ' + report.posts + '장 · 이미 있음 ' + report.postsSkipped + '장' +
        (report.postsFailed ? ' · 실패 ' + report.postsFailed + '장' : '') +
        ' / 교실 ' + report.classroom + '석 / 설정 ' + (report.settings ? '됨' : '없음') +
        ' / 프로필 ' + (report.profile ? '반영' : '그대로'));
      if (report.firstError) lines.push('실패 사유: ' + report.firstError);
    }
    return lines.join('\n');
  }

  /* 서버에 아직 없는 계정인데 브라우저에 예전 기록이 있으면 회원가입으로 안내 */
  function offerLocalSignup(rawId, err) {
    if (!err || err.code !== 'bad_credentials') return Promise.resolve(false);
    if (!window.MosaicMigration || !MosaicMigration.on) return Promise.resolve(false);
    var id = String(rawId || '').trim().toLowerCase();
    if (!id) return Promise.resolve(false);
    return Promise.all([
      MosaicMigration.summary(id).catch(function () { return null; }),
      MosaicMigration.onServer(id).catch(function () { return false; })
    ]).then(function (results) {
      var info = results[0];
      var onServer = results[1];
      if (!info || !info.exists || onServer) return false;
      var local = info.user || {};
      authMode = 'signup';
      applyAuthMode();
      authId.value = id;
      if (authNick) authNick.value = local.displayId || '';
      if (authX) authX.value = local.xHandle ? '@' + local.xHandle : '';
      if (authIg) authIg.value = local.igHandle ? '@' + local.igHandle : '';
      var links = local.links || {};
      if (authBluesky) authBluesky.value = links.bluesky || '';
      if (authYoutube) authYoutube.value = links.youtube || '';
      if (authTiktok) authTiktok.value = links.tiktok || '';
      if (authBlog) authBlog.value = links.blog || '';
      if (authPostype) authPostype.value = links.postype || '';
      if (authWebsite) authWebsite.value = links.website || '';
      if (authDefaultCat) authDefaultCat.value = local.defaultCategory || 'all';
      signupAvatar = local.avatar || null;
      renderSignupAvatar();
      authPw.value = '';
      authError.textContent = '실서버 첫 연결이라 @' + id + ' 계정을 한 번만 다시 등록해 주세요.' +
        (info.posts ? ' 비밀번호만 입력하면 아까 올린 사진 ' + info.posts + '장도 자동으로 옮겨져요.' : '');
      authError.hidden = false;
      authPw.focus();
      return true;
    }).catch(function () { return false; });
  }

  /* --- 실서버(R2 모드) 동기화: 아요·즐겨찾기·보관함·댓글·교실·문의 --- */
  function applyCloudData(data) {
    if (!data) return null;
    var me = MosaicAuth.currentUser();
    var key = me && me.id ? me.id : 'guest';
    commentStore.byPost = (data.comments && data.comments.byPost) ? data.comments.byPost : {};
    commentSeedReady = true;
    likeStore.posts = {};
    (data.likedPostIds || []).forEach(function (id) { likeStore.posts[id] = [key]; });
    saveStore.byUser[key] = data.savedPostIds || [];
    favStore.byUser[key] = data.favoriteUserIds || [];
    if (data.adminInquiries) inquiryStore.items = data.adminInquiries;
    else if (data.inquiries) inquiryStore.items = data.inquiries;
    if (Array.isArray(data.notices)) setNotices(data.notices);
    saveLikes(); saveFavs(); saveSaves(); saveComments(); saveInquiries();
    if (window.MosaicClassroom && data.classroom) MosaicClassroom.applyServerState(data.classroom, data.teacherLines);
    return data;
  }

  function syncCloud() {
    if (!window.MosaicCloud || !MosaicCloud.on) return Promise.resolve(null);
    return MosaicCloud.sync()
      .then(function (data) { applyCloudData(data); return data; })
      .catch(function () { return null; });
  }

  function resetSocialCaches() {
    commentSeedReady = true;
    likeStore.posts = {};
    saveStore.byUser = {};
    favStore.byUser = {};
    inquiryStore.items = [];
    saveLikes(); saveFavs(); saveSaves(); saveComments(); saveInquiries();
  }

  function inquiryStatusLabel(status) {
    return status === 'read' ? '확인됨' : '대기';
  }

  function renderInquiryHistory() {
    if (!inquiryHistoryBox) return;
    var me = MosaicAuth.currentUser();
    if (!me) { inquiryHistoryBox.hidden = true; return; }
    inquiryHistoryBox.hidden = false;
    var mine = inquiryStore.items.filter(function (item) { return item.userId === me.id; })
      .sort(function (a, b) { return b.at - a.at; });
    inquiryList.textContent = '';
    inquiryEmpty.hidden = mine.length > 0;
    mine.forEach(function (item) {
      var row = document.createElement('article');
      row.className = 'inquiry-item';
      var head = document.createElement('div');
      head.className = 'inquiry-item-head';
      var title = document.createElement('b');
      title.textContent = item.title || '(제목 없음)';
      var tag = document.createElement('span');
      tag.className = 'inquiry-status' + (item.status === 'read' ? ' is-read' : '');
      tag.textContent = inquiryStatusLabel(item.status);
      var date = document.createElement('time');
      date.textContent = formatDate(item.at);
      head.appendChild(title);
      head.appendChild(tag);
      head.appendChild(date);
      var body = document.createElement('p');
      body.className = 'inquiry-item-body';
      body.textContent = item.body;
      row.appendChild(head);
      row.appendChild(body);
      inquiryList.appendChild(row);
    });
  }

  function openInquiry() {
    if (!inquiryModal) return;
    var me = MosaicAuth.currentUser();
    inquiryError.hidden = true;
    inquirySubject.value = '';
    inquiryBody.value = '';
    if (inquiryContact) inquiryContact.value = '';
    if (me) {
      inquirySender.textContent = '보내는 사람 · ' + me.displayId + ' (@' + me.id + ')';
      if (inquiryContactField) inquiryContactField.hidden = true;
    } else {
      inquirySender.textContent = '보내는 사람 · 비로그인 방문자';
      if (inquiryContactField) inquiryContactField.hidden = false;
    }
    renderInquiryHistory();
    openModal(inquiryModal, inquirySubject);
  }

  function renderAdminInquiries() {
    if (!adminInquiries) return;
    var items = inquiryStore.items.slice().sort(function (a, b) { return b.at - a.at; });
    adminInquiries.textContent = '';
    if (adminInquiriesEmpty) adminInquiriesEmpty.hidden = items.length > 0;
    items.forEach(function (item) {
      var row = document.createElement('article');
      row.className = 'admin-inquiry' + (item.status === 'read' ? ' is-read' : '');
      row.dataset.inquiryId = item.id;

      var head = document.createElement('div');
      head.className = 'admin-inquiry-head';
      var title = document.createElement('b');
      title.textContent = item.title || '(제목 없음)';
      var tag = document.createElement('span');
      tag.className = 'inquiry-status' + (item.status === 'read' ? ' is-read' : '');
      tag.textContent = inquiryStatusLabel(item.status);
      var date = document.createElement('time');
      date.textContent = formatDate(item.at);
      head.appendChild(title);
      head.appendChild(tag);
      head.appendChild(date);

      var who = document.createElement('p');
      who.className = 'admin-inquiry-who';
      who.textContent = (item.userId ? (item.nick || '') + ' (@' + item.userId + ')' : '비로그인 방문자') +
        (item.contact ? ' · 연락처 ' + item.contact : '');

      var body = document.createElement('p');
      body.className = 'admin-inquiry-body';
      body.textContent = item.body;

      var actions = document.createElement('div');
      actions.className = 'admin-inquiry-actions';
      var toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'btn-outline btn-sm';
      toggle.textContent = item.status === 'read' ? '대기로' : '확인됨으로';
      toggle.addEventListener('click', function () {
        var next = item.status === 'read' ? 'pending' : 'read';
        item.status = next;
        saveInquiries();
        renderAdminInquiries();
        setAdminStatus(adminPostStatus, '문의 상태를 바꿨어요.');
        if (window.MosaicCloud && MosaicCloud.on) {
          MosaicCloud.setInquiryStatus(item.id, next).catch(function () {
            item.status = next === 'read' ? 'pending' : 'read';
            saveInquiries();
            renderAdminInquiries();
            setAdminStatus(adminPostStatus, '문의 상태를 서버에 저장하지 못했어요.');
          });
        }
      });
      actions.appendChild(toggle);

      row.appendChild(head);
      row.appendChild(who);
      row.appendChild(body);
      row.appendChild(actions);
      adminInquiries.appendChild(row);
    });
  }

  function submitInquiry(event) {
    event.preventDefault();
    inquiryError.hidden = true;
    var me = MosaicAuth.currentUser();
    var body = inquiryBody.value.trim();
    if (!body) {
      inquiryError.textContent = '문의 내용을 입력해 주세요.';
      inquiryError.hidden = false;
      inquiryBody.focus();
      return;
    }
    var item = {
      id: 'inq_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      userId: me ? me.id : '',
      nick: me ? me.displayId : '',
      contact: !me && inquiryContact ? inquiryContact.value.trim().slice(0, 60) : '',
      title: inquirySubject.value.trim().slice(0, 60) || '(제목 없음)',
      body: body.slice(0, 1000),
      at: Date.now(),
      status: 'pending'
    };
    inquiryStore.items.push(item);
    saveInquiries();
    if (window.MosaicCloud && MosaicCloud.on) {
      MosaicCloud.addInquiry({
        title: item.title,
        body: item.body,
        contact: item.contact
      }).then(function (res) {
        var saved = res && res.inquiry ? res.inquiry : null;
        if (!saved) return;
        inquiryStore.items = inquiryStore.items.map(function (row) {
          return row.id === item.id ? saved : row;
        });
        saveInquiries();
        renderInquiryHistory();
        if (!adminPanel.hidden) renderAdminInquiries();
      }).catch(function () { /* 문의 저장 실패는 사용자에게 알리지 않음(서버 오류 시에도 화면 유지) */ });
    }
    inquirySubject.value = '';
    inquiryBody.value = '';
    if (inquiryContact) inquiryContact.value = '';
    renderInquiryHistory();
    if (!adminInquiries || adminPanel.hidden) { /* 관리자 화면은 열려 있을 때만 갱신 */ }
    if (!adminPanel.hidden) renderAdminInquiries();
    showToast('문의를 보냈어요. 확인 후 연락드릴게요.');
  }

  /* --- 회원 디렉터리 (가입 회원 + 시드 작성자) --- */
  function buildSeedOwners() {
    var map = {};
    posts.forEach(function (post) {
      if (post.userId) return;
      var key = ownerKey(post);
      if (!key || map[key]) return;
      map[key] = {
        key: key, id: '', displayId: post.displayId || key,
        nickname: postNickname(post) || post.displayId || key,
        avatar: post.avatar || '', intro: String(post.intro || '').slice(0, 30),
        xHandle: post.xHandle || '',
        igHandle: post.igHandle || '',
        links: {},
        isSeed: true, deletedAt: 0
      };
    });
    return map;
  }

  function ownerInfo(key) {
    if (!key) return null;
    for (var i = 0; i < usersCache.length; i++) {
      var user = usersCache[i];
      if (user.id !== key) continue;
      return {
        key: key, id: user.id, displayId: user.displayId || user.id,
        nickname: user.displayId || user.id, avatar: user.avatar || '',
        intro: String(user.intro || '').slice(0, 30),
        xHandle: user.xHandle || '', igHandle: user.igHandle || '',
        links: user.links || {},
        isSeed: false, deletedAt: Number(user.deletedAt) || 0
      };
    }
    if (seedOwnerIndex[key]) return seedOwnerIndex[key];
    var sample = posts.filter(function (p) { return ownerKey(p) === key; })[0];
    if (!sample) return null;
    return {
      key: key, id: sample.userId || '', displayId: sample.displayId || key,
      nickname: postNickname(sample) || key, avatar: sample.avatar || '',
      intro: String(sample.intro || '').slice(0, 30),
      xHandle: sample.xHandle || '',
      igHandle: sample.igHandle || '',
      links: {},
      isSeed: !sample.userId, deletedAt: 0
    };
  }

  function publicPostsOf(key) {
    return posts.filter(function (post) { return ownerKey(post) === key && !post.hidden; });
  }

  // 검색·즐겨찾기 목록에 쓰는 회원 디렉터리 (탈뺀 유예 회원 제외)
  function userDirectory() {
    var out = [];
    var seen = {};
    usersCache.forEach(function (user) {
      if (!user || !user.id || user.deletedAt) return;
      seen[user.id] = true;
      out.push(ownerInfo(user.id));
    });
    Object.keys(seedOwnerIndex).forEach(function (key) {
      if (seen[key]) return;
      out.push(seedOwnerIndex[key]);
    });
    return out.filter(Boolean).sort(function (a, b) {
      var diff = publicPostsOf(b.key).length - publicPostsOf(a.key).length;
      return diff || String(a.nickname).localeCompare(String(b.nickname), 'ko');
    });
  }

  /* --- 회원 목록 UI --- */
  function makeUserRow(info, options) {
    var opts = options || {};
    var row = document.createElement('div');
    row.className = 'user-row';

    var main = document.createElement('button');
    main.type = 'button';
    main.className = 'user-row-main';
    main.title = '이 회원의 갤러리 보기';

    var avatar = document.createElement('span');
    avatar.className = 'avatar avatar-sm';
    paintAvatar(avatar, info.avatar || '', info.nickname || info.displayId);

    var copy = document.createElement('div');
    copy.className = 'user-row-copy';
    var name = document.createElement('p');
    name.className = 'user-row-name';
    var strong = document.createElement('b');
    strong.textContent = info.nickname || info.displayId;
    var account = document.createElement('span');
    account.textContent = ' (' + (info.id || info.displayId) + ')';
    name.appendChild(strong);
    name.appendChild(account);
    var meta = document.createElement('p');
    meta.className = 'user-row-meta';
    var intro = String(info.intro || '').trim();
    if (intro) meta.textContent = intro;
    else meta.hidden = true;
    copy.appendChild(name);
    copy.appendChild(meta);

    main.appendChild(avatar);
    main.appendChild(copy);
    main.addEventListener('click', function () {
      closeModal(usersModal);
      closeModal(likersModal);
      openUserGallery(info.key);
    });
    row.appendChild(main);

    if (opts.star !== false) {
      var star = document.createElement('button');
      star.type = 'button';
      star.className = 'user-row-star';
      var on = isFav(info.key);
      star.setAttribute('aria-pressed', String(on));
      star.setAttribute('aria-label', (on ? '즐겨찾기 해제: ' : '즐겨찾기: ') + (info.nickname || info.displayId));
      star.textContent = on ? '★' : '☆';
      star.addEventListener('click', function () {
        var next = toggleFav(info.key);
        star.setAttribute('aria-pressed', String(next));
        star.textContent = next ? '★' : '☆';
        star.setAttribute('aria-label', (next ? '즐겨찾기 해제: ' : '즐겨찾기: ') + (info.nickname || info.displayId));
        showToast(next ? '즐겨찾기에 담았어요. 나만 볼 수 있어요.' : '즐겨찾기에서 뺐어요.');
        renderFavSection();
        if (viewUserKey === info.key) renderUserHeader();
        if (lightboxPost && ownerKey(lightboxPost) === info.key) updateLightboxFav();
      });
      row.appendChild(star);
    }

    return row;
  }

  function renderFavSection() {
    favListEl.textContent = '';
    var keys = favList();
    var shown = 0;
    keys.forEach(function (key) {
      var info = ownerInfo(key);
      if (!info || info.deletedAt) return;
      favListEl.appendChild(makeUserRow(info));
      shown += 1;
    });
    favCount.textContent = shown ? shown + '명' : '';
    favEmpty.hidden = shown > 0;
  }

  function renderUserResults() {
    var q = String(userSearchInput.value || '').trim().toLowerCase();
    userResults.textContent = '';
    var rows = 0;
    userDirectory().forEach(function (info) {
      if (q) {
        var hay = (info.nickname || '') + ' ' + (info.displayId || '') + ' ' + (info.id || '');
        if (hay.toLowerCase().indexOf(q) === -1) return;
      }
      userResults.appendChild(makeUserRow(info));
      rows += 1;
    });
    userResultsEmpty.hidden = rows > 0;
    userResultsEmpty.textContent = q ? '검색 결과가 없어요.' : '아직 찾을 수 있는 회원이 없어요.';
  }

  function openUsersModal() {
    renderFavSection();
    userSearchInput.value = '';
    renderUserResults();
    openModal(usersModal, userSearchInput);
  }

  /* --- 다른 회원 갤러리 --- */
  function renderUserHeader() {
    if (!userHeader) return;
    var active = Boolean(viewUserKey) && !viewMine;
    userHeader.hidden = !active;
    if (!active) return;
    var info = ownerInfo(viewUserKey);
    if (!info) { userHeader.hidden = true; return; }
    paintAvatar(userAvatar, info.avatar || '', info.nickname || info.displayId);
    userName.textContent = '';
    var strong = document.createElement('strong');
    strong.textContent = info.nickname || info.displayId;
    var account = document.createElement('span');
    account.className = 'mine-account';
    account.textContent = ' (' + (info.id || info.displayId) + ')';
    userName.appendChild(strong);
    userName.appendChild(account);

    userSocial.textContent = '';
    userSocial.hidden = true;
    var icons = socialIconLinks(info);
    if (icons) {
      userSocial.appendChild(icons);
      userSocial.hidden = false;
    }
    renderIntro(userIntro, info.intro, { editable: false });

    var on = isFav(info.key);
    userFav.setAttribute('aria-pressed', String(on));
    userFav.textContent = on ? '★ 즐겨찾기' : '☆ 즐겨찾기';
  }

  function openUserGallery(key) {
    if (classroomMode) setClassroomMode(false, { scroll: false });
    var info = ownerInfo(key);
    if (!info) { showToast('회원 정보를 찾지 못했어요.'); return; }
    if (info.deletedAt) { showToast('탈퇴한 회원이에요.'); return; }
    if (!lightbox.hidden) closeLightbox();
    var me = MosaicAuth.currentUser();
    if (me && info.id && info.id === me.id) { openMineGallery(); return; }
    viewMine = false;
    viewUserKey = key;
    bestMode = false;
    activeCategory = 'all';
    mediaFilter = 'all';
    updateMediaFilterUI();
    renderMineHeader();
    renderUserHeader();
    updateCatTabs();
    renderFeed(true);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function backToAllGallery(options) {
    if (classroomMode) setClassroomMode(false, { scroll: false });
    viewMine = false;
    viewUserKey = null;
    bestMode = false;
    mineTab = 'uploads';
    activeCategory = 'all';
    mediaFilter = 'all';
    updateMediaFilterUI();
    renderMineHeader();
    renderUserHeader();
    updateCatTabs();
    renderFeed(true);
    if (!options || options.scroll !== false) window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function toggleBest() {
    if (classroomMode) setClassroomMode(false, { scroll: false });
    bestMode = !bestMode;
    if (bestMode) {
      viewMine = false;
      viewUserKey = null;
      activeCategory = 'all';
      renderMineHeader();
      renderUserHeader();
    }
    updateCatTabs();
    renderFeed(true);
    window.scrollTo({ top: 0, behavior: 'auto' });
    showToast(bestMode
      ? '마음 ' + BEST_MIN_LIKES + '개 이상 받은 베스트 사진을 모아봤어요.'
      : '최신순 전체 갤러리로 돌아왔어요.');
  }

  function updateCatTabs() {
    Array.prototype.forEach.call(catbar.querySelectorAll('.cat-tab'), function (tab) {
      var cat = tab.dataset.cat;
      var pressed = noticeMode
        ? cat === 'notice'
        : (classroomMode
          ? cat === 'classroom'
          : (cat === 'best' ? bestMode : cat !== 'classroom' && cat !== 'notice' && cat === activeCategory));
      tab.setAttribute('aria-pressed', String(pressed));
    });
  }

  function syncClassroomModeUI() {
    if (!classroomView) return;
    classroomView.hidden = !classroomMode;
    if (noticeView) noticeView.hidden = !noticeMode;
    var hideFeed = classroomMode || noticeMode;
    if (tagbarEl) tagbarEl.hidden = hideFeed;
    if (mainEl) mainEl.hidden = hideFeed;
    if (fab) fab.hidden = hideFeed;
    document.body.classList.toggle('is-classroom', classroomMode);
    updateCatTabs();
  }

  function setNoticeMode(on, options) {
    var next = Boolean(on);
    if (next && classroomMode) setClassroomMode(false, { scroll: false });
    if (next === noticeMode) return;
    noticeMode = next;
    syncClassroomModeUI();
    if (next) renderNoticeBoard();
    if (!options || options.scroll !== false) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }

  /* --------------------------------------------------------------- notices */
  /* 공지사항은 서버(D1 notices)가 단일 원본입니다. 서버에 닿지 못하면 로컬 캐시,
     그것도 없으면 index.html의 기본 공지 2건을 그대로 보여줍니다. */
  var NOTICE_STORE_KEY = 'mosaic.notices.v1';
  var noticeStore = { items: [] };
  var noticeDraftId = '';
  var noticeSynced = false;   // 서버에서 목록을 받았는지(빈 목록도 유효한 응답)

  function normalizeNotice(raw) {
    var item = raw && typeof raw === 'object' ? raw : {};
    return {
      id: String(item.id || ''),
      badge: String(item.badge || '안내').slice(0, 8),
      date: String(item.date || '').slice(0, 16),
      title: String(item.title || '').slice(0, 80),
      body: String(item.body || '').slice(0, 2000),
      pinned: Boolean(item.pinned),
      at: Number(item.at) || 0
    };
  }

  function loadNotices() {
    var raw = null;
    try { raw = JSON.parse(window.localStorage.getItem(NOTICE_STORE_KEY) || 'null'); } catch (err) { raw = null; }
    noticeStore.items = (Array.isArray(raw) ? raw : []).filter(function (n) { return n && n.id; }).map(normalizeNotice);
  }

  function saveNotices() {
    try { window.localStorage.setItem(NOTICE_STORE_KEY, JSON.stringify(noticeStore.items)); } catch (err) { /* 무시 */ }
  }

  function setNotices(list) {
    noticeStore.items = (Array.isArray(list) ? list : []).filter(function (n) { return n && n.id; }).map(normalizeNotice);
    noticeSynced = true;
    saveNotices();
    renderNoticeBoard();
    renderAdminNotices();
  }

  function sortedNotices() {
    return noticeStore.items.slice().sort(function (a, b) {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
      return (b.at || 0) - (a.at || 0);
    });
  }

  function syncNoticeAdminUI() {
    if (!noticeAdminTools) return;
    noticeAdminTools.hidden = !isAdminAccount(MosaicAuth.currentUser());
  }

  function noticeItemEl(item) {
    var article = document.createElement('article');
    article.className = 'nb-item' + (item.pinned ? ' is-pinned' : '');
    article.dataset.noticeId = item.id;

    var top = document.createElement('div');
    top.className = 'nb-item-top';
    var badge = document.createElement('span');
    badge.className = 'nb-badge' + (item.badge === '필독' ? '' : ' nb-badge-sub');
    badge.textContent = item.badge || '안내';
    var date = document.createElement('span');
    date.className = 'nb-date';
    date.textContent = item.date || '';
    top.appendChild(badge);
    if (item.date) top.appendChild(date);
    article.appendChild(top);

    var title = document.createElement('h3');
    title.className = 'nb-item-title';
    title.textContent = item.title;
    article.appendChild(title);

    var body = document.createElement('p');
    body.className = 'nb-item-body';
    body.textContent = item.body;
    article.appendChild(body);

    if (isAdminAccount(MosaicAuth.currentUser())) {
      var tools = document.createElement('div');
      tools.className = 'nb-item-admin';
      var edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'btn-outline btn-sm';
      edit.textContent = '수정';
      edit.addEventListener('click', function () { startNoticeEdit(item.id); });
      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn-text btn-sm';
      del.textContent = '삭제';
      del.addEventListener('click', function () { deleteNotice(item.id); });
      tools.appendChild(edit);
      tools.appendChild(del);
      article.appendChild(tools);
    }
    return article;
  }

  function renderNoticeBoard() {
    syncNoticeAdminUI();
    if (!noticeList) return;
    var items = sortedNotices();
    if (!items.length) {
      /* 서버·캐시에서 한 번도 받은 적이 없으면 index.html의 정적 기본 공지를 그대로 둡니다. */
      if (!noticeSynced) return;
      noticeList.textContent = '';
      if (isAdminAccount(MosaicAuth.currentUser())) {
        var empty = document.createElement('p');
        empty.className = 'nb-empty';
        empty.textContent = '등록된 공지가 없습니다. 위의 ＋ 새 공지로 첫 공지를 써 보세요.';
        noticeList.appendChild(empty);
      }
      return;
    }
    noticeList.textContent = '';
    items.forEach(function (item) { noticeList.appendChild(noticeItemEl(item)); });
  }

  function setClassroomMode(on, options) {
    var next = Boolean(on);
    if (next && noticeMode) noticeMode = false;
    if (next === classroomMode) {
      if (next && window.MosaicClassroom) MosaicClassroom.enter();
      return;
    }
    classroomMode = next;
    syncClassroomModeUI();
    if (window.MosaicClassroom) {
      if (next) MosaicClassroom.enter();
      else MosaicClassroom.leave();
    }
    if (!options || options.scroll !== false) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }

  function openLikers(post) {
    if (!post) return;
    var me = MosaicAuth.currentUser();
    var mine = Boolean(post.userId && me && post.userId === me.id) || !adminPanel.hidden;
    if (!mine) return;  // 타인의 게시물에서는 목록을 보여주지 않습니다.

    var paint = function (keys) {
      likersList.textContent = '';
      keys.forEach(function (key) {
        var info = ownerInfo(key) || {
          key: key, id: '', displayId: '게스트', nickname: '게스트', avatar: '', xHandle: '', igHandle: '', deletedAt: 0
        };
        likersList.appendChild(makeUserRow(info, { star: false }));
      });
      likersEmpty.hidden = keys.length > 0;
    };

    paint(likersOf(post));
    openModal(likersModal, null);

    if (window.MosaicCloud && MosaicCloud.on) {
      MosaicCloud.likers(post.id).then(function (res) {
        if (!res || !Array.isArray(res.users)) return;
        likeStore.posts[post.id] = res.users.map(function (user) { return user.id; });
        saveLikes();
        paint(res.users.map(function (user) { return user.id; }));
        if (lightboxPost && lightboxPost.id === post.id) {
          lightboxPost.likeCount = res.users.length;
          updateLightboxLike();
        }
      }).catch(function () { /* 목록을 못 받아도 화면은 유지 */ });
    }
  }

  /* --- 라이트박스 하단 버튼 상태 --- */
  function updateLightboxLike() {
    if (!lightboxPost) return;
    var liked = isLiked(lightboxPost);
    lbLike.setAttribute('aria-pressed', String(liked));
    lbLike.setAttribute('aria-label', liked ? '마음 취소' : '마음 누르기');
    lbLikeMark.textContent = liked ? '♥' : '♡';
    lbLikeCount.textContent = String(likeCount(lightboxPost));
  }

  function updateLightboxSave() {
    if (!lightboxPost) return;
    var on = isSaved(lightboxPost);
    lbSave.setAttribute('aria-pressed', String(on));
    lbSave.setAttribute('aria-label', on ? '보관 해제' : '보관함에 담기');
    lbSaveMark.textContent = '🔖';
    lbSaveText.textContent = on ? '보관됨' : '보관';
  }

  /* 마음이 바뀐 뒤 함께 갱신해야 하는 화면들 */
  function syncLikeSurfaces() {
    if (!lightboxPost) return;
    var me = MosaicAuth.currentUser();
    var isMe = Boolean(me && lightboxPost.userId && lightboxPost.userId === me.id) || !adminPanel.hidden;
    if (isMe) {
      lbLikers.textContent = likeCount(lightboxPost) ? '마음 목록 ' + likeCount(lightboxPost) : '마음 목록';
    }
    if (viewMine) renderMineHeader();
    if (bestMode) renderFeed(true);
  }

  /* 사진 중앙의 흰 하트 팝 (0.7초 안에 나타났다 사라짐) */
  function playHeartPop() {
    lbHeartPop.classList.remove('is-live');
    void lbHeartPop.offsetWidth;  // 애니메이션 다시 시작
    lbHeartPop.classList.add('is-live');
  }

  lbHeartPop.addEventListener('animationend', function () {
    lbHeartPop.classList.remove('is-live');
  });

  /* 더블탭·더블클릭은 '마음 켜기'만 합니다. 취소는 하단 ♥ 버튼으로만 가능합니다. */
  function doubleTapLike() {
    if (!lightboxPost || lightboxPost.mediaType === 'video') return false;
    var now = Date.now();
    if (now < navGuardUntil) return false;
    if (now - lastLikePulse < 400) return false;  // touchend + dblclick 중복 호출 방지
    lastLikePulse = now;
    playHeartPop();
    if (isLiked(lightboxPost)) return false;     // 이미 마음이면 유지(취소하지 않음)
    toggleLike(lightboxPost);
    updateLightboxLike();
    syncLikeSurfaces();
    return true;
  }

  function resetLbTap() {
    lbTap.time = 0;
  }

  function updateLightboxFav() {
    if (!lightboxPost) return;
    var key = ownerKey(lightboxPost);
    var me = MosaicAuth.currentUser();
    var isMe = Boolean(me && lightboxPost.userId && lightboxPost.userId === me.id);
    lbFav.hidden = isMe || !key;
    var on = isFav(key);
    lbFav.setAttribute('aria-pressed', String(on));
    lbFav.textContent = on ? '★ 즐겨찾기' : '☆ 즐겨찾기';
  }

  function visibleBasePosts() {
    var me = MosaicAuth.currentUser();
    if (bestMode) {
      return posts.filter(function (post) {
        return !post.hidden && !isBannedOwner(post) && likeCount(post) >= BEST_MIN_LIKES;
      });
    }
    if (viewUserKey) {
      // 타인의 숨김(비공개) 사진은 보이지 않습니다.
      return posts.filter(function (post) {
        return ownerKey(post) === viewUserKey && !post.hidden && !isBannedOwner(post) && postMatchesMedia(post);
      });
    }
    if (viewMine) {
      if (!me) return [];
      if (mineTab === 'liked') return posts.filter(function (post) { return isLiked(post) && postMatchesMedia(post); });
      if (mineTab === 'saves') {
        var byId = {};
        posts.forEach(function (post) { byId[post.id] = post; });
        return savedList().map(function (id) { return byId[id]; }).filter(function (post) {
          return post && !post.hidden && postMatchesMedia(post);   // 원작자가 숨김/삭제하면 보관함에서도 사라짐
        });
      }
      return posts.filter(function (post) { return post.userId === me.id && postMatchesMedia(post); });
    }
    // 숨김 게시물과 강퇴 회원의 게시물은 전체 피드에서 노출하지 않습니다.
    return posts.filter(function (post) { return !post.hidden && !isBannedOwner(post); });
  }

  var MAX_PINNED_POSTS = 2;

  function isPostPinned(post) {
    return Boolean(post && post.pinned);
  }

  function isPersonalGalleryView() {
    return Boolean(viewUserKey || (viewMine && mineTab === 'uploads'));
  }

  function pinnedCountForUser(userId) {
    if (!userId) return 0;
    return posts.filter(function (p) { return p.userId === userId && isPostPinned(p); }).length;
  }

  function currentPosts() {
    var base = visibleBasePosts();
    var list = activeCategory === 'all'
      ? base
      : base.filter(function (post) { return post.category === activeCategory; });
    /* 내 갤러리의 내 분류 필터 — 계정마다 자기 분류만 보입니다. */
    if (viewMine && mineTab === 'uploads' && activeUserCategory !== 'all') {
      list = list.filter(function (post) {
        if (activeUserCategory === 'uncategorized') return !post.categoryId;
        return post.categoryId === activeUserCategory;
      });
    }
    list = applyTagPrefs(list);
    if (bestMode) {
      list = list.slice().sort(function (a, b) {
        return likeCount(b) - likeCount(a) || b.createdAt - a.createdAt;
      });
    } else if (isPersonalGalleryView()) {
      list = list.slice().sort(function (a, b) {
        var ap = isPostPinned(a) ? 1 : 0;
        var bp = isPostPinned(b) ? 1 : 0;
        if (ap !== bp) return bp - ap;
        if (ap && bp) return (Number(b.pinnedAt) || 0) - (Number(a.pinnedAt) || 0) || b.createdAt - a.createdAt;
        return b.createdAt - a.createdAt;
      });
    }
    return list;
  }

  /* ------------------------------------------------- 내 갤러리 분류(카테고리)
     회원이 자기 갤러리 안에서만 만드는 사진 분류(폴더)입니다.
     · 태그(여러 개 자유 키워드)와 달리, 사진 한 장은 분류 하나에만 들어갑니다.
     · 서버가 계정별로 분리해 저장하므로 다른 사람에게는 보이지 않습니다. */
  var USER_CAT_MAX = 30;

  function findUserCategory(id) {
    if (!id) return null;
    return userCategories.filter(function (cat) { return cat.id === id; })[0] || null;
  }

  async function loadUserCategories() {
    var me = MosaicAuth.currentUser();
    if (!me || MosaicStore.mode !== 'r2') {
      userCategories = [];
      userCatsUncategorized = 0;
      userCatsLoaded = false;
      renderCategoryBar();
      renderCategorySelects();
      return;
    }
    try {
      var data = await MosaicStore.listCategories();
      userCategories = (data && data.categories) || [];
      userCatsUncategorized = Number(data && data.uncategorized) || 0;
      userCatsLoaded = true;
    } catch (err) {
      userCategories = [];
      userCatsUncategorized = 0;
    }
    if (activeUserCategory !== 'all' && activeUserCategory !== 'uncategorized' &&
        !findUserCategory(activeUserCategory)) {
      activeUserCategory = 'all';
    }
    renderCategoryBar();
    renderCategorySelects();
  }

  function makeCatChip(label, key, count) {
    var chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'mine-cat';
    chip.dataset.cat = key;
    chip.setAttribute('aria-pressed', String(activeUserCategory === key));
    chip.appendChild(document.createTextNode(label));   // XSS 방지: 이름은 textContent 로만
    if (typeof count === 'number') {
      var cnt = document.createElement('span');
      cnt.className = 'cnt';
      cnt.textContent = String(count);
      chip.appendChild(cnt);
    }
    return chip;
  }

  function myPostsBase() {
    var me = MosaicAuth.currentUser();
    if (!me) return [];
    return posts.filter(function (post) { return post.userId === me.id; });
  }

  function renderCategoryBar() {
    if (!mineCats) return;
    var me = MosaicAuth.currentUser();
    var show = Boolean(me && viewMine && mineTab === 'uploads');
    mineCats.hidden = !show;
    if (!show) return;
    mineCatsList.textContent = '';
    mineCatsList.appendChild(makeCatChip('전체', 'all', myPostsBase().length));
    mineCatsList.appendChild(makeCatChip('미분류', 'uncategorized', userCatsUncategorized));
    userCategories.forEach(function (cat) {
      mineCatsList.appendChild(makeCatChip(cat.name, cat.id, Number(cat.count) || 0));
    });
    if (mineCatAdd) mineCatAdd.disabled = userCategories.length >= USER_CAT_MAX;
  }

  function fillCatSelect(select, currentId) {
    if (!select) return;
    var keep = currentId === undefined ? select.value : currentId;
    select.textContent = '';
    var none = document.createElement('option');
    none.value = '';
    none.textContent = '미분류';
    select.appendChild(none);
    userCategories.forEach(function (cat) {
      var opt = document.createElement('option');
      opt.value = cat.id;
      opt.textContent = cat.name;   // XSS 방지: textContent
      select.appendChild(opt);
    });
    select.value = keep && findUserCategory(keep) ? keep : '';
  }

  function renderCategorySelects() {
    fillCatSelect(uploadCatSelect);
    fillCatSelect(editCatSelect, editCategoryId || '');
  }

  /* 분류를 바꾸면 목록·사진 필터·분류 바를 함께 새로 그립니다. */
  async function syncCategories(options) {
    var opts = options || {};
    await loadUserCategories();
    if (opts.posts !== false) {
      await refreshPosts();
      renderCategoryBar();
    } else {
      renderFeed(true);
    }
  }

  function renderCatManage() {
    if (!catManageList) return;
    catManageList.textContent = '';
    if (catManageEmpty) catManageEmpty.hidden = userCategories.length > 0;
    userCategories.forEach(function (cat) {
      var row = document.createElement('div');
      row.className = 'cat-row';
      row.dataset.id = cat.id;

      var name = document.createElement('span');
      name.className = 'cat-row-name';
      name.textContent = cat.name;

      var count = document.createElement('span');
      count.className = 'cat-row-count';
      count.textContent = (Number(cat.count) || 0) + '장';

      var rename = document.createElement('button');
      rename.type = 'button';
      rename.className = 'cat-row-btn';
      rename.textContent = '이름 변경';
      rename.addEventListener('click', function () { startCatRename(row, cat); });

      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'cat-row-btn is-danger';
      del.textContent = '삭제';
      del.addEventListener('click', function () { deleteUserCategory(cat); });

      row.appendChild(name);
      row.appendChild(count);
      row.appendChild(rename);
      row.appendChild(del);
      catManageList.appendChild(row);
    });
  }

  function startCatRename(row, cat) {
    catError.hidden = true;
    row.textContent = '';
    var wrap = document.createElement('div');
    wrap.className = 'cat-row-edit';
    var input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 20;
    input.value = cat.name;
    input.setAttribute('aria-label', '분류 이름');
    var save = document.createElement('button');
    save.type = 'button';
    save.className = 'cat-row-btn';
    save.textContent = '저장';
    var cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'cat-row-btn';
    cancel.textContent = '취소';
    wrap.appendChild(input);
    wrap.appendChild(save);
    wrap.appendChild(cancel);
    row.appendChild(wrap);
    input.focus();
    input.select();

    async function commit() {
      var name2 = input.value.trim();
      if (!name2) {
        catError.textContent = '분류 이름을 입력해 주세요.';
        catError.hidden = false;
        input.focus();
        return;
      }
      if (name2 === cat.name) { renderCatManage(); return; }
      save.disabled = true;
      try {
        await MosaicStore.renameCategory(cat.id, name2);
        await syncCategories({ posts: false });
        renderCatManage();
        showToast('분류 이름을 바꿨어요.');
      } catch (err) {
        catError.textContent = (err && err.message) || '이름을 바꾸지 못했어요.';
        catError.hidden = false;
        save.disabled = false;
      }
    }

    save.addEventListener('click', commit);
    cancel.addEventListener('click', function () { catError.hidden = true; renderCatManage(); });
    input.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') { event.preventDefault(); commit(); }
      else if (event.key === 'Escape') { event.preventDefault(); renderCatManage(); }
    });
  }

  async function deleteUserCategory(cat) {
    catError.hidden = true;
    /* 확인 창이 분류 창 뒤에 가리지 않도록 분류 창을 잠시 접습니다. */
    closeModal(catModal);
    var ok = await askConfirm({
      title: '분류를 삭제할까요?',
      body: '“' + cat.name + '” 분류를 지웁니다. 사진은 지워지지 않고 미분류로 이동합니다.',
      ok: '삭제'
    });
    if (!ok) { openCatModal(false); return; }
    try {
      var moved = await MosaicStore.deleteCategory(cat.id);
      if (activeUserCategory === cat.id) activeUserCategory = 'all';
      await syncCategories();
      openCatModal(false);
      showToast(moved ? '분류를 지우고 사진 ' + moved + '장을 미분류로 옮겼어요.' : '분류를 지웠어요.');
    } catch (err) {
      openCatModal(false);
      catError.textContent = (err && err.message) || '분류를 지우지 못했어요.';
      catError.hidden = false;
    }
  }

  function openCatModal(focusCreate) {
    if (!MosaicAuth.currentUser()) {
      openAuth('login');
      return;
    }
    catError.hidden = true;
    catNameInput.value = '';
    renderCatManage();
    openModal(catModal, catNameInput);
    if (focusCreate) {
      window.setTimeout(function () { catNameInput.focus(); }, 40);
    }
  }

  if (mineCatsList) {
    mineCatsList.addEventListener('click', function (event) {
      var chip = event.target.closest('.mine-cat');
      if (!chip) return;
      activeUserCategory = chip.dataset.cat || 'all';
      renderCategoryBar();
      renderFeed(true);
      window.scrollTo({ top: 0, behavior: 'auto' });
    });
  }
  if (mineCatAdd) mineCatAdd.addEventListener('click', function () { openCatModal(true); });
  if (mineCatManage) mineCatManage.addEventListener('click', function () { openCatModal(false); });

  if (catCreateForm) {
    catCreateForm.addEventListener('submit', async function (event) {
      event.preventDefault();
      catError.hidden = true;
      var name = catNameInput.value.trim();
      if (!name) {
        catError.textContent = '분류 이름을 입력해 주세요.';
        catError.hidden = false;
        catNameInput.focus();
        return;
      }
      catCreateBtn.disabled = true;
      try {
        var created = await MosaicStore.createCategory(name);
        catNameInput.value = '';
        await syncCategories({ posts: false });
        renderCatManage();
        showToast('분류 “' + ((created && created.name) || name) + '”를 만들었어요.');
      } catch (err) {
        catError.textContent = (err && err.message) || '분류를 만들지 못했어요.';
        catError.hidden = false;
      } finally {
        catCreateBtn.disabled = false;
      }
    });
  }

  function myPostCount() {
    var me = MosaicAuth.currentUser();
    if (!me) return 0;
    if (mineTab === 'liked') return posts.filter(function (post) { return isLiked(post); }).length;
    if (mineTab === 'saves') return savedList().length;
    return posts.filter(function (post) { return post.userId === me.id; }).length;
  }

  function renderMineHeader() {
    if (!mineHeader) return;
    var user = MosaicAuth.currentUser();
    var active = viewMine && Boolean(user);
    mineHeader.hidden = !active;
    renderCategoryBar();
    if (!active) return;
    paintAvatar(mineAvatar, user.avatar || '', user.displayId);
    mineName.textContent = '';
    var strong = document.createElement('strong');
    strong.textContent = user.displayId;
    var account = document.createElement('span');
    account.className = 'mine-account';
    account.textContent = ' (' + user.id + ')';
    mineName.appendChild(strong);
    mineName.appendChild(account);
    mineSocial.textContent = '';
    mineSocial.hidden = true;
    var icons = socialIconLinks(user);
    if (icons) {
      mineSocial.appendChild(icons);
      mineSocial.hidden = false;
    }
    renderIntro(mineIntro, user.intro, { editable: true });
    if (mineTabUploads) mineTabUploads.setAttribute('aria-selected', String(mineTab === 'uploads'));
    if (mineTabLiked) mineTabLiked.setAttribute('aria-selected', String(mineTab === 'liked'));
    if (mineTabSaves) mineTabSaves.setAttribute('aria-selected', String(mineTab === 'saves'));
  }

  function setMineTab(tab) {
    mineTab = tab === 'liked' ? 'liked' : tab === 'saves' ? 'saves' : 'uploads';
    activeCategory = 'all';
    activeUserCategory = 'all';
    updateCatTabs();
    renderMineHeader();
    renderFeed(true);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function postMatchesMedia(post) {
    if (mediaFilter === 'all') return true;
    var isVideo = Boolean(post && post.mediaType === 'video');
    return mediaFilter === 'video' ? isVideo : !isVideo;
  }

  function updateMediaFilterUI() {
    [mineMediaFilter, userMediaFilter].forEach(function (group) {
      if (!group) return;
      Array.prototype.forEach.call(group.querySelectorAll('button'), function (button) {
        button.setAttribute('aria-pressed', String(button.dataset.media === mediaFilter));
      });
    });
  }

  function setMediaFilter(value, options) {
    mediaFilter = value === 'image' || value === 'video' ? value : 'all';
    updateMediaFilterUI();
    renderFeed(true);
    if (!options || options.scroll !== false) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }

  function syncFeedMeta() {
    var metaBar = document.querySelector('.feed-meta');
    if (metaBar) metaBar.hidden = Boolean(viewUserKey);
  }

  function openMineGallery() {
    if (classroomMode) setClassroomMode(false, { scroll: false });
    if (!MosaicAuth.currentUser()) {
      openAuth('login');
      return;
    }
    if (!lightbox.hidden) closeLightbox();
    viewMine = true;
    viewUserKey = null;
    bestMode = false;
    activeCategory = 'all';
    activeUserCategory = 'all';
    mediaFilter = 'all';
    updateMediaFilterUI();
    updateCatTabs();
    renderMineHeader();
    renderUserHeader();
    renderFeed(true);
    loadUserCategories();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function exitMineGallery() {
    if (!viewMine && !viewUserKey) return;
    viewMine = false;
    viewUserKey = null;
    renderMineHeader();
    renderUserHeader();
  }

  function applyDefaultCategory(user) {
    if (!user || viewMine) return;
    var id = user.defaultCategory || 'all';
    var valid = id === 'all' || CATEGORIES.some(function (cat) { return cat.id === id; });
    setActiveCategory(valid ? id : 'all', { scroll: false });
  }

  function loadMore() {
    var list = currentPosts();
    if (loadingMore) return;
    if (renderedCount >= list.length) { updatePagination(); return; }

    loadingMore = true;
    feed.setAttribute('aria-busy', 'true');

    var next = list.slice(renderedCount, renderedCount + PAGE_SIZE);
    var frag = document.createDocumentFragment();
    next.forEach(function (post) { frag.appendChild(createTile(post)); });
    feed.appendChild(frag);
    renderedCount += next.length;

    loadingMore = false;
    feed.removeAttribute('aria-busy');
    updatePagination();
  }

  function updatePagination() {
    var total = currentPosts().length;
    var remaining = total - renderedCount;

    emptyState.hidden = total !== 0;
    if (total === 0) {
      if (tagFilterActive()) {
        emptyTitle.textContent = '조건에 맞는 사진이 없어요.';
        emptySub.textContent = '태그 필터를 바꾸거나 해제해 보세요.';
        emptyClear.hidden = false;
      } else if (viewMine) {
        if (mineTab === 'liked') {
          emptyTitle.textContent = '아직 마음 누른 사진이 없어요.';
          emptySub.textContent = '사진을 열어 ♡ 마음을 누르면 여기에 모여요.';
        } else if (mineTab === 'saves') {
          emptyTitle.textContent = '아직 보관한 사진이 없어요.';
          emptySub.textContent = '사진을 열어 🔖 보관을 누르면 나만 볼 수 있는 보관함에 모여요.';
        } else if (activeUserCategory !== 'all') {
          var pickedCat = findUserCategory(activeUserCategory);
          var pickedName = activeUserCategory === 'uncategorized' ? '미분류' : ((pickedCat && pickedCat.name) || '이 분류');
          emptyTitle.textContent = '“' + pickedName + '”에 사진이 없어요.';
          emptySub.textContent = activeUserCategory === 'uncategorized'
            ? '사진의 내 분류를 비우면(미분류) 여기에 모여요.'
            : '사진을 수정해서 이 분류로 옮기거나, 올릴 때 분류를 골라 보세요.';
        } else {
          emptyTitle.textContent = myPostCount() > 0 && activeCategory !== 'all'
            ? categoryLabel(activeCategory) + ' 카테고리에 올린 사진이 없어요.'
            : '아직 올린 사진이 없어요.';
          emptySub.textContent = '첫 사진이나 동영상을 올리면 내 갤러리에 모여요.';
        }
        emptyClear.hidden = true;
      } else if (viewUserKey) {
        var noFilter = activeCategory === 'all' && !tagFilterActive();
        emptyTitle.textContent = noFilter
          ? '아직 공개한 사진이 없어요.'
          : (activeCategory !== 'all'
            ? categoryLabel(activeCategory) + ' 카테고리의 공개 사진이 없어요.'
            : '조건에 맞는 사진을 아직 공개하지 않았어요.');
        emptySub.textContent = noFilter
          ? '공개 사진이 올라오면 여기에 모여요.'
          : '다른 카테고리를 보거나 태그 필터를 해제해 보세요.';
        emptyClear.hidden = !tagFilterActive();
      } else if (bestMode) {
        emptyTitle.textContent = '마음 ' + BEST_MIN_LIKES + '개 이상 받은 베스트 사진이 아직 없어요.';
        emptySub.textContent = '마음이 ' + BEST_MIN_LIKES + '개를 넘으면 여기에 모여요.';
        emptyClear.hidden = true;
      } else {
        emptyTitle.textContent = activeCategory === 'all'
          ? '아직 인형 사진이 없어요.'
          : categoryLabel(activeCategory) + ' 사진이 아직 없어요.';
        emptySub.textContent = activeCategory === 'event'
          ? '행사에서 찍은 사진을 올리면 여기에 모여요.'
          : '첫 사진을 올리면 여기부터 갤러리가 시작돼요.';
        emptyClear.hidden = true;
      }
    }

    feedMore.hidden = remaining <= 0;
    if (remaining > 0) {
      moreBtn.textContent = '더 보기';
      moreNote.textContent = '';
      feedEnd.hidden = true;
    } else {
      feedEnd.hidden = true;
    }

    syncFeedMeta();
    document.body.classList.toggle('is-best', Boolean(bestMode));
    var label = $('.feed-label');
    if (label) {
      label.textContent = bestMode ? 'BEST ARCHIVE · 마음 ' + BEST_MIN_LIKES + '+'
        : viewUserKey ? 'MEMBER GALLERY'
          : viewMine ? 'MY GALLERY'
            : 'DOLL ARCHIVE';
    }
  }

  function renderFeed(reset) {
    if (reset) {
      feed.textContent = '';
      renderedCount = 0;
    }
    loadMore();
  }

  function setActiveCategory(cat, options) {
    if (classroomMode) setClassroomMode(false, { scroll: false });
    activeCategory = cat || 'all';
    if (activeCategory === 'all') bestMode = false;
    updateCatTabs();
    renderFeed(true);
    if (!options || options.scroll !== false) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }

  async function refreshPosts() {
    var stored = [];
    try {
      stored = await MosaicStore.listPosts();
    } catch (err) {
      stored = [];
      showToast('사진 목록을 불러오지 못했어요.');
    }
    var hiddenUsers = [];
    try {
      hiddenUsers = (MosaicAuth.deletedUserIds && MosaicAuth.deletedUserIds()) || [];
    } catch (err) { hiddenUsers = []; }
    if (hiddenUsers.length) {
      stored = stored.filter(function (post) { return hiddenUsers.indexOf(post.userId) === -1; });
    }
    stored = stored.map(function (post) {
      var created = post.createdAt;
      if (typeof created === 'string') created = new Date(created).getTime();
      return Object.assign({}, post, { createdAt: Number(created) || 0 });
    });
    posts = stored.concat(seedPosts()).sort(function (a, b) { return b.createdAt - a.createdAt; });
    seedOwnerIndex = buildSeedOwners();
    renderMineHeader();
    renderUserHeader();
    renderFeed(true);
    if (MosaicAuth.currentUser()) {
      loadUserCategories();
    } else {
      userCategories = [];
      userCatsUncategorized = 0;
      renderCategoryBar();
      renderCategorySelects();
    }
    openPhotoFromUrl();
  }

  function buildPhotoShareUrl(post) {
    var base = String(window.location.href || '').split('#')[0].split('?')[0];
    return base + '#photo=' + encodeURIComponent(post.id);
  }

  function readPhotoIdFromUrl() {
    try {
      var hash = String(window.location.hash || '');
      var m = hash.match(/(?:^|[#&])photo=([^&]+)/);
      if (m && m[1]) return decodeURIComponent(m[1]);
      var search = new URLSearchParams(window.location.search || '');
      return search.get('photo') || '';
    } catch (err) {
      return '';
    }
  }

  function buildUserShareUrl(key) {
    var base = String(window.location.href || '').split('#')[0].split('?')[0];
    return base + '#user=' + encodeURIComponent(key);
  }

  function readUserKeyFromUrl() {
    try {
      var hash = String(window.location.hash || '');
      var m = hash.match(/(?:^|[#&])user=([^&]+)/);
      if (m && m[1]) return decodeURIComponent(m[1]);
      var search = new URLSearchParams(window.location.search || '');
      return search.get('user') || '';
    } catch (err) {
      return '';
    }
  }

  var deepLinkHandled = false;
  function openPhotoFromUrl() {
    if (deepLinkHandled) return;
    var pid = readPhotoIdFromUrl();
    if (pid) {
      deepLinkHandled = true;
      var target = posts.find(function (p) { return p.id === pid && !p.hidden; });
      if (target) openLightbox(target.id);
      return;
    }
    var uid = readUserKeyFromUrl();
    if (uid) {
      deepLinkHandled = true;
      openUser(uid);
    }
  }

  /* ------------------------------------------------------------- lightbox */
  function renderLightboxAuthor(post) {
    var nick = postNickname(post);
    var acc = postAccountId(post);
    lbAuthor.textContent = '';
    var strong = document.createElement('strong');
    strong.className = 'lb-nickname';
    strong.textContent = nick;
    lbAuthor.appendChild(strong);
    if (acc) {
      var account = document.createElement('span');
      account.className = 'lb-account';
      account.textContent = '(' + acc + ')';
      lbAuthor.appendChild(account);
    }
  }

  function openLightbox(id) {
    var list = currentPosts();
    var index = -1;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) { index = i; break; }
    }
    if (index === -1) {
      var fallback = posts.filter(function (p) { return p.id === id; })[0];
      if (!fallback) return;
      list = [fallback];
      index = 0;
    }

    lightboxList = list;
    lightboxIndex = index;
    lightboxReturnFocus = document.activeElement;

    renderLightbox();
    lightbox.hidden = false;
    lightbox.scrollTop = 0;
    syncLock();
    lbClose.focus({ preventScroll: true });
  }

  function renderLightbox() {
    var post = lightboxList[lightboxIndex];
    if (!post) return;
    lightboxPost = post;
    // 다른 사진으로 넘어가면 하트 팝과 두 번 탭 대기 상태를 초기화합니다.
    lbHeartPop.classList.remove('is-live');
    resetLbTap();

    var user = MosaicAuth.currentUser();
    var catLabel = post.category ? categoryLabel(post.category) : '';
    lbCat.textContent = catLabel;
    lbCat.hidden = !catLabel;
    paintAvatar(lbAvatar, post.avatar || '', postNickname(post));
    if (post.userId && user && post.userId === user.id) {
      paintAvatar(lbAvatar, user.avatar || '', postNickname(post));
    }
    renderLightboxAuthor(post);
    lbWho.disabled = !ownerKey(post);
    updateLightboxFav();
    updateLightboxLike();
    updateLightboxSave();
    renderComments(post);

    lbSocialRow.textContent = '';
    var social = handleLinks(post);
    if (social) lbSocialRow.appendChild(social);

    lbTags.textContent = '';
    (post.tags || []).forEach(function (tag) {
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'lb-tag-item';
      chip.textContent = '#' + tag;
      chip.addEventListener('click', function () { openTagFromLightbox(tag); });
      lbTags.appendChild(chip);
    });
    lbDate.textContent = formatDate(post.createdAt);
    lbHidden.hidden = !post.hidden;
    lbText.textContent = post.text || '';
    lbText.hidden = !post.text;
    var isVideo = post.mediaType === 'video';
    lbDim.textContent = post.width + ' × ' + post.height + (isVideo ? ' · 동영상' : '');
    var mine = Boolean(post.userId && user && post.userId === user.id);
    var adminView = !adminPanel.hidden;
    lbDelete.hidden = !(mine || adminView);
    lbEdit.hidden = !(mine || adminView);
    lbDownload.hidden = !(mine || adminView);
    if (lbPin) {
      lbPin.hidden = !(mine && !post.seed);
      updateLightboxPin(post);
    }
    // 마음 누른 사람 목록은 작성자 본인(또는 관리자)에게만 보입니다.
    lbLikers.hidden = !(mine || adminView);
    lbLikers.textContent = likeCount(post) ? '마음 목록 ' + likeCount(post) : '마음 목록';

    if (isVideo) {
      lbImage.hidden = true;
      lbImage.removeAttribute('src');
      lbVideo.hidden = false;
      lbVideo.src = videoSrc(post);
      var playPromise = lbVideo.play();
      if (playPromise && playPromise.catch) playPromise.catch(function () {});
    } else {
      lbVideo.hidden = true;
      lbVideo.pause();
      lbVideo.removeAttribute('src');
      lbImage.hidden = false;
      lbImage.width = post.width;
      lbImage.height = post.height;
      lbImage.alt = post.text || postNickname(post) + ' 님의 사진';
      lbImage.src = fullSrc(post);
    }

    lbIndex.textContent = lightboxList.length > 1
      ? (lightboxIndex + 1) + ' / ' + lightboxList.length
      : '';
    lbPrev.disabled = lightboxList.length < 2;
    lbNext.disabled = lightboxList.length < 2;
    window.requestAnimationFrame(syncNavPosition);
  }

  function stepLightbox(delta) {
    if (lightbox.hidden || lightboxList.length < 2) return;
    lightboxIndex = (lightboxIndex + delta + lightboxList.length) % lightboxList.length;
    renderLightbox();
    lightbox.scrollTop = 0;
  }

  function closeLightbox() {
    if (lightbox.hidden) return;
    lightbox.hidden = true;
    lightboxPost = null;
    lightboxList = [];
    lightboxIndex = 0;
    lbHeartPop.classList.remove('is-live');
    resetLbTap();
    lbImage.removeAttribute('src');
    lbVideo.pause();
    lbVideo.removeAttribute('src');
    syncLock();
    if (lightboxReturnFocus && lightboxReturnFocus.focus) {
      lightboxReturnFocus.focus({ preventScroll: true });
    }
  }

  function refreshLightbox(id) {
    if (lightbox.hidden) return;
    var list = currentPosts();
    var index = -1;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === id) { index = i; break; }
    }
    if (index === -1) { closeLightbox(); return; }
    lightboxList = list;
    lightboxIndex = index;
    renderLightbox();
    lightbox.scrollTop = 0;
  }

  /* 좌우 넘김 화살표를 스크롤과 무관하게 '사진 세로 중앙'에 맞춰 글자를 피합니다. */
  function syncNavPosition() {
    if (lightbox.hidden) return;
    var media = lbImage.hidden ? lbVideo : lbImage;
    if (!media) return;
    var rect = media.getBoundingClientRect();
    if (!rect.height) return;
    var y = rect.top + rect.height / 2;
    var margin = 80;
    y = Math.max(margin, Math.min(window.innerHeight - margin, y));
    lightbox.style.setProperty('--lb-nav-y', Math.round(y) + 'px');
  }

  lbImage.addEventListener('load', syncNavPosition);
  lbVideo.addEventListener('loadedmetadata', syncNavPosition);
  lightbox.addEventListener('scroll', syncNavPosition, { passive: true });
  window.addEventListener('resize', syncNavPosition);

  lbImage.addEventListener('error', function () {
    if (!lightboxPost || lightboxPost.mediaType === 'video') return;
    var fallback = thumbSrc(lightboxPost);
    if (lbImage.src !== fallback) lbImage.src = fallback;
  });

  document.addEventListener('contextmenu', function (event) {
    var target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest('#adminPanel')) return;
    if (target.closest('input, textarea, [contenteditable="true"]')) return;
    if (hasAdminSession()) return;   // 역할이 admin인 회원은 우클릭 허용
    event.preventDefault();
  });

  document.addEventListener('dragstart', function (event) {
    var target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest('#adminPanel')) return;
    if (target.tagName === 'IMG' || target.tagName === 'VIDEO') event.preventDefault();
  });

  lbClose.addEventListener('click', closeLightbox);

  lbWho.addEventListener('click', function () {
    if (!lightboxPost) return;
    var key = ownerKey(lightboxPost);
    if (!key) return;
    var me = MosaicAuth.currentUser();
    var isMe = Boolean(me && lightboxPost.userId && lightboxPost.userId === me.id);
    closeLightbox();
    if (isMe) openMineGallery();
    else openUserGallery(key);
  });

  lbFav.addEventListener('click', function () {
    if (!lightboxPost) return;
    var key = ownerKey(lightboxPost);
    if (!key) return;
    var next = toggleFav(key);
    updateLightboxFav();
    showToast(next ? '즐겨찾기에 담았어요. 나만 볼 수 있어요.' : '즐겨찾기에서 뺐어요.');
    if (!usersModal.hidden) renderFavSection();
    if (viewUserKey === key) renderUserHeader();
  });

  lbLike.addEventListener('click', function () {
    if (!lightboxPost) return;
    var liked = toggleLike(lightboxPost);
    updateLightboxLike();
    syncLikeSurfaces();
    showToast(liked ? '마음을 눌렀어요.' : '마음을 취소했어요.');
  });

  lbSave.addEventListener('click', function () {
    if (!lightboxPost) return;
    var saved = toggleSave(lightboxPost);
    if (saved === null) return;
    updateLightboxSave();
    showToast(saved ? '보관함에 담았어요. 나만 볼 수 있어요.' : '보관을 해제했어요.');
    if (viewMine && mineTab === 'saves') renderFeed(true);
  });

  async function shareUrl(url, title, text, copiedMsg) {
    if (navigator.share && /^https?:$/i.test(window.location.protocol)) {
      try {
        await navigator.share({ title: title, text: text, url: url });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    var copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(url);
        copied = true;
      }
    } catch (err) { /* fallback */ }
    if (!copied) {
      try {
        var ta = document.createElement('textarea');
        ta.value = url;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch (err) { /* ignore */ }
    }
    showToast(copied ? copiedMsg : '링크: ' + url);
  }

  async function shareCurrentPhoto() {
    if (!lightboxPost) return;
    var url = buildPhotoShareUrl(lightboxPost);
    var title = postNickname(lightboxPost) + ' 님의 사진 — 주술회전 인형 갤러리';
    var text = lightboxPost.text ? lightboxPost.text.slice(0, 60) : title;
    await shareUrl(url, title, text, '이 사진의 링크를 복사했어요.');
  }

  if (lbShare) lbShare.addEventListener('click', shareCurrentPhoto);
  if (mineShare) mineShare.addEventListener('click', function () {
    var me = MosaicAuth.currentUser();
    if (!me) return;
    var url = buildUserShareUrl(me.id);
    shareUrl(url, me.displayId + ' 님의 갤러리 — 주술회전 인형 갤러리', me.intro || '', '내 갤러리 링크를 복사했어요.');
  });
  if (userShare) userShare.addEventListener('click', function () {
    if (!viewUserKey) return;
    var url = buildUserShareUrl(viewUserKey);
    var name = userName && userName.textContent ? userName.textContent : viewUserKey;
    shareUrl(url, name + ' 님의 갤러리 — 주술회전 인형 갤러리', '', '이 갤러리 링크를 복사했어요.');
  });

  lbLikers.addEventListener('click', function () {
    if (lightboxPost) openLikers(lightboxPost);
  });

  favUsersBtn.addEventListener('click', openUsersModal);
  userSearchInput.addEventListener('input', renderUserResults);
  lbPrev.addEventListener('click', function () {
    navGuardUntil = Date.now() + 260;  // 화살표 연속 클릭은 넘기기만 합니다
    stepLightbox(-1);
  });
  lbNext.addEventListener('click', function () {
    navGuardUntil = Date.now() + 260;
    stepLightbox(1);
  });

  lightbox.addEventListener('click', function (event) {
    if (event.target.closest('[data-close]')) { closeLightbox(); return; }
    if (Date.now() < swipeGuardUntil) return;
    if (event.target === lightbox || event.target.classList.contains('lb-figure')) {
      closeLightbox();
    }
  });

  /* 좌우 스와이프 (모바일) — 가로 이동이 세로보다 확실히 클 때만 넘깁니다. */
  var lbTouch = null;
  lightbox.addEventListener('touchstart', function (event) {
    if (event.touches.length !== 1) { lbTouch = null; return; }
    lbTouch = { x: event.touches[0].clientX, y: event.touches[0].clientY };
  }, { passive: true });

  lightbox.addEventListener('touchend', function (event) {
    if (!lbTouch) return;
    var touch = event.changedTouches[0];
    var dx = touch.clientX - lbTouch.x;
    var dy = touch.clientY - lbTouch.y;
    lbTouch = null;
    if (Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
    swipeGuardUntil = Date.now() + 450;
    stepLightbox(dx < 0 ? 1 : -1);
  }, { passive: true });

  /* 더블탭 마음 — 데스크톱 더블클릭 */
  lbImage.addEventListener('dblclick', function (event) {
    event.preventDefault();
    doubleTapLike();
  });

  /* 더블탭 마음 — 모바일 두 번 탭 (더블탭 확대는 CSS touch-action: manipulation 으로 막습니다) */
  lightbox.addEventListener('touchstart', function (event) {
    if (event.touches.length !== 1) resetLbTap();
  }, { passive: true });

  lbImage.addEventListener('touchend', function (event) {
    if (event.touches.length) return;
    var touch = event.changedTouches[0];
    if (!touch) return;
    var now = Date.now();
    var dx = touch.clientX - lbTap.x;
    var dy = touch.clientY - lbTap.y;
    var isDouble = lbTap.time && (now - lbTap.time) <= 320 &&
      Math.abs(dx) <= 28 && Math.abs(dy) <= 28;
    if (!isDouble) {
      lbTap.time = now;
      lbTap.x = touch.clientX;
      lbTap.y = touch.clientY;
      return;
    }
    resetLbTap();
    if (event.cancelable) event.preventDefault();
    doubleTapLike();
  }, { passive: false });

  /* --------------------------------------------------------------- modals */
  function syncLock() {
    var anyOpen = !lightbox.hidden || !authModal.hidden || !uploadModal.hidden ||
      !confirmModal.hidden || !tagModal.hidden || !profileModal.hidden ||
      !adminLoginModal.hidden || !adminPanel.hidden || !withdrawModal.hidden ||
      !restoreModal.hidden || !editModal.hidden || !usersModal.hidden || !likersModal.hidden ||
      !inquiryModal.hidden || (catModal && !catModal.hidden);
    document.body.classList.toggle('locked', anyOpen);
  }

  function openModal(el, focusTarget) {
    if (!el.hidden) return;
    focusReturn.set(el, document.activeElement);
    el.hidden = false;
    syncLock();
    var target = focusTarget || el.querySelector('input, textarea, button');
    if (target) {
      window.setTimeout(function () { target.focus({ preventScroll: true }); }, 20);
    }
  }

  function closeModal(el) {
    if (el.hidden) return;
    el.hidden = true;
    syncLock();
    var back = focusReturn.get(el);
    if (back && back.focus && document.contains(back)) {
      back.focus({ preventScroll: true });
    }
  }

  document.addEventListener('click', function (event) {
    var closer = event.target.closest('[data-close]');
    if (!closer) return;
    var which = closer.getAttribute('data-close');
    if (which === 'auth') closeModal(authModal);
    else if (which === 'reset') closeModal(resetModal);
    else if (which === 'upload') closeModal(uploadModal);
    else if (which === 'confirm') settleConfirm(false);
    else if (which === 'tag') closeModal(tagModal);
    else if (which === 'profile') closeModal(profileModal);
    else if (which === 'adminLogin') closeAdminLogin();
    else if (which === 'edit') closeModal(editModal);
    else if (which === 'withdraw') closeModal(withdrawModal);
    else if (which === 'restore') closeModal(restoreModal);
    else if (which === 'users') closeModal(usersModal);
    else if (which === 'likers') closeModal(likersModal);
    else if (which === 'inquiry') closeModal(inquiryModal);
    else if (which === 'cat') closeModal(catModal);
  });

  document.addEventListener('keydown', function (event) {
    if (!lightbox.hidden && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      var focused = document.activeElement;
      if (focused && /^(INPUT|TEXTAREA|SELECT)$/.test(focused.tagName)) return;
      event.preventDefault();
      stepLightbox(event.key === 'ArrowRight' ? 1 : -1);
      return;
    }
    if (event.key !== 'Escape') return;
    if (catModal && !catModal.hidden) { closeModal(catModal); return; }
    if (!inquiryModal.hidden) { closeModal(inquiryModal); return; }
    if (!likersModal.hidden) { closeModal(likersModal); return; }
    if (!usersModal.hidden) { closeModal(usersModal); return; }
    if (!withdrawModal.hidden) { closeModal(withdrawModal); return; }
    if (!restoreModal.hidden) { closeModal(restoreModal); return; }
    if (!editModal.hidden) { closeModal(editModal); return; }
    if (!adminLoginModal.hidden) { closeAdminLogin(); return; }
    if (!adminPanel.hidden) { leaveAdmin(); return; }
    if (!confirmModal.hidden) { settleConfirm(false); return; }
    if (!tagModal.hidden) { closeModal(tagModal); return; }
    if (!profileModal.hidden) { closeModal(profileModal); return; }
    if (!uploadModal.hidden) { closeModal(uploadModal); return; }
    if (!resetModal.hidden) { closeModal(resetModal); return; }
    if (!authModal.hidden) { closeModal(authModal); return; }
    if (!lightbox.hidden) { closeLightbox(); }
  });

  /* --------------------------------------------------------------- toast */
  function showToast(message) {
    toastEl.textContent = message;
    toastEl.classList.add('is-shown');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () {
      toastEl.classList.remove('is-shown');
    }, 2600);
  }

  /* ------------------------------------------------------- SNS · 한 줄 소개 */
  var SNS_ICONS = {
    x: '<path fill="currentColor" d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24h-6.657l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"/>',
    ig: '<rect x="3" y="3" width="18" height="18" rx="5" fill="none" stroke="currentColor" stroke-width="1.8"/>' +
      '<circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" stroke-width="1.8"/>' +
      '<circle cx="17.2" cy="6.8" r="1.2" fill="currentColor"/>',
    bluesky: '<path fill="currentColor" d="M12 10.2C10.4 7.6 7.6 5.2 5.6 5.2c-.9 0-1.6.6-1.6 1.9 0 2.6 1.9 6.3 3.5 7.4-1.6.5-3.1 1.6-3.1 3.3 0 1.8 1.6 2.7 3.2 2.2 1.9-.6 3.5-2.3 4.4-4 .9 1.7 2.5 3.4 4.4 4 1.6.5 3.2-.4 3.2-2.2 0-1.7-1.5-2.8-3.1-3.3 1.6-1.1 3.5-4.8 3.5-7.4 0-1.3-.7-1.9-1.6-1.9-2 0-4.8 2.4-6.4 5z"/>',
    youtube: '<rect x="2.5" y="6" width="19" height="12" rx="3" fill="none" stroke="currentColor" stroke-width="1.7"/>' +
      '<path d="M10 9.4l5 2.6-5 2.6z" fill="currentColor"/>',
    tiktok: '<path fill="currentColor" d="M14 3v9.1a3.7 3.7 0 1 1-3-3.6V11a1.8 1.8 0 1 0 1 1.6V3h2c.3 1.6 1.3 2.7 3 2.9v2c-1.2-.1-2.2-.5-3-1.2z"/>',
    blog: '<path d="M6 3h8l4 4v14H6z" fill="none" stroke="currentColor" stroke-width="1.7"/>' +
      '<path d="M14 3v4h4M9 12h6M9 16h6" fill="none" stroke="currentColor" stroke-width="1.7"/>',
    postype: '<rect x="3.5" y="3.5" width="17" height="17" rx="2" fill="none" stroke="currentColor" stroke-width="1.7"/>' +
      '<text x="12" y="16.5" text-anchor="middle" font-size="11" font-weight="700" font-family="Helvetica, Arial, sans-serif" fill="currentColor">P</text>',
    website: '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.7"/>' +
      '<path d="M3.5 12h17M12 3.5c2.2 2.4 3.3 5.3 3.3 8.5S14.2 18.1 12 20.5C9.8 18.1 8.7 15.2 8.7 12S9.8 5.9 12 3.5z" fill="none" stroke="currentColor" stroke-width="1.5"/>'
  };

  function safeHttpUrl(raw) {
    var value = String(raw || '').trim();
    if (!value) return '';
    if (/^(javascript|data|vbscript|file):/i.test(value)) return '';
    if (!/^https?:\/\//i.test(value)) value = 'https://' + value.replace(/^\/+/, '');
    try {
      var url = new URL(value);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
      return url.href;
    } catch (err) { return ''; }
  }

  function linkUrl(kind, raw) {
    var value = String(raw || '').trim();
    if (!value) return '';
    if (/^(javascript|data|vbscript|file):/i.test(value)) return '';
    if (/^(https?:\/\/|www\.)/i.test(value)) return safeHttpUrl(value);
    var handle = value.replace(/^@+/, '');
    if (!handle) return '';
    var safe = encodeURIComponent(handle);
    if (kind === 'x') return 'https://x.com/' + safe;
    if (kind === 'ig') return 'https://instagram.com/' + safe;
    if (kind === 'bluesky') return 'https://bsky.app/profile/' + safe;
    if (kind === 'youtube') return 'https://www.youtube.com/@' + safe;
    if (kind === 'tiktok') return 'https://www.tiktok.com/@' + safe;
    return safeHttpUrl(value);
  }

  function handleFromInput(raw, kind) {
    var value = String(raw || '').trim();
    if (!value) return '';
    if (/^(https?:\/\/|www\.)/i.test(value)) {
      var url = safeHttpUrl(value);
      if (!url) return '';
      try {
        var parts = new URL(url).pathname.replace(/^\/+/, '').split('/').filter(Boolean);
        var last = (parts[0] || '').replace(/^@+/, '');
        if (kind === 'youtube' && last.charAt(0) === '@') last = last.slice(1);
        return last.replace(/[^A-Za-z0-9._-]/g, '').slice(0, 30);
      } catch (err) { return ''; }
    }
    return value.replace(/^@+/, '').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 30);
  }

  function collectLinks(source) {
    return {
      bluesky: linkUrl('bluesky', source && source.bluesky),
      youtube: linkUrl('youtube', source && source.youtube),
      tiktok: linkUrl('tiktok', source && source.tiktok),
      blog: linkUrl('blog', source && source.blog),
      postype: linkUrl('postype', source && source.postype),
      website: linkUrl('website', source && source.website)
    };
  }

  var SNS_DEFS = [
    { kind: 'x', label: 'X', from: 'xHandle', kindLabel: 'X' },
    { kind: 'ig', label: 'Instagram', from: 'igHandle', kindLabel: 'Instagram' },
    { kind: 'bluesky', label: 'Bluesky', from: 'links.bluesky' },
    { kind: 'youtube', label: 'YouTube', from: 'links.youtube' },
    { kind: 'tiktok', label: 'TikTok', from: 'links.tiktok' },
    { kind: 'blog', label: '블로그', from: 'links.blog' },
    { kind: 'postype', label: '포스타입', from: 'links.postype' },
    { kind: 'website', label: '사이트', from: 'links.website' }
  ];

  function snsLink(kind, href, label) {
    var a = document.createElement('a');
    a.className = 'sns-link sns-' + kind;
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.title = label;
    a.setAttribute('aria-label', label);
    a.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">' +
      (SNS_ICONS[kind] || SNS_ICONS.website) + '</svg>';
    return a;
  }

  function socialIconLinks(source) {
    if (!source) return null;
    var wrap = document.createElement('div');
    wrap.className = 'sns-links';
    SNS_DEFS.forEach(function (def) {
      var raw = def.kind === 'x' ? source.xHandle
        : def.kind === 'ig' ? source.igHandle
          : (source.links && source.links[def.kind]) || '';
      var href = linkUrl(def.kind, raw);
      if (!href) return;
      wrap.appendChild(snsLink(def.kind, href, def.label + ' 새 창에서 열기'));
    });
    return wrap.childNodes.length ? wrap : null;
  }

  function renderIntro(el, intro, options) {
    if (!el) return;
    var text = String(intro || '').trim().slice(0, 30);
    var editable = Boolean(options && options.editable);
    el.textContent = '';
    el.hidden = false;

    if (!text && !editable) { el.hidden = true; return; }

    var row = document.createElement('div');
    row.className = 'mine-intro-row';

    if (text) {
      var copy = document.createElement('p');
      copy.className = 'mine-intro-text';
      copy.textContent = text;
      row.appendChild(copy);
      if (editable) {
        var edit = document.createElement('button');
        edit.type = 'button';
        edit.className = 'mine-intro-edit';
        edit.textContent = '수정';
        edit.addEventListener('click', startIntroEdit);
        row.appendChild(edit);
      }
    } else {
      var add = document.createElement('button');
      add.type = 'button';
      add.className = 'mine-intro-add';
      add.id = 'mineIntroAdd';
      add.textContent = '한 줄 소개 입력 (30자 이내)';
      add.addEventListener('click', startIntroEdit);
      row.appendChild(add);
    }
    el.appendChild(row);
  }

  function startIntroEdit() {
    var user = MosaicAuth.currentUser();
    if (!user || !mineIntro) return;
    mineIntro.hidden = false;
    mineIntro.textContent = '';

    var row = document.createElement('div');
    row.className = 'mine-intro-row';

    var input = document.createElement('input');
    input.id = 'mineIntroInput';
    input.className = 'mine-intro-input';
    input.type = 'text';
    input.maxLength = 30;
    input.autocomplete = 'off';
    input.placeholder = '한 줄 소개 (30자 이내)';
    input.value = user.intro || '';

    var save = document.createElement('button');
    save.type = 'button';
    save.className = 'btn-outline btn-sm';
    save.id = 'mineIntroSave';
    save.textContent = '저장';

    var cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn-text';
    cancel.id = 'mineIntroCancel';
    cancel.textContent = '취소';
    cancel.addEventListener('click', function () { renderMineHeader(); });

    async function commit() {
      var value = input.value.trim().slice(0, 30);
      save.disabled = true;
      save.textContent = '저장 중…';
      try {
        await MosaicAuth.updateProfile({ intro: value });
        await loadUsersCache();
        renderHeader();
        renderMineHeader();
        if (viewUserKey) renderUserHeader();
        if (lightboxPost) refreshLightbox(lightboxPost.id);
        showToast('한 줄 소개를 저장했어요.');
      } catch (err) {
        save.disabled = false;
        save.textContent = '저장';
        showToast(err && err.message ? err.message : '한 줄 소개를 저장하지 못했어요.');
      }
    }

    save.addEventListener('click', commit);
    input.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') { event.preventDefault(); commit(); }
      if (event.key === 'Escape') { event.preventDefault(); renderMineHeader(); }
    });

    row.appendChild(input);
    row.appendChild(save);
    row.appendChild(cancel);
    mineIntro.appendChild(row);
    input.focus({ preventScroll: true });
    input.select();
  }

  /* ---------------------------------------------------------------- auth */
  function renderHeader() {
    var user = MosaicAuth.currentUser();
    authArea.textContent = '';

    if (user) {
      var who = document.createElement('button');
      who.type = 'button';
      who.className = 'who-btn';
      who.id = 'profileBtn';
      who.title = '내 프로필';
      who.setAttribute('aria-label', '내 프로필 열기');

      var avatar = document.createElement('span');
      avatar.className = 'avatar avatar-xs';
      paintAvatar(avatar, user.avatar || '', user.displayId);

      var name = document.createElement('span');
      name.className = 'who-name';
      name.textContent = user.displayId;
      who.title = '@' + user.id + ' · 내 프로필';

      who.appendChild(avatar);
      who.appendChild(name);
      who.addEventListener('click', openProfile);

      var out = document.createElement('button');
      out.type = 'button';
      out.className = 'btn-text';
      out.id = 'logoutBtn';
      out.textContent = '로그아웃';
      out.addEventListener('click', logout);

      authArea.appendChild(who);

      if (isAdminAccount(user)) {
        var adminBtn = document.createElement('button');
        adminBtn.type = 'button';
        adminBtn.className = 'btn-text admin-entry';
        adminBtn.id = 'adminEntryBtn';
        adminBtn.textContent = '관리자';
        adminBtn.addEventListener('click', function () {
          if (!lightbox.hidden) closeLightbox();
          openAdminPanel();
        });
        authArea.appendChild(adminBtn);
      }

      var galleryBtn = document.createElement('button');
      galleryBtn.type = 'button';
      galleryBtn.className = 'btn-text';
      galleryBtn.id = 'mineBtn';
      galleryBtn.textContent = '내 갤러리';
      galleryBtn.addEventListener('click', openMineGallery);
      authArea.appendChild(galleryBtn);

      authArea.appendChild(out);
    } else {
      var login = document.createElement('button');
      login.type = 'button';
      login.className = 'btn-text';
      login.textContent = '로그인';
      login.addEventListener('click', function () { openAuth('login'); });

      var signup = document.createElement('button');
      signup.type = 'button';
      signup.className = 'btn-solid';
      signup.textContent = '회원가입';
      signup.addEventListener('click', function () { openAuth('signup'); });

      authArea.appendChild(login);
      authArea.appendChild(signup);
    }
    syncNoticeAdminUI();
  }

  function openAuth(mode, options) {
    pendingUpload = Boolean(options && options.next === 'upload');
    authMode = mode || 'login';
    signupAvatar = null;
    authError.hidden = true;
    authPw.value = '';
    if (authEmail) authEmail.value = '';
    if (authNick) authNick.value = '';
    if (authX) authX.value = '';
    if (authIg) authIg.value = '';
    [authBluesky, authYoutube, authTiktok, authBlog, authPostype, authWebsite].forEach(function (input) {
      if (input) input.value = '';
    });
    if (authDefaultCat) authDefaultCat.value = 'all';
    if (rememberMe) rememberMe.checked = true;
    applyAuthMode();
    refreshResetAvailability();
    openModal(authModal, authId);
  }

  function renderSignupAvatar() {
    if (!signupAvatarPreview) return;
    paintAvatar(signupAvatarPreview, signupAvatar || '', authId.value.trim() || 'm');
  }

  function applyAuthMode() {
    var isLogin = authMode === 'login';
    authTitle.textContent = isLogin ? '로그인' : '회원가입';
    authSub.textContent = isLogin
      ? '아이디와 비밀번호만 입력하면 끝나요.'
      : '아이디는 로그인에 쓰고, 닉네임은 갤러리에 보이는 이름이에요. 닉네임은 3회까지 바꿀 수 있어요.';
    authSubmit.textContent = isLogin ? '로그인' : '가입하고 시작';
    authSwitchText.textContent = isLogin ? '처음이신가요?' : '이미 계정이 있나요?';
    authSwitch.textContent = isLogin ? '회원가입' : '로그인';
    authPw.setAttribute('autocomplete', isLogin ? 'current-password' : 'new-password');
    if (signupAvatarField) signupAvatarField.hidden = isLogin;
    if (authNickField) authNickField.hidden = isLogin;
    if (authForgotRow) authForgotRow.hidden = !isLogin || !resetAvailable;
    if (!isLogin) renderSignupAvatar();
  }

  /* 서버에 메일 발송 경로가 연결되기 전에는 "비밀번호를 잊으셨나요?"를 숨깁니다. */
  function refreshResetAvailability() {
    if (!window.MosaicAuth || typeof MosaicAuth.resetAvailability !== 'function') return;
    MosaicAuth.resetAvailability().then(function (res) {
      var next = !!(res && res.resetAvailable);
      if (next === resetAvailable) return;
      resetAvailable = next;
      if (authForgotRow) authForgotRow.hidden = !(authMode === 'login' && resetAvailable);
    }).catch(function () { /* 연결 실패 시 현재 상태 유지 */ });
  }

  authSwitch.addEventListener('click', function () {
    authMode = authMode === 'login' ? 'signup' : 'login';
    authError.hidden = true;
    authPw.value = '';
    applyAuthMode();
    authId.focus();
  });

  pwToggle.addEventListener('click', function () {
    var showing = authPw.type === 'text';
    authPw.type = showing ? 'password' : 'text';
    pwToggle.textContent = showing ? '보기' : '숨기기';
    pwToggle.setAttribute('aria-label', showing ? '비밀번호 보기' : '비밀번호 숨기기');
  });

  authForm.addEventListener('submit', async function (event) {
    event.preventDefault();
    authError.hidden = true;

    var id = authId.value.trim();
    var pw = authPw.value;
    var nickname = authNick ? authNick.value.trim() : '';
    authSubmit.disabled = true;
    authSubmit.textContent = authMode === 'login' ? '로그인 중…' : '가입 중…';

    try {
      if (authMode === 'signup' && !nickname) {
        throw new Error('닉네임을 입력해 주세요.');
      }
      var user = authMode === 'login'
        ? await MosaicAuth.login(id, pw, rememberMe ? rememberMe.checked : true)
        : await MosaicAuth.signup(id, pw, {
          nickname: nickname,
          avatar: signupAvatar || '',
          email: authEmail ? authEmail.value.trim() : '',
          xHandle: handleFromInput(authX.value, 'x'),
          igHandle: handleFromInput(authIg.value, 'ig'),
          links: collectLinks({
            bluesky: authBluesky ? authBluesky.value : '',
            youtube: authYoutube ? authYoutube.value : '',
            tiktok: authTiktok ? authTiktok.value : '',
            blog: authBlog ? authBlog.value : '',
            postype: authPostype ? authPostype.value : '',
            website: authWebsite ? authWebsite.value : ''
          }),
          defaultCategory: authDefaultCat ? authDefaultCat.value : 'all',
          rememberMe: rememberMe ? rememberMe.checked : true
        });

      var wasSignup = authMode === 'signup';
      closeModal(authModal);
      await loadUsersCache();
      await runLocalMigration();
      await syncCloud();
      renderHeader();
      if (!classroomMode) applyDefaultCategory(user);
      if (window.MosaicClassroom) await MosaicClassroom.syncUsers();
      var seatLabel = (classroomMode && window.MosaicClassroom) ? MosaicClassroom.seatLabelOf(user.id) : '';
      if (seatLabel) {
        showToast(wasSignup
          ? '@' + user.displayId + ' 님, 환영해요. ' + seatLabel + ' 자리에 앉았어요.'
          : '로그인했어요. ' + seatLabel + ' 자리로 왔어요.');
      } else {
        showToast(wasSignup ? '@' + user.displayId + ' 님, 환영해요.' : '로그인했어요.');
      }

      if (pendingUpload) {
        pendingUpload = false;
        window.setTimeout(openUpload, 160);
      }
    } catch (err) {
      if (err && err.code === 'soft_deleted') {
        pendingRestore = { id: id, pw: pw, remember: rememberMe ? rememberMe.checked : true };
        closeModal(authModal);
        restoreBody.textContent = '탈퇴 유예 중인 계정입니다 (복구 가능 기한: ' + formatDate(err.restoreUntil) + '까지). 계정을 복구하시겠습니까?';
        openModal(restoreModal, restoreOk);
        return;
      }
      if (await offerLocalSignup(id, err)) return;
      authError.textContent = err && err.message ? err.message : '잠시 후 다시 시도해 주세요.';
      authError.hidden = false;
      authPw.focus();
    } finally {
      authSubmit.disabled = false;
      applyAuthMode();
    }
  });

  function logout() {
    MosaicAuth.logout();
    viewMine = false;
    viewUserKey = null;
    bestMode = false;
    resetSocialCaches();
    renderMineHeader();
    renderUserHeader();
    updateCatTabs();
    renderHeader();
    if (!lightbox.hidden) closeLightbox();
    renderFeed(true);
    syncCloud();
    showToast('로그아웃했어요.');
  }

  async function loadUsersCache() {
    try {
      usersCache = (await MosaicAuth.listUsers()) || [];
    } catch (err) {
      usersCache = [];
    }
    if (!Array.isArray(usersCache)) usersCache = [];
  }

  /* --------------------------------------------------------------- profile */
  function openProfile() {
    var user = MosaicAuth.currentUser();
    if (!user) return;
    profileId.textContent = user.id;
    paintAvatar(profileAvatar, user.avatar || '', user.displayId);
    profileError.hidden = true;
    profileX.value = user.xHandle ? '@' + user.xHandle : '';
    profileIg.value = user.igHandle ? '@' + user.igHandle : '';
    if (profileIntro) profileIntro.value = user.intro || '';
    var links = user.links || {};
    if (profileBluesky) profileBluesky.value = links.bluesky || '';
    if (profileYoutube) profileYoutube.value = links.youtube || '';
    if (profileTiktok) profileTiktok.value = links.tiktok || '';
    if (profileBlog) profileBlog.value = links.blog || '';
    if (profilePostype) profilePostype.value = links.postype || '';
    if (profileWebsite) profileWebsite.value = links.website || '';
    if (profileDefaultCat) profileDefaultCat.value = user.defaultCategory || 'all';
    if (profileEmail) profileEmail.value = user.email || '';
    renderEmailState(user);
    setEmailStatus('');
    socialStatus.textContent = '';
    if (pwCurrent) pwCurrent.value = '';
    if (pwNext) pwNext.value = '';
    if (pwNext2) pwNext2.value = '';
    setPwStatus('');
    renderNicknameLimit(user);
    openModal(profileModal, nickInput.disabled ? profilePick : nickInput);
  }

  async function syncOwnPostSocial(user) {
    if (MosaicStore.mode !== 'local') return;
    var own = posts.filter(function (post) { return post.userId === user.id; });
    if (!own.length) return;
    for (var i = 0; i < own.length; i++) {
      try {
        await MosaicStore.updatePost(own[i].id, {
          intro: user.intro || '',
          xHandle: user.xHandle || '',
          igHandle: user.igHandle || '',
          links: user.links || {}
        });
      } catch (err) { /* 무시 */ }
    }
    await refreshPosts();
  }

  profileDefaultCat.addEventListener('change', async function () {
    var user = MosaicAuth.currentUser();
    if (!user) return;
    try {
      await MosaicAuth.updateProfile({ defaultCategory: profileDefaultCat.value });
      showToast('기본 첫 화면을 ' + categoryLabel(profileDefaultCat.value) + ' 탭으로 저장했어요.');
    } catch (err) {
      socialStatus.textContent = err && err.message ? err.message : '저장하지 못했어요.';
    }
  });

  socialSave.addEventListener('click', async function () {    var user = MosaicAuth.currentUser();
    if (!user) return;
    socialSave.disabled = true;
    socialStatus.textContent = '저장 중…';
    try {
      var updated = await MosaicAuth.updateProfile({
        intro: profileIntro ? profileIntro.value : undefined,
        xHandle: handleFromInput(profileX.value, 'x'),
        igHandle: handleFromInput(profileIg.value, 'ig'),
        links: collectLinks({
          bluesky: profileBluesky ? profileBluesky.value : '',
          youtube: profileYoutube ? profileYoutube.value : '',
          tiktok: profileTiktok ? profileTiktok.value : '',
          blog: profileBlog ? profileBlog.value : '',
          postype: profilePostype ? profilePostype.value : '',
          website: profileWebsite ? profileWebsite.value : ''
        })
      });
      profileX.value = updated.xHandle ? '@' + updated.xHandle : '';
      profileIg.value = updated.igHandle ? '@' + updated.igHandle : '';
      if (profileIntro) profileIntro.value = updated.intro || '';
      var freshLinks = updated.links || {};
      if (profileBluesky) profileBluesky.value = freshLinks.bluesky || '';
      if (profileYoutube) profileYoutube.value = freshLinks.youtube || '';
      if (profileTiktok) profileTiktok.value = freshLinks.tiktok || '';
      if (profileBlog) profileBlog.value = freshLinks.blog || '';
      if (profilePostype) profilePostype.value = freshLinks.postype || '';
      if (profileWebsite) profileWebsite.value = freshLinks.website || '';
      await syncOwnPostSocial(updated);
      await loadUsersCache();
      renderHeader();
      renderMineHeader();
      if (viewUserKey) renderUserHeader();
      if (lightboxPost) refreshLightbox(lightboxPost.id);
      socialStatus.textContent = '저장했어요.';
      showToast('프로필을 저장했어요.');
    } catch (err) {
      socialStatus.textContent = err && err.message ? err.message : '저장하지 못했어요.';
    } finally {
      socialSave.disabled = false;
    }
  });

  function renderNicknameLimit(user) {
    var used = Math.max(0, Number(user.nicknameChangesUsed) || 0);
    if (used > NICKNAME_LIMIT) used = NICKNAME_LIMIT;
    var left = NICKNAME_LIMIT - used;
    var exhausted = left <= 0;
    nickLimitText.textContent = left + '회 남음 / 총 ' + NICKNAME_LIMIT + '회';
    if (document.activeElement !== nickInput) nickInput.value = user.displayId;
    nickInput.disabled = exhausted;
    nickSave.disabled = exhausted;
    nickNote.hidden = !exhausted;
    nickError.hidden = true;
  }

  async function syncOwnPostsIdentity(user) {
    if (MosaicStore.mode !== 'local') return;
    var own = posts.filter(function (post) { return post.userId === user.id; });
    for (var i = 0; i < own.length; i++) {
      try {
        await MosaicStore.updatePost(own[i].id, {
          displayId: user.displayId,
          nickname: user.displayId,
          accountId: user.id
        });
      } catch (err) { /* 글 표기 동기화는 실패해도 닉네임 변경은 유지 */ }
    }
    if (own.length) await refreshPosts();
  }

  async function changeNickname() {
    var user = MosaicAuth.currentUser();
    if (!user) return;
    var next = nickInput.value.trim();
    nickError.hidden = true;

    if (!next) {
      nickError.textContent = '닉네임을 입력해 주세요.';
      nickError.hidden = false;
      nickInput.focus();
      return;
    }
    if (next === user.displayId) {
      nickError.textContent = '지금 닉네임과 같아요.';
      nickError.hidden = false;
      nickInput.focus();
      return;
    }

    nickSave.disabled = true;
    nickSave.textContent = '변경 중…';
    try {
      var updated = await MosaicAuth.updateProfile({ nickname: next });
      await syncOwnPostsIdentity(updated);
      renderHeader();
      renderMineHeader();
      if (window.MosaicClassroom) MosaicClassroom.syncUsers();
      renderNicknameLimit(updated);
      var left = NICKNAME_LIMIT - (Number(updated.nicknameChangesUsed) || 0);
      showToast('닉네임을 \'' + updated.displayId + '\'로 바꿨어요. 남은 변경 ' + left + '회');
    } catch (err) {
      renderNicknameLimit(MosaicAuth.currentUser() || user);
      nickError.textContent = err && err.message ? err.message : '닉네임을 바꾸지 못했어요.';
      nickError.hidden = false;
    } finally {
      nickSave.textContent = '변경';
      nickSave.disabled = nickInput.disabled;
    }
  }

  async function applyAvatar(dataUrl) {    var user = MosaicAuth.currentUser();
    if (!user) return;
    try {
      await MosaicAuth.updateProfile({ avatar: dataUrl || null });
      renderHeader();
      renderMineHeader();
      var fresh = MosaicAuth.currentUser();
      paintAvatar(profileAvatar, (fresh && fresh.avatar) || '', user.displayId);
      profileError.hidden = true;
      showToast(dataUrl ? '프로필 사진을 바꿨어요.' : '기본 이미지로 돌렸어요.');
    } catch (err) {
      profileError.textContent = err && err.message ? err.message : '프로필 사진을 저장하지 못했어요.';
      profileError.hidden = false;
    }
  }

  avatarPickBtn.addEventListener('click', function () { avatarInput.click(); });
  profilePick.addEventListener('click', function () { profileInput.click(); });

  /* ── 비밀번호 변경 ───────────────────────────────────────────────── */
  function setPwStatus(message, isError) {
    if (!pwStatus) return;
    pwStatus.textContent = message || '';
    pwStatus.classList.toggle('is-error', Boolean(isError));
  }

  async function changePassword() {
    var current = pwCurrent ? pwCurrent.value : '';
    var next = pwNext ? pwNext.value : '';
    var again = pwNext2 ? pwNext2.value : '';
    setPwStatus('');
    if (!current) { setPwStatus('현재 비밀번호를 입력해 주세요.', true); pwCurrent.focus(); return; }
    if (next.length < 4) { setPwStatus('새 비밀번호는 4자 이상으로 정해 주세요.', true); pwNext.focus(); return; }
    if (next !== again) { setPwStatus('새 비밀번호 확인이 서로 달라요.', true); pwNext2.focus(); return; }
    if (next === current) { setPwStatus('지금 쓰는 비밀번호와 다른 값을 입력해 주세요.', true); pwNext.focus(); return; }
    if (!window.MosaicAuth || typeof MosaicAuth.changePassword !== 'function') {
      setPwStatus('지금은 비밀번호를 바꿀 수 없어요.', true);
      return;
    }
    pwSave.disabled = true;
    var label = pwSave.textContent;
    pwSave.textContent = '변경 중…';
    try {
      await MosaicAuth.changePassword(current, next);
      pwCurrent.value = ''; pwNext.value = ''; pwNext2.value = '';
      setPwStatus('비밀번호를 바꿨어요. 다음 로그인부터 새 비밀번호를 쓰면 돼요.');
      showToast('비밀번호를 변경했어요.');
    } catch (err) {
      setPwStatus((err && err.message) || '비밀번호를 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.', true);
    } finally {
      pwSave.disabled = false;
      pwSave.textContent = label || '비밀번호 변경';
    }
  }

  if (pwSave) pwSave.addEventListener('click', changePassword);
  [pwCurrent, pwNext, pwNext2].forEach(function (input) {
    if (!input) return;
    input.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') { event.preventDefault(); changePassword(); }
    });
  });

  /* ── 복구 이메일 (내 프로필) ────────────────────────────────────── */
  function setEmailStatus(message, isError) {
    if (!emailStatus) return;
    emailStatus.textContent = message || '';
    emailStatus.classList.toggle('is-error', Boolean(isError));
  }

  function renderEmailState(user) {
    if (!emailState) return;
    var value = (user && user.email) || '';
    emailState.textContent = value ? '등록됨 · ' + value : '등록 전 · 비밀번호 찾기에 필요해요';
  }

  async function saveProfileEmail() {
    var user = MosaicAuth.currentUser();
    if (!user) return;
    var value = profileEmail ? profileEmail.value.trim() : '';
    setEmailStatus('');
    emailSave.disabled = true;
    emailSave.textContent = '저장 중…';
    try {
      var updated = await MosaicAuth.updateEmail(value);
      if (profileEmail) profileEmail.value = (updated && updated.email) || '';
      renderEmailState(updated);
      renderHeader();
      setEmailStatus(value ? '복구 이메일을 저장했어요.' : '복구 이메일을 지웠어요.');
      showToast(value ? '복구 이메일을 저장했어요.' : '복구 이메일을 지웠어요.');
    } catch (err) {
      setEmailStatus((err && err.message) || '이메일을 저장하지 못했어요.', true);
    } finally {
      emailSave.disabled = false;
      emailSave.textContent = '이메일 저장';
    }
  }

  if (emailSave) emailSave.addEventListener('click', saveProfileEmail);
  if (profileEmail) {
    profileEmail.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') { event.preventDefault(); saveProfileEmail(); }
    });
  }

  /* ── 비밀번호 찾기 ─────────────────────────────────────────────── */
  var resetState = { id: '', email: '', debugCode: '' };

  function resetError(el, message) {
    if (!el) return;
    el.textContent = message || '';
    el.hidden = !message;
  }

  function setResetStep(step) {
    if (!resetModal) return;
    Array.prototype.forEach.call(resetModal.querySelectorAll('.reset-step'), function (el) {
      el.hidden = Number(el.getAttribute('data-step')) !== step;
    });
    Array.prototype.forEach.call(resetSteps.querySelectorAll('li'), function (li) {
      var n = Number(li.getAttribute('data-step'));
      li.classList.toggle('is-current', n === step);
      li.classList.toggle('is-done', n < step);
      var badge = li.querySelector('b');
      if (badge) badge.textContent = n < step ? '✓' : String(n);
    });
    resetSub.textContent = step === 1
      ? '가입할 때 등록한 이메일로 인증코드를 보내 드려요.'
      : step === 2
        ? '메일로 받은 6자리 코드와 새 비밀번호를 입력해 주세요.'
        : '새 비밀번호로 로그인해 주세요.';
  }

  function openReset(options) {
    if (!resetModal) return;
    resetState.id = (options && options.id) || authId.value.trim();
    resetState.email = (options && options.email) || '';
    resetState.debugCode = '';
    resetId.value = resetState.id;
    resetEmail.value = resetState.email;
    resetCode.value = '';
    resetPw.value = '';
    resetPw2.value = '';
    resetPw.type = 'password';
    if (resetPwToggle) {
      resetPwToggle.textContent = '보기';
      resetPwToggle.setAttribute('aria-label', '비밀번호 보기');
    }
    resetError(resetError1, '');
    resetError(resetError2, '');
    resetSentTo.textContent = '';
    setResetStep(1);
    openModal(resetModal, resetState.id ? resetEmail : resetId);
  }

  /* 인증코드 요청 — step 1의 아이디·이메일을 그대로 씁니다. */
  async function requestResetCode(showIn) {
    var id = resetId.value.trim();
    var email = resetEmail.value.trim();
    resetError(resetError1, '');
    if (showIn === 2) resetError(resetError2, '');
    if (!id) { resetError(resetError1, '아이디를 입력해 주세요.'); resetId.focus(); return; }
    if (!email) { resetError(resetError1, '가입 이메일을 입력해 주세요.'); resetEmail.focus(); return; }
    if (!/^\S+@\S+\.\S+$/.test(email)) { resetError(resetError1, '이메일 주소 형식을 확인해 주세요.'); resetEmail.focus(); return; }
    if (!window.MosaicAuth || typeof MosaicAuth.forgotPassword !== 'function') {
      resetError(resetError1, '지금은 비밀번호 찾기를 쓸 수 없어요.');
      return;
    }
    var label = showIn === 2 ? '다시 받는 중…' : '보내는 중…';
    resetSend.disabled = true;
    resetResend.disabled = true;
    resetSend.textContent = label;
    resetResend.textContent = label;
    try {
      var result = await MosaicAuth.forgotPassword(id, email);
      if (!result || result.sent === false) {
        resetError(showIn === 2 ? resetError2 : resetError1,
          (result && result.message) || '인증코드를 보내지 못했어요. 잠시 후 다시 시도해 주세요.');
        return;
      }
      resetState.id = id;
      resetState.email = email;
      resetState.debugCode = result.debugCode || '';
      resetSentTo.textContent = (result.maskedEmail || email) +
        ' 로 인증코드를 보냈어요. 메일이 보이지 않으면 스팸함도 확인해 주세요.';
      if (result.debugCode) {
        var dbg = document.createElement('span');
        dbg.className = 'reset-debug';
        dbg.textContent = '테스트 모드 인증코드: ' + result.debugCode;
        resetSentTo.appendChild(dbg);
      }
      setResetStep(2);
      resetCode.focus();
      showToast('인증코드를 보냈어요. 15분 안에 입력해 주세요.');
    } catch (err) {
      resetError(showIn === 2 ? resetError2 : resetError1,
        (err && err.message) || '인증코드를 보내지 못했어요. 잠시 후 다시 시도해 주세요.');
    } finally {
      resetSend.disabled = false;
      resetResend.disabled = false;
      resetSend.textContent = '인증코드 받기';
      resetResend.textContent = '인증코드 다시 받기';
    }
  }

  async function submitResetPassword() {
    var code = (resetCode.value || '').replace(/[^0-9]/g, '');
    var next = resetPw.value;
    var again = resetPw2.value;
    resetError(resetError2, '');
    if (code.length !== 6) { resetError(resetError2, '인증코드 6자리를 입력해 주세요.'); resetCode.focus(); return; }
    if (next.length < 4) { resetError(resetError2, '새 비밀번호는 4자 이상으로 정해 주세요.'); resetPw.focus(); return; }
    if (next !== again) { resetError(resetError2, '새 비밀번호 확인이 서로 달라요.'); resetPw2.focus(); return; }
    resetSave.disabled = true;
    resetSave.textContent = '바꾸는 중…';
    try {
      await MosaicAuth.resetPassword(resetState.id || resetId.value.trim(), code, next);
      resetPw.value = '';
      resetPw2.value = '';
      resetCode.value = '';
      setResetStep(3);
      showToast('비밀번호를 바꿨어요. 새 비밀번호로 로그인해 주세요.');
    } catch (err) {
      var failure = (err && err.message) || '비밀번호를 바꾸지 못했어요. 잠시 후 다시 시도해 주세요.';
      var needsNewCode = err && /^(code_expired|no_request|too_many_attempts)$/.test(err.code || '');
      if (needsNewCode) {
        setResetStep(1);
        resetError(resetError1, failure);
      } else {
        resetError(resetError2, failure);
      }
    } finally {
      resetSave.disabled = false;
      resetSave.textContent = '비밀번호 바꾸기';
    }
  }

  if (forgotLink) {
    forgotLink.addEventListener('click', function () {
      closeModal(authModal);
      openReset();
    });
  }
  if (resetSend) resetSend.addEventListener('click', function () { requestResetCode(1); });
  if (resetResend) resetResend.addEventListener('click', function () { requestResetCode(2); });
  if (resetEdit) {
    resetEdit.addEventListener('click', function () {
      setResetStep(1);
      resetId.focus();
    });
  }
  if (resetSave) resetSave.addEventListener('click', submitResetPassword);
  if (resetCode) {
    resetCode.addEventListener('input', function () {
      var digits = (resetCode.value || '').replace(/[^0-9]/g, '').slice(0, 6);
      if (digits !== resetCode.value) resetCode.value = digits;
    });
    resetCode.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') { event.preventDefault(); resetPw.focus(); }
    });
  }
  [resetPw, resetPw2].forEach(function (input) {
    if (!input) return;
    input.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') { event.preventDefault(); submitResetPassword(); }
    });
  });
  [resetId, resetEmail].forEach(function (input) {
    if (!input) return;
    input.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') { event.preventDefault(); requestResetCode(1); }
    });
  });
  if (resetPwToggle) {
    resetPwToggle.addEventListener('click', function () {
      var showing = resetPw.type === 'text';
      resetPw.type = showing ? 'password' : 'text';
      resetPwToggle.textContent = showing ? '보기' : '숨기기';
      resetPwToggle.setAttribute('aria-label', showing ? '비밀번호 보기' : '비밀번호 숨기기');
    });
  }
  function backToLoginFromReset() {
    closeModal(resetModal);
    openAuth('login');
  }
  if (resetBackLogin) resetBackLogin.addEventListener('click', backToLoginFromReset);
  if (resetLoginBtn) resetLoginBtn.addEventListener('click', backToLoginFromReset);

  nickSave.addEventListener('click', changeNickname);
  nickInput.addEventListener('keydown', function (event) {
    if (event.key === 'Enter') {
      event.preventDefault();
      changeNickname();
    }
  });

  avatarInput.addEventListener('change', async function () {
    var file = avatarInput.files && avatarInput.files[0];
    avatarInput.value = '';
    if (!file) return;
    authError.hidden = true;
    try {
      signupAvatar = await processAvatarFile(file);
      renderSignupAvatar();
    } catch (err) {
      authError.textContent = err && err.message ? err.message : '프로필 사진을 준비하지 못했어요.';
      authError.hidden = false;
    }
  });

  profileInput.addEventListener('change', async function () {
    var file = profileInput.files && profileInput.files[0];
    profileInput.value = '';
    if (!file) return;
    profileError.hidden = true;
    try {
      var dataUrl = await processAvatarFile(file);
      await applyAvatar(dataUrl);
    } catch (err) {
      profileError.textContent = err && err.message ? err.message : '프로필 사진을 준비하지 못했어요.';
      profileError.hidden = false;
    }
  });

  profileRemove.addEventListener('click', function () { applyAvatar(null); });

  authId.addEventListener('input', function () {
    if (!signupAvatar) renderSignupAvatar();
  });

  /* -------------------------------------------------------------- upload */
  function openUpload() {
    var user = MosaicAuth.currentUser();
    if (!user) {
      openAuth('login', { next: 'upload' });
      return;
    }
    resetUploadForm();
    renderCategorySelects();
    syncWatermarkLine();
    openModal(uploadModal, pickBtn);
  }

  function resetUploadForm() {
    uploadForm.reset();
    picked = null;
    releaseVideoSession();
    if (previewObjectUrl) {
      URL.revokeObjectURL(previewObjectUrl);
      previewObjectUrl = null;
    }
    previewImg.removeAttribute('src');
    preview.hidden = true;
    videoPick.hidden = true;
    drop.hidden = false;
    uploadProgress.hidden = true;
    uploadError.hidden = true;
    uploadSubmit.disabled = true;
    uploadSubmit.textContent = '올리기';
    textCount.textContent = '0';
    pvSizes.textContent = '';
    pvSave.textContent = '';
    selectedCategory = null;
    if (uploadCatSelect) uploadCatSelect.value = '';
    if (uploadHidden) uploadHidden.checked = false;
    Array.prototype.forEach.call(catChips.querySelectorAll('.chip'), function (chip) {
      chip.setAttribute('aria-checked', 'false');
    });
    uploadTags = [];
    renderUploadTags();
    renderMyTags();
    tagInput.value = '';
  }

  function showUploadError(message) {
    uploadError.textContent = message;
    uploadError.hidden = false;
  }

  pickBtn.addEventListener('click', function () { fileInput.click(); });
  rePick.addEventListener('click', function () { fileInput.click(); });

  catChips.addEventListener('click', function (event) {
    var chip = event.target.closest('.chip');
    if (!chip) return;
    selectedCategory = chip.dataset.cat;
    Array.prototype.forEach.call(catChips.querySelectorAll('.chip'), function (item) {
      item.setAttribute('aria-checked', String(item === chip));
    });
    uploadError.hidden = true;
  });
  fileInput.addEventListener('change', function () {
    var file = fileInput.files && fileInput.files[0];
    if (file) handleFile(file);
    fileInput.value = '';
  });

  function watermarkEnabled() {
    return Boolean(uploadWatermark && uploadWatermark.checked);
  }

  /* 워터마크 방식: 'corner'(우하단, 기본) | 'diagonal'(중앙·대각선 반투명) */
  var WM_COPY = {
    corner: {
      title: '우하단에 내 아이디 워터마크',
      hint: '사진 오른쪽 아래에 올린 사람 아이디를 작게 새김니다. 필요 없으면 체크를 풀어 주세요.'
    },
    diagonal: {
      title: '중앙·대각선 반투명 워터마크',
      hint: '사진 가운데를 대각선으로 크게 가로질러 반투명하게 새김니다. 잘라 내기 어려워 도용 방지에 확실합니다.'
    }
  };

  function readWatermarkStyle() {
    try {
      var saved = window.localStorage.getItem('mosaic.wm.style.v1');
      if (saved === 'diagonal' || saved === 'corner') return saved;
    } catch (err) { /* 저장소를 못 쓰면 기본값 */ }
    return 'corner';
  }

  function watermarkStyle() {
    return wmStyle === 'diagonal' ? 'diagonal' : 'corner';
  }

  function saveWatermarkStyle(next) {
    try { window.localStorage.setItem('mosaic.wm.style.v1', next); } catch (err) { /* 무시 */ }
  }

  function syncWatermarkStyleButtons() {
    if (!watermarkStyles) return;
    var off = !watermarkEnabled();
    Array.prototype.forEach.call(watermarkStyles.querySelectorAll('.chip'), function (btn) {
      btn.setAttribute('aria-checked', String(btn.dataset.wmStyle === watermarkStyle()));
      if (off) btn.setAttribute('aria-disabled', 'true');
      else btn.removeAttribute('aria-disabled');
    });
    watermarkStyles.setAttribute('aria-disabled', String(off));
  }

  function syncWatermarkLine() {
    if (!watermarkWho) return;
    watermarkWho.textContent = watermarkTextFor();
    var copy = WM_COPY[watermarkStyle()];
    if (watermarkTitle) watermarkTitle.textContent = copy.title;
    if (watermarkHint) watermarkHint.textContent = copy.hint;
    if (watermarkLine) watermarkLine.classList.toggle('is-off', !watermarkEnabled());
    syncWatermarkStyleButtons();
  }

  /* 고른 사진이 있으면 지금 방식으로 미리보기를 다시 만든다. */
  async function refreshWatermarkPreview() {
    if (!picked || picked.mediaType === 'video' || !picked.file || watermarkBusy) return;
    watermarkBusy = true;
    uploadProgress.hidden = false;
    try {
      var result = await buildRenditions(picked.file, watermarkEnabled() ? watermarkTextFor() : '', watermarkStyle());
      picked = result;
      renderPreview(result);
    } catch (err) {
      showUploadError(err && err.message ? err.message : '워터마크를 다시 만들지 못했어요.');
    } finally {
      watermarkBusy = false;
      uploadProgress.hidden = true;
    }
  }

  if (uploadWatermark) {
    uploadWatermark.addEventListener('change', async function () {
      syncWatermarkLine();
      await refreshWatermarkPreview();
    });
  }

  if (watermarkStyles) {
    watermarkStyles.addEventListener('click', async function (event) {
      var btn = event.target.closest('.chip');
      if (!btn || !btn.dataset.wmStyle) return;
      if (!watermarkEnabled()) return;
      if (btn.dataset.wmStyle === watermarkStyle()) return;
      wmStyle = btn.dataset.wmStyle === 'diagonal' ? 'diagonal' : 'corner';
      saveWatermarkStyle(wmStyle);
      syncWatermarkLine();
      await refreshWatermarkPreview();
    });
  }

  ['dragenter', 'dragover'].forEach(function (type) {
    drop.addEventListener(type, function (event) {
      event.preventDefault();
      drop.classList.add('is-over');
    });
  });
  ['dragleave', 'drop'].forEach(function (type) {
    drop.addEventListener(type, function (event) {
      event.preventDefault();
      drop.classList.remove('is-over');
    });
  });
  drop.addEventListener('drop', function (event) {
    var file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
    if (file) handleFile(file);
  });

  uploadText.addEventListener('input', function () {
    textCount.textContent = String(uploadText.value.length);
  });

  function isImageFile(file) {
    if (file.type && file.type.indexOf('image/') === 0) return true;
    return /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif)$/i.test(file.name || '');
  }

  async function handleFile(file) {
    uploadError.hidden = true;
    var isVideo = isVideoFile(file);

    if (!isVideo && !isImageFile(file)) {
      showUploadError('사진 또는 동영상 파일만 올릴 수 있어요.');
      return;
    }
    if (isVideo && file.size > VIDEO_MAX_BYTES) {
      showUploadError('동영상은 50MB 이하만 올릴 수 있어요. (선택한 파일 ' + formatBytes(file.size) + ')');
      return;
    }
    if (!isVideo && file.size > 60 * 1024 * 1024) {
      showUploadError('사진이 너무 커요. 60MB 이하 파일을 선택해 주세요.');
      return;
    }

    releaseVideoSession();
    uploadProgress.hidden = false;
    uploadSubmit.disabled = true;
    if (previewObjectUrl) {
      URL.revokeObjectURL(previewObjectUrl);
      previewObjectUrl = null;
    }
    preview.hidden = true;
    videoPick.hidden = true;
    picked = null;

    try {
      var watermarkLabel = isVideo ? '' : (watermarkEnabled() ? watermarkTextFor() : '');
      var result = isVideo ? await buildVideoRenditions(file) : await buildRenditions(file, watermarkLabel, watermarkStyle());
      picked = result;
      renderPreview(result);
      uploadSubmit.disabled = false;
    } catch (err) {
      showUploadError(err && err.message ? err.message : '파일을 준비하지 못했어요.');
    } finally {
      uploadProgress.hidden = true;
    }
  }

  function scaledSize(width, height, maxLong, maxWidth) {
    var scale = Math.min(1, maxLong / Math.max(width, height));
    if (maxWidth) scale = Math.min(scale, maxWidth / width);
    return {
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale))
    };
  }

  function decodeImage(file) {
    if (window.createImageBitmap) {
      var tryBitmap = function (options) {
        return window.createImageBitmap(file, options);
      };
      return tryBitmap({ imageOrientation: 'from-image' })
        .catch(function () { return tryBitmap(); })
        .then(function (bitmap) {
          return {
            source: bitmap,
            width: bitmap.width,
            height: bitmap.height,
            release: function () { if (bitmap.close) bitmap.close(); }
          };
        })
        .catch(function () { return decodeWithElement(file); });
    }
    return decodeWithElement(file);
  }

  function decodeWithElement(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        resolve({
          source: img,
          width: img.naturalWidth,
          height: img.naturalHeight,
          release: function () { URL.revokeObjectURL(url); }
        });
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error('이 사진 형식은 브라우저에서 열 수 없어요. JPG나 PNG로 다시 선택해 주세요.'));
      };
      img.src = url;
    });
  }

  function canvasToBlob(canvas, type, quality) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (blob) resolve(blob);
        else reject(new Error('사진을 변환하지 못했어요.'));
      }, type, quality);
    });
  }

  function renderRendition(source, sourceW, sourceH, targetW, targetH, quality, watermark, watermarkStyleName) {
    var canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    var ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, sourceW, sourceH, 0, 0, targetW, targetH);
    if (watermark) drawWatermark(ctx, targetW, targetH, watermark, watermarkStyleName);

    return canvasToBlob(canvas, 'image/webp', quality).then(function (blob) {
      if (blob.type === 'image/webp') {
        return { blob: blob, type: 'image/webp', width: targetW, height: targetH };
      }
      // WebP를 만들지 못하는 브라우저(Safari 구버전) → JPEG 0.85
      return canvasToBlob(canvas, 'image/jpeg', 0.85).then(function (jpeg) {
        return { blob: jpeg, type: 'image/jpeg', width: targetW, height: targetH };
      });
    });
  }

  /* ------------------------------------------------- 사진 워터마크(@아이디) */
  var WATERMARK_FONT = '"Helvetica Neue", Helvetica, Arial, "Malgun Gothic", "Apple SD Gothic Neo", sans-serif';

  function watermarkTextFor() {
    var me = MosaicAuth.currentUser();
    var handle = me ? String(me.id || me.displayId || '').trim().replace(/^@+/, '') : '';
    return handle ? '@' + handle : '@guest';
  }

  /* 방식 1 — 우하단에 작게: 밝은 사진·어두운 사진 모두에서 읽히도록 반투명 검정 필 + 흰 굵은 글씨 */
  function drawWatermark(ctx, width, height, label, style) {
    if (style === 'diagonal') return drawDiagonalWatermark(ctx, width, height, label);
    var text = String(label || '').trim();
    if (!text || !width || !height) return;

    var fontSize = Math.max(12, Math.round(width * 0.026));
    var setFont = function (size) { ctx.font = '700 ' + size + 'px ' + WATERMARK_FONT; };
    setFont(fontSize);

    var maxWidth = width * 0.62;
    var textWidth = ctx.measureText(text).width;
    if (textWidth > maxWidth) {
      fontSize = Math.max(11, Math.floor(fontSize * maxWidth / textWidth));
      setFont(fontSize);
      textWidth = ctx.measureText(text).width;
    }

    var margin = Math.max(6, Math.round(width * 0.016));
    var padX = Math.max(4, Math.round(fontSize * 0.5));
    var padY = Math.max(3, Math.round(fontSize * 0.34));
    var boxW = Math.round(textWidth + padX * 2);
    var boxH = Math.round(fontSize + padY * 2);
    var boxX = Math.round(width - margin - boxW);
    var boxY = Math.round(height - margin - boxH);

    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    // 배경 필 (직각)
    ctx.globalAlpha = 0.38;
    ctx.fillStyle = '#000000';
    ctx.fillRect(boxX, boxY, boxW, boxH);
    ctx.globalAlpha = 1;

    // 흰 글씨 (테두리·그림자 없이 필 위에 또렷하게)
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(text, boxX + padX, boxY + boxH / 2 + Math.round(fontSize * 0.02));
    ctx.restore();
  }

  /* 방식 2 — 중앙·대각선 반투명: 사진을 -30°로 가로지르는 @아이디를 엇갈리게 반복.
     외곽선·그림자 없이 반투명 흰 글씨만 얇게 얹어 사진을 가리지 않습니다. */
  function drawDiagonalWatermark(ctx, width, height, label) {
    var text = String(label || '').trim();
    if (!text || !width || !height) return;

    var shortSide = Math.min(width, height);
    var diag = Math.hypot(width, height);

    ctx.save();
    ctx.translate(width / 2, height / 2);
    ctx.rotate(-Math.PI / 6);   // -30°
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // 글씨 크기는 짧은 변의 3.75% — 사진을 거의 가리지 않을 만큼 작게
    var size = Math.max(12, Math.round(shortSide * 0.0375));
    ctx.font = '700 ' + size + 'px ' + WATERMARK_FONT;
    var textWidth = ctx.measureText(text).width || size;

    // 아이디가 아주 길어도 사진 폭을 넘지 않도록만 줄임
    var maxWidth = width * 0.92;
    if (textWidth > maxWidth) {
      size = Math.max(11, Math.floor(size * maxWidth / textWidth));
      ctx.font = '700 ' + size + 'px ' + WATERMARK_FONT;
      textWidth = ctx.measureText(text).width || size;
    }

    var stepX = textWidth * 2.8;
    var stepY = size * 5.0;

    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';

    function stamp(x, y) {
      ctx.fillText(text, x, y);
    }

    // 가운데 줄은 사진 중심을 지나고, 위아래 줄은 엇갈려 사진 전체를 고르게 덮기
    var kMax = Math.ceil((diag / 2 + textWidth) / stepX);
    var rowCount = Math.ceil(diag / stepY) + 1;
    if (rowCount % 2 === 0) rowCount += 1;
    for (var r = 0; r < rowCount; r += 1) {
      var y = (r - (rowCount - 1) / 2) * stepY;
      var shift = r === (rowCount - 1) / 2 ? 0 : stepX / 2;
      for (var k = -kMax; k <= kMax; k += 1) stamp(k * stepX + shift, y);
    }
    ctx.restore();
  }

  async function buildRenditions(file, watermark, watermarkStyleName) {
    var decoded = await decodeImage(file);
    try {
      var width = decoded.width;
      var height = decoded.height;
      if (!width || !height) throw new Error('사진 크기를 읽지 못했어요.');

      var thumbSize = scaledSize(width, height, MAX_THUMB_LONG, MAX_THUMB_W);
      var fullSize = scaledSize(width, height, MAX_FULL, 0);

      var thumb = await renderRendition(decoded.source, width, height, thumbSize.width, thumbSize.height, 0.78, watermark, watermarkStyleName);
      var full = await renderRendition(decoded.source, width, height, fullSize.width, fullSize.height, 0.86, watermark, watermarkStyleName);


      return {
        file: file,
        width: width,
        height: height,
        thumb: thumb.blob,
        full: full.blob,
        thumbType: thumb.type,
        fullType: full.type,
        thumbWidth: thumb.width,
        thumbHeight: thumb.height,
        fullWidth: full.width,
        fullHeight: full.height,
        originalBytes: file.size
      };
    } finally {
      decoded.release();
    }
  }

  function typeLabel(type) {
    if (type === 'image/webp') return 'WebP';
    if (type === 'image/jpeg') return 'JPEG';
    return '이미지';
  }

  function addSizeRow(label, value) {
    var li = document.createElement('li');
    var left = document.createElement('span');
    left.textContent = label;
    var right = document.createElement('b');
    right.textContent = value;
    li.appendChild(left);
    li.appendChild(right);
    pvSizes.appendChild(li);
  }

  /* ------------------------------------------------------------ upload tags */
  function renderUploadTags() {
    uploadTagList.textContent = '';
    uploadTags.forEach(function (tag) {
      var pill = document.createElement('span');
      pill.className = 'tag-pill';
      pill.appendChild(document.createTextNode('#' + tag));
      var remove = document.createElement('button');
      remove.type = 'button';
      remove.setAttribute('aria-label', tag + ' 태그 삭제');
      remove.textContent = '×';
      remove.addEventListener('click', function () {
        uploadTags = uploadTags.filter(function (t) { return !sameTag(t, tag); });
        renderUploadTags();
      });
      pill.appendChild(remove);
      uploadTagList.appendChild(pill);
    });

    Array.prototype.forEach.call(suggestTags.querySelectorAll('.suggest-tag'), function (btn) {
      var added = uploadTags.some(function (t) { return sameTag(t, btn.dataset.tag); });
      btn.classList.toggle('is-added', added);
    });

    syncMyTagChips();
  }

  /* ------------------------------------------ upload tags: 전에 쓴 태그 */
  /* 내가 올렸던 게시물의 태그 + 이 기기에서 최근에 쓴 태그를 모아 둡니다.
     (계정별로 분리 저장하고, 실서버 피드는 읽기만 합니다) */
  var LS_MY_TAGS = 'mosaic.mytags.v1';
  var MY_TAG_LIMIT = 12;

  function loadMyTagStore() {
    try {
      var raw = JSON.parse(window.localStorage.getItem(LS_MY_TAGS) || 'null');
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    } catch (err) {
      return {};
    }
  }

  function saveMyTagStore(store) {
    try {
      window.localStorage.setItem(LS_MY_TAGS, JSON.stringify(store));
    } catch (err) { /* 저장 공간이 없으면 이 기기 기록만 생략 */ }
  }

  function rememberMyTags(userId, tags) {
    var key = String(userId || '').trim();
    if (!key || !tags || !tags.length) return;
    var store = loadMyTagStore();
    var list = Array.isArray(store[key]) ? store[key].slice() : [];
    var now = Date.now();
    Array.prototype.forEach.call(tags, function (raw) {
      var tag = normalizeTag(raw);
      if (!tag) return;
      if (tag.length > 20) tag = tag.slice(0, 20);
      var found = list.filter(function (item) { return sameTag(item.tag, tag); })[0];
      if (found) {
        found.count = (Number(found.count) || 0) + 1;
        found.at = now;
      } else {
        list.push({ tag: tag, count: 1, at: now });
      }
    });
    list.sort(function (a, b) {
      return (Number(b.count) || 0) - (Number(a.count) || 0) || (Number(b.at) || 0) - (Number(a.at) || 0);
    });
    store[key] = list.slice(0, 30);
    saveMyTagStore(store);
  }

  /** 전에 쓴 태그 — 빈도 높은 순, 같으면 최근 쓴 순 */
  function myTagList() {
    var me = MosaicAuth.currentUser();
    var key = me && me.id ? me.id : '';
    if (!key) return [];
    var map = {};
    function push(raw, weight, at) {
      var tag = normalizeTag(raw);
      if (!tag) return;
      if (tag.length > 20) tag = tag.slice(0, 20);
      var k = tag.toLowerCase();
      if (!map[k]) map[k] = { tag: tag, count: 0, at: 0 };
      map[k].count += weight;
      map[k].at = Math.max(map[k].at, Number(at) || 0);
    }

    (posts || []).forEach(function (post) {
      if (!post) return;
      if ((post.userId || post.accountId || '') !== key) return;
      (post.tags || []).forEach(function (tag) { push(tag, 1, post.createdAt); });
    });

    var store = loadMyTagStore();
    (Array.isArray(store[key]) ? store[key] : []).forEach(function (item) {
      if (!item) return;
      push(item.tag, Math.max(1, Number(item.count) || 1), item.at);
    });

    return Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) {
      return b.count - a.count || b.at - a.at;
    }).slice(0, MY_TAG_LIMIT);
  }

  function syncMyTagChips() {
    if (!myTagsBox) return;
    Array.prototype.forEach.call(myTagsBox.querySelectorAll('.my-tag'), function (chip) {
      var on = uploadTags.some(function (t) { return sameTag(t, chip.dataset.tag); });
      chip.classList.toggle('is-added', on);
      chip.setAttribute('aria-pressed', String(on));
    });
  }

  function renderMyTags() {
    if (!myTagsBox) return;
    myTagsBox.textContent = '';
    var list = myTagList();
    if (!list.length) {
      myTagsBox.hidden = true;
      return;
    }

    var label = document.createElement('span');
    label.className = 'suggest-label';
    label.textContent = '전에 쓴 태그';
    myTagsBox.appendChild(label);

    list.forEach(function (item) {
      var chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'my-tag';
      chip.dataset.tag = item.tag;
      chip.setAttribute('aria-pressed', 'false');
      chip.setAttribute('aria-label', '전에 쓴 태그 ' + item.tag);
      chip.appendChild(document.createTextNode('#' + item.tag));
      myTagsBox.appendChild(chip);
    });

    myTagsBox.hidden = false;
    syncMyTagChips();
  }

  if (myTagsBox) {
    myTagsBox.addEventListener('click', function (event) {
      var chip = event.target.closest('.my-tag');
      if (!chip) return;
      var tag = chip.dataset.tag;
      if (uploadTags.some(function (t) { return sameTag(t, tag); })) {
        uploadTags = uploadTags.filter(function (t) { return !sameTag(t, tag); });
        renderUploadTags();
      } else {
        addUploadTags(tag);
      }
    });
  }

  function addUploadTags(raw) {
    String(raw || '').split(/[,\s#]+/).forEach(function (part) {
      var tag = normalizeTag(part);
      if (!tag) return;
      if (tag.length > 20) tag = tag.slice(0, 20);
      if (uploadTags.length >= 8) {
        showUploadError('태그는 8개까지 달 수 있어요.');
        return;
      }
      if (!uploadTags.some(function (t) { return sameTag(t, tag); })) uploadTags.push(tag);
    });
    renderUploadTags();
  }

  tagInput.addEventListener('keydown', function (event) {
    if (event.isComposing) return;
    if (event.key === 'Enter' || event.key === ',' || event.key === ' ') {
      event.preventDefault();
      addUploadTags(tagInput.value);
      tagInput.value = '';
    } else if (event.key === 'Backspace' && !tagInput.value && uploadTags.length) {
      uploadTags.pop();
      renderUploadTags();
    }
  });

  tagInput.addEventListener('input', function (event) {
    if (event.isComposing) return;
    if (/[,\s]/.test(tagInput.value)) {
      addUploadTags(tagInput.value);
      tagInput.value = '';
    }
  });

  tagInput.addEventListener('blur', function () {
    if (tagInput.value.trim()) {
      addUploadTags(tagInput.value);
      tagInput.value = '';
    }
  });

  suggestTags.addEventListener('click', function (event) {
    var btn = event.target.closest('.suggest-tag');
    if (!btn) return;
    var tag = btn.dataset.tag;
    if (uploadTags.some(function (t) { return sameTag(t, tag); })) {
      uploadTags = uploadTags.filter(function (t) { return !sameTag(t, tag); });
      renderUploadTags();
    } else {
      addUploadTags(tag);
    }
  });

  /* ------------------------------------------------------------- avatar 1:1 */
  async function processAvatarFile(file) {
    if (!isImageFile(file)) throw new Error('이미지 파일만 올릴 수 있어요.');
    if (file.size > 30 * 1024 * 1024) throw new Error('사진이 너무 커요. 30MB 이하 파일을 선택해 주세요.');

    var decoded = await decodeImage(file);
    try {
      var side = Math.min(decoded.width, decoded.height);
      var sx = Math.round((decoded.width - side) / 2);
      var sy = Math.round((decoded.height - side) / 2);

      var canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 160;
      var ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, 160, 160);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(decoded.source, sx, sy, side, side, 0, 0, 160, 160);

      var blob = await canvasToBlob(canvas, 'image/webp', 0.82);
      if (blob.type !== 'image/webp') blob = await canvasToBlob(canvas, 'image/jpeg', 0.85);
      return await blobToDataURL(blob);
    } finally {
      decoded.release();
    }
  }

  function renderPreview(result) {
    drop.hidden = true;
    preview.hidden = false;

    if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
    previewObjectUrl = URL.createObjectURL(result.thumb);
    previewImg.src = previewObjectUrl;
    previewImg.alt = result.mediaType === 'video' ? '선택한 동영상 썸네일' : '선택한 사진 미리보기';

    pvName.textContent = result.file.name || '선택한 파일';
    pvDims.textContent = result.mediaType === 'video'
      ? '동영상 ' + result.width + ' × ' + result.height + ' · ' + formatDuration(result.duration) + ' · 비율 그대로'
      : '원본 ' + result.width + ' × ' + result.height +
        ' · 비율 ' + ratioLabel(result.width, result.height) + ' 그대로';

    renderPreviewSizes(result);

    var isVideo = result.mediaType === 'video';
    videoPick.hidden = !isVideo;
    if (isVideo) {
      videoSeek.max = String(Math.max(0.1, result.duration || 0.1));
      videoSeek.value = String(result.thumbTime || 0);
      vpTime.textContent = Number(result.thumbTime || 0).toFixed(1) + '초';
      vpNote.textContent = '슬라이더를 움직이면 그 장면이 피드 썸네일로 바로 잡혀요.';
    }
  }

  function renderPreviewSizes(result) {
    pvSizes.textContent = '';
    addSizeRow('원본 (' + (result.file.type || '파일') + ')', formatBytes(result.originalBytes));
    addSizeRow('썸네일 · ' + typeLabel(result.thumbType) + ' ' + result.thumbWidth + '×' + result.thumbHeight,
      formatBytes(result.thumb.size));
    pvSave.textContent = '';

    if (result.mediaType === 'video') {
      addSizeRow('동영상 원본 · 50MB 이하', formatBytes(result.file.size));
      var videoNote = document.createElement('span');
      videoNote.className = 'muted';
      videoNote.textContent = '피드에는 썸네일만 불러오고, 클릭할 때만 동영상을 재생해요.';
      pvSave.appendChild(videoNote);
      return;
    }

    addSizeRow('고화질 · ' + typeLabel(result.fullType) + ' ' + result.fullWidth + '×' + result.fullHeight,
      formatBytes(result.full.size));

    var total = result.thumb.size + result.full.size;
    var saved = result.originalBytes > 0 ? Math.round((1 - total / result.originalBytes) * 100) : 0;
    if (saved > 0) {
      pvSave.appendChild(document.createTextNode('원본 대비 '));
      var strong = document.createElement('b');
      strong.textContent = '-' + saved + '%';
      pvSave.appendChild(strong);
      pvSave.appendChild(document.createTextNode(' 가볍게 저장돼요.'));
      var note = document.createElement('span');
      note.className = 'muted';
      note.textContent = ' (썸네일 ' + formatBytes(result.thumb.size) + ' + 고화질 ' + formatBytes(result.full.size) + ')';
      pvSave.appendChild(note);
    } else {
      var note2 = document.createElement('span');
      note2.className = 'muted';
      note2.textContent = '피드에는 썸네일만 불러오고, 클릭할 때 고화질을 따로 불러와요.';
      pvSave.appendChild(note2);
    }
  }

  uploadForm.addEventListener('submit', async function (event) {
    event.preventDefault();
    uploadError.hidden = true;

    var user = MosaicAuth.currentUser();
    if (!user) {
      closeModal(uploadModal);
      openAuth('login', { next: 'upload' });
      return;
    }
    if (!picked) {
      showUploadError('사진을 먼저 선택해 주세요.');
      return;
    }
    if (!selectedCategory) {
      showUploadError('카테고리를 선택해 주세요.');
      catChips.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }

    var uploadedCategory = selectedCategory;
    uploadSubmit.disabled = true;
    uploadSubmit.textContent = '올리는 중…';

    try {
      var created = await MosaicStore.addPost({
        userId: user.id,
        accountId: user.id,
        displayId: user.displayId,
        nickname: user.displayId,
        avatar: user.avatar || '',
        category: uploadedCategory,
        categoryId: uploadCatSelect ? (uploadCatSelect.value || null) : null,
        tags: uploadTags.slice(),
        text: uploadText.value.trim(),
        width: picked.width,
        height: picked.height,
        thumb: picked.thumb,
        full: picked.full,
        thumbType: picked.thumbType,
        fullType: picked.fullType,
        mediaType: picked.mediaType || 'image',
        video: picked.video || null,
        videoType: picked.videoType || '',
        thumbWidth: picked.thumbWidth || picked.width,
        thumbHeight: picked.thumbHeight || picked.height,
        hidden: Boolean(uploadHidden && uploadHidden.checked),
        xHandle: user.xHandle || '',
        igHandle: user.igHandle || '',
        bytes: {
          original: picked.originalBytes,
          thumb: picked.thumb.size,
          full: picked.full ? picked.full.size : 0
        }
      });

      rememberMyTags(user.id, (created.tags && created.tags.length) ? created.tags : uploadTags);
      resetUploadForm();
      closeModal(uploadModal);
      await refreshPosts();

      if (!postMatchesTagPrefs(created)) {
        clearTagPrefs({ toast: false });
        showToast('올린 사진이 보이도록 태그 필터를 해제했어요.');
      } else {
        showToast('사진을 올렸어요.');
      }

      if (viewMine) {
        activeCategory = 'all';
        activeUserCategory = 'all';
        renderMineHeader();
        renderFeed(true);
      } else if (activeCategory !== 'all' && activeCategory !== uploadedCategory) {
        setActiveCategory(uploadedCategory, { scroll: false });
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      showUploadError(err && err.message ? err.message : '사진을 올리지 못했어요. 다시 시도해 주세요.');
      uploadSubmit.disabled = false;
      uploadSubmit.textContent = '올리기';
    }
  });

  /* -------------------------------------------------------------- delete */
  function askConfirm(options) {
    var opts = options || {};
    $('#confirmTitle').textContent = opts.title || '사진을 삭제할까요?';
    $('#confirmBody').textContent = opts.body || '삭제한 사진은 되돌릴 수 없어요.';
    $('#confirmOk').textContent = opts.ok || '삭제';
    return new Promise(function (resolve) {
      confirmResolve = resolve;
      openModal(confirmModal, confirmOk);
    });
  }

  function settleConfirm(value) {
    if (confirmModal.hidden) return;
    closeModal(confirmModal);
    var resolve = confirmResolve;
    confirmResolve = null;
    if (resolve) resolve(value);
  }

  confirmOk.addEventListener('click', function () { settleConfirm(true); });
  confirmCancel.addEventListener('click', function () { settleConfirm(false); });

  lbDelete.addEventListener('click', async function () {
    var post = lightboxPost;
    if (!post) return;

    var ok = await askConfirm();
    if (!ok) return;

    lbDelete.disabled = true;
    try {
      await MosaicStore.deletePost(post.id);
      releasePostUrls(post.id);
      closeLightbox();
      await refreshPosts();
      showToast('사진을 삭제했어요.');
    } catch (err) {
      showToast('삭제하지 못했어요. 잠시 후 다시 시도해 주세요.');
    } finally {
      lbDelete.disabled = false;
    }
  });

  /* --------------------------------------------------- suggest tags (admin) */
  function renderSuggestTags() {
    if (!suggestTags) return;
    Array.prototype.slice.call(suggestTags.querySelectorAll('.suggest-tag')).forEach(function (btn) {
      btn.parentNode.removeChild(btn);
    });
    settings.suggestTags.forEach(function (tag) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'suggest-tag';
      btn.dataset.tag = tag;
      btn.textContent = '#' + tag;
      suggestTags.appendChild(btn);
    });
    renderUploadTags();
  }

  /* ------------------------------------------------------------ SNS handles */
  function normalizeHandle(raw) {
    return String(raw || '').trim().replace(/^@+/, '').replace(/[^A-Za-z0-9._]/g, '').slice(0, 30);
  }

  function handleLinks(post) {
    var x = normalizeHandle(post.xHandle);
    var ig = normalizeHandle(post.igHandle);
    if (!x && !ig) return null;
    var wrap = document.createElement('span');
    wrap.className = 'lb-social';
    if (x) {
      var a = document.createElement('a');
      a.className = 'lb-social-link';
      a.href = 'https://x.com/' + encodeURIComponent(x);
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = 'X @' + x;
      wrap.appendChild(a);
    }
    if (ig) {
      var b = document.createElement('a');
      b.className = 'lb-social-link';
      b.href = 'https://instagram.com/' + encodeURIComponent(ig);
      b.target = '_blank';
      b.rel = 'noopener noreferrer';
      b.textContent = 'IG @' + ig;
      wrap.appendChild(b);
    }
    return wrap;
  }

  /* --------------------------------------------------------------- download */
  function fileNameFor(post) {
    var base = 'gallery-' + (post.id || Date.now());
    if (post.mediaType === 'video') {
      var type = String(post.videoType || (post.video && post.video.type) || 'video/mp4');
      return base + (type.indexOf('webm') >= 0 ? '.webm' : '.mp4');
    }
    var imageType = String(post.fullType || 'image/webp');
    if (imageType.indexOf('jpeg') >= 0 || imageType.indexOf('jpg') >= 0) return base + '.jpg';
    if (imageType.indexOf('png') >= 0) return base + '.png';
    return base + '.webp';
  }

  async function blobForPost(post) {
    var isVideo = post.mediaType === 'video';
    if (isVideo && post.video instanceof Blob) return post.video;
    if (!isVideo && post.full instanceof Blob) return post.full;
    var url = isVideo ? videoSrc(post) : fullSrc(post);
    if (!url) throw new Error('파일을 찾지 못했어요.');
    var response = await fetch(url);
    if (!response.ok) throw new Error('파일을 불러오지 못했어요.');
    return response.blob();
  }

  function saveBlob(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
  }

  async function downloadPost(post) {
    try {
      var blob = await blobForPost(post);
      saveBlob(blob, fileNameFor(post));
      showToast('다운로드를 시작했어요.');
    } catch (err) {
      showToast('다운로드하지 못했어요. 잠시 후 다시 시도해 주세요.');
    }
  }

  /* 경량 Store-mode ZIP (외부 라이브러리 없이 브라우저에서 직접 생성) */
  var CRC_TABLE = (function () {
    var table = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      table[n] = c >>> 0;
    }
    return table;
  })();

  function crc32(bytes) {
    var crc = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) {
      crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function buildZip(files) {
    var encoder = new TextEncoder();
    var parts = [];
    var central = [];
    var offset = 0;
    var now = new Date();
    var dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xFFFF;
    var dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xFFFF;

    files.forEach(function (file) {
      var nameBytes = encoder.encode(file.name);
      var data = file.data;
      var crc = crc32(data);

      var local = new Uint8Array(30 + nameBytes.length);
      var lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, 0, true);
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, data.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      local.set(nameBytes, 30);
      parts.push(local, data);

      var cd = new Uint8Array(46 + nameBytes.length);
      var cv = new DataView(cd.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, data.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint32(42, offset, true);
      cd.set(nameBytes, 46);
      central.push(cd);

      offset += local.length + data.length;
    });

    var centralSize = central.reduce(function (sum, part) { return sum + part.length; }, 0);
    var end = new Uint8Array(22);
    var ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    return new Blob(parts.concat(central, [end]), { type: 'application/zip' });
  }

  function safeFilePart(text) {
    return String(text || 'gallery').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40) || 'gallery';
  }

  async function downloadPostsZip(list, label) {
    var items = (list || []).slice();
    if (!items.length) {
      showToast('다운로드할 게시물이 없어요.');
      return;
    }
    showToast('ZIP 파일을 만드는 중이에요…');
    var files = [];
    for (var i = 0; i < items.length; i++) {
      var post = items[i];
      try {
        var blob = await blobForPost(post);
        var buffer = new Uint8Array(await blob.arrayBuffer());
        var ext = fileNameFor(post).split('.').pop();
        files.push({ name: String(i + 1).padStart(2, '0') + '-' + safeFilePart(post.id) + '.' + ext, data: buffer });
      } catch (err) { /* 개별 파일 실패는 건너뜀 */ }
    }
    if (!files.length) {
      showToast('파일을 불러오지 못했어요.');
      return;
    }
    saveBlob(buildZip(files), safeFilePart(label) + '.zip');
    showToast(files.length + '개 파일을 ZIP으로 내려받았어요.');
  }

  /* ---------------------------------------------------------- video upload */
  function isVideoFile(file) {
    if (file.type && file.type.indexOf('video/') === 0) return true;
    return /\.(mp4|webm|mov|m4v|ogv)$/i.test(file.name || '');
  }

  function formatDuration(seconds) {
    var total = Math.max(0, Math.round(Number(seconds) || 0));
    var m = Math.floor(total / 60);
    var s = total % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  function releaseVideoSession() {
    if (thumbCaptureTimer) {
      window.clearTimeout(thumbCaptureTimer);
      thumbCaptureTimer = null;
    }
    if (videoSession) {
      try { videoSession.video.pause(); } catch (err) { /* 무시 */ }
      URL.revokeObjectURL(videoSession.url);
      videoSession = null;
    }
    thumbFromImage = false;
  }

  function openVideoSession(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var video = document.createElement('video');
      video.preload = 'auto';
      video.muted = true;
      video.playsInline = true;
      var settled = false;
      var fail = function () {
        if (settled) return;
        settled = true;
        URL.revokeObjectURL(url);
        reject(new Error('이 동영상 형식은 브라우저에서 열 수 없어요. MP4나 WEBM으로 다시 선택해 주세요.'));
      };
      video.onerror = fail;
      video.onloadeddata = function () {
        if (settled) return;
        if (!video.videoWidth || !video.videoHeight) { fail(); return; }
        settled = true;
        resolve({
          video: video,
          url: url,
          width: video.videoWidth,
          height: video.videoHeight,
          duration: Number.isFinite(video.duration) ? video.duration : 0
        });
      };
      video.src = url;
      window.setTimeout(function () { if (!settled) fail(); }, 15000);
    });
  }

  function captureVideoFrame(session, time) {
    return new Promise(function (resolve, reject) {
      var video = session.video;
      var done = false;
      var finish = function () {
        if (done) return;
        done = true;
        video.removeEventListener('seeked', finish);
        window.clearTimeout(timer);
        try {
          var size = scaledSize(session.width, session.height, MAX_THUMB_LONG, MAX_THUMB_W);
          var canvas = document.createElement('canvas');
          canvas.width = size.width;
          canvas.height = size.height;
          var ctx = canvas.getContext('2d', { alpha: false });
          ctx.fillStyle = '#000000';
          ctx.fillRect(0, 0, size.width, size.height);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(video, 0, 0, session.width, session.height, 0, 0, size.width, size.height);
          canvasToBlob(canvas, 'image/webp', 0.78).then(function (blob) {
            if (blob.type === 'image/webp') {
              return { blob: blob, type: 'image/webp', width: size.width, height: size.height };
            }
            return canvasToBlob(canvas, 'image/jpeg', 0.85).then(function (jpeg) {
              return { blob: jpeg, type: 'image/jpeg', width: size.width, height: size.height };
            });
          }).then(resolve, reject);
        } catch (err) {
          reject(err);
        }
      };
      var timer = window.setTimeout(finish, 450);
      video.addEventListener('seeked', finish);
      try {
        video.currentTime = Math.max(0, Math.min(Number(time) || 0, session.duration || 0));
      } catch (err) {
        finish();
      }
    });
  }

  async function buildVideoRenditions(file) {
    var session = await openVideoSession(file);
    videoSession = session;
    var startTime = session.duration > 0.2 ? 0.1 : 0;
    var thumb = await captureVideoFrame(session, startTime);
    return {
      mediaType: 'video',
      file: file,
      video: file,
      videoType: file.type || 'video/mp4',
      width: session.width,
      height: session.height,
      duration: session.duration,
      thumb: thumb.blob,
      thumbType: thumb.type,
      thumbWidth: thumb.width,
      thumbHeight: thumb.height,
      thumbTime: startTime,
      full: null,
      fullType: '',
      originalBytes: file.size
    };
  }

  async function buildThumbOnly(file) {
    if (!isImageFile(file)) throw new Error('썸네일은 이미지 파일만 고를 수 있어요.');
    if (file.size > 30 * 1024 * 1024) throw new Error('썸네일 이미지는 30MB 이하로 선택해 주세요.');
    var decoded = await decodeImage(file);
    try {
      var size = scaledSize(decoded.width, decoded.height, MAX_THUMB_LONG, MAX_THUMB_W);
      var thumb = await renderRendition(decoded.source, decoded.width, decoded.height, size.width, size.height, 0.82);
      return { blob: thumb.blob, type: thumb.type, width: thumb.width, height: thumb.height };
    } finally {
      decoded.release();
    }
  }

  function applyVideoThumb(thumb, time) {
    if (!picked) return;
    picked.thumb = thumb.blob;
    picked.thumbType = thumb.type;
    picked.thumbWidth = thumb.width;
    picked.thumbHeight = thumb.height;
    picked.thumbTime = time;
    if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
    previewObjectUrl = URL.createObjectURL(thumb.blob);
    previewImg.src = previewObjectUrl;
    renderPreviewSizes(picked);
  }

  function requestVideoThumb(time) {
    if (!videoSession) return;
    window.clearTimeout(thumbCaptureTimer);
    thumbCaptureTimer = window.setTimeout(function () {
      captureVideoFrame(videoSession, time).then(function (thumb) {
        applyVideoThumb(thumb, time);
      }).catch(function () { /* 프레임 캡처 실패는 무시 */ });
    }, 140);
  }

  videoSeek.addEventListener('input', function () {
    var time = Number(videoSeek.value) || 0;
    vpTime.textContent = time.toFixed(1) + '초';
    if (!picked || picked.mediaType !== 'video') return;
    if (thumbFromImage) {
      thumbFromImage = false;
      vpNote.textContent = '슬라이더를 움직이면 그 장면이 피드 썸네일로 바로 잡혀요.';
    }
    requestVideoThumb(time);
  });

  thumbPick.addEventListener('click', function () { thumbInput.click(); });

  thumbInput.addEventListener('change', async function () {
    var file = thumbInput.files && thumbInput.files[0];
    thumbInput.value = '';
    if (!file || !picked || picked.mediaType !== 'video') return;
    try {
      var thumb = await buildThumbOnly(file);
      thumbFromImage = true;
      applyVideoThumb(thumb, Number(videoSeek.value) || 0);
      vpNote.textContent = '별도 이미지를 썸네일로 지정했어요. 슬라이더를 움직이면 영상 프레임으로 돌아가요.';
    } catch (err) {
      showUploadError(err && err.message ? err.message : '썸네일 이미지를 준비하지 못했어요.');
    }
  });

  thumbReset.addEventListener('click', function () {
    if (!picked || picked.mediaType !== 'video') return;
    thumbFromImage = false;
    var time = picked.duration > 0.2 ? 0.1 : 0;
    videoSeek.value = String(time);
    vpTime.textContent = time.toFixed(1) + '초';
    vpNote.textContent = '슬라이더를 움직이면 그 장면이 피드 썸네일로 바로 잡혀요.';
    requestVideoThumb(time);
  });

  /* ------------------------------------------------------------ edit modal */
  function openEditModal(post) {
    if (!post) return;
    editPostId = post.id;
    editPostOwner = post.userId || null;
    editCategory = post.category || '';
    editCategoryId = post.categoryId || null;
    var meNow = MosaicAuth.currentUser();
    var myPost = Boolean(meNow && editPostOwner === meNow.id);
    /* 남의 사진(관리자 대행 수정)에는 내 분류 선택을 보이지 않습니다. */
    if (editMyCatField) editMyCatField.hidden = !myPost;
    if (myPost) fillCatSelect(editCatSelect, editCategoryId || '');
    editTags.value = (post.tags || []).map(function (t) { return '#' + t; }).join(' ');
    editText.value = post.text || '';
    if (editHidden) editHidden.checked = Boolean(post.hidden);
    editError.hidden = true;
    Array.prototype.forEach.call(editChips.querySelectorAll('.chip'), function (chip) {
      chip.setAttribute('aria-checked', String(chip.dataset.cat === editCategory));
    });
    openModal(editModal, editTags);
  }

  editChips.addEventListener('click', function (event) {
    var chip = event.target.closest('.chip');
    if (!chip) return;
    editCategory = chip.dataset.cat;
    Array.prototype.forEach.call(editChips.querySelectorAll('.chip'), function (item) {
      item.setAttribute('aria-checked', String(item === chip));
    });
    editError.hidden = true;
  });

  editSave.addEventListener('click', async function () {
    if (!editPostId) return;
    editError.hidden = true;
    if (!editCategory) {
      editError.textContent = '카테고리를 선택해 주세요.';
      editError.hidden = false;
      return;
    }
    var id = editPostId;
    var tags = parseTagList(editTags.value).slice(0, 8);
    var editor = MosaicAuth.currentUser();
    var mine = Boolean(editor && editPostOwner === editor.id);
    var patch = {
      category: editCategory,
      tags: tags,
      text: editText.value.trim(),
      hidden: Boolean(editHidden && editHidden.checked)
    };
    /* 내 분류는 사진 주인만 바꿀 수 있습니다(관리자 대행 수정에는 보내지 않음). */
    if (mine && editCatSelect) patch.categoryId = editCatSelect.value || null;
    editSave.disabled = true;
    editSave.textContent = '저장 중…';
    try {
      await MosaicStore.updatePost(id, patch);
      if (editor) rememberMyTags(editor.id, tags);
      closeModal(editModal);
      await refreshPosts();
      if (activeUserCategory !== 'all' && activeUserCategory !== 'uncategorized') {
        /* 지금 보고 있는 분류에서 빠졌으면 미분류/전체로 돌아가 보이게 합니다. */
        var stillHere = currentPosts().some(function (post) { return post.id === id; });
        if (!stillHere) {
          activeUserCategory = 'all';
          renderCategoryBar();
          renderFeed(true);
        }
      }
      var visibleNow = currentPosts().some(function (post) { return post.id === id; });
      if (!visibleNow) {
        if (lightboxPost && lightboxPost.id === id) closeLightbox();
        showToast('사진 정보를 수정했어요. 바뀐 카테고리로 이동했어요.');
      } else {
        refreshLightbox(id);
        showToast('사진 정보를 수정했어요.');
      }
      if (!adminPanel.hidden) renderAdminPosts();
    } catch (err) {
      editError.textContent = err && err.message ? err.message : '수정하지 못했어요.';
      editError.hidden = false;
    } finally {
      editSave.disabled = false;
      editSave.textContent = '저장';
    }
  });

  function updateLightboxPin(post) {
    if (!lbPin) return;
    var p = post || lightboxPost;
    var pinned = isPostPinned(p);
    lbPin.setAttribute('aria-pressed', pinned ? 'true' : 'false');
    lbPin.textContent = pinned ? '📌 고정됨' : '📌 상단 고정';
  }

  async function togglePinPost(post) {
    if (!post) return;
    var me = MosaicAuth.currentUser();
    if (!me || post.userId !== me.id || post.seed) return;
    var nextPinned = !isPostPinned(post);
    if (nextPinned && pinnedCountForUser(me.id) >= MAX_PINNED_POSTS) {
      showToast('상단 고정은 최대 ' + MAX_PINNED_POSTS + '개까지 가능해요. 기존 고정을 먼저 해제해 주세요.');
      return;
    }
    try {
      await MosaicStore.updatePost(post.id, {
        pinned: nextPinned,
        pinnedAt: nextPinned ? Date.now() : 0
      });
      await refreshPosts();
      var updated = posts.find(function (item) { return item.id === post.id; }) || post;
      lightboxPost = updated;
      updateLightboxPin(updated);
      var cnt = pinnedCountForUser(me.id);
      showToast(nextPinned
        ? '내 갤러리 상단에 고정했어요. (' + cnt + '/' + MAX_PINNED_POSTS + ')'
        : '상단 고정을 해제했어요.');
    } catch (err) {
      showToast((err && err.message) || '고정 상태를 바꾸지 못했어요.');
    }
  }

  if (lbPin) lbPin.addEventListener('click', function () { togglePinPost(lightboxPost); });
  lbEdit.addEventListener('click', function () { openEditModal(lightboxPost); });
  lbDownload.addEventListener('click', function () { if (lightboxPost) downloadPost(lightboxPost); });

  /* ----------------------------------------------------------- my gallery */
  mineProfile.addEventListener('click', openProfile);
  mineClose.addEventListener('click', function () {
    backToAllGallery();
  });
  mineTabUploads.addEventListener('click', function () { setMineTab('uploads'); });
  mineTabLiked.addEventListener('click', function () { setMineTab('liked'); });
  if (mineTabSaves) mineTabSaves.addEventListener('click', function () { setMineTab('saves'); });
  [mineMediaFilter, userMediaFilter].forEach(function (group) {
    if (!group) return;
    group.addEventListener('click', function (event) {
      var button = event.target.closest('button[data-media]');
      if (!button) return;
      setMediaFilter(button.dataset.media);
    });
  });

  if (lbCommentForm) {
    lbCommentForm.addEventListener('submit', function (event) {
      event.preventDefault();
      if (!lightboxPost) return;
      var me = MosaicAuth.currentUser();
      if (!me) { openAuth('login'); return; }
      var body = lbCommentInput.value.trim();
      if (!body) { lbCommentInput.focus(); return; }
      addComment(lightboxPost, body);
      renderComments(lightboxPost);
      showToast('댓글을 남겼어요.');
      lbCommentInput.value = '';
    });
  }
  if (lbCommentLoginBtn) {
    lbCommentLoginBtn.addEventListener('click', function () {
      closeLightbox();
      openAuth('login');
    });
  }
  userClose.addEventListener('click', function () { backToAllGallery(); });
  userFav.addEventListener('click', function () {
    if (!viewUserKey) return;
    var next = toggleFav(viewUserKey);
    renderUserHeader();
    showToast(next ? '즐겨찾기에 담았어요. 나만 볼 수 있어요.' : '즐겨찾기에서 뺐어요.');
    if (!usersModal.hidden) renderFavSection();
  });
  mineDownload.addEventListener('click', function () {
    var me = MosaicAuth.currentUser();
    if (!me) return;
    var mine = posts.filter(function (post) { return post.userId === me.id; });
    downloadPostsZip(mine, me.displayId + '_' + me.id + '_내갤러리');
  });

  /* -------------------------------------------------------- withdraw/restore */
  var pendingRestore = null;

  accountDelete.addEventListener('click', function () {
    if (!MosaicAuth.currentUser()) return;
    closeModal(profileModal);
    withdrawPw.value = '';
    withdrawError.hidden = true;
    openModal(withdrawModal, withdrawPw);
  });

  withdrawOk.addEventListener('click', async function () {
    var password = withdrawPw.value;
    if (!password) {
      withdrawError.textContent = '비밀번호를 입력해 주세요.';
      withdrawError.hidden = false;
      return;
    }
    withdrawOk.disabled = true;
    withdrawOk.textContent = '처리 중…';
    var leavingUser = MosaicAuth.currentUser();
    try {
      await MosaicAuth.deleteAccount(password);
      if (leavingUser && window.MosaicClassroom) MosaicClassroom.releaseUser(leavingUser.id);
      closeModal(withdrawModal);
      if (!lightbox.hidden) closeLightbox();
      viewMine = false;
      renderMineHeader();
      renderHeader();
      await refreshPosts();
      setActiveCategory('all');
      showToast('탈퇴 처리했어요. 7일 안에 같은 아이디로 로그인하면 복구할 수 있어요.');
    } catch (err) {
      withdrawError.textContent = err && err.message ? err.message : '탈퇴 처리하지 못했어요.';
      withdrawError.hidden = false;
    } finally {
      withdrawOk.disabled = false;
      withdrawOk.textContent = '탈퇴하기';
    }
  });

  restoreOk.addEventListener('click', async function () {
    if (!pendingRestore) return;
    restoreOk.disabled = true;
    restoreOk.textContent = '복구 중…';
    try {
      var user = await MosaicAuth.restoreAccount(pendingRestore.id, pendingRestore.pw, pendingRestore.remember !== false);
      pendingRestore = null;
      closeModal(restoreModal);
      renderHeader();
      await refreshPosts();
      if (window.MosaicClassroom) await MosaicClassroom.syncUsers();
      if (!classroomMode) applyDefaultCategory(user);
      showToast('@' + user.id + ' 계정을 복구했어요. 사진도 그대로 돌아왔어요.');
    } catch (err) {
      restoreBody.textContent = err && err.message ? err.message : '계정을 복구하지 못했어요.';
    } finally {
      restoreOk.disabled = false;
      restoreOk.textContent = '계정 복구하기';
    }
  });

  /* ---------------------------------------------------------------- admin */
  var adminAuthed = false;
  var adminTagDraft = [];

  function hasAdminSession() {
    return isAdminAccount(MosaicAuth.currentUser());
  }

  function isAdminAccount(user) {
    return Boolean(user && user.role === 'admin' &&
      String(user.id || '').trim().replace(/^@+/, '').toLowerCase() === ADMIN_ACCOUNT_ID);
  }

  function setAdminStatus(el, message, isError) {
    el.textContent = message || '';
    el.classList.toggle('is-error', Boolean(isError));
  }

  /* --------------------------------------------------------- notice admin */
  function setNoticeError(message) {
    if (!adminNoticeError) return;
    adminNoticeError.textContent = message || '';
    adminNoticeError.hidden = !message;
  }

  function resetNoticeForm() {
    noticeDraftId = '';
    if (adminNoticeFormTitle) adminNoticeFormTitle.textContent = '새 공지 쓰기';
    if (adminNoticeBadge) adminNoticeBadge.value = '';
    if (adminNoticeDate) adminNoticeDate.value = '';
    if (adminNoticeTitle) adminNoticeTitle.value = '';
    if (adminNoticeBody) adminNoticeBody.value = '';
    if (adminNoticePinned) adminNoticePinned.checked = false;
    if (adminNoticeCancel) adminNoticeCancel.hidden = true;
    setNoticeError('');
    setAdminStatus(adminNoticeStatus, '');
  }

  function fillNoticeForm(item) {
    if (!item) return;
    noticeDraftId = item.id;
    if (adminNoticeFormTitle) adminNoticeFormTitle.textContent = '공지 수정';
    if (adminNoticeBadge) adminNoticeBadge.value = item.badge || '';
    if (adminNoticeDate) adminNoticeDate.value = item.date || '';
    if (adminNoticeTitle) adminNoticeTitle.value = item.title || '';
    if (adminNoticeBody) adminNoticeBody.value = item.body || '';
    if (adminNoticePinned) adminNoticePinned.checked = Boolean(item.pinned);
    if (adminNoticeCancel) adminNoticeCancel.hidden = false;
    setNoticeError('');
    setAdminStatus(adminNoticeStatus, '수정할 내용을 고치고 저장을 누르면 바로 반영돼요.');
  }

  function startNoticeEdit(id) {
    var item = noticeStore.items.filter(function (n) { return n.id === id; })[0];
    if (!item) { showToast('공지를 찾지 못했어요.'); return; }
    if (adminPanel.hidden) openAdminPanel();
    if (adminPanel.hidden) return;   // 관리자 세션이 없으면 열리지 않음
    fillNoticeForm(item);
    if (adminNoticeCard) {
      adminNoticeCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
      window.setTimeout(function () { if (adminNoticeTitle) adminNoticeTitle.focus({ preventScroll: true }); }, 220);
    }
  }

  function renderAdminNotices() {
    if (!adminNotices) return;
    var items = sortedNotices();
    adminNotices.textContent = '';
    if (adminNoticesEmpty) adminNoticesEmpty.hidden = items.length > 0;
    items.forEach(function (item) {
      var row = document.createElement('article');
      row.className = 'admin-notice' + (item.pinned ? ' is-pinned' : '');
      row.dataset.noticeId = item.id;

      var head = document.createElement('div');
      head.className = 'admin-notice-head';
      var badge = document.createElement('span');
      badge.className = 'admin-notice-badge';
      badge.textContent = item.badge || '안내';
      var title = document.createElement('b');
      title.textContent = item.title;
      var date = document.createElement('time');
      date.textContent = (item.date || '') + (item.pinned ? ' · 고정' : '');
      head.appendChild(badge);
      head.appendChild(title);
      head.appendChild(date);

      var body = document.createElement('p');
      body.className = 'admin-notice-body';
      body.textContent = item.body;

      var actions = document.createElement('div');
      actions.className = 'admin-notice-actions';
      var edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'btn-outline btn-sm';
      edit.textContent = '수정';
      edit.addEventListener('click', function () { fillNoticeForm(item); });
      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn-text btn-sm';
      del.textContent = '삭제';
      del.addEventListener('click', function () { deleteNotice(item.id); });
      actions.appendChild(edit);
      actions.appendChild(del);

      row.appendChild(head);
      row.appendChild(body);
      row.appendChild(actions);
      adminNotices.appendChild(row);
    });
  }

  async function submitNotice(event) {
    if (event) event.preventDefault();
    setNoticeError('');
    var payload = {
      badge: String(adminNoticeBadge ? adminNoticeBadge.value : '').trim().slice(0, 8),
      date: String(adminNoticeDate ? adminNoticeDate.value : '').trim().slice(0, 16),
      title: String(adminNoticeTitle ? adminNoticeTitle.value : '').trim().slice(0, 80),
      body: String(adminNoticeBody ? adminNoticeBody.value : '').trim().slice(0, 2000),
      pinned: Boolean(adminNoticePinned && adminNoticePinned.checked)
    };
    if (!payload.title) { setNoticeError('공지 제목을 입력해 주세요.'); return; }
    if (!payload.body) { setNoticeError('공지 내용을 입력해 주세요.'); return; }
    if (!payload.date) payload.date = todayLabel();

    var editingId = noticeDraftId;
    if (adminNoticeSave) adminNoticeSave.disabled = true;
    setAdminStatus(adminNoticeStatus, '저장 중…');
    try {
      if (window.MosaicCloud && MosaicCloud.on) {
        if (editingId) await MosaicCloud.updateNotice(editingId, payload);
        else await MosaicCloud.createNotice(payload);
        var res = await MosaicCloud.notices();
        setNotices(res && res.notices);
      } else {
        /* 로컬 모드: 이 브라우저에만 저장 */
        if (editingId) {
          noticeStore.items = noticeStore.items.map(function (n) {
            return n.id === editingId ? normalizeNotice(Object.assign({}, n, payload)) : n;
          });
        } else {
          noticeStore.items.push(normalizeNotice(Object.assign({
            id: 'n_' + Date.now() + '_' + Math.random().toString(16).slice(2, 8), at: Date.now()
          }, payload)));
        }
        saveNotices();
        renderNoticeBoard();
        renderAdminNotices();
      }
      resetNoticeForm();
      setAdminStatus(adminNoticeStatus, editingId ? '공지를 수정했어요.' : '공지를 저장했어요.');
      showToast(editingId ? '공지를 수정했어요.' : '새 공지를 올렸어요.');
    } catch (err) {
      setNoticeError(err && err.message ? err.message : '공지를 저장하지 못했어요.');
      setAdminStatus(adminNoticeStatus, '');
    } finally {
      if (adminNoticeSave) adminNoticeSave.disabled = false;
    }
  }

  async function deleteNotice(id) {
    var item = noticeStore.items.filter(function (n) { return n.id === id; })[0];
    if (!item) return;
    if (!window.confirm('‘' + item.title + '’ 공지를 삭제할까요? 되돌릴 수 없어요.')) return;
    setAdminStatus(adminNoticeStatus, '삭제 중…');
    try {
      if (window.MosaicCloud && MosaicCloud.on) {
        await MosaicCloud.deleteNotice(id);
        var res = await MosaicCloud.notices();
        setNotices(res && res.notices);
      } else {
        noticeStore.items = noticeStore.items.filter(function (n) { return n.id !== id; });
        saveNotices();
        renderNoticeBoard();
        renderAdminNotices();
      }
      if (noticeDraftId === id) resetNoticeForm();
      setAdminStatus(adminNoticeStatus, '공지를 삭제했어요.');
      showToast('공지를 삭제했어요.');
    } catch (err) {
      setAdminStatus(adminNoticeStatus, err && err.message ? err.message : '삭제하지 못했어요.', true);
    }
  }

  function todayLabel() {
    var d = new Date();
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '.' + p(d.getMonth() + 1) + '.' + p(d.getDate());
  }


  function openAdminLogin() {
    if (!adminPanel.hidden) closeAdminPanel();
    adminId.value = '';
    adminPin.value = '';
    adminError.hidden = true;
    openModal(adminLoginModal, adminGoLogin || adminId);
  }

  function leaveAdminRoute() {
    if (window.location.hash === '#admin') {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }

  function closeAdminLogin() {
    closeModal(adminLoginModal);
    if (!adminAuthed && !hasAdminSession()) leaveAdminRoute();
  }

  function openAdminPanel() {
    // 로그인한 luce0723 계정만 관리자 페이지를 열 수 있습니다. (PIN 우회 없음)
    if (!hasAdminSession()) {
      adminAuthed = false;
      openAdminLogin();
      return;
    }
    adminAuthed = true;
    closeModal(adminLoginModal);
    adminPanel.hidden = false;
    adminTagDraft = settings.suggestTags.slice();
    renderAdminTags();
    renderAdminNotices();
    renderAdminPosts();
    renderAdminMembers();
    renderAdminInquiries();
    setAdminStatus(adminTagStatus, '');
    setAdminStatus(adminPostStatus, '');
    if (window.MosaicClassroom) MosaicClassroom.refresh();
    syncLock();
    adminClose.focus({ preventScroll: true });
  }

  function closeAdminPanel() {
    if (adminPanel.hidden) return;
    adminPanel.hidden = true;
    syncLock();
  }

  function leaveAdmin() {
    closeAdminPanel();
    closeModal(adminLoginModal);
    leaveAdminRoute();
  }

  function handleAdminRoute() {
    if (window.location.hash === '#admin') {
      if (hasAdminSession()) {
        adminAuthed = true;
        openAdminPanel();
      } else {
        adminAuthed = false;
        openAdminLogin();
      }
    } else if (!adminPanel.hidden) {
      closeAdminPanel();
    }
  }

  adminForm.addEventListener('submit', function (event) {
    event.preventDefault();
    // 예전 admin / PIN 2026 로그인 경로는 닫았습니다. luce0723 계정 세션만 인정합니다.
    adminError.textContent = '관리자 PIN 로그인은 사용하지 않아요. luce0723 계정으로 로그인해 주세요.';
    adminError.hidden = false;
    adminPin.value = '';
  });

  if (adminGoLogin) {
    adminGoLogin.addEventListener('click', function () {
      closeModal(adminLoginModal);
      openAuth('login');
    });
  }

  adminClose.addEventListener('click', leaveAdmin);
  adminLogout.addEventListener('click', function () {
    adminAuthed = false;
    leaveAdmin();
    showToast('관리자 페이지에서 나왔어요.');
  });
  window.addEventListener('hashchange', handleAdminRoute);

  // 예전 PIN 관리자 세션이 남아 있어도 권한이 되살아나지 않도록 시작할 때 지웁니다.
  try { window.localStorage.removeItem(LS_ADMIN_SESSION); } catch (err) {}

  /* 추천 태그 편집 */
  function renderAdminTags() {
    adminTagList.textContent = '';
    adminTagEmpty.hidden = adminTagDraft.length > 0;
    adminTagDraft.forEach(function (tag, i) {
      var row = document.createElement('div');
      row.className = 'admin-tagrow';

      var idx = document.createElement('span');
      idx.className = 'idx';
      idx.textContent = String(i + 1);

      var input = document.createElement('input');
      input.type = 'text';
      input.maxLength = 20;
      input.value = tag;
      input.setAttribute('aria-label', (i + 1) + '번째 추천 태그');
      input.addEventListener('input', function () { adminTagDraft[i] = input.value; });

      var up = document.createElement('button');
      up.type = 'button';
      up.className = 'admin-move';
      up.textContent = '↑';
      up.setAttribute('aria-label', '위로 이동');
      up.disabled = i === 0;
      up.addEventListener('click', function () { moveAdminTag(i, -1); });

      var down = document.createElement('button');
      down.type = 'button';
      down.className = 'admin-move';
      down.textContent = '↓';
      down.setAttribute('aria-label', '아래로 이동');
      down.disabled = i === adminTagDraft.length - 1;
      down.addEventListener('click', function () { moveAdminTag(i, 1); });

      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'admin-del';
      del.textContent = '×';
      del.setAttribute('aria-label', '추천 태그 삭제');
      del.addEventListener('click', function () {
        adminTagDraft.splice(i, 1);
        renderAdminTags();
      });

      row.appendChild(idx);
      row.appendChild(input);
      row.appendChild(up);
      row.appendChild(down);
      row.appendChild(del);
      adminTagList.appendChild(row);
    });
  }

  function moveAdminTag(from, delta) {
    var to = from + delta;
    if (to < 0 || to >= adminTagDraft.length) return;
    var swap = adminTagDraft[from];
    adminTagDraft[from] = adminTagDraft[to];
    adminTagDraft[to] = swap;
    renderAdminTags();
  }

  function addAdminTag(raw) {
    var tag = normalizeTag(raw);
    if (!tag) return;
    if (tag.length > 20) tag = tag.slice(0, 20);
    if (adminTagDraft.some(function (t) { return sameTag(t, tag); })) {
      setAdminStatus(adminTagStatus, '이미 있는 태그예요.', true);
      return;
    }
    if (adminTagDraft.length >= 20) {
      setAdminStatus(adminTagStatus, '추천 태그는 20개까지 저장할 수 있어요.', true);
      return;
    }
    adminTagDraft.push(tag);
    adminTagInput.value = '';
    renderAdminTags();
    setAdminStatus(adminTagStatus, '');
  }

  adminTagAdd.addEventListener('click', function () { addAdminTag(adminTagInput.value); });
  adminTagInput.addEventListener('keydown', function (event) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    addAdminTag(adminTagInput.value);
  });

  adminTagReset.addEventListener('click', function () {
    adminTagDraft = DEFAULT_SUGGEST_TAGS.slice();
    renderAdminTags();
    setAdminStatus(adminTagStatus, '기본값을 불러왔어요. 저장을 누르면 반영됩니다.');
  });

  adminTagSave.addEventListener('click', async function () {
    var cleaned = [];
    adminTagDraft.forEach(function (raw) {
      var tag = normalizeTag(raw);
      if (tag.length > 20) tag = tag.slice(0, 20);
      if (tag && !cleaned.some(function (t) { return sameTag(t, tag); })) cleaned.push(tag);
    });
    adminTagSave.disabled = true;
    setAdminStatus(adminTagStatus, '저장 중…');
    try {
      await persistSettings({ suggestTags: cleaned });
      adminTagDraft = settings.suggestTags.slice();
      renderAdminTags();
      renderSuggestTags();
      setAdminStatus(adminTagStatus, '저장했어요. 업로드 화면 추천 태그에 바로 반영됩니다.');
      showToast('추천 태그를 저장했어요.');
    } catch (err) {
      setAdminStatus(adminTagStatus, err && err.message ? err.message : '저장하지 못했어요.', true);
    } finally {
      adminTagSave.disabled = false;
    }
  });

  /* 공지사항 관리자 — 폼·버튼 연결 */
  if (adminNoticeForm) adminNoticeForm.addEventListener('submit', submitNotice);
  if (adminNoticeCancel) adminNoticeCancel.addEventListener('click', function () { resetNoticeForm(); });
  if (noticeAddBtn) {
    noticeAddBtn.addEventListener('click', function () {
      if (!isAdminAccount(MosaicAuth.currentUser())) return;
      if (adminPanel.hidden) openAdminPanel();
      if (adminPanel.hidden) return;
      resetNoticeForm();
      if (adminNoticeCard) adminNoticeCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
      window.setTimeout(function () { if (adminNoticeTitle) adminNoticeTitle.focus({ preventScroll: true }); }, 220);
    });
  }

  /* 예전 브라우저(local) 데이터 → 실서버 수동 이관 */
  if (adminMigrate) {
    adminMigrate.addEventListener('click', async function () {
      if (!window.MosaicMigration || !MosaicMigration.on) {
        setAdminStatus(adminMigrateStatus, '지금(로컬 모드)은 옮길 필요가 없어요.', true);
        return;
      }
      var me = MosaicAuth.currentUser();
      if (!me) {
        setAdminStatus(adminMigrateStatus, '로그인 후 다시 시도해 주세요.', true);
        return;
      }
      adminMigrate.disabled = true;
      setAdminStatus(adminMigrateStatus, '예전 자료를 확인하는 중…');
      try {
        var info = await MosaicMigration.summary(me.id);
        if (!info || (!info.postsTotal && !info.classroomSeats && !info.hasSettings && !info.exists)) {
          setAdminStatus(adminMigrateStatus,
            '이 브라우저에는 옮길 예전 자료가 없어요. (IndexedDB 0장 · localStorage 0장' +
            (info && info.idbError ? ' · IndexedDB 오류: ' + info.idbError : '') + ')');
          return;
        }
        try { window.localStorage.removeItem(MosaicMigration.flagKey); } catch (err) { /* 무시 */ }
        var report = await MosaicMigration.run(me, {
          force: true,
          onProgress: function (done, total) {
            setAdminStatus(adminMigrateStatus, '사진을 옮기는 중… ' + done + ' / ' + total);
          }
        });
        if (!report || !report.ok) {
          setAdminStatus(adminMigrateStatus, '이관하지 못했어요. 잠시 후 다시 시도해 주세요.', true);
          return;
        }
        setAdminStatus(adminMigrateStatus, migrationReportText(info, report), report.postsFailed > 0);
        await refreshPosts();
        await syncCloud();
        await loadUsersCache();
        renderAdminMembers();
        if (window.MosaicClassroom) MosaicClassroom.refreshFromServer();
        showToast(report.posts ? '예전 사진 ' + report.posts + '장을 옮겼어요!' : '예전 자료를 다시 확인했어요.');
      } catch (err) {
        setAdminStatus(adminMigrateStatus, (err && err.message) || '이관하지 못했어요.', true);
      } finally {
        adminMigrate.disabled = false;
      }
    });
  }

  /* 게시물 관리 */
  function renderAdminPosts() {
    adminPosts.textContent = '';
    adminSeedRestore.hidden = settings.hiddenSeeds.length === 0;
    adminPostsEmpty.hidden = posts.length > 0;

    posts.forEach(function (post) {
      var row = document.createElement('div');
      row.className = 'admin-post';

      var img = document.createElement('img');
      img.src = thumbSrc(post);
      img.alt = '';
      img.loading = 'lazy';

      var body = document.createElement('div');

      var meta = document.createElement('p');
      meta.className = 'admin-post-meta';
      var who = document.createElement('b');
      who.textContent = postNickname(post) + ' (' + postAccountId(post) + ')';
      meta.appendChild(who);
      var cat = document.createElement('span');
      cat.textContent = post.category ? categoryLabel(post.category) : '카테고리 없음';
      meta.appendChild(cat);
      var when = document.createElement('span');
      when.textContent = formatDate(post.createdAt);
      meta.appendChild(when);
      if (post.mediaType === 'video') {
        var kind = document.createElement('span');
        kind.className = 'badge-sample';
        kind.textContent = '동영상';
        meta.appendChild(kind);
      }
      if (post.seed) {
        var badge = document.createElement('span');
        badge.className = 'badge-sample';
        badge.textContent = '샘플';
        meta.appendChild(badge);
      }
      if (post.hidden) {
        var hiddenBadge = document.createElement('span');
        hiddenBadge.className = 'badge-sample badge-hidden';
        hiddenBadge.textContent = '숨김';
        meta.appendChild(hiddenBadge);
      }
      body.appendChild(meta);

      var line = document.createElement('div');
      line.className = 'admin-post-line';
      var input = document.createElement('input');
      input.type = 'text';
      input.value = (post.tags || []).map(function (t) { return '#' + t; }).join(' ');
      input.placeholder = '태그 (쉼표·스페이스로 구분)';
      input.setAttribute('aria-label', postNickname(post) + ' 사진 태그');

      var save = document.createElement('button');
      save.type = 'button';
      save.className = 'btn-outline btn-sm';
      save.textContent = '태그 저장';
      save.addEventListener('click', function () { saveAdminPostTags(post, input, save); });

      var dl = document.createElement('button');
      dl.type = 'button';
      dl.className = 'btn-text';
      dl.textContent = '다운로드';
      dl.addEventListener('click', function () { downloadPost(post); });

      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn-text btn-text-danger';
      del.textContent = '삭제';
      del.addEventListener('click', function () { deleteAdminPost(post); });

      line.appendChild(input);
      line.appendChild(save);
      line.appendChild(dl);
      if (!post.seed) {
        var vis = document.createElement('button');
        vis.type = 'button';
        vis.className = 'btn-text';
        vis.textContent = post.hidden ? '공개 전환' : '숨김 처리';
        vis.addEventListener('click', function () { toggleAdminVisibility(post); });
        line.appendChild(vis);
      }
      line.appendChild(del);
      body.appendChild(line);

      row.appendChild(img);
      row.appendChild(body);
      adminPosts.appendChild(row);
    });
  }

  async function saveAdminPostTags(post, input, button) {
    var tags = parseTagList(input.value).slice(0, 8);
    button.disabled = true;
    setAdminStatus(adminPostStatus, '저장 중…');
    try {
      if (post.seed) {
        var nextSeedTags = Object.assign({}, settings.seedTags);
        nextSeedTags[post.id] = tags;
        await persistSettings({ seedTags: nextSeedTags });
      } else {
        await MosaicStore.updatePost(post.id, { tags: tags });
      }
      await refreshPosts();
      renderAdminPosts();
      renderAdminMembers();
      refreshLightbox(post.id);
      setAdminStatus(adminPostStatus, '태그를 저장했어요. 갤러리에 바로 반영됩니다.');
    } catch (err) {
      setAdminStatus(adminPostStatus, err && err.message ? err.message : '저장하지 못했어요.', true);
    } finally {
      button.disabled = false;
    }
  }

  async function toggleAdminVisibility(post) {
    try {
      await MosaicStore.updatePost(post.id, { hidden: !post.hidden });
      await refreshPosts();
      renderAdminPosts();
      renderAdminMembers();
      refreshLightbox(post.id);
      setAdminStatus(adminPostStatus, post.hidden ? '공개로 전환했어요.' : '숨김 처리했어요. 내 갤러리에서만 보입니다.');
    } catch (err) {
      setAdminStatus(adminPostStatus, err && err.message ? err.message : '변경하지 못했어요.', true);
    }
  }

  async function deleteAdminPost(post) {    var ok = await askConfirm({
      title: post.seed ? '샘플 사진을 숨길까요?' : '사진을 삭제할까요?',
      body: post.seed
        ? '샘플 사진은 갤러리에서만 숨겨지고, 샘플 복원으로 되돌릴 수 있습니다.'
        : '삭제한 사진은 되돌릴 수 없어요.',
      ok: post.seed ? '숨기기' : '삭제'
    });
    if (!ok) return;

    setAdminStatus(adminPostStatus, '처리 중…');
    try {
      if (post.seed) {
        var hidden = settings.hiddenSeeds.slice();
        if (hidden.indexOf(post.id) === -1) hidden.push(post.id);
        await persistSettings({ hiddenSeeds: hidden });
      } else {
        await MosaicStore.deletePost(post.id);
        releasePostUrls(post.id);
      }
      await refreshPosts();
      if (lightboxPost && lightboxPost.id === post.id) closeLightbox();
      renderAdminPosts();
      renderAdminMembers();
      setAdminStatus(adminPostStatus, post.seed ? '샘플 사진을 숨겼어요.' : '사진을 삭제했어요.');
    } catch (err) {
      setAdminStatus(adminPostStatus, err && err.message ? err.message : '삭제하지 못했어요.', true);
    }
  }

  adminSeedRestore.addEventListener('click', async function () {
    try {
      await persistSettings({ hiddenSeeds: [] });
      await refreshPosts();
      renderAdminPosts();
      setAdminStatus(adminPostStatus, '샘플 사진을 모두 되돌렸어요.');
    } catch (err) {
      setAdminStatus(adminPostStatus, err && err.message ? err.message : '되돌리지 못했어요.', true);
    }
  });

  /* 회원별 관리 */
  async function renderAdminMembers() {
    adminMembers.textContent = '';
    var users = [];
    try {
      users = await MosaicAuth.listUsers();
    } catch (err) {
      users = [];
    }
    if (!Array.isArray(users)) users = [];

    var deleted = [];
    try { deleted = MosaicAuth.deletedUserIds() || []; } catch (err) { deleted = []; }

    adminMembersEmpty.hidden = users.length > 0;

    users.forEach(function (user) {
      var minePosts = posts.filter(function (post) { return post.userId === user.id; });
      var isDeleted = Boolean(user.deletedAt) || deleted.indexOf(user.id) !== -1;

      var row = document.createElement('div');
      row.className = 'admin-member';

      var avatar = document.createElement('span');
      avatar.className = 'avatar avatar-sm';
      paintAvatar(avatar, user.avatar || '', user.displayId);

      var copy = document.createElement('div');
      copy.className = 'admin-member-copy';
      var name = document.createElement('p');
      name.className = 'admin-member-name';
      var strong = document.createElement('b');
      strong.textContent = user.displayId;
      var acc = document.createElement('span');
      acc.className = 'admin-member-id';
      acc.textContent = ' (' + user.id + ')';
      name.appendChild(strong);
      name.appendChild(acc);

      var suspended = Number(user.suspendedUntil) > Date.now();
      var meta = document.createElement('p');
      meta.className = 'admin-member-meta';
      var state = document.createElement('span');
      state.className = 'admin-state' + ((isDeleted || user.banned || suspended) ? ' is-deleted' : '');
      state.textContent = user.banned
        ? '영구 강퇴'
        : suspended
          ? '정지 ~ ' + formatDate(user.suspendedUntil)
          : isDeleted ? '탈퇴유예' : '정상';
      var roleTag = document.createElement('span');
      roleTag.className = 'admin-state';
      roleTag.textContent = user.role === 'admin' ? '관리자' : '회원';
      var count = document.createElement('span');
      count.textContent = '게시물 ' + minePosts.length + '건';
      var joined = document.createElement('span');
      joined.className = 'admin-member-joined';
      var joinedAt = formatJoinDate(user.createdAt);
      joined.textContent = '가입 ' + (joinedAt || '-');
      if (joinedAt) joined.title = '가입 일시 (한국 시간) ' + joinedAt;
      meta.appendChild(state);
      meta.appendChild(roleTag);
      meta.appendChild(joined);
      meta.appendChild(count);
      copy.appendChild(name);
      copy.appendChild(meta);

      var dl = document.createElement('button');
      dl.type = 'button';
      dl.className = 'btn-outline btn-sm';
      dl.textContent = '전체 다운로드';
      dl.addEventListener('click', function () {
        if (!minePosts.length) {
          setAdminStatus(adminPostStatus, '이 회원이 올린 게시물이 없어 다운로드할 파일이 없습니다.');
          return;
        }
        downloadPostsZip(minePosts, user.displayId + '_' + user.id);
      });

      var actions = document.createElement('div');
      actions.className = 'admin-member-actions';
      actions.appendChild(dl);

      var me = MosaicAuth.currentUser();
      var canSanction = Boolean(me && user.id !== me.id && user.role !== 'admin');

      if (canSanction) {
        var openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'btn-outline btn-sm';
        openBtn.textContent = '제재';
        actions.appendChild(openBtn);

        var panel = document.createElement('div');
        panel.className = 'admin-sanction';
        panel.hidden = true;

        var banBtn = document.createElement('button');
        banBtn.type = 'button';
        banBtn.className = 'btn-outline btn-sm' + (user.banned ? '' : ' btn-danger-outline');
        banBtn.textContent = user.banned ? '강퇴 해제' : '영구 강퇴';
        banBtn.addEventListener('click', async function () {
          if (!user.banned) {
            var ok = await askConfirm({
              title: '회원을 영구 강퇴할까요?',
              body: user.displayId + ' (@' + user.id + ') 님은 로그인·재가입·교실 이용이 막히고 게시물과 댓글이 숨겨집니다.',
              ok: '영구 강퇴'
            });
            if (!ok) return;
          }
          try {
            await MosaicAuth.setBanned(user.id, !user.banned);
            if (!user.banned && window.MosaicClassroom) MosaicClassroom.releaseUser(user.id);
            await loadUsersCache();
            if (window.MosaicClassroom) MosaicClassroom.syncUsers();
            renderAdminMembers();
            renderFeed(true);
            setAdminStatus(adminPostStatus, user.banned ? '강퇴를 해제했어요.' : '회원을 영구 강퇴했어요.');
          } catch (err) {
            setAdminStatus(adminPostStatus, err && err.message ? err.message : '처리하지 못했어요.', true);
          }
        });
        panel.appendChild(banBtn);

        var days = document.createElement('input');
        days.type = 'number';
        days.min = '1';
        days.max = '365';
        days.value = '7';
        days.className = 'admin-days';
        days.setAttribute('aria-label', '정지 일수');
        panel.appendChild(days);

        [1, 7, 30, 365].forEach(function (n) {
          var quick = document.createElement('button');
          quick.type = 'button';
          quick.className = 'admin-quick';
          quick.textContent = n + '일';
          quick.addEventListener('click', function () { days.value = String(n); });
          panel.appendChild(quick);
        });

        var apply = document.createElement('button');
        apply.type = 'button';
        apply.className = 'btn-primary btn-sm';
        apply.textContent = '정지 적용';
        apply.addEventListener('click', async function () {
          var span = Math.floor(Number(days.value));
          if (!(span >= 1 && span <= 365)) {
            setAdminStatus(adminPostStatus, '정지 일수는 1일부터 365일까지 입력해 주세요.', true);
            return;
          }
          try {
            await MosaicAuth.setSuspended(user.id, span);
            if (window.MosaicClassroom) MosaicClassroom.releaseUser(user.id);
            await loadUsersCache();
            renderAdminMembers();
            renderFeed(true);
            setAdminStatus(adminPostStatus, user.displayId + ' 님을 ' + span + '일 정지했어요.');
          } catch (err) {
            setAdminStatus(adminPostStatus, err && err.message ? err.message : '정지하지 못했어요.', true);
          }
        });
        panel.appendChild(apply);

        if (suspended) {
          var lift = document.createElement('button');
          lift.type = 'button';
          lift.className = 'btn-outline btn-sm';
          lift.textContent = '정지 해제';
          lift.addEventListener('click', async function () {
            try {
              await MosaicAuth.setSuspended(user.id, 0);
              await loadUsersCache();
              if (window.MosaicClassroom) MosaicClassroom.syncUsers();
              renderAdminMembers();
              setAdminStatus(adminPostStatus, '정지를 해제했어요.');
            } catch (err) {
              setAdminStatus(adminPostStatus, err && err.message ? err.message : '해제하지 못했어요.', true);
            }
          });
          panel.appendChild(lift);
        }

        openBtn.addEventListener('click', function () { panel.hidden = !panel.hidden; });

        row.appendChild(avatar);
        row.appendChild(copy);
        row.appendChild(actions);
        row.appendChild(panel);
      } else {
        row.appendChild(avatar);
        row.appendChild(copy);
        row.appendChild(actions);
      }
      adminMembers.appendChild(row);
    });
  }

  /* --------------------------------------------------------------- events */
  fab.addEventListener('click', openUpload);
  $('#emptyUpload').addEventListener('click', openUpload);
  if (inquiryBtn) inquiryBtn.addEventListener('click', openInquiry);
  if (inquiryForm) inquiryForm.addEventListener('submit', submitInquiry);
  moreBtn.addEventListener('click', loadMore);

  catbar.addEventListener('click', function (event) {
    var tab = event.target.closest('.cat-tab');
    if (!tab) return;
    if (tab.dataset.cat === 'notice') { setNoticeMode(true); return; }
    if (tab.dataset.cat === 'classroom') { setClassroomMode(true); return; }
    if (noticeMode) setNoticeMode(false, { scroll: false });
    if (classroomMode) setClassroomMode(false, { scroll: false });
    if (tab.dataset.cat === 'best') { toggleBest(); return; }
    setActiveCategory(tab.dataset.cat);
  });

  tagOptionsBtn.addEventListener('click', function () {
    renderTagPools();
    updateTagStatus();
    openModal(tagModal, tagReset);
  });

  tagClear.addEventListener('click', function () { clearTagPrefs(); });
  emptyClear.addEventListener('click', function () { clearTagPrefs(); });
  tagReset.addEventListener('click', function () { clearTagPrefs(); });

  tagModal.addEventListener('click', function (event) {
    var chip = event.target.closest('.tag-chip');
    if (!chip) return;
    toggleTagPref(chip.dataset.kind, chip.dataset.tag);
  });

  var brandLink = document.querySelector('.brand');
  if (brandLink) {
    brandLink.addEventListener('click', function (event) {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
      event.preventDefault();
      backToAllGallery();
    });
  }

  var feedObserver = null;

  function setupFeedObserver() {
    if (feedObserver || !('IntersectionObserver' in window)) return;
    feedObserver = new IntersectionObserver(function (entries) {
      if (entries.some(function (entry) { return entry.isIntersecting; })) {
        loadMore();
      }
    }, { rootMargin: '300px 0px' });
    feedObserver.observe(sentinel);
  }

  /* ----------------------------------------------------------------- boot */
  function boot() {
    loadTagPrefs();
    loadPeopleStores();
    loadInquiries();
    loadNotices();
    renderNoticeBoard();
    updateTagStatus();
    updateCatTabs();
    renderHeader();
    renderSuggestTags();
    renderMineHeader();
    renderUserHeader();

    MosaicStore.init()
      .catch(function () { /* 저장소 초기화 실패 시에도 사진 목록은 시도 */ })
      .then(function () { return loadSettings(); })
      .then(function () { return healLocalAvatar(); })
      .then(function () { return maybeMigrateOnBoot(); })
      .then(function () { return syncCloud(); })
      .then(loadUsersCache)
      .then(function () { renderSuggestTags(); })
      .then(refreshPosts)
      .catch(refreshPosts)
      .then(function () {
        renderHeader();
        applyDefaultCategory(MosaicAuth.currentUser());
        if (window.MosaicClassroom) MosaicClassroom.syncUsers();
        // 첫 배치가 화면에 자리 잡은 뒤에 관찰을 시작해야
        // 초기 레이아웃 때문에 다음 배치가 저절로 당겨지지 않습니다.
        window.setTimeout(setupFeedObserver, 400);
      });

    // 7일이 지난 탈퇴 계정 정리
    MosaicAuth.purgeExpired()
      .then(function (ids) {
        if (ids && ids.length) return refreshPosts();
        return null;
      })
      .catch(function () { /* 무시 */ });

    handleAdminRoute();
  }

  // 테스트/디버깅용 (앱 동작에는 영향 없음)
  window.MosaicApp = {
    reload: refreshPosts,
    state: function () {
      return {
        total: posts.length,
        rendered: renderedCount,
        category: activeCategory,
        mine: viewMine,
        mineTab: mineTab,
        best: bestMode,
        user: viewUserKey,
        admin: !adminPanel.hidden
      };
    },
    openLightbox: openLightbox,
    closeLightbox: closeLightbox,
    setCategory: setActiveCategory,
    setMediaFilter: setMediaFilter,
    openMine: openMineGallery,
    openUser: openUserGallery,
    openUsers: openUsersModal,
    openLikers: openLikers,
    toggleBest: toggleBest,
    backToAll: backToAllGallery,
    like: function (id) {
      var post = posts.filter(function (p) { return p.id === id; })[0];
      return post ? toggleLike(post) : null;
    },
    likeCount: function (id) {
      var post = posts.filter(function (p) { return p.id === id; })[0];
      return post ? likeCount(post) : null;
    },
    openAdmin: function () { window.location.hash = '#admin'; handleAdminRoute(); },
    openClassroom: function () { setClassroomMode(true); },
    exitClassroom: function () { setClassroomMode(false); },
    openAuth: openAuth,
    toast: showToast,
    ownerInfo: ownerInfo,
    linkUrl: linkUrl,
    isSaved: isSaved,
    toggleSave: toggleSave,
    savedIds: savedList,
    commentsOf: function (id) {
      var post = posts.filter(function (p) { return p.id === id; })[0];
      return post ? commentsOf(post) : [];
    },
    state: function () {
      return {
        total: posts.length,
        rendered: renderedCount,
        category: activeCategory,
        mine: viewMine,
        mineTab: mineTab,
        best: bestMode,
        user: viewUserKey,
        admin: !adminPanel.hidden,
        classroom: classroomMode
      };
    },
    settings: function () { return settings; }
  };

  boot();
})();
