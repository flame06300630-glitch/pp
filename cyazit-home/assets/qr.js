/* LINE·WeChat 문의 QR 모달 — 바닐라 JS, 외부 의존성 0 (2026-11-30) */
(function () {
  function ready(fn) {
    if (document.readyState !== 'loading') fn();
    else document.addEventListener('DOMContentLoaded', fn);
  }
  ready(function () {
    var modal = document.getElementById('qrModal');
    if (!modal) return;
    var panels = modal.querySelectorAll('[data-qr-panel]');
    var lastFocus = null;
    function show(target) {
      for (var i = 0; i < panels.length; i++) {
        var on = panels[i].getAttribute('data-qr-panel') === target;
        if (on) panels[i].removeAttribute('hidden');
        else panels[i].setAttribute('hidden', '');
      }
    }
    function open(e) {
      if (e) e.preventDefault();
      var src = e && e.currentTarget;
      var target = (src && src.getAttribute('data-qr-open')) || 'wechat';
      lastFocus = document.activeElement;
      show(target);
      modal.hidden = false;
      document.documentElement.classList.add('qr-open');
      var c = modal.querySelector('[data-qr-close]');
      if (c) c.focus();
    }
    function close() {
      modal.hidden = true;
      document.documentElement.classList.remove('qr-open');
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    }
    var openers = document.querySelectorAll('[data-qr-open]');
    for (var i = 0; i < openers.length; i++) openers[i].addEventListener('click', open);
    var closers = modal.querySelectorAll('[data-qr-close]');
    for (var j = 0; j < closers.length; j++) closers[j].addEventListener('click', close);
    modal.addEventListener('click', function (e) { if (e.target === modal) close(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !modal.hidden) close();
    });
    var copiers = modal.querySelectorAll('[data-copy]');
    for (var k = 0; k < copiers.length; k++) {
      copiers[k].addEventListener('click', function (ev) {
        var btn = ev.currentTarget;
        var val = btn.getAttribute('data-copy');
        var label = btn.getAttribute('data-label') || btn.textContent;
        var copied = btn.getAttribute('data-copied') || 'Copied';
        btn.setAttribute('data-label', label);
        function done() {
          btn.textContent = copied;
          setTimeout(function () { btn.textContent = label; }, 1600);
        }
        function fallback() {
          var ta = document.createElement('textarea');
          ta.value = val;
          ta.setAttribute('readonly', '');
          ta.style.position = 'fixed';
          ta.style.top = '-1000px';
          document.body.appendChild(ta);
          ta.select();
          try { document.execCommand('copy'); } catch (err) { /* noop */ }
          document.body.removeChild(ta);
          done();
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(val).then(done, fallback);
        } else {
          fallback();
        }
      });
    }
  });
})();
