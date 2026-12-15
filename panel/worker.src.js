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
  return redirect('/', [cookie('panel_session', session, SESSION_DAYS * 86400), clearState]);
}

// ---------- live figures ----------
async function summary(url, env, ctx) {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const key = new Request(`${url.origin}/__panel-cache/summary-v1`);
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

// One query per section, so one failing section never hides the others.
function rumQuery(dataset, fields, { dims, order, limit }) {
  return `query($a: string!, $s: string!, $from: Time!, $to: Time!) {
    viewer { accounts(filter: { accountTag: $a }) {
      rows: ${dataset}(
        filter: { AND: [{ datetime_geq: $from, datetime_leq: $to }, { siteTag: $s }] }
        limit: ${limit}${order ? `\n        orderBy: [${order}]` : ''}
      ) { ${fields}${dims ? ` dimensions { ${dims} }` : ''} }
    } }
  }`;
}

async function analytics(env, out) {
  const now = new Date();
  const day0 = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 29));
  const week0 = new Date(now.getTime() - 7 * 86400000);
  const vars = (from) => ({ a: String(env.ACCOUNT_ID).trim(), s: String(env.SITE_TAG).trim(), from: from.toISOString(), to: now.toISOString() });
  const PL = 'rumPageloadEventsAdaptiveGroups';
  const WV = 'rumWebVitalsEventsAdaptiveGroups';
  const LOADS = 'count sum { visits }';
  const VITALS = 'count quantiles { largestContentfulPaintP75 interactionToNextPaintP75 cumulativeLayoutShiftP75 }';

  const sections = {
    traffic: [rumQuery(PL, LOADS, { dims: 'date', order: 'date_ASC', limit: 60 }), day0, (rows) => {
      const byDate = Object.fromEntries(rows.map((r) => [r.dimensions.date, r]));
      return Array.from({ length: 30 }, (_, i) => {
        const d = new Date(day0.getTime() + i * 86400000).toISOString().slice(0, 10);
        const r = byDate[d];
        return { date: d, visits: r ? r.sum.visits : 0, views: r ? r.count : 0 };
      });
    }],
    pages: [rumQuery(PL, LOADS, { dims: 'requestPath', order: 'count_DESC', limit: 60 }), day0,
      (rows) => rows.map((r) => ({ path: r.dimensions.requestPath, views: r.count, visits: r.sum.visits }))],
    sources: [rumQuery(PL, LOADS, { dims: 'refererHost', order: 'sum_visits_DESC', limit: 20 }), day0,
      (rows) => rows.map((r) => ({ name: r.dimensions.refererHost || '', visits: r.sum.visits }))],
    countries: [rumQuery(PL, LOADS, { dims: 'countryName', order: 'sum_visits_DESC', limit: 20 }), day0,
      (rows) => rows.map((r) => ({ name: r.dimensions.countryName || 'Unknown', visits: r.sum.visits }))],
    devices: [rumQuery(PL, LOADS, { dims: 'deviceType', order: 'sum_visits_DESC', limit: 10 }), day0,
      (rows) => rows.map((r) => ({ type: r.dimensions.deviceType || 'unknown', visits: r.sum.visits }))],
    hours: [rumQuery(PL, LOADS, { dims: 'datetimeHour', order: 'datetimeHour_ASC', limit: 200 }), week0, (rows) => {
      // Colombo is UTC+5:30, so each UTC hour starting at :00 lands at :30 local; count it in that local hour.
      const buckets = new Array(24).fill(0);
      rows.forEach((r) => {
        const t = new Date(r.dimensions.datetimeHour).getTime() + 5.5 * 3600000;
        buckets[new Date(t).getUTCHours()] += r.sum.visits;
      });
      return buckets;
    }],
    vitals: [rumQuery(WV, VITALS, { limit: 1 }), day0, (rows) => {
      const r = rows[0];
      if (!r) return null;
      return { samples: r.count, lcp: r.quantiles.largestContentfulPaintP75, inp: r.quantiles.interactionToNextPaintP75, cls: r.quantiles.cumulativeLayoutShiftP75 };
    }],
    vitalsDaily: [rumQuery(WV, VITALS, { dims: 'date', order: 'date_ASC', limit: 60 }), day0,
      (rows) => rows.map((r) => ({ date: r.dimensions.date, lcp: r.quantiles.largestContentfulPaintP75 }))],
    vitalsPages: [rumQuery(WV, VITALS, { dims: 'requestPath', order: 'count_DESC', limit: 12 }), day0,
      (rows) => rows.map((r) => ({ path: r.dimensions.requestPath, samples: r.count, lcp: r.quantiles.largestContentfulPaintP75, inp: r.quantiles.interactionToNextPaintP75, cls: r.quantiles.cumulativeLayoutShiftP75 }))],
  };

  await Promise.all(Object.entries(sections).map(async ([name, [query, from, shape]]) => {
    try {
      const acc = await gql(env, query, vars(from));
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
const SHELL_CSS = `*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#fff;color:#111;font:15px/1.5 "Segoe UI",system-ui,sans-serif}
.box{width:min(400px,90vw);border:1px solid #e6e6e3;border-radius:12px;padding:34px 30px}
b.w{display:block;font:400 30px/1 "Bebas Neue","Segoe UI",sans-serif;letter-spacing:.05em}
.s{font:400 10px/1 ui-monospace,Consolas,monospace;letter-spacing:.12em;text-transform:uppercase;color:#8a8a87;margin:8px 0 26px}
a.btn{display:flex;align-items:center;justify-content:center;gap:10px;height:46px;border-radius:8px;background:#111;color:#fff;text-decoration:none;font-weight:600}
.err{background:#fbeceb;color:#b3261e;border-radius:8px;padding:10px 12px;font-size:13px;margin-bottom:16px}
.note{font-size:12px;color:#8a8a87;margin-top:16px}
code{font:12px ui-monospace,Consolas,monospace;background:#f6f6f5;padding:1px 5px;border-radius:4px}`;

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
<meta name="robots" content="noindex,nofollow"><title>Sign in · Studio panel</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bebas+Neue&display=swap"><style>${SHELL_CSS}</style></head>
<body><main class="box"><b class="w">Kasun Ranawake</b><div class="s">Studio panel // private</div>${err}
<a class="btn" href="/login"><svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 38.4 44 33 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>Sign in with Google</a>
<div class="note">Only the studio's own Google account can open this panel.</div></main></body></html>`;
}

function setupPage(missing) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>Setup · Studio panel</title><style>${SHELL_CSS}</style></head>
<body><main class="box"><b class="w">Studio panel</b><div class="s">Almost ready</div>
<p>These settings still need adding in Cloudflare (Worker → Settings → Variables and Secrets):</p>
<p>${missing.map((m) => `<code>${m}</code>`).join(' ')}</p></main></body></html>`;
}
