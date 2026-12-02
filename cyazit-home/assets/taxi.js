/* 택시 기사님 카드 — 순수 바닐라 JS, 외부 의존성 0 */
(function () {
  function onReady(fn) {
    if (document.readyState !== 'loading') fn();
    else document.addEventListener('DOMContentLoaded', fn);
  }
  onReady(function () {
    var modal = document.getElementById('taxiCard');
    if (!modal) return;
    var lastFocus = null;
    function open(e) {
      if (e) e.preventDefault();
      lastFocus = document.activeElement;
      modal.hidden = false;
      document.documentElement.classList.add('taxi-open');
      var closeBtn = modal.querySelector('[data-taxi-close]');
      if (closeBtn) closeBtn.focus();
    }
    function close() {
      modal.hidden = true;
      document.documentElement.classList.remove('taxi-open');
      if (lastFocus && lastFocus.focus) lastFocus.focus();
    }
    var openers = document.querySelectorAll('[data-taxi-open]');
    for (var i = 0; i < openers.length; i++) openers[i].addEventListener('click', open);
    var closers = modal.querySelectorAll('[data-taxi-close]');
    for (var j = 0; j < closers.length; j++) closers[j].addEventListener('click', close);
    modal.addEventListener('click', function (e) { if (e.target === modal) close(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !modal.hidden) close();
    });
  });
})();
