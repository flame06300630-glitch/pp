/* 부트 스크립트 — CSP(script-src 'self')를 위해 인라인 <script>에서 분리했습니다. */
  /* 저장소: Cloudflare R2(이미지) + D1(데이터) + Worker(API) 실서버.
     endpoint가 비어 있거나 서버에 연결하지 못하면 앱은 local 모드로 되돌아갑니다. */
  window.MOSAIC_CONFIG = {
    mode: 'r2',
    r2: { endpoint: 'https://mosaic-gallery.jjk-doll.workers.dev' }
  };
  (function () {
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    }
    var deferredPrompt = null;
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      deferredPrompt = e;
    });
    var btn = document.getElementById('installBtn');
    var modal = document.getElementById('installModal');
    var desc = document.getElementById('installDesc');
    var closeModal = function () { if (modal) modal.hidden = true; };
    if (document.getElementById('installBackdrop')) document.getElementById('installBackdrop').addEventListener('click', closeModal);
    if (document.getElementById('installClose')) document.getElementById('installClose').addEventListener('click', closeModal);
    if (document.getElementById('installOk')) document.getElementById('installOk').addEventListener('click', closeModal);
    if (btn) {
      btn.addEventListener('click', function () {
        if (deferredPrompt) {
          deferredPrompt.prompt();
          deferredPrompt.userChoice.finally(function () { deferredPrompt = null; });
          return;
        }
        var ua = navigator.userAgent || '';
        var isIOS = /iPhone|iPad|iPod/i.test(ua);
        var isInApp = /KAKAOTALK|Twitter|NAVER|Instagram|FBAN|FBAV/i.test(ua);
        if (isInApp) {
          desc.textContent = '지금은 앱 안 브라우저예요. 오른쪽 위 또는 아래 메뉴에서 "기본 브라우저(Safari / Chrome)로 열기"를 누른 뒤 홈 화면에 추가해 주세요.';
        } else if (isIOS) {
          desc.textContent = 'Safari 하단의 공유 버튼(□↑)을 누른 뒤 "홈 화면에 추가"를 선택하면 앱처럼 바로 실행할 수 있어요.';
        } else {
          desc.textContent = '브라우저 오른쪽 위 메뉴(⋮)에서 "홈 화면에 추가" 또는 "앱 설치"를 누르면 휴대폰 바탕화면에 바로 추가돼요.';
        }
        if (modal) modal.hidden = false;
      });
    }
  })();
