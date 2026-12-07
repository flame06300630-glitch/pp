/**
 * 고죠 사토루 이상형 월드컵 — 전체 순위 공용 저장소 (Google Apps Script Web App)
 *
 * GET  /exec                          → 전체 누적 집계 JSON
 * GET  /exec?detail=1                 → 집계 + rows(개별 참여 기록 [[시각(ms), 강, [1위,2위,3위]], ...])
 * GET  /exec?callback=fn              → JSONP (CORS 없이도 조회 가능)
 * POST /exec   body: {size, nickname, ranking:[1위,2위,3위]}  → 한 판 누적 후 전체 집계 JSON
 *
 * 저장 구조: 구글 시트 '고죠_월드컵_전체순위_DB' > plays 탭 한 줄 = 한 판
 *  [timestamp, size, first, second, third]   ← 실제 시트는 닉네임 열이 없습니다(2026-12-07 확인)
 *  ※ 닉네임까지 남기려면 시트에 6번째 열을 추가하고 이 파일·배포를 함께 고쳐야 합니다.
 * 동시 접속은 LockService 로 직렬화하고, 집계는 매번 행 전체를 읽어 계산하므로
 * 덮어쓰기·유실이 없습니다.
 *
 * 배포 정보 (2026-12-06)
 *  - 프로젝트 ID: 1dNuTuwJzHertdK0cNPgGU3cE9OVpv6F9eLJiZgu9ai6vDJ32N5aQqLdV
 *  - 웹앱 URL: https://script.google.com/macros/s/AKfycby5O4OHhKXN3fVoQ3Dx1_L4Wg4gI0qbVMVk_66mO9JDb4WLGixyPjHeh9nt85GvR7-h/exec
 *  - 시트: 고죠_월드컵_전체순위_DB (ID 1je5RSrNu6R-1shCAIj9KMvc4sRkg4st19_UK2fWEU0g) › plays
 *  - 실행: 나(narnnstudio@gmail.com) / 액세스: 모든 사용자
 *
 * 2026-12-07 추가
 *  - 대표님 전용 결과 페이지가 쓰는 별도 배포를 하나 더 만들고, 그 코드에 ?detail=1 을 붙였습니다.
 *    (기존 /exec 배포는 그대로 두어 index.html 의 조회·저장에 영향 없음)
 *  - 아래 playRows_() 는 시트 한 줄 = 한 판을 그대로 [시각, 강, [1위,2위,3위]] 로 내려줍니다.
 */

var SHEET_ID = '1je5RSrNu6R-1shCAIj9KMvc4sRkg4st19_UK2fWEU0g';
var SHEET_NAME = 'plays';
var HEADER = ['timestamp', 'size', 'first', 'second', 'third'];
var SCOPES = ['all', '108', '64', '32', '16'];
var VALID_SIZES = [108, 64, 32, 16];
var MAX_ID = 108;

function doGet(e) {
  var callback = e && e.parameter && e.parameter.callback;
  var stats = buildStats_();
  if (e && e.parameter && e.parameter.detail) stats.rows = playRows_();
  var out = json_(stats);
  if (callback && /^[A-Za-z_$][\w$.]{0,60}$/.test(callback)) {
    out = ContentService.createTextOutput(callback + '(' + out.getContent() + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return out;
}

function doPost(e) {
  try {
    var body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var size = Number(body.size);
    var ranking = (body.ranking || []).map(Number);
    if (VALID_SIZES.indexOf(size) < 0) throw new Error('invalid size');
    if (ranking.length !== 3) throw new Error('invalid ranking length');
    for (var i = 0; i < 3; i++) {
      if (!isFinite(ranking[i]) || ranking[i] % 1 !== 0 || ranking[i] < 1 || ranking[i] > MAX_ID) {
        throw new Error('invalid ranking id');
      }
    }
    if (ranking[0] === ranking[1] || ranking[1] === ranking[2] || ranking[0] === ranking[2]) {
      throw new Error('duplicate ranking id');
    }
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      var sh = sheet_();
      sh.appendRow([new Date(), size, ranking[0], ranking[1], ranking[2]]);
    } finally {
      lock.releaseLock();
    }
    return json_(buildStats_());
  } catch (err) {
    return json_({ error: String((err && err.message) || err) });
  }
}

/* --- 내부 --- */

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function sheet_() {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var sh = ss.getSheetByName(SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SHEET_NAME);
  }
  if (sh.getLastRow() < 1) {
    sh.getRange(1, 1, 1, HEADER.length).setValues([HEADER]);
  }
  return sh;
}

function readRows_() {
  var sh = sheet_();
  var last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, HEADER.length).getValues();
}

function buildStats_() {
  var rows = readRows_();
  var plays = {};
  var entries = {};
  SCOPES.forEach(function (s) { plays[s] = 0; entries[s] = {}; });
  var updatedAt = 0;

  rows.forEach(function (r) {
    var size = r[1] === '' || r[1] == null ? NaN : Number(r[1]);
    var ts = r[0] instanceof Date ? r[0].getTime() : (Date.parse(r[0]) || 0);
    if (ts > updatedAt) updatedAt = ts;
    var ranking = [Number(r[2]), Number(r[3]), Number(r[4])];
    var scopes = ['all'];
    if (VALID_SIZES.indexOf(size) >= 0) scopes.push(String(size));
    scopes.forEach(function (scope) {
      plays[scope] = (plays[scope] || 0) + 1;
      var e = entries[scope];
      ['first', 'second', 'third'].forEach(function (field, i) {
        var id = ranking[i];
        if (!id || id < 1 || id > MAX_ID) return;
        var o = e[id] || (e[id] = { first: 0, second: 0, third: 0 });
        o[field] = (o[field] || 0) + 1;
      });
    });
  });

  return { v: 1, updatedAt: updatedAt || Date.now(), plays: plays, entries: entries };
}

/* 개별 참여 기록 — ?detail=1 로 요청할 때만 함께 내려갑니다 (대표님 전용 결과 페이지용) */
function playRows_() {
  var t = sheet_();
  var last = t.getLastRow();
  var out = [];
  if (last < 2) return out;
  t.getRange(2, 1, last - 1, 5).getValues().forEach(function (r) {
    var size = +r[1];
    if (!size) return;
    out.push([r[0] ? new Date(r[0]).getTime() : 0, size, [+r[2], +r[3], +r[4]]]);
  });
  return out;
}

/* 관리용: 시트·헤더 준비 확인 (편집기에서 한 번 실행) */
function setup() {
  var sh = sheet_();
  return sh.getName() + ' rows=' + sh.getLastRow();
}
