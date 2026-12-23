// Brand check: POST /api/brand-check { get, as } passes one public file of a website on to the check page: a page ("page"),
// a style file ("css") or a picture ("image"). The visitor's browser does the reading (assets/js/brand-read.js), because
// Cloudflare's free plan allows 10 ms of work per request and reading a whole website takes more (error 1102, 2026-12-23).
// It runs with the website, apart from the Studio panel, and has no keys, storage or secrets. Nothing is saved.
const AGENT = 'Mozilla/5.0 (compatible; BrandCheck/1.0; +https://brandsbykasun.com/brand-check/)';
const TIMEOUT = 8000, MAX_IMAGE = 4000000;
const SITES_A_DAY = 10;   // websites for each internet connection: people in one office or on one mobile network share it. The page itself allows 3 for each visitor.
const FILES_AN_HOUR = 400;   // for anyone who doesn't use the page
const ACCEPT = { page: 'text/html,application/xhtml+xml', css: 'text/css,*/*;q=0.1', image: 'image/*,*/*;q=0.5' };

const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex' } });
// ---------- Addresses: public websites only ----------
const PRIVATE = /(^|\.)(localhost|local|internal|intranet|lan|home|corp|test|example|invalid|onion|arpa)$/;
function publicURL(value, base) {
  let u;
  try { u = new URL(value, base); } catch (e) { return null; }
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.port) return null;
  // A name with a real ending only: this also refuses every IP address, in any spelling (URL writes them as numbers or in brackets).
  if (!/^([a-z0-9_]([a-z0-9_-]*[a-z0-9_])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(host) || PRIVATE.test(host)) return null;
  if (host === 'admin.brandsbykasun.com') return null;
  return u;
}

// Follows redirects itself, so every step is checked to be a public address.
async function open(address, accept) {
  let at = publicURL(address);
  for (let step = 0; at && step < 6; step += 1) {
    let res;
    try { res = await fetch(at.href, { redirect: 'manual', headers: { 'user-agent': AGENT, accept, 'accept-language': 'en' }, signal: AbortSignal.timeout(TIMEOUT) }); } catch (e) { return null; }
    const to = res.status >= 300 && res.status < 400 && res.headers.get('location');
    if (!to) return { res, url: at };
    if (res.body) res.body.cancel().catch(() => {});
    at = publicURL(to, at);
  }
  return null;
}
// What may be passed on: only the kind that was asked for. Some servers send icons and drawings without the right label.
function allowed(as, type, url, res) {
  if (as === 'page') return !type || /^(text\/html|application\/xhtml\+xml)$/.test(type) ? 'text/plain' : '';
  if (as === 'css') return !type || /^(text\/|application\/octet-stream)/.test(type) && type !== 'text/html' ? 'text/plain' : '';
  if (Number(res.headers.get('content-length')) > MAX_IMAGE) return '';
  if (/^image\/[\w.+-]+$/.test(type)) return type;
  const kind = (url.pathname.match(/\.(ico|svg|png|jpe?g|webp|gif)$/i) || [])[1];
  if (!kind || /html/.test(type)) return '';
  return { ico: 'image/x-icon', svg: 'image/svg+xml', jpg: 'image/jpeg' }[kind.toLowerCase()] || `image/${kind.toLowerCase()}`;
}
async function passOn(address, as) {
  const got = await open(address, ACCEPT[as]);
  if (!got) return json({ ok: false, reason: 'closed' });
  const type = (got.res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase(), kind = allowed(as, type, got.url, got.res);
  const give = kind && got.res.body && (got.res.ok || as === 'page');
  if (!give && got.res.body) got.res.body.cancel().catch(() => {});
  return new Response(give ? got.res.body : null, { headers: {
    'content-type': kind || 'text/plain', 'x-site-status': String(got.res.status), 'x-site-url': got.url.href, 'x-site-type': type.replace(/[^\w/.+-]/g, '').slice(0, 80),
    'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-disposition': 'attachment', 'content-security-policy': "default-src 'none'; sandbox", 'x-robots-tag': 'noindex'
  } });
}
// Limits for each internet connection, counted in Cloudflare's own short-term cache (nothing is stored elsewhere).
async function tooMany(request, what, max, period, seconds) {
  try {
    const key = new Request(`https://brand-check.brandsbykasun.com/limit/${new URL(request.url).hostname}/${what}/${encodeURIComponent(request.headers.get('cf-connecting-ip') || 'unknown')}/${period}`);
    const had = await caches.default.match(key), n = had ? Number(await had.text()) || 0 : 0;
    if (n >= max) return true;
    await caches.default.put(key, new Response(String(n + 1), { headers: { 'cache-control': `max-age=${seconds}` } }));
  } catch (e) { /* counting never stops a check */ }
  return false;
}

export async function onRequestPost({ request }) {
  // Only this website's own page may ask.
  if (request.headers.get('origin') !== new URL(request.url).origin) return json({ ok: false, reason: 'refused' }, 403);
  let sent = {};
  try { sent = (await request.json()) || {}; } catch (e) { /* handled below */ }
  const address = String(sent.get || '').slice(0, 3000);
  if (!Object.hasOwn(ACCEPT, sent.as) || !publicURL(address)) return json({ ok: false, reason: 'address' }, 400);
  const now = new Date().toISOString();
  if (sent.start && await tooMany(request, 'sites', new URL(request.url).hostname.startsWith('brand-app.') ? 60 : SITES_A_DAY, now.slice(0, 10), 86400)) return json({ ok: false, reason: 'limit' }, 429);
  if (await tooMany(request, 'files', FILES_AN_HOUR, now.slice(0, 13), 3600)) return json({ ok: false, reason: 'busy' }, 429);
  try { return await passOn(address, sent.as); } catch (e) { return json({ ok: false, reason: 'closed' }); }
}
