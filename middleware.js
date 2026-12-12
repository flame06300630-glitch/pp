// 나츠리스튜디오 — AI 학습·복제 봇 차단 (Vercel Edge Middleware) · 2026-11-30
// 검색엔진·AI 검색 봇은 통과시키고, 학습·복제 도구만 403 으로 막는다.
export const config = { matcher: '/:path*' };

const BLOCK = [
  'gptbot',
  'google-extended',
  'ccbot',
  'bytespider',
  'meta-externalagent',
  'applebot-extended',
  'anthropic-ai',
  'claudebot',
  'cohere-ai',
  'diffbot',
  'httrack',
  'webcopier',
  'sitesucker',
  'wget',
  'meta-externalfetcher'
];

const ALLOW = [
  'googlebot', 'googlebot-image', 'googlebot-news', 'google-inspectiontool', 'storebot-google',
  'yeti', 'bingbot', 'bingpreview', 'daum', 'duckduckbot', 'applebot',
  'oai-searchbot', 'chatgpt-user', 'perplexitybot', 'perplexity-user',
  'claude-searchbot', 'claude-user', 'naverbot'
];

export function middleware(request) {
  const ua = (request.headers.get('user-agent') || '').toLowerCase();
  if (!ua) return;
  // 차단 목록을 먼저 본다 — 'applebot-extended' 가 'applebot' 허용에 삼켜지지 않도록.
  for (const b of BLOCK) {
    if (ua.includes(b)) {
      return new Response(
        '403 Forbidden — automated copying / AI training collection is not permitted. 무단 복제·AI 학습 수집은 허용되지 않습니다.',
        { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8', 'x-robots-tag': 'noindex, nofollow', 'cache-control': 'no-store' } }
      );
    }
  }
  for (const a of ALLOW) { if (ua.includes(a)) return; }
  return;
}
