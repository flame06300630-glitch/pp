/* 청량아지트 홈페이지 — 구역 전환 · 사진 확대 · 필터 */
(function () {
  "use strict";

  var ZONES = window.CYAZIT_ZONES || [];

  /* ── 헤더 그림자 ── */
  var header = document.getElementById("siteHeader");
  function onScroll() {
    if (!header) return;
    if (window.scrollY > 8) header.classList.add("is-stuck");
    else header.classList.remove("is-stuck");
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  /* ── 구역 전환 (평면도 + 칩) ── */
  var img = document.getElementById("zoneImg");
  var title = document.getElementById("zoneTitle");
  var desc = document.getElementById("zoneDesc");
  var spec = document.getElementById("zoneSpec");
  var no = document.getElementById("zoneNo");
  var planZones = document.querySelectorAll(".zone[data-zone]");
  var chips = document.querySelectorAll(".chip[data-zone]");

  function setZone(key) {
    var z = null;
    for (var i = 0; i < ZONES.length; i++) if (ZONES[i].key === key) z = ZONES[i];
    if (!z) return;

    planZones.forEach(function (el) {
      var on = el.getAttribute("data-zone") === key;
      el.classList.toggle("is-on", on);
      el.setAttribute("aria-pressed", on ? "true" : "false");
    });
    chips.forEach(function (el) {
      var on = el.getAttribute("data-zone") === key;
      el.classList.toggle("is-on", on);
      el.setAttribute("aria-selected", on ? "true" : "false");
    });

    if (img && img.getAttribute("src") !== z.src) {
      img.style.opacity = "0";
      var next = new Image();
      next.onload = next.onerror = function () {
        img.src = z.src;
        img.alt = z.name;
        img.style.opacity = "1";
      };
      next.src = z.src;
    }
    if (title) title.textContent = z.name;
    if (desc) desc.textContent = z.desc;
    if (no) no.textContent = z.no;
    if (spec) {
      spec.innerHTML = "";
      z.spec.forEach(function (s) {
        var li = document.createElement("li");
        li.textContent = s;
        spec.appendChild(li);
      });
    }
  }

  planZones.forEach(function (el) {
    el.addEventListener("click", function () { setZone(el.getAttribute("data-zone")); });
    el.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        setZone(el.getAttribute("data-zone"));
      }
    });
  });
  chips.forEach(function (el) {
    el.addEventListener("click", function () { setZone(el.getAttribute("data-zone")); });
  });

  /* ── 사진 필터 · 확대 ── */
  var grid = document.getElementById("galGrid");
  var items = grid ? grid.querySelectorAll(".gal-item") : [];
  document.querySelectorAll(".gal-btn").forEach(function (btn) {
    btn.addEventListener("click", function () {
      document.querySelectorAll(".gal-btn").forEach(function (b) { b.classList.remove("is-on"); });
      btn.classList.add("is-on");
      var f = btn.getAttribute("data-filter");
      items.forEach(function (it) {
        it.hidden = !(f === "all" || it.getAttribute("data-cat") === f);
      });
    });
  });

  var box = document.getElementById("lightbox");
  var lbImg = document.getElementById("lbImg");
  var lbCap = document.getElementById("lbCap");
  var lbClose = document.getElementById("lbClose");
  var lastFocus = null;

  function openLightbox(full, cap, alt, trigger) {
    if (!box || !lbImg) return;
    lastFocus = trigger || null;
    lbImg.src = full;
    lbImg.alt = alt || cap || "";
    if (lbCap) lbCap.textContent = cap || "";
    box.hidden = false;
    document.body.style.overflow = "hidden";
    if (lbClose) lbClose.focus();
  }
  function closeLightbox() {
    if (!box) return;
    box.hidden = true;
    document.body.style.overflow = "";
    if (lastFocus) lastFocus.focus();
  }

  items.forEach(function (it) {
    it.addEventListener("click", function () {
      var im = it.querySelector("img");
      openLightbox(it.getAttribute("data-full"), it.getAttribute("data-cap"),
        im ? im.getAttribute("alt") : "", it);
    });
  });
  if (lbClose) lbClose.addEventListener("click", closeLightbox);
  if (box) box.addEventListener("click", function (e) { if (e.target === box) closeLightbox(); });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && box && !box.hidden) closeLightbox();
  });

  /* ── 모바일 언어 선택 ── */
  var sel = document.querySelector(".lang-select");
  if (sel) sel.addEventListener("change", function () { window.location.href = sel.value; });

  /* ── 첫 구역 표시 ── */
  if (ZONES.length) setZone("hall");
})();

/* ── SITE_CONFIG 반영: 전화·예약 링크·요금 숫자 ── */
(function () {
  var node = document.getElementById("site-config");
  if (!node) return;
  var cfg;
  try { cfg = JSON.parse(node.textContent); } catch (e) { return; }
  var L = cfg.links || {};

  document.querySelectorAll('a[href^="tel:"]').forEach(function (a) { a.href = cfg.contact.tel; });
  document.querySelectorAll('a[href*="booking.naver.com"]').forEach(function (a) { a.href = L.naver; });
  document.querySelectorAll('a[href*="spacecloud.kr"]').forEach(function (a) { a.href = L.scloud; });
  document.querySelectorAll('a[href*="map.naver.com"]').forEach(function (a) { a.href = L.mapNaver; });
  document.querySelectorAll('a[href*="map.kakao.com"]').forEach(function (a) { a.href = L.mapKakao; });

  var locale = { ko: "ko-KR", en: "en-GB", ja: "ja-JP", vi: "vi-VN" }[document.documentElement.lang] || document.documentElement.lang || "ko-KR";
  var unit = { ko: "원", ja: "ウォン", "zh-CN": "韩元", "zh-Hant-TW": "韓元" }[document.documentElement.lang] || " KRW";
  var rows = (cfg.pricing && cfg.pricing.rows) || {};
  document.querySelectorAll(".price-table tr[data-row]").forEach(function (tr) {
    var row = rows[tr.getAttribute("data-row")];
    if (!row) return;
    tr.querySelectorAll("[data-slot]").forEach(function (td) {
      var v = row[td.getAttribute("data-slot")];
      if (typeof v !== "number") return;
      if (String(v) === td.getAttribute("data-v")) return;
      td.textContent = v.toLocaleString(locale) + unit;
    });
  });
})();
