// Studio panel — Cloudflare Worker (Stage 2, 2026-12-15)
//
// Serves the private dashboard at admin.brandsbykasun.com:
//   • "Sign in with Google": only ALLOWED_EMAIL gets in (signed session cookie, 7 days)
//   • /api/summary: live figures from Cloudflare Web Analytics, plus the site's
//     projects and file counts from the public GitHub repo
//
// Settings (Worker → Settings → Variables and Secrets). Names only, never values in code:
//   GOOGLE_CLIENT_ID      text    from Google Cloud → Credentials (OAuth client, Web application)
//   GOOGLE_CLIENT_SECRET  secret  same place
//   ALLOWED_EMAIL         text    the one Google account allowed in
//   CF_API_TOKEN          secret  Cloudflare API token with Account → Account Analytics → Read
//   ACCOUNT_ID            text    Cloudflare account ID
//   SITE_TAG              text    Web Analytics site tag for brandsbykasun.com
//
// Built into worker.js by build-worker.ps1, which adds PANEL_HTML (the dashboard page).

const GRAPHQL = 'https://api.cloudflare.com/client/v4/graphql';
const REPO = 'brandsbykasun/brandsbykasun-portfolio';
const SESSION_DAYS = 7;
const CACHE_SECONDS = 300;

export default {
  async fetch(request, env, ctx) {
    try {
      return await handle(request, env, ctx);
    } catch (err) {
      return new Response('Something went wrong in the panel. Try again in a minute.', { status: 500, headers: headers('text/plain') });
    }
  },
};

// ---------- routing ----------
async function handle(request, env, ctx) {
  const url = new URL(request.url);
  if (url.pathname === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n', { headers: headers('text/plain') });

  const missing = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'ALLOWED_EMAIL'].filter((k) => !env[k]);
  if (missing.length) return page(setupPage(missing), 503);

  if (url.pathname === '/login') return startLogin(url, env);
  if (url.pathname === '/auth/callback') return finishLogin(request, url, env);
  if (url.pathname === '/logout') return redirect('/', [cookie('panel_session', '', 0)]);

  const user = await readSession(request, env);
  if (!user) {
    if (url.pathname.startsWith('/api/')) return json({ error: 'signed-out' }, 401);
    return page(signInPage(url.searchParams.get('e'), url.searchParams.get('why')), 200);
  }
  if (url.pathname === '/api/summary') return summary(url, env, ctx);
  if (url.pathname === '/api/check-token') return checkToken(env);
  if (url.pathname === '/api/owner-device') return ownerDevice(request, url);
  if (url.pathname === '/' || url.pathname === '/index.html') return page(PANEL_HTML, 200);
  return new Response('Not found', { status: 404, headers: headers('text/plain') });
}

// ---------- responses ----------
function headers(type) {
  return {
    'content-type': `${type}; charset=utf-8`,
    'cache-control': 'no-store',
    'x-robots-tag': 'noindex, nofollow',
    'referrer-policy': 'no-referrer',
    'x-frame-options': 'DENY',
    'x-content-type-options': 'nosniff',
  };
}
const page = (body, status) => new Response(body, { status, headers: headers('text/html') });
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: headers('application/json') });
function redirect(location, cookies = []) {
  const h = new Headers(headers('text/plain'));
  h.set('location', location);
  cookies.forEach((c) => h.append('set-cookie', c));
  return new Response(null, { status: 302, headers: h });
}

// ---------- cookies and signed sessions ----------
function cookie(name, value, maxAge) {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}
// The "owner device" cookie lives on the whole site (brandsbykasun.com and subdomains).
// A Cloudflare Configuration Rule switches Web Analytics off for requests that carry it,
// so the owner's own visits are not counted. It holds no personal data: just "1".
const OWNER_COOKIE = 'kr_owner';
const OWNER_DAYS = 400;
function siteDomain(hostname) { return hostname.split('.').slice(-2).join('.'); }
function ownerCookie(url, on) {
  return `${OWNER_COOKIE}=${on ? '1' : ''}; Domain=${siteDomain(url.hostname)}; Path=/; Secure; SameSite=Lax; Max-Age=${on ? OWNER_DAYS * 86400 : 0}`;
}
function ownerDevice(request, url) {
  const excluded = readCookie(request, OWNER_COOKIE) === '1';
  if (request.method !== 'POST') return json({ excluded });
  const want = url.searchParams.get('exclude') === '1';
  const res = json({ excluded: want });
  const h = new Headers(res.headers);
  h.append('set-cookie', ownerCookie(url, want));
  // Remember an explicit "count me" choice, so signing in again doesn't undo it.
  h.append('set-cookie', cookie(`${OWNER_COOKIE}_off`, want ? '' : '1', want ? 0 : OWNER_DAYS * 86400));
  return new Response(res.body, { status: 200, headers: h });
}

function readCookie(request, name) {
  const all = request.headers.get('cookie') || '';
  for (const part of all.split(/;\s*/)) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i) === name) return decodeURIComponent(part.slice(i + 1));
  }
  return null;
}
const enc = (s) => new TextEncoder().encode(s);
function toB64url(bytes) {
  let s = '';
  new Uint8Array(bytes).forEach((b) => { s += String.fromCharCode(b); });
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(str) {
  const s = atob(str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
// The session key is derived from the Google client secret, so there's one secret fewer to manage.
async function sessionKey(env) {
  const raw = await crypto.subtle.digest('SHA-256', enc('studio-panel-session-v1:' + env.GOOGLE_CLIENT_SECRET));
  return crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
async function signSession(env, data) {
  const body = toB64url(enc(JSON.stringify(data)));
  const sig = await crypto.subtle.sign('HMAC', await sessionKey(env), enc(body));
  return `${body}.${toB64url(sig)}`;
}
async function readSession(request, env) {
  const token = readCookie(request, 'panel_session');
  if (!token) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  try {
    const ok = await crypto.subtle.verify('HMAC', await sessionKey(env), fromB64url(sig), enc(body));
    if (!ok) return null;
    const data = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    if (!data.exp || data.exp < Date.now() / 1000) return null;
    if (String(data.email).toLowerCase() !== String(env.ALLOWED_EMAIL).toLowerCase()) return null;
    return data;
  } catch (e) {
    return null;
  }
}
function randomHex(bytes) {
  return [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------- Google sign-in ----------
function startLogin(url, env) {
  const state = randomHex(16);
  const q = new URLSearchParams({
    client_id: String(env.GOOGLE_CLIENT_ID).trim(),
    redirect_uri: `${url.origin}/auth/callback`,
    response_type: 'code',
    scope: 'openid email',
    state,
    prompt: 'select_account',
  });
  return redirect(`https://accounts.google.com/o/oauth2/v2/auth?${q}`, [cookie('panel_state', state, 600)]);
}

async function finishLogin(request, url, env) {
  const clearState = cookie('panel_state', '', 0);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const saved = readCookie(request, 'panel_state');
  if (!code || !state || !saved || state !== saved) return redirect('/?e=state', [clearState]);

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: String(env.GOOGLE_CLIENT_ID).trim(),
      client_secret: String(env.GOOGLE_CLIENT_SECRET).trim(),
      redirect_uri: `${url.origin}/auth/callback`,
      grant_type: 'authorization_code',
    }),
  });
  // On failure, pass Google's short error code (never a key) back so the sign-in page can say why.
  const fail = (why) => redirect(`/?e=google&why=${encodeURIComponent(String(why).replace(/[^a-z_]/gi, '').slice(0, 40))}`, [clearState]);
  if (!res.ok) {
    let code = `status_${res.status}`;
    try { const body = await res.json(); if (body && body.error) code = body.error; } catch (e) {}
    return fail(code);
  }
  const tokens = await res.json();
  let claims;
  try {
    // The ID token comes straight from Google's token endpoint over HTTPS, so its contents can be trusted.
    claims = JSON.parse(new TextDecoder().decode(fromB64url(String(tokens.id_token).split('.')[1])));
  } catch (e) {
    return fail('no_id_token');
  }
  const now = Date.now() / 1000;
  const issuerOk = claims.iss === 'https://accounts.google.com' || claims.iss === 'accounts.google.com';
  if (!issuerOk) return fail('wrong_issuer');
  if (claims.aud !== String(env.GOOGLE_CLIENT_ID).trim()) return fail('wrong_client_id');
  if (!(claims.exp > now)) return fail('expired_token');
  const allowed = String(env.ALLOWED_EMAIL).trim().toLowerCase();
  if (!claims.email_verified || String(claims.email).toLowerCase() !== allowed) return redirect('/?e=denied', [clearState]);

  const session = await signSession(env, { email: allowed, exp: Math.floor(now) + SESSION_DAYS * 86400 });
  // Signing in also marks this browser as the owner's, so its visits stop being counted
  // (unless the owner has switched that off; the choice is kept in the same cookie).
  const cookies = [cookie('panel_session', session, SESSION_DAYS * 86400), clearState];
  if (readCookie(request, `${OWNER_COOKIE}_off`) !== '1') cookies.push(ownerCookie(url, true));
  return redirect('/', cookies);
}

// ---------- live figures ----------
async function summary(url, env, ctx) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const key = new Request(`${url.origin}/__panel-cache/summary-v2`);
  if (cache && !url.searchParams.has('fresh')) {
    const hit = await cache.match(key);
    if (hit) return json(await hit.json());
  }
  const out = { generated: new Date().toISOString(), errors: {} };
  const jobs = [repoStats(out), projectList(out)];
  if (env.CF_API_TOKEN && env.ACCOUNT_ID && env.SITE_TAG) jobs.push(analytics(env, out));
  else out.errors.analytics = 'Analytics not connected yet: CF_API_TOKEN, ACCOUNT_ID and SITE_TAG are needed.';
  await Promise.all(jobs);
  if (cache) {
    const stored = new Response(JSON.stringify(out), { headers: { 'content-type': 'application/json', 'cache-control': `max-age=${CACHE_SECONDS}` } });
    ctx.waitUntil(cache.put(key, stored));
  }
  return json(out);
}

// Signed-in only. Describes the stored analytics token's shape (never the token itself)
// and asks Cloudflare whether it is valid. The last 4 characters are what Cloudflare's own
// token list shows, so they can be matched against it.
async function checkToken(env) {
  const raw = env.CF_API_TOKEN == null ? '' : String(env.CF_API_TOKEN);
  const t = raw.trim();
  const shape = {
    present: raw.length > 0,
    length: t.length,
    startsWithCfut: t.startsWith('cfut_'),
    onlyTokenCharacters: /^[A-Za-z0-9_-]+$/.test(t),
    hadSpacesOrLineBreaksAroundIt: raw !== t,
    last4: t.slice(-4),
  };
  let verify = null;
  if (t) {
    try {
      const res = await fetch('https://api.cloudflare.com/client/v4/user/tokens/verify', { headers: { authorization: `Bearer ${t}` } });
      const body = await res.json();
      verify = { httpStatus: res.status, success: !!body.success, status: body.result && body.result.status, errors: (body.errors || []).map((e) => e.message).slice(0, 3) };
    } catch (err) {
      verify = { error: String(err.message || err).slice(0, 200) };
    }
  }
  return json({ shape, verify });
}

async function gql(env, query, variables) {
  const res = await fetch(GRAPHQL, {
    method: 'POST',
    // Trim: a pasted token often carries a stray space or line break, which makes the header invalid.
    headers: { authorization: `Bearer ${String(env.CF_API_TOKEN).trim()}`, 'content-type': 'application/json' },
    body: JSON.stringify({ query, variables }),
  });
  const data = await res.json();
  if (data.errors && data.errors.length) throw new Error(data.errors[0].message);
  if (!data.data || !data.data.viewer || !data.data.viewer.accounts.length) throw new Error('No data for this account.');
  return data.data.viewer.accounts[0];
}

// Clean start: the panel only counts visits from this moment on. Everything before it
// included the owner's own visits and setup tests, and Cloudflare can't delete old visits.
// Override with a STATS_FROM text setting (ISO time, e.g. 2026-12-15T15:45:00Z) to reset later.
const STATS_FROM_DEFAULT = '2026-12-15T15:35:00Z';
function statsFrom(env) {
  const t = Date.parse(String(env.STATS_FROM || STATS_FROM_DEFAULT).trim());
  return Number.isNaN(t) ? null : new Date(t);
}

// One query per section, so one failing section never hides the others.
// `bot: 0` leaves out traffic Cloudflare recognises as bots (the dashboard's "exclude bots").
function rumQuery(dataset, fields, { dims, order, limit }, bots = false) {
  return `query($a: string!, $s: string!, $from: Time!, $to: Time!) {
    viewer { accounts(filter: { accountTag: $a }) {
      rows: ${dataset}(
        filter: { AND: [{ datetime_geq: $from, datetime_leq: $to }, { siteTag: $s }${bots ? '' : ', { bot: 0 }'}] }
        limit: ${limit}${order ? `\n        orderBy: [${order}]` : ''}
      ) { ${fields}${dims ? ` dimensions { ${dims} }` : ''} }
    } }
  }`;
}

async function analytics(env, out) {
  const now = new Date();
  const start = statsFrom(env);
  const later = (a, b) => (b && b > a ? b : a);
  const day0 = later(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 29)), start);
  const week0 = later(new Date(now.getTime() - 7 * 86400000), start);
  out.statsFrom = start ? start.toISOString() : null;
  if (start && start > now) return; // nothing to count yet
  const vars = (from) => ({ a: String(env.ACCOUNT_ID).trim(), s: String(env.SITE_TAG).trim(), from: from.toISOString(), to: now.toISOString() });
  const PL = 'rumPageloadEventsAdaptiveGroups';
  const WV = 'rumWebVitalsEventsAdaptiveGroups';
  const LOADS = 'count sum { visits }';
  const VITALS = 'count quantiles { largestContentfulPaintP75 interactionToNextPaintP75 cumulativeLayoutShiftP75 }';
  // the days shown: from the clean start (or 30 days back) up to today
  const firstDay = Date.UTC(day0.getUTCFullYear(), day0.getUTCMonth(), day0.getUTCDate());
  const dayCount = Math.floor((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - firstDay) / 86400000) + 1;

  const sections = {
    traffic: [{ dims: 'date', order: 'date_ASC', limit: 60 }, PL, LOADS, day0, (rows) => {
      const byDate = Object.fromEntries(rows.map((r) => [r.dimensions.date, r]));
      return Array.from({ length: dayCount }, (_, i) => {
        const d = new Date(firstDay + i * 86400000).toISOString().slice(0, 10);
        const r = byDate[d];
        return { date: d, visits: r ? r.sum.visits : 0, views: r ? r.count : 0 };
      });
    }],
    pages: [{ dims: 'requestPath', order: 'count_DESC', limit: 60 }, PL, LOADS, day0,
      (rows) => rows.map((r) => ({ path: r.dimensions.requestPath, views: r.count, visits: r.sum.visits }))],
    sources: [{ dims: 'refererHost', order: 'sum_visits_DESC', limit: 20 }, PL, LOADS, day0,
      (rows) => rows.map((r) => ({ name: r.dimensions.refererHost || '', visits: r.sum.visits }))],
    countries: [{ dims: 'countryName', order: 'sum_visits_DESC', limit: 20 }, PL, LOADS, day0,
      (rows) => rows.map((r) => ({ name: r.dimensions.countryName || 'Unknown', visits: r.sum.visits }))],
    devices: [{ dims: 'deviceType', order: 'sum_visits_DESC', limit: 10 }, PL, LOADS, day0,
      (rows) => rows.map((r) => ({ type: r.dimensions.deviceType || 'unknown', visits: r.sum.visits }))],
    hours: [{ dims: 'datetimeHour', order: 'datetimeHour_ASC', limit: 200 }, PL, LOADS, week0, (rows) => {
      // Colombo is UTC+5:30, so each UTC hour starting at :00 lands at :30 local; count it in that local hour.
      const buckets = new Array(24).fill(0);
      rows.forEach((r) => {
        const t = new Date(r.dimensions.datetimeHour).getTime() + 5.5 * 3600000;
        buckets[new Date(t).getUTCHours()] += r.sum.visits;
      });
      return buckets;
    }],
    vitals: [{ limit: 1 }, WV, VITALS, day0, (rows) => {
      const r = rows[0];
      if (!r || !r.count) return null;
      return { samples: r.count, lcp: r.quantiles.largestContentfulPaintP75, inp: r.quantiles.interactionToNextPaintP75, cls: r.quantiles.cumulativeLayoutShiftP75 };
    }],
    vitalsDaily: [{ dims: 'date', order: 'date_ASC', limit: 60 }, WV, VITALS, day0,
      (rows) => rows.map((r) => ({ date: r.dimensions.date, lcp: r.quantiles.largestContentfulPaintP75 }))],
    vitalsPages: [{ dims: 'requestPath', order: 'count_DESC', limit: 12 }, WV, VITALS, day0,
      (rows) => rows.map((r) => ({ path: r.dimensions.requestPath, samples: r.count, lcp: r.quantiles.largestContentfulPaintP75, inp: r.quantiles.interactionToNextPaintP75, cls: r.quantiles.cumulativeLayoutShiftP75 }))],
  };

  out.botsExcluded = true;
  await Promise.all(Object.entries(sections).map(async ([name, [opts, dataset, fields, from, shape]]) => {
    try {
      let acc;
      try {
        acc = await gql(env, rumQuery(dataset, fields, opts), vars(from));
      } catch (err) {
        // If this dataset can't filter bots, fall back to all traffic (and say so).
        if (!/bot/i.test(String(err.message))) throw err;
        acc = await gql(env, rumQuery(dataset, fields, opts, true), vars(from));
        out.botsExcluded = false;
      }
      out[name] = shape(acc.rows || []);
    } catch (err) {
      out.errors[name] = String(err.message || err).slice(0, 200);
    }
  }));
}

async function repoStats(out) {
  try {
    const gh = { 'user-agent': 'studio-panel', accept: 'application/vnd.github+json' };
    const [treeRes, repoRes] = await Promise.all([
      fetch(`https://api.github.com/repos/${REPO}/git/trees/main?recursive=1`, { headers: gh }),
      fetch(`https://api.github.com/repos/${REPO}`, { headers: gh }),
    ]);
    if (!treeRes.ok || !repoRes.ok) throw new Error(`GitHub answered ${treeRes.status}/${repoRes.status}`);
    const tree = await treeRes.json();
    const repo = await repoRes.json();
    const files = tree.tree.filter((t) => t.type === 'blob');
    const media = files.filter((f) => /\.(webp|jpe?g|png|gif|mp4|webm)$/i.test(f.path));
    const sum = (list) => list.reduce((s, f) => s + (f.size || 0), 0);
    out.repo = {
      files: files.length,
      bytes: sum(files),
      media: media.length,
      mediaBytes: sum(media),
      historyKB: repo.size,
      largest: [...files].sort((a, b) => b.size - a.size).slice(0, 6).map((f) => ({ path: f.path, bytes: f.size })),
    };
  } catch (err) {
    out.errors.repo = String(err.message || err).slice(0, 200);
  }
}

async function projectList(out) {
  try {
    const res = await fetch(`https://raw.githubusercontent.com/${REPO}/main/data/projects.json`, { headers: { 'user-agent': 'studio-panel' } });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    const list = await res.json();
    // The site shows newest first: the build reverses the CMS order.
    out.projects = list.slice().reverse().map((p) => ({
      slug: p.slug, title: p.title, year: p.year, discipline: p.discipline,
      media: 1 + (Array.isArray(p.gallery) ? p.gallery.length : 0),
    }));
  } catch (err) {
    out.errors.projects = String(err.message || err).slice(0, 200);
  }
}

// ---------- small pages ----------
const SHELL_CSS = `*{box-sizing:border-box}
:root{--bg:#0b0b0c;--card:#141416;--line:#26262a;--ink:#f4f4f5;--muted:#8e8e98;--btn:#f4f4f5;--btn-ink:#0b0b0c}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--ink);font:15px/1.5 -apple-system,BlinkMacSystemFont,"SF Pro Text","Inter","Segoe UI",system-ui,sans-serif;-webkit-font-smoothing:antialiased;
  background-image:radial-gradient(60% 50% at 50% 0%,rgba(255,255,255,.06),transparent 70%)}
.box{width:min(400px,92vw);background:var(--card);border:1px solid var(--line);border-radius:20px;padding:34px 30px 28px;box-shadow:0 20px 60px rgba(0,0,0,.35)}
.logo{width:44px;height:44px;border-radius:12px;background:var(--ink);color:var(--bg);display:grid;place-items:center;font-weight:700;font-size:20px;margin-bottom:22px}
h1{margin:0;font-size:24px;font-weight:600;letter-spacing:-.02em}
.s{color:var(--muted);font-size:14px;margin:6px 0 26px}
a.btn{display:flex;align-items:center;justify-content:center;gap:10px;height:46px;border-radius:12px;background:var(--btn);color:var(--btn-ink);text-decoration:none;font-weight:600;font-size:15px}
a.btn:hover{opacity:.9}
.err{background:rgba(248,113,113,.12);color:#f87171;border-radius:10px;padding:10px 12px;font-size:13px;margin-bottom:16px}
.note{display:flex;gap:8px;align-items:center;font-size:12.5px;color:var(--muted);margin-top:18px;padding-top:16px;border-top:1px solid var(--line)}
.note svg{flex:none}
code{font:12px ui-monospace,"SF Mono",Consolas,monospace;background:rgba(127,127,127,.15);padding:2px 6px;border-radius:6px}`;

function signInPage(error, why) {
  const reasons = {
    invalid_client: 'Google did not accept the Client secret. Re-enter GOOGLE_CLIENT_SECRET in Cloudflare.',
    unauthorized_client: 'Google did not accept the Client ID. Check GOOGLE_CLIENT_ID in Cloudflare.',
    redirect_uri_mismatch: 'Google does not know this panel address yet. Check the redirect URI in Google Cloud.',
    invalid_grant: 'The sign-in code expired or was already used. Try again.',
    wrong_client_id: 'The sign-in was for a different Google client. Check GOOGLE_CLIENT_ID in Cloudflare.',
  };
  const messages = {
    denied: "That Google account can't open this panel.",
    state: 'The sign-in took too long or was interrupted. Try again.',
    google: "Google didn't confirm the sign-in. Try again.",
  };
  const code = String(why || '').replace(/[^a-z_]/gi, '').slice(0, 40);
  let text = messages[error] || '';
  if (error === 'google' && code) text = `${reasons[code] || messages.google} <span style="opacity:.7">(${code})</span>`;
  const err = text ? `<div class="err">${text}</div>` : '';
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><meta name="color-scheme" content="dark"><title>Sign in · Studio</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap"><style>${SHELL_CSS}</style></head>
<body><main class="box"><div class="logo">K</div><h1>Sign in to Studio</h1><div class="s">Kasun Ranawake · private workspace</div>${err}
<a class="btn" href="/login"><svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 38.4 44 33 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>Sign in with Google</a>
<div class="note"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>Only the studio's own Google account can open this panel. Protected by Google's 2-Step Verification.</div></main></body></html>`;
}

function setupPage(missing) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><meta name="color-scheme" content="dark"><title>Setup · Studio</title><style>${SHELL_CSS}</style></head>
<body><main class="box"><div class="logo">K</div><h1>Almost ready</h1><div class="s">These settings still need adding in Cloudflare (Worker → Settings → Variables and Secrets):</div>
<p>${missing.map((m) => `<code>${m}</code>`).join(' ')}</p></main></body></html>`;
}
