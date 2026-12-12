/* 나츠리스튜디오 — 문구·사진·영상 CMS 런타임 (v31 /admin)
   기본 HTML 문구는 그대로 두고, content.json 의 값이 '기본값과 다를 때만' 화면에 반영한다.
   · 텍스트: textContent (innerHTML 사용 금지) — **굵게**, 줄바꿈만 안전하게 지원
   · 링크: https/http/tel/mailto/#/상대경로만 허용
   · 사진/영상: 기존 DOM 노드를 재사용·재배열하고, 새 항목만 복제 생성
*/
(function () {
  'use strict';
  var API = '/api/content';
  var STATIC = 'content.json';
  var VIDEO_EXT = /\.(mp4|webm|ogv)(\?|#|$)/i;

  function qa(sel, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(sel));
  }
  function isSafeUrl(u) {
    if (!u) return false;
    u = String(u).trim();
    if (/^(javascript|data|vbscript):/i.test(u)) return false;
    if (/^\/\//.test(u)) return false;
    return /^(https?:\/\/|tel:|mailto:|#|\/|\.\/|[A-Za-z0-9_-][^:\s]*\/|assets\/)/i.test(u);
  }
  function setText(el, v, orig) {
    if (v == null) return;
    v = String(v);
    if (v === orig) return;
    if (!/[*\n]/.test(v)) { el.textContent = v; return; }
    el.textContent = '';
    v.split('\n').forEach(function (line, i) {
      if (i) el.appendChild(document.createElement('br'));
      line.split('**').forEach(function (p, j) {
        if (!p) return;
        if (j % 2 === 1) {
          var b = document.createElement('strong');
          b.textContent = p;
          el.appendChild(b);
        } else {
          el.appendChild(document.createTextNode(p));
        }
      });
    });
  }

  /* ── 사진·영상 갤러리 ───────────────────────────────── */
  function itemsOf(c) {
    var out = [];
    var imgs = qa('img', c);
    imgs.forEach(function (im) {
      var n = im;
      while (n.parentElement && n.parentElement !== c) n = n.parentElement;
      if (out.indexOf(n) < 0) out.push(n);
    });
    if (!out.length) {
      qa('[data-v]', c).forEach(function (n) { if (out.indexOf(n) < 0) out.push(n); });
    }
    return out;
  }
  function srcOf(node) {
    var im = node.tagName === 'IMG' ? node : node.querySelector('img');
    if (!im) return '';
    var s = im.getAttribute('src') || '';
    return s.replace(/^https?:\/\/[^\/]+/i, '');
  }
  function norm(s) {
    return String(s || '').replace(/^https?:\/\/[^\/]+/i, '').replace(/^\.\//, '').replace(/[?#].*$/, '');
  }
  function videoNode(item) {
    ensureStyle();
    var wrap = document.createElement('div');
    wrap.className = 'mg-v';
    var url = item.src || '';
    var yt = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/);
    var ig = url.match(/instagram\.com\/(?:reel|p|tv)\/([A-Za-z0-9_-]+)/);
    if (yt) {
      var f = document.createElement('iframe');
      f.src = 'https://www.youtube-nocookie.com/embed/' + yt[1] + '?rel=0&playsinline=1';
      f.loading = 'lazy';
      f.allow = 'accelerometer; encrypted-media; gyroscope; picture-in-picture; fullscreen';
      f.setAttribute('allowfullscreen', '');
      f.title = item.title || '영상';
      wrap.appendChild(f);
    } else if (ig) {
      var g = document.createElement('iframe');
      g.src = 'https://www.instagram.com/' + (url.indexOf('/reel/') > -1 ? 'reel' : 'p') + '/' + ig[1] + '/embed/';
      g.loading = 'lazy';
      g.setAttribute('allowfullscreen', '');
      g.title = item.title || '영상';
      wrap.appendChild(g);
    } else if (VIDEO_EXT.test(url) || /^assets\//.test(norm(url))) {
      var v = document.createElement('video');
      v.src = url;
      v.controls = true;
      v.muted = true;
      v.loop = true;
      v.autoplay = true;
      v.playsInline = true;
      v.setAttribute('playsinline', '');
      v.setAttribute('preload', 'metadata');
      v.draggable = false;
      wrap.appendChild(v);
    } else {
      return null;
    }
    if (item.title) {
      var cap = document.createElement('div');
      cap.className = 'mg-v-cap';
      cap.textContent = item.title;
      wrap.appendChild(cap);
    }
    return wrap;
  }
  // 숨긴 사진은 라이트박스 목록([data-g])에서도 빠지게 한다
  function hideG(n) {
    var g = n.getAttribute('data-g');
    if (g) { n.setAttribute('data-g-off', g); n.removeAttribute('data-g'); }
  }
  function reShow(n) {
    var g = n.getAttribute('data-g-off');
    if (g) { n.setAttribute('data-g', g); n.removeAttribute('data-g-off'); }
  }
  var protoCache = {};
  var styleDone = false;
  function ensureStyle() {
    if (styleDone) return;
    styleDone = true;
    var s = document.createElement('style');
    s.textContent = '.mg-v{position:relative;width:100%;aspect-ratio:9/16;overflow:hidden;background:#000;border-radius:2px}' +
      '.mg-v video,.mg-v iframe{position:absolute;inset:0;width:100%;height:100%;border:0;object-fit:cover;display:block}' +
      '.mg-v-cap{position:absolute;left:0;right:0;bottom:0;padding:6px 8px;font-size:11px;line-height:1.3;color:#fff;background:linear-gradient(transparent,rgba(0,0,0,.62))}' +
      '.mg-videos{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:10px;margin-top:10px}' +
      '.ph-grid .mg-v{aspect-ratio:3/4;height:100%}';
    (document.head || document.documentElement).appendChild(s);
  }
  function applyGallery(c, items) {
    if (!Array.isArray(items)) return;
    var nodes = itemsOf(c);
    /* 2026-12-12 수정 — 같은 사진이 2~3번씩 중복 노출되던 원인
       ① 사진 1장 = 노드 1개로 비교(행/묶음 감싸개 때문에 개수가 어긋나면 재구성하지 않는다)
       ② HTML에 이미 같은 순서로 들어 있으면 아무것도 하지 않는다(중복 복제 방지) */
    var hasVideo = items.some(function (i) { return i && i.type === 'video'; });
    if (!hasVideo) {
      var imgs = qa('img', c);
      var wantAll = items.filter(function (i) { return i && i.type !== 'video'; }).map(function (i) { return norm(i.src); });
      var nowAll = imgs.map(function (im) { return norm(im.getAttribute('src')); });
      if (nowAll.join('|') === wantAll.join('|')) return;
      var multi = nodes.some(function (n) { return n.querySelectorAll && n.querySelectorAll('img').length > 1; });
      if (multi) return; /* 한 칸에 사진이 여러 장인 모자이크(포트폴리오·촬영대행)는 건드리지 않는다 */
      var wantOnly = wantAll;
      if (nodes.map(function (n) { return norm(srcOf(n)); }).length !== wantOnly.length) return;
    }
    if (!items.length) { nodes.forEach(function (n) { n.hidden = true; n.style.display = 'none'; hideG(n); }); return; }
    var want = items.filter(function (i) { return i && i.type !== 'video'; }).map(function (i) { return norm(i.src); });
    var now = nodes.map(srcOf).map(norm);
    if (now.join('|') === want.join('|')) return;
    if (now.length !== want.length) return;

    var bySrc = {};
    nodes.forEach(function (n) {
      var k = norm(srcOf(n));
      if (k && !bySrc[k]) bySrc[k] = n;
    });
    var proto = nodes[0] || null;
    if (proto) protoCache[c.getAttribute('data-gal')] = proto.cloneNode(true);
    var finalNodes = [];
    var used = {};
    items.forEach(function (it) {
      var key = norm(it.src);
      if (it.type === 'video') {
        var vn = videoNode(it);
        if (vn) finalNodes.push(vn);
        return;
      }
      var n = bySrc[key];
      if (n && !used[key]) {
        used[key] = 1;
        var im = n.tagName === 'IMG' ? n : n.querySelector('img');
        if (im) {
          if (it.alt) im.setAttribute('alt', it.alt);
          im.setAttribute('draggable', 'false');
        }
        n.hidden = false;
        n.style.display = '';
        reShow(n);
        finalNodes.push(n);
        return;
      }
      var p = protoCache[c.getAttribute('data-gal')];
      if (!p) return;
      var cl = p.cloneNode(true);
      // 복제 카드에 원본의 구역 번호·이름·클릭 대상이 따라오면 다른 존으로 잘못 표기되므로 지운다
      if (cl.removeAttribute) cl.removeAttribute('onclick');
      var staleCap = cl.querySelector ? cl.querySelector('.vz-cap, .zc-meta') : null;
      if (staleCap) staleCap.style.display = 'none';
      var cim = cl.tagName === 'IMG' ? cl : cl.querySelector('img');
      if (!cim) return;
      cim.setAttribute('src', it.src);
      cim.setAttribute('alt', it.alt || '');
      cim.setAttribute('loading', 'lazy');
      cim.setAttribute('decoding', 'async');
      cim.setAttribute('draggable', 'false');
      cim.removeAttribute('srcset');
      cim.removeAttribute('sizes');
      if (cl.tagName !== 'IMG') {
        var pv = cl.querySelector('video');
        if (pv) pv.parentNode.removeChild(pv);
      }
      cl.hidden = false;
      cl.style.display = '';
      reShow(cl);
      finalNodes.push(cl);
    });
    if (!finalNodes.length) return;
    // 위치 고정용 마커: 첫 사진 자리에 넣고 그 앞으로 차례대로 배치한다(다른 형제 요소는 건드리지 않음)
    var marker = document.createComment('mg');
    var first = nodes[0];
    if (first && first.parentNode) first.parentNode.insertBefore(marker, first);
    else c.appendChild(marker);
    finalNodes.forEach(function (n) {
      if (n.parentNode !== marker.parentNode) marker.parentNode.insertBefore(n, marker);
      else marker.parentNode.insertBefore(n, marker);
    });
    marker.parentNode.removeChild(marker);
    nodes.forEach(function (n) {
      if (finalNodes.indexOf(n) < 0) { n.hidden = true; n.style.display = 'none'; hideG(n); }
    });
  }

  /* ── 적용 ──────────────────────────────────────────── */
  function apply(content) {
    if (!content) return;
    if (content.meta) {
      if (content.meta.title && content.meta.title !== document.title) document.title = content.meta.title;
      var md = document.querySelector('meta[name="description"]');
      if (md && content.meta.description && content.meta.description !== md.getAttribute('content')) {
        md.setAttribute('content', content.meta.description);
      }
    }
    if (content.text) {
      Object.keys(content.text).forEach(function (k) {
        var el = document.querySelector('[data-cms="' + k + '"]');
        if (!el) return;
        if (el.__cmsO === undefined) el.__cmsO = el.textContent;
        setText(el, content.text[k], el.__cmsO);
      });
    }
    if (content.links) {
      Object.keys(content.links).forEach(function (k) {
        var v = String(content.links[k] || '').trim();
        var a = document.querySelector('[data-cms-href="' + k + '"]');
        if (a) {
          if (a.__cmsO === undefined) a.__cmsO = a.getAttribute('href') || '';
          if (v && isSafeUrl(v) && v !== a.__cmsO) a.setAttribute('href', v);
          return;
        }
        var b = document.querySelector('[data-cms-link="' + k + '"]');
        if (b) {
          if (b.__cmsO === undefined) b.__cmsO = '';
          b.__cmsL = (v && isSafeUrl(v)) ? v : '';
        }
      });
    }
    if (content.galleries) {
      Object.keys(content.galleries).forEach(function (k) {
        var c = document.querySelector('[data-gal="' + k + '"]');
        if (!c) return;
        var g = content.galleries[k];
        try { applyGallery(c, g && g.items); } catch (e) {}
      });
    }
    if (content.videos && content.videos.items && content.videos.items.length) {
      renderVideoSection(content.videos);
    }
  }

  /* 추가 영상 섹션 — 영상이 등록됐을 때만 홈에 나타난다(기본 상태 무영향) */
  function renderVideoSection(v) {
    var home = document.getElementById('v-home');
    if (!home) return;
    var sec = document.getElementById('sec-videos');
    if (!sec) {
      sec = document.createElement('section');
      sec.id = 'sec-videos';
      sec.className = 'sec-pad';
      var head = document.createElement('div');
      head.className = 'eyebrow';
      head.textContent = 'VIDEO';
      var h2 = document.createElement('h2');
      h2.className = 'sec-serif';
      h2.style.marginBottom = '10px';
      h2.textContent = v.title || '영상';
      var grid = document.createElement('div');
      grid.className = 'mg-videos';
      sec.appendChild(head);
      sec.appendChild(h2);
      sec.appendChild(grid);
      var ig = home.querySelector(".ig-sec");
      if (ig && ig.parentNode) ig.parentNode.insertBefore(sec, ig.nextSibling);
      else home.appendChild(sec);
    }
    var grid = sec.querySelector('.mg-videos');
    if (!grid) return;
    grid.textContent = '';
    (v.items || []).forEach(function (it) {
      var n = videoNode(it);
      if (n) grid.appendChild(n);
    });
  }

  /* 링크 오버라이드 (버튼형 CTA) */
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest ? e.target.closest('[data-cms-link]') : null;
    if (!t || !t.__cmsL) return;
    e.preventDefault();
    e.stopPropagation();
    if (/^https?:/i.test(t.__cmsL)) window.open(t.__cmsL, '_blank', 'noopener');
    else window.location.href = t.__cmsL;
  }, true);

  function looksLikeContent(o) {
    return o && (o.text || o.galleries || o.links);
  }
  function load() {
    try {
      fetch(API, { cache: 'no-store', credentials: 'same-origin' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (j) {
          if (j && j.content && looksLikeContent(j.content)) return j.content;
          throw 0;
        })
        .catch(function () {
          return fetch(STATIC + '?v=' + Date.now(), { cache: 'no-store' })
            .then(function (r) { return r.ok ? r.json() : null; })
            .catch(function () { return null; });
        })
        .then(function (c) { if (looksLikeContent(c)) apply(c); })
        .catch(function () {});
    } catch (e) {}
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', load);
  else load();
})();
