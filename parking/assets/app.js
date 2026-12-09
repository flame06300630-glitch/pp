/* 파킹인포 프론트 스크립트 */
(function () {
  'use strict';

  /* ---------- 모바일 메뉴 ---------- */
  var toggle = document.querySelector('.nav-toggle');
  var nav = document.getElementById('nav');
  if (toggle && nav) {
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.textContent = open ? '닫기' : '메뉴';
    });
  }

  /* ---------- 주소 복사 ---------- */
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-copy]');
    if (!btn) return;
    var text = btn.getAttribute('data-copy') || '';
    var done = function () {
      var old = btn.textContent;
      btn.textContent = '복사됨';
      setTimeout(function () { btn.textContent = old; }, 1500);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { fallback(text, done); });
    } else {
      fallback(text, done);
    }
  });
  function fallback(text, done) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch (err) { /* noop */ }
    document.body.removeChild(ta);
  }

  /* ---------- 시군구 목록 필터 ---------- */
  var tbl = document.getElementById('tbl');
  if (tbl) {
    var tbody = tbl.querySelector('tbody');
    var allRows = Array.prototype.slice.call(tbody.querySelectorAll('tr'));
    var state = { fee: 'all', type: 'all', t24: false, q: '' };
    var foundEl = document.getElementById('found');
    var emptyEl = document.getElementById('empty');
    var sortEl = document.getElementById('sort');
    var qEl = document.getElementById('q');

    allRows.forEach(function (tr) {
      tr._name = (tr.getAttribute('data-name') || '').toLowerCase();
      tr._spaces = parseInt(tr.getAttribute('data-spaces') || '0', 10);
      tr._free = tr.getAttribute('data-free') === '1';
      tr._type = tr.getAttribute('data-type') || '';
      tr._t24 = tr.getAttribute('data-24') === '1';
    });

    function apply() {
      var n = 0;
      allRows.forEach(function (tr) {
        var ok = true;
        if (state.fee !== 'all') ok = ok && ((state.fee === '1') === tr._free);
        if (state.type !== 'all') ok = ok && (tr._type === state.type);
        if (state.t24) ok = ok && tr._t24;
        if (state.q) ok = ok && tr._name.indexOf(state.q) !== -1;
        tr.hidden = !ok;
        if (ok) n++;
      });
      if (foundEl) foundEl.textContent = n.toLocaleString('ko-KR');
      if (emptyEl) emptyEl.hidden = n !== 0;
      applySort();
    }

    function applySort() {
      if (!sortEl) return;
      var v = sortEl.value;
      var list = allRows.slice();
      if (v === 'spaces') list.sort(function (a, b) { return b._spaces - a._spaces; });
      else if (v === 'free') list.sort(function (a, b) { return (b._free ? 1 : 0) - (a._free ? 1 : 0) || b._spaces - a._spaces; });
      else list.sort(function () { return 0; });
      var frag = document.createDocumentFragment();
      list.forEach(function (tr) { frag.appendChild(tr); });
      tbody.appendChild(frag);
    }

    document.querySelectorAll('[data-filter]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var key = btn.getAttribute('data-filter');
        var val = btn.getAttribute('data-value');
        if (key === 'fee' || key === 'type') {
          state[key] = val;
          document.querySelectorAll('[data-filter="' + key + '"]').forEach(function (b) {
            b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
          });
        } else if (key === 't24') {
          var on = btn.getAttribute('aria-pressed') !== 'true';
          btn.setAttribute('aria-pressed', on ? 'true' : 'false');
          state.t24 = on;
        }
        apply();
      });
    });

    if (qEl) {
      var t = null;
      qEl.addEventListener('input', function () {
        clearTimeout(t);
        t = setTimeout(function () {
          state.q = qEl.value.trim().toLowerCase();
          apply();
        }, 120);
      });
    }
    if (sortEl) sortEl.addEventListener('change', applySort);
    apply();
  }

  /* ---------- 검색 페이지 ---------- */
  var listEl = document.getElementById('sr-list');
  if (listEl) {
    var form = document.getElementById('search-form');
    var input = document.getElementById('sq');
    var meta = document.getElementById('sr-meta');
    var data = window.PARKING_DATA || [];
    var LIMIT = 60;

    function param(name) {
      var m = new RegExp('[?&]' + name + '=([^&]*)').exec(location.search);
      return m ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : '';
    }

    function run(q) {
      q = (q || '').trim();
      if (!q) {
        meta.textContent = '검색어를 입력하면 결과가 표시됩니다. (전체 ' + data.length.toLocaleString('ko-KR') + '곳)';
        listEl.innerHTML = '';
        return;
      }
      var terms = q.toLowerCase().split(/\s+/).filter(Boolean);
      var hits = [];
      for (var i = 0; i < data.length; i++) {
        var d = data[i];
        var hay = (d[1] + ' ' + d[2] + ' ' + d[3] + ' ' + d[4]).toLowerCase();
        var ok = true;
        for (var k = 0; k < terms.length; k++) {
          if (hay.indexOf(terms[k]) === -1) { ok = false; break; }
        }
        if (ok) hits.push(d);
        if (hits.length >= 4000) break;
      }
      var shown = hits.slice(0, LIMIT);
      meta.innerHTML = "'" + "<b>" + esc(q) + "</b>" + "' 검색 결과 <b>" + hits.length.toLocaleString('ko-KR') + '곳</b>' +
        (hits.length > LIMIT ? ' — 상위 ' + LIMIT + '곳 표시' : '');
      if (!hits.length) {
        listEl.innerHTML = '<p class="empty">검색 결과가 없습니다. 지역명(예: 강남구)이나 주차장 이름 일부로 다시 검색해 보세요.</p>';
        return;
      }
      listEl.innerHTML = shown.map(function (d) {
        var tags = d[5] ? '<span class="tag free">무료</span>' : '<span class="tag paid">유료</span>';
        if (d[6]) tags += '<span class="tag t24">24시간</span>';
        return '<a href="' + d[7] + '"><b>' + esc(d[1]) + '</b><div class="meta">' + esc(d[2]) + '</div><div class="meta">' +
          esc(d[3]) + ' ' + esc(d[4]) + ' ' + tags + '</div></a>';
      }).join('');
    }

    function esc(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
      });
    }

    if (form) {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var q = input.value;
        history.replaceState(null, '', (window.SITE_PREFIX || '') + '/search/?q=' + encodeURIComponent(q));
        run(q);
      });
    }
    var initial = param('q');
    if (initial) {
      input.value = initial;
      run(initial);
    } else {
      run('');
    }
    input.addEventListener('input', function () {
      clearTimeout(input._t);
      input._t = setTimeout(function () { run(input.value); }, 180);
    });
    document.querySelectorAll('[data-suggest]').forEach(function (a) {
      a.addEventListener('click', function (e) {
        e.preventDefault();
        input.value = a.getAttribute('data-suggest');
        document.getElementById('search-form').dispatchEvent(new Event('submit', { cancelable: true }));
      });
    });
  }
})();
