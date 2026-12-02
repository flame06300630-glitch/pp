/* 청량아지트 홈페이지 v2 — 탭 · 사진 · 앵커 이동 · 언어 전환 (절제된 모션)
   · 모든 a[href^="#"] 는 JS로 직접 스크롤 (file:// · 앱 내장 WebView에서도 동작)
   · 미리보기 단일 파일에서는 언어를 페이지 이동 없이 즉시 전환 */
(function () {
  "use strict";

  var doc = document;
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var PV = window.__CYAZIT_PREVIEW || null;
  doc.documentElement.classList.add("js");

  function each(list, fn) { Array.prototype.forEach.call(list || [], fn); }
  function currentY() {
    return window.pageYOffset || doc.documentElement.scrollTop || doc.body.scrollTop || 0;
  }
  function headerOffset() {
    var h = doc.getElementById("siteHeader");
    if (!h) return 0;
    var cs = window.getComputedStyle(h);
    if (cs.position !== "sticky" && cs.position !== "fixed") return 0;
    return Math.round(h.getBoundingClientRect().height);
  }
  /* 상단 고정 헤더의 실제 높이를 --hdr-h 에 반영 — 섹션 scroll-margin-top·앵커 오프셋이 이 값을 쓴다 */
  function syncHeaderVar() {
    var h = doc.getElementById("siteHeader");
    if (!h) return;
    var hh = Math.round(h.getBoundingClientRect().height);
    if (hh > 0) doc.documentElement.style.setProperty("--hdr-h", hh + "px");
  }
  syncHeaderVar();
  window.addEventListener("resize", syncHeaderVar);
  window.addEventListener("orientationchange", syncHeaderVar);
  if (doc.fonts && doc.fonts.ready && doc.fonts.ready.then) {
    doc.fonts.ready.then(syncHeaderVar).catch(function () {});
  }
  var animId = null;
  function scrollInstantly(top) {
    top = Math.max(0, Math.round(top));
    var html = doc.documentElement, body = doc.body;
    var prev = html.style.scrollBehavior;
    html.style.scrollBehavior = "auto";   /* CSS smooth가 즉시 이동을 방해하지 않게 */
    try { window.scrollTo(0, top); } catch (e) {}
    html.scrollTop = top;
    if (body) body.scrollTop = top;
    html.style.scrollBehavior = prev;
  }
  function stopAnim() { if (animId) { cancelAnimationFrame(animId); animId = null; } }
  function jump(top) {
    top = Math.max(0, Math.round(top));
    stopAnim();
    if (reduced) { scrollInstantly(top); return; }
    var start = currentY(), dist = top - start;
    var dur = Math.min(420, Math.max(180, Math.abs(dist) * 0.05));
    var t0 = null;
    function step(ts) {
      if (t0 === null) t0 = ts;
      var p = Math.min(1, (ts - t0) / dur);
      var e = 1 - Math.pow(1 - p, 3);
      scrollInstantly(start + dist * e);
      if (p < 1) animId = requestAnimationFrame(step);
      else { scrollInstantly(top); animId = null; }
    }
    animId = requestAnimationFrame(step);
  }
  function targetTop(el) {
    if (!el) return 0;
    return el.getBoundingClientRect().top + currentY() - headerOffset() - 6;
  }
  function goAnchor(hash) {
    var id = String(hash || "").replace(/^#/, "");
    if (id) { try { id = decodeURIComponent(id); } catch (e) {} }
    var el = id ? doc.getElementById(id) : null;
    var top = el ? targetTop(el) : 0;
    if (el) {
      if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
      try { el.focus({ preventScroll: true }); } catch (e) { try { el.focus(); } catch (e2) {} }
    }
    jump(top);
    /* 스무스 스크롤이 막힌 WebView를 위한 보정 — 사용자가 직접 만지면 취소 */
    var cancelled = false;
    var cancel = function () { cancelled = true; };
    ["touchstart", "wheel", "keydown"].forEach(function (t) {
      window.addEventListener(t, cancel, { passive: true, once: true });
    });
    setTimeout(function () {
      if (cancelled) return;
      var now = el ? targetTop(el) : 0;
      if (Math.abs(currentY() - now) > 8) { jump(now); }
    }, 560);
    setTimeout(function () {
      if (cancelled) return;
      var now = el ? targetTop(el) : 0;
      if (Math.abs(currentY() - now) > 8) { scrollInstantly(now); }
    }, 1250);
    try { history.replaceState(null, "", "#" + id); } catch (e) {}
    return el;
  }

  /* ── 언어 전환 ── */
  function switchLang(code) {
    if (PV && typeof window.__cyazitLang === "function") {
      window.__cyazitLang(code);
      return true;
    }
    return false;
  }
  function langCodeFromHref(href) {
    if (PV && typeof window.__cyazitLangFromHref === "function") return window.__cyazitLangFromHref(href);
    return null;
  }
  function toast(msg) {
    var box = doc.getElementById("cyToast");
    if (!box) {
      box = doc.createElement("div");
      box.id = "cyToast";
      box.setAttribute("role", "status");
      box.style.cssText = "position:fixed;left:50%;bottom:96px;transform:translateX(-50%);z-index:9999;" +
        "background:#0B5D4B;color:#fff;padding:11px 16px;border-radius:12px;font-size:13px;line-height:1.45;" +
        "max-width:88vw;box-shadow:0 8px 24px rgba(0,0,0,.22);opacity:0;transition:opacity .2s ease;text-align:center";
      doc.body.appendChild(box);
    }
    box.textContent = msg;
    box.style.opacity = "1";
    clearTimeout(box.__t);
    box.__t = setTimeout(function () { box.style.opacity = "0"; }, 2600);
  }
  window.__cyazitToast = toast;

  /* 사용자가 직접 스크롤하면 진행 중인 이동 애니메이션 중단 */
  window.addEventListener("touchstart", function () { stopAnim(); }, { passive: true });
  window.addEventListener("wheel", function () { stopAnim(); }, { passive: true });

  /* ── 앵커·내부 링크 클릭 (문서 단위 위임 — 본문이 바뀌어도 유지) ── */
  doc.addEventListener("click", function (e) {
    var a = e.target && e.target.closest ? e.target.closest("a") : null;
    if (!a) return;
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (a.target && a.target !== "" && a.target !== "_self") return;
    var href = a.getAttribute("href");
    if (!href) return;

    if (href.charAt(0) === "#") {
      e.preventDefault();
      goAnchor(href === "#" ? "" : href);
      return;
    }
    if (!PV) return;
    var code = langCodeFromHref(href);
    if (code) { e.preventDefault(); switchLang(code); return; }
    if (href === "/" || href === "index.html" || href === "./") {
      e.preventDefault(); goAnchor(""); return;
    }
    if (/^\/?[\w\-]+\.html(\?|#|$)/.test(href)) {
      e.preventDefault();
      var map = (PV.subpages || {});
      var key = "/" + href.replace(/^\/+/, "").split(/[?#]/)[0];
      var sec = map[key];
      if (sec) goAnchor(sec);
      else toast(PV.notice || "이 페이지는 실제 사이트(cyazit.kr)에서 열립니다.");
    }
  }, false);

  /* ══════════════ 화면·글자·사진 무단 복제 방지 (2026-12-02 대표님 지시) ══════════════
     우클릭 메뉴(이미지 다른 이름으로 저장) · 드래그 · 긁어서 복사 · 개발자도구/소스보기
     단축키를 막습니다. 방문자에게 보이는 것과 검색엔진이 읽는 HTML·JSON-LD·메타태그는
     전혀 바뀌지 않으므로 SEO·AEO/GEO 수집에는 영향이 없습니다.
     입력칸(input·textarea·select)과 .allow-copy(전화·주소) 안에서는 그대로 동작합니다. */
  var COPY_OK_SEL = "input, textarea, select, option, [contenteditable='true'], .allow-copy, .copy-form";
  function copyAllowed(t) {
    if (!t) return false;
    if (t.nodeType === 3) t = t.parentNode;        /* 텍스트 노드 → 요소 */
    if (!t || !t.closest) return false;
    return !!t.closest(COPY_OK_SEL);
  }
  function isDevShortcut(e) {
    var k = String(e.key || "").toLowerCase();
    var cmd = e.ctrlKey || e.metaKey;
    if (k === "f12") return true;                                  /* 개발자도구 */
    if (cmd && e.shiftKey && (k === "i" || k === "j" || k === "c")) return true; /* Ctrl·Cmd+Shift+I/J/C */
    if (cmd && e.altKey && (k === "i" || k === "j" || k === "u")) return true;   /* Cmd+Opt+I/J/U */
    if (cmd && !e.shiftKey && !e.altKey && (k === "u" || k === "s")) return true; /* 소스보기·저장 */
    return false;
  }
  function block(ev) {
    if (copyAllowed(ev.target)) return;
    ev.preventDefault();
    if (ev.stopPropagation) ev.stopPropagation();
  }
  function initGuard() {
    if (doc.documentElement.getAttribute("data-guard") === "1") return;
    doc.documentElement.setAttribute("data-guard", "1");
    doc.addEventListener("contextmenu", block, true);   /* 우클릭 메뉴 */
    doc.addEventListener("selectstart", block, true);   /* 드래그로 긁기 시작 */
    doc.addEventListener("dragstart", block, true);     /* 사진·글자 끌기 */
    doc.addEventListener("copy", block, true);          /* Ctrl+C·복사 메뉴 */
    doc.addEventListener("cut", block, true);
    doc.addEventListener("keydown", function (e) {
      if (e.defaultPrevented) return;
      if (isDevShortcut(e)) { e.preventDefault(); e.stopPropagation(); }
    }, true);
  }
  initGuard();

  /* ── 페이지 초기화(본문 교체 후 다시 호출됨) ── */
  var docBound = false;
  function init() {
    initGuard();
    syncHeaderVar();
    /* 미리보기: 인라인 자산(data URI) 연결 */
    var assets = window.__ASSETS;
    if (assets) {
      each(doc.querySelectorAll("img[data-asset]"), function (im) {
        var k = im.getAttribute("data-asset");
        if (assets[k]) im.src = assets[k];
      });
    }

    /* 스크롤 리빌 */
    var targets = doc.querySelectorAll(".reveal");
    if (!reduced && "IntersectionObserver" in window) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (en.isIntersecting) { en.target.classList.add("in"); io.unobserve(en.target); }
        });
      }, { rootMargin: "0px 0px 140px 0px", threshold: 0.01 });
      each(targets, function (el) { io.observe(el); });
    } else {
      each(targets, function (el) { el.classList.add("in"); });
    }

    /* 탭 (강의·회의 3탭) */
    var tabs = [].slice.call(doc.querySelectorAll('.tab[role="tab"]'));
    function select(i) {
      tabs.forEach(function (t, j) {
        var on = i === j;
        t.setAttribute("aria-selected", on ? "true" : "false");
        var panel = doc.getElementById(t.getAttribute("aria-controls"));
        if (panel) panel.hidden = !on;
      });
    }
    tabs.forEach(function (t, i) {
      t.addEventListener("click", function () { select(i); });
      t.addEventListener("keydown", function (e) {
        var next = null;
        if (e.key === "ArrowRight") next = (i + 1) % tabs.length;
        if (e.key === "ArrowLeft") next = (i - 1 + tabs.length) % tabs.length;
        if (next !== null) { e.preventDefault(); tabs[next].focus(); select(next); }
      });
    });

    /* 사진 필터 + '전체 공간사진 더 보기' (추천 38장 밖 55장은 처음엔 접어 둠) */
    var grid = doc.getElementById("galGrid");
    var items = grid ? [].slice.call(grid.querySelectorAll(".gal-item")) : [];
    var moreBtn = doc.getElementById("galMore");
    var moreN = doc.getElementById("galMoreN");
    var moreWrap = moreBtn ? moreBtn.parentNode : null;
    var galExpanded = false;
    var galFilter = "all";
    function gatedLeft(f) {
      return items.filter(function (it) {
        return it.hasAttribute("data-more") && (f === "all" || it.getAttribute("data-cat") === f);
      }).length;
    }
    function applyGal(f) {
      galFilter = f;
      items.forEach(function (it) {
        var okCat = (f === "all" || it.getAttribute("data-cat") === f);
        var okGate = galExpanded || !it.hasAttribute("data-more");
        it.hidden = !(okCat && okGate);
      });
      if (moreBtn) {
        var left = galExpanded ? 0 : gatedLeft(f);
        moreBtn.hidden = left === 0;
        if (moreWrap) moreWrap.hidden = left === 0;
        if (moreN) moreN.textContent = "+" + left;
      }
    }
    each(doc.querySelectorAll(".gal-btn"), function (btn) {
      btn.addEventListener("click", function () {
        each(doc.querySelectorAll(".gal-btn"), function (b) { b.setAttribute("aria-pressed", "false"); });
        btn.setAttribute("aria-pressed", "true");
        applyGal(btn.getAttribute("data-filter"));
      });
    });
    if (moreBtn) {
      moreBtn.addEventListener("click", function () {
        galExpanded = true;
        moreBtn.setAttribute("aria-expanded", "true");
        applyGal(galFilter);
      });
    }

    /* 라이트박스 */
    var box = doc.getElementById("lightbox");
    var lbImg = doc.getElementById("lbImg");
    var lbCap = doc.getElementById("lbCap");
    var lbClose = doc.getElementById("lbClose");
    var lastFocus = null;
    function resolveFull(u) {
      if (window.__ASSETS && window.__ASSETS[u]) return window.__ASSETS[u];
      return u;
    }
    function open(full, cap, alt, trigger) {
      if (!box || !lbImg) return;
      lastFocus = trigger || null;
      lbImg.src = resolveFull(full);
      lbImg.alt = alt || cap || "";
      if (lbCap) lbCap.textContent = cap || "";
      box.hidden = false;
      doc.body.classList.add("no-scroll");
      if (lbClose) lbClose.focus();
    }
    function close() {
      if (!box) return;
      box.hidden = true;
      doc.body.classList.remove("no-scroll");
      if (lastFocus) lastFocus.focus();
    }
    items.forEach(function (it) {
      it.addEventListener("click", function () {
        var im = it.querySelector("img");
        open(it.getAttribute("data-full"), it.getAttribute("data-cap"), im ? im.getAttribute("alt") : "", it);
      });
    });
    if (lbClose) lbClose.addEventListener("click", close);
    if (box) box.addEventListener("click", function (e) { if (e.target === box) close(); });
    window.__cyazitCloseLightbox = close;

    if (!docBound) {
      doc.addEventListener("keydown", function (e) {
        var b = doc.getElementById("lightbox");
        if (e.key === "Escape" && b && !b.hidden) {
          b.hidden = true;
          doc.body.classList.remove("no-scroll");
        }
      });
      docBound = true;
    }

    /* 언어 선택 */
    var sel = doc.querySelector(".lang-select");
    if (sel) {
      each(sel.querySelectorAll("option"), function (o) {
        var c = langCodeFromHref(o.value);
        if (c) o.setAttribute("data-lang", c);
      });
      sel.addEventListener("change", function () {
        var c = langCodeFromHref(sel.value) || sel.getAttribute("data-lang");
        if (PV && c) { switchLang(c); return; }
        window.location.href = sel.value;
      });
    }

    /* SITE_CONFIG 반영 */
    var node = doc.getElementById("site-config");
    if (!node) return;
    var cfg;
    try { cfg = JSON.parse(node.textContent); } catch (e) { return; }
    var L = cfg.links || {};
    each(doc.querySelectorAll('a[href^="tel:"]'), function (a) { a.href = cfg.contact.tel; });
    if (L.naverGlobal) each(doc.querySelectorAll('a[href*="booking.naver.com"]'), function (a) { a.href = L.naverGlobal; });

    /* 가격 계산기 + 실시간 예약 가능 날짜 */
    /* 최상단으로 — 모바일은 하단 고정 바 위, PC는 우측 아래 */
    var topBtn = doc.getElementById("scrollTop");
    if (topBtn && !topBtn.__bound) {
      topBtn.__bound = true;
      topBtn.addEventListener("click", function () {
        try { window.scrollTo({ top: 0, behavior: reduced ? "auto" : "smooth" }); }
        catch (e) { window.scrollTo(0, 0); }
      });
    }

    initCalc(cfg);
    initCalcJumps();
    initLive(cfg);
  }

  /* ══════════════ 가격 계산기 + 실시간 예약 가능 날짜 ══════════════ */
  var AVAIL_CACHE = null;      /* 페이지 안에서 한 번만 부름 (언어 전환에도 유지) */
  var AVAIL_FAILED = false;
  var AVAIL_LOADING = false;
  var AVAIL_WAIT = [];

  /* 네이버 예약 잔여 스케줄 — 미리보기는 내장 스냅샷, 배포본은 /api/availability */
  function requestAvail(cb) {
    if (window.__CYAZIT_AVAIL) { AVAIL_CACHE = window.__CYAZIT_AVAIL; AVAIL_FAILED = false; if (cb) cb(); return; }
    if (AVAIL_CACHE) { if (cb) cb(); return; }
    if (cb) AVAIL_WAIT.push(cb);
    if (AVAIL_LOADING) return;
    AVAIL_LOADING = true;
    var finish = function (data) {
      AVAIL_LOADING = false;
      AVAIL_CACHE = data || null;
      AVAIL_FAILED = !data;
      var q = AVAIL_WAIT.slice();
      AVAIL_WAIT.length = 0;
      q.forEach(function (fn) { try { fn(); } catch (e) {} });
    };
    try {
      if (!window.fetch) { finish(null); return; }
      fetch("/api/availability?days=62", { headers: { accept: "application/json" } })
        .then(function (r) { return r.json(); })
        .then(function (j) { finish(j && j.ok && j.days ? j : null); })
        .catch(function () { finish(null); });
    } catch (e) { finish(null); }
  }

  function langCode() {
    var l = String(doc.documentElement.lang || "ko").toLowerCase();
    if (l.indexOf("zh-hant") === 0 || l.indexOf("zh-tw") === 0) return "zh-tw";
    if (l.indexOf("zh") === 0) return "zh";
    return l.split("-")[0] || "ko";
  }
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function isoOf(d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
  function parseISO(s) {
    var p = String(s || "").split("-");
    if (p.length !== 3) return null;
    var d = new Date(+p[0], +p[1] - 1, +p[2]);
    return isNaN(d.getTime()) ? null : d;
  }
  function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
  function fmtTokens(tpl, d, C) {
    var w = (C.weekdays || [])[d.getDay()] || "";
    var mon = (C.months && C.months[d.getMonth()]) || String(d.getMonth() + 1);
    return String(tpl || "").replace(/\{y\}|\{m\}|\{d\}|\{w\}|\{mon\}/g, function (k) {
      if (k === "{y}") return d.getFullYear();
      if (k === "{m}") return d.getMonth() + 1;
      if (k === "{d}") return d.getDate();
      if (k === "{w}") return w;
      return mon;
    });
  }
  function dateTextIn(d, C) { return fmtTokens(C.dateFmt || "{y}-{m}-{d}", d, C); }
  function chipTextIn(d, C) { return fmtTokens(C.chipFmt || "{m}/{d}", d, C); }

  function kstTime(iso) {
    /* 기준 시각을 '12/2 13:53' 처럼 날짜+시각으로 (미리보기 스냅샷이 언제 것인지 알 수 있게) */
    try {
      var f = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Seoul", month: "numeric",
        day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });
      var o = {};
      f.formatToParts(new Date(iso)).forEach(function (p) { o[p.type] = p.value; });
      return (o.month || "") + "/" + (o.day || "") + " " + (o.hour || "") + ":" + (o.minute || "");
    } catch (e) { return ""; }
  }

  function initCalc(cfg) {
    var card = doc.getElementById("calc");
    if (!card || card.__bound) return;
    card.__bound = true;

    var C = cfg.calc || {};
    var P = cfg.pricing || {};
    var rows = P.rows || {};
    var extraRate = P.extraGuest || {};
    var baseN = Number(P.baseGuests) || 5;
    var hol = P.holidays || {};
    var holLabels = P.holidayLabels || hol;   /* 표시용 이름표(12/25 크리스마스=금요일 요금) */
    var holYear = parseInt(String(P.holidayAsOf || "2027").slice(0, 4), 10) || 2027;
    var code = langCode();
    var MIN = 2, MAX = 50;

    /* 달력 상태 — 요일 필터(전체/평일/금요일/주말·공휴일), 보고 있는 달, 실시간 조회 맵 */
    var calWd = "all";
    var calMonth = null, calShownDate = null;
    var availMap = null, availMapSrc = null;

    var $ = function (id) { return doc.getElementById(id); };
    var dateInput = $("calcDate"), dateOut = $("calcDateOut");
    var peopleOut = $("calcPeople"), totalOut = $("calcTotal"), perOut = $("calcPer");
    var detailOut = $("calcDetail"), rangeOut = $("calcRange"), tipOut = $("calcTip");
    var slots = [].slice.call(card.querySelectorAll(".calc-slot"));
    var slotPrices = {};
    each(card.querySelectorAll("[data-slot-price]"), function (el) {
      slotPrices[el.getAttribute("data-slot-price")] = el;
    });
    var calGrid = $("calcCalGrid"), calMonthEl = $("calcCalMonth"), calMsg = $("calcCalMsg");
    var calNote = $("calcCalNote"), calPrev = $("calcCalPrev"), calNext = $("calcCalNext");
    var wdChips = [].slice.call(card.querySelectorAll(".calc-wd-chip"));
    var calSlotBtns = [].slice.call(card.querySelectorAll(".calc-cal-slot"));

    var today = new Date();
    today = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    var todayIso = isoOf(today);

    var saved = window.__cyazitCalcState || null;
    var st = { date: todayIso, slot: "day", people: baseN };
    if (saved) {
      if (parseISO(saved.date)) st.date = saved.date;
      if (saved.slot === "day" || saved.slot === "eve" || saved.slot === "night") st.slot = saved.slot;
      if (saved.wd === "all" || saved.wd === "mon_thu" || saved.wd === "fri" || saved.wd === "weekend") calWd = saved.wd;
      if (Number(saved.people) >= MIN && Number(saved.people) <= MAX) st.people = Math.round(Number(saved.people));
    }
    if (st.date < todayIso) st.date = todayIso;

    function remember() { window.__cyazitCalcState = { date: st.date, slot: st.slot, people: st.people, wd: calWd }; }

    /* ── 금액·요일 문자열 ── */
    function group(n) {
      var s = String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
      return code === "vi" ? s.replace(/,/g, ".") : s;
    }
    function money(n) { return String(C.money || "{n}").replace("{n}", group(n)); }
    function dateText(d) { return dateTextIn(d, C); }
    function chipText(d) { return chipTextIn(d, C); }

    function rateOf(d) {
      var iso = isoOf(d), dow = d.getDay();
      if (dow === 0 || dow === 6 || hol[iso]) return "weekend";
      if (P.holidayEveAsFri && hol[isoOf(addDays(d, 1))]) return "fri";
      if (dow === 5) return "fri";
      return "mon_thu";
    }
    function baseOf(slot, key) { return Number((rows[slot] || {})[key]) || 0; }
    function extraOf(slot) {
      if (slot === "night") return Number(extraRate.overnight) || 0;
      if (slot === "eve") return Number(extraRate.evening) || 0;
      return Number(extraRate.day) || 0;
    }

    /* ── 화면 갱신 ── */
    function update(keepScroll) {
      var d = parseISO(st.date) || today;
      st.date = isoOf(d);
      if (st.date < todayIso) { st.date = todayIso; d = today; }
      remember();

      var key = rateOf(d);
      var hkey = holLabels[st.date];
      var bits = [dateText(d)];
      if (hkey && C.names && C.names[hkey]) bits.push(C.names[hkey]);
      bits.push((C.rates || {})[key] || "");
      if (st.date === todayIso) bits.push(C.todayTag || "");
      dateOut.textContent = bits.filter(Boolean).join(C.dateSep || " · ");

      if (dateInput.value !== st.date) dateInput.value = st.date;
      dateInput.min = todayIso;

      slots.forEach(function (btn) {
        var s = btn.getAttribute("data-slot");
        var on = s === st.slot;
        btn.classList.toggle("is-on", on);
        btn.setAttribute("aria-checked", on ? "true" : "false");
        if (slotPrices[s]) slotPrices[s].textContent = String(C.slotPrice || "{amt}").replace("{amt}", money(baseOf(s, key)));
      });
      /* 달력 위 시간대 탭도 같은 상태를 공유 — 시간대를 먼저 눌러도 달력이 즉시 바뀐다 */
      calSlotBtns.forEach(function (btn) {
        var on = btn.getAttribute("data-cal-slot") === st.slot;
        btn.classList.toggle("is-on", on);
        btn.setAttribute("aria-pressed", on ? "true" : "false");
      });

      peopleOut.textContent = st.people;
      each(card.querySelectorAll(".calc-quick-people .calc-chip"), function (b) {
        b.setAttribute("aria-pressed", Number(b.getAttribute("data-people")) === st.people ? "true" : "false");
      });
      each(card.querySelectorAll(".calc-pbtn"), function (b) {
        var step = Number(b.getAttribute("data-step"));
        b.disabled = (step < 0 && st.people <= MIN) || (step > 0 && st.people >= MAX);
      });

      var basePrice = baseOf(st.slot, key);
      var extraN = Math.max(0, st.people - baseN);
      var extraEach = extraOf(st.slot);
      var total = basePrice + extraN * extraEach;
      var per = st.people > 0 ? Math.round(total / st.people) : total;

      totalOut.textContent = money(total);
      perOut.textContent = String(C.per || "{amt}").replace("{amt}", money(per));
      var baseLine = String(C.base || "{amt}").replace("{amt}", money(basePrice));
      if (extraN > 0) {
        detailOut.textContent = baseLine + " " + String(C.extra || "{amt}")
          .replace("{n}", extraN).replace("{amt}", money(extraN * extraEach));
      } else if (st.people < baseN) {
        detailOut.textContent = baseLine + " · " + (C.small || "");
      } else {
        detailOut.textContent = baseLine;
      }
      if (rangeOut) rangeOut.hidden = !(d.getFullYear() > holYear);

      /* v8 — 시간대에 맞는 가성비·업셀 한 줄 (금액은 위 요금표에서 계산) */
      if (tipOut) {
        var extHour = Number(P.extraHour) || 25000;
        var nightBase = baseOf("night", key);
        if (st.slot === "night") {
          tipOut.textContent = String(C.tipNight || "").replace("{add}", money(Number(extraRate.overnight) || 0));
        } else {
          var slotHours = st.slot === "day" ? 7 : 6;
          tipOut.textContent = String(C.tipMore || "")
            .replace("{diff}", money(nightBase - basePrice))
            .replace("{extra}", String(13 - slotHours))
            .replace("{overnight}", money(nightBase))
            .replace("{ext}", money(extHour));
        }
      }

      /* 날짜 빠른 선택 버튼 상태 */
      var fri = addDays(today, (5 - today.getDay() + 7) % 7);
      var sat = addDays(today, (6 - today.getDay() + 7) % 7);
      var xmas = new Date(today.getFullYear(), 11, 25);
      if (isoOf(xmas) < todayIso) xmas = new Date(today.getFullYear() + 1, 11, 25);
      var picks = { today: todayIso, fri: isoOf(fri), sat: isoOf(sat), xmas: isoOf(xmas) };
      each(card.querySelectorAll("[data-pick]"), function (b) {
        b.setAttribute("aria-pressed", picks[b.getAttribute("data-pick")] === st.date ? "true" : "false");
      });

      renderCal();
      if (keepScroll && card.getBoundingClientRect) { /* no-op: 위치 유지 */ }
    }

    /* ── 실시간 예약 가능 날짜 (네이버 예약) ── */
    function availSlot(row) {
      if (!row) return null;
      if (st.slot === "day") return row.day;
      if (st.slot === "night") return row.overnight || row.night;
      return row.night;
    }

    /* ── 월별 달력 (요일 필터 × 시간대 × 실시간 마감) ── */
    function escHtml(v) {
      return String(v == null ? "" : v).replace(/[&<>"]/g, function (c) {
        return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c];
      });
    }

    function rowFor(iso) {
      if (!availMap || AVAIL_CACHE !== availMapSrc) {
        availMap = {};
        availMapSrc = AVAIL_CACHE;
        ((AVAIL_CACHE && AVAIL_CACHE.days) || []).forEach(function (r) {
          if (r && r.date) availMap[r.date] = r;
        });
      }
      return availMap[iso] || null;
    }

    /* 달력에 보여 줄 달 — 실시간 조회 범위 중 7일 이상 들어 있는 달만 (12월·1월) */
    function calMonthList() {
      var counts = {}, keys = [];
      ((AVAIL_CACHE && AVAIL_CACHE.days) || []).forEach(function (r) {
        if (!r || !r.date) return;
        var k = r.date.slice(0, 7);
        if (!counts[k]) { counts[k] = 0; keys.push(k); }
        counts[k] += 1;
      });
      keys.sort();
      var out = keys.filter(function (k) { return counts[k] >= 7; }).map(function (k) {
        return { y: Number(k.slice(0, 4)), m: Number(k.slice(5, 7)) };
      });
      if (!out.length) {
        var a = new Date(today.getFullYear(), today.getMonth(), 1);
        var b = new Date(today.getFullYear(), today.getMonth() + 1, 1);
        out = [{ y: a.getFullYear(), m: a.getMonth() + 1 },
               { y: b.getFullYear(), m: b.getMonth() + 1 }];
      }
      return out;
    }

    function monthIndexIn(list, d) {
      for (var i = 0; i < list.length; i++) {
        if (list[i].y === d.getFullYear() && list[i].m === d.getMonth() + 1) return i;
      }
      return -1;
    }

    function syncWdChips() {
      wdChips.forEach(function (b) {
        var on = b.getAttribute("data-wd") === calWd;
        b.classList.toggle("is-on", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      });
    }

    function renderCal() {
      if (!calGrid || !calMonthEl) return;
      var list = calMonthList();
      var sel = parseISO(st.date) || today;

      if (st.date !== calShownDate || !calMonth) {
        var si = monthIndexIn(list, sel);
        calMonth = si >= 0 ? list[si] : list[0];
        calShownDate = st.date;
      }
      var mi = 0;
      for (var i = 0; i < list.length; i++) {
        if (calMonth && list[i].y === calMonth.y && list[i].m === calMonth.m) { mi = i; break; }
      }
      calMonth = list[mi];
      if (calPrev) calPrev.disabled = mi <= 0;
      if (calNext) calNext.disabled = mi >= list.length - 1;

      var mname = (C.months && C.months[calMonth.m - 1]) || "";
      calMonthEl.textContent = String(C.calMonthFmt || "{y}-{m}")
        .replace("{y}", calMonth.y).replace("{m}", calMonth.m).replace("{mon}", mname);

      var dows = C.weekdays || ["S", "M", "T", "W", "T", "F", "S"];
      var h = "";
      for (var w = 0; w < 7; w++) {
        h += '<div class="calc-cal-dow' + (w === 0 ? " is-sun" : (w === 6 ? " is-sat" : "")) + '">' +
          escHtml(dows[w] || "") + "</div>";
      }
      var first = new Date(calMonth.y, calMonth.m - 1, 1);
      var daysIn = new Date(calMonth.y, calMonth.m, 0).getDate();
      for (var bl = 0; bl < first.getDay(); bl++) h += '<div class="calc-cal-blank" aria-hidden="true"></div>';

      for (var n = 1; n <= daysIn; n++) {
        var d = new Date(calMonth.y, calMonth.m - 1, n);
        var iso = isoOf(d);
        var row = rowFor(iso);
        var s = row ? availSlot(row) : null;
        var past = iso < todayIso;
        var off = past || !!(s && s.available === false);   /* 예약 마감 → disabled */
        var dim = calWd !== "all" && !past && rateOf(d) !== calWd;
        var cls = "calc-daycell";
        if (past) cls += " is-past";
        else if (off) cls += " is-off";
        if (iso === st.date) cls += " is-on";
        if (dim) cls += " is-dim";
        if (holLabels[iso] && !past && !off) cls += " is-hol";
        var tag = (!past && off) ? '<span class="dc-t">' + escHtml(C.calFull || "") + "</span>" : "";
        var label = past ? (C.calAriaPast || "{date}")
          : (off ? (C.calAriaOff || "{date}") : (C.calAriaOk || "{date}"));
        label = String(label).replace("{date}", dateText(d));
        h += '<button type="button" class="' + cls + '" data-cell="' + iso + '" role="gridcell"' +
          (iso === st.date ? ' aria-current="date"' : "") +
          (off ? ' disabled aria-disabled="true"' : "") +
          ' aria-label="' + escHtml(label) + '">' +
          '<span class="dc-n">' + n + "</span>" + tag + "</button>";
      }
      calGrid.innerHTML = h;
      each(calGrid.querySelectorAll("[data-cell]"), function (btn) {
        btn.addEventListener("click", function () {
          if (btn.disabled) return;
          st.date = btn.getAttribute("data-cell");
          update();
        });
      });

      if (!AVAIL_CACHE) {
        if (calMsg) calMsg.textContent = AVAIL_FAILED ? (C.calError || C.availError || "") : (C.calLoading || C.availLoading || "");
        if (calNote) calNote.textContent = "";
        if (!AVAIL_FAILED && !AVAIL_LOADING) requestAvail(renderCal);
      } else {
        if (calMsg) calMsg.textContent = "";
        var when = AVAIL_CACHE.generatedAt ? kstTime(AVAIL_CACHE.generatedAt) : "";
        var nd = (AVAIL_CACHE.range && AVAIL_CACHE.range.days) || (AVAIL_CACHE.days || []).length || 0;
        if (calNote) calNote.textContent = when ? String(C.calNote || "").replace("{n}", nd).replace("{time}", when) : "";
      }
      syncWdChips();
    }

    function stepCalMonth(delta) {
      var list = calMonthList();
      var i = 0;
      for (var j = 0; j < list.length; j++) {
        if (calMonth && list[j].y === calMonth.y && list[j].m === calMonth.m) { i = j; break; }
      }
      var t = i + delta;
      if (t < 0 || t >= list.length) return;
      calMonth = list[t];
      calShownDate = st.date;   /* 사용자가 직접 넘긴 달은 다음 갱신에도 유지 */
      renderCal();
    }

    /* ── 입력 연결 ── */
    slots.forEach(function (btn) {
      btn.addEventListener("click", function () {
        st.slot = btn.getAttribute("data-slot");
        update();
      });
    });
    calSlotBtns.forEach(function (btn) {
      btn.addEventListener("click", function () {
        st.slot = btn.getAttribute("data-cal-slot");
        update();
      });
    });
    wdChips.forEach(function (btn) {
      btn.addEventListener("click", function () {
        calWd = btn.getAttribute("data-wd") || "all";
        remember();
        syncWdChips();
        renderCal();
      });
    });
    if (calPrev) calPrev.addEventListener("click", function () { stepCalMonth(-1); });
    if (calNext) calNext.addEventListener("click", function () { stepCalMonth(1); });
    each(card.querySelectorAll(".calc-pbtn"), function (btn) {
      btn.addEventListener("click", function () {
        var n = st.people + Number(btn.getAttribute("data-step"));
        st.people = Math.min(MAX, Math.max(MIN, n));
        update();
      });
    });
    each(card.querySelectorAll(".calc-quick-people .calc-chip"), function (btn) {
      btn.addEventListener("click", function () {
        st.people = Math.min(MAX, Math.max(MIN, Number(btn.getAttribute("data-people")) || baseN));
        update();
      });
    });
    if (dateInput) {
      dateInput.addEventListener("change", function () {
        var d = parseISO(dateInput.value);
        if (d) { st.date = isoOf(d); update(); }
      });
      dateInput.addEventListener("input", function () {
        var d = parseISO(dateInput.value);
        if (d) { st.date = isoOf(d); update(); }
      });
    }
    each(card.querySelectorAll("[data-pick]"), function (btn) {
      btn.addEventListener("click", function () {
        var which = btn.getAttribute("data-pick");
        var fri = addDays(today, (5 - today.getDay() + 7) % 7);
        var sat = addDays(today, (6 - today.getDay() + 7) % 7);
        var xmas = new Date(today.getFullYear(), 11, 25);
        if (isoOf(xmas) < todayIso) xmas = new Date(today.getFullYear() + 1, 11, 25);
        var map = { today: today, fri: fri, sat: sat, xmas: xmas };
        st.date = isoOf(map[which] || today);
        update();
      });
    });

    /* 다른 섹션의 '날짜 확인하기' 버튼 — 시간대·보여 줄 달을 지정하고 계산기 달력으로 이동 */
    card.setCalcTarget = function (slot, month) {
      if (slot === "day" || slot === "eve" || slot === "night") st.slot = slot;
      var mp = String(month || "").split("-");
      if (mp.length === 2) {
        var y = parseInt(mp[0], 10), m = parseInt(mp[1], 10);
        if (y && m >= 1 && m <= 12) { calMonth = { y: y, m: m }; calShownDate = st.date; }
      }
      update();
    };

    update();
  }

  /* 강의·크리스마스 섹션의 '날짜 확인하기' → 계산기 달력(#calcCal)으로 부드럽게 스크롤 */
  function initCalcJumps() {
    each(doc.querySelectorAll("[data-calc-jump]"), function (el) {
      if (el.__bound) return;
      el.__bound = true;
      el.addEventListener("click", function (ev) {
        var card = doc.getElementById("calc");
        if (!card || !card.setCalcTarget) return;      /* 스크립트가 없으면 기본 앵커(#calc) */
        ev.preventDefault();
        card.setCalcTarget(el.getAttribute("data-calc-jump") || "day", el.getAttribute("data-calc-month"));
        var cal = doc.getElementById("calcCal") || card;
        var off = 12, hdr = doc.getElementById("siteHeader");
        if (hdr) {
          var pos = "";
          try { pos = window.getComputedStyle(hdr).position; } catch (e) {}
          if (pos === "sticky" || pos === "fixed") off += hdr.getBoundingClientRect().height;
        }
        var top = Math.max(0, cal.getBoundingClientRect().top
          + (window.pageYOffset || doc.documentElement.scrollTop || 0) - off);
        try { window.scrollTo({ top: top, behavior: reduced ? "auto" : "smooth" }); }
        catch (e) { window.scrollTo(0, top); }
      });
    });
  }

  /* ══════════════ 이번 주 예약 현황 표 (같은 네이버 실시간 데이터) ══════════════ */
  function initLive(cfg) {
    var body = doc.getElementById("live-body");
    if (!body) return;
    var C = cfg.calc || {}, LV = cfg.live || {};
    var stamp = doc.getElementById("live-stamp");
    function draw() {
      if (!AVAIL_CACHE || !AVAIL_CACHE.days || !AVAIL_CACHE.days.length) return;
      var now = new Date();
      var startIso = isoOf(new Date(now.getFullYear(), now.getMonth(), now.getDate()));
      var rows = AVAIL_CACHE.days.filter(function (r) { return r && r.date && r.date >= startIso; }).slice(0, 7);
      if (!rows.length) return;
      var names = C.slotNames || {};
      var esc = function (v) {
        return String(v).replace(/[&<>"]/g, function (c) {
          return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c];
        });
      };
      var h = '<div class="tbl-scroll"><table><thead><tr><th>' + esc(LV.colDate || "") + '</th><th>'
        + esc(names.day || "") + '</th><th>' + esc(names.eve || "") + '</th><th>' + esc(names.night || "")
        + '</th></tr></thead><tbody>';
      rows.forEach(function (r) {
        var d = parseISO(r.date);
        h += '<tr' + (r.date === startIso ? ' class="today"' : '') + '><td><b>' + esc(chipTextIn(d, C)) + '</b></td>';
        [r.day, r.night, r.overnight || r.night].forEach(function (s) {
          var open = !!(s && s.available);
          h += '<td><span class="pill ' + (open ? "ok" : "off") + '">' + esc(open ? (LV.ok || "") : (LV.no || "")) + '</span></td>';
        });
        h += '</tr>';
      });
      h += '</tbody></table></div><p class="live-note">' + esc(LV.note || "") + '</p>';
      body.innerHTML = h;
      if (stamp) {
        var when = AVAIL_CACHE.generatedAt ? kstTime(AVAIL_CACHE.generatedAt) : "";
        stamp.textContent = when ? String(C.availStamp || "{time}").replace("{time}", when) : "";
      }
    }
    if (AVAIL_CACHE) { draw(); return; }
    requestAvail(draw);
  }

  window.__cyazitInit = init;
  window.__cyazitGuard = { allowed: copyAllowed, isDevShortcut: isDevShortcut };
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", init);
  else init();
})();
