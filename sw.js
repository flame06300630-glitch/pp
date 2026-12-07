/* 고죠 사토루 이상형 월드컵 — 서비스 워커
   ------------------------------------------------------------
   · 첫 화면/사진은 캐시로 빠르게, 새 배포는 네트워크 우선으로 즉시 반영
   · 공용 순위 API(script.google.com 등 외부 주소)는 캐시에 손대지 않고 그대로 통과
   · 캐시 이름을 올리면(gojo-wc-v2 …) 예전 캐시는 activate에서 정리
   ============================================================ */
const CACHE = "gojo-wc-v1";
const CORE = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./photos-data.js",
  "./icon-192.png",
  "./icon-512.png",
  "./assets/title-banner-v2.webp",
  "./assets/title-banner-v2.png"
];

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // 한 파일이 실패해도 설치 자체는 진행
    await Promise.all(CORE.map(url => cache.add(url).catch(() => {})));
    self.skipWaiting();
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  // 외부 API(공용 순위 시트 등)·다른 도메인은 서비스 워커가 가로채지 않음
  if (url.origin !== self.location.origin) return;
  // 범위 요청·확장 프로그램 등은 그대로 통과
  if (req.headers.has("range")) return;

  // 페이지 이동은 네트워크 우선 → 새 배포가 바로 보이고, 오프라인이면 캐시
  if (req.mode === "navigate") {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req, { cache: "no-store" });
        const cache = await caches.open(CACHE);
        cache.put("./index.html", fresh.clone()).catch(() => {});
        return fresh;
      } catch (e) {
        const cached = (await caches.match(req)) || (await caches.match("./index.html"));
        return cached || Response.error();
      }
    })());
    return;
  }

  // 그 밖의 같은 사이트 파일은 캐시 우선 + 뒤에서 최신본 갱신(stale-while-revalidate)
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req);
    const network = fetch(req).then(res => {
      if (res && res.ok && res.type === "basic") cache.put(req, res.clone()).catch(() => {});
      return res;
    }).catch(() => null);
    if (cached) return cached;
    return (await network) || Response.error();
  })());
});
