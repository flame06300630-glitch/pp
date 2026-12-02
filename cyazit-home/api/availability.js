/**
 * GET /api/availability?days=62
 * 청량아지트 네이버 예약(사업장 1658631)의 날짜별 잔여를 읽어 JSON으로 돌려줍니다.
 *  - 낮 패키지(10:00–17:00): bizItemId 7697156
 *  - 저녁 패키지(+올나잇 옵션): bizItemId 7700340  ※ 올나잇은 저녁 패키지의 옵션이라 재고를 함께 씁니다.
 * 예약자 이름·연락처·메모는 요청하지 않으며, 응답에도 담지 않습니다.
 * 외부 의존성 없는 Vercel Node 함수입니다.
 *
 * 응답(하위호환 유지):
 *  { ok, generatedAt, source, businessId, timezone, range, days: [
 *      { date, day, night, overnight, holiday, isHoliday } ], disclaimer }
 *  각 슬롯: { saleDay, holiday, businessDay, available, remaining, price, prices: [{name, price}] }
 */

const BUSINESS_ID = "1658631";
const BUSINESS_TYPE_ID = 5;
const MAX_DAYS = 120;      // 12월·1월(약 62일)까지 한 번에 조회
const DEFAULT_DAYS = 14;   // 기존 호출부(첫 화면 표) 기본값 유지

const ITEMS = [
  { key: "day", bizItemId: "7697156" },
  { key: "night", bizItemId: "7700340" }
];

const QUERY = `query schedule($scheduleParams: ScheduleParams) {
  schedule(input: $scheduleParams) {
    bizItemSchedule {
      daily {
        date
      }
    }
  }
}`;

const DISCLAIMERS = {
  ko: "네이버 예약의 날짜별 잔여 재고만 표시합니다. 빈자리 표시가 예약 확정을 뜻하지 않으며, 최종 가능 여부는 예약 채널에서 확인하세요.",
  en: "Shows only the remaining stock per date on Naver Booking. An open slot is not a confirmation; please confirm on the booking channel.",
  ja: "NAVER予約の日付ごとの残枠のみを表示します。空き表示は予約確定を意味しません。最終的な可否は予約チャネルでご確認ください。",
  zh: "仅显示NAVER预约按日期统计的剩余名额。显示空位并不代表已确认，最终可否请在预约渠道确认。",
  "zh-tw": "僅顯示NAVER預約按日期統計的剩餘名額。顯示空位不代表已確認，最終可否請在預約管道確認。"
};

function kstDate(offsetDays = 0) {
  const now = new Date(Date.now() + offsetDays * 86400000);
  // en-CA 형식이 YYYY-MM-DD 입니다.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(now);
}

async function fetchItem(bizItemId, startDate, endDate) {
  const body = {
    operationName: "schedule",
    variables: {
      scheduleParams: {
        businessId: BUSINESS_ID,
        businessTypeId: BUSINESS_TYPE_ID,
        bizItemId: bizItemId,
        startDateTime: `${startDate}T00:00:00`,
        endDateTime: `${endDate}T00:00:00`
      }
    },
    query: QUERY
  };

  const res = await fetch("https://m.booking.naver.com/graphql?opName=schedule", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      "user-agent":
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
      referer: `https://m.booking.naver.com/booking/5/bizes/${BUSINESS_ID}`
    },
    body: JSON.stringify(body),
    // Vercel Node 런타임에서 지원
    signal: AbortSignal.timeout(8000)
  });

  if (!res.ok) throw new Error(`naver ${res.status}`);
  const json = await res.json();
  const daily = json?.data?.schedule?.bizItemSchedule?.daily?.date;
  if (!daily || typeof daily !== "object") throw new Error("no schedule");
  return daily; // { "2026-12-05": { stock, bookingCount, isSaleDay, isHoliday, prices: [...] }, ... }
}

function toSlot(entry) {
  if (!entry || typeof entry !== "object") return null;
  const prices = Array.isArray(entry.prices)
    ? entry.prices.map((p) => ({ name: p?.name ?? null, price: Number(p?.price) || null }))
    : [];
  if (entry.isSaleDay === false) {
    return { saleDay: false, available: false, remaining: 0, price: null, prices };
  }
  const remaining = Number(entry.stock ?? 0) - Number(entry.bookingCount ?? 0);
  const amounts = prices.map((p) => p.price).filter((n) => Number.isFinite(n) && n > 0);
  return {
    saleDay: true,
    holiday: Boolean(entry.isHoliday),
    businessDay: Boolean(entry.isBusinessDay),
    available: remaining > 0,
    remaining: remaining > 0 ? remaining : 0,
    price: amounts.length ? Math.max(...amounts) : null,
    prices
  };
}

module.exports = async function handler(req, res) {
  const daysParam = Number(new URL(req.url, "http://localhost").searchParams.get("days"));
  const days = Math.min(
    Math.max(Number.isFinite(daysParam) && daysParam > 0 ? Math.floor(daysParam) : DEFAULT_DAYS, 1),
    MAX_DAYS
  );

  const start = kstDate(0);
  const end = kstDate(days - 1);

  res.setHeader("access-control-allow-origin", "*");

  try {
    const results = await Promise.all(
      ITEMS.map((item) =>
        fetchItem(item.bizItemId, start, end).then(
          (daily) => [item.key, daily],
          () => [item.key, null]
        )
      )
    );
    const byItem = Object.fromEntries(results);

    if (!byItem.day && !byItem.night) throw new Error("all items unavailable");

    const out = [];
    for (let i = 0; i < days; i += 1) {
      const date = kstDate(i);
      const dayEntry = byItem.day?.[date];
      const nightEntry = byItem.night?.[date];
      const day = toSlot(dayEntry);
      const night = toSlot(nightEntry);
      const holiday = Boolean(dayEntry?.isHoliday || nightEntry?.isHoliday);
      out.push({
        date,
        day,
        night,
        overnight: night, // 올나잇은 저녁 패키지 옵션 — 같은 재고
        holiday,
        isHoliday: holiday
      });
    }

    // 30초 캐시 — 스케줄을 등록·마감하면 홈페이지 달력에 30초 안에 반영
    res.setHeader("cache-control", "public, s-maxage=30, stale-while-revalidate=30");
    res.status(200).json({
      ok: true,
      generatedAt: new Date().toISOString(),
      source: "naver-booking-graphql",
      businessId: BUSINESS_ID,
      timezone: "Asia/Seoul",
      range: { from: start, to: end, days },
      days: out,
      disclaimer: DISCLAIMERS.ko
    });
  } catch (err) {
    res.setHeader("cache-control", "public, s-maxage=30, stale-while-revalidate=30");
    res.status(200).json({
      ok: false,
      generatedAt: new Date().toISOString(),
      error: String(err && err.message ? err.message : err),
      disclaimer: DISCLAIMERS.ko
    });
  }
};
