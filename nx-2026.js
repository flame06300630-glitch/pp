/* 나츠리스튜디오 V33 — 유입 세분화 · 카카오 공유 · 인터랙티브 지도 (2026-12-12)
   · 모든 이벤트에 source_category(ai_search / organic_search / sns / direct / referral)를 자동 부착
   · 카카오 JS키 43e01aa5…: 카카오톡 공유, 실패 시 Web Share → 링크 복사 폴백
   · 네이버 지도 Client ID p2mjhkm3hw → 실패 시 카카오맵 → 실패 시 OpenStreetMap (도메인 미등록 대비)
   · 키는 공개용 JavaScript 키(도메인 제한)뿐이며 비밀 값은 담지 않는다. */
(function () {
  'use strict';

  var NAVER_ID = 'p2mjhkm3hw';
  var KAKAO_KEY = '43e01aa55d51de044fc3aa45513be9d7';
  var LAT = 37.5832579, LNG = 127.0436471;
  var NAME = '나츠리스튜디오';
  var ADDR = '서울 동대문구 약령시로 123 한국약국 건물 3층';
  var BASE = location.href.split('#')[0];

  /* ── 1. 유입 분류 ─────────────────────────────────────── */
  var AI_HOSTS = ['chatgpt.com', 'chat.openai.com', 'perplexity.ai', 'claude.ai', 'gemini.google.com',
    'bard.google.com', 'copilot.microsoft.com', 'poe.com', 'you.com', 'deepseek.com', 'grok.com',
    'meta.ai', 'kimi.com', 'chat.mistral.ai', 'labs.perplexity.ai', 'bing.com/chat', 'search.brave.com'];
  var SEARCH_HOSTS = ['google.', 'naver.', 'daum.', 'bing.', 'yahoo.', 'zum.com', 'nate.com', 'yandex.',
    'baidu.com', 'ecosia.org', 'duckduckgo.com', 'rakuten.co.jp', 'search.yahoo.co.jp'];
  var SNS_HOSTS = ['instagram.', 'l.instagram.', 'facebook.', 'm.facebook.', 'fb.com', 't.co', 'x.com',
    'twitter.com', 'threads.net', 'youtube.', 'youtu.be', 'pinterest.', 'linkedin.', 'band.us',
    'cafe.daum.net', 'blog.naver.com', 'm.blog.naver.com', 'tiktok.com', 'reddit.com', 'xiaohongshu.com'];

  function hostOf(url) {
    try { return new URL(url).hostname.toLowerCase(); } catch (e) { return ''; }
  }
  function matchAny(host, list) {
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      if (p.indexOf('/') >= 0 ? (host + '/chat').indexOf(p) >= 0 : host.indexOf(p) >= 0) return p;
    }
    return '';
  }
  function classify(ref, utm) {
    var h = hostOf(ref || '');
    var own = hostOf(BASE);
    var u = (utm || '').toLowerCase();
    if (matchAny(h, AI_HOSTS) || /ai|chatgpt|llm/.test(u) && u.indexOf('utm') < 0) return { cat: 'ai_search', host: h };
    if (matchAny(h, SEARCH_HOSTS)) return { cat: 'organic_search', host: h };
    if (matchAny(h, SNS_HOSTS)) return { cat: 'sns', host: h };
    if (h && own && h === own) return { cat: 'direct', host: h };
    if (h) return { cat: 'referral', host: h };
    return { cat: 'direct', host: '' };
  }

  var qs = {};
  try { (location.search || '').replace(/^\?/, '').split('&').forEach(function (kv) {
    if (!kv) return; var a = kv.split('='); qs[decodeURIComponent(a[0])] = decodeURIComponent((a[1] || '').replace(/\+/g, ' '));
  }); } catch (e) { }
  var utmSource = qs.utm_source || '';
  var utmMedium = qs.utm_medium || '';
  var nowCls = classify(document.referrer || '', utmSource);

  var STORE = 'nx_src_v1';
  var first = null;
  try { first = sessionStorage.getItem(STORE); } catch (e) { }
  var isFirst = !first;
  if (isFirst) {
    try {
      sessionStorage.setItem(STORE, JSON.stringify({
        cat: nowCls.cat, host: nowCls.host, utm: utmSource, at: Date.now(),
        ref: (document.referrer || '').slice(0, 300)
      }));
    } catch (e) { }
  }
  var entry = nowCls;
  if (!isFirst) { try { entry = JSON.parse(first); } catch (e) { } }
  window.NX_SRC = nowCls.cat;
  window.NX_ENTRY_SRC = entry.cat || nowCls.cat;
  window.NX_CLASSIFY = classify;

  /* gtag 래퍼 — 모든 이벤트에 유입 분류를 붙인다 */
  (function () {
    var g = window.gtag;
    if (typeof g !== 'function') return;
    window.gtag = function () {
      var args = Array.prototype.slice.call(arguments);
      if (args[0] === 'event') {
        var p = args[2] || {};
        if (p.source_category == null) p.source_category = window.NX_SRC;
        if (p.entry_category == null) p.entry_category = window.NX_ENTRY_SRC;
        args[2] = p;
      }
      return g.apply(window, args);
    };
  })();

  function sendTraffic() {
    try {
      if (typeof window.gtag !== 'function') return;
      window.gtag('event', 'traffic_source_detail', {
        source_category: nowCls.cat,
        referrer_host: nowCls.host || '(none)',
        utm_source: utmSource || '(none)',
        utm_medium: utmMedium || '(none)',
        landing_view: (location.hash || '#home').replace('#', ''),
        entry_category: window.NX_ENTRY_SRC,
        is_first_touch: isFirst
      });
      if (isFirst) {
        window.gtag('event', 'first_visit_source', {
          source_category: nowCls.cat,
          referrer_host: nowCls.host || '(none)',
          utm_source: utmSource || '(none)'
        });
      }
      window.gtag('set', { user_properties: { nx_source_category: window.NX_ENTRY_SRC } });
    } catch (e) { }
  }
  if (document.readyState === 'complete' || document.readyState === 'interactive') setTimeout(sendTraffic, 0);
  else document.addEventListener('DOMContentLoaded', sendTraffic);

  /* ── 2. 토스트 ────────────────────────────────────────── */
  function toast(msg) {
    var t = document.getElementById('nxToast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'nxToast'; t.className = 'nx-toast';
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { t.classList.remove('on'); }, 3000);
  }
  window.nxToast = toast;

  /* ── 3. 공유 ──────────────────────────────────────────── */
  function assetPath(file) {
    var p = location.pathname.replace(/[^/]*$/, '');
    return location.origin + p + 'assets/' + file;
  }
  function copyText(txt) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt);
        return true;
      }
    } catch (e) { }
    try {
      var ta = document.createElement('textarea');
      ta.value = txt; ta.setAttribute('readonly', '');
      ta.style.position = 'fixed'; ta.style.top = '-1000px';
      document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); document.body.removeChild(ta);
      return true;
    } catch (e) { return false; }
  }
  function track(name, p) { try { if (typeof window.gtag === 'function') window.gtag('event', name, p || {}); } catch (e) { } }

  function doShare(o) {
    var kakao = window.Kakao || window.kakao;
    if (kakao && kakao.init) {
      try { if (!kakao.isInitialized()) kakao.init(KAKAO_KEY); } catch (e) { }
    }
    if (kakao && kakao.Share) {
      try {
        kakao.Share.sendDefault({
          objectType: 'feed',
          content: {
            title: o.title,
            description: o.desc,
            imageUrl: o.image,
            link: { mobileWebUrl: o.url, webUrl: o.url }
          },
          buttons: [
            { title: '실시간 스케쥴 보기', link: { mobileWebUrl: BASE + '#sched', webUrl: BASE + '#sched' } },
            { title: '나츠리스튜디오 둘러보기', link: { mobileWebUrl: BASE + '#home', webUrl: BASE + '#home' } }
          ],
          installTalk: true
        });
        track('share_click', { label: 'kakao', target: o.tag || 'site' });
        return;
      } catch (e) { /* 도메인 미등록·차단 → 폴백 */ }
    } else {
      toast('카카오 공유를 준비 중입니다 — 링크 복사로도 보낼 수 있어요');
    }
    if (navigator.share) {
      navigator.share({ title: o.title, text: o.desc, url: o.url }).then(function () {
        track('share_click', { label: 'web_share', target: o.tag || 'site' });
      }).catch(function () { });
      return;
    }
    if (copyText(o.url)) { toast('공유 링크를 복사했습니다 — 카카오톡에 붙여넣기 하세요'); track('share_click', { label: 'copy', target: o.tag || 'site' }); }
    else toast('주소창의 주소를 복사해 공유해 주세요');
  }

  function initKakao() {
    if (window.Kakao && window.Kakao.init) {
      try { if (!window.Kakao.isInitialized()) window.Kakao.init(KAKAO_KEY); } catch (e) { }
      return true;
    }
    return false;
  }
  (function pollKakao(n) {
    if (initKakao() || n <= 0) return;
    setTimeout(function () { pollKakao(n - 1); }, 700);
  })(8);
  window.addEventListener('load', initKakao);
  ['pointerdown', 'keydown', 'touchstart'].forEach(function (ev) {
    document.addEventListener(ev, function once() {
      initKakao();
      document.removeEventListener(ev, once);
    }, { once: true, passive: true });
  });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) initKakao(); });

  function sheet(html) {
    var old = document.getElementById('nxShareSheet');
    if (old) old.parentNode.removeChild(old);
    var d = document.createElement('div');
    d.id = 'nxShareSheet';
    d.className = 'nx-sheet';
    d.innerHTML = '<div class="nx-sheet-in"><div class="nx-sheet-hd">공유하기<button type="button" class="nx-sheet-x" aria-label="닫기">✕</button></div>' + html + '</div>';
    document.body.appendChild(d);
    d.addEventListener('click', function (e) {
      if (e.target === d || (e.target.className || '').indexOf('nx-sheet-x') >= 0) d.parentNode.removeChild(d);
    });
    return d;
  }
  function shareSheet(o) {
    var hasShare = !!navigator.share;
    var d = sheet(
      '<button type="button" class="nx-sheet-b k" data-k="kakao">💬 카카오톡으로 보내기</button>' +
      '<button type="button" class="nx-sheet-b" data-k="copy">🔗 링크 복사</button>' +
      (hasShare ? '<button type="button" class="nx-sheet-b" data-k="apps">📤 다른 앱으로 공유</button>' : '') +
      '<div class="nx-sheet-n">' + (o.tag === 'package' ? '이 패키지' : '나츠리스튜디오') + ' 페이지를 친구에게 보냅니다.</div>'
    );
    d.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-k]') : null;
      if (!b) return;
      var k = b.getAttribute('data-k');
      if (k === 'kakao') { doShare(o); d.parentNode.removeChild(d); return; }
      if (k === 'copy') { if (copyText(o.url)) toast('링크를 복사했습니다 — 카카오톡에 붙여넣기 하세요'); d.parentNode.removeChild(d); return; }
      if (k === 'apps') { try { navigator.share({ title: o.title, text: o.desc, url: o.url }); } catch (er) { } d.parentNode.removeChild(d); }
    });
  }

  window.nxShareSite = function () {
    shareSheet({
      tag: 'site',
      title: '나츠리스튜디오 — 청량리 11개 컨셉 포토존 · 24시간 프라이빗 스튜디오',
      desc: '3인 2시간 대관 80,000원 · 후리소데 1벌 포함 160,000원 · 화보 21종 105,000원부터',
      url: BASE + '#home',
      image: assetPath('12147e4832a9.webp')
    });
  };

  var NX_PKG_TITLE = {
    '뷰': '나츠리스튜디오', 'PAGE': ''
  };
  window.nxShareCurrent = function () {
    var box = null;
    var list = document.querySelectorAll('.pdetail');
    for (var i = 0; i < list.length; i++) { if (!list[i].hidden) { box = list[i]; break; } }
    var id = box ? (box.id || '').replace(/^pd-/, '') : '';
    var name = '', price = '';
    if (box) {
      var h = box.querySelector('h1,h2,h3,.pd-title');
      if (h) name = (h.textContent || '').replace(/\s+/g, ' ').trim();
      var pr = box.querySelector('.pd-price-line,.rc-price-line,.pd-price');
      if (pr) price = (pr.textContent || '').replace(/\s+/g, ' ').trim();
    }
    if (!name) { window.nxShareSite(); return; }
    shareSheet({
      tag: 'package',
      title: '나츠리스튜디오 · ' + name,
      desc: (price ? price + ' · ' : '') + '청량리 11개 컨셉 포토존 단독 · 24시간 연중무휴',
      url: BASE + (id ? '#pkg-' + id : '#list'),
      image: assetPath('12147e4832a9.webp')
    });
  };

  window.nxCopyAddr = function () {
    if (copyText(ADDR)) { toast('주소를 복사했습니다 — ' + ADDR); track('addr_copy', { label: 'loc' }); }
    else toast(ADDR);
  };

  /* ── 4. 지도 ──────────────────────────────────────────── */
  var mapState = { engine: '', map: null };
  function setMapNote(eng) {
    var n = document.getElementById('nxMapNote');
    if (n) n.textContent = '지도: ' + eng + ' · 지도를 움직이거나 확대해 주변을 확인할 수 있습니다 · ' + ADDR;
  }
  function osmFallback(box) {
    var d = 0.0035;
    var bbox = [LNG - d, LAT - d, LNG + d, LAT + d].join(',');
    box.innerHTML = '<iframe title="' + NAME + ' 위치 — OpenStreetMap" src="https://www.openstreetmap.org/export/embed.html?bbox=' +
      encodeURIComponent(bbox) + '&layer=mapnik&marker=' + LAT + '%2C' + LNG +
      '" style="width:100%;height:100%;border:0" loading="lazy"></iframe>';
    mapState.engine = 'osm';
    setMapNote('OpenStreetMap(무료 대체 지도)');
  }
  function tryNaver(box, next) {
    function build() {
      try {
        var map = new naver.maps.Map(box, {
          center: new naver.maps.LatLng(LAT, LNG), zoom: 17,
          zoomControl: true, scaleControl: true, mapDataControl: false,
          zoomControlOptions: { position: naver.maps.Position.TOP_RIGHT }
        });
        var mk = new naver.maps.Marker({ position: new naver.maps.LatLng(LAT, LNG), map: map, title: NAME });
        var iw = new naver.maps.InfoWindow({
          content: '<div style="padding:8px 10px;font-size:12px;line-height:1.5;color:#201E1C"><b>' + NAME +
            '</b><br>' + ADDR + '</div>'
        });
        iw.open(map, mk);
        mapState.map = map; mapState.engine = 'naver';
        setMapNote('네이버 지도');
        setTimeout(function () {
          var txt = (box.innerText || box.textContent || '');
          if (/인증|Unauthorized|authentication|API 키/i.test(txt)) next();
        }, 1500);
        return true;
      } catch (e) { return false; }
    }
    if (window.naver && window.naver.maps && window.naver.maps.Map) { if (!build()) next(); return; }
    var s = document.createElement('script');
    var settled = false;
    s.src = 'https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=' + NAVER_ID + '&submodules=geocoder';
    s.async = true;
    s.onload = function () {
      if (settled) return; settled = true;
      if (!(window.naver && window.naver.maps && window.naver.maps.Map)) return next();
      if (!build()) next();
    };
    s.onerror = function () { if (settled) return; settled = true; next(); };
    document.head.appendChild(s);
    setTimeout(function () {
      if (settled) return; settled = true;
      if (window.naver && window.naver.maps && window.naver.maps.Map) { if (!build()) next(); }
      else next();
    }, 4500);
  }
  function tryKakaoMap(box, next) {
    function build() {
      try {
        var center = new kakao.maps.LatLng(LAT, LNG);
        var map = new kakao.maps.Map(box, { center: center, level: 3 });
        var mk = new kakao.maps.Marker({ position: center, map: map });
        var iw = new kakao.maps.InfoWindow({
          content: '<div style="padding:6px 9px;font-size:12px;line-height:1.5;color:#201E1C"><b>' + NAME + '</b><br>' + ADDR + '</div>'
        });
        iw.open(map, mk);
        mapState.map = map; mapState.engine = 'kakao';
        setMapNote('카카오맵');
        return true;
      } catch (e) { return false; }
    }
    if (window.kakao && window.kakao.maps && window.kakao.maps.load) {
      window.kakao.maps.load(function () { if (!build()) next(); });
      return;
    }
    var s = document.createElement('script');
    var settled = false;
    s.src = 'https://dapi.kakao.com/v2/maps/sdk.js?appkey=' + KAKAO_KEY + '&autoload=false&libraries=services';
    s.async = true;
    s.onload = function () {
      if (settled) return; settled = true;
      if (!(window.kakao && window.kakao.maps && window.kakao.maps.load)) return next();
      window.kakao.maps.load(function () { if (!build()) next(); });
    };
    s.onerror = function () { if (settled) return; settled = true; next(); };
    document.head.appendChild(s);
    setTimeout(function () { if (!settled) { settled = true; if (!mapState.engine) next(); } }, 4500);
  }
  function initMap() {
    var box = document.getElementById('nxMap');
    if (!box || box.getAttribute('data-ready') === '1') return;
    box.setAttribute('data-ready', '1');
    tryNaver(box, function () {
      tryKakaoMap(box, function () { osmFallback(box); });
    });
  }
  window.nxInitMap = initMap;

  function watchMap() {
    var box = document.getElementById('nxMap');
    if (!box) return;
    if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(function (es) {
        es.forEach(function (e) { if (e.isIntersecting) { initMap(); io.disconnect(); } });
      }, { rootMargin: '300px' });
      io.observe(box);
    } else {
      initMap();
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watchMap);
  else watchMap();

  window.addEventListener('resize', function () {
    try {
      if (mapState.engine === 'naver' && mapState.map && window.naver) naver.maps.Event.trigger(mapState.map, 'resize');
      if (mapState.engine === 'kakao' && mapState.map && window.kakao) mapState.map.relayout();
    } catch (e) { }
  });

  /* ── 5. 빠른 답 → 페이지 이동 칩 ─────────────────────── */
  var NAV = [
    { re: /후리소데|유카타|퓨전 ?기모노|게다|의상 ?대여/, label: '의상 대여', act: "rentGo('cloth')" },
    { re: /귀멸|시노부|카나에|나키메|네즈코|젠이츠|탄지로|기유|카나오/, label: '귀멸의 칼날 의상', act: "rentGo('kimetsu')" },
    { re: /한복/, label: '한복 화보', act: "goFilter('ko')" },
    { re: /왕홍|중국/, label: '왕홍 화보', act: "goFilter('zh')" },
    { re: /헤메|헤어|메이크업/, label: '헤어 & 메이크업', act: "go('makeup')" },
    { re: /주차|파킹|입실|퇴실|위치|오시는길|청량리|약령시로/, label: '위치 & 주차', act: "go('loc')" },
    { re: /환불|취소|변경/, label: '예약·환불 규정', act: "go('book')" },
    { re: /공간|대관|렌탈|스튜디오 이용/, label: '공간 안내', act: "go('space')" },
    { re: /스케쥴|빈 ?시간|예약/, label: '실시간 스케쥴', act: "go('sched')" },
    { re: /작가|촬영대행/, label: '촬영대행', act: "go('agency')" },
    { re: /소품|배경지|조명|지붕|인형/, label: '공간·소품 안내', act: "go('space')" },
    { re: /패키지|화보/, label: '화보 패키지 21종', act: "goFilter('all')" }
  ];
  window.nxNavChips = function (html, pkgId) {
    var text = String(html || '').replace(/<[^>]+>/g, ' ');
    var out = [], seen = {};
    if (pkgId && window.NQ_PKGS) {
      for (var i = 0; i < window.NQ_PKGS.length; i++) {
        if (window.NQ_PKGS[i].id === pkgId) {
          out.push('<button type="button" class="nq-link k2" onclick="window.nqPkgGo(\'' + pkgId + '\')">' +
            esc(window.NQ_PKGS[i].name) + ' 상세 보기 →</button>');
          seen['pkg'] = 1;
        }
      }
    }
    /* 답변 안에 등장하는 패키지 이름 → 상세 이동 */
    if (window.NQ_PKGS) {
      for (var k = 0; k < window.NQ_PKGS.length; k++) {
        var p = window.NQ_PKGS[k];
        if (p.id === pkgId) continue;
        if (out.length > 6) break;
        if (text.indexOf(p.name.replace(/\s/g, ' ')) >= 0) {
          out.push('<button type="button" class="nq-link k2" onclick="window.nqPkgGo(\'' + p.id + '\')">' +
            esc(p.name) + ' →</button>');
        }
      }
    }
    NAV.forEach(function (n) {
      if (out.length > 8) return;
      if (n.re.test(text) && !seen[n.label]) {
        seen[n.label] = 1;
        out.push('<button type="button" class="nq-link nav" onclick="window.nxGo(\'' + n.act + '\')">' + n.label + ' →</button>');
      }
    });
    return out.join('');
  };
  function esc(s) { return String(s).replace(/[<>&"]/g, function (c) { return { '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]; }); }
  /* 404.html 이 넘겨 준 대여 탭(후리소데/귀멸) 이어받기 */
  try {
    var rt = sessionStorage.getItem('nx_rent_tab');
    if (rt) {
      sessionStorage.removeItem('nx_rent_tab');
      if ((location.hash || '').indexOf('rent') >= 0) {
        setTimeout(function () { try { if (window.rentGo) window.rentGo(rt); } catch (e) { } }, 160);
      }
    }
  } catch (e) { }

  /* ── 6. FAQ 인덱싱 (사이트 FAQ 28문항을 빠른 답이 그대로 답한다) ── */
  function stripQ(s) { return String(s || '').replace(/^Q\s*\d+[.)]\s*/, '').replace(/[▾▼]/g, ' ').replace(/\s+/g, ' ').trim(); }
  var FAQ = null;
  function buildFAQ() {
    if (FAQ) return FAQ;
    FAQ = [];
    var rows = document.querySelectorAll('#v-faq .faq-row, .faq-row');
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var qEl = row.querySelector('button, summary, .faq-q') || row;
      var aEl = row.querySelector('.faq-a, .faq-answer, .acc-body');
      var qTxt = stripQ(qEl.textContent || '');
      var noMatch = (qEl.textContent || '').match(/Q\s*(\d+)/);
      var aTxt = aEl ? (aEl.textContent || '') : '';
      if (!qTxt) continue;
      /* 질문 버튼 안에 답이 붙어 있는 구조면 ▾ 뒤를 답으로 자른다 */
      var m2 = qTxt.match(/^([\s\S]*?)\s*[▾▼]\s*([\s\S]*)$/);
      if (!aTxt && m2) { qTxt = m2[1].trim(); aTxt = m2[2]; }
      aTxt = String(aTxt).replace(/[▾▼]/g, ' ').replace(/\s+/g, ' ').trim();
      FAQ.push({ n: noMatch ? parseInt(noMatch[1], 10) : (i + 1), q: qTxt, rawQ: qTxt, a: aTxt });
    }
    return FAQ;
  }
  function tokens(t) {
    return String(t || '').toLowerCase().replace(/[^0-9a-z가-힣\s]/g, ' ').split(/\s+/).filter(function (w) { return w.length >= 2; });
  }
  window.nxFAQCount = function () { return buildFAQ().length; };
  window.nxFAQFind = function (q) {
    var list = buildFAQ();
    if (!list.length) return null;
    var tq = tokens(q);
    if (!tq.length) return null;
    var best = null, bestScore = 0;
    list.forEach(function (f) {
      var hay = (f.q + ' ' + f.a).toLowerCase();
      var score = 0;
      tq.forEach(function (w) { if (hay.indexOf(w) >= 0) score += (f.q.toLowerCase().indexOf(w) >= 0 ? 2 : 1); });
      if (score > bestScore) { bestScore = score; best = f; }
    });
    if (!best || bestScore < 2) return null;
    return { q: best.q, a: best.a, n: best.n, score: bestScore };
  };

  /* ── 7. prices.json 반영 (관리자에서 저장한 가격이 있으면 계산기에 적용) ── */
  (function () {
    var url = (function () { var p = location.pathname.replace(/[^/]*$/, ''); return location.origin + p + 'prices.json'; })();
    if (!/^https?:/.test(url)) return;
    fetch(url, { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !j.packages) return;
      var changed = 0;
      var PKD = window.PKD, NQ = window.NQ_PKGS;
      Object.keys(j.packages).forEach(function (id) {
        var o = j.packages[id] || {};
        try {
          if (PKD && PKD[id]) {
            var p = PKD[id];
            if (typeof o.hair === 'number') p.hair = o.hair;
            if (typeof o.maxp === 'number') p.maxp = o.maxp;
            (o.variants || []).forEach(function (ov, i) {
              var v = p.variants[i]; if (!v) return;
              ['full', 'nohair', 'p2full', 'p2nohair'].forEach(function (k) {
                if (typeof ov[k] === 'number' || ov[k] === null) v[k] = ov[k];
              });
              if (ov.label) v.label = ov.label;
            });
            changed++;
          }
          if (NQ) {
            for (var i = 0; i < NQ.length; i++) {
              if (NQ[i].id !== id) continue;
              if (typeof o.hair === 'number') NQ[i].hair = o.hair;
              if (typeof o.maxp === 'number') NQ[i].maxp = o.maxp;
              (o.variants || []).forEach(function (ov, k) {
                var nv = NQ[i].variants[k]; if (!nv) return;
                ['full', 'nohair', 'p2full', 'p2nohair'].forEach(function (key) {
                  if (typeof ov[key] === 'number' || ov[key] === null) nv[key] = ov[key];
                });
              });
            }
          }
        } catch (e) { }
      });
      if (!changed) return;
      try { Object.keys(window.PKD || {}).forEach(function (pid) { if (window.pdcRender) window.pdcRender(pid); }); } catch (e) { }
      try { if (window.nxCalc) window.nxCalc(); } catch (e) { }
    }).catch(function () { });
  })();

  /* ── 12. 실방문자 집계 (1st-party 비콘) ───────────────────
     Google 애널리틱스·서치콘솔과 별개로, 사람 방문만 세는 자체 집계.
     익명 랜덤 ID(브라우저·세션)만 보내고 이름·전화·위치·쿠키·IP는 보내지 않는다.
     봇·크롤러·자동화(navigator.webdriver)는 서버가 걸러 낸다. */
  (function () {
    try {
      if (/^\/(_4qfvmvqtx|admin)/.test(location.pathname)) return;
      if (navigator.doNotTrack === '1') return;

      var VK = 'nx_vid_v1', SK = 'nx_sid_v1';
      function rid(n) {
        var a = 'abcdefghijkmnpqrstuvwxyz23456789', s = '';
        try {
          var b = new Uint8Array(n);
          (window.crypto || window.msCrypto).getRandomValues(b);
          for (var i = 0; i < n; i++) s += a[b[i] % a.length];
        } catch (e) {
          for (var j = 0; j < n; j++) s += a[Math.floor(Math.random() * a.length)];
        }
        return s;
      }

      var vid = '';
      try { vid = localStorage.getItem(VK) || ''; } catch (e) { }
      if (!/^[a-z0-9]{16,40}$/.test(vid)) {
        vid = rid(22);
        try { localStorage.setItem(VK, vid); } catch (e) { }
      }

      var sid = '';
      try {
        var o = JSON.parse(sessionStorage.getItem(SK) || '{}');
        if (o && o.s && Date.now() - o.t < 30 * 60 * 1000) sid = o.s;
      } catch (e) { }
      if (!/^[a-z0-9]{16,40}$/.test(sid)) sid = rid(22);
      function touch() {
        try { sessionStorage.setItem(SK, JSON.stringify({ s: sid, t: Date.now() })); } catch (e) { }
      }
      touch();

      function utms() {
        var q = {};
        try { q = new URLSearchParams(location.search); } catch (e) { }
        return { s: q.get('utm_source') || '', m: q.get('utm_medium') || '', c: q.get('utm_campaign') || '', t: q.get('utm_term') || '' };
      }
      var u = utms();
      var ref = document.referrer || '';
      function payload() {
        return JSON.stringify({
          v: vid, s: sid,
          p: (location.pathname + (location.hash || '')).slice(0, 300),
          r: ref.slice(0, 500),
          u: u,
          wd: navigator.webdriver ? 1 : 0,
          w: (window.screen && screen.width) || 0,
          l: location.href.slice(0, 500)
        });
      }

      function send() {
        touch();
        var body = payload();
        try {
          if (navigator.sendBeacon) {
            var ok = navigator.sendBeacon('/api/visit', new Blob([body], { type: 'application/json' }));
            if (ok) return;
          }
        } catch (e) { }
        try {
          fetch('/api/visit', {
            method: 'POST', body: body, keepalive: true, credentials: 'omit',
            headers: { 'content-type': 'application/json' }
          }).catch(function () { });
        } catch (e) { }
      }
      window.nxVisit = send;

      var fired = false;
      function first() { if (fired) return; fired = true; send(); }
      if (document.readyState === 'complete') setTimeout(first, 700);
      else window.addEventListener('load', function () { setTimeout(first, 700); });
      window.addEventListener('hashchange', function () { setTimeout(send, 60); });
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') touch();
      });
    } catch (e) { }
  })();

  window.nxGo = function (act) {
    try {
      if (window.nqClose) window.nqClose();
      /* eslint-disable no-new-func */
      (new Function(act))();
    } catch (e) { }
  };
})();
