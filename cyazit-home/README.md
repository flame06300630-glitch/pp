# 청량아지트 홈페이지 시안 (2026-12-02)

소 님 측 `cyazit.kr` 허브 패키지(`0-cyazit-kr-hub-latest-20261202.zip`)를 그대로 기반으로,
**홈페이지만 새 디자인으로 교체한 시안**입니다. 서브페이지(`pricing`·`space`·`booking`·
`cancellation`·`parking`·`faq`)와 `llms.txt`·`llms-full.txt`·`ai-catalog.json`·`sitemap.xml`·
`robots.txt`·`api/availability.js`·`404.html`은 원본 그대로 넣었습니다.

## 1. 무엇이 바뀌었나

| 항목 | 원본 허브 | 이 시안 |
|---|---|---|
| 성격 | 스펙·요금 안내 정보 페이지 | **마케팅 홈페이지**(첫 화면에서 예약까지) |
| 첫 화면 | 텍스트 요약 → 표 | 공간 사진 + "33평 한 층을, 한 팀이 통째로." + 5인 49,000원 + 예약 버튼 |
| 공간 | 목록·설명 | **평면도 클릭 → 해당 구역 사진·설명 전환**(데스크톱·모바일 공통) |
| 사진 | 18컷 그리드 | 필터(무드/낮/크리스마스) + 확대 보기 |
| 요금 | 표 | 표 + 카드(초과·보증금·연장·12월) + 30인 계산 예시 |
| 예약 | 채널 목록 | 3개 채널 카드 + 모바일 하단 고정 바(항상 보임) |
| 실시간 잔여 | `app.js` 표 | 동일 API를 그대로 사용(디자인만 변경) |
| 언어 | 6개 페이지 | 동일 6개 언어, 언어 전환은 페이지 이동(모바일은 셀렉트) |
| 디자인 | 남색 계열 정보 사이트 | 크림(Paper) + 딥 그린(Pine) + 버건디 + 골드, Pretendard |

## 2. 폴더 구조

```
/
├ index.html            한국어 홈
├ en/ ja/ zh/ zh-tw/ vi/  각 언어 홈 (같은 디자인, 문구만 번역)
├ assets/
│  ├ site.css           이 시안의 스타일 (기존 style.css는 서브페이지용으로 그대로 둠)
│  ├ site.js            평면도 전환·사진 확대·필터·SITE_CONFIG 반영
│  ├ fonts/PretendardVariable.subset.woff2   실제 쓰인 글자만 남긴 서브셋(약 149KB)
│  ├ app.js  style.css  og.jpg  favicon.svg  (원본 그대로)
│  └ gallery/ 18컷 (원본 그대로)
├ api/availability.js   원본 그대로 (홈페이지가 이 API를 그대로 씁니다)
├ llms.txt  llms-full.txt  ai-catalog.json  sitemap.xml  robots.txt   원본 그대로
└ pricing.html  space.html  booking.html  cancellation.html  parking.html  faq.html  404.html
```

`vercel.json`은 원본 그대로입니다. 폴더를 통째로 Vercel에 올리면 `api/`가 루트에 있어
`/api/availability` 함수가 함께 배포됩니다.

## 3. 고치는 방법 (관리용)

1. **전화·예약 링크·요금 숫자만 바꿀 때** — 각 `index.html` 상단 `SITE_CONFIG`(JSON)만 고치면 됩니다.
   전화번호, 네이버 예약·스클·톡톡·카카오·지도 링크, 요금 9개 값, 보증금·연장료·추가금, 배너 문구가 들어 있습니다.
   `site.js`가 페이지를 열 때 이 값으로 전화 링크·예약 링크·요금표를 다시 맞춥니다.
   (6개 언어 파일에 각각 있으므로, 한 번에 바꾸려면 아래 2번을 쓰는 편이 빠릅니다.)
2. **문구 전체를 바꿀 때** — `build/content.py`(언어별 문구) · `build/zones.py`(구역·사진 캡션)를 고치고
   `python3 build/build.py` → `python3 make_font.py` 를 실행하면 6개 언어 페이지가 다시 생성됩니다.
3. **사진 교체** — `assets/gallery/`에 같은 파일명으로 넣으면 캡션·alt는 `build/zones.py`의 `GAL_CAPTION`에서 고칩니다.

> 빌드 도구는 이 시안을 만든 쪽 작업 폴더에 있고, 배포 패키지에는 완성된 HTML만 들어 있습니다.
> 배포 패키지만으로 수정할 때는 1번(SITE_CONFIG) 또는 HTML 본문 직접 수정으로도 충분합니다.

## 4. 검증 결과 (2026-12-02)

- Chrome 1280×900 · 390×844 렌더, 가로 넘침 0px
- 콘솔 에러 0건, 이미지 23/23 로드
- 평면도 7개 구역 클릭 → 사진·설명·번호 전환 확인, 칩 선택 동기화 확인
- FAQ 아코디언, 사진 필터(무드 5 / 낮 7 / 크리스마스 6), 확대 보기·ESC 닫기 확인
- 실시간 예약 현황: 기존 `/api/availability` 응답으로 14일 표시 확인
- 전 채널 금지어(원목테이블·소파베드·매트·담요·침구·숙박·취침·무료주차·예약 즉시 확정) **0건**
- JSON-LD: `EventVenue`+`LocalBusiness` · `Service`+`Offer` · `FAQPage` · `ImageGallery` · `WebSite`
- `hreflang` ko/en/ja/zh-CN/zh-TW/zh-HK/vi + x-default, canonical은 `https://cyazit.kr/…` 기준

## 5. 배포 시 확인할 것

- [ ] `/`, `/en/`, `/ja/`, `/zh/`, `/zh-tw/`, `/vi/` 6개가 열리고 언어 전환이 서로 이동하는지
- [ ] `/api/availability/?days=7`이 `ok:true`를 돌려주고 홈의 "이번 주 예약 현황"이 채워지는지
- [ ] 서브페이지 6개가 기존과 동일하게 열리는지(디자인은 그대로, 링크만 홈에서 연결)
- [ ] 모바일 하단 바가 iOS 안전영역에서 가려지지 않는지
- [ ] OG 이미지(`assets/og.jpg`)가 카카오톡·X 미리보기에서 뜨는지

## 6. 미리보기 파일

`preview.html`은 폰에서 파일 하나로 바로 열어 보는 용도입니다(사진·폰트·CSS가 모두 안에 들어 있음, 약 4.1MB).
`/api`가 없는 환경이라 "이번 주 예약 현황" 자리는 안내 문구로 대체됩니다. **배포 폴더에는 넣지 마세요.**
