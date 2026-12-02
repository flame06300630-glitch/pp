/* 청량아지트 홈페이지 v2 — 탭 · 사진 · 스크롤 리빌 (절제된 모션) */
(function () {
  "use strict";
  var reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.documentElement.classList.add("js");

  /* 스크롤 리빌 */
  var targets = document.querySelectorAll(".reveal");
  if (!reduced && "IntersectionObserver" in window) {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
      });
    }, { rootMargin: "0px 0px 140px 0px", threshold: 0.01 });
    targets.forEach(function (el) { io.observe(el); });
  } else {
    targets.forEach(function (el) { el.classList.add("in"); });
  }

  /* 강의·회의 탭 */
  var tabs = [].slice.call(document.querySelectorAll('.tab[role="tab"]'));
  function select(i) {
    tabs.forEach(function (t, j) {
      var on = i === j;
      t.setAttribute("aria-selected", on ? "true" : "false");
      var panel = document.getElementById(t.getAttribute("aria-controls"));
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
  var grid = document.getElementById("galGrid");
  var items = grid ? [].slice.call(grid.querySelectorAll(".gal-item")) : [];
  [].slice.call(document.querySelectorAll(".gal-btn")).forEach(function (btn) {
    btn.addEventListener("click", function () {
      document.querySelectorAll(".gal-btn").forEach(function (b) { b.setAttribute("aria-pressed", "false"); });
      btn.setAttribute("aria-pressed", "true");
      var f = btn.getAttribute("data-filter");
      items.forEach(function (it) {
        it.hidden = !(f === "all" || it.getAttribute("data-cat") === f);
      });
    });
  });

  /* 라이트박스 */
  var box = document.getElementById("lightbox");
  var lbImg = document.getElementById("lbImg");
  var lbCap = document.getElementById("lbCap");
  var lbClose = document.getElementById("lbClose");
  var lastFocus = null;

  function open(full, cap, alt, trigger) {
    if (!box || !lbImg) return;
    lastFocus = trigger || null;
    lbImg.src = full;
    lbImg.alt = alt || cap || "";
    if (lbCap) lbCap.textContent = cap || "";
    box.hidden = false;
    document.body.classList.add("no-scroll");
    if (lbClose) lbClose.focus();
  }
  function close() {
    if (!box) return;
    box.hidden = true;
    document.body.classList.remove("no-scroll");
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
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && box && !box.hidden) close();
  });

  /* 언어 선택 (모바일) */
  var sel = document.querySelector(".lang-select");
  if (sel) sel.addEventListener("change", function () { window.location.href = sel.value; });

  /* SITE_CONFIG 반영 */
  var node = document.getElementById("site-config");
  if (!node) return;
  var cfg;
  try { cfg = JSON.parse(node.textContent); } catch (e) { return; }
  var L = cfg.links || {};
  document.querySelectorAll('a[href^="tel:"]').forEach(function (a) { a.href = cfg.contact.tel; });
  if (L.naverGlobal) document.querySelectorAll('a[href*="booking.naver.com"]').forEach(function (a) { a.href = L.naverGlobal; });
})();
