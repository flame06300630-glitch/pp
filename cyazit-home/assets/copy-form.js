/* 예약·문의 6항목 양식 원클릭 복사 — 바닐라 JS, 외부 의존성 0 (2026-11-30) */
(function () {
  function copyText(text, btn, status) {
    var label = btn.getAttribute('data-label') || btn.textContent;
    var copied = btn.getAttribute('data-copied') || 'Copied';
    btn.setAttribute('data-label', label);
    function done() {
      btn.textContent = copied;
      if (status) status.textContent = '';
      setTimeout(function () { btn.textContent = label; }, 1800);
    }
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { /* noop */ }
      document.body.removeChild(ta);
      if (ok) { done(); } else if (status) { status.textContent = text; }
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, fallback);
    } else {
      fallback();
    }
  }
  document.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-copy-form]') : null;
    if (!btn) return;
    e.preventDefault();
    var box = btn.closest('.copy-form');
    var ta = box ? box.querySelector('textarea') : null;
    var status = box ? box.querySelector('.copy-form-status') : null;
    if (ta) copyText(ta.value, btn, status);
  });
})();
