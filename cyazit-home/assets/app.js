/* 청량아지트 AI 허브 — 실시간 예약 현황 위젯
   /api/availability (네이버 예약 잔여 재고, 10분 캐시) 를 읽어 표로 그립니다.
   실패하면 순수 HTML 안내 문구로 대체합니다. */
(function () {
  "use strict";

  var T = {
    ko: { date: "날짜", today: "오늘", tomorrow: "내일", day: "낮", night: "저녁·올나잇", dayTime: "10:00–17:00", nightTime: "19:00–익일", ok: "예약 가능", off: "마감", none: "—", updated: "기준", loading: "예약 현황을 불러오는 중입니다…", fail: "예약 현황을 지금 불러오지 못했습니다. 아래 예약 채널에서 오늘 날짜를 확인해 주세요.", more: "7일 더 보기", note: "네이버 예약의 날짜별 잔여 재고만 표시합니다. 빈자리 표시가 예약 확정을 뜻하지 않으며, 최종 가능 여부는 예약 채널에서 확인하세요." },
    en: { date: "Date", today: "Today", tomorrow: "Tomorrow", day: "Day", night: "Evening·Overnight", dayTime: "10:00–17:00", nightTime: "from 19:00", ok: "Available", off: "Booked", none: "—", updated: "as of", loading: "Loading live availability…", fail: "Live availability could not be loaded. Please check today's date on a booking channel below.", more: "Show 7 more days", note: "Only the remaining stock per date on Naver Booking is shown. An open slot is not a confirmation — please confirm on a booking channel." },
    ja: { date: "日付", today: "今日", tomorrow: "明日", day: "デイ", night: "イブニング・オールナイト", dayTime: "10:00–17:00", nightTime: "19:00〜翌日", ok: "予約可", off: "満室", none: "—", updated: "基準", loading: "空き状況を読み込んでいます…", fail: "空き状況を取得できませんでした。下の予約チャネルで日付をご確認ください。", more: "さらに7日を見る", note: "NAVER予約の日付ごとの残枠のみを表示します。空き表示は予約確定を意味しません。最終的な可否は予約チャネルでご確認ください。" },
    zh: { date: "日期", today: "今天", tomorrow: "明天", day: "白天", night: "晚间·通宵", dayTime: "10:00–17:00", nightTime: "19:00至次日", ok: "可预约", off: "已满", none: "—", updated: "更新", loading: "正在加载空位信息…", fail: "暂时无法获取空位信息。请在下方预约渠道确认日期。", more: "查看更多7天", note: "仅显示NAVER预约按日期统计的剩余名额。显示空位并不代表已确认，最终可否请在预约渠道确认。" },
    vi: { date: "Ngày", today: "Hôm nay", tomorrow: "Ngày mai", day: "Ban ngày", night: "Buổi tối·Qua đêm", dayTime: "10:00–17:00", nightTime: "từ 19:00", ok: "Còn trống", off: "Đã kín", none: "—", updated: "cập nhật", loading: "Đang tải lịch trống…", fail: "Không tải được lịch trống lúc này. Vui lòng kiểm tra ngày trên kênh đặt chỗ bên dưới.", more: "Xem thêm 7 ngày", note: "Chỉ hiển thị số chỗ còn lại theo ngày trên Naver Booking. Ô trống không có nghĩa là đã xác nhận — vui lòng xác nhận trên kênh đặt chỗ." },
    "zh-tw": { date: "日期", today: "今天", tomorrow: "明天", day: "白天", night: "晚間·通宵", dayTime: "10:00–17:00", nightTime: "19:00至次日", ok: "可預約", off: "已滿", none: "—", updated: "更新", loading: "正在載入空位資訊…", fail: "暫時無法取得空位資訊。請在下方預約管道確認日期。", more: "查看更多7天", note: "僅顯示NAVER預約按日期統計的剩餘名額。顯示空位不代表已確認，最終可否請在預約管道確認。" }
  };

  var root = document.getElementById("live-body");
  if (!root) return;
  var lang = (document.documentElement.getAttribute("lang") || "ko").toLowerCase();
  if (lang.indexOf("zh-hant") === 0 || lang.indexOf("zh-tw") === 0) lang = "zh-tw";
  else if (lang.indexOf("zh") === 0) lang = "zh";
  else if (lang.indexOf("ja") === 0) lang = "ja";
  else if (lang.indexOf("en") === 0) lang = "en";
  else if (lang.indexOf("vi") === 0) lang = "vi";
  else lang = "ko";
  var t = T[lang];

  var locale = { ko: "ko-KR", en: "en-GB", ja: "ja-JP", zh: "zh-CN", "zh-tw": "zh-TW", vi: "vi-VN" }[lang];

  root.innerHTML = '<div class="live-msg">' + esc(t.loading) + "</div>";

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function krw(n) {
    if (!n && n !== 0) return "";
    try { return n.toLocaleString(locale) + (lang === "ko" ? "원" : lang === "ja" ? "ウォン" : lang === "zh" ? "韩元" : lang === "zh-tw" ? "韓元" : " KRW"); }
    catch (e) { return n + " KRW"; }
  }

  function dayLabel(iso, offset) {
    if (offset === 0) return t.today;
    if (offset === 1) return t.tomorrow;
    var d = new Date(iso + "T00:00:00+09:00");
    try {
      return new Intl.DateTimeFormat(locale, { month: "numeric", day: "numeric", weekday: "short", timeZone: "Asia/Seoul" }).format(d);
    } catch (e) { return iso.slice(5); }
  }

  function cell(slot) {
    if (!slot || slot.saleDay === false) return '<span class="pill off">' + esc(t.none) + "</span>";
    if (slot.available) {
      var p = slot.price ? '<span class="price-sub">' + esc(krw(slot.price)) + "</span>" : "";
      return '<span class="pill ok">' + esc(t.ok) + "</span>" + p;
    }
    return '<span class="pill off">' + esc(t.off) + "</span>";
  }

  function render(data) {
    var days = (data && data.days) || [];
    if (!days.length) throw new Error("empty");
    var rows = "";
    var limit = 7;
    days.forEach(function (d, i) {
      var hidden = i >= limit ? ' data-more="1" hidden' : "";
      rows += "<tr" + hidden + (i === 0 ? ' class="today"' : "") + ">" +
        "<td><b>" + esc(dayLabel(d.date, i)) + "</b></td>" +
        "<td>" + cell(d.day) + "</td>" +
        "<td>" + cell(d.night) + "</td>" +
        "</tr>";
    });
    var stamp = "";
    if (data.generatedAt) {
      try {
        stamp = t.updated + " " + new Intl.DateTimeFormat(locale, { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(data.generatedAt));
      } catch (e) { stamp = ""; }
    }
    var html = '<div class="tbl-scroll"><table><thead><tr>' +
      "<th>" + esc(t.date) + "</th>" +
      '<th>' + esc(t.day) + " <span style=\"font-weight:600;color:var(--ink-mute)\">" + esc(t.dayTime) + "</span></th>" +
      '<th>' + esc(t.night) + " <span style=\"font-weight:600;color:var(--ink-mute)\">" + esc(t.nightTime) + "</span></th>" +
      "</tr></thead><tbody>" + rows + "</tbody></table></div>" +
      (days.length > limit ? '<div style="padding:12px 18px"><button type="button" id="live-more" class="btn btn-ghost" style="padding:9px 14px;font-size:13px">' + esc(t.more) + "</button></div>" : "") +
      '<div class="live-note">' + esc(t.note) + "</div>";

    root.innerHTML = html;
    var head = document.getElementById("live-stamp");
    if (head) head.textContent = stamp;
    var btn = document.getElementById("live-more");
    if (btn) btn.addEventListener("click", function () {
      root.querySelectorAll('tr[data-more="1"]').forEach(function (tr) { tr.hidden = false; });
      btn.parentNode.remove();
    });
  }

  fetch("/api/availability/?days=14", { headers: { accept: "application/json" } })
    .then(function (r) { if (!r.ok) throw new Error("http " + r.status); return r.json(); })
    .then(function (data) {
      if (!data || data.ok === false) throw new Error((data && data.error) || "unavailable");
      render(data);
    })
    .catch(function () {
      root.innerHTML = '<div class="live-msg">' + esc(t.fail) + "</div>";
    });
})();
