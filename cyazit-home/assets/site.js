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

  /* ── 페이지 초기화(본문 교체 후 다시 호출됨) ── */
  var docBound = false;
  function init() {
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

    /* 사진 필터 */
    var grid = doc.getElementById("galGrid");
    var items = grid ? [].slice.call(grid.querySelectorAll(".gal-item")) : [];
    each(doc.querySelectorAll(".gal-btn"), function (btn) {
      btn.addEventListener("click", function () {
        each(doc.querySelectorAll(".gal-btn"), function (b) { b.setAttribute("aria-pressed", "false"); });
        btn.setAttribute("aria-pressed", "true");
        var f = btn.getAttribute("data-filter");
        items.forEach(function (it) {
          it.hidden = !(f === "all" || it.getAttribute("data-cat") === f);
        });
      });
    });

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
  }

  window.__cyazitInit = init;
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", init);
  else init();
})();
