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
//   DRIVE_KV              KV      (binding in wrangler.toml) Drive connection + sync progress, health history
//
// Drive sync (section below): each time the site is published, a GitHub Action calls
// /api/drive/hook (proven with GitHub's signed OIDC token, no shared secret) and the projects
// on the Work page are copied into the owner's Google Drive: new files added, changed files
// replaced, removed images taken out, every change written to "Change history.txt". No schedule.
// It uses Google's drive.file permission: the panel can only see the folders and files it made.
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
  // Once a day (wrangler.toml): a health check, so the Health page's log grid has a history.
  // It only reads; it changes nothing anywhere.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(health(env, null, ctx, 'daily').catch(() => {}));
  },
};

// ---------- routing ----------
async function handle(request, env, ctx) {
  const url = new URL(request.url);
  if (url.pathname === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n', { headers: headers('text/plain') });
  // Public: Google asks every published sign-in app for a privacy page on its own domain.
  if (url.pathname === '/privacy') return page(privacyPage(), 200);

  const missing = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'ALLOWED_EMAIL'].filter((k) => !env[k]);
  if (missing.length) return page(setupPage(missing), 503);

  // Called by the GitHub Action after each publish (checks GitHub's signed token itself).
  if (url.pathname === '/api/drive/hook') return driveHook(request, url, env);
  // Called once a day by the GitHub workflow that saves panel logs to the repo (same signed token).
  if (url.pathname === '/api/logs/export') return logsHook(request, url, env, 'export');
  if (url.pathname === '/api/logs/saved') return logsHook(request, url, env, 'saved');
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
  if (url.pathname === '/drive/connect') return startDriveConnect(url, env);
  if (url.pathname === '/api/drive/status') return json(await driveStatus(env));
  if (url.pathname === '/api/drive/files') return json(await driveFiles(env));
  if (url.pathname === '/api/health') return json(await health(env, url, ctx, 'open'));
  if (url.pathname === '/api/drive/sync' && request.method === 'POST') return json(await driveSync(env, 'manual', {}));
  if (url.pathname === '/api/drive/disconnect' && request.method === 'POST') return json(await driveDisconnect(env));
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
  // The same Google return address serves the Drive connection; its own state cookie tells them apart.
  const driveState = readCookie(request, 'drive_state');
  if (driveState && url.searchParams.get('state') === driveState) return finishDriveConnect(request, url, env);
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

// ---------- Google Drive sync ----------
// What it makes in the owner's Drive (all marked with appProperties, so the panel can find
// its own folders again even if they are renamed or moved):
//   brandsbykasun.com/
//     Work/
//       <Project title>/
//         Website copy/      ← the project's images and films as published + About this project.txt + Change history.txt
//         PNGs/              ← for the owner's finished images (the panel doesn't touch these)
//         Editable files/    ← for the owner's working files (the panel doesn't touch these)
//     Site backups/          ← a dated copy of the site's content files each time they change
// The source of truth is what was published: data/projects.json (the Work page) and each
// image or film, read from GitHub at the exact commit that was published.
const SITE = 'https://brandsbykasun.com';
const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const DRIVE_SCOPE = 'openid email https://www.googleapis.com/auth/drive.file';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
// Workers Free allows 50 outside requests per run; keep a margin. A run that runs out
// stops cleanly and the next round (the GitHub Action or "Sync now" calls again) carries on.
const DRIVE_BUDGET = 42;
const SUBFOLDERS = [['copy', 'Website copy'], ['pngs', 'PNGs'], ['edit', 'Editable files']];
const ROOT_NAME = 'brandsbykasun.com';
const DRIVE_VERSION = '2026-12-15.4';

async function sha256hex(text) {
  const d = await crypto.subtle.digest('SHA-256', enc(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// The Drive refresh token is stored encrypted (AES-GCM, key derived from the Google client secret).
async function driveKey(env) {
  const raw = await crypto.subtle.digest('SHA-256', enc('studio-panel-drive-v1:' + String(env.GOOGLE_CLIENT_SECRET).trim()));
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
async function sealToken(env, token) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await driveKey(env), enc(token));
  return { iv: toB64url(iv), data: toB64url(data) };
}
async function openToken(env, sealed) {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64url(sealed.iv) }, await driveKey(env), fromB64url(sealed.data));
  return new TextDecoder().decode(plain);
}

const kvGet = async (env, key) => { const v = await env.DRIVE_KV.get(key); return v ? JSON.parse(v) : null; };
const kvPut = (env, key, value) => env.DRIVE_KV.put(key, JSON.stringify(value));

// ----- connecting -----
function startDriveConnect(url, env) {
  if (!env.DRIVE_KV) return redirect('/?drive=nokv#drive');
  const state = randomHex(16);
  const q = new URLSearchParams({
    client_id: String(env.GOOGLE_CLIENT_ID).trim(),
    redirect_uri: `${url.origin}/auth/callback`,
    response_type: 'code',
    scope: DRIVE_SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    login_hint: String(env.ALLOWED_EMAIL).trim(),
    state,
  });
  return redirect(`https://accounts.google.com/o/oauth2/v2/auth?${q}`, [cookie('drive_state', state, 600)]);
}

async function finishDriveConnect(request, url, env) {
  const clear = cookie('drive_state', '', 0);
  const back = (why) => redirect(`/?drive=${why}#drive`, [clear]);
  if (!(await readSession(request, env))) return back('signin');
  if (url.searchParams.get('error')) return back('cancelled');
  const code = url.searchParams.get('code');
  if (!code) return back('cancelled');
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
  if (!res.ok) return back('google');
  const tokens = await res.json();
  let claims = {};
  try { claims = JSON.parse(new TextDecoder().decode(fromB64url(String(tokens.id_token).split('.')[1]))); } catch (e) { return back('google'); }
  const allowed = String(env.ALLOWED_EMAIL).trim().toLowerCase();
  if (claims.aud !== String(env.GOOGLE_CLIENT_ID).trim() || !claims.email_verified || String(claims.email).toLowerCase() !== allowed) return back('wrongaccount');
  // Google lets people untick the Drive box on the consent screen.
  if (!String(tokens.scope || '').split(' ').includes('https://www.googleapis.com/auth/drive.file')) return back('noscope');
  if (!tokens.refresh_token) return back('norefresh');
  await kvPut(env, 'drive:auth', { v: 1, token: await sealToken(env, tokens.refresh_token), email: allowed, connectedAt: new Date().toISOString() });
  return back('connected');
}

async function driveDisconnect(env) {
  if (!env.DRIVE_KV) return { ok: false };
  const auth = await kvGet(env, 'drive:auth');
  if (auth) {
    try {
      const token = await openToken(env, auth.token);
      await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }) });
    } catch (e) { /* already invalid: removing it is enough */ }
    await env.DRIVE_KV.delete('drive:auth');
  }
  return { ok: true, connected: false };
}

async function accessToken(env, auth, run) {
  run.used += 1;
  let refresh;
  try { refresh = await openToken(env, auth.token); } catch (e) { throw Object.assign(new Error('The saved Drive connection can no longer be read (the Google client secret changed). Connect Drive again.'), { reconnect: true }); }
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: String(env.GOOGLE_CLIENT_ID).trim(), client_secret: String(env.GOOGLE_CLIENT_SECRET).trim(), refresh_token: refresh, grant_type: 'refresh_token' }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    const reconnect = body.error === 'invalid_grant';
    throw Object.assign(new Error(reconnect ? 'Google ended the Drive connection (access removed or expired). Connect Drive again.' : `Google token error: ${body.error || res.status}`), { reconnect });
  }
  return body.access_token;
}

// ----- Drive calls (each counts against the run's budget) -----
async function drive(run, token, url, init = {}) {
  run.used += 1;
  const res = await fetch(url, { ...init, headers: { authorization: `Bearer ${token}`, ...(init.headers || {}) } });
  if (!res.ok) {
    let msg = `Drive answered ${res.status}`;
    try { const b = await res.json(); if (b.error && b.error.message) msg += `: ${b.error.message}`; } catch (e) {}
    throw new Error(msg.slice(0, 220));
  }
  return res.status === 204 ? null : res.json();
}
const FILE_FIELDS = 'id,name,mimeType,parents,size,createdTime,modifiedTime,appProperties';

async function listOwnFiles(run, token) {
  const files = [];
  let pageToken = '';
  do {
    const q = new URLSearchParams({ q: 'trashed = false', pageSize: '1000', fields: `nextPageToken,files(${FILE_FIELDS})`, spaces: 'drive' });
    if (pageToken) q.set('pageToken', pageToken);
    const page = await drive(run, token, `${DRIVE_API}/files?${q}`);
    files.push(...(page.files || []));
    pageToken = page.nextPageToken || '';
  } while (pageToken && run.used < run.budget - 4);
  return files;
}

async function createFolder(run, token, name, parent, props) {
  return drive(run, token, `${DRIVE_API}/files?fields=${FILE_FIELDS}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: parent ? [parent] : undefined, appProperties: props }),
  });
}

// Upload new content (no id) or a new version of an existing file (id). Drive keeps old versions.
async function uploadFile(run, token, { id, name, parent, mime, props, data }) {
  const meta = id ? { name, appProperties: props } : { name, parents: [parent], appProperties: props };
  const boundary = 'kr' + randomHex(12);
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n`,
    `--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`, data, `\r\n--${boundary}--`,
  ]);
  const url = id ? `${DRIVE_UPLOAD}/files/${id}?uploadType=multipart&fields=${FILE_FIELDS}` : `${DRIVE_UPLOAD}/files?uploadType=multipart&fields=${FILE_FIELDS}`;
  return drive(run, token, url, { method: id ? 'PATCH' : 'POST', headers: { 'content-type': `multipart/related; boundary=${boundary}` }, body });
}

async function renameFile(run, token, id, name) {
  return drive(run, token, `${DRIVE_API}/files/${id}?fields=${FILE_FIELDS}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
}

// ----- what the site has -----
function projectMedia(p) {
  const out = [];
  const add = (src, label) => {
    if (!src || typeof src !== 'string' || !src.startsWith('/') || out.some((m) => m.src === src)) return;
    out.push({ src, path: decodeURIComponent(src.slice(1)), name: decodeURIComponent(src.split('/').pop()), label });
  };
  add(p.cover, `Cover${p.coverAlt ? `: ${p.coverAlt}` : ''}`);
  (Array.isArray(p.gallery) ? p.gallery : []).forEach((g) => {
    add(g.src, [g.caption, g.alt].filter(Boolean).join(': '));
    add(g.poster, `Poster frame for ${decodeURIComponent(String(g.src || '').split('/').pop())}`);
  });
  return out;
}

function projectDetails(p, media) {
  const line = (k, v) => (v ? `${k}: ${v}\n` : '');
  const para = (k, v) => (v ? `\n${k}\n${v}\n` : '');
  return `${p.title}\n${p.discipline || ''}\n\n${line('Client', p.client)}${line('Year', p.year)}${line('Scope', p.scope)}${line('Category', p.category)}`
    + `Live page: ${SITE}/projects/${p.slug}/\n${para('Idea', p.idea)}${para('Summary', p.summary)}${para('Overview', p.overview)}`
    + `\nImages and films in this folder (in the order the site shows them)\n${media.map((m, i) => `${String(i + 1).padStart(2, '0')}. ${m.name}${m.label ? ` — ${m.label}` : ''}`).join('\n')}\n`
    + `\nCopied from brandsbykasun.com by the Studio panel each time the site is published. What changed, and when, is in "Change history.txt".\n`;
}

const clip = (s, n = 100) => String(s == null ? '' : s).slice(0, n);
// Sri Lanka time (UTC+5:30), for file names and the change history.
const lkTime = (d = new Date()) => new Date(new Date(d).getTime() + 5.5 * 3600000);
function nowLabel() { return lkTime().toISOString().slice(0, 16).replace('T', ' ').replace(':', '.'); }
function historyStamp(d) {
  const t = lkTime(d);
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][t.getUTCMonth()];
  return `${t.getUTCDate()} ${mon} ${t.getUTCFullYear()}, ${String(t.getUTCHours()).padStart(2, '0')}:${String(t.getUTCMinutes()).padStart(2, '0')}`;
}
function historyText(title, entries) {
  // entries: [{ at, lines: [...] }], newest first
  return `${title} — change history\nKept by the Studio panel. Newest first. Times are Sri Lanka time.\n`
    + entries.map((e) => `\n${historyStamp(e.at)}\n${e.lines.map((l) => `  • ${l}`).join('\n')}\n`).join('');
}

// ----- who may trigger a copy: GitHub Actions, proven with GitHub's signed OIDC token -----
// No shared secret: GitHub signs a short-lived token that names the repository, branch and
// commit. The panel checks the signature against GitHub's public keys.
const GH_OIDC_ISSUER = 'https://token.actions.githubusercontent.com';
const GH_OIDC_JWKS = 'https://token.actions.githubusercontent.com/.well-known/jwks';
async function verifyGithubToken(request, url, only = {}) {
  const m = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') || '');
  if (!m) throw new Error('no token');
  const [h, p, s] = m[1].trim().split('.');
  if (!h || !p || !s) throw new Error('bad token');
  const header = JSON.parse(new TextDecoder().decode(fromB64url(h)));
  const claims = JSON.parse(new TextDecoder().decode(fromB64url(p)));
  if (header.alg !== 'RS256') throw new Error('bad algorithm');
  const jwks = await (await fetch(GH_OIDC_JWKS, { cf: { cacheTtl: 3600 } })).json();
  const jwk = (jwks.keys || []).find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('unknown key');
  const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, fromB64url(s), enc(`${h}.${p}`));
  if (!ok) throw new Error('bad signature');
  const now = Date.now() / 1000;
  if (claims.iss !== GH_OIDC_ISSUER) throw new Error('wrong issuer');
  if (claims.aud !== url.origin) throw new Error('wrong audience');
  if (!(claims.exp > now) || (claims.nbf && claims.nbf > now + 60)) throw new Error('expired');
  if (claims.repository !== REPO || claims.ref !== 'refs/heads/main') throw new Error('wrong repository or branch');
  if (!(only.events || ['push', 'workflow_dispatch']).includes(claims.event_name)) throw new Error('wrong event');
  if (only.workflow && !String(claims.workflow_ref || '').startsWith(`${REPO}/.github/workflows/${only.workflow}@`)) throw new Error('wrong workflow');
  if (!/^[0-9a-f]{40}$/.test(String(claims.sha))) throw new Error('no commit');
  return claims;
}

async function driveHook(request, url, env) {
  if (request.method !== 'POST') return json({ error: 'POST only' }, 405);
  let claims;
  try { claims = await verifyGithubToken(request, url); } catch (err) { return json({ ok: false, error: `not allowed: ${err.message}` }, 403); }
  let body = {};
  try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'bad body' }, 400); }
  if (body.sha !== claims.sha || !body.files || typeof body.files !== 'object') return json({ ok: false, error: 'body does not match the signed commit' }, 400);
  return json(await driveSync(env, 'publish', { sha: claims.sha, files: body.files }));
}

// "Sync now" in the panel: read what main holds right now from GitHub.
async function mainSnapshot(run) {
  const gh = { 'user-agent': 'studio-panel', accept: 'application/vnd.github+json' };
  run.used += 1;
  const c = await fetch(`https://api.github.com/repos/${REPO}/commits/main`, { headers: gh });
  if (!c.ok) throw new Error(`GitHub answered ${c.status}. Try again in a few minutes.`);
  const commit = await c.json();
  run.used += 1;
  const t = await fetch(`https://api.github.com/repos/${REPO}/git/trees/${commit.commit.tree.sha}?recursive=1`, { headers: gh });
  if (!t.ok) throw new Error(`GitHub answered ${t.status}. Try again in a few minutes.`);
  const tree = await t.json();
  const files = {};
  tree.tree.filter((x) => x.type === 'blob' && (x.path.startsWith('assets/') || x.path === 'data/projects.json')).forEach((x) => { files[x.path] = { sha: x.sha, size: x.size }; });
  return { sha: commit.sha, files };
}

const rawUrl = (sha, path) => `https://raw.githubusercontent.com/${REPO}/${sha}/${path.split('/').map(encodeURIComponent).join('/')}`;

// ----- one sync run -----
// Copies the published Work page (at commit `sha`) to Drive. Change detection uses GitHub's
// file ids (blob sha): an unchanged file costs nothing. Changed files replace the Drive file
// in place; images taken out of a project are taken out of its Website copy (to Drive's
// trash). Every change is written to the project's "Change history.txt".
async function driveSync(env, trigger, opts) {
  if (!env.DRIVE_KV) return { ok: false, connected: false, error: 'Drive storage (DRIVE_KV) is not set up.' };
  const auth = await kvGet(env, 'drive:auth');
  if (!auth) return { ok: false, connected: false };
  // One sync at a time. KV has no atomic lock, so write a token, wait, and read it back:
  // of two runs starting together, only the last writer goes ahead.
  if (await env.DRIVE_KV.get('drive:lock')) return { ok: true, busy: true, remaining: true };
  const lockId = randomHex(8);
  try { await env.DRIVE_KV.put('drive:lock', lockId, { expirationTtl: 90 }); } catch (e) { return { ok: true, busy: true, remaining: true }; }
  await new Promise((res) => setTimeout(res, env.LOCK_WAIT_MS == null ? 700 : Number(env.LOCK_WAIT_MS)));
  if ((await env.DRIVE_KV.get('drive:lock')) !== lockId) return { ok: true, busy: true, remaining: true };

  const state = (await kvGet(env, 'drive:state')) || {};
  state.history = state.history || {};
  state.dirty = state.dirty || {};
  const run = { used: 0, budget: DRIVE_BUDGET };
  const report = { at: new Date().toISOString(), trigger, folders: 0, uploaded: 0, updated: 0, removed: 0, cleaned: 0, changes: [], errors: [] };
  const seen = { files: null, projects: null, root: null };
  const note = (slug, line) => {
    const h = (state.history[slug] = state.history[slug] || []);
    if (!h[0] || h[0].run !== report.at) h.unshift({ at: report.at, run: report.at, lines: [] });
    h[0].lines.push(line);
    if (h.length > 300) h.length = 300;
    state.dirty[slug] = true;
    if (report.changes.length < 40) report.changes.push(line);
  };
  try {
    const snap = opts.sha && opts.files ? { sha: opts.sha, files: opts.files } : await mainSnapshot(run);
    const blobs = snap.files;
    const pjBlob = blobs['data/projects.json'];
    if (!pjBlob) throw new Error('data/projects.json is missing from the commit.');
    run.used += 1;
    const pjRes = await fetch(rawUrl(snap.sha, 'data/projects.json'), { headers: { 'user-agent': 'studio-panel' } });
    if (!pjRes.ok) throw new Error(`Couldn't read the Work page list (GitHub answered ${pjRes.status}).`);
    const pjText = await pjRes.text();
    const projects = JSON.parse(pjText).filter((p) => p && p.slug).slice().reverse(); // newest first, as on the Work page
    seen.projects = projects;
    report.commit = snap.sha.slice(0, 7);

    const token = await accessToken(env, auth, run);
    const files = await listOwnFiles(run, token);
    seen.files = files;
    const byCreated = (a, b) => String(a.createdTime).localeCompare(String(b.createdTime));
    const find = (pred) => files.filter((f) => f.appProperties && pred(f.appProperties, f)).sort(byCreated)[0] || null;
    const left = (cost) => run.budget - run.used >= cost;
    const out = () => { throw Object.assign(new Error('budget'), { budget: true }); };
    const patch = (id, query, body) => drive(run, token, `${DRIVE_API}/files/${id}?${query}fields=${FILE_FIELDS}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const trash = async (f) => { await patch(f.id, '', { trashed: true }); files.splice(files.indexOf(f), 1); };

    // Self-repair: anything the panel made twice (two runs overlapping) → keep the oldest,
    // move a doubled folder's contents into it, and send the extra to Drive's trash.
    const IDENT = { root: [], work: [], backups: [], project: ['kr_slug'], sub: ['kr_slug', 'kr_sub'], details: ['kr_slug'], history: ['kr_slug'], media: ['kr_slug', 'kr_src'], backup: ['kr_hash'] };
    for (const kind of Object.keys(IDENT)) {
      const groups = {};
      files.filter((f) => f.appProperties && f.appProperties.kr_kind === kind).forEach((f) => {
        const k = IDENT[kind].map((prop) => f.appProperties[prop] || '').join('|');
        (groups[k] = groups[k] || []).push(f);
      });
      for (const list of Object.values(groups)) {
        if (list.length < 2) continue;
        list.sort(byCreated);
        for (const extra of list.slice(1)) {
          if (extra.mimeType === FOLDER_MIME) {
            for (const child of files.filter((c) => (c.parents || []).includes(extra.id))) {
              if (!left(2)) out();
              await patch(child.id, `addParents=${list[0].id}&removeParents=${extra.id}&`, {});
              child.parents = [list[0].id];
            }
          }
          if (!left(2)) out();
          await trash(extra);
          report.cleaned += 1;
        }
      }
    }

    const ensureFolder = async (props, name, parentId) => {
      let f = find((a) => Object.keys(props).every((k) => a[k] === props[k]));
      if (f && f.mimeType !== FOLDER_MIME) f = null;
      if (!f) {
        if (!left(1)) out();
        f = await createFolder(run, token, name, parentId, props);
        files.push(f);
        report.folders += 1;
      } else if (f.name !== name && props.kr_kind === 'project') {
        if (!left(1)) out();
        note(props.kr_slug, `Project renamed: "${f.name}" → "${name}"`);
        await patch(f.id, '', { name });
        f.name = name;
      }
      return f;
    };

    const root = await ensureFolder({ kr_kind: 'root' }, ROOT_NAME, null);
    const work = await ensureFolder({ kr_kind: 'work' }, 'Work', root.id);
    const backups = await ensureFolder({ kr_kind: 'backups' }, 'Site backups', root.id);
    state.rootId = root.id;
    seen.root = root;

    // Site backups: a dated copy of the Work page data each time it changes.
    if (!find((a) => a.kr_kind === 'backup' && a.kr_hash === clip(pjBlob.sha, 40))) {
      if (!left(1)) out();
      const f = await uploadFile(run, token, { name: `Work page data ${nowLabel()}.json`, parent: backups.id, mime: 'application/json', props: { kr_kind: 'backup', kr_hash: clip(pjBlob.sha, 40) }, data: pjText });
      files.push(f);
    }

    for (const p of projects) {
      const slug = clip(p.slug, 60);
      const isNew = !find((a) => a.kr_kind === 'project' && a.kr_slug === slug);
      const folder = await ensureFolder({ kr_kind: 'project', kr_slug: slug }, clip(p.title || p.slug, 120), work.id);
      const subs = {};
      for (const [sub, name] of SUBFOLDERS) subs[sub] = await ensureFolder({ kr_kind: 'sub', kr_slug: slug, kr_sub: sub }, name, folder.id);
      // A project copied before change history existed starts its history with its first copy.
      if (!isNew && !(state.history[slug] || []).length) {
        state.history[slug] = [{ at: folder.createdTime || report.at, run: 'first', lines: ['First copy made from the Work page'] }];
        state.dirty[slug] = true;
      }
      if (isNew) note(slug, `Added to the Work page: "${p.title}"`);

      const media = projectMedia(p);
      for (const m of media) {
        const b = blobs[m.path];
        if (!b) { report.errors.push(`${p.title}: ${m.name} is listed on the Work page but missing from the site files`); continue; }
        const existing = find((a) => a.kr_kind === 'media' && a.kr_slug === slug && a.kr_src === clip(m.src));
        const a = existing && existing.appProperties;
        if (a && a.kr_blob === b.sha) continue; // unchanged: nothing to do
        if (a && !a.kr_blob && String(existing.size) === String(b.size)) {
          // copied before GitHub ids were used: same size, so just remember the id
          if (!left(1)) out();
          const f = await patch(existing.id, '', { appProperties: { kr_blob: b.sha } });
          existing.appProperties = f.appProperties;
          continue;
        }
        if (!left(2)) out();
        run.used += 1;
        const res = await fetch(rawUrl(snap.sha, m.path), { headers: { 'user-agent': 'studio-panel' } });
        if (!res.ok) { report.errors.push(`${p.title}: ${m.name} couldn't be read (GitHub answered ${res.status})`); continue; }
        const data = await res.arrayBuffer();
        const mime = /\.mp4$/i.test(m.name) ? 'video/mp4' : /\.webp$/i.test(m.name) ? 'image/webp' : /\.png$/i.test(m.name) ? 'image/png' : /\.jpe?g$/i.test(m.name) ? 'image/jpeg' : (res.headers.get('content-type') || 'application/octet-stream').split(';')[0];
        const props = { kr_kind: 'media', kr_slug: slug, kr_src: clip(m.src), kr_blob: b.sha, kr_size: String(data.byteLength) };
        const f = await uploadFile(run, token, { id: existing && existing.id, name: m.name, parent: subs.copy.id, mime, props, data });
        if (existing) {
          existing.appProperties = f.appProperties; existing.size = f.size;
          report.updated += 1;
          note(slug, `Replaced ${m.name} with the new version`);
        } else {
          files.push(f);
          report.uploaded += 1;
          note(slug, isNew ? `Copied ${m.name}` : `Added ${m.name}`);
        }
      }
      // Taken out of the project on the site → taken out of its Website copy.
      const wanted = new Set(media.map((m) => clip(m.src)));
      for (const f of files.filter((x) => x.appProperties && x.appProperties.kr_kind === 'media' && x.appProperties.kr_slug === slug && !wanted.has(x.appProperties.kr_src))) {
        if (!left(1)) out();
        await trash(f);
        report.removed += 1;
        note(slug, `Removed ${f.name} (no longer in the project)`);
      }

      const text = projectDetails(p, media);
      const tHash = (await sha256hex(text)).slice(0, 40);
      const about = find((a) => a.kr_kind === 'details' && a.kr_slug === slug);
      if (!about || about.appProperties.kr_hash !== tHash) {
        if (!left(1)) out();
        const f = await uploadFile(run, token, { id: about && about.id, name: 'About this project.txt', parent: subs.copy.id, mime: 'text/plain; charset=UTF-8', props: { kr_kind: 'details', kr_slug: slug, kr_hash: tHash }, data: text });
        if (!about) files.push(f); else { about.appProperties = f.appProperties; if (!isNew) note(slug, 'Project details updated (text, captions or order)'); }
      }

      if (state.dirty[slug]) {
        if (!left(1)) out();
        const hist = find((a) => a.kr_kind === 'history' && a.kr_slug === slug);
        const f = await uploadFile(run, token, { id: hist && hist.id, name: 'Change history.txt', parent: subs.copy.id, mime: 'text/plain; charset=UTF-8', props: { kr_kind: 'history', kr_slug: slug }, data: historyText(p.title, state.history[slug] || []) });
        if (!hist) files.push(f);
        delete state.dirty[slug];
      }
    }

    // Projects taken off the Work page: their Drive copy is kept, and the history says so once.
    const live = new Set(projects.map((p) => clip(p.slug, 60)));
    for (const f of files.filter((x) => x.appProperties && x.appProperties.kr_kind === 'project' && !live.has(x.appProperties.kr_slug))) {
      const slug = f.appProperties.kr_slug;
      const h = state.history[slug] || [];
      if (h[0] && /no longer on the Work page/i.test(h[0].lines.join(' '))) continue;
      note(slug, 'No longer on the Work page (this copy is kept)');
      const copy = find((a) => a.kr_kind === 'sub' && a.kr_slug === slug && a.kr_sub === 'copy');
      if (copy) {
        if (!left(1)) out();
        const hist = find((a) => a.kr_kind === 'history' && a.kr_slug === slug);
        await uploadFile(run, token, { id: hist && hist.id, name: 'Change history.txt', parent: copy.id, mime: 'text/plain; charset=UTF-8', props: { kr_kind: 'history', kr_slug: slug }, data: historyText(f.name, state.history[slug]) });
        delete state.dirty[slug];
      }
    }
    state.commit = snap.sha;
    report.remaining = false;
  } catch (err) {
    if (err.budget) {
      report.remaining = true; // the next round carries on
    } else {
      report.errors.push(String(err.message || err).slice(0, 220));
      report.remaining = false;
      if (err.reconnect) { auth.broken = err.message; await kvPut(env, 'drive:auth', auth); }
    }
  } finally {
    if ((await env.DRIVE_KV.get('drive:lock')) === lockId) await env.DRIVE_KV.delete('drive:lock').catch(() => {});
  }
  if (seen.files && seen.projects && seen.root) state.summary = summarize(seen.files, seen.projects, seen.root);
  report.requests = run.used;
  state.lastSync = report.at;
  state.inProgress = !!report.remaining;
  state.lastRun = report; // the latest run, kept as status (not a log)
  state.runs = keepLog([report, ...(state.runs || [])], (await logMarks(env)).drive).slice(0, 200);
  if (!report.remaining && !report.errors.length) state.lastSuccess = report.at;
  await kvPut(env, 'drive:state', state);
  return { ok: !report.errors.length, connected: true, remaining: report.remaining, report, state: publicState(state) };
}

function summarize(files, projects, root) {
  const media = files.filter((f) => f.appProperties && f.appProperties.kr_kind === 'media');
  const folderOf = (slug) => files.find((f) => f.appProperties && f.appProperties.kr_kind === 'project' && f.appProperties.kr_slug === slug);
  return {
    rootId: root.id,
    files: media.length,
    bytes: media.reduce((s, f) => s + Number(f.size || 0), 0),
    projects: projects.map((p) => {
      const mine = media.filter((f) => f.appProperties.kr_slug === p.slug);
      const folder = folderOf(p.slug);
      return { slug: p.slug, title: p.title, onSite: projectMedia(p).length, inDrive: mine.length, bytes: mine.reduce((s, f) => s + Number(f.size || 0), 0), folderId: folder ? folder.id : null };
    }),
  };
}

function publicState(state) {
  return {
    rootId: state.rootId || null,
    lastSync: state.lastSync || null,
    lastSuccess: state.lastSuccess || null,
    commit: state.commit ? state.commit.slice(0, 7) : null,
    inProgress: !!state.inProgress,
    summary: state.summary || null,
    lastRun: state.lastRun || (state.runs || [])[0] || null,
    runs: inWeek(state.runs),
  };
}

// Signed-in only: everything the panel itself has in Drive (it can't see anything else).
async function driveFiles(env) {
  if (!env.DRIVE_KV) return { error: 'no storage' };
  const auth = await kvGet(env, 'drive:auth');
  if (!auth) return { connected: false };
  const run = { used: 0, budget: 30 };
  const token = await accessToken(env, auth, run);
  const files = await listOwnFiles(run, token);
  return { version: DRIVE_VERSION, count: files.length, files: files.map((f) => ({ id: f.id, name: f.name, folder: f.mimeType === FOLDER_MIME, parent: (f.parents || [])[0], created: f.createdTime, size: f.size, p: f.appProperties || null })) };
}

async function driveStatus(env) {
  if (!env.DRIVE_KV) return { available: false, connected: false };
  const [auth, state] = await Promise.all([kvGet(env, 'drive:auth'), kvGet(env, 'drive:state')]);
  const out = { available: true, connected: !!auth, version: DRIVE_VERSION, ...publicState(state || {}) };
  if (!auth) return out;
  out.email = auth.email;
  out.connectedAt = auth.connectedAt;
  out.reconnect = auth.broken || null;
  if (auth.broken) return out;
  try {
    const run = { used: 0, budget: 4 };
    const token = await accessToken(env, auth, run);
    const about = await drive(run, token, `${DRIVE_API}/about?fields=storageQuota`);
    const q = about.storageQuota || {};
    out.quota = { used: Number(q.usage || 0), limit: Number(q.limit || 0) };
  } catch (err) {
    out.quotaError = String(err.message || err).slice(0, 200);
    if (err.reconnect) { auth.broken = err.message; await kvPut(env, 'drive:auth', auth); out.reconnect = err.message; }
  }
  return out;
}

// ---------- Health: one place for everything that can go wrong ----------
// Real checks only, each with where it comes from and how to fix it. Sources:
//   the live site (brandsbykasun.com), Cloudflare DNS + email records (public DNS over HTTPS),
//   the domain at the registry (Namecheap's records, via the public .com RDAP service),
//   GitHub (builds and the Drive automation, public API), Cloudflare (the panel's own
//   errors, the analytics token) and Drive sync (the panel's own state).
// Runs when the panel opens (at most every 10 minutes), on "Check now", and once a day
// (cron) so the log grid has a history. Results are kept in KV (health:last, health:history).
const SITE_HOST = 'brandsbykasun.com';
const HEALTH_FRESH_MS = 10 * 60 * 1000;
const HEALTH_KEEP = 400; // size guard only: the panel keeps 7 days (see Logs below)

async function healthRun(env, trigger) {
  const at = new Date().toISOString();
  const checks = [];
  const add = (group, id, name, source, status, detail, fix) => checks.push({ group, id, name, source, status, detail: clip(detail, 240), fix: fix ? clip(fix, 300) : '' });
  const timed = async (url, init = {}) => {
    const t = Date.now();
    try {
      const r = await fetch(url, { redirect: 'manual', headers: { 'user-agent': 'studio-panel-health' }, ...init });
      return { r, ms: Date.now() - t };
    } catch (err) { return { err: String(err.message || err), ms: Date.now() - t }; }
  };
  const drain = async (r) => { try { if (r && r.body && r.body.cancel) await r.body.cancel(); } catch (e) {} };

  // ---- Website ----
  let projects = [];
  try {
    const pr = await fetch(`https://raw.githubusercontent.com/${REPO}/main/data/projects.json`, { headers: { 'user-agent': 'studio-panel' } });
    // Up to 10 projects are checked per run, to stay inside the free plan's 50 requests.
    projects = pr.ok ? (await pr.json()).filter((p) => p && p.slug).slice(-10) : [];
  } catch (e) { projects = []; }
  const W = 'Website';
  const home = await timed(`https://${SITE_HOST}/`);
  if (home.err || home.r.status !== 200) {
    add(W, 'home', 'Homepage loads', `brandsbykasun.com/ (Cloudflare Pages)`, 'error', home.err || `Answered ${home.r.status}`, 'Check the latest site build in Cloudflare → Workers & Pages → brandsbykasun-portfolio → Deployments.');
  } else {
    const text = await home.r.text();
    const ok = /<title>/i.test(text);
    add(W, 'home', 'Homepage loads', 'brandsbykasun.com/ (Cloudflare Pages)', ok ? (home.ms > 2500 ? 'warn' : 'ok') : 'error',
      ok ? `200 in ${home.ms} ms${home.ms > 2500 ? ' (slow from Cloudflare\'s side)' : ''}` : 'The page came back without its content', ok ? (home.ms > 2500 ? 'Usually temporary. If it stays slow, check the latest deploy.' : '') : 'Check the latest site build.');
    // security headers, read from the homepage response
    const S = 'Security';
    const hh = home.r.headers;
    const hsts = hh.get('strict-transport-security') || '';
    const maxAge = Number((/max-age=(\d+)/.exec(hsts) || [])[1] || 0);
    add(S, 'hsts', 'Browsers forced to HTTPS (HSTS)', 'GitHub → build.js writes _headers → Cloudflare Pages', maxAge >= 31536000 ? 'ok' : hsts ? 'warn' : 'error', hsts || 'Header missing', maxAge >= 31536000 ? '' : 'build.js should write Strict-Transport-Security: max-age=31536000; includeSubDomains into _headers.');
    add(S, 'nosniff', 'File types can\'t be guessed (nosniff)', 'GitHub → build.js → _headers', /nosniff/i.test(hh.get('x-content-type-options') || '') ? 'ok' : 'warn', hh.get('x-content-type-options') || 'Header missing', 'Add X-Content-Type-Options: nosniff in build.js (_headers).');
    const frame = hh.get('x-frame-options') || '';
    const csp = hh.get('content-security-policy') || '';
    add(S, 'frames', 'Site can\'t be framed by other sites', 'GitHub → build.js → _headers', frame || /frame-ancestors/i.test(csp) ? 'ok' : 'warn', frame ? `X-Frame-Options: ${frame}` : csp ? 'via CSP' : 'Header missing', 'Add X-Frame-Options: SAMEORIGIN in build.js (_headers).');
    add(S, 'referrer', 'Referrer policy', 'GitHub → build.js → _headers', hh.get('referrer-policy') ? 'ok' : 'warn', hh.get('referrer-policy') || 'Header missing', 'Add Referrer-Policy: strict-origin-when-cross-origin in build.js (_headers).');
    add(S, 'permissions', 'Camera, microphone and location blocked', 'GitHub → build.js → _headers', hh.get('permissions-policy') ? 'ok' : 'warn', hh.get('permissions-policy') || 'Header missing', 'Add Permissions-Policy in build.js (_headers).');
    add(S, 'csp', 'Content Security Policy (limits which scripts can run)', 'GitHub → build.js → _headers', csp ? 'ok' : 'warn', csp ? clip(csp, 160) : 'Not set. The site works, but this is the strongest protection against injected scripts.',
      csp ? '' : 'Ask Claude to add a Content-Security-Policy to build.js (_headers). It needs testing on a preview branch first, so nothing on the site breaks.');
  }
  const pages = [['/work/', 'Work page'], ['/about/', 'Studio page']].concat(projects.map((p) => [`/projects/${p.slug}/`, `Project: ${p.title}`]));
  const pageResults = await Promise.all(pages.map(([path]) => timed(`https://${SITE_HOST}${path}`, { method: 'HEAD' })));
  pages.forEach(([path, name], i) => {
    const { r, err, ms } = pageResults[i];
    const st = err ? 'error' : r.status === 200 ? 'ok' : 'error';
    add(W, `page:${path}`, `${name} loads`, `brandsbykasun.com${path}`, st, err || `${r.status} in ${ms} ms`, st === 'ok' ? '' : 'Check this page in the latest site build (Cloudflare Pages deployments), or that the project exists in data/projects.json.');
  });
  const covers = projects.map((p) => p.cover).filter(Boolean);
  const coverResults = await Promise.all(covers.map((c) => timed(`https://${SITE_HOST}${c}`, { method: 'HEAD' })));
  const brokenCovers = covers.filter((c, i) => coverResults[i].err || coverResults[i].r.status !== 200);
  add(W, 'covers', 'Work page images load', 'brandsbykasun.com/assets (from GitHub assets/)', covers.length ? (brokenCovers.length ? 'error' : 'ok') : 'info',
    covers.length ? (brokenCovers.length ? `Missing: ${brokenCovers.join(', ')}` : `${covers.length} of ${covers.length} cover images load`) : 'No projects found to check',
    brokenCovers.length ? 'The image is listed in Pages CMS but the file is missing in assets/. Upload it again in Pages CMS.' : '');
  const missing = await timed(`https://${SITE_HOST}/health-check-missing-page/`, { method: 'HEAD' });
  add(W, 'notfound', 'Missing pages show "not found" (404)', 'brandsbykasun.com/404.html', !missing.err && missing.r.status === 404 ? 'ok' : 'warn', missing.err || `A missing page answered ${missing.r.status}`, 'build.js should output 404.html so Cloudflare Pages answers 404.');
  const sm = await timed(`https://${SITE_HOST}/sitemap.xml`);
  if (sm.err || sm.r.status !== 200) add(W, 'sitemap', 'Sitemap for Google', 'brandsbykasun.com/sitemap.xml (written by build.js)', 'error', sm.err || `Answered ${sm.r.status}`, 'build.js should write sitemap.xml; check the latest build.');
  else {
    const xml = await sm.r.text();
    const absent = projects.filter((p) => !xml.includes(`/projects/${p.slug}/`)).map((p) => p.title);
    add(W, 'sitemap', 'Sitemap lists every project', 'brandsbykasun.com/sitemap.xml (written by build.js)', absent.length ? 'warn' : 'ok', absent.length ? `Not listed: ${absent.join(', ')}` : `${projects.length} projects listed`, absent.length ? 'Publish again so build.js rewrites the sitemap.' : '');
  }
  const rb = await timed(`https://${SITE_HOST}/robots.txt`);
  if (rb.err || rb.r.status !== 200) add(W, 'robots', 'robots.txt lets Google in', 'brandsbykasun.com/robots.txt', 'warn', rb.err || `Answered ${rb.r.status}`, 'build.js should write robots.txt.');
  else {
    const t = await rb.r.text();
    const blocked = /Disallow:\s*\/\s*$/im.test(t);
    add(W, 'robots', 'robots.txt lets Google in', 'brandsbykasun.com/robots.txt', blocked ? 'error' : 'ok', blocked ? 'robots.txt blocks the whole site' : /sitemap:/i.test(t) ? 'Allowed, sitemap linked' : 'Allowed', blocked ? 'Remove "Disallow: /" from robots.txt in build.js.' : '');
  }
  const http = await timed(`http://${SITE_HOST}/`);
  const toHttps = !http.err && [301, 302, 307, 308].includes(http.r.status) && /^https:/.test(http.r.headers.get('location') || '');
  await drain(http.r);
  add('Security', 'https', 'http:// goes to https://', 'Cloudflare → SSL/TLS (Always Use HTTPS)', toHttps ? 'ok' : 'error', http.err || `${http.r.status} → ${http.r.headers.get('location') || 'no redirect'}`, toHttps ? '' : 'Turn on Always Use HTTPS in Cloudflare → SSL/TLS → Edge Certificates.');
  const www = await timed(`https://www.${SITE_HOST}/work/`);
  const wwwOk = !www.err && www.r.status === 301 && (www.r.headers.get('location') || '').startsWith(`https://${SITE_HOST}/work/`);
  await drain(www.r);
  add(W, 'www', 'www. goes to the main address', 'Cloudflare → Rules → "Redirect from WWW to root"', wwwOk ? 'ok' : 'warn', www.err || `${www.r.status} → ${www.r.headers.get('location') || 'no redirect'}`, wwwOk ? '' : 'Check the Single Redirect rule in Cloudflare → Rules.');

  // ---- DNS and email (Cloudflare DNS, read from public DNS) ----
  const D = 'DNS & email';
  const doh = async (name, type) => {
    const r = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}&do=1`, { headers: { accept: 'application/dns-json' } });
    const j = await r.json();
    const num = { A: 1, NS: 2, MX: 15, TXT: 16 }[type];
    return { ad: !!j.AD, status: j.Status, data: (j.Answer || []).filter((a) => a.type === num).map((a) => String(a.data).replace(/^"|"$/g, '').replace(/" "/g, '')) };
  };
  try {
    const [a, ns, mx, txt, dmarc, dkim] = await Promise.all([doh(SITE_HOST, 'A'), doh(SITE_HOST, 'NS'), doh(SITE_HOST, 'MX'), doh(SITE_HOST, 'TXT'), doh(`_dmarc.${SITE_HOST}`, 'TXT'), doh(`cf2024-1._domainkey.${SITE_HOST}`, 'TXT')]);
    add(D, 'dns-site', 'Site address resolves', 'Cloudflare → DNS → brandsbykasun.com', a.data.length ? 'ok' : 'error', a.data.length ? `${a.data.length} Cloudflare addresses` : 'No address found', a.data.length ? '' : 'Check the brandsbykasun.com CNAME in Cloudflare → DNS.');
    add(D, 'dnssec', 'DNSSEC signed and validated', 'Cloudflare DNSSEC + DS record at Namecheap', a.ad ? 'ok' : 'error', a.ad ? 'Answers are signed and check out' : 'Answers are not validated', a.ad ? '' : 'Check DNSSEC in Cloudflare → DNS → Settings, and the DS record at Namecheap → Advanced DNS (key tag 2371).');
    const nsOk = ns.data.length && ns.data.every((n) => /\.ns\.cloudflare\.com\.?$/i.test(n));
    add(D, 'ns', 'Name servers point to Cloudflare', 'Namecheap → Domain → Nameservers', nsOk ? 'ok' : 'error', ns.data.join(', ') || 'none', nsOk ? '' : 'At Namecheap, set Custom DNS to desiree.ns.cloudflare.com and kareem.ns.cloudflare.com.');
    const mxOk = mx.data.some((m) => /route\d\.mx\.cloudflare\.net/i.test(m));
    add(D, 'mx', 'Email for hello@ arrives (MX)', 'Cloudflare → Email Routing', mxOk ? 'ok' : 'error', mx.data.join(', ') || 'No MX records', mxOk ? '' : 'Cloudflare → Email → Email Routing → Settings → "Add missing records".');
    const spf = txt.data.filter((t) => /^v=spf1/i.test(t));
    const spfOk = spf.length === 1 && /_spf\.mx\.cloudflare\.net/.test(spf[0]) && /_spf\.google\.com/.test(spf[0]);
    add(D, 'spf', 'SPF: who may send as @brandsbykasun.com', 'Cloudflare → DNS → TXT brandsbykasun.com', spfOk ? 'ok' : spf.length > 1 ? 'error' : 'warn', spf.join(' | ') || 'No SPF record',
      spfOk ? '' : spf.length > 1 ? 'There must be only one SPF record: merge them into one.' : 'SPF should include _spf.mx.cloudflare.net and _spf.google.com (Gmail "Send mail as").');
    const dm = dmarc.data.find((t) => /^v=DMARC1/i.test(t));
    add(D, 'dmarc', 'DMARC (email spoofing policy)', 'Cloudflare → DNS → TXT _dmarc', dm ? 'ok' : 'warn', dm ? `${dm}${/p=none/i.test(dm) ? ' (monitoring on purpose, so Gmail "Send mail as" keeps working)' : ''}` : 'No DMARC record', dm ? '' : 'Add TXT _dmarc: v=DMARC1; p=none; adkim=r; aspf=r');
    const dk = dkim.data.some((t) => /v=DKIM1/i.test(t) && /p=\S{40,}/.test(t));
    add(D, 'dkim', 'DKIM signature key for forwarded mail', 'Cloudflare → DNS → TXT cf2024-1._domainkey', dk ? 'ok' : 'warn', dk ? 'Key published' : 'Key missing', dk ? '' : 'Cloudflare → Email Routing → Settings → "Add missing records".');
  } catch (err) {
    add(D, 'dns', 'DNS checks', 'cloudflare-dns.com', 'info', `Couldn't check just now: ${String(err.message || err)}`, '');
  }

  // ---- Domain at the registry (Namecheap) ----
  const N = 'Domain (Namecheap)';
  try {
    const rd = await (await fetch(`https://rdap.verisign.com/com/v1/domain/${SITE_HOST}`, { headers: { accept: 'application/rdap+json' } })).json();
    const exp = (rd.events || []).find((e) => e.eventAction === 'expiration');
    const days = exp ? Math.floor((Date.parse(exp.eventDate) - Date.now()) / 86400000) : null;
    add(N, 'expiry', 'Domain not expiring soon', 'Namecheap → Domain List → brandsbykasun.com (auto-renew)', days == null ? 'info' : days < 14 ? 'error' : days < 45 ? 'warn' : 'ok',
      days == null ? 'Expiry date not found' : `Expires ${exp.eventDate.slice(0, 10)} (${days} days). Auto-renew is on at Namecheap.`, days != null && days < 45 ? 'Check auto-renew and the card on file at Namecheap.' : '');
    const locked = (rd.status || []).some((s) => /transfer prohibited/i.test(s));
    add(N, 'lock', 'Transfer lock on', 'Namecheap → Domain → Registrar Lock', locked ? 'ok' : 'error', (rd.status || []).join(', ') || 'no status', locked ? '' : 'Turn Registrar Lock back on at Namecheap.');
    const ds = rd.secureDNS && rd.secureDNS.delegationSigned;
    add(N, 'ds', 'DNSSEC key registered (DS)', 'Namecheap → Advanced DNS → DNSSEC', ds ? 'ok' : 'error', ds ? `Key tag ${((rd.secureDNS.dsData || [])[0] || {}).keyTag}` : 'No DS record at the registry', ds ? '' : 'Re-add the DS record at Namecheap (key tag 2371, algorithm 13, digest type 2).');
    const regNs = (rd.nameservers || []).map((n) => String(n.ldhName).toLowerCase());
    const regOk = regNs.length && regNs.every((n) => n.endsWith('.ns.cloudflare.com'));
    add(N, 'regns', 'Registry name servers are Cloudflare\'s', 'Namecheap → Domain → Nameservers', regOk ? 'ok' : 'error', regNs.join(', '), regOk ? '' : 'At Namecheap, set Custom DNS to the two Cloudflare name servers.');
  } catch (err) {
    add(N, 'rdap', 'Domain record', 'rdap.verisign.com', 'info', `Couldn't check just now: ${String(err.message || err)}`, '');
  }

  // ---- GitHub: builds and automations for the latest change on main ----
  const G = 'GitHub';
  const gh = { 'user-agent': 'studio-panel', accept: 'application/vnd.github+json' };
  try {
    const cr = await fetch(`https://api.github.com/repos/${REPO}/commits/main`, { headers: gh });
    if (cr.status === 403 || cr.status === 429) throw Object.assign(new Error('GitHub\'s hourly limit for checks was reached; it resets within the hour.'), { soft: true });
    if (!cr.ok) throw new Error(`GitHub answered ${cr.status}`);
    const c = await cr.json();
    const msg = String(((c.commit || {}).message || '').split('\n')[0]);
    const when = (c.commit && c.commit.committer && c.commit.committer.date) || '';
    add(G, 'main', 'Latest change on main', `GitHub → ${REPO} → main`, 'ok', `${c.sha.slice(0, 7)} · ${clip(msg, 90)} · ${when.slice(0, 16).replace('T', ' ')} UTC`, '');
    const runs = await (await fetch(`https://api.github.com/repos/${REPO}/commits/${c.sha}/check-runs?per_page=20`, { headers: gh })).json();
    const list = runs.check_runs || [];
    const named = (re) => list.filter((x) => re.test(x.name)).sort((a, b) => String(b.started_at).localeCompare(String(a.started_at)))[0];
    [[/^Cloudflare Pages/i, 'pages', 'Site build (Cloudflare Pages)', 'Cloudflare → Workers & Pages → brandsbykasun-portfolio → Deployments'],
      [/^Workers Builds/i, 'workerbuild', 'Panel build (Workers Builds)', 'Cloudflare → Workers & Pages → studio-panel → Deployments']].forEach(([re, id, name, where]) => {
      const x = named(re);
      if (!x) { add(G, id, name, where, 'info', 'No build reported for the latest change', ''); return; }
      const st = x.status !== 'completed' ? 'info' : x.conclusion === 'success' ? 'ok' : x.conclusion === 'skipped' || x.conclusion === 'neutral' ? 'info' : 'error';
      add(G, id, name, where, st, x.status !== 'completed' ? 'Building now…' : `${x.conclusion} · ${String(x.completed_at || '').slice(0, 16).replace('T', ' ')} UTC`, st === 'error' ? `Open ${where} and read the build log; the last good version stays live meanwhile.` : '');
    });
    const ar = await (await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/drive-copy.yml/runs?per_page=1`, { headers: gh })).json();
    const last = (ar.workflow_runs || [])[0];
    if (!last) add(G, 'drivecopy', 'Drive copy automation', 'GitHub → Actions → "Copy published work to Google Drive"', 'info', 'Not run yet', '');
    else {
      const st = last.status !== 'completed' ? 'info' : last.conclusion === 'success' ? 'ok' : 'error';
      add(G, 'drivecopy', 'Drive copy automation', 'GitHub → Actions → "Copy published work to Google Drive"', st, `${last.status === 'completed' ? last.conclusion : 'running'} · ${String(last.created_at).slice(0, 16).replace('T', ' ')} UTC`, st === 'error' ? 'Open the run in GitHub Actions to see why, then press Sync now in the panel\'s Drive sync page.' : '');
    }
  } catch (err) {
    add(G, 'github', 'GitHub checks', 'api.github.com', 'info', String(err.message || err), err.soft ? '' : 'Usually temporary.');
  }
  // Logs older than 7 days leave the panel; the daily workflow saves them to the repo first.
  if (env.DRIVE_KV) {
    const lm = await logMarks(env);
    const where = 'GitHub → Actions → "Save panel logs to the repo" (files on the panel-logs branch)';
    if (!lm.at) add(G, 'logsaved', 'Panel logs saved to the repo', where, 'info', 'Not saved yet. It runs every day at 06:30 Sri Lanka time.', '');
    else {
      const late = Date.now() - Date.parse(lm.at) > 50 * 3600000;
      add(G, 'logsaved', 'Panel logs saved to the repo', where, late ? 'warn' : 'ok', `Last saved ${historyStamp(lm.at)} (Sri Lanka time)`, late ? 'Open the workflow in GitHub Actions and read the last run. Logs wait in the panel for up to 30 days until it works again.' : '');
    }
  }

  // ---- Cloudflare: the panel itself and its analytics token ----
  const C = 'Cloudflare';
  if (env.CF_API_TOKEN && env.ACCOUNT_ID) {
    try {
      const v = await (await fetch('https://api.cloudflare.com/client/v4/user/tokens/verify', { headers: { authorization: `Bearer ${String(env.CF_API_TOKEN).trim()}` } })).json();
      const active = v.success && v.result && v.result.status === 'active';
      add(C, 'token', 'Analytics token works', 'Cloudflare → My Profile → API Tokens → "Studio panel analytics (read-only)"', active ? 'ok' : 'error', active ? 'Active' : `Not active (${(v.result && v.result.status) || (v.errors || []).map((e) => e.message).join('; ') || 'unknown'})`, active ? '' : 'Roll the token in Cloudflare and paste the new one into the Worker setting CF_API_TOKEN.');
    } catch (err) { add(C, 'token', 'Analytics token works', 'Cloudflare API', 'info', `Couldn't check: ${String(err.message || err)}`, ''); }
    try {
      const since = new Date(Date.now() - 86400000).toISOString();
      const acc = await gql(env, `query($a: string!, $from: Time!, $to: Time!) { viewer { accounts(filter: { accountTag: $a }) {
        rows: workersInvocationsAdaptive(limit: 20, filter: { scriptName: "studio-panel", datetime_geq: $from, datetime_leq: $to }) { sum { requests errors } dimensions { status } } } } }`,
      { a: String(env.ACCOUNT_ID).trim(), from: since, to: at });
      const rows = acc.rows || [];
      const req = rows.reduce((s, r) => s + r.sum.requests, 0), errs = rows.reduce((s, r) => s + r.sum.errors, 0);
      // A browser closing or moving on before the reply finishes ("clientDisconnected") is harmless, so it never counts against the check.
      const left = rows.filter((r) => r.dimensions.status === 'clientDisconnected').reduce((s, r) => s + r.sum.requests, 0);
      const bad = rows.filter((r) => r.dimensions.status !== 'success' && r.dimensions.status !== 'clientDisconnected').map((r) => `${r.dimensions.status} ×${r.sum.requests}`);
      add(C, 'workererrors', 'Panel runs without errors (24 h)', 'Cloudflare → Workers & Pages → studio-panel → Logs', errs === 0 && !bad.length ? 'ok' : errs > 5 ? 'error' : 'warn',
        `${req} runs, ${errs} errors${bad.length ? ` (${bad.join(', ')})` : ''}${left ? ` · ${left} left early by the browser (harmless)` : ''}`, errs || bad.length ? 'Open the Worker\'s Logs in Cloudflare to see which request failed. "exceededResources" means a run hit the free plan\'s limit.' : '');
    } catch (err) {
      add(C, 'workererrors', 'Panel runs without errors (24 h)', 'Cloudflare GraphQL (workersInvocationsAdaptive)', 'info', `Couldn't read: ${clip(String(err.message || err), 120)}`, '');
    }
  } else {
    add(C, 'token', 'Analytics token works', 'Worker setting CF_API_TOKEN', 'error', 'Not set', 'Add CF_API_TOKEN to the Worker settings in Cloudflare.');
  }
  add(C, 'kv', 'Panel storage (KV) reachable', 'Cloudflare → Storage & databases → KV → studio-panel-drive', env.DRIVE_KV ? 'ok' : 'error', env.DRIVE_KV ? 'Bound as DRIVE_KV' : 'Binding missing', env.DRIVE_KV ? '' : 'wrangler.toml must bind DRIVE_KV.');

  // ---- Drive sync ----
  const R = 'Drive sync';
  if (env.DRIVE_KV) {
    const [auth, state] = await Promise.all([kvGet(env, 'drive:auth'), kvGet(env, 'drive:state')]);
    if (!auth) add(R, 'driveconn', 'Google Drive connected', 'Panel → Drive sync', 'warn', 'Not connected', 'Open Drive sync in the panel and press Connect Google Drive.');
    else add(R, 'driveconn', 'Google Drive connected', 'Panel → Drive sync (Google account permission)', auth.broken ? 'error' : 'ok', auth.broken || `Connected as ${auth.email}`, auth.broken ? 'Open Drive sync and connect Drive again.' : '');
    const last = state && (state.lastRun || (state.runs || [])[0]);
    if (auth && last) {
      const bad = (last.errors || []).length;
      add(R, 'drivelast', 'Last copy to Drive', 'Panel → Drive sync → Recent copies', bad ? 'error' : last.remaining ? 'warn' : 'ok', bad ? last.errors[0] : `${last.remaining ? 'Unfinished' : 'Complete'} · ${last.at.slice(0, 16).replace('T', ' ')} UTC`, bad ? 'Press Sync now on the Drive sync page; if it repeats, the message says where.' : last.remaining ? 'Press Sync now to finish.' : '');
      const s = state.summary;
      if (s) {
        const short = s.projects.filter((p) => p.inDrive < p.onSite).map((p) => `${p.title} ${p.inDrive}/${p.onSite}`);
        add(R, 'drivecomplete', 'Every published file is in Drive', 'Google Drive → brandsbykasun.com → Work', short.length ? 'warn' : 'ok', short.length ? `Missing files: ${short.join(', ')}` : `${s.files} files in Drive`, short.length ? 'Press Sync now on the Drive sync page.' : '');
      }
    }
  }

  // ---- Accounts: things only the owner can confirm (dated, from CLAUDE.md) ----
  const A = 'Accounts';
  [['2fa-google', 'Google: 2-Step Verification', 'myaccount.google.com → Security'],
    ['2fa-cloudflare', 'Cloudflare: two-factor sign-in', 'Cloudflare → My Profile → Authentication'],
    ['2fa-github', 'GitHub: two-factor sign-in', 'GitHub → Settings → Password and authentication'],
    ['2fa-namecheap', 'Namecheap: two-factor sign-in', 'Namecheap → Profile → Security']].forEach(([id, name, where]) => {
    add(A, id, name, where, 'ok', 'On: confirmed 15 Dec 2026 (can\'t be checked automatically)', '');
  });

  const count = (s) => checks.filter((c) => c.status === s).length;
  return { at, trigger, checks, totals: { ok: count('ok'), warn: count('warn'), error: count('error'), info: count('info') } };
}

const HEALTH_ORDER = { error: 3, warn: 2, info: 1, ok: 0 };
async function health(env, url, ctx, trigger = 'open') {
  if (!env.DRIVE_KV) return { error: 'Panel storage (DRIVE_KV) is not set up.' };
  const last = await kvGet(env, 'health:last');
  const fresh = url && url.searchParams.get('fresh') === '1';
  if (last && !fresh && trigger === 'open' && Date.now() - Date.parse(last.at) < HEALTH_FRESH_MS) {
    return { ...last, history: inWeek(await kvGet(env, 'health:history')), cached: true };
  }
  const run = await healthRun(env, fresh ? 'manual' : trigger);
  // history: per run, the worst status per group, plus the non-ok checks
  const groups = {};
  run.checks.forEach((c) => { if (!groups[c.group] || HEALTH_ORDER[c.status] > HEALTH_ORDER[groups[c.group]]) groups[c.group] = c.status; });
  const issues = run.checks.filter((c) => c.status === 'error' || c.status === 'warn').map((c) => ({ group: c.group, id: c.id, name: c.name, source: c.source, status: c.status, detail: c.detail }));
  const [old, marks] = await Promise.all([kvGet(env, 'health:history'), logMarks(env)]);
  const history = keepLog([{ at: run.at, trigger: run.trigger, groups, issues }, ...(old || [])], marks.health);
  if (history.length > HEALTH_KEEP) history.length = HEALTH_KEEP;
  await Promise.all([kvPut(env, 'health:last', run), kvPut(env, 'health:history', history)]);
  return { ...run, history: inWeek(history) };
}

// ---------- Logs: the panel keeps 7 days; older entries live in the repo as text ----------
// Every log the panel keeps (health checks, Drive "Recent copies") is shown for 7 days only.
// Once a day the GitHub workflow "Save panel logs to the repo" (log-archive.yml) asks for
// everything not saved yet (/api/logs/export), appends it to logs/<kind>/<YYYY-MM>.txt on the
// panel-logs branch (main needs pull requests), commits, then confirms (/api/logs/saved). Only saved entries older than 7 days are deleted;
// if saving breaks, entries wait (hidden) for at most 30 days, and Health shows it.
// (Each project's "Change history.txt" in Drive is the owner's record of their work, not a
// panel log; it stays complete in Drive.)
const LOG_DAYS = 7;
const LOG_HARD_DAYS = 30;
const weekCut = () => new Date(Date.now() - LOG_DAYS * 864e5).toISOString();
const inWeek = (list) => (list || []).filter((e) => e && e.at >= weekCut());
const logMarks = async (env) => (await kvGet(env, 'logs:archive')) || {};
function keepLog(list, savedUpTo) {
  const hard = new Date(Date.now() - LOG_HARD_DAYS * 864e5).toISOString();
  return (list || []).filter((e) => e && e.at && (e.at >= weekCut() || ((!savedUpTo || e.at > savedUpTo) && e.at >= hard)));
}
const LOG_TRIGGER = { daily: 'Daily check', manual: 'Check now', open: 'Panel opened', publish: 'After publish', sync: 'Sync now' };
const logStamp = (at) => lkTime(at).toISOString().slice(0, 16).replace('T', ' ');
const monthKey = (at) => lkTime(at).toISOString().slice(0, 7);
// The repo is public: never let an email address into a log file.
const noEmail = (s) => String(s == null ? '' : s).replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '(email hidden)').replace(/\s+/g, ' ');
function healthLogText(e) {
  const n = e.issues || [];
  const err = n.filter((i) => i.status === 'error').length, warn = n.length - err;
  const sum = n.length ? [err && `${err} problem${err > 1 ? 's' : ''}`, warn && `${warn} need${warn > 1 ? '' : 's'} a look`].filter(Boolean).join(', ') : 'all fine';
  return `${logStamp(e.at)} · ${LOG_TRIGGER[e.trigger] || e.trigger} · ${sum}\n`
    + n.map((i) => `  ${i.status === 'error' ? 'Problem' : 'Needs a look'} · ${i.group} · ${noEmail(i.name)}: ${noEmail(i.detail)} (${noEmail(i.source)})\n`).join('');
}
function driveLogText(r) {
  const bits = [];
  if (r.folders) bits.push(`${r.folders} folder${r.folders === 1 ? '' : 's'} made`);
  if (r.uploaded) bits.push(`${r.uploaded} file${r.uploaded === 1 ? '' : 's'} added`);
  if (r.updated) bits.push(`${r.updated} replaced`);
  if (r.removed) bits.push(`${r.removed} taken out`);
  if (r.cleaned) bits.push(`${r.cleaned} double${r.cleaned === 1 ? '' : 's'} moved to Drive's trash`);
  if (r.remaining) bits.push('more next round');
  const head = [logStamp(r.at), r.trigger === 'manual' ? 'Sync now' : LOG_TRIGGER[r.trigger] || r.trigger, r.commit && `commit ${r.commit}`, (r.errors || []).length ? 'problem' : bits.join(' · ') || 'nothing changed'].filter(Boolean).join(' · ');
  return `${head}\n${(r.changes || []).map((l) => `  • ${noEmail(l)}\n`).join('')}${(r.errors || []).map((l) => `  ! ${noEmail(l)}\n`).join('')}`;
}
function logHead(kind, at) {
  const t = lkTime(at);
  const month = `${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][t.getUTCMonth()]} ${t.getUTCFullYear()}`;
  return `Studio panel: ${kind === 'health' ? 'health checks' : 'Drive sync runs'}, ${month}\n`
    + 'Oldest first. Times are Sri Lanka time. The panel shows the last 7 days; this file keeps everything.\n\n';
}
async function logsExport(env) {
  const marks = await logMarks(env);
  const [hist, state] = await Promise.all([kvGet(env, 'health:history'), kvGet(env, 'drive:state')]);
  const pick = (list, from) => (list || []).filter((e) => e && e.at && (!from || e.at > from)).sort((a, b) => a.at.localeCompare(b.at));
  const h = pick(hist, marks.health), d = pick(state && state.runs, marks.drive);
  const entries = [
    ...h.map((e) => ({ kind: 'health', at: e.at, text: healthLogText(e) })),
    ...d.map((e) => ({ kind: 'drive', at: e.at, text: driveLogText(e) })),
  ].map((x) => ({ path: `logs/${x.kind === 'health' ? 'health' : 'drive-sync'}/${monthKey(x.at)}.txt`, head: logHead(x.kind, x.at), at: x.at, text: x.text }));
  return { ok: true, entries, mark: { health: h.length ? h[h.length - 1].at : marks.health || null, drive: d.length ? d[d.length - 1].at : marks.drive || null } };
}
async function logsSaved(env, body) {
  const marks = await logMarks(env);
  const iso = (v) => (typeof v === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(v) && v <= new Date().toISOString() ? v : null);
  const fwd = (a, b) => (b && (!a || b > a) ? b : a || null);
  const m = (body && body.mark) || {};
  const next = { health: fwd(marks.health, iso(m.health)), drive: fwd(marks.drive, iso(m.drive)), at: new Date().toISOString(), commit: /^[0-9a-f]{40}$/.test(String(body && body.commit)) ? body.commit : null };
  await kvPut(env, 'logs:archive', next);
  // Tidy now: saved entries older than 7 days go.
  const hist = await kvGet(env, 'health:history');
  if (hist) await kvPut(env, 'health:history', keepLog(hist, next.health));
  if (!(await env.DRIVE_KV.get('drive:lock'))) { // a running sync writes its own tidy copy
    const state = await kvGet(env, 'drive:state');
    if (state && state.runs) { state.runs = keepLog(state.runs, next.drive); await kvPut(env, 'drive:state', state); }
  }
  return { ok: true, saved: next };
}
async function logsHook(request, url, env, which) {
  if (request.method !== 'POST') return json({ error: 'POST only' }, 405);
  if (!env.DRIVE_KV) return json({ ok: false, error: 'no storage' }, 500);
  try { await verifyGithubToken(request, url, { events: ['schedule', 'workflow_dispatch'], workflow: 'log-archive.yml' }); } catch (err) { return json({ ok: false, error: `not allowed: ${err.message}` }, 403); }
  if (which === 'export') return json(await logsExport(env));
  let body = {};
  try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'bad body' }, 400); }
  return json(await logsSaved(env, body));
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

function privacyPage() {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><meta name="color-scheme" content="dark"><title>Privacy · Studio panel</title><style>${SHELL_CSS}
.box{width:min(620px,92vw)} p,li{color:var(--muted);font-size:14px;line-height:1.6} ul{padding-left:18px} b{color:var(--ink);font-weight:600}</style></head>
<body><main class="box"><div class="logo">K</div><h1>Privacy · Studio panel</h1><div class="s">admin.brandsbykasun.com · updated 15 December 2026</div>
<p>The Studio panel is a private tool used only by its owner, Kasun Ranawake (brandsbykasun.com). Nobody else can sign in.</p>
<ul>
<li><b>Google sign-in</b> is used only to check that the person signing in is the owner (name and email address are not stored beyond a signed session cookie that lasts 7 days).</li>
<li><b>Google Drive</b>: with the owner's permission, the panel copies the projects published on brandsbykasun.com into the owner's own Drive. It uses Google's narrowest Drive permission, so it can only see and change the folders and files it created itself. It never deletes anything.</li>
<li>The Drive connection is stored encrypted, only to keep that copy up to date. It can be removed at any time from the panel or from the Google account's security settings.</li>
<li>No data is sold, shared with anyone, or used for advertising. Google user data is used only for the features described here, in line with the Google API Services User Data Policy, including its Limited Use requirements.</li>
</ul>
<p>Questions: <b>hello@brandsbykasun.com</b></p></main></body></html>`;
}

function setupPage(missing) {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><meta name="color-scheme" content="dark"><title>Setup · Studio</title><style>${SHELL_CSS}</style></head>
<body><main class="box"><div class="logo">K</div><h1>Almost ready</h1><div class="s">These settings still need adding in Cloudflare (Worker → Settings → Variables and Secrets):</div>
<p>${missing.map((m) => `<code>${m}</code>`).join(' ')}</p></main></body></html>`;
}

// ---------- the dashboard page (generated by build-worker.ps1 from studio-panel.html) ----------
const PANEL_HTML = "\u003c!DOCTYPE html\u003e\n\u003chtml lang=\"en\" data-theme=\"dark\"\u003e\n\u003chead\u003e\n\u003cmeta charset=\"utf-8\"\u003e\n\u003cmeta name=\"viewport\" content=\"width=device-width,initial-scale=1\"\u003e\n\u003cmeta name=\"robots\" content=\"noindex,nofollow\"\u003e\n\u003c!-- build-worker.ps1 switches this to 1 in the copy the Worker serves; opened as a file it stays 0. --\u003e\n\u003cmeta name=\"panel-online\" content=\"1\"\u003e\n\u003cmeta name=\"color-scheme\" content=\"dark light\"\u003e\n\u003ctitle\u003eStudio · Kasun Ranawake\u003c/title\u003e\n\u003c!--\n  Studio panel (2026-12-15, v2 \"SaaS\" design): the private dashboard for brandsbykasun.com,\n  built to grow into a home for other digital products later.\n  Dark by default (light via the theme button). Font: Apple\u0027s system font on Apple devices,\n  Inter elsewhere (the closest free match to SF Pro).\n  Live data from /api/summary when served by the Worker. No made-up figures: where there is\n  no real figure yet, the page says so. Visitor figures count from a clean start (STATS_FROM)\n  and leave out the owner\u0027s visits and bots. Prepare images works anywhere and runs in the browser.\n--\u003e\n\u003clink rel=\"preconnect\" href=\"https://fonts.googleapis.com\"\u003e\n\u003clink rel=\"preconnect\" href=\"https://fonts.gstatic.com\" crossorigin\u003e\n\u003clink href=\"https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700\u0026display=swap\" rel=\"stylesheet\"\u003e\n\u003cstyle\u003e\n:root{\n  --sans:-apple-system,BlinkMacSystemFont,\"SF Pro Text\",\"SF Pro Display\",\"Inter\",\"Segoe UI Variable Text\",\"Segoe UI\",system-ui,sans-serif;\n  --mono:ui-monospace,\"SF Mono\",Menlo,\"Cascadia Mono\",Consolas,monospace;\n  --radius:16px; --radius-sm:10px;\n  /* dark (default) */\n  --bg:#0b0b0c; --side:#0f0f10; --surface:#141416; --surface-2:#19191c; --raised:#202024;\n  --line:#232327; --line-2:#2f2f34; --ink:#f4f4f5; --ink-2:#d4d4d8; --muted:#8e8e98; --faint:#5f5f68;\n  --btn:#1d1d21; --btn-hover:#25252a; --primary:#f4f4f5; --primary-ink:#0b0b0c;\n  --area:rgba(255,255,255,.05); --hatch:rgba(255,255,255,.13); --grid:#222226;\n  --live:#4ade80; --warn:#fbbf24; --warn-bg:rgba(251,191,36,.12); --bad:#f87171; --bad-bg:rgba(248,113,113,.12);\n  --shadow:0 1px 0 rgba(255,255,255,.03) inset, 0 8px 24px rgba(0,0,0,.25);\n  /* colour: monochrome, with a tiny green accent (= --live) for \"live / on / up\" only.\n     Amber and red appear only when something needs attention. */\n  --ni:#fbbf24; --poor:#f87171;\n}\nhtml[data-theme=\"light\"]{\n  --bg:#f5f5f6; --side:#fafafa; --surface:#ffffff; --surface-2:#f6f6f7; --raised:#eeeef0;\n  --line:#e6e6e9; --line-2:#d8d8dd; --ink:#0b0b0c; --ink-2:#3f3f46; --muted:#71717a; --faint:#a1a1aa;\n  --btn:#ffffff; --btn-hover:#f4f4f5; --primary:#0b0b0c; --primary-ink:#ffffff;\n  --area:rgba(0,0,0,.035); --hatch:rgba(0,0,0,.12); --grid:#ececef;\n  --live:#16a34a; --warn:#b45309; --warn-bg:#fef3c7; --bad:#b91c1c; --bad-bg:#fee2e2;\n  --shadow:0 1px 2px rgba(0,0,0,.04), 0 6px 20px rgba(0,0,0,.04);\n  --ni:#d97706; --poor:#dc2626;\n}\n*{box-sizing:border-box}\nhtml,body{margin:0}\nbody{font:14px/1.5 var(--sans);color:var(--ink);background:var(--bg);-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;font-feature-settings:\"cv11\",\"ss01\";letter-spacing:-.005em}\nbutton,input{font:inherit;color:inherit}\na{color:inherit}\nsvg.i{width:18px;height:18px;flex:none;stroke:currentColor;fill:none;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}\n.mono,code{font-family:var(--mono);font-size:12px}\n.label{font-size:13px;font-weight:500;color:var(--muted)}\n\n/* ===== Shell ===== */\n.app{display:grid;grid-template-columns:272px minmax(0,1fr);min-height:100vh}\n.side{background:var(--side);border-right:1px solid var(--line);position:sticky;top:0;height:100vh;display:flex;flex-direction:column;padding:14px 12px;gap:10px;overflow:hidden}\n.ws{display:flex;align-items:center;gap:11px;width:100%;padding:9px 10px;border:1px solid var(--line);border-radius:12px;background:var(--surface);cursor:default;text-align:left}\n.ws-logo{width:32px;height:32px;border-radius:9px;background:var(--ink);color:var(--bg);display:grid;place-items:center;font-weight:700;font-size:15px;flex:none}\n.ws-name{display:flex;flex-direction:column;line-height:1.2;min-width:0}\n.ws-name b{font-weight:600;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n.ws-name small{color:var(--muted);font-size:12px}\n.ws svg{margin-left:auto;color:var(--muted)}\n.search{display:flex;align-items:center;gap:9px;padding:0 10px;height:38px;border-radius:10px;color:var(--muted)}\n.search:focus-within{background:var(--surface);box-shadow:0 0 0 1px var(--line-2) inset}\n.search input{flex:1;min-width:0;border:0;background:transparent;outline:none;color:var(--ink);font-size:14px}\n.search input::placeholder{color:var(--muted)}\nkbd{font:500 11px/1 var(--sans);color:var(--muted);border:1px solid var(--line-2);border-radius:6px;padding:4px 7px;background:var(--surface)}\n.nav{display:flex;flex-direction:column;gap:1px;overflow:auto;flex:1;margin:0 -4px;padding:0 4px;scrollbar-width:none}\n.nav::-webkit-scrollbar{display:none}\n.nav .group{font-size:12px;font-weight:500;color:var(--faint);padding:14px 10px 6px}\n.nav .sep{height:1px;background:var(--line);margin:10px 6px}\n.nav a{display:flex;align-items:center;gap:11px;padding:8px 10px;border-radius:9px;text-decoration:none;color:var(--ink-2);font-size:14px;font-weight:450;cursor:pointer}\n.nav a svg{color:var(--muted)}\n.nav a:hover{background:var(--surface)}\n.nav a.active{background:var(--surface-2);color:var(--ink);box-shadow:0 0 0 1px var(--line) inset}\n.nav a.active svg{color:var(--ink)}\n.nav a.soon{color:var(--faint);pointer-events:none}\n.nav a.soon svg{color:var(--faint)}\n.nav a.hidden{display:none}\n.tag{margin-left:auto;font-size:11px;font-weight:500;color:var(--muted);background:var(--raised);border-radius:999px;padding:2px 8px}\n.tag.live{color:var(--live);background:transparent;box-shadow:0 0 0 1px var(--line-2) inset}\n.dot{width:9px;height:9px;border-radius:3px;flex:none;margin:0 4px}\n.promo{border:1px solid var(--line);border-radius:14px;padding:14px;background:var(--surface);position:relative}\n.promo .pi{width:34px;height:34px;border-radius:10px;border:1px solid var(--line-2);display:grid;place-items:center;margin-bottom:10px;background:var(--surface-2)}\n.promo b{display:block;font-weight:600;font-size:14px}\n.promo p{margin:3px 0 12px;color:var(--muted);font-size:13px;line-height:1.45}\n.me{display:flex;align-items:center;gap:10px;padding:8px 6px 2px;border-top:1px solid var(--line)}\n.avatar{width:30px;height:30px;border-radius:50%;background:linear-gradient(135deg,#3f3f46,#18181b);color:#fff;display:grid;place-items:center;font-size:12px;font-weight:600;flex:none}\n.me-text{min-width:0;flex:1;line-height:1.25}\n.me-text b{display:block;font-size:13px;font-weight:600}\n.me-text small{display:block;font-size:11.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n.icon-btn{width:36px;height:36px;border-radius:10px;border:1px solid var(--line);background:var(--btn);display:grid;place-items:center;cursor:pointer;color:var(--ink-2);text-decoration:none;flex:none}\n.icon-btn:hover{background:var(--btn-hover)}\n.icon-btn[hidden]{display:none}\n.side-status{font-size:11.5px;color:var(--muted);line-height:1.45;padding:0 6px}\n.side-status b{color:var(--live);font-weight:600}\n.owner-toggle{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--ink-2);padding:2px 6px 0;cursor:pointer}\n.owner-toggle[hidden]{display:none}\n.switch{position:relative;width:30px;height:18px;flex:none}\n.switch input{position:absolute;opacity:0;inset:0;margin:0;cursor:pointer}\n.switch i{position:absolute;inset:0;border-radius:999px;background:var(--raised);box-shadow:0 0 0 1px var(--line-2) inset;transition:background .15s}\n.switch i::after{content:\"\";position:absolute;top:3px;left:3px;width:12px;height:12px;border-radius:50%;background:var(--muted);transition:transform .15s,background .15s}\n.switch input:checked + i{background:var(--live)}\n.switch input:checked + i::after{transform:translateX(12px);background:#fff}\n.switch input:focus-visible + i{outline:2px solid var(--ink);outline-offset:2px}\n\n.main{min-width:0;padding:0 36px 70px}\n.top{display:flex;align-items:center;justify-content:space-between;gap:16px;height:68px;border-bottom:1px solid var(--line);margin:0 -36px 28px;padding:0 36px;position:sticky;top:0;background:color-mix(in srgb,var(--bg) 86%,transparent);backdrop-filter:blur(10px);z-index:5}\n.crumb{display:flex;align-items:center;gap:10px;font-size:15px;font-weight:500;color:var(--ink-2)}\n.crumb svg{color:var(--muted)}\n.head-actions{display:flex;gap:8px;align-items:center}\n.hero{margin-bottom:24px}\n.hero h1{margin:0;font-size:30px;line-height:1.15;font-weight:600;letter-spacing:-.025em}\n.hero .date{margin-top:6px;color:var(--muted);font-size:13.5px}\n.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:36px;padding:0 14px;border-radius:10px;border:1px solid var(--line);background:var(--btn);cursor:pointer;font-size:13.5px;font-weight:500;text-decoration:none;white-space:nowrap;color:var(--ink)}\n.btn:hover:not(:disabled){background:var(--btn-hover)}\n.btn.primary{background:var(--primary);color:var(--primary-ink);border-color:var(--primary)}\n.btn.primary:hover:not(:disabled){opacity:.9;background:var(--primary)}\n.btn.block{width:100%}\n.btn:disabled{opacity:.4;cursor:default}\n.btn svg{width:15px;height:15px}\n\n.page{display:none}\n.page.on{display:block;animation:fade .25s ease}\n@keyframes fade{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}\n.grid{display:grid;gap:16px;margin-bottom:16px}\n.g4{grid-template-columns:repeat(4,minmax(0,1fr))}\n.g2{grid-template-columns:repeat(2,minmax(0,1fr))}\n.g21{grid-template-columns:minmax(0,1.85fr) minmax(0,1fr)}\n.g12{grid-template-columns:minmax(0,1fr) minmax(0,1.4fr)}\n\n/* ===== Cards ===== */\n.card{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:20px 22px;position:relative;overflow:hidden;min-width:0;box-shadow:var(--shadow)}\n.card-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:18px}\n.card-head .label{font-size:15px;font-weight:600;color:var(--ink);letter-spacing:-.01em}\n.chip{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:500;color:var(--ink-2);border:1px solid var(--line-2);border-radius:999px;padding:3px 10px;white-space:nowrap;background:var(--surface-2);text-decoration:none}\n.chip.dark{background:var(--primary);color:var(--primary-ink);border-color:var(--primary)}\n.chip.sample{border-style:dashed;color:var(--muted);background:transparent}\n.chip.real::before{content:\"\";width:6px;height:6px;border-radius:50%;background:var(--live)}\n.chips{display:flex;gap:6px;flex-wrap:wrap;align-items:center}\n\n.score{padding:18px 20px 20px}\n.score .label{font-size:13px}\n.score .v{font-size:32px;font-weight:600;letter-spacing:-.03em;line-height:1.1;margin-top:10px;font-variant-numeric:tabular-nums}\n.score .v small{font-size:13px;font-weight:500;color:var(--muted);letter-spacing:0;margin-left:6px}\n.score .sub{font-size:12.5px;color:var(--muted);margin-top:4px}\n.bar{height:6px;background:var(--raised);border-radius:99px;margin:16px 0 10px;overflow:hidden}\n.bar i{display:block;height:100%;background:var(--ink);border-radius:99px}\n.score .foot{font-size:12.5px;color:var(--ink-2)}\n.score .foot.muted{color:var(--muted)}\n.score .edge{display:none}\n.score .corner{position:absolute;top:16px;right:16px}\n\n/* ===== Charts ===== */\n.chart{width:100%;height:auto;display:block;overflow:visible}\n.chart .grid-l{stroke:var(--grid);stroke-width:1}\n.chart .ax{font:500 10.5px var(--sans);fill:var(--muted)}\n.chart .s1{fill:none;stroke:var(--ink);stroke-width:2.2}\n.chart .s2{fill:none;stroke:var(--muted);stroke-width:1.6;stroke-dasharray:5 5}\n.chart .area{fill:url(#hatch)}\n.chart .hatch-l{stroke:var(--hatch);stroke-width:1}\n.chart .d1{fill:var(--ink)}\n.chart .d2{fill:var(--muted)}\n.chart .hit{fill:transparent;cursor:crosshair}\n.legend{display:flex;gap:16px;justify-content:flex-end;font-size:12px;color:var(--ink-2);margin:-6px 0 8px}\n.legend span{display:inline-flex;align-items:center;gap:7px}\n.legend i{width:16px;height:0;border-top:2px solid var(--ink);display:inline-block}\n.legend i.dash{border-top:1.6px dashed var(--muted)}\n\n.hbars{display:flex;flex-direction:column;gap:15px}\n.hb-top{display:flex;justify-content:space-between;gap:10px;font-size:13.5px}\n.hb-top .val{font-weight:600;font-size:13px;font-variant-numeric:tabular-nums}\n.hb-top .val small{color:var(--muted);font-weight:400;margin-left:6px}\n.hb .bar{margin:8px 0 0;height:6px}\n.hb.soft .bar i{background:var(--faint)}\n\n.list{list-style:none;margin:0;padding:0}\n.list li{display:flex;align-items:center;gap:14px;padding:12px 0;border-bottom:1px solid var(--line);font-size:14px}\n.list li:last-child{border-bottom:0}\n.list .end{margin-left:auto;font-size:12px;color:var(--muted);white-space:nowrap}\n.check{appearance:none;-webkit-appearance:none;width:19px;height:19px;border:1.5px solid var(--line-2);border-radius:6px;margin:0;flex:none;cursor:pointer;display:grid;place-items:center;background:var(--surface-2)}\n.check:checked{background:var(--ink);border-color:var(--ink)}\n.check:checked::after{content:\"\";width:9px;height:5px;border-left:2px solid var(--bg);border-bottom:2px solid var(--bg);transform:translateY(-1px) rotate(-45deg)}\n.check:focus-visible{outline:2px solid var(--ink);outline-offset:2px}\n.list li.done span.t{color:var(--muted);text-decoration:line-through}\n\ntable{width:100%;border-collapse:collapse;font-size:13.5px}\nth{font-size:12px;font-weight:500;color:var(--muted);text-align:left;padding:0 10px 12px 0;border-bottom:1px solid var(--line);white-space:nowrap}\ntd{padding:13px 10px 13px 0;border-bottom:1px solid var(--line);vertical-align:middle}\ntr:last-child td{border-bottom:0}\ntd.num,th.num{text-align:right;font-variant-numeric:tabular-nums}\n.status{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:500;padding:3px 9px;border-radius:999px;background:var(--surface-2);box-shadow:0 0 0 1px var(--line-2) inset;white-space:nowrap}\n.status.live::before,.status.good::before{content:\"\";width:6px;height:6px;border-radius:50%;background:var(--live)}\n.status.live.good::before{display:none}\n.status.good{color:var(--ink-2)}\n\n.kv{display:grid;grid-template-columns:auto 1fr;gap:12px 16px;font-size:13.5px;margin:0}\n.kv dt{color:var(--muted)}\n.kv dd{margin:0;text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}\n\n.stack{display:flex;height:10px;border-radius:99px;overflow:hidden;background:var(--raised);margin:8px 0 14px;gap:2px}\n.stack i{display:block;height:100%}\n.stack i:nth-child(1){background:var(--ink)}\n.stack i:nth-child(2){background:var(--muted)}\n.stack i:nth-child(3){background:var(--faint)}\n.key{display:flex;gap:16px;flex-wrap:wrap;font-size:12.5px;color:var(--ink-2)}\n.key span{display:inline-flex;align-items:center;gap:6px}\n.key i{width:9px;height:9px;border-radius:3px;display:inline-block}\n\n.roadmap{list-style:none;margin:0;padding:0}\n.roadmap li{display:grid;grid-template-columns:34px 1fr auto;gap:12px;align-items:start;padding:14px 0;border-bottom:1px solid var(--line)}\n.roadmap li:last-child{border-bottom:0}\n.roadmap .n{font-size:12px;font-weight:600;width:28px;height:28px;border-radius:50%;border:1.5px solid var(--line-2);display:grid;place-items:center;color:var(--muted)}\n.roadmap li.done .n{background:var(--ink);border-color:var(--ink);color:var(--bg)}\n.roadmap li.now .n{border-color:var(--ink);color:var(--ink)}\n.roadmap b{display:block;font-weight:600;font-size:14px}\n.roadmap p{margin:2px 0 0;font-size:13px;color:var(--muted)}\n\n.note{font-size:13px;line-height:1.55;color:var(--ink-2);background:var(--surface-2);border:1px solid var(--line);border-radius:12px;padding:12px 14px}\n.note b{font-weight:600;color:var(--ink)}\n.tree{list-style:none;margin:0;padding:0;font-size:13.5px}\n.tree li{display:flex;align-items:center;gap:8px;padding:7px 0;border-bottom:1px dashed var(--line)}\n.tree li:last-child{border-bottom:0}\n.tree .i{width:15px;height:15px;color:var(--muted);flex:none}\n.tree .d1{padding-left:18px}.tree .d2{padding-left:36px}.tree .d3{padding-left:54px}\n.tree .end{margin-left:auto;font-size:12px;color:var(--muted);white-space:nowrap}\n.drive-actions{display:flex;gap:8px;flex-wrap:wrap}\n.hgrid{display:grid;grid-template-columns:150px 1fr;gap:6px 12px;align-items:center;font-size:12.5px}\n.hgrid .row-l{color:var(--ink-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n.hgrid .cells{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(10px,1fr);gap:3px}\n.hgrid .c{height:18px;border-radius:4px;background:var(--line-2)}\n.hgrid .c.info{background:var(--surface-2);box-shadow:0 0 0 1px var(--line-2) inset}\n.hgrid .c.warn{background:var(--ni)}\n.hgrid .c.error{background:var(--poor)}\n.hgrid .c.none{background:transparent;box-shadow:0 0 0 1px var(--line) inset}\n.hgrid .axis{grid-column:2;display:flex;justify-content:space-between;color:var(--muted);font-size:11px;margin-top:2px}\n.hkey{display:flex;gap:14px;flex-wrap:wrap;font-size:12px;color:var(--muted);margin-top:14px}\n.hkey .hkey-note{margin-left:auto}\n.hkey i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px;vertical-align:-1px}\n.hrow-group td{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);padding-top:16px}\n.status.info{color:var(--muted)}\n.fixnote{font-size:12px;color:var(--muted);margin-top:3px}\n.seg{display:flex;gap:6px;flex-wrap:wrap}\n.seg button{display:inline-flex;align-items:center;gap:7px;height:30px;padding:0 12px;border-radius:999px;border:1px solid var(--line-2);background:transparent;color:var(--ink-2);font:inherit;font-size:12.5px;font-weight:500;cursor:pointer}\n.seg button:hover{background:var(--surface-2)}\n.seg button[aria-pressed=\"true\"]{background:var(--primary);color:var(--primary-ink);border-color:var(--primary)}\n.seg button .n{font-variant-numeric:tabular-nums;opacity:.7}\n.seg button .d{width:6px;height:6px;border-radius:50%;background:var(--muted)}\n.seg button .d.ok{background:var(--live)}.seg button .d.warn{background:var(--ni)}.seg button .d.error{background:var(--poor)}.seg button .d.info{background:transparent;box-shadow:0 0 0 1px var(--muted) inset}\n.scrollbox{max-height:440px;overflow:auto;border:1px solid var(--line);border-radius:12px;padding:0 14px;overscroll-behavior:contain}\n.scrollbox th{position:sticky;top:0;background:var(--surface);z-index:1;padding-top:12px}\n.scrollbox .hrow-group td{position:sticky;top:36px;background:var(--surface)}\n\n/* ===== Prepare images ===== */\n.field{display:flex;flex-direction:column;gap:7px;margin-bottom:16px}\n.field label{font-size:13px;font-weight:500;color:var(--ink-2)}\n.field input{height:42px;border:1px solid var(--line-2);border-radius:10px;padding:0 14px;font-size:15px;background:var(--surface-2);color:var(--ink);outline:none}\n.field input:focus{border-color:var(--ink)}\n.field .hint{font-size:12.5px;color:var(--muted)}\n.field .hint code{color:var(--ink)}\n#drop{border:1.5px dashed var(--line-2);border-radius:14px;padding:30px 20px;text-align:center;cursor:pointer;background:var(--surface-2);transition:border-color .15s}\n#drop:hover,#drop.over{border-color:var(--ink)}\n#drop:focus-visible{outline:2px solid var(--ink);outline-offset:3px}\n#drop strong{display:block;font-weight:600;font-size:15px}\n#drop span{font-size:12.5px;color:var(--muted)}\n#drop.compact{padding:14px 18px}\n.progress{height:3px;background:var(--raised);border-radius:99px;overflow:hidden;margin-top:14px;opacity:0;transition:opacity .2s}\n.progress.on{opacity:1}\n.progress i{display:block;height:100%;width:0;background:var(--ink);transition:width .25s}\n#pgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:12px;margin-top:16px}\n.empty{grid-column:1/-1;text-align:center;color:var(--muted);font-size:13px;padding:24px 0 6px}\n.pcard{position:relative;border:1px solid var(--line);border-radius:12px;overflow:hidden;background:var(--surface-2);cursor:grab}\n.pcard.selected{border-color:var(--ink);box-shadow:0 0 0 1px var(--ink)}\n.pcard.dragging{opacity:.35}\n.pcard.target{box-shadow:0 0 0 2px var(--ink)}\n.thumb{aspect-ratio:4/3;background:var(--raised);position:relative;overflow:hidden}\n.thumb img,.thumb video{width:100%;height:100%;object-fit:cover;display:block;pointer-events:none}\n.pnum{position:absolute;left:7px;top:7px;font-size:11px;font-weight:600;background:var(--surface);border-radius:6px;padding:3px 7px}\n.phero{position:absolute;left:7px;bottom:7px;font-size:10.5px;font-weight:600;background:var(--primary);color:var(--primary-ink);border-radius:6px;padding:3px 7px}\n.ptools{position:absolute;right:7px;top:7px;display:flex;gap:4px;opacity:0;transition:opacity .15s}\n.pcard:hover .ptools,.pcard:focus-within .ptools{opacity:1}\n.ptools button{width:26px;height:26px;border-radius:7px;border:0;background:var(--surface);cursor:pointer;display:grid;place-items:center;padding:0}\n.ptools button svg{width:13px;height:13px}\n.ptools button:disabled{opacity:.35;cursor:default}\n.pmeta{padding:9px 11px 11px}\n.pname{font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n.prow{display:flex;justify-content:space-between;align-items:center;gap:6px;margin-top:6px;font-size:11px;color:var(--muted)}\n.pill{font-size:10.5px;font-weight:600;border-radius:999px;padding:2px 8px;white-space:nowrap}\n.pill.ok{background:var(--primary);color:var(--primary-ink)}\n.pill.warn{background:var(--warn-bg);color:var(--warn)}\n.pill.bad{background:var(--bad-bg);color:var(--bad)}\n.pill.busy{background:var(--raised);color:var(--muted)}\n.insp-media{aspect-ratio:4/3;background:var(--raised);border-radius:10px;overflow:hidden;margin-bottom:14px}\n.insp-media img,.insp-media video{width:100%;height:100%;object-fit:contain;display:block}\n.compare{display:grid;grid-template-columns:1fr auto 1fr;gap:8px;align-items:center;margin-bottom:14px}\n.compare .box{border:1px solid var(--line);border-radius:10px;padding:9px 11px;background:var(--surface-2)}\n.compare .box .label{font-size:11px}\n.compare .box b{display:block;font-size:20px;font-weight:600;letter-spacing:-.02em;margin-top:2px}\n.compare .box span{font-size:11px;color:var(--muted)}\n.compare svg{width:14px;height:14px;color:var(--muted)}\n.warnbox{font-size:12.5px;border-radius:10px;padding:9px 11px;margin-top:12px;background:var(--warn-bg);color:var(--warn)}\n.warnbox.bad{background:var(--bad-bg);color:var(--bad)}\n.spin{width:11px;height:11px;border:2px solid var(--line-2);border-top-color:var(--ink);border-radius:50%;display:inline-block;vertical-align:-2px;margin-right:5px;animation:spin .8s linear infinite}\n@keyframes spin{to{transform:rotate(360deg)}}\n\n#toast{position:fixed;left:50%;bottom:24px;transform:translate(-50%,16px);background:var(--primary);color:var(--primary-ink);padding:11px 16px;border-radius:12px;font-size:13px;opacity:0;pointer-events:none;transition:opacity .2s,transform .2s;max-width:min(560px,90vw);z-index:20;box-shadow:0 10px 30px rgba(0,0,0,.3)}\n#toast.on{opacity:1;transform:translate(-50%,0)}\n#tip{position:fixed;pointer-events:none;background:var(--primary);color:var(--primary-ink);font-size:12px;padding:6px 10px;border-radius:8px;opacity:0;transition:opacity .1s;z-index:20;white-space:nowrap}\n\n/* ===== Accent (kept tiny: green only for live / on / up) ===== */\n.t-ni{--tone:var(--ni)} .t-poor{--tone:var(--poor)} .t-mute{--tone:var(--faint)}\n.score .label{display:flex;align-items:center;gap:10px}\n.ico{width:30px;height:30px;border-radius:9px;display:grid;place-items:center;flex:none;background:var(--surface-2);color:var(--ink-2);box-shadow:0 0 0 1px var(--line-2) inset}\n.ico svg{width:16px;height:16px}\n.score .bar i,.hb .bar i{background:var(--tone,var(--ink))}\n.hb.soft .bar i{background:var(--faint)}\n.score .foot .up{color:var(--live);font-weight:600}\n.score .foot .down{color:var(--poor);font-weight:600}\n.nav a.active svg{color:var(--live)}\n.status.ni{color:var(--ni)} .status.ni::before{content:\"\";width:6px;height:6px;border-radius:50%;background:var(--ni)}\n.status.poor{color:var(--poor)} .status.poor::before{content:\"\";width:6px;height:6px;border-radius:50%;background:var(--poor)}\n/* charts v2: true-size SVG, thin green line + soft glow, dotted guides, hover guide */\n.chart{width:100%;max-width:100%;height:auto;display:block;overflow:visible}\n.chart .grid-l{stroke:var(--line);stroke-width:1;stroke-dasharray:2 5}\n.chart .base{stroke:var(--line-2);stroke-width:1}\n.chart .ax{font:500 11px var(--sans);fill:var(--faint);font-variant-numeric:tabular-nums;letter-spacing:.01em}\n.chart .s1{fill:none;stroke:var(--live);stroke-width:1.75;stroke-linejoin:round;stroke-linecap:round}\n.chart .s2{fill:none;stroke:var(--muted);stroke-width:1.25;stroke-dasharray:3 4;stroke-linecap:round;opacity:.75}\n.chart .g-top{stop-color:var(--live);stop-opacity:.11}\n.chart .g-bot{stop-color:var(--live);stop-opacity:0}\n.chart .last{fill:var(--live);stroke:var(--surface);stroke-width:2}\n.chart .last-pulse{fill:var(--live);opacity:.25;transform-box:fill-box;transform-origin:center;animation:pulse 2.4s ease-out infinite}\n@keyframes pulse{0%{transform:scale(1);opacity:.35}100%{transform:scale(3.2);opacity:0}}\n.chart .col .vline{stroke:var(--line-2);stroke-width:1;stroke-dasharray:2 3;opacity:0}\n.chart .col .pt{opacity:0}\n.chart .col .pt.p1{fill:var(--live);stroke:var(--surface);stroke-width:2}\n.chart .col .pt.p2{fill:var(--muted);stroke:var(--surface);stroke-width:2}\n.chart .col:hover .vline,.chart .col:hover .pt{opacity:1}\n.legend i{border-top:1.75px solid var(--live)}\n.legend i.dash{border-top:1.25px dashed var(--muted)}\n/* ===== Smaller screens ===== */\n@media (max-width:1240px){.g4{grid-template-columns:repeat(2,minmax(0,1fr))}}\n@media (max-width:1100px){.g21,.g12{grid-template-columns:minmax(0,1fr)}}\n@media (max-width:860px){\n  .app{grid-template-columns:1fr}\n  .side{position:static;height:auto;border-right:0;border-bottom:1px solid var(--line);padding:10px 12px}\n  .search,.promo,.nav .group,.nav .sep,.nav .product,.side-status,.owner-toggle,.me{display:none}\n  .nav{flex-direction:row;overflow-x:auto;flex:none}\n  .nav a{flex:none}\n  .main{padding:0 16px 60px}\n  .top{margin:0 -16px 22px;padding:0 16px}\n  .g2{grid-template-columns:minmax(0,1fr)}\n}\n@media (max-width:520px){.g4{grid-template-columns:minmax(0,1fr)}.hero h1{font-size:25px}}\n@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}\n\u003c/style\u003e\n\u003cscript\u003e\n  // Dark by default; the theme button saves a choice of light.\n  try { if (localStorage.getItem(\u0027panel-theme\u0027) === \u0027light\u0027) document.documentElement.dataset.theme = \u0027light\u0027; } catch (e) {}\n\u003c/script\u003e\n\u003c/head\u003e\n\u003cbody\u003e\n\u003cdiv class=\"app\"\u003e\n  \u003caside class=\"side\"\u003e\n    \u003cdiv class=\"ws\" title=\"Workspace\"\u003e\n      \u003cspan class=\"ws-logo\"\u003eK\u003c/span\u003e\n      \u003cspan class=\"ws-name\"\u003e\u003cb\u003eKasun Ranawake\u003c/b\u003e\u003csmall\u003eStudio\u003c/small\u003e\u003c/span\u003e\n      \u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003cpath d=\"m7 15 5 5 5-5\"/\u003e\u003cpath d=\"m7 9 5-5 5 5\"/\u003e\u003c/svg\u003e\n    \u003c/div\u003e\n    \u003clabel class=\"search\"\u003e\n      \u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003ccircle cx=\"11\" cy=\"11\" r=\"7\"/\u003e\u003cpath d=\"m21 21-4.3-4.3\"/\u003e\u003c/svg\u003e\n      \u003cinput id=\"navSearch\" type=\"text\" placeholder=\"Search\" aria-label=\"Search the panel\" autocomplete=\"off\"\u003e\n      \u003ckbd\u003e/\u003c/kbd\u003e\n    \u003c/label\u003e\n    \u003cnav class=\"nav\" aria-label=\"Panel\"\u003e\n      \u003cdiv class=\"group\"\u003ePortfolio site\u003c/div\u003e\n      \u003ca href=\"#dashboard\" data-page=\"dashboard\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003crect x=\"3\" y=\"3\" width=\"7\" height=\"7\" rx=\"1.5\"/\u003e\u003crect x=\"14\" y=\"3\" width=\"7\" height=\"7\" rx=\"1.5\"/\u003e\u003crect x=\"3\" y=\"14\" width=\"7\" height=\"7\" rx=\"1.5\"/\u003e\u003crect x=\"14\" y=\"14\" width=\"7\" height=\"7\" rx=\"1.5\"/\u003e\u003c/svg\u003eDashboard\u003c/a\u003e\n      \u003ca href=\"#analytics\" data-page=\"analytics\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003cpath d=\"M3 3v18h18\"/\u003e\u003cpath d=\"m7 15 4-4 3 3 5-6\"/\u003e\u003c/svg\u003eAnalytics\u003c/a\u003e\n      \u003ca href=\"#projects\" data-page=\"projects\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003crect x=\"3\" y=\"4\" width=\"18\" height=\"16\" rx=\"2\"/\u003e\u003ccircle cx=\"9\" cy=\"10\" r=\"2\"/\u003e\u003cpath d=\"m21 16-5-5-9 9\"/\u003e\u003c/svg\u003eProjects\u003c/a\u003e\n      \u003ca href=\"#health\" data-page=\"health\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003cpath d=\"M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z\"/\u003e\u003cpath d=\"m9 12 2 2 4-4\"/\u003e\u003c/svg\u003eHealth\u003cspan class=\"tag\" id=\"healthTag\" hidden\u003e\u003c/span\u003e\u003c/a\u003e\n      \u003ca href=\"#performance\" data-page=\"performance\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003cpath d=\"M12 14l3.5-3.5\"/\u003e\u003cpath d=\"M3.3 17a10 10 0 1 1 17.4 0\"/\u003e\u003c/svg\u003ePerformance\u003c/a\u003e\n      \u003cdiv class=\"group\"\u003eFiles\u003c/div\u003e\n      \u003ca href=\"#files\" data-page=\"files\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003cellipse cx=\"12\" cy=\"5\" rx=\"8\" ry=\"3\"/\u003e\u003cpath d=\"M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5\"/\u003e\u003cpath d=\"M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3\"/\u003e\u003c/svg\u003eFile server\u003c/a\u003e\n      \u003ca href=\"#prepare\" data-page=\"prepare\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003cpath d=\"M12 3v12\"/\u003e\u003cpath d=\"m7 8 5-5 5 5\"/\u003e\u003cpath d=\"M5 21h14\"/\u003e\u003c/svg\u003ePrepare images\u003c/a\u003e\n      \u003ca href=\"#drive\" data-page=\"drive\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003cpath d=\"M21 12a9 9 0 1 1-3-6.7L21 8\"/\u003e\u003cpath d=\"M21 3v5h-5\"/\u003e\u003c/svg\u003eDrive sync\u003cspan class=\"tag\" id=\"driveTag\"\u003eSet up\u003c/span\u003e\u003c/a\u003e\n      \u003cdiv class=\"group\"\u003eStudio\u003c/div\u003e\n      \u003ca href=\"#progress\" data-page=\"progress\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003cpath d=\"M9 11l3 3 8-8\"/\u003e\u003cpath d=\"M20 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11\"/\u003e\u003c/svg\u003eProgress\u003c/a\u003e\n      \u003cdiv class=\"sep\"\u003e\u003c/div\u003e\n      \u003cdiv class=\"group\"\u003eProducts\u003c/div\u003e\n      \u003ca class=\"product\" href=\"https://brandsbykasun.com/\" target=\"_blank\" rel=\"noopener\"\u003e\u003cspan class=\"dot\" style=\"background:#e5e5e5\"\u003e\u003c/span\u003ebrandsbykasun.com\u003cspan class=\"tag live\"\u003eLive\u003c/span\u003e\u003c/a\u003e\n      \u003ca class=\"product soon\" aria-disabled=\"true\"\u003e\u003cspan class=\"dot\" style=\"background:var(--raised);box-shadow:0 0 0 1px var(--line-2) inset\"\u003e\u003c/span\u003eNext digital product\u003cspan class=\"tag\"\u003eSoon\u003c/span\u003e\u003c/a\u003e\n    \u003c/nav\u003e\n    \u003cdiv class=\"promo\"\u003e\n      \u003cdiv class=\"pi\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003cpath d=\"M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z\"/\u003e\u003cpath d=\"M12 11v5\"/\u003e\u003cpath d=\"m9.5 13.5 2.5-2.5 2.5 2.5\"/\u003e\u003c/svg\u003e\u003c/div\u003e\n      \u003cb id=\"promoTitle\"\u003eKeep a copy in Google Drive\u003c/b\u003e\n      \u003cp id=\"promoText\"\u003eEvery project on your Work page, copied into your Drive each time you publish.\u003c/p\u003e\n      \u003ca class=\"btn block\" href=\"#drive\" id=\"promoBtn\"\u003eSet up Drive sync\u003c/a\u003e\n    \u003c/div\u003e\n    \u003cdiv class=\"side-status\" id=\"sideFoot\"\u003eNo live figures yet.\u003c/div\u003e\n    \u003clabel class=\"owner-toggle\" id=\"ownerToggle\" hidden title=\"Your visits on this device are left out of the analytics\"\u003e\n      \u003cspan class=\"switch\"\u003e\u003cinput id=\"ownerSwitch\" type=\"checkbox\"\u003e\u003ci\u003e\u003c/i\u003e\u003c/span\u003eDon\u0027t count my visits here\n    \u003c/label\u003e\n    \u003cdiv class=\"me\"\u003e\n      \u003cspan class=\"avatar\"\u003eK\u003c/span\u003e\n      \u003cspan class=\"me-text\"\u003e\u003cb\u003eKasun Ranawake\u003c/b\u003e\u003csmall\u003eOwner · private\u003c/small\u003e\u003c/span\u003e\n      \u003ca class=\"icon-btn\" id=\"signout\" href=\"/logout\" title=\"Sign out\" aria-label=\"Sign out\" hidden\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003cpath d=\"M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4\"/\u003e\u003cpath d=\"m16 17 5-5-5-5\"/\u003e\u003cpath d=\"M21 12H9\"/\u003e\u003c/svg\u003e\u003c/a\u003e\n    \u003c/div\u003e\n  \u003c/aside\u003e\n\n  \u003cmain class=\"main\"\u003e\n    \u003cheader class=\"top\"\u003e\n      \u003cdiv class=\"crumb\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003crect x=\"3\" y=\"3\" width=\"7\" height=\"7\" rx=\"1.5\"/\u003e\u003crect x=\"14\" y=\"3\" width=\"7\" height=\"7\" rx=\"1.5\"/\u003e\u003crect x=\"3\" y=\"14\" width=\"7\" height=\"7\" rx=\"1.5\"/\u003e\u003crect x=\"14\" y=\"14\" width=\"7\" height=\"7\" rx=\"1.5\"/\u003e\u003c/svg\u003e\u003cspan id=\"crumb\"\u003eDashboard\u003c/span\u003e\u003c/div\u003e\n      \u003cdiv class=\"head-actions\"\u003e\n        \u003cbutton class=\"icon-btn\" id=\"theme\" type=\"button\" aria-label=\"Switch to light mode\" title=\"Light or dark\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003ccircle cx=\"12\" cy=\"12\" r=\"4\"/\u003e\u003cpath d=\"M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4\"/\u003e\u003c/svg\u003e\u003c/button\u003e\n        \u003ca class=\"btn primary\" href=\"https://brandsbykasun.com/\" target=\"_blank\" rel=\"noopener\"\u003eOpen site\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003cpath d=\"M7 17 17 7\"/\u003e\u003cpath d=\"M8 7h9v9\"/\u003e\u003c/svg\u003e\u003c/a\u003e\n      \u003c/div\u003e\n    \u003c/header\u003e\n    \u003cdiv class=\"hero\"\u003e\u003ch1 id=\"title\"\u003eWelcome back, Kasun\u003c/h1\u003e\u003cdiv class=\"date\" id=\"today\"\u003e\u003c/div\u003e\u003c/div\u003e\n\n    \u003c!-- ============ 01 DASHBOARD ============ --\u003e\n    \u003csection class=\"page\" data-page=\"dashboard\"\u003e\n      \u003cdiv class=\"grid g4\" id=\"dashScores\"\u003e\u003c/div\u003e\n\n      \u003cdiv class=\"grid g21\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eWeekly traffic\u003c/div\u003e\u003cdiv class=\"chips\"\u003e\u003cspan class=\"chip sample\" data-src=\"traffic\"\u003eNo data\u003c/span\u003e\u003cspan class=\"chip\"\u003eLast 7 days\u003c/span\u003e\u003c/div\u003e\u003c/div\u003e\n          \u003cdiv class=\"legend\"\u003e\u003cspan\u003e\u003ci\u003e\u003c/i\u003eVisitors\u003c/span\u003e\u003cspan\u003e\u003ci class=\"dash\"\u003e\u003c/i\u003ePage views ÷ 3\u003c/span\u003e\u003c/div\u003e\n          \u003cdiv id=\"chWeek\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eVisitors by hour\u003c/div\u003e\u003cspan class=\"chip sample\" data-src=\"hours\"\u003eNo data\u003c/span\u003e\u003c/div\u003e\n          \u003cdiv id=\"chHour\"\u003e\u003c/div\u003e\n          \u003cdiv class=\"label\" id=\"hourNote\" style=\"color:var(--muted);margin-top:8px;font-size:10px\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n\n      \u003cdiv class=\"grid g2\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eViews per project\u003c/div\u003e\u003cdiv class=\"chips\"\u003e\u003cspan class=\"chip sample\" data-src=\"pages\"\u003eNo data\u003c/span\u003e\u003cspan class=\"chip\"\u003e30 days\u003c/span\u003e\u003c/div\u003e\u003c/div\u003e\n          \u003cdiv class=\"hbars\" id=\"hbProjects\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eToday\u0027s focus\u003c/div\u003e\u003cspan class=\"chip dark\" id=\"focusCount\"\u003e0 of 0\u003c/span\u003e\u003c/div\u003e\n          \u003cul class=\"list\" id=\"focusList\"\u003e\u003c/ul\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n\n      \u003cdiv class=\"grid g2\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eFile server\u003c/div\u003e\u003ca class=\"chip\" href=\"#files\" style=\"text-decoration:none\"\u003eOpen ↗\u003c/a\u003e\u003c/div\u003e\n          \u003cdiv class=\"hbars\" id=\"hbStorage\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003ePerformance\u003c/div\u003e\u003cdiv class=\"chips\"\u003e\u003cspan class=\"chip sample\" data-src=\"vitals\"\u003eNo data\u003c/span\u003e\u003cspan class=\"chip\"\u003eReal visitors\u003c/span\u003e\u003c/div\u003e\u003c/div\u003e\n          \u003cdiv class=\"hbars\" id=\"hbVitals\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n    \u003c/section\u003e\n\n    \u003c!-- ============ 02 ANALYTICS ============ --\u003e\n    \u003csection class=\"page\" data-page=\"analytics\"\u003e\n      \u003cdiv class=\"grid g4\" id=\"anaScores\"\u003e\u003c/div\u003e\n      \u003cdiv class=\"card\" style=\"margin-bottom:20px\"\u003e\n        \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eTraffic\u003c/div\u003e\u003cdiv class=\"chips\"\u003e\u003cspan class=\"chip sample\" data-src=\"traffic\"\u003eNo data\u003c/span\u003e\u003cspan class=\"chip\"\u003eLast 30 days\u003c/span\u003e\u003c/div\u003e\u003c/div\u003e\n        \u003cdiv class=\"legend\"\u003e\u003cspan\u003e\u003ci\u003e\u003c/i\u003eVisitors\u003c/span\u003e\u003cspan\u003e\u003ci class=\"dash\"\u003e\u003c/i\u003ePage views ÷ 3\u003c/span\u003e\u003c/div\u003e\n        \u003cdiv id=\"ch30\"\u003e\u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"grid g2\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eTop pages\u003c/div\u003e\u003cspan class=\"chip sample\" data-src=\"pages\"\u003eNo data\u003c/span\u003e\u003c/div\u003e\n          \u003ctable\u003e\u003cthead\u003e\u003ctr\u003e\u003cth\u003ePage\u003c/th\u003e\u003cth class=\"num\"\u003eViews\u003c/th\u003e\u003cth class=\"num\"\u003eShare\u003c/th\u003e\u003c/tr\u003e\u003c/thead\u003e\u003ctbody id=\"tPages\"\u003e\u003c/tbody\u003e\u003c/table\u003e\n        \u003c/div\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eWhere visitors come from\u003c/div\u003e\u003cspan class=\"chip sample\" data-src=\"sources\"\u003eNo data\u003c/span\u003e\u003c/div\u003e\n          \u003cdiv class=\"hbars\" id=\"hbSources\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"grid g2\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eCountries\u003c/div\u003e\u003cspan class=\"chip sample\" data-src=\"countries\"\u003eNo data\u003c/span\u003e\u003c/div\u003e\n          \u003cdiv class=\"hbars\" id=\"hbCountries\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eDevices\u003c/div\u003e\u003cspan class=\"chip sample\" data-src=\"devices\"\u003eNo data\u003c/span\u003e\u003c/div\u003e\n          \u003cdiv id=\"devices\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n    \u003c/section\u003e\n\n    \u003c!-- ============ 03 PROJECTS ============ --\u003e\n    \u003csection class=\"page\" data-page=\"projects\"\u003e\n      \u003cdiv class=\"card\" style=\"margin-bottom:20px\"\u003e\n        \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eAll projects\u003c/div\u003e\u003cdiv class=\"chips\"\u003e\u003cspan class=\"chip real\" data-src=\"projects\" data-live=\"Projects: live\"\u003eProjects: real\u003c/span\u003e\u003cspan class=\"chip sample\" data-src=\"pages\" data-live=\"Views: live\"\u003eViews: no data\u003c/span\u003e\u003c/div\u003e\u003c/div\u003e\n        \u003cdiv style=\"overflow-x:auto\"\u003e\n          \u003ctable\u003e\n            \u003cthead\u003e\u003ctr\u003e\u003cth\u003e#\u003c/th\u003e\u003cth\u003eProject\u003c/th\u003e\u003cth\u003eDiscipline\u003c/th\u003e\u003cth class=\"num\"\u003eYear\u003c/th\u003e\u003cth class=\"num\"\u003eMedia\u003c/th\u003e\u003cth class=\"num\"\u003eViews · 30d\u003c/th\u003e\u003cth\u003eShare\u003c/th\u003e\u003cth\u003eStatus\u003c/th\u003e\u003c/tr\u003e\u003c/thead\u003e\n            \u003ctbody id=\"tProjects\"\u003e\u003c/tbody\u003e\n          \u003c/table\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"grid g2\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eComing next\u003c/div\u003e\u003cspan class=\"chip\"\u003ePipeline\u003c/span\u003e\u003c/div\u003e\n          \u003cul class=\"list\"\u003e\n            \u003cli\u003e\u003cspan class=\"t\" style=\"color:var(--muted)\"\u003eNo upcoming projects listed.\u003c/span\u003e\u003c/li\u003e\n          \u003c/ul\u003e\n        \u003c/div\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eHow a project goes live\u003c/div\u003e\u003c/div\u003e\n          \u003cdiv class=\"note\"\u003eKeep your images in \u003cb\u003eDrive → brandsbykasun.com → Work → project → PNGs\u003c/b\u003e. Prepare them (Prepare images), add them in Pages CMS, check the preview, then say \u003cb\u003e\"Yes, publish it\"\u003c/b\u003e. Once it\u0027s live, \u003cb\u003eDrive sync\u003c/b\u003e copies the published project into its \u003cb\u003eWebsite copy\u003c/b\u003e folder on its own.\u003c/div\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n    \u003c/section\u003e\n\n    \u003c!-- ============ 04 FILE SERVER ============ --\u003e\n    \u003csection class=\"page\" data-page=\"files\"\u003e\n      \u003cdiv class=\"grid g4\" id=\"fileScores\"\u003e\u003c/div\u003e\n      \u003cdiv class=\"grid g12\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eWhere your files live\u003c/div\u003e\u003c/div\u003e\n          \u003cul class=\"roadmap\"\u003e\n            \u003cli class=\"done\"\u003e\u003cspan class=\"n\"\u003e1\u003c/span\u003e\u003cdiv\u003e\u003cb\u003eGoogle Drive\u003c/b\u003e\u003cp\u003eOne folder per project: your editable files and PNGs, plus a copy of everything published on the site (kept in step by Drive sync). 15 GB free, with a 30-day trash and version history.\u003c/p\u003e\u003c/div\u003e\u003cspan class=\"chip\"\u003eHome\u003c/span\u003e\u003c/li\u003e\n            \u003cli class=\"done\"\u003e\u003cspan class=\"n\"\u003e2\u003c/span\u003e\u003cdiv\u003e\u003cb\u003eGitHub\u003c/b\u003e\u003cp\u003eThe site\u0027s web-size copies (about 1 MB each), with every past version kept for good.\u003c/p\u003e\u003c/div\u003e\u003cspan class=\"chip\"\u003eBackup\u003c/span\u003e\u003c/li\u003e\n            \u003cli class=\"done\"\u003e\u003cspan class=\"n\"\u003e3\u003c/span\u003e\u003cdiv\u003e\u003cb\u003eCloudflare\u003c/b\u003e\u003cp\u003eServes the site fast worldwide. Rebuilt from GitHub on every publish.\u003c/p\u003e\u003c/div\u003e\u003cspan class=\"chip\"\u003eLive\u003c/span\u003e\u003c/li\u003e\n          \u003c/ul\u003e\n        \u003c/div\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eLargest files on the site\u003c/div\u003e\u003cspan class=\"chip real\" data-src=\"repo\"\u003eReal · 15 Dec\u003c/span\u003e\u003c/div\u003e\n          \u003ctable\u003e\u003cthead\u003e\u003ctr\u003e\u003cth\u003eFile\u003c/th\u003e\u003cth class=\"num\"\u003eSize\u003c/th\u003e\u003cth class=\"num\"\u003eLimit\u003c/th\u003e\u003c/tr\u003e\u003c/thead\u003e\u003ctbody id=\"tLargest\"\u003e\u003c/tbody\u003e\u003c/table\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"card\"\u003e\n        \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eLimits to keep in mind\u003c/div\u003e\u003cspan class=\"chip real\"\u003eReal\u003c/span\u003e\u003c/div\u003e\n        \u003cdl class=\"kv\"\u003e\n          \u003cdt\u003eOne file on the site\u003c/dt\u003e\u003cdd\u003eunder 25 MB (Cloudflare refuses bigger)\u003c/dd\u003e\n          \u003cdt\u003eImages\u003c/dt\u003e\u003cdd\u003eabout 2000px, WebP, under 1 MB\u003c/dd\u003e\n          \u003cdt\u003eFilms (MP4)\u003c/dt\u003e\u003cdd\u003eunder 20 MB\u003c/dd\u003e\n          \u003cdt\u003eFiles on the site\u003c/dt\u003e\u003cdd id=\"filesUsed\"\u003e20,000 max · 139 used\u003c/dd\u003e\n          \u003cdt\u003eSite builds\u003c/dt\u003e\u003cdd\u003e500 a month, free\u003c/dd\u003e\n          \u003cdt\u003eGoogle Drive\u003c/dt\u003e\u003cdd\u003e15 GB, shared with Gmail and Photos\u003c/dd\u003e\n        \u003c/dl\u003e\n      \u003c/div\u003e\n    \u003c/section\u003e\n\n    \u003c!-- ============ HEALTH ============ --\u003e\n    \u003csection class=\"page\" data-page=\"health\"\u003e\n      \u003cdiv class=\"grid g4\" id=\"healthScores\"\u003e\u003c/div\u003e\n      \u003cdiv class=\"card\" style=\"margin-bottom:20px\"\u003e\n        \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eHealth log\u003c/div\u003e\u003cdiv class=\"drive-actions\"\u003e\u003cspan class=\"chip\" id=\"healthRange\"\u003e—\u003c/span\u003e\u003cbutton class=\"btn primary\" id=\"healthCheckBtn\" type=\"button\"\u003eCheck now\u003c/button\u003e\u003c/div\u003e\u003c/div\u003e\n        \u003cdiv class=\"hgrid\" id=\"healthGrid\"\u003e\u003c/div\u003e\n        \u003cdiv class=\"hkey\"\u003e\u003cspan\u003e\u003ci style=\"background:var(--line-2)\"\u003e\u003c/i\u003eFine\u003c/span\u003e\u003cspan\u003e\u003ci style=\"background:var(--surface-2);box-shadow:0 0 0 1px var(--line-2) inset\"\u003e\u003c/i\u003eCouldn\u0027t check\u003c/span\u003e\u003cspan\u003e\u003ci style=\"background:var(--ni)\"\u003e\u003c/i\u003eNeeds a look\u003c/span\u003e\u003cspan\u003e\u003ci style=\"background:var(--poor)\"\u003e\u003c/i\u003eProblem\u003c/span\u003e\u003cspan\u003e\u003ci style=\"box-shadow:0 0 0 1px var(--line) inset\"\u003e\u003c/i\u003eNo check that time\u003c/span\u003e\u003cspan class=\"hkey-note\"\u003eLast 7 days here. Older checks are saved in the repo (panel-logs branch).\u003c/span\u003e\u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"card\" style=\"margin-bottom:20px\"\u003e\n        \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eNeeds attention\u003c/div\u003e\u003cspan class=\"chip\" id=\"healthIssuesCount\"\u003e—\u003c/span\u003e\u003c/div\u003e\n        \u003cdiv style=\"overflow-x:auto\"\u003e\u003ctable\u003e\u003cthead\u003e\u003ctr\u003e\u003cth\u003eStatus\u003c/th\u003e\u003cth\u003eCheck\u003c/th\u003e\u003cth\u003eWhere it comes from\u003c/th\u003e\u003cth\u003eWhat was found\u003c/th\u003e\u003c/tr\u003e\u003c/thead\u003e\u003ctbody id=\"tHealthIssues\"\u003e\u003c/tbody\u003e\u003c/table\u003e\u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"card\"\u003e\n        \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eAll checks\u003c/div\u003e\u003cdiv class=\"seg\" id=\"healthFilter\" role=\"group\" aria-label=\"Show checks by status\"\u003e\u003c/div\u003e\u003c/div\u003e\n        \u003cdiv class=\"scrollbox\"\u003e\u003ctable\u003e\u003cthead\u003e\u003ctr\u003e\u003cth\u003eStatus\u003c/th\u003e\u003cth\u003eCheck\u003c/th\u003e\u003cth\u003eWhere it comes from\u003c/th\u003e\u003cth\u003eResult\u003c/th\u003e\u003c/tr\u003e\u003c/thead\u003e\u003ctbody id=\"tHealthAll\"\u003e\u003c/tbody\u003e\u003c/table\u003e\u003c/div\u003e\n      \u003c/div\u003e\n    \u003c/section\u003e\n\n    \u003c!-- ============ DRIVE SYNC ============ --\u003e\n    \u003csection class=\"page\" data-page=\"drive\"\u003e\n      \u003cdiv class=\"grid g4\" id=\"driveScores\"\u003e\u003c/div\u003e\n      \u003cdiv class=\"grid g21\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eYour projects in Drive\u003c/div\u003e\u003cdiv class=\"drive-actions\" id=\"driveActions\"\u003e\u003c/div\u003e\u003c/div\u003e\n          \u003cdiv style=\"overflow-x:auto\"\u003e\u003ctable\u003e\u003cthead\u003e\u003ctr\u003e\u003cth\u003eProject\u003c/th\u003e\u003cth class=\"num\"\u003eFiles\u003c/th\u003e\u003cth class=\"num\"\u003eSize\u003c/th\u003e\u003cth\u003eStatus\u003c/th\u003e\u003cth\u003e\u003c/th\u003e\u003c/tr\u003e\u003c/thead\u003e\u003ctbody id=\"tDrive\"\u003e\u003c/tbody\u003e\u003c/table\u003e\u003c/div\u003e\n          \u003cdiv class=\"label\" id=\"driveProgress\" style=\"color:var(--muted);margin-top:12px;font-size:11px\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eFolders in your Drive\u003c/div\u003e\u003ca class=\"chip\" id=\"driveRootLink\" href=\"https://drive.google.com/drive/my-drive\" target=\"_blank\" rel=\"noopener\" style=\"text-decoration:none\"\u003eOpen ↗\u003c/a\u003e\u003c/div\u003e\n          \u003cul class=\"tree\" id=\"driveTree\"\u003e\u003c/ul\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"grid g2\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eRecent copies\u003c/div\u003e\u003cspan class=\"chip\"\u003eLast 7 days\u003c/span\u003e\u003c/div\u003e\n          \u003cul class=\"list\" id=\"driveRuns\"\u003e\u003c/ul\u003e\n        \u003c/div\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eHow it works\u003c/div\u003e\u003cspan class=\"chip real\"\u003eReal\u003c/span\u003e\u003c/div\u003e\n          \u003cdl class=\"kv\"\u003e\n            \u003cdt\u003eWhat is copied\u003c/dt\u003e\u003cdd\u003eevery project on the Work page\u003c/dd\u003e\n            \u003cdt\u003eWhich files\u003c/dt\u003e\u003cdd\u003eimages and films as published, plus details\u003c/dd\u003e\n            \u003cdt\u003eWhen\u003c/dt\u003e\u003cdd\u003eeach time you publish (no schedule)\u003c/dd\u003e\n            \u003cdt\u003eChanged file\u003c/dt\u003e\u003cdd\u003ereplaces the old one in place\u003c/dd\u003e\n            \u003cdt\u003eImage taken out\u003c/dt\u003e\u003cdd\u003etaken out of the copy too\u003c/dd\u003e\n            \u003cdt\u003eChange history\u003c/dt\u003e\u003cdd\u003edated list in each project folder\u003c/dd\u003e\n            \u003cdt\u003ePanel can see\u003c/dt\u003e\u003cdd\u003eonly the folders it made\u003c/dd\u003e\n          \u003c/dl\u003e\n          \u003cdiv class=\"note\" id=\"driveConn\" style=\"margin-top:16px\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n    \u003c/section\u003e\n\n    \u003c!-- ============ 05 PREPARE IMAGES ============ --\u003e\n    \u003csection class=\"page\" data-page=\"prepare\"\u003e\n      \u003cdiv class=\"grid g4\"\u003e\n        \u003cdiv class=\"card score\" id=\"stReady\"\u003e\u003cdiv class=\"label\"\u003eFiles ready\u003c/div\u003e\u003cdiv class=\"v\"\u003e0\u003c/div\u003e\u003cdiv class=\"sub\"\u003eof 0 added\u003c/div\u003e\u003cdiv class=\"edge\" style=\"width:0\"\u003e\u003c/div\u003e\u003c/div\u003e\n        \u003cdiv class=\"card score\" id=\"stSize\"\u003e\u003cdiv class=\"label\"\u003eTotal size\u003c/div\u003e\u003cdiv class=\"v\"\u003e0 MB\u003c/div\u003e\u003cdiv class=\"sub\"\u003efor the site\u003c/div\u003e\u003c/div\u003e\n        \u003cdiv class=\"card score\" id=\"stSaved\"\u003e\u003cdiv class=\"label\"\u003eSpace saved\u003c/div\u003e\u003cdiv class=\"v\"\u003e0%\u003c/div\u003e\u003cdiv class=\"sub\"\u003evs. originals\u003c/div\u003e\u003c/div\u003e\n        \u003cdiv class=\"card score\" id=\"stWarn\"\u003e\u003cdiv class=\"label\"\u003eNeeds a look\u003c/div\u003e\u003cdiv class=\"v\"\u003e0\u003c/div\u003e\u003cdiv class=\"sub\"\u003ewarnings or skipped\u003c/div\u003e\u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"grid g21\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eProject images\u003c/div\u003e\n            \u003cdiv class=\"chips\"\u003e\n              \u003cbutton class=\"btn\" id=\"clear\" type=\"button\" disabled\u003eStart over\u003c/button\u003e\n              \u003cbutton class=\"btn\" id=\"saveFolder\" type=\"button\" disabled\u003eSave into a folder\u003c/button\u003e\n              \u003cbutton class=\"btn primary\" id=\"saveZip\" type=\"button\" disabled\u003eDownload ZIP\u003c/button\u003e\n            \u003c/div\u003e\n          \u003c/div\u003e\n          \u003cdiv class=\"field\"\u003e\n            \u003clabel for=\"project\"\u003eProject name\u003c/label\u003e\n            \u003cinput id=\"project\" type=\"text\" placeholder=\"Project name\" autocomplete=\"off\"\u003e\n            \u003cdiv class=\"hint\"\u003eFiles will be named \u003ccode id=\"example\"\u003eprojectname-01.webp\u003c/code\u003e · the first image is the hero and Work thumbnail\u003c/div\u003e\n          \u003c/div\u003e\n          \u003cdiv id=\"drop\" tabindex=\"0\" role=\"button\" aria-label=\"Add images\"\u003e\n            \u003cstrong\u003eDrop images or a project folder\u003c/strong\u003e\n            \u003cspan\u003eOnly the PNGs folder is used · PNG, JPG, WebP, MP4 · editable files are skipped\u003c/span\u003e\n          \u003c/div\u003e\n          \u003cinput id=\"picker\" type=\"file\" multiple accept=\"image/png,image/jpeg,image/webp,video/mp4\" hidden\u003e\n          \u003cdiv class=\"progress\" id=\"progress\"\u003e\u003ci\u003e\u003c/i\u003e\u003c/div\u003e\n          \u003cdiv id=\"pgrid\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n        \u003cdiv\u003e\n          \u003cdiv class=\"card\" style=\"margin-bottom:20px\"\u003e\n            \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eDetails\u003c/div\u003e\u003cspan class=\"chip\" id=\"inspName\"\u003e—\u003c/span\u003e\u003c/div\u003e\n            \u003cdiv id=\"inspector\"\u003e\u003cdiv class=\"empty\"\u003eSelect an image to see its details.\u003c/div\u003e\u003c/div\u003e\n          \u003c/div\u003e\n          \u003cdiv class=\"card\"\u003e\n            \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eThen, in Pages CMS\u003c/div\u003e\u003c/div\u003e\n            \u003cul class=\"roadmap\"\u003e\n              \u003cli\u003e\u003cspan class=\"n\"\u003e1\u003c/span\u003e\u003cdiv\u003e\u003cb\u003eCover image\u003c/b\u003e\u003cp\u003eUpload \u003cspan class=\"mono\"\u003e-01\u003c/span\u003e (or a \u003cspan class=\"mono\"\u003e-00\u003c/span\u003e film).\u003c/p\u003e\u003c/div\u003e\u003cspan\u003e\u003c/span\u003e\u003c/li\u003e\n              \u003cli\u003e\u003cspan class=\"n\"\u003e2\u003c/span\u003e\u003cdiv\u003e\u003cb\u003eProject gallery\u003c/b\u003e\u003cp\u003eAdd \u003cspan class=\"mono\"\u003e-02\u003c/span\u003e, \u003cspan class=\"mono\"\u003e-03\u003c/span\u003e… one item each.\u003c/p\u003e\u003c/div\u003e\u003cspan\u003e\u003c/span\u003e\u003c/li\u003e\n              \u003cli\u003e\u003cspan class=\"n\"\u003e3\u003c/span\u003e\u003cdiv\u003e\u003cb\u003eFilm first?\u003c/b\u003e\u003cp\u003eGive it a poster image: that still becomes the Work thumbnail.\u003c/p\u003e\u003c/div\u003e\u003cspan\u003e\u003c/span\u003e\u003c/li\u003e\n            \u003c/ul\u003e\n          \u003c/div\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n    \u003c/section\u003e\n\n    \u003c!-- ============ 07 PERFORMANCE ============ --\u003e\n    \u003csection class=\"page\" data-page=\"performance\"\u003e\n      \u003cdiv class=\"grid g4\" id=\"perfScores\"\u003e\u003c/div\u003e\n      \u003cdiv class=\"grid g21\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eLoading time (LCP) per day\u003c/div\u003e\u003cdiv class=\"chips\"\u003e\u003cspan class=\"chip sample\" data-src=\"vitalsDaily\"\u003eNo data\u003c/span\u003e\u003cspan class=\"chip\" id=\"lcpRange\"\u003eLast 14 days\u003c/span\u003e\u003c/div\u003e\u003c/div\u003e\n          \u003cdiv class=\"legend\" id=\"lcpLegend\"\u003e\u003cspan\u003e\u003ci\u003e\u003c/i\u003ePhones\u003c/span\u003e\u003cspan\u003e\u003ci class=\"dash\"\u003e\u003c/i\u003eDesktop\u003c/span\u003e\u003c/div\u003e\n          \u003cdiv id=\"chLcp\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eSite checks\u003c/div\u003e\u003cspan class=\"chip real\"\u003eReal\u003c/span\u003e\u003c/div\u003e\n          \u003cul class=\"list\"\u003e\n            \u003cli\u003e\u003cspan class=\"status live good\"\u003ePass\u003c/span\u003e\u003cspan class=\"t\"\u003eSite audit, 7 pages × 6 sizes\u003c/span\u003e\u003cspan class=\"end\"\u003e14 Dec\u003c/span\u003e\u003c/li\u003e\n            \u003cli\u003e\u003cspan class=\"status live good\"\u003ePass\u003c/span\u003e\u003cspan class=\"t\"\u003eNo text under 11px on phones\u003c/span\u003e\u003cspan class=\"end\"\u003e14 Dec\u003c/span\u003e\u003c/li\u003e\n            \u003cli\u003e\u003cspan class=\"status live good\"\u003ePass\u003c/span\u003e\u003cspan class=\"t\"\u003eTap targets 24px or more\u003c/span\u003e\u003cspan class=\"end\"\u003e14 Dec\u003c/span\u003e\u003c/li\u003e\n            \u003cli\u003e\u003cspan class=\"status live good\"\u003ePass\u003c/span\u003e\u003cspan class=\"t\"\u003eSitemap read by Google\u003c/span\u003e\u003cspan class=\"end\"\u003e15 Dec\u003c/span\u003e\u003c/li\u003e\n          \u003c/ul\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"card\"\u003e\n        \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eSpeed per page\u003c/div\u003e\u003cspan class=\"chip sample\" data-src=\"vitalsPages\"\u003eNo data\u003c/span\u003e\u003c/div\u003e\n        \u003cdiv style=\"overflow-x:auto\"\u003e\u003ctable\u003e\u003cthead\u003e\u003ctr\u003e\u003cth\u003ePage\u003c/th\u003e\u003cth class=\"num\"\u003eLoading (LCP)\u003c/th\u003e\u003cth class=\"num\"\u003eResponse (INP)\u003c/th\u003e\u003cth class=\"num\"\u003eStability (CLS)\u003c/th\u003e\u003cth\u003eRating\u003c/th\u003e\u003c/tr\u003e\u003c/thead\u003e\u003ctbody id=\"tSpeed\"\u003e\u003c/tbody\u003e\u003c/table\u003e\u003c/div\u003e\n      \u003c/div\u003e\n    \u003c/section\u003e\n\n    \u003c!-- ============ 08 PROGRESS ============ --\u003e\n    \u003csection class=\"page\" data-page=\"progress\"\u003e\n      \u003cdiv class=\"grid g4\" id=\"progScores\"\u003e\u003c/div\u003e\n      \u003cdiv class=\"grid g2\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eStudio panel build plan\u003c/div\u003e\u003cspan class=\"chip dark\"\u003eStage 4 of 6\u003c/span\u003e\u003c/div\u003e\n          \u003cul class=\"roadmap\" id=\"roadmap\"\u003e\u003c/ul\u003e\n        \u003c/div\u003e\n        \u003cdiv\u003e\n          \u003cdiv class=\"card\" style=\"margin-bottom:20px\"\u003e\n            \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eTo do\u003c/div\u003e\u003cspan class=\"chip dark\" id=\"todoCount\"\u003e0 of 0\u003c/span\u003e\u003c/div\u003e\n            \u003cul class=\"list\" id=\"todoList\"\u003e\u003c/ul\u003e\n          \u003c/div\u003e\n          \u003cdiv class=\"card\"\u003e\n            \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eRecent decisions\u003c/div\u003e\u003cspan class=\"chip real\"\u003eReal\u003c/span\u003e\u003c/div\u003e\n            \u003cul class=\"list\" id=\"decisions\"\u003e\u003c/ul\u003e\n          \u003c/div\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n    \u003c/section\u003e\n  \u003c/main\u003e\n\u003c/div\u003e\n\u003cdiv id=\"toast\" role=\"status\" aria-live=\"polite\"\u003e\u003c/div\u003e\n\u003cdiv id=\"tip\" aria-hidden=\"true\"\u003e\u003c/div\u003e\n\n\u003cscript\u003e\n(() =\u003e {\n  const $ = (id) =\u003e document.getElementById(id);\n  const esc = (s) =\u003e String(s).replace(/[\u0026\u003c\u003e\"\u0027]/g, (c) =\u003e ({ \u0027\u0026\u0027: \u0027\u0026amp;\u0027, \u0027\u003c\u0027: \u0027\u0026lt;\u0027, \u0027\u003e\u0027: \u0027\u0026gt;\u0027, \u0027\"\u0027: \u0027\u0026quot;\u0027, \"\u0027\": \u0027\u0026#39;\u0027 }[c]));\n  const fmt = (n) =\u003e Number(n).toLocaleString(\u0027en-US\u0027);\n\n  // ================= DATA =================\n  // The page starts with a snapshot (real) and example figures (sample). When it\u0027s served\n  // online by the panel Worker, /api/summary replaces them with live figures (see applyLive).\n  const today = new Date();\n  const LIVE = {};   // section name → true once live figures arrived\n  const dayLabel = (d) =\u003e d.toLocaleDateString(\u0027en-US\u0027, { weekday: \u0027short\u0027, timeZone: \u0027UTC\u0027 });\n  const dateLabel = (d) =\u003e d.toLocaleDateString(\u0027en-GB\u0027, { day: \u0027numeric\u0027, month: \u0027short\u0027, timeZone: \u0027UTC\u0027 });\n  const daysBack = (n) =\u003e { const d = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate(), 12)); d.setUTCDate(d.getUTCDate() - n); return d; };\n  const sum = (list, f) =\u003e list.reduce((s, x) =\u003e s + (f ? f(x) : x), 0);\n  const pct = (part, whole) =\u003e (whole ? Math.round((part / whole) * 100) : 0);\n\n  // REAL snapshot (GitHub, 15 Dec 2026), newest first like the site\n  let PROJECTS = [\n    { slug: \u0027gudfellas\u0027, title: \u0027Gudfellas Studio\u0027, discipline: \u0027Creative studio · Brand identity\u0027, year: 2026, media: 9 },\n    { slug: \u0027formwork\u0027, title: \u0027Formwork Architects\u0027, discipline: \u0027Architecture · Studio identity\u0027, year: 2025, media: 8 },\n    { slug: \u0027aterra\u0027, title: \u0027Aterra\u0027, discipline: \u0027Furniture · Brand identity\u0027, year: 2026, media: 8 },\n  ];\n  const MB = 1048576;\n  let REPO = {\n    files: 139, bytes: 7.8 * MB, media: 119, mediaBytes: 7.5 * MB, historyKB: 22 * 1024,\n    largest: [\n      { path: \u0027assets/Stduio-00.mp4\u0027, bytes: 1.54 * MB }, { path: \u0027assets/Studio-03-1920.webp\u0027, bytes: 0.24 * MB },\n      { path: \u0027assets/Aterra-06-1920.webp\u0027, bytes: 0.22 * MB }, { path: \u0027assets/Aterra-01-1920.webp\u0027, bytes: 0.19 * MB },\n      { path: \u0027assets/Studio-03.webp\u0027, bytes: 0.19 * MB },\n    ],\n  };\n  const DECISIONS = [\n    [\u0027Drive sync: every Work page project is copied to Drive; never deletes\u0027, \u002715 Dec\u0027],\n    [\u0027Panel shows real figures only; counting restarted clean\u0027, \u002715 Dec\u0027],\n    [\u0027Two-factor on for Cloudflare and GitHub (authenticator app)\u0027, \u002715 Dec\u0027],\n    [\u0027Panel: dark SaaS design; your own visits are no longer counted\u0027, \u002715 Dec\u0027],\n    [\u0027Private panel online behind Google sign-in (Stage 2)\u0027, \u002715 Dec\u0027],\n    [\u0027Drive is the home of your work; only PNGs folders are read\u0027, \u002715 Dec\u0027],\n    [\u0027Content system: free version, no card anywhere\u0027, \u002715 Dec\u0027],\n    [\u0027Security: HSTS, DMARC (monitoring) and DNSSEC on\u0027, \u002715 Dec\u0027],\n    [\u0027Google Search Console and Bing set up\u0027, \u002715 Dec\u0027],\n  ];\n  const ROADMAP = [\n    [\u0027done\u0027, \u0027Prepare images\u0027, \u0027Automatic naming, resizing and WebP. Built; test with a real project.\u0027],\n    [\u0027done\u0027, \u0027Private panel\u0027, \u0027Online at admin.brandsbykasun.com, behind Google sign-in, with live analytics.\u0027],\n    [\u0027done\u0027, \u0027Drive sync\u0027, \u0027Every project on the Work page is copied to Google Drive, every 15 minutes.\u0027],\n    [\u0027now\u0027, \u0027New work from Drive\u0027, \u0027PNGs dropped in a project\\\u0027s Drive folder become a ready-to-review preview.\u0027],\n    [\u0027\u0027, \u0027Publish from the panel\u0027, \u0027Reorder, fix SEO text, then \"Yes, publish it\".\u0027],\n    [\u0027\u0027, \u0027Retire Pages CMS\u0027, \u0027Only after a few weeks of using the new system.\u0027],\n  ];\n  const TODO_DEFAULT = [\n    { id: \u0027t1\u0027, t: \u0027Test Prepare images with a real project\u0027, end: \u0027Stage 1\u0027 },\n    { id: \u0027t3\u0027, t: \u0027Check Search Console impressions\u0027, end: \u0027Early Jan\u0027 },\n    { id: \u0027t5\u0027, t: \u0027Keep the 2FA recovery codes somewhere safe\u0027, end: \u0027Security\u0027 },\n  ];\n\n  // Visitor figures: empty until real ones arrive from /api/summary. No made-up numbers, ever.\n  let DAYS = [];\n  let HOURS24 = new Array(24).fill(0);\n  let PAGES = [];\n  let SOURCES = [];\n  let COUNTRIES = [];\n  let DEVICES = [];\n  let VITALS = { lcp: null, inp: null, cls: null, samples: 0 };   // lcp and inp in ms\n  let VDAILY = { labels: [], series: [{ name: \u0027All visitors\u0027, values: [], style: 1, fill: true }] };\n  let VPAGES = [];\n  let STATS_FROM = null;   // the clean start: figures count from this moment\n\n  // Friendly names for paths\n  function pageTitle(path) {\n    const clean = path.replace(/\\/index\\.html$/, \u0027/\u0027).replace(/([^/])$/, \u0027$1/\u0027);\n    const fixed = { \u0027/\u0027: \u0027Home\u0027, \u0027/work/\u0027: \u0027Work\u0027, \u0027/about/\u0027: \u0027Studio\u0027, \u0027/404.html/\u0027: \u0027Page not found\u0027 };\n    if (fixed[clean]) return fixed[clean];\n    const m = clean.match(/^\\/projects\\/([^/]+)\\/$/);\n    if (m) { const p = PROJECTS.find((x) =\u003e x.slug === m[1]); return p ? p.title : m[1]; }\n    return path;\n  }\n  function viewsFor(path) {\n    return sum(PAGES.filter((p) =\u003e p.path.replace(/([^/])$/, \u0027$1/\u0027) === path), (p) =\u003e p.views);\n  }\n  // Cloudflare Web Analytics reports LCP and INP in microseconds (checked on live data,\n  // 15 Dec 2026: LCP 704000 = 0.7 s); CLS is a plain number.\n  const toMs = (v) =\u003e (v == null ? null : v / 1000);\n  const toCls = (v) =\u003e (v == null ? null : v);\n  const countryName = (() =\u003e {\n    let names = null;\n    try { names = new Intl.DisplayNames([\u0027en\u0027], { type: \u0027region\u0027 }); } catch (e) {}\n    return (code) =\u003e { if (!code || code.length !== 2 || !names) return code || \u0027Unknown\u0027; try { return names.of(code.toUpperCase()) || code; } catch (e) { return code; } };\n  })();\n\n  function applyLive(d) {\n    STATS_FROM = d.statsFrom || null;\n    if (d.projects \u0026\u0026 d.projects.length) { PROJECTS = d.projects; LIVE.projects = true; }\n    if (d.repo) { REPO = d.repo; LIVE.repo = true; }\n    if (d.traffic) { DAYS = d.traffic.map((r) =\u003e ({ date: new Date(r.date + \u0027T12:00:00Z\u0027), visits: r.visits, views: r.views })); LIVE.traffic = true; }\n    if (d.pages) { PAGES = d.pages.filter((p) =\u003e p.path); LIVE.pages = true; }\n    if (d.sources) {\n      const merged = {};\n      d.sources.forEach((s) =\u003e { const n = !s.name || s.name === \u0027brandsbykasun.com\u0027 ? \u0027Direct or internal\u0027 : s.name.replace(/^www\\./, \u0027\u0027); merged[n] = (merged[n] || 0) + s.visits; });\n      SOURCES = Object.entries(merged).map(([name, visits]) =\u003e ({ name, visits })).filter((s) =\u003e s.visits \u003e 0).sort((a, b) =\u003e b.visits - a.visits);\n      LIVE.sources = true;\n    }\n    if (d.countries) { COUNTRIES = d.countries.filter((c) =\u003e c.visits \u003e 0).map((c) =\u003e ({ name: countryName(c.name), visits: c.visits })); LIVE.countries = true; }\n    if (d.devices) { DEVICES = d.devices; LIVE.devices = true; }\n    if (d.hours) { HOURS24 = d.hours; LIVE.hours = true; }\n    // vitals can be null when there aren\u0027t enough visits yet: still \"live\", just empty.\n    if (\u0027vitals\u0027 in d \u0026\u0026 !(d.errors || {}).vitals) {\n      VITALS = d.vitals ? { lcp: toMs(d.vitals.lcp), inp: toMs(d.vitals.inp), cls: toCls(d.vitals.cls), samples: d.vitals.samples } : { lcp: null, inp: null, cls: null, samples: 0 };\n      LIVE.vitals = true;\n    }\n    if (d.vitalsDaily) {\n      VDAILY = { labels: d.vitalsDaily.map((r) =\u003e dateLabel(new Date(r.date + \u0027T12:00:00Z\u0027))),\n        series: [{ name: \u0027All visitors\u0027, values: d.vitalsDaily.map((r) =\u003e +((toMs(r.lcp) || 0) / 1000).toFixed(2)), style: 1, fill: true }] };\n      LIVE.vitalsDaily = true;\n    }\n    if (d.vitalsPages) { VPAGES = d.vitalsPages.map((r) =\u003e ({ path: r.path, lcp: toMs(r.lcp), inp: toMs(r.inp), cls: toCls(r.cls) })); LIVE.vitalsPages = true; }\n\n    const time = new Date(d.generated || Date.now()).toLocaleTimeString(\u0027en-GB\u0027, { hour: \u00272-digit\u0027, minute: \u00272-digit\u0027 });\n    const notLive = Object.keys(d.errors || {});\n    $(\u0027sideFoot\u0027).innerHTML = `\u003cb\u003e● Live\u003c/b\u003e · updated ${time}.${STATS_FROM ? ` Counting since ${sinceText()}, your visits excluded.` : \u0027\u0027}${d.botsExcluded === false ? \u0027 Bots included.\u0027 : \u0027\u0027}` +\n      (notLive.length ? ` Still sample: ${esc(notLive.join(\u0027, \u0027))}.` : \u0027\u0027);\n    Object.keys(drawn).forEach((k) =\u003e delete drawn[k]);\n    route();\n  }\n  function markLive() {\n    document.querySelectorAll(\u0027.chip[data-src]\u0027).forEach((c) =\u003e {\n      if (!LIVE[c.dataset.src]) return;\n      c.textContent = c.dataset.live || \u0027Live\u0027;\n      c.classList.remove(\u0027sample\u0027); c.classList.add(\u0027real\u0027);\n    });\n  }\n\n  // ================= CHARTS =================\n  function niceMax(v) {\n    if (!(v \u003e 0)) return 10;\n    const p = Math.pow(10, Math.floor(Math.log10(v))); const n = v / p;\n    return (n \u003c= 1 ? 1 : n \u003c= 2 ? 2 : n \u003c= 2.5 ? 2.5 : n \u003c= 5 ? 5 : 10) * p;\n  }\n  function smooth(pts) {\n    if (!pts.length) return \u0027\u0027;\n    let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;\n    for (let i = 0; i \u003c pts.length - 1; i++) {\n      const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2, t = 0.18;\n      const c1 = [p1[0] + (p2[0] - p0[0]) * t, p1[1] + (p2[1] - p0[1]) * t];\n      const c2 = [p2[0] - (p3[0] - p1[0]) * t, p2[1] - (p3[1] - p1[1]) * t];\n      d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;\n    }\n    return d;\n  }\n  // series: [{values, name, style: 1|2, fill}]; unit is shown in tooltips.\n  // Drawn at the element\u0027s real pixel width (1 SVG unit = 1 px), so lines and labels are\n  // the same size in every chart. Style: thin green line + soft green glow, dotted guides,\n  // a dot on the latest value, and a hover guide with the values of that column.\n  function lineChart(el, { labels, series, width = 720, height = 240, steps = 4, unit = \u0027\u0027, every = 1, max }) {\n    if (!labels.length) { el.innerHTML = \u0027\u003cdiv class=\"empty\"\u003eNo data yet.\u003c/div\u003e\u0027; return; }\n    const gid = el.id || \u0027c\u0027;\n    const W = Math.max(240, Math.round(el.clientWidth || width));\n    const H = height;\n    const pad = { l: 34, r: 12, t: 14, b: 28 };\n    const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;\n    const top = max || niceMax(Math.max(...series.flatMap((s) =\u003e s.values)) * 1.05);\n    // pick 4 or 5 guide lines so the scale shows whole numbers where possible\n    if (!max \u0026\u0026 top % steps !== 0 \u0026\u0026 top % 5 === 0) steps = 5;\n    if (!max \u0026\u0026 top \u003c steps) steps = Math.max(1, top);   // tiny counts: no half-visits on the scale\n    const x = (i) =\u003e pad.l + (labels.length === 1 ? iw / 2 : (i * iw) / (labels.length - 1));\n    const y = (v) =\u003e pad.t + ih - (Math.min(v, top) / top) * ih;\n    const f1 = (n) =\u003e n.toFixed(1);\n    // keep x labels at least ~52px apart\n    const step = Math.max(every, Math.ceil((labels.length * 52) / iw));\n    let svg = \u0027\u0027;\n    for (let k = 0; k \u003c= steps; k++) {\n      const v = (top * k) / steps, yy = f1(y(v));\n      svg += `\u003cline class=\"${k === 0 ? \u0027base\u0027 : \u0027grid-l\u0027}\" x1=\"${pad.l}\" x2=\"${W - pad.r}\" y1=\"${yy}\" y2=\"${yy}\"/\u003e`;\n      svg += `\u003ctext class=\"ax\" x=\"${pad.l - 10}\" y=\"${f1(+yy + 3.5)}\" text-anchor=\"end\"\u003e${+v.toFixed(2)}\u003c/text\u003e`;\n    }\n    labels.forEach((l, i) =\u003e {\n      if (i % step === 0 || i === labels.length - 1) {\n        const anchor = i === 0 ? \u0027start\u0027 : i === labels.length - 1 ? \u0027end\u0027 : \u0027middle\u0027;\n        svg += `\u003ctext class=\"ax\" x=\"${f1(x(i))}\" y=\"${H - 8}\" text-anchor=\"${anchor}\"\u003e${esc(l)}\u003c/text\u003e`;\n      }\n    });\n    const allPts = series.map((s) =\u003e s.values.map((v, i) =\u003e [x(i), y(v)]));\n    // draw the comparison (style 2) first, the main line on top\n    [...series.keys()].sort((a, b) =\u003e series[b].style - series[a].style).forEach((si) =\u003e {\n      const s = series[si], pts = allPts[si], d = smooth(pts);\n      if (s.fill) svg += `\u003cpath d=\"${d} L${f1(x(pts.length - 1))},${pad.t + ih} L${pad.l},${pad.t + ih} Z\" fill=\"url(#grad-${gid})\"/\u003e`;\n      svg += `\u003cpath class=\"s${s.style}\" d=\"${d}\"/\u003e`;\n    });\n    const mainIdx = series.findIndex((s) =\u003e s.style === 1);\n    if (mainIdx \u003e= 0) {\n      const last = allPts[mainIdx][allPts[mainIdx].length - 1];\n      svg += `\u003ccircle class=\"last-pulse\" cx=\"${f1(last[0])}\" cy=\"${f1(last[1])}\" r=\"4\"/\u003e\u003ccircle class=\"last\" cx=\"${f1(last[0])}\" cy=\"${f1(last[1])}\" r=\"3.5\"/\u003e`;\n    }\n    // hover columns: a guide line, dots on each series, and the tooltip text\n    const colW = iw / Math.max(1, labels.length - 1);\n    labels.forEach((l, i) =\u003e {\n      const tip = series.map((s) =\u003e `${s.name}: ${s.tipValues ? s.tipValues[i] : s.values[i]}${unit}`).join(\u0027 · \u0027);\n      const xx = f1(x(i));\n      svg += `\u003cg class=\"col\"\u003e\u003cline class=\"vline\" x1=\"${xx}\" x2=\"${xx}\" y1=\"${pad.t}\" y2=\"${pad.t + ih}\"/\u003e` +\n        series.map((s, si) =\u003e `\u003ccircle class=\"pt p${s.style}\" cx=\"${xx}\" cy=\"${f1(allPts[si][i][1])}\" r=\"${s.style === 1 ? 4 : 3}\"/\u003e`).join(\u0027\u0027) +\n        `\u003crect class=\"hit\" x=\"${f1(x(i) - colW / 2)}\" y=\"${pad.t}\" width=\"${f1(colW)}\" height=\"${ih}\" data-tip=\"${esc(l + \u0027 — \u0027 + tip)}\"/\u003e\u003c/g\u003e`;\n    });\n    const defs = `\u003cdefs\u003e\u003clinearGradient id=\"grad-${gid}\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"\u003e\u003cstop offset=\"0\" class=\"g-top\"/\u003e\u003cstop offset=\"1\" class=\"g-bot\"/\u003e\u003c/linearGradient\u003e\u003c/defs\u003e`;\n    el.innerHTML = `\u003csvg class=\"chart\" width=\"${W}\" height=\"${H}\" viewBox=\"0 0 ${W} ${H}\" role=\"img\" aria-label=\"Line chart\"\u003e${defs}${svg}\u003c/svg\u003e`;\n  }\n  // rows: [label, value, max, valueText, soft, tone]; tone is \u0027t-ni\u0027 or \u0027t-poor\u0027 (only when a figure needs attention).\n  function hbars(el, rows) {\n    if (!rows.length) { el.innerHTML = \u0027\u003cdiv class=\"empty\"\u003eNo data yet.\u003c/div\u003e\u0027; return; }\n    el.innerHTML = rows.map(([label, v, max, text, soft, tone]) =\u003e `\n      \u003cdiv class=\"hb${soft ? \u0027 soft\u0027 : \u0027\u0027}${tone ? \u0027 \u0027 + tone : \u0027\u0027}\"\u003e\u003cdiv class=\"hb-top\"\u003e\u003cspan\u003e${esc(label)}\u003c/span\u003e\u003cspan class=\"val\"\u003e${text}\u003c/span\u003e\u003c/div\u003e\n      \u003cdiv class=\"bar\"\u003e\u003ci style=\"width:${Math.max(1.5, Math.min(100, max ? (v / max) * 100 : 0)).toFixed(1)}%\"\u003e\u003c/i\u003e\u003c/div\u003e\u003c/div\u003e`).join(\u0027\u0027);\n  }\n  // Speed figures stay neutral when good; amber or red only when they need attention (Google\u0027s thresholds).\n  const rateTone = (v, goodMax, poorMin) =\u003e (v == null ? \u0027t-mute\u0027 : v \u003c= goodMax ? \u0027\u0027 : v \u003c poorMin ? \u0027t-ni\u0027 : \u0027t-poor\u0027);\n\n  // Small line icons for the figure cards, picked by the card\u0027s label.\n  const ICON_PATHS = {\n    users: \u0027\u003ccircle cx=\"9\" cy=\"8\" r=\"3.5\"/\u003e\u003cpath d=\"M2.5 20a6.5 6.5 0 0 1 13 0\"/\u003e\u003cpath d=\"M16 4.5a3.5 3.5 0 0 1 0 7\"/\u003e\u003cpath d=\"M18.5 20a6.5 6.5 0 0 0-3-5.5\"/\u003e\u0027,\n    eye: \u0027\u003cpath d=\"M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z\"/\u003e\u003ccircle cx=\"12\" cy=\"12\" r=\"3\"/\u003e\u0027,\n    gauge: \u0027\u003cpath d=\"M12 14l3.5-3.5\"/\u003e\u003cpath d=\"M3.3 17a10 10 0 1 1 17.4 0\"/\u003e\u0027,\n    grid: \u0027\u003crect x=\"3\" y=\"3\" width=\"7\" height=\"7\" rx=\"1.5\"/\u003e\u003crect x=\"14\" y=\"3\" width=\"7\" height=\"7\" rx=\"1.5\"/\u003e\u003crect x=\"3\" y=\"14\" width=\"7\" height=\"7\" rx=\"1.5\"/\u003e\u003crect x=\"14\" y=\"14\" width=\"7\" height=\"7\" rx=\"1.5\"/\u003e\u0027,\n    link: \u0027\u003cpath d=\"M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7\"/\u003e\u003cpath d=\"M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7\"/\u003e\u0027,\n    phone: \u0027\u003crect x=\"6\" y=\"2\" width=\"12\" height=\"20\" rx=\"2.5\"/\u003e\u003cpath d=\"M11 18h2\"/\u003e\u0027,\n    file: \u0027\u003cpath d=\"M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z\"/\u003e\u003cpath d=\"M14 2v6h6\"/\u003e\u0027,\n    image: \u0027\u003crect x=\"3\" y=\"4\" width=\"18\" height=\"16\" rx=\"2\"/\u003e\u003ccircle cx=\"9\" cy=\"10\" r=\"2\"/\u003e\u003cpath d=\"m21 16-5-5-9 9\"/\u003e\u0027,\n    branch: \u0027\u003ccircle cx=\"6\" cy=\"5\" r=\"2.5\"/\u003e\u003ccircle cx=\"6\" cy=\"19\" r=\"2.5\"/\u003e\u003ccircle cx=\"18\" cy=\"8\" r=\"2.5\"/\u003e\u003cpath d=\"M6 7.5v9\"/\u003e\u003cpath d=\"M18 10.5c0 4-6 3-11 6.5\"/\u003e\u0027,\n    cloud: \u0027\u003cpath d=\"M17.5 19H7a5 5 0 1 1 1-9.9A6 6 0 0 1 19.5 11 4 4 0 0 1 17.5 19z\"/\u003e\u0027,\n    activity: \u0027\u003cpath d=\"M22 12h-4l-3 9L9 3l-3 9H2\"/\u003e\u0027,\n    pointer: \u0027\u003cpath d=\"m4 4 7 17 2.5-7.5L21 11z\"/\u003e\u0027,\n    layers: \u0027\u003cpath d=\"m12 2 10 5-10 5L2 7z\"/\u003e\u003cpath d=\"m2 17 10 5 10-5\"/\u003e\u003cpath d=\"m2 12 10 5 10-5\"/\u003e\u0027,\n    hammer: \u0027\u003cpath d=\"m15 12-8.5 8.5a2.1 2.1 0 0 1-3-3L12 9\"/\u003e\u003cpath d=\"m17.6 15.4 4.4-4.4-6-6-4.4 4.4\"/\u003e\u0027,\n    check: \u0027\u003cpath d=\"M9 11l3 3 8-8\"/\u003e\u003cpath d=\"M20 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11\"/\u003e\u0027,\n    wallet: \u0027\u003cpath d=\"M20 7H5a2 2 0 0 1 0-4h13v4\"/\u003e\u003cpath d=\"M3 5v14a2 2 0 0 0 2 2h15V7\"/\u003e\u003ccircle cx=\"16\" cy=\"14\" r=\"1.2\"/\u003e\u0027,\n  };\n  const ICON_FOR = {\n    \u0027Visitors\u0027: \u0027users\u0027, \u0027Page views\u0027: \u0027eye\u0027, \u0027Loading (LCP)\u0027: \u0027gauge\u0027, \u0027Portfolio\u0027: \u0027grid\u0027, \u0027Top source\u0027: \u0027link\u0027, \u0027On phones\u0027: \u0027phone\u0027,\n    \u0027Site files\u0027: \u0027file\u0027, \u0027Images \u0026 films\u0027: \u0027image\u0027, \u0027GitHub repo\u0027: \u0027branch\u0027, \u0027Google Drive\u0027: \u0027cloud\u0027, \u0027Page loads measured\u0027: \u0027activity\u0027,\n    \u0027Response (INP)\u0027: \u0027pointer\u0027, \u0027Stability (CLS)\u0027: \u0027layers\u0027, \u0027Drive\u0027: \u0027cloud\u0027, \u0027Checks passing\u0027: \u0027check\u0027, \u0027Problems\u0027: \u0027activity\u0027, \u0027Needs a look\u0027: \u0027eye\u0027, \u0027Last check\u0027: \u0027activity\u0027, \u0027Copied to Drive\u0027: \u0027image\u0027, \u0027Drive storage\u0027: \u0027layers\u0027, \u0027Last sync\u0027: \u0027activity\u0027, \u0027Panel build\u0027: \u0027hammer\u0027, \u0027Projects live\u0027: \u0027grid\u0027, \u0027To do\u0027: \u0027check\u0027, \u0027Monthly cost\u0027: \u0027wallet\u0027,\n  };\n  const icon = (label) =\u003e `\u003cspan class=\"ico\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e${ICON_PATHS[ICON_FOR[label]] || ICON_PATHS.grid}\u003c/svg\u003e\u003c/span\u003e`;\n\n  // cards: [label, value, small, percent, foot, chip, tone]; chip is \u0027Real\u0027, or \u0027Sample|section\u0027 (shows \u0027Live\u0027 once that section\u0027s real figures arrive, otherwise \u0027No data\u0027).\n  // Cards are neutral; a tone (amber/red) is only given when a figure needs attention.\n  function scoreCards(el, cards) {\n    el.innerHTML = cards.map(([label, v, small, p, foot, chip, tone], i) =\u003e {\n      let chipHtml = \u0027\u0027;\n      if (chip) {\n        const [kind, src] = chip.split(\u0027|\u0027);\n        const live = src \u0026\u0026 LIVE[src];\n        chipHtml = `\u003cspan class=\"chip ${live || kind === \u0027Real\u0027 ? \u0027real\u0027 : \u0027sample\u0027} corner\"\u003e${live ? \u0027Live\u0027 : kind === \u0027Sample\u0027 ? \u0027No data\u0027 : kind}\u003c/span\u003e`;\n      }\n      const w = Math.max(0, Math.min(100, p || 0)).toFixed(1);\n      const footHtml = String(foot).replace(/^([+-]\\d+%)/, (m) =\u003e `\u003cspan class=\"${m[0] === \u0027-\u0027 ? \u0027down\u0027 : \u0027up\u0027}\"\u003e${m}\u003c/span\u003e`);\n      return `\u003cdiv class=\"card score ${tone || \u0027\u0027}\"\u003e${chipHtml}\n        \u003cdiv class=\"label\"\u003e${icon(label)}${label}\u003c/div\u003e\u003cdiv class=\"v\"\u003e${v}\u003csmall\u003e${small}\u003c/small\u003e\u003c/div\u003e\n        \u003cdiv class=\"bar\"\u003e\u003ci style=\"width:${w}%\"\u003e\u003c/i\u003e\u003c/div\u003e\u003cdiv class=\"foot\"\u003e${footHtml}\u003c/div\u003e\n        \u003cdiv class=\"edge\" style=\"width:${w}%\"\u003e\u003c/div\u003e\u003c/div\u003e`;\n    }).join(\u0027\u0027);\n  }\n  const mbText = (bytes) =\u003e (bytes / MB).toFixed(bytes \u003c 10 * MB ? 1 : 0) + \u0027 MB\u0027;\n  const secText = (ms) =\u003e (ms == null ? \u0027—\u0027 : (ms / 1000).toFixed(1) + \u0027 s\u0027);\n\n  // Chart tooltips\n  const tip = $(\u0027tip\u0027);\n  document.addEventListener(\u0027mousemove\u0027, (e) =\u003e {\n    const t = e.target.closest \u0026\u0026 e.target.closest(\u0027[data-tip]\u0027);\n    if (!t) { tip.style.opacity = 0; return; }\n    tip.textContent = t.dataset.tip; tip.style.opacity = 1;\n    const x = Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth - 10);\n    tip.style.left = x + \u0027px\u0027; tip.style.top = (e.clientY - 34) + \u0027px\u0027;\n  });\n\n  // ================= PAGES =================\n  // Honest empty states: when there\u0027s no real figure yet, say so instead of showing one.\n  const NONE = \u0027—\u0027;\n  const sinceText = () =\u003e (STATS_FROM ? new Date(STATS_FROM).toLocaleString(\u0027en-GB\u0027, { day: \u0027numeric\u0027, month: \u0027short\u0027, hour: \u00272-digit\u0027, minute: \u00272-digit\u0027 }) : null);\n  const emptyNote = (el, text) =\u003e { el.innerHTML = `\u003cdiv class=\"empty\"\u003e${text}\u003c/div\u003e`; };\n  const notYet = () =\u003e (LIVE.traffic ? `No visits yet${sinceText() ? ` since ${sinceText()}` : \u0027\u0027}.` : \u0027No visitor figures yet. They appear here once the panel is online.\u0027);\n\n  function weekFigures() {\n    const last = DAYS.slice(-7), prev = DAYS.slice(-14, -7);\n    const v7 = sum(last, (d) =\u003e d.visits), p7 = sum(last, (d) =\u003e d.views), vPrev = sum(prev, (d) =\u003e d.visits);\n    return { last, v7, p7, vPrev, change: prev.length === 7 \u0026\u0026 vPrev ? Math.round(((v7 - vPrev) / vPrev) * 100) : null };\n  }\n  function lcpBar(ms) { return ms == null ? 0 : Math.max(4, Math.min(100, 100 * (1 - (ms / 1000 - 0.5) / 3.5))); }\n  const hasTraffic = () =\u003e LIVE.traffic \u0026\u0026 sum(DAYS, (d) =\u003e d.views) \u003e 0;\n\n  function drawDashboard() {\n    const w = weekFigures();\n    const t = LIVE.traffic;\n    scoreCards($(\u0027dashScores\u0027), [\n      [\u0027Visitors\u0027, t ? fmt(w.v7) : NONE, t ? \u0027/ 7 days\u0027 : \u0027\u0027, t ? pct(w.v7, Math.max(w.v7, w.vPrev, 1)) : 0,\n        !t ? \u0027Waiting for live figures\u0027 : w.change == null ? `Counting since ${sinceText() || \u0027the clean start\u0027}` : `${w.change \u003e= 0 ? \u0027+\u0027 : \u0027\u0027}${w.change}% vs last week`, \u0027Sample|traffic\u0027],\n      [\u0027Page views\u0027, t ? fmt(w.p7) : NONE, t ? \u0027/ 7 days\u0027 : \u0027\u0027, t \u0026\u0026 w.p7 ? pct(w.p7, Math.max(w.p7, w.v7 * 4)) : 0,\n        t \u0026\u0026 w.v7 ? `${(w.p7 / w.v7).toFixed(1)} pages per visit` : t ? \u0027No visits yet\u0027 : \u0027Waiting for live figures\u0027, \u0027Sample|traffic\u0027],\n      [\u0027Loading (LCP)\u0027, VITALS.lcp == null ? NONE : (VITALS.lcp / 1000).toFixed(1), VITALS.lcp == null ? \u0027\u0027 : \u0027s\u0027, lcpBar(VITALS.lcp),\n        VITALS.lcp == null ? \u0027Not enough visits yet\u0027 : VITALS.lcp \u003c= 2500 ? \u0027Good: under 2.5 s\u0027 : \u0027Slow: over 2.5 s\u0027, \u0027Sample|vitals\u0027, rateTone(VITALS.lcp, 2500, 4000)],\n      [\u0027Portfolio\u0027, String(PROJECTS.length), \u0027/ 8 projects\u0027, pct(PROJECTS.length, 8), \u0027Archive page opens at 8\u0027, \u0027Real\u0027],\n    ]);\n    if (hasTraffic()) {\n      lineChart($(\u0027chWeek\u0027), { labels: w.last.map((d) =\u003e dayLabel(d.date)), series: [\n        { name: \u0027Visitors\u0027, values: w.last.map((d) =\u003e d.visits), style: 1, fill: true },\n        { name: \u0027Page views\u0027, values: w.last.map((d) =\u003e Math.round(d.views / 3)), tipValues: w.last.map((d) =\u003e d.views), style: 2 } ] });\n    } else emptyNote($(\u0027chWeek\u0027), notYet());\n    const two = Array.from({ length: 12 }, (_, i) =\u003e HOURS24[2 * i] + HOURS24[2 * i + 1]);\n    if (LIVE.hours \u0026\u0026 sum(two) \u003e 0) {\n      lineChart($(\u0027chHour\u0027), { labels: two.map((_, i) =\u003e String(2 * i).padStart(2, \u00270\u0027)), unit: \u0027 visitors\u0027,\n        series: [{ name: \u0027Visitors\u0027, values: two, style: 1, fill: true }] });\n      const peak = two.indexOf(Math.max(...two));\n      $(\u0027hourNote\u0027).textContent = `Colombo time · busiest ${String(2 * peak).padStart(2, \u00270\u0027)}:00–${String(2 * peak + 2).padStart(2, \u00270\u0027)}:00`;\n    } else { emptyNote($(\u0027chHour\u0027), notYet()); $(\u0027hourNote\u0027).textContent = \u0027Colombo time\u0027; }\n    if (LIVE.pages \u0026\u0026 PAGES.length) {\n      const pv = PROJECTS.map((p) =\u003e [p.title, viewsFor(`/projects/${p.slug}/`)]);\n      const home = viewsFor(\u0027/\u0027), work = viewsFor(\u0027/work/\u0027);\n      const top = Math.max(1, home, ...pv.map((r) =\u003e r[1]));\n      hbars($(\u0027hbProjects\u0027), pv.map(([tt, v]) =\u003e [tt, v, top, `${fmt(v)}\u003csmall\u003eviews\u003c/small\u003e`])\n        .concat([[\u0027Work page (all projects)\u0027, work, top, `${fmt(work)}\u003csmall\u003eviews\u003c/small\u003e`, true], [\u0027Homepage\u0027, home, top, `${fmt(home)}\u003csmall\u003eviews\u003c/small\u003e`, true]]));\n    } else emptyNote($(\u0027hbProjects\u0027), notYet());\n    const live = LIVE.repo ? \u0027live\u0027 : `snapshot ${dateLabel(new Date(Date.UTC(2026, 11, 15, 12)))}`;\n    hbars($(\u0027hbStorage\u0027), [\n      [\u0027GitHub · site files\u0027, REPO.bytes, 1000 * MB, `${mbText(REPO.bytes)}\u003csmall\u003e${fmt(REPO.files)} files · ${live}\u003c/small\u003e`],\n      [\u0027GitHub · with full history\u0027, REPO.historyKB * 1024, 1000 * MB, `${mbText(REPO.historyKB * 1024)}\u003csmall\u003eof ~1 GB comfortable · ${live}\u003c/small\u003e`],\n      [\u0027Cloudflare · files on the site\u0027, REPO.files, 20000, `${fmt(REPO.files)}\u003csmall\u003eof 20,000 · ${live}\u003c/small\u003e`],\n      driveStorageRow(),\n    ]);\n    if (VITALS.lcp != null) {\n      hbars($(\u0027hbVitals\u0027), [\n        [\u0027Loading (LCP)\u0027, VITALS.lcp || 0, 4000, `${secText(VITALS.lcp)}\u003csmall\u003egood under 2.5 s\u003c/small\u003e`, false, rateTone(VITALS.lcp, 2500, 4000)],\n        [\u0027Response (INP)\u0027, VITALS.inp || 0, 500, `${VITALS.inp == null ? NONE : Math.round(VITALS.inp) + \u0027 ms\u0027}\u003csmall\u003egood under 200 ms\u003c/small\u003e`, false, rateTone(VITALS.inp, 200, 500)],\n        [\u0027Stability (CLS)\u0027, VITALS.cls || 0, 0.25, `${VITALS.cls == null ? NONE : VITALS.cls.toFixed(2)}\u003csmall\u003egood under 0.1\u003c/small\u003e`, false, rateTone(VITALS.cls, 0.1, 0.25)],\n      ]);\n    } else emptyNote($(\u0027hbVitals\u0027), LIVE.vitals ? \u0027Not enough visits yet to measure speed.\u0027 : \u0027Speed figures appear here once the panel is online.\u0027);\n    renderChecklist($(\u0027focusList\u0027), $(\u0027focusCount\u0027), 3);\n  }\n\n  function drawAnalytics() {\n    const t = LIVE.traffic;\n    const sumV = sum(DAYS, (d) =\u003e d.visits), sumP = sum(DAYS, (d) =\u003e d.views);\n    const srcTotal = sum(SOURCES, (s) =\u003e s.visits), devTotal = sum(DEVICES, (s) =\u003e s.visits);\n    const topSrc = SOURCES[0];\n    const share = (type) =\u003e pct(sum(DEVICES.filter((d) =\u003e d.type.toLowerCase() === type), (d) =\u003e d.visits), devTotal);\n    const period = DAYS.length \u0026\u0026 DAYS.length \u003c 30 ? `/ ${DAYS.length} day${DAYS.length === 1 ? \u0027\u0027 : \u0027s\u0027}` : \u0027/ 30 days\u0027;\n    scoreCards($(\u0027anaScores\u0027), [\n      [\u0027Visitors\u0027, t ? fmt(sumV) : NONE, t ? period : \u0027\u0027, t \u0026\u0026 sumV ? 70 : 0, t ? `Since ${sinceText() || \u0027the clean start\u0027} · your visits excluded` : \u0027Waiting for live figures\u0027, \u0027Sample|traffic\u0027],\n      [\u0027Page views\u0027, t ? fmt(sumP) : NONE, t ? period : \u0027\u0027, t \u0026\u0026 sumP ? 64 : 0, t \u0026\u0026 sumV ? `${(sumP / sumV).toFixed(1)} pages per visit` : t ? \u0027No visits yet\u0027 : \u0027Waiting for live figures\u0027, \u0027Sample|traffic\u0027],\n      [\u0027Top source\u0027, topSrc ? `${pct(topSrc.visits, srcTotal)}%` : NONE, \u0027\u0027, topSrc ? pct(topSrc.visits, srcTotal) : 0, topSrc ? esc(topSrc.name) : \u0027No visits yet\u0027, \u0027Sample|sources\u0027],\n      [\u0027On phones\u0027, devTotal ? `${share(\u0027mobile\u0027)}%` : NONE, \u0027\u0027, devTotal ? share(\u0027mobile\u0027) : 0, devTotal ? `Desktop ${share(\u0027desktop\u0027)}% · tablet ${share(\u0027tablet\u0027)}%` : \u0027No visits yet\u0027, \u0027Sample|devices\u0027],\n    ]);\n    if (hasTraffic()) {\n      lineChart($(\u0027ch30\u0027), { labels: DAYS.map((d) =\u003e dateLabel(d.date)), every: 5, height: 280, series: [\n        { name: \u0027Visitors\u0027, values: DAYS.map((d) =\u003e d.visits), style: 1, fill: true },\n        { name: \u0027Page views\u0027, values: DAYS.map((d) =\u003e Math.round(d.views / 3)), tipValues: DAYS.map((d) =\u003e d.views), style: 2 } ] });\n    } else emptyNote($(\u0027ch30\u0027), notYet());\n    const total = sum(PAGES, (p) =\u003e p.views);\n    $(\u0027tPages\u0027).innerHTML = PAGES.slice(0, 10).map((p) =\u003e `\u003ctr\u003e\u003ctd\u003e${esc(pageTitle(p.path))}\u003cdiv class=\"mono\" style=\"font-size:11px;color:var(--muted)\"\u003e${esc(p.path)}\u003c/div\u003e\u003c/td\u003e\u003ctd class=\"num\"\u003e${fmt(p.views)}\u003c/td\u003e\u003ctd class=\"num\"\u003e${pct(p.views, total)}%\u003c/td\u003e\u003c/tr\u003e`).join(\u0027\u0027)\n      || `\u003ctr\u003e\u003ctd colspan=\"3\" class=\"empty\"\u003e${notYet()}\u003c/td\u003e\u003c/tr\u003e`;\n    if (SOURCES.length) hbars($(\u0027hbSources\u0027), SOURCES.slice(0, 8).map((s) =\u003e [s.name, s.visits, srcTotal, `${pct(s.visits, srcTotal)}%`]));\n    else emptyNote($(\u0027hbSources\u0027), notYet());\n    const cTotal = sum(COUNTRIES, (c) =\u003e c.visits);\n    if (COUNTRIES.length) hbars($(\u0027hbCountries\u0027), COUNTRIES.slice(0, 8).map((c) =\u003e [c.name, c.visits, cTotal, `${pct(c.visits, cTotal)}%`]));\n    else emptyNote($(\u0027hbCountries\u0027), notYet());\n    if (devTotal) {\n      const d = share(\u0027desktop\u0027), m = share(\u0027mobile\u0027), tb = share(\u0027tablet\u0027);\n      $(\u0027devices\u0027).innerHTML = `\u003cdiv class=\"stack\"\u003e\u003ci style=\"width:${d}%\"\u003e\u003c/i\u003e\u003ci style=\"width:${m}%\"\u003e\u003c/i\u003e\u003ci style=\"width:${tb}%\"\u003e\u003c/i\u003e\u003c/div\u003e\n        \u003cdiv class=\"key\"\u003e\u003cspan\u003e\u003ci style=\"background:var(--ink)\"\u003e\u003c/i\u003eDesktop ${d}%\u003c/span\u003e\u003cspan\u003e\u003ci style=\"background:var(--muted)\"\u003e\u003c/i\u003ePhone ${m}%\u003c/span\u003e\u003cspan\u003e\u003ci style=\"background:var(--faint)\"\u003e\u003c/i\u003eTablet ${tb}%\u003c/span\u003e\u003c/div\u003e`;\n    } else emptyNote($(\u0027devices\u0027), notYet());\n  }\n\n  function drawProjects() {\n    const views = PROJECTS.map((p) =\u003e viewsFor(`/projects/${p.slug}/`));\n    const total = sum(views);\n    const known = LIVE.pages;\n    $(\u0027tProjects\u0027).innerHTML = PROJECTS.map((p, i) =\u003e `\u003ctr\u003e\u003ctd class=\"mono\" style=\"font-size:12px;color:var(--muted)\"\u003e${String(i + 1).padStart(2, \u00270\u0027)}\u003c/td\u003e\n        \u003ctd\u003e\u003cb style=\"font-weight:500\"\u003e${esc(p.title)}\u003c/b\u003e\u003cdiv class=\"mono\" style=\"font-size:11px;color:var(--muted)\"\u003e/projects/${esc(p.slug)}/\u003c/div\u003e\u003c/td\u003e\n        \u003ctd\u003e${esc(p.discipline || \u0027\u0027)}\u003c/td\u003e\u003ctd class=\"num\"\u003e${esc(p.year || \u0027\u0027)}\u003c/td\u003e\u003ctd class=\"num\"\u003e${p.media}\u003c/td\u003e\n        \u003ctd class=\"num\"\u003e${known ? fmt(views[i]) : NONE}\u003c/td\u003e\n        \u003ctd\u003e${known \u0026\u0026 total ? `\u003cdiv class=\"bar\" style=\"margin:0;width:90px\"\u003e\u003ci style=\"width:${pct(views[i], total)}%\"\u003e\u003c/i\u003e\u003c/div\u003e` : `\u003cspan style=\"color:var(--faint)\"\u003e${NONE}\u003c/span\u003e`}\u003c/td\u003e\u003ctd\u003e\u003cspan class=\"status live\"\u003eLive\u003c/span\u003e\u003c/td\u003e\u003c/tr\u003e`).join(\u0027\u0027);\n  }\n\n  function drawFiles() {\n    const live = \u0027Real|repo\u0027;\n    scoreCards($(\u0027fileScores\u0027), [\n      [\u0027Site files\u0027, fmt(REPO.files), \u0027/ 20,000\u0027, Math.max(1, pct(REPO.files, 20000)), `${mbText(REPO.bytes)} in total`, live],\n      [\u0027Images \u0026 films\u0027, fmt(REPO.media), \u0027files\u0027, pct(REPO.media, REPO.files), `${mbText(REPO.mediaBytes)} · average ${Math.round(REPO.mediaBytes / Math.max(1, REPO.media) / 1024)} KB`, live],\n      [\u0027GitHub repo\u0027, (REPO.historyKB / 1024).toFixed(0), \u0027MB\u0027, Math.max(1, pct(REPO.historyKB, 1024 * 1024)), \u0027All history included\u0027, live],\n      driveCard(),\n    ]);\n    $(\u0027tLargest\u0027).innerHTML = REPO.largest.slice(0, 6).map((f) =\u003e {\n      const name = f.path.split(\u0027/\u0027).pop();\n      const limit = /\\.mp4$/i.test(name) ? \u002725 MB\u0027 : /\\.(webp|jpe?g|png)$/i.test(name) ? \u00271 MB\u0027 : NONE;\n      return `\u003ctr\u003e\u003ctd class=\"mono\" style=\"font-size:12px\"\u003e${esc(name)}\u003c/td\u003e\u003ctd class=\"num\"\u003e${(f.bytes / MB).toFixed(2)} MB\u003c/td\u003e\u003ctd class=\"num\" style=\"color:var(--muted)\"\u003e${limit}\u003c/td\u003e\u003c/tr\u003e`;\n    }).join(\u0027\u0027);\n    $(\u0027filesUsed\u0027).textContent = `20,000 max · ${fmt(REPO.files)} used`;\n  }\n\n  function drawPerformance() {\n    const good = (v, limit) =\u003e (v == null ? 0 : Math.max(4, Math.min(100, 100 * (1 - v / (limit * 2)))));\n    scoreCards($(\u0027perfScores\u0027), [\n      [\u0027Page loads measured\u0027, VITALS.samples ? fmt(VITALS.samples) : NONE, VITALS.samples ? `since ${sinceText() || \u0027start\u0027}` : \u0027\u0027, VITALS.samples ? 100 : 0,\n        \u0027From real visitors\\\u0027 browsers\u0027, \u0027Sample|vitals\u0027],\n      [\u0027Loading (LCP)\u0027, VITALS.lcp == null ? NONE : (VITALS.lcp / 1000).toFixed(1), VITALS.lcp == null ? \u0027\u0027 : \u0027s\u0027, lcpBar(VITALS.lcp), \u0027Good is under 2.5 s\u0027, \u0027Sample|vitals\u0027, rateTone(VITALS.lcp, 2500, 4000)],\n      [\u0027Response (INP)\u0027, VITALS.inp == null ? NONE : String(Math.round(VITALS.inp)), VITALS.inp == null ? \u0027\u0027 : \u0027ms\u0027, good(VITALS.inp, 200), \u0027Good is under 200 ms\u0027, \u0027Sample|vitals\u0027, rateTone(VITALS.inp, 200, 500)],\n      [\u0027Stability (CLS)\u0027, VITALS.cls == null ? NONE : VITALS.cls.toFixed(2), \u0027\u0027, good(VITALS.cls, 0.1), \u0027Good is under 0.1\u0027, \u0027Sample|vitals\u0027, rateTone(VITALS.cls, 0.1, 0.25)],\n    ]);\n    $(\u0027lcpRange\u0027).textContent = sinceText() ? `Since ${sinceText()}` : \u0027Last 30 days\u0027;\n    $(\u0027lcpLegend\u0027).innerHTML = VDAILY.labels.length ? VDAILY.series.map((s) =\u003e `\u003cspan\u003e\u003ci${s.style === 2 ? \u0027 class=\"dash\"\u0027 : \u0027\u0027}\u003e\u003c/i\u003e${esc(s.name)}\u003c/span\u003e`).join(\u0027\u0027) : \u0027\u0027;\n    if (VDAILY.labels.length) lineChart($(\u0027chLcp\u0027), { labels: VDAILY.labels, every: Math.max(1, Math.round(VDAILY.labels.length / 7)), unit: \u0027 s\u0027, max: 3, steps: 6, series: VDAILY.series });\n    else emptyNote($(\u0027chLcp\u0027), LIVE.vitalsDaily ? \u0027Not enough visits yet to measure speed.\u0027 : \u0027Speed figures appear here once the panel is online.\u0027);\n    const rate = (l, i, c) =\u003e (l == null ? NONE : l \u003c= 2500 \u0026\u0026 (i == null || i \u003c= 200) \u0026\u0026 (c == null || c \u003c= 0.1) ? \u0027Good\u0027 : \u0027Needs work\u0027);\n    $(\u0027tSpeed\u0027).innerHTML = VPAGES.slice(0, 10).map((p) =\u003e { const r = rate(p.lcp, p.inp, p.cls); return `\u003ctr\u003e\u003ctd\u003e${esc(pageTitle(p.path))}\u003c/td\u003e\u003ctd class=\"num\"\u003e${secText(p.lcp)}\u003c/td\u003e\n      \u003ctd class=\"num\"\u003e${p.inp == null ? NONE : Math.round(p.inp) + \u0027 ms\u0027}\u003c/td\u003e\u003ctd class=\"num\"\u003e${p.cls == null ? NONE : p.cls.toFixed(2)}\u003c/td\u003e\n      \u003ctd\u003e\u003cspan class=\"status ${r === \u0027Needs work\u0027 ? \u0027ni\u0027 : \u0027good\u0027}\"\u003e${r}\u003c/span\u003e\u003c/td\u003e\u003c/tr\u003e`; }).join(\u0027\u0027) || \u0027\u003ctr\u003e\u003ctd colspan=\"5\" class=\"empty\"\u003eNot enough visits yet.\u003c/td\u003e\u003c/tr\u003e\u0027;\n  }\n\n  function drawProgress() {\n    const doneTodos = loadTodos().filter((t) =\u003e t.done).length;\n    scoreCards($(\u0027progScores\u0027), [\n      [\u0027Panel build\u0027, \u00273\u0027, \u0027/ 6 stages\u0027, 50, \u0027Next: new work from Drive\u0027, \u0027Real\u0027],\n      [\u0027Projects live\u0027, String(PROJECTS.length), \u0027/ 8\u0027, pct(PROJECTS.length, 8), \u0027Archive page opens at 8\u0027, \u0027Real\u0027],\n      [\u0027To do\u0027, String(doneTodos), `/ ${TODO_DEFAULT.length} done`, (doneTodos / TODO_DEFAULT.length) * 100, \u0027Tick items off below\u0027, \u0027\u0027],\n      [\u0027Monthly cost\u0027, \u0027$0\u0027, \u0027\u0027, 100, \u0027Free plan, no card anywhere\u0027, \u0027Real\u0027],\n    ]);\n    $(\u0027roadmap\u0027).innerHTML = ROADMAP.map(([st, t, p], i) =\u003e `\u003cli class=\"${st}\"\u003e\u003cspan class=\"n\"\u003e${st === \u0027done\u0027 ? \u0027✓\u0027 : i + 1}\u003c/span\u003e\u003cdiv\u003e\u003cb\u003e${esc(t)}\u003c/b\u003e\u003cp\u003e${esc(p)}\u003c/p\u003e\u003c/div\u003e\u003cspan class=\"chip${st === \u0027now\u0027 ? \u0027 dark\u0027 : \u0027\u0027}\"\u003e${st === \u0027done\u0027 ? \u0027Built\u0027 : st === \u0027now\u0027 ? \u0027Next\u0027 : \u0027Later\u0027}\u003c/span\u003e\u003c/li\u003e`).join(\u0027\u0027);\n    renderChecklist($(\u0027todoList\u0027), $(\u0027todoCount\u0027));\n    $(\u0027decisions\u0027).innerHTML = DECISIONS.map(([t, d]) =\u003e `\u003cli\u003e\u003cspan class=\"t\"\u003e${esc(t)}\u003c/span\u003e\u003cspan class=\"end\"\u003e${d}\u003c/span\u003e\u003c/li\u003e`).join(\u0027\u0027);\n  }\n\n  // ================= HEALTH =================\n  // From /api/health: real checks across the site, DNS/email, the domain, GitHub, Cloudflare\n  // and Drive sync. Nothing here is made up; checks that can\u0027t run say so.\n  let HEALTH = null, healthBusy = false, healthFilter = \u0027all\u0027;\n  const HGROUPS = [\u0027Website\u0027, \u0027Security\u0027, \u0027DNS \u0026 email\u0027, \u0027Domain (Namecheap)\u0027, \u0027GitHub\u0027, \u0027Cloudflare\u0027, \u0027Drive sync\u0027, \u0027Accounts\u0027];\n  const HLABEL = { ok: \u0027Fine\u0027, warn: \u0027Needs a look\u0027, error: \u0027Problem\u0027, info: \"Couldn\u0027t check\" };\n  const hStatus = (s) =\u003e `\u003cspan class=\"status ${s === \u0027ok\u0027 ? \u0027live good\u0027 : s === \u0027warn\u0027 ? \u0027ni\u0027 : s === \u0027error\u0027 ? \u0027poor\u0027 : \u0027info\u0027}\"\u003e${HLABEL[s] || s}\u003c/span\u003e`;\n  const whenText = (iso) =\u003e new Date(iso).toLocaleString(\u0027en-GB\u0027, { day: \u0027numeric\u0027, month: \u0027short\u0027, hour: \u00272-digit\u0027, minute: \u00272-digit\u0027 });\n  function updateHealthTag() {\n    const tag = $(\u0027healthTag\u0027);\n    if (!HEALTH || !HEALTH.totals) { tag.hidden = true; return; }\n    const n = HEALTH.totals.error + HEALTH.totals.warn;\n    tag.hidden = false;\n    tag.textContent = n ? String(n) : \u0027OK\u0027;\n    tag.classList.toggle(\u0027live\u0027, !n);\n  }\n  function drawHealth() {\n    const online = document.querySelector(\u0027meta[name=\"panel-online\"]\u0027).content === \u00271\u0027;\n    const h = HEALTH;\n    const tt = h \u0026\u0026 h.totals;\n    const total = tt ? tt.ok + tt.warn + tt.error + tt.info : 0;\n    scoreCards($(\u0027healthScores\u0027), [\n      [\u0027Checks passing\u0027, tt ? String(tt.ok) : NONE, tt ? `/ ${total}` : \u0027\u0027, tt ? pct(tt.ok, Math.max(1, total)) : 0, tt ? (tt.info ? `${tt.info} couldn\u0027t run this time` : \u0027Every check ran\u0027) : online ? \u0027Checking…\u0027 : \u0027Runs when the panel is online\u0027, tt ? \u0027Real\u0027 : \u0027\u0027],\n      [\u0027Problems\u0027, tt ? String(tt.error) : NONE, \u0027\u0027, tt \u0026\u0026 tt.error ? 100 : 0, tt ? (tt.error ? \u0027Fix these first: see below\u0027 : \u0027None right now\u0027) : \u0027—\u0027, tt ? \u0027Real\u0027 : \u0027\u0027, tt \u0026\u0026 tt.error ? \u0027t-poor\u0027 : \u0027\u0027],\n      [\u0027Needs a look\u0027, tt ? String(tt.warn) : NONE, \u0027\u0027, tt \u0026\u0026 tt.warn ? 100 : 0, tt ? (tt.warn ? \u0027Not urgent: see below\u0027 : \u0027Nothing\u0027) : \u0027—\u0027, tt ? \u0027Real\u0027 : \u0027\u0027, tt \u0026\u0026 tt.warn ? \u0027t-ni\u0027 : \u0027\u0027],\n      [\u0027Last check\u0027, h ? ago(h.at) : NONE, \u0027\u0027, h ? 100 : 0, h ? `${h.trigger === \u0027daily\u0027 ? \u0027Daily check\u0027 : h.trigger === \u0027manual\u0027 ? \u0027Checked by you\u0027 : \u0027When the panel opened\u0027} · daily at 06:00` : \u0027Daily at 06:00 Sri Lanka time\u0027, h ? \u0027Real\u0027 : \u0027\u0027],\n    ]);\n    $(\u0027healthCheckBtn\u0027).disabled = !online || healthBusy;\n    $(\u0027healthCheckBtn\u0027).textContent = healthBusy ? \u0027Checking…\u0027 : \u0027Check now\u0027;\n    const hist = h \u0026\u0026 h.history ? h.history.slice(0, 30).reverse() : [];\n    $(\u0027healthRange\u0027).textContent = hist.length ? `${hist.length} check${hist.length === 1 ? \u0027\u0027 : \u0027s\u0027} · last 7 days · since ${whenText(hist[0].at)}` : \u0027No checks yet\u0027;\n    if (!hist.length) { emptyNote($(\u0027healthGrid\u0027), online ? \u0027The first check is running…\u0027 : \u0027Health checks run when the panel is online.\u0027); }\n    else {\n      const cols = Math.max(hist.length, 12);\n      const pad = cols - hist.length;\n      $(\u0027healthGrid\u0027).innerHTML = HGROUPS.map((g) =\u003e `\u003cdiv class=\"row-l\"\u003e${esc(g)}\u003c/div\u003e\u003cdiv class=\"cells\" style=\"grid-template-columns:repeat(${cols},1fr)\"\u003e` +\n        Array.from({ length: pad }, () =\u003e \u0027\u003ci class=\"c none\"\u003e\u003c/i\u003e\u0027).join(\u0027\u0027) +\n        hist.map((run) =\u003e {\n          const s = run.groups[g] || \u0027none\u0027;\n          const issues = (run.issues || []).filter((x) =\u003e x.group === g);\n          const tipText = `${g} · ${whenText(run.at)} — ${s === \u0027none\u0027 ? \u0027not checked\u0027 : issues.length ? issues.map((x) =\u003e `${HLABEL[x.status]}: ${x.name} (${x.detail})`).join(\u0027 · \u0027) : HLABEL[s]}`;\n          return `\u003ci class=\"c ${s === \u0027ok\u0027 ? \u0027\u0027 : s}\" data-tip=\"${esc(tipText)}\"\u003e\u003c/i\u003e`;\n        }).join(\u0027\u0027) + \u0027\u003c/div\u003e\u0027).join(\u0027\u0027) +\n        `\u003cdiv class=\"axis\"\u003e\u003cspan\u003e${hist.length ? esc(whenText(hist[0].at)) : \u0027\u0027}\u003c/span\u003e\u003cspan\u003eLatest: ${esc(whenText(hist[hist.length - 1].at))}\u003c/span\u003e\u003c/div\u003e`;\n    }\n    const checks = (h \u0026\u0026 h.checks) || [];\n    const rank = { error: 0, warn: 1, info: 2, ok: 3 };\n    const issues = checks.filter((c) =\u003e c.status === \u0027error\u0027 || c.status === \u0027warn\u0027).sort((a, b) =\u003e rank[a.status] - rank[b.status]);\n    $(\u0027healthIssuesCount\u0027).textContent = h ? (issues.length ? `${issues.length} item${issues.length === 1 ? \u0027\u0027 : \u0027s\u0027}` : \u0027All clear\u0027) : \u0027—\u0027;\n    $(\u0027tHealthIssues\u0027).innerHTML = issues.map((c) =\u003e `\u003ctr\u003e\u003ctd\u003e${hStatus(c.status)}\u003c/td\u003e\u003ctd\u003e\u003cb style=\"font-weight:500\"\u003e${esc(c.name)}\u003c/b\u003e\u003cdiv class=\"mono\" style=\"font-size:11px;color:var(--muted)\"\u003e${esc(c.group)}\u003c/div\u003e\u003c/td\u003e\n      \u003ctd\u003e${esc(c.source)}\u003c/td\u003e\u003ctd\u003e${esc(c.detail)}${c.fix ? `\u003cdiv class=\"fixnote\"\u003e\u003cb\u003eFix:\u003c/b\u003e ${esc(c.fix)}\u003c/div\u003e` : \u0027\u0027}\u003c/td\u003e\u003c/tr\u003e`).join(\u0027\u0027)\n      || `\u003ctr\u003e\u003ctd colspan=\"4\" class=\"empty\"\u003e${h ? \u0027Nothing needs attention right now.\u0027 : online ? \u0027Checking…\u0027 : \u0027Runs when the panel is online.\u0027}\u003c/td\u003e\u003c/tr\u003e`;\n    // Status filter: All / Problem / Needs a look / Couldn\u0027t check / Fine, each with its count.\n    const counts = { all: checks.length, error: 0, warn: 0, info: 0, ok: 0 };\n    checks.forEach((c) =\u003e { counts[c.status] = (counts[c.status] || 0) + 1; });\n    if (healthFilter !== \u0027all\u0027 \u0026\u0026 !counts[healthFilter]) healthFilter = \u0027all\u0027;\n    $(\u0027healthFilter\u0027).innerHTML = [[\u0027all\u0027, \u0027All\u0027], [\u0027error\u0027, \u0027Problem\u0027], [\u0027warn\u0027, \u0027Needs a look\u0027], [\u0027info\u0027, \"Couldn\u0027t check\"], [\u0027ok\u0027, \u0027Fine\u0027]]\n      .filter(([k]) =\u003e k === \u0027all\u0027 || counts[k])\n      .map(([k, label]) =\u003e `\u003cbutton type=\"button\" data-hfilter=\"${k}\" aria-pressed=\"${healthFilter === k}\"\u003e${k === \u0027all\u0027 ? \u0027\u0027 : `\u003ci class=\"d ${k}\"\u003e\u003c/i\u003e`}${label}\u003cspan class=\"n\"\u003e${counts[k]}\u003c/span\u003e\u003c/button\u003e`).join(\u0027\u0027);\n    const shown = checks.filter((c) =\u003e healthFilter === \u0027all\u0027 || c.status === healthFilter);\n    $(\u0027tHealthAll\u0027).innerHTML = HGROUPS.filter((g) =\u003e shown.some((c) =\u003e c.group === g)).map((g) =\u003e `\u003ctr class=\"hrow-group\"\u003e\u003ctd colspan=\"4\"\u003e${esc(g)}\u003c/td\u003e\u003c/tr\u003e` +\n      shown.filter((c) =\u003e c.group === g).map((c) =\u003e `\u003ctr\u003e\u003ctd\u003e${hStatus(c.status)}\u003c/td\u003e\u003ctd\u003e${esc(c.name)}\u003c/td\u003e\u003ctd style=\"color:var(--muted)\"\u003e${esc(c.source)}\u003c/td\u003e\u003ctd\u003e${esc(c.detail)}\u003c/td\u003e\u003c/tr\u003e`).join(\u0027\u0027)).join(\u0027\u0027)\n      || `\u003ctr\u003e\u003ctd colspan=\"4\" class=\"empty\"\u003e${online ? \u0027Checking…\u0027 : \u0027Runs when the panel is online.\u0027}\u003c/td\u003e\u003c/tr\u003e`;\n    updateHealthTag();\n  }\n  function setHealth(d) {\n    HEALTH = d;\n    updateHealthTag();\n    if (document.querySelector(\u0027.page.on\u0027)?.dataset.page === \u0027health\u0027) { drawHealth(); markLive(); }\n  }\n  function loadHealth(fresh) {\n    healthBusy = !!fresh;\n    if (document.querySelector(\u0027.page.on\u0027)?.dataset.page === \u0027health\u0027) drawHealth();\n    return fetch(`/api/health${fresh ? \u0027?fresh=1\u0027 : \u0027\u0027}`, { credentials: \u0027same-origin\u0027 })\n      .then((r) =\u003e (r.status === 401 ? location.reload() : r.ok ? r.json() : null))\n      .then((d) =\u003e { healthBusy = false; if (d \u0026\u0026 d.checks) { setHealth(d); if (fresh) toast(d.totals.error + d.totals.warn ? `Checked: ${d.totals.error} problem${d.totals.error === 1 ? \u0027\u0027 : \u0027s\u0027}, ${d.totals.warn} to look at.` : \u0027Checked: everything is fine.\u0027); } else if (fresh) { drawHealth(); toast(\"Couldn\u0027t run the checks just now.\"); } })\n      .catch(() =\u003e { healthBusy = false; drawHealth(); });\n  }\n  document.addEventListener(\u0027click\u0027, (e) =\u003e {\n    if (e.target.closest(\u0027#healthCheckBtn\u0027)) loadHealth(true);\n    const f = e.target.closest(\u0027[data-hfilter]\u0027);\n    if (f) { healthFilter = f.dataset.hfilter; drawHealth(); markLive(); const box = document.querySelector(\u0027[data-page=health] .scrollbox\u0027); if (box) box.scrollTop = 0; }\n  });\n\n  // ================= DRIVE SYNC =================\n  // Filled from /api/drive/status when the panel is online. Nothing here is made up.\n  let DRIVE = null;            // null = not known yet (offline, or still loading)\n  let driveBusy = false;\n  const ago = (iso) =\u003e {\n    if (!iso) return NONE;\n    const m = Math.round((Date.now() - Date.parse(iso)) / 60000);\n    if (m \u003c 1) return \u0027just now\u0027;\n    if (m \u003c 60) return `${m} min ago`;\n    const h = Math.round(m / 60);\n    if (h \u003c 24) return `${h} h ago`;\n    return new Date(iso).toLocaleDateString(\u0027en-GB\u0027, { day: \u0027numeric\u0027, month: \u0027short\u0027 });\n  };\n  const gbText = (b) =\u003e (b \u003e= 1073741824 ? (b / 1073741824).toFixed(1) + \u0027 GB\u0027 : mbText(b));\n  const driveOn = () =\u003e !!(DRIVE \u0026\u0026 DRIVE.connected \u0026\u0026 !DRIVE.reconnect);\n  const folderUrl = (id) =\u003e (id ? `https://drive.google.com/drive/folders/${encodeURIComponent(id)}` : \u0027https://drive.google.com/drive/my-drive\u0027);\n  function driveTotals() {\n    const s = DRIVE \u0026\u0026 DRIVE.summary;\n    if (!s) return null;\n    const onSite = sum(s.projects, (p) =\u003e p.onSite), inDrive = sum(s.projects, (p) =\u003e p.inDrive);\n    return { onSite, inDrive, files: s.files, bytes: s.bytes };\n  }\n  function driveStorageRow() {\n    const tt = driveTotals();\n    if (!driveOn()) return [\u0027Google Drive\u0027, 0, 1, `${NONE}\u003csmall\u003e${DRIVE \u0026\u0026 DRIVE.reconnect ? \u0027reconnect needed\u0027 : \u0027Drive sync not set up\u0027}\u003c/small\u003e`, true];\n    if (!tt) return [\u0027Google Drive · site copy\u0027, 0, 1, `${NONE}\u003csmall\u003efirst sync not finished\u003c/small\u003e`, true];\n    const q = DRIVE.quota;\n    return [\u0027Google Drive · site copy\u0027, tt.bytes, q \u0026\u0026 q.limit ? q.limit : 15 * 1073741824, `${mbText(tt.bytes)}\u003csmall\u003e${fmt(tt.inDrive)} of ${fmt(tt.onSite)} files · live\u003c/small\u003e`];\n  }\n  function driveCard() {\n    const tt = driveTotals(), q = DRIVE \u0026\u0026 DRIVE.quota;\n    if (!driveOn()) return [\u0027Google Drive\u0027, NONE, \u0027\u0027, 0, DRIVE \u0026\u0026 DRIVE.reconnect ? \u0027Reconnect needed\u0027 : \u0027Drive sync not set up yet\u0027, \u0027\u0027];\n    return [\u0027Google Drive\u0027, q ? gbText(q.used) : NONE, q \u0026\u0026 q.limit ? `/ ${gbText(q.limit)}` : \u0027\u0027, q \u0026\u0026 q.limit ? Math.max(1, pct(q.used, q.limit)) : 0,\n      tt ? `Site copy: ${fmt(tt.inDrive)} files, ${mbText(tt.bytes)}` : \u0027First sync not finished\u0027, \u0027Real\u0027];\n  }\n  function updateDriveChrome() {\n    const tag = $(\u0027driveTag\u0027);\n    const on = driveOn();\n    tag.textContent = on ? \u0027On\u0027 : DRIVE \u0026\u0026 DRIVE.reconnect ? \u0027Fix\u0027 : \u0027Set up\u0027;\n    tag.classList.toggle(\u0027live\u0027, on);\n    $(\u0027promoTitle\u0027).textContent = on ? \u0027Drive copy is on\u0027 : DRIVE \u0026\u0026 DRIVE.reconnect ? \u0027Drive needs reconnecting\u0027 : \u0027Keep a copy in Google Drive\u0027;\n    $(\u0027promoText\u0027).textContent = on\n      ? `Copied to Drive each time you publish. Last copy ${ago(DRIVE.lastSync)}.`\n      : \u0027Every project on your Work page, copied into your Drive each time you publish.\u0027;\n    $(\u0027promoBtn\u0027).textContent = on ? \u0027Open Drive sync\u0027 : \u0027Set up Drive sync\u0027;\n  }\n  function drawDrive() {\n    const online = document.querySelector(\u0027meta[name=\"panel-online\"]\u0027).content === \u00271\u0027;\n    const on = driveOn(), tt = driveTotals(), q = DRIVE \u0026\u0026 DRIVE.quota;\n    const last = DRIVE \u0026\u0026 (DRIVE.lastRun || (DRIVE.runs || [])[0]);\n    const complete = tt \u0026\u0026 tt.inDrive \u003e= tt.onSite \u0026\u0026 !(DRIVE \u0026\u0026 DRIVE.inProgress);\n    scoreCards($(\u0027driveScores\u0027), [\n      [\u0027Drive\u0027, on ? \u0027On\u0027 : DRIVE \u0026\u0026 DRIVE.reconnect ? \u0027Fix\u0027 : \u0027Off\u0027, \u0027\u0027, on ? 100 : 0,\n        on ? esc(DRIVE.email || \u0027\u0027) : DRIVE \u0026\u0026 DRIVE.reconnect ? \u0027Connect Drive again\u0027 : DRIVE ? \u0027Not connected yet\u0027 : online ? \u0027Checking…\u0027 : \u0027Opens when the panel is online\u0027, on ? \u0027Real\u0027 : \u0027\u0027],\n      [\u0027Copied to Drive\u0027, tt \u0026\u0026 on ? fmt(tt.inDrive) : NONE, tt \u0026\u0026 on ? `/ ${fmt(tt.onSite)} files` : \u0027\u0027, tt \u0026\u0026 on ? pct(tt.inDrive, Math.max(1, tt.onSite)) : 0,\n        !on ? \u0027Images and films from the site\u0027 : !tt ? \u0027First sync not finished\u0027 : complete ? \u0027Everything on the site is in Drive\u0027 : \u0027Still copying: press Sync now\u0027, on \u0026\u0026 tt ? \u0027Real\u0027 : \u0027\u0027],\n      [\u0027Drive storage\u0027, on \u0026\u0026 q ? gbText(q.used) : NONE, on \u0026\u0026 q \u0026\u0026 q.limit ? `/ ${gbText(q.limit)}` : \u0027\u0027, on \u0026\u0026 q \u0026\u0026 q.limit ? Math.max(1, pct(q.used, q.limit)) : 0,\n        on \u0026\u0026 tt ? `Site copy uses ${mbText(tt.bytes)}` : \u0027Shared with Gmail and Photos\u0027, on \u0026\u0026 q ? \u0027Real\u0027 : \u0027\u0027],\n      [\u0027Last sync\u0027, on \u0026\u0026 DRIVE.lastSync ? ago(DRIVE.lastSync) : NONE, \u0027\u0027, on \u0026\u0026 DRIVE.lastSync ? 100 : 0,\n        on ? (last \u0026\u0026 last.errors \u0026\u0026 last.errors.length ? \u0027Last run had a problem: see below\u0027 : \u0027Runs after each publish\u0027) : \u0027Runs after each publish once set up\u0027, on \u0026\u0026 DRIVE.lastSync ? \u0027Real\u0027 : \u0027\u0027],\n    ]);\n    const acts = $(\u0027driveActions\u0027);\n    if (on) {\n      acts.innerHTML = `\u003ca class=\"btn\" href=\"${folderUrl(DRIVE.rootId)}\" target=\"_blank\" rel=\"noopener\"\u003eOpen in Drive\u003c/a\u003e\u003cbutton class=\"btn primary\" id=\"driveSyncBtn\" type=\"button\"${driveBusy ? \u0027 disabled\u0027 : \u0027\u0027}\u003e${driveBusy ? \u0027Syncing…\u0027 : \u0027Sync now\u0027}\u003c/button\u003e`;\n    } else {\n      acts.innerHTML = online ? `\u003ca class=\"btn primary\" href=\"/drive/connect\"\u003eConnect Google Drive\u003c/a\u003e` : \u0027\u003cspan class=\"chip sample\"\u003eOffline copy\u003c/span\u003e\u0027;\n    }\n    const s = DRIVE \u0026\u0026 DRIVE.summary;\n    $(\u0027tDrive\u0027).innerHTML = on \u0026\u0026 s ? s.projects.map((pr) =\u003e {\n      const full = pr.inDrive \u003e= pr.onSite;\n      return `\u003ctr\u003e\u003ctd\u003e\u003cb style=\"font-weight:500\"\u003e${esc(pr.title)}\u003c/b\u003e\u003cdiv class=\"mono\" style=\"font-size:11px;color:var(--muted)\"\u003eWork → ${esc(pr.title)} → Website copy\u003c/div\u003e\u003c/td\u003e\n        \u003ctd class=\"num\"\u003e${fmt(pr.inDrive)} / ${fmt(pr.onSite)}\u003c/td\u003e\u003ctd class=\"num\"\u003e${mbText(pr.bytes)}\u003c/td\u003e\n        \u003ctd\u003e\u003cspan class=\"status ${full ? \u0027live good\u0027 : \u0027ni\u0027}\"\u003e${full ? \u0027In Drive\u0027 : \u0027Copying\u0027}\u003c/span\u003e\u003c/td\u003e\n        \u003ctd\u003e${pr.folderId ? `\u003ca class=\"chip\" href=\"${folderUrl(pr.folderId)}\" target=\"_blank\" rel=\"noopener\" style=\"text-decoration:none\"\u003eOpen ↗\u003c/a\u003e` : \u0027\u0027}\u003c/td\u003e\u003c/tr\u003e`;\n    }).join(\u0027\u0027) : `\u003ctr\u003e\u003ctd colspan=\"5\" class=\"empty\"\u003e${on ? \u0027Press Sync now to make the first copy.\u0027 : \u0027Connect Google Drive and your Work page projects will be copied here.\u0027}\u003c/td\u003e\u003c/tr\u003e`;\n    $(\u0027driveRootLink\u0027).href = folderUrl(on \u0026\u0026 DRIVE.rootId);\n    const FOLDER = \u0027\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003cpath d=\"M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z\"/\u003e\u003c/svg\u003e\u0027;\n    const names = s ? s.projects.map((pr) =\u003e pr.title) : PROJECTS.map((pr) =\u003e pr.title);\n    const first = names[0] || \u0027Project\u0027;\n    $(\u0027driveTree\u0027).innerHTML = [\n      [\u0027\u0027, \u0027brandsbykasun.com\u0027, \u0027made by the panel\u0027],\n      [\u0027d1\u0027, \u0027Work\u0027, `${names.length} project${names.length === 1 ? \u0027\u0027 : \u0027s\u0027}`],\n      [\u0027d2\u0027, first, \u0027one folder per project\u0027],\n      [\u0027d3\u0027, \u0027Website copy\u0027, \u0027updated on each publish\u0027],\n      [\u0027d3\u0027, \u0027PNGs\u0027, \u0027yours: finished images\u0027],\n      [\u0027d3\u0027, \u0027Editable files\u0027, \u0027yours: working files\u0027],\n      [\u0027d1\u0027, \u0027Site backups\u0027, \u0027dated copy on each change\u0027],\n    ].map(([d, n, e]) =\u003e `\u003cli class=\"${d}\"\u003e${FOLDER}\u003cspan\u003e${esc(n)}\u003c/span\u003e\u003cspan class=\"end\"\u003e${esc(e)}\u003c/span\u003e\u003c/li\u003e`).join(\u0027\u0027);\n    const runs = (DRIVE \u0026\u0026 DRIVE.runs) || [];\n    const runText = (r) =\u003e {\n      const bits = [];\n      if (r.folders) bits.push(`${r.folders} folder${r.folders === 1 ? \u0027\u0027 : \u0027s\u0027} made`);\n      if (r.uploaded) bits.push(`${r.uploaded} file${r.uploaded === 1 ? \u0027\u0027 : \u0027s\u0027} added`);\n      if (r.updated) bits.push(`${r.updated} replaced`);\n      if (r.removed) bits.push(`${r.removed} taken out`);\n      if (r.cleaned) bits.push(`${r.cleaned} double${r.cleaned === 1 ? \u0027\u0027 : \u0027s\u0027} moved to Drive\u0027s trash`);\n      if (r.remaining) bits.push(\u0027more next round\u0027);\n      return bits.join(\u0027 · \u0027) || \u0027Nothing changed\u0027;\n    };\n    $(\u0027driveRuns\u0027).innerHTML = on \u0026\u0026 runs.length ? runs.slice(0, 6).map((r) =\u003e {\n      const bad = r.errors \u0026\u0026 r.errors.length;\n      return `\u003cli\u003e\u003cspan class=\"status ${bad ? \u0027ni\u0027 : \u0027live good\u0027}\"\u003e${bad ? \u0027Problem\u0027 : \u0027OK\u0027}\u003c/span\u003e\u003cspan class=\"t\"\u003e${esc(bad ? r.errors[0] : runText(r))}${!bad \u0026\u0026 r.changes \u0026\u0026 r.changes.length ? `\u003cdiv style=\"font-size:12px;color:var(--muted);margin-top:2px\"\u003e${esc(r.changes.slice(0, 3).join(\u0027 · \u0027))}${r.changes.length \u003e 3 ? ` · +${r.changes.length - 3} more` : \u0027\u0027}\u003c/div\u003e` : \u0027\u0027}\u003c/span\u003e\u003cspan class=\"end\"\u003e${r.trigger === \u0027publish\u0027 ? \u0027Publish\u0027 : \u0027You\u0027} · ${ago(r.at)}\u003c/span\u003e\u003c/li\u003e`;\n    }).join(\u0027\u0027) : `\u003cli\u003e\u003cspan class=\"t\" style=\"color:var(--muted)\"\u003e${on ? (DRIVE.lastSync ? \u0027No copies in the last 7 days. Older ones are saved in the repo (panel-logs branch).\u0027 : \u0027No syncs yet.\u0027) : \u0027Syncs will be listed here.\u0027}\u003c/span\u003e\u003c/li\u003e`;\n    $(\u0027driveConn\u0027).innerHTML = on\n      ? `Connected to \u003cb\u003e${esc(DRIVE.email || \u0027\u0027)}\u003c/b\u003e since ${esc(new Date(DRIVE.connectedAt).toLocaleDateString(\u0027en-GB\u0027, { day: \u0027numeric\u0027, month: \u0027short\u0027, year: \u0027numeric\u0027 }))}. Google\u0027s narrowest Drive permission: the panel can\u0027t see anything else in your Drive. \u003ca href=\"#drive\" id=\"driveDisconnect\"\u003eDisconnect\u003c/a\u003e`\n      : DRIVE \u0026\u0026 DRIVE.reconnect\n        ? `\u003cb\u003eReconnect needed.\u003c/b\u003e ${esc(DRIVE.reconnect)} \u003ca href=\"/drive/connect\"\u003eConnect again\u003c/a\u003e`\n        : \u0027Connecting asks Google for one permission: \u003cb\u003eonly the files this panel makes\u003c/b\u003e. It can\\\u0027t see or change anything else in your Drive.\u0027;\n    updateDriveChrome();\n  }\n  function setDrive(d) {\n    DRIVE = d;\n    updateDriveChrome();\n    drawn.files = false;\n    const name = document.querySelector(\u0027.page.on\u0027)?.dataset.page;\n    if (name === \u0027drive\u0027 || name === \u0027dashboard\u0027 || name === \u0027files\u0027) { DRAW[name](); markLive(); }\n  }\n  function loadDrive() {\n    return fetch(\u0027/api/drive/status\u0027, { credentials: \u0027same-origin\u0027 }).then((r) =\u003e (r.ok ? r.json() : null)).then((d) =\u003e { if (d) setDrive(d); }).catch(() =\u003e {});\n  }\n  // Sync now: copies whatever main holds now (normally the GitHub Action does this after each\n  // publish). One round copies what fits in a single Cloudflare run (about 20 files);\n  // keep going round by round until everything is in Drive.\n  async function driveSyncNow() {\n    if (driveBusy) return;\n    driveBusy = true; drawDrive();\n    let copied = 0, rounds = 0, last = null;\n    try {\n      for (; rounds \u003c 25; rounds++) {\n        const r = await fetch(\u0027/api/drive/sync\u0027, { method: \u0027POST\u0027, credentials: \u0027same-origin\u0027 });\n        if (r.status === 401) { location.reload(); return; }\n        last = await r.json();\n        if (last.report) copied += (last.report.uploaded || 0) + (last.report.updated || 0);\n        $(\u0027driveProgress\u0027).textContent = `Syncing… ${copied} file${copied === 1 ? \u0027\u0027 : \u0027s\u0027} copied so far`;\n        if (last.busy) await new Promise((res) =\u003e setTimeout(res, 4000));\n        if (!last.remaining) break;\n      }\n    } catch (e) { last = { ok: false, report: { errors: [\"Couldn\u0027t reach the panel. Try again in a minute.\"] } }; }\n    driveBusy = false;\n    $(\u0027driveProgress\u0027).textContent = \u0027\u0027;\n    const errs = last \u0026\u0026 last.report \u0026\u0026 last.report.errors;\n    toast(errs \u0026\u0026 errs.length ? `Sync stopped: ${errs[0]}` : copied ? `Done: ${copied} file${copied === 1 ? \u0027\u0027 : \u0027s\u0027} copied to Drive.` : \u0027Done: Drive already matches the site.\u0027);\n    await loadDrive();\n  }\n  document.addEventListener(\u0027click\u0027, (e) =\u003e {\n    if (e.target.closest(\u0027#driveSyncBtn\u0027)) driveSyncNow();\n    if (e.target.closest(\u0027#driveDisconnect\u0027)) {\n      e.preventDefault();\n      if (!confirm(\u0027Disconnect Google Drive? Your files stay in Drive; the panel just stops copying.\u0027)) return;\n      fetch(\u0027/api/drive/disconnect\u0027, { method: \u0027POST\u0027, credentials: \u0027same-origin\u0027 }).then(() =\u003e { toast(\u0027Drive disconnected. Your files are still in Drive.\u0027); loadDrive(); });\n    }\n  });\n\n  // Checklist, saved on this computer\n  // Kept in memory too, so ticking works even where the browser blocks saving.\n  let todoState = {};\n  try { todoState = JSON.parse(localStorage.getItem(\u0027panel-todos\u0027) || \u0027{}\u0027); } catch (e) {}\n  function loadTodos() { return TODO_DEFAULT.map((t) =\u003e ({ ...t, done: !!todoState[t.id] })); }\n  function saveTodo(id, done) {\n    todoState[id] = done;\n    try { localStorage.setItem(\u0027panel-todos\u0027, JSON.stringify(todoState)); } catch (e) {}\n  }\n  function renderChecklist(ul, counter, limit) {\n    const todos = loadTodos();\n    const shown = limit ? todos.slice(0, limit) : todos;\n    ul.innerHTML = shown.map((t, i) =\u003e `\u003cli class=\"${t.done ? \u0027done\u0027 : \u0027\u0027}\"\u003e\u003cinput class=\"check\" type=\"checkbox\" data-todo=\"${t.id}\" ${t.done ? \u0027checked\u0027 : \u0027\u0027} aria-label=\"${esc(t.t)}\"\u003e\u003cspan class=\"t\"\u003e${esc(t.t)}\u003c/span\u003e\u003cspan class=\"end\"\u003e${limit ? \u0027P0\u0027 + (i + 1) : esc(t.end)}\u003c/span\u003e\u003c/li\u003e`).join(\u0027\u0027);\n    counter.textContent = `${shown.filter((t) =\u003e t.done).length} of ${shown.length}`;\n  }\n  document.addEventListener(\u0027change\u0027, (e) =\u003e {\n    const box = e.target.closest(\u0027[data-todo]\u0027); if (!box) return;\n    saveTodo(box.dataset.todo, box.checked);\n    renderChecklist($(\u0027focusList\u0027), $(\u0027focusCount\u0027), 3);\n    drawProgress();\n  });\n\n  // ================= ROUTER \u0026 HEADER =================\n  const TITLES = { dashboard: \u0027Dashboard\u0027, analytics: \u0027Analytics\u0027, projects: \u0027Projects\u0027, health: \u0027Health\u0027, files: \u0027File server\u0027, drive: \u0027Drive sync\u0027, prepare: \u0027Prepare images\u0027, performance: \u0027Performance\u0027, progress: \u0027Progress\u0027 };\n  const greeting = () =\u003e \u0027Welcome back, Kasun\u0027;\n  const drawn = {};\n  const DRAW = { dashboard: drawDashboard, analytics: drawAnalytics, projects: drawProjects, files: drawFiles, drive: drawDrive, health: drawHealth, performance: drawPerformance, progress: drawProgress };\n  function route() {\n    const page = (location.hash || \u0027#dashboard\u0027).slice(1);\n    const name = document.querySelector(`.page[data-page=\"${page}\"]`) ? page : \u0027dashboard\u0027;\n    document.querySelectorAll(\u0027.page\u0027).forEach((p) =\u003e p.classList.toggle(\u0027on\u0027, p.dataset.page === name));\n    document.querySelectorAll(\u0027.nav a[data-page]\u0027).forEach((a) =\u003e {\n      const on = a.dataset.page === name;\n      a.classList.toggle(\u0027active\u0027, on);\n      if (on) a.setAttribute(\u0027aria-current\u0027, \u0027page\u0027); else a.removeAttribute(\u0027aria-current\u0027);\n    });\n    $(\u0027title\u0027).textContent = name === \u0027dashboard\u0027 ? greeting() : TITLES[name];\n    $(\u0027crumb\u0027).textContent = TITLES[name];\n    document.title = `${TITLES[name]} · Studio`;\n    if (DRAW[name] \u0026\u0026 (!drawn[name] || name === \u0027progress\u0027 || name === \u0027dashboard\u0027 || name === \u0027drive\u0027 || name === \u0027health\u0027)) { DRAW[name](); drawn[name] = true; }\n    markLive();\n    window.scrollTo(0, 0);\n  }\n  window.addEventListener(\u0027hashchange\u0027, route);\n  // Charts are drawn at their real size, so redraw the visible page when the window changes width.\n  let resizeTimer, lastWidth = window.innerWidth;\n  window.addEventListener(\u0027resize\u0027, () =\u003e {\n    if (window.innerWidth === lastWidth) return;\n    lastWidth = window.innerWidth;\n    clearTimeout(resizeTimer);\n    resizeTimer = setTimeout(() =\u003e {\n      const name = document.querySelector(\u0027.page.on\u0027)?.dataset.page;\n      if (DRAW[name]) { DRAW[name](); markLive(); }\n      Object.keys(drawn).forEach((k) =\u003e { if (k !== name) delete drawn[k]; });\n    }, 150);\n  });\n  $(\u0027today\u0027).textContent = today.toLocaleDateString(\u0027en-US\u0027, { weekday: \u0027long\u0027, year: \u0027numeric\u0027, month: \u0027long\u0027, day: \u0027numeric\u0027 });\n  // Theme: dark by default; the button flips to light and remembers it.\n  const SUN = \u0027\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003ccircle cx=\"12\" cy=\"12\" r=\"4\"/\u003e\u003cpath d=\"M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4\"/\u003e\u003c/svg\u003e\u0027;\n  const MOON = \u0027\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003cpath d=\"M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z\"/\u003e\u003c/svg\u003e\u0027;\n  function syncThemeButton() {\n    const light = document.documentElement.dataset.theme === \u0027light\u0027;\n    $(\u0027theme\u0027).innerHTML = light ? MOON : SUN;\n    $(\u0027theme\u0027).setAttribute(\u0027aria-label\u0027, light ? \u0027Switch to dark mode\u0027 : \u0027Switch to light mode\u0027);\n  }\n  $(\u0027theme\u0027).addEventListener(\u0027click\u0027, () =\u003e {\n    const light = document.documentElement.dataset.theme !== \u0027light\u0027;\n    document.documentElement.dataset.theme = light ? \u0027light\u0027 : \u0027dark\u0027;\n    try { localStorage.setItem(\u0027panel-theme\u0027, light ? \u0027light\u0027 : \u0027dark\u0027); } catch (e) {}\n    syncThemeButton();\n  });\n  syncThemeButton();\n\n  // Search: filters the menu as you type; Enter opens the first match; \"/\" jumps here.\n  const navSearch = $(\u0027navSearch\u0027);\n  const navLinks = [...document.querySelectorAll(\u0027.nav a[data-page]\u0027)];\n  navSearch.addEventListener(\u0027input\u0027, () =\u003e {\n    const q = navSearch.value.trim().toLowerCase();\n    navLinks.forEach((a) =\u003e a.classList.toggle(\u0027hidden\u0027, !!q \u0026\u0026 !a.textContent.toLowerCase().includes(q)));\n  });\n  navSearch.addEventListener(\u0027keydown\u0027, (e) =\u003e {\n    if (e.key === \u0027Enter\u0027) {\n      const first = navLinks.find((a) =\u003e !a.classList.contains(\u0027hidden\u0027));\n      if (first) { location.hash = first.getAttribute(\u0027href\u0027); navSearch.value = \u0027\u0027; navSearch.dispatchEvent(new Event(\u0027input\u0027)); navSearch.blur(); }\n    }\n    if (e.key === \u0027Escape\u0027) { navSearch.value = \u0027\u0027; navSearch.dispatchEvent(new Event(\u0027input\u0027)); navSearch.blur(); }\n  });\n  document.addEventListener(\u0027keydown\u0027, (e) =\u003e {\n    if (e.key === \u0027/\u0027 \u0026\u0026 !/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) { e.preventDefault(); navSearch.focus(); }\n  });\n\n  let toastTimer;\n  function toast(text) {\n    const t = $(\u0027toast\u0027); t.textContent = text; t.classList.add(\u0027on\u0027);\n    clearTimeout(toastTimer); toastTimer = setTimeout(() =\u003e t.classList.remove(\u0027on\u0027), 4200);\n  }\n\n  // ================= PREPARE IMAGES =================\n  const MAX_SIDE = 2000;\n  const MAX_BYTES = 1000 * 1000;          // \"under 1 MB\", with room to spare\n  const FILM_WARN = 20 * 1024 * 1024;     // site rule: MP4 under 20 MB\n  const FILM_LIMIT = 25 * 1024 * 1024;    // Cloudflare refuses files over 25 MB\n  const SMALL_SIDE = 1200;                // warn: may look soft as a hero\n  const pgrid = $(\u0027pgrid\u0027), drop = $(\u0027drop\u0027), picker = $(\u0027picker\u0027);\n  let items = [], nextId = 1, selectedId = null, skippedCount = 0, droppedFolderName = \u0027\u0027;\n  let queue = Promise.resolve();\n  const ICON = {\n    left: \u0027\u003csvg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"\u003e\u003cpath d=\"m15 18-6-6 6-6\"/\u003e\u003c/svg\u003e\u0027,\n    right: \u0027\u003csvg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"\u003e\u003cpath d=\"m9 18 6-6-6-6\"/\u003e\u003c/svg\u003e\u0027,\n    remove: \u0027\u003csvg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"\u003e\u003cpath d=\"M18 6 6 18M6 6l12 12\"/\u003e\u003c/svg\u003e\u0027,\n    arrow: \u0027\u003csvg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"\u003e\u003cpath d=\"M5 12h14\"/\u003e\u003cpath d=\"m13 6 6 6-6 6\"/\u003e\u003c/svg\u003e\u0027\n  };\n\n  function slug() {\n    return $(\u0027project\u0027).value.toLowerCase().normalize(\u0027NFKD\u0027).replace(/[̀-ͯ]/g, \u0027\u0027).replace(/[^a-z0-9]/g, \u0027\u0027);\n  }\n  function goodItems() { return items.filter((it) =\u003e !it.error); }\n  function newName(item) {\n    const good = goodItems(); const index = good.indexOf(item);\n    if (index \u003c 0) return \u0027Not included\u0027;\n    // A film placed first leads the project as 00; images then start at 01.\n    const start = good[0] \u0026\u0026 good[0].kind === \u0027video\u0027 ? 0 : 1;\n    return `${slug() || \u0027projectname\u0027}-${String(start + index).padStart(2, \u00270\u0027)}.${item.kind === \u0027video\u0027 ? \u0027mp4\u0027 : \u0027webp\u0027}`;\n  }\n  const IMAGE_EXT = /\\.(png|jpe?g|webp)$/i, VIDEO_EXT = /\\.mp4$/i;\n  const kindOf = (f) =\u003e (IMAGE_EXT.test(f.name) ? \u0027image\u0027 : VIDEO_EXT.test(f.name) ? \u0027video\u0027 : null);\n\n  // Reads a dropped folder. If it holds a folder whose name starts with \"PNG\",\n  // only that folder (or folders) is used; \"Editable files\" is never read.\n  async function readEntry(entry) {\n    if (entry.isFile) return [await new Promise((res, rej) =\u003e entry.file(res, rej))];\n    const reader = entry.createReader(); const children = [];\n    for (;;) { const batch = await new Promise((res, rej) =\u003e reader.readEntries(res, rej)); if (!batch.length) break; children.push(...batch); }\n    const pngDirs = children.filter((c) =\u003e c.isDirectory \u0026\u0026 /^png/i.test(c.name.trim()));\n    const pick = pngDirs.length ? pngDirs : children.filter((c) =\u003e !(c.isDirectory \u0026\u0026 /^editable/i.test(c.name.trim())));\n    let out = []; for (const c of pick) out = out.concat(await readEntry(c)); return out;\n  }\n  const naturalSort = (a, b) =\u003e a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: \u0027base\u0027 });\n\n  function addFiles(files) {\n    const skipped = [], fresh = [];\n    files.sort(naturalSort).forEach((file) =\u003e {\n      const kind = kindOf(file);\n      if (!kind) { skipped.push(file.name); return; }\n      fresh.push({ id: nextId++, file, kind, url: URL.createObjectURL(file), out: null, error: null, warn: null, busy: true });\n    });\n    skippedCount += skipped.length;\n    items = items.concat(fresh);\n    if (!$(\u0027project\u0027).value.trim() \u0026\u0026 droppedFolderName) $(\u0027project\u0027).value = droppedFolderName;\n    if (selectedId === null \u0026\u0026 fresh.length) selectedId = fresh[0].id;\n    updateExample();\n    if (skipped.length) toast(`Skipped ${skipped.length === 1 ? \u00271 file that isn\\\u0027t\u0027 : skipped.length + \u0027 files that aren\\\u0027t\u0027} PNG, JPG, WebP or MP4: ${skipped.slice(0, 4).join(\u0027, \u0027)}${skipped.length \u003e 4 ? \u0027…\u0027 : \u0027\u0027}`);\n    fresh.forEach((item) =\u003e { queue = queue.then(() =\u003e processItem(item)); });\n  }\n\n  const toBlob = (canvas, type, q) =\u003e new Promise((res) =\u003e canvas.toBlob(res, type, q));\n  // Downscale in halving steps for a clean result, then to the exact size.\n  function drawScaled(source, w, h, tw, th) {\n    let cur = source, cw = w, ch = h;\n    while (cw / 2 \u003e= tw * 1.0001 \u0026\u0026 ch / 2 \u003e= th) {\n      const c = document.createElement(\u0027canvas\u0027); c.width = Math.round(cw / 2); c.height = Math.round(ch / 2);\n      const x = c.getContext(\u00272d\u0027); x.imageSmoothingQuality = \u0027high\u0027; x.drawImage(cur, 0, 0, c.width, c.height);\n      cur = c; cw = c.width; ch = c.height;\n    }\n    const out = document.createElement(\u0027canvas\u0027); out.width = tw; out.height = th;\n    const ctx = out.getContext(\u00272d\u0027); ctx.imageSmoothingQuality = \u0027high\u0027; ctx.drawImage(cur, 0, 0, tw, th);\n    return out;\n  }\n  async function convertImage(file) {\n    let bmp;\n    try { bmp = await createImageBitmap(file); } catch (e) { throw new Error(\"Can\u0027t read this file. Export it again as PNG or JPG.\"); }\n    const w = bmp.width, h = bmp.height, scale = Math.min(1, MAX_SIDE / Math.max(w, h));\n    let tw = Math.round(w * scale), th = Math.round(h * scale);\n    try {\n      for (let round = 0; round \u003c 6; round++) {\n        const canvas = drawScaled(bmp, w, h, tw, th);\n        for (const q of [0.9, 0.85, 0.8, 0.75, 0.7, 0.64, 0.58]) {\n          const blob = await toBlob(canvas, \u0027image/webp\u0027, q);\n          if (!blob || blob.type !== \u0027image/webp\u0027) throw new Error(\"This browser can\u0027t make WebP files. Open this page in Chrome or Edge.\");\n          if (blob.size \u003c MAX_BYTES) return { blob, w: tw, h: th, q, srcW: w, srcH: h };\n        }\n        tw = Math.round(tw * 0.9); th = Math.round(th * 0.9);\n      }\n    } finally { bmp.close(); }\n    throw new Error(\"Couldn\u0027t get this image under 1 MB.\");\n  }\n  async function processItem(item) {\n    if (!items.includes(item)) return;\n    if (item.kind === \u0027video\u0027) {\n      if (item.file.size \u003e FILM_LIMIT) item.error = `Film is ${mb(item.file.size)}. Cloudflare refuses files over 25 MB: compress it first.`;\n      else if (item.file.size \u003e FILM_WARN) item.warn = `Film is ${mb(item.file.size)}. Keep films under 20 MB.`;\n      item.out = item.error ? null : { blob: item.file };\n    } else {\n      try {\n        item.out = await convertImage(item.file);\n        item.outUrl = URL.createObjectURL(item.out.blob);\n        if (Math.max(item.out.srcW, item.out.srcH) \u003c SMALL_SIDE) item.warn = `Small original (${item.out.srcW}×${item.out.srcH}px). It may look soft on large screens.`;\n      } catch (e) { item.error = e.message; }\n    }\n    item.busy = false;\n    renderPrep();\n  }\n\n  const mb = (b) =\u003e (b / 1048576).toFixed(b \u003c 10485760 ? 2 : 1) + \u0027 MB\u0027;\n  const size = (b) =\u003e (b \u003c 1048576 ? Math.round(b / 1024) + \u0027 KB\u0027 : mb(b));\n  function pillFor(it) {\n    if (it.busy) return \u0027\u003cspan class=\"pill busy\"\u003e\u003cspan class=\"spin\"\u003e\u003c/span\u003eWorking\u003c/span\u003e\u0027;\n    if (it.error) return \u0027\u003cspan class=\"pill bad\"\u003eSkipped\u003c/span\u003e\u0027;\n    if (it.warn) return \u0027\u003cspan class=\"pill warn\"\u003eCheck\u003c/span\u003e\u0027;\n    return \u0027\u003cspan class=\"pill ok\"\u003eReady\u003c/span\u003e\u0027;\n  }\n  function renderPrep() {\n    drop.classList.toggle(\u0027compact\u0027, items.length \u003e 0);\n    pgrid.innerHTML = !items.length ? \u0027\u003cdiv class=\"empty\"\u003eNo images yet. Drop a project folder above to begin.\u003c/div\u003e\u0027\n      : items.map((it, i) =\u003e {\n        const media = it.kind === \u0027video\u0027 ? `\u003cvideo src=\"${it.url}\" muted loop playsinline autoplay\u003e\u003c/video\u003e` : `\u003cimg src=\"${it.outUrl || it.url}\" alt=\"\"\u003e`;\n        const name = newName(it);\n        const num = it.error ? \u0027—\u0027 : name.match(/-(\\d+)\\./)[1];\n        const dim = it.busy ? \u0027Preparing…\u0027 : it.error ? \u0027Not included\u0027 : it.kind === \u0027video\u0027 ? `Film · ${size(it.file.size)}` : `${it.out.w}×${it.out.h} · ${size(it.out.blob.size)}`;\n        return `\u003cdiv class=\"pcard${it.id === selectedId ? \u0027 selected\u0027 : \u0027\u0027}\" draggable=\"true\" data-id=\"${it.id}\" tabindex=\"0\" aria-label=\"${esc(name)}\"\u003e\n          \u003cdiv class=\"thumb\"\u003e${media}\u003cspan class=\"pnum\"\u003e${num}\u003c/span\u003e${i === 0 \u0026\u0026 !it.error ? \u0027\u003cspan class=\"phero\"\u003eHero\u003c/span\u003e\u0027 : \u0027\u0027}\n            \u003cdiv class=\"ptools\"\u003e\n              \u003cbutton type=\"button\" data-act=\"left\" title=\"Move earlier\" aria-label=\"Move earlier\" ${i === 0 ? \u0027disabled\u0027 : \u0027\u0027}\u003e${ICON.left}\u003c/button\u003e\n              \u003cbutton type=\"button\" data-act=\"right\" title=\"Move later\" aria-label=\"Move later\" ${i === items.length - 1 ? \u0027disabled\u0027 : \u0027\u0027}\u003e${ICON.right}\u003c/button\u003e\n              \u003cbutton type=\"button\" data-act=\"remove\" title=\"Remove\" aria-label=\"Remove\"\u003e${ICON.remove}\u003c/button\u003e\n            \u003c/div\u003e\u003c/div\u003e\n          \u003cdiv class=\"pmeta\"\u003e\u003cdiv class=\"pname\"\u003e${esc(name)}\u003c/div\u003e\u003cdiv class=\"prow\"\u003e\u003cspan\u003e${dim}\u003c/span\u003e${pillFor(it)}\u003c/div\u003e\u003c/div\u003e\u003c/div\u003e`;\n      }).join(\u0027\u0027);\n    renderPrepStats(); renderInspector();\n  }\n  function setScore(id, v, sub, pct) {\n    const el = $(id); el.querySelector(\u0027.v\u0027).textContent = v; el.querySelector(\u0027.sub\u0027).textContent = sub;\n    const edge = el.querySelector(\u0027.edge\u0027); if (edge) edge.style.width = (pct || 0) + \u0027%\u0027;\n  }\n  function renderPrepStats() {\n    const good = goodItems(), done = items.filter((it) =\u003e !it.busy), busy = items.length - done.length;\n    const outTotal = good.reduce((s, it) =\u003e s + (it.out \u0026\u0026 !it.busy ? it.out.blob.size : 0), 0);\n    const inTotal = good.filter((it) =\u003e !it.busy).reduce((s, it) =\u003e s + it.file.size, 0);\n    const warnings = items.filter((it) =\u003e it.warn || it.error).length + skippedCount;\n    const readyN = good.filter((it) =\u003e !it.busy).length;\n    setScore(\u0027stReady\u0027, String(readyN), `of ${items.length} added`, items.length ? (readyN / items.length) * 100 : 0);\n    setScore(\u0027stSize\u0027, outTotal ? size(outTotal) : \u00270 MB\u0027, \u0027for the site\u0027);\n    setScore(\u0027stSaved\u0027, inTotal ? Math.max(0, Math.round((1 - outTotal / inTotal) * 100)) + \u0027%\u0027 : \u00270%\u0027, inTotal ? `${size(inTotal)} → ${size(outTotal)}` : \u0027vs. originals\u0027);\n    setScore(\u0027stWarn\u0027, String(warnings), \u0027warnings or skipped\u0027);\n    const p = $(\u0027progress\u0027); p.classList.toggle(\u0027on\u0027, busy \u003e 0);\n    p.querySelector(\u0027i\u0027).style.width = items.length ? (done.length / items.length) * 100 + \u0027%\u0027 : \u00270\u0027;\n    const ready = good.length \u0026\u0026 !busy \u0026\u0026 slug();\n    $(\u0027saveZip\u0027).disabled = !ready;\n    $(\u0027saveFolder\u0027).disabled = !ready || !window.showDirectoryPicker;\n    $(\u0027saveFolder\u0027).title = window.showDirectoryPicker ? \u0027\u0027 : \u0027Not available here: use Download ZIP\u0027;\n    $(\u0027clear\u0027).disabled = !items.length;\n  }\n  function renderInspector() {\n    const box = $(\u0027inspector\u0027), it = items.find((x) =\u003e x.id === selectedId);\n    if (!it) { $(\u0027inspName\u0027).textContent = \u0027—\u0027; box.innerHTML = \u0027\u003cdiv class=\"empty\"\u003eSelect an image to see its details.\u003c/div\u003e\u0027; return; }\n    $(\u0027inspName\u0027).textContent = it.error ? \u0027Skipped\u0027 : newName(it);\n    let body = `\u003cdiv class=\"insp-media\"\u003e${it.kind === \u0027video\u0027 ? `\u003cvideo src=\"${it.url}\" muted loop playsinline autoplay controls\u003e\u003c/video\u003e` : `\u003cimg src=\"${it.outUrl || it.url}\" alt=\"\"\u003e`}\u003c/div\u003e`;\n    if (it.busy) body += \u0027\u003cdiv class=\"empty\"\u003e\u003cspan class=\"spin\"\u003e\u003c/span\u003ePreparing this image…\u003c/div\u003e\u0027;\n    else if (it.kind === \u0027image\u0027 \u0026\u0026 it.out) {\n      body += `\u003cdiv class=\"compare\"\u003e\u003cdiv class=\"box\"\u003e\u003cdiv class=\"label\"\u003eOriginal\u003c/div\u003e\u003cb\u003e${size(it.file.size)}\u003c/b\u003e\u003cspan\u003e${it.out.srcW}×${it.out.srcH}\u003c/span\u003e\u003c/div\u003e${ICON.arrow}\n        \u003cdiv class=\"box\"\u003e\u003cdiv class=\"label\"\u003eFor the site\u003c/div\u003e\u003cb\u003e${size(it.out.blob.size)}\u003c/b\u003e\u003cspan\u003e${it.out.w}×${it.out.h}\u003c/span\u003e\u003c/div\u003e\u003c/div\u003e`;\n    }\n    const pos = items.indexOf(it);\n    body += `\u003cdl class=\"kv\"\u003e\u003cdt\u003eFrom\u003c/dt\u003e\u003cdd title=\"${esc(it.file.name)}\"\u003e${esc(it.file.name)}\u003c/dd\u003e\u003cdt\u003eSaves as\u003c/dt\u003e\u003cdd\u003e${esc(newName(it))}\u003c/dd\u003e\n      \u003cdt\u003eType\u003c/dt\u003e\u003cdd\u003e${it.kind === \u0027video\u0027 ? \u0027Film, kept as is\u0027 : \u0027WebP image\u0027}\u003c/dd\u003e${it.out \u0026\u0026 it.out.q ? `\u003cdt\u003eQuality\u003c/dt\u003e\u003cdd\u003e${Math.round(it.out.q * 100)}\u003c/dd\u003e` : \u0027\u0027}\n      \u003cdt\u003ePosition\u003c/dt\u003e\u003cdd\u003e${pos + 1} of ${items.length}${pos === 0 ? \u0027 · Hero\u0027 : \u0027\u0027}\u003c/dd\u003e\u003c/dl\u003e`;\n    if (it.warn) body += `\u003cdiv class=\"warnbox\"\u003e${esc(it.warn)}\u003c/div\u003e`;\n    if (it.error) body += `\u003cdiv class=\"warnbox bad\"\u003e${esc(it.error)}\u003c/div\u003e`;\n    box.innerHTML = body;\n  }\n  function updateExample() { $(\u0027example\u0027).textContent = `${slug() || \u0027projectname\u0027}-01.webp`; renderPrep(); }\n  function move(id, delta) {\n    const i = items.findIndex((it) =\u003e it.id === id), j = i + delta;\n    if (i \u003c 0 || j \u003c 0 || j \u003e= items.length) return;\n    [items[i], items[j]] = [items[j], items[i]]; renderPrep();\n  }\n  let dragId = null;\n  pgrid.addEventListener(\u0027dragstart\u0027, (e) =\u003e {\n    const c = e.target.closest(\u0027.pcard\u0027); if (!c) return;\n    dragId = Number(c.dataset.id); c.classList.add(\u0027dragging\u0027);\n    e.dataTransfer.effectAllowed = \u0027move\u0027; e.dataTransfer.setData(\u0027text/plain\u0027, String(dragId));\n  });\n  pgrid.addEventListener(\u0027dragend\u0027, () =\u003e { dragId = null; renderPrep(); });\n  pgrid.addEventListener(\u0027dragover\u0027, (e) =\u003e {\n    if (dragId === null) return; const c = e.target.closest(\u0027.pcard\u0027); if (!c) return;\n    e.preventDefault(); pgrid.querySelectorAll(\u0027.target\u0027).forEach((x) =\u003e x.classList.remove(\u0027target\u0027));\n    if (Number(c.dataset.id) !== dragId) c.classList.add(\u0027target\u0027);\n  });\n  pgrid.addEventListener(\u0027drop\u0027, (e) =\u003e {\n    if (dragId === null) return; e.preventDefault(); e.stopPropagation();\n    const c = e.target.closest(\u0027.pcard\u0027); if (!c) return;\n    const from = items.findIndex((it) =\u003e it.id === dragId), to = items.findIndex((it) =\u003e it.id === Number(c.dataset.id));\n    if (from \u003c 0 || to \u003c 0 || from === to) return;\n    const [m] = items.splice(from, 1); items.splice(to, 0, m); dragId = null; renderPrep();\n  });\n  pgrid.addEventListener(\u0027click\u0027, (e) =\u003e {\n    const c = e.target.closest(\u0027.pcard\u0027); if (!c) return;\n    const id = Number(c.dataset.id), btn = e.target.closest(\u0027button[data-act]\u0027);\n    if (!btn) { selectedId = id; renderPrep(); return; }\n    if (btn.dataset.act === \u0027left\u0027) move(id, -1);\n    if (btn.dataset.act === \u0027right\u0027) move(id, 1);\n    if (btn.dataset.act === \u0027remove\u0027) {\n      const it = items.find((x) =\u003e x.id === id);\n      URL.revokeObjectURL(it.url); if (it.outUrl) URL.revokeObjectURL(it.outUrl);\n      items = items.filter((x) =\u003e x.id !== id);\n      if (selectedId === id) selectedId = items.length ? items[0].id : null;\n      renderPrep();\n    }\n  });\n  pgrid.addEventListener(\u0027keydown\u0027, (e) =\u003e {\n    const c = e.target.closest(\u0027.pcard\u0027); if (!c || e.target !== c) return;\n    if (e.key === \u0027Enter\u0027 || e.key === \u0027 \u0027) { e.preventDefault(); selectedId = Number(c.dataset.id); renderPrep(); }\n  });\n  drop.addEventListener(\u0027click\u0027, () =\u003e picker.click());\n  drop.addEventListener(\u0027keydown\u0027, (e) =\u003e { if (e.key === \u0027Enter\u0027 || e.key === \u0027 \u0027) { e.preventDefault(); picker.click(); } });\n  picker.addEventListener(\u0027change\u0027, () =\u003e { addFiles([...picker.files]); picker.value = \u0027\u0027; });\n  [\u0027dragenter\u0027, \u0027dragover\u0027].forEach((t) =\u003e drop.addEventListener(t, (e) =\u003e { if (dragId !== null) return; e.preventDefault(); drop.classList.add(\u0027over\u0027); }));\n  [\u0027dragleave\u0027, \u0027drop\u0027].forEach((t) =\u003e drop.addEventListener(t, () =\u003e drop.classList.remove(\u0027over\u0027)));\n  drop.addEventListener(\u0027drop\u0027, async (e) =\u003e {\n    if (dragId !== null) return; e.preventDefault();\n    const entries = [...e.dataTransfer.items].map((i) =\u003e i.webkitGetAsEntry \u0026\u0026 i.webkitGetAsEntry()).filter(Boolean);\n    if (!entries.length) { addFiles([...e.dataTransfer.files]); return; }\n    const folder = entries.find((en) =\u003e en.isDirectory);\n    if (folder \u0026\u0026 entries.length === 1) droppedFolderName = folder.name;\n    let found = []; for (const en of entries) found = found.concat(await readEntry(en));\n    addFiles(found);\n  });\n  // Files dropped outside the drop area are ignored, so the browser doesn\u0027t open them.\n  window.addEventListener(\u0027dragover\u0027, (e) =\u003e e.preventDefault());\n  window.addEventListener(\u0027drop\u0027, (e) =\u003e e.preventDefault());\n  $(\u0027project\u0027).addEventListener(\u0027input\u0027, updateExample);\n  $(\u0027clear\u0027).addEventListener(\u0027click\u0027, () =\u003e {\n    items.forEach((it) =\u003e { URL.revokeObjectURL(it.url); if (it.outUrl) URL.revokeObjectURL(it.outUrl); });\n    items = []; selectedId = null; skippedCount = 0; droppedFolderName = \u0027\u0027;\n    renderPrep(); toast(\u0027Cleared. Ready for the next project.\u0027);\n  });\n  const outputs = () =\u003e goodItems().map((it) =\u003e ({ name: newName(it), blob: it.out.blob }));\n  $(\u0027saveFolder\u0027).addEventListener(\u0027click\u0027, async () =\u003e {\n    let dir;\n    try { dir = await window.showDirectoryPicker({ mode: \u0027readwrite\u0027 }); } catch (e) { return; }\n    try {\n      const files = outputs();\n      for (const f of files) {\n        const h = await dir.getFileHandle(f.name, { create: true });\n        const w = await h.createWritable(); await w.write(f.blob); await w.close();\n      }\n      toast(`Saved ${files.length} files into \"${dir.name}\".`);\n    } catch (e) { toast(`Couldn\u0027t save into that folder (${e.message}). Use Download ZIP instead.`); }\n  });\n  $(\u0027saveZip\u0027).addEventListener(\u0027click\u0027, async () =\u003e {\n    const files = outputs(), zip = await makeZip(files), a = document.createElement(\u0027a\u0027);\n    a.href = URL.createObjectURL(zip); a.download = `${slug()}-images.zip`;\n    document.body.appendChild(a); a.click(); a.remove();\n    setTimeout(() =\u003e URL.revokeObjectURL(a.href), 60000);\n    toast(`Downloaded ${a.download} (${files.length} files). Right-click it → Extract All.`);\n  });\n\n  // Minimal ZIP writer (files stored as they are; WebP and MP4 are already compressed).\n  const CRC_TABLE = (() =\u003e { const t = new Uint32Array(256); for (let n = 0; n \u003c 256; n++) { let c = n; for (let k = 0; k \u003c 8; k++) c = c \u0026 1 ? 0xEDB88320 ^ (c \u003e\u003e\u003e 1) : c \u003e\u003e\u003e 1; t[n] = c \u003e\u003e\u003e 0; } return t; })();\n  function crc32(u8) { let c = 0xFFFFFFFF; for (let i = 0; i \u003c u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) \u0026 0xFF] ^ (c \u003e\u003e\u003e 8); return (c ^ 0xFFFFFFFF) \u003e\u003e\u003e 0; }\n  async function makeZip(files) {\n    const enc = new TextEncoder(), d = new Date();\n    const time = (d.getHours() \u003c\u003c 11) | (d.getMinutes() \u003c\u003c 5) | (d.getSeconds() \u003e\u003e 1);\n    const date = ((d.getFullYear() - 1980) \u003c\u003c 9) | ((d.getMonth() + 1) \u003c\u003c 5) | d.getDate();\n    const parts = [], central = []; let offset = 0;\n    for (const f of files) {\n      const data = new Uint8Array(await f.blob.arrayBuffer()), name = enc.encode(f.name), crc = crc32(data);\n      const lh = new DataView(new ArrayBuffer(30));\n      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);\n      lh.setUint16(10, time, true); lh.setUint16(12, date, true); lh.setUint32(14, crc, true);\n      lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);\n      parts.push(lh, name, data);\n      const ch = new DataView(new ArrayBuffer(46));\n      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);\n      ch.setUint16(10, 0, true); ch.setUint16(12, time, true); ch.setUint16(14, date, true); ch.setUint32(16, crc, true);\n      ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true);\n      ch.setUint16(30, 0, true); ch.setUint16(32, 0, true); ch.setUint16(34, 0, true); ch.setUint16(36, 0, true);\n      ch.setUint32(38, 0, true); ch.setUint32(42, offset, true);\n      central.push(ch, name); offset += 30 + name.length + data.length;\n    }\n    const cdSize = central.reduce((s, p) =\u003e s + p.byteLength, 0), end = new DataView(new ArrayBuffer(22));\n    end.setUint32(0, 0x06054b50, true); end.setUint16(4, 0, true); end.setUint16(6, 0, true);\n    end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);\n    end.setUint32(12, cdSize, true); end.setUint32(16, offset, true); end.setUint16(20, 0, true);\n    return new Blob([...parts, ...central, end], { type: \u0027application/zip\u0027 });\n  }\n\n  // Exposed for testing only.\n  window.__prep = { addFiles, makeZip, outputs, applyLive, setDrive, setHealth, get items() { return items; }, get todos() { return todoState; } };\n  renderPrep();\n  route();\n\n  // Online (served by the panel Worker): load live figures. Opened as a file: keep the snapshot.\n  if (document.querySelector(\u0027meta[name=\"panel-online\"]\u0027).content === \u00271\u0027) {\n    $(\u0027signout\u0027).hidden = false;\n    fetch(\u0027/api/summary\u0027, { credentials: \u0027same-origin\u0027 })\n      .then((r) =\u003e (r.status === 401 ? location.reload() : r.ok ? r.json() : Promise.reject(r.status)))\n      .then((d) =\u003e { if (d) applyLive(d); })\n      .catch(() =\u003e { $(\u0027sideFoot\u0027).textContent = \"Live figures couldn\u0027t load just now. Showing the last snapshot.\"; });\n\n    loadHealth(false);\n    loadDrive().then(() =\u003e {\n      const back = new URLSearchParams(location.search).get(\u0027drive\u0027);\n      if (!back) return;\n      history.replaceState(null, \u0027\u0027, location.pathname + location.hash);\n      const msgs = {\n        cancelled: \u0027Drive wasn\\\u0027t connected: Google sign-in was cancelled.\u0027,\n        noscope: \u0027Drive wasn\\\u0027t connected: the Drive box was left unticked on Google\\\u0027s screen. Try again and tick it.\u0027,\n        norefresh: \u0027Google didn\\\u0027t give lasting access. Try connecting again.\u0027,\n        wrongaccount: \u0027That Google account isn\\\u0027t the studio\\\u0027s. Connect with the studio\\\u0027s account.\u0027,\n        google: \u0027Google didn\\\u0027t confirm the connection. Try again.\u0027,\n        signin: \u0027Sign in to the panel first, then connect Drive.\u0027,\n        nokv: \u0027Drive storage isn\\\u0027t set up in Cloudflare yet.\u0027,\n      };\n      if (back === \u0027connected\u0027) { toast(\u0027Google Drive connected. Making the first copy now…\u0027); location.hash = \u0027#drive\u0027; driveSyncNow(); }\n      else if (msgs[back]) toast(msgs[back]);\n    });\n    // \"Don\u0027t count my visits here\": a cookie for brandsbykasun.com that a Cloudflare\n    // Configuration Rule uses to switch Web Analytics off for this browser.\n    const sw = $(\u0027ownerSwitch\u0027);\n    fetch(\u0027/api/owner-device\u0027, { credentials: \u0027same-origin\u0027 }).then((r) =\u003e (r.ok ? r.json() : null)).then((d) =\u003e {\n      if (!d) return;\n      sw.checked = !!d.excluded; $(\u0027ownerToggle\u0027).hidden = false;\n    }).catch(() =\u003e {});\n    sw.addEventListener(\u0027change\u0027, () =\u003e {\n      fetch(`/api/owner-device?exclude=${sw.checked ? 1 : 0}`, { method: \u0027POST\u0027, credentials: \u0027same-origin\u0027 })\n        .then((r) =\u003e r.json()).then((d) =\u003e { sw.checked = !!d.excluded; toast(d.excluded ? \"Your visits on this device won\u0027t be counted.\" : \u0027Your visits on this device will be counted again.\u0027); })\n        .catch(() =\u003e { sw.checked = !sw.checked; toast(\"Couldn\u0027t change that just now.\"); });\n    });\n  }\n})();\n\u003c/script\u003e\n\u003c/body\u003e\n\u003c/html\u003e\n";
