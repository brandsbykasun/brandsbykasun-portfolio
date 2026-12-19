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
//   VISITS                D1      (binding in wrangler.toml) visits for the Visitor quality cards, 90 days; enquiries (table messages)
//   GITHUB_TOKEN          secret  fine-grained GitHub token, this repository only, Contents: read and write
//                                 (lets the panel upload, edit and trash Work page projects)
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
  // Schedules (wrangler.toml): "30 0 * * *" a daily health check, so the Health page's log grid has
  // a history (it only reads). "15 * * * *" the hourly indexing tick, which does nothing unless the
  // site was just published (tell Google) or it is the daily page check.
  async scheduled(event, env, ctx) {
    if (event && event.cron === '15 * * * *') { ctx.waitUntil(indexTick(env, new Date(event.scheduledTime || Date.now())).catch(() => {})); return; }
    ctx.waitUntil(health(env, null, ctx, 'daily').catch(() => {}));
  },
};

// ---------- routing ----------
async function handle(request, env, ctx) {
  const url = new URL(request.url);
  if (url.pathname === '/robots.txt') return new Response('User-agent: *\nDisallow: /\n', { headers: headers('text/plain') });
  // Public: Google asks every published sign-in app for a privacy page on its own domain.
  if (url.pathname === '/privacy') return page(privacyPage(), 200);
  // Public: the Contact page's enquiry form on brandsbykasun.com (spam-checked, rate-limited, emailed to the owner).
  if (url.pathname === '/api/enquiry') return enquiry(request, env);
  // Public: the site's own visit counter (site.js): no cookies, the owner's devices and bots kept apart.
  if (url.pathname === '/api/visit') return visit(request, env);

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
  if (url.pathname === '/drive/connect') return startDriveConnect(url, env);
  if (url.pathname === '/api/drive/status') return json(await driveStatus(env));
  if (url.pathname === '/api/drive/files') return json(await driveFiles(env));
  if (url.pathname === '/api/health') return json(await health(env, url, ctx, 'open'));
  if (url.pathname === '/api/search') return json(await searchStats(env, url.searchParams.get('fresh') === '1'));
  if (url.pathname === '/api/visitors') return json(await visitorStats(env));
  if (url.pathname === '/api/messages') return messagesRoute(request, env);
  // A test of the email alerts (signed-in, the panel's own header only).
  if (url.pathname === '/api/alert/test' && request.method === 'POST') {
    if (request.headers.get('x-panel') !== '1') return json({ ok: false, error: 'not allowed' }, 403);
    if (!env.ALERT_EMAIL) return json({ ok: false, error: 'Email alerts are not set up.' }, 503);
    try { await sendAlert(env, 'Studio panel: test alert', 'This is a test of the Studio panel email alerts.\n\nWhen the Health page finds a new problem, you get an email like this one, saying what broke, where, and how to fix it.\n\nAll checks: https://admin.brandsbykasun.com/#health'); if (env.DRIVE_KV) await env.DRIVE_KV.delete('alert:error'); return json({ ok: true }); }
    catch (err) { if (env.DRIVE_KV) await kvPut(env, 'alert:error', { at: new Date().toISOString(), error: clip(String(err.message || err), 200) }); return json({ ok: false, error: clip(String(err.message || err), 200) }, 502); }
  }
  if (url.pathname === '/api/drive/sync' && request.method === 'POST') return json(await driveSync(env, 'manual', {}));
  if (url.pathname === '/api/drive/disconnect' && request.method === 'POST') return json(await driveDisconnect(env));
  if (url.pathname === '/api/work' || url.pathname.startsWith('/api/work/')) return workRoute(request, url, env);
  if (url.pathname === '/' || url.pathname === '/index.html') return withCookies(page(PANEL_HTML, 200), ownerCookies(url));
  return new Response('Not found', { status: 404, headers: headers('text/plain') });
}

// ---------- Enquiry form (public, from brandsbykasun.com/contact/) ----------
// The site posts JSON here (cross-site, so CORS allows only the site and its previews). Spam protection
// without a third party: a hidden "website" field people never fill, a minimum time on the page, and a
// limit of 5 enquiries per hour per address and 40 a day overall (KV). Each enquiry is emailed to the owner
// (ALLOWED_EMAIL) with the client as reply-to, so "Reply" in Gmail answers the client directly.
// Since 2026-12-19 every enquiry is saved first (D1, table messages; the panel's Messages page), then emailed, so a lost
// email is never a lost client. What looks like spam is saved as "spam" and not emailed, instead of being dropped.
const ENQUIRY_ORIGIN = /^https:\/\/(brandsbykasun\.com|([a-z0-9-]+\.)?brandsbykasun-portfolio\.pages\.dev)$/;
const ENQUIRY_FIELDS = { package: 80, budget: 60, timeline: 60, project: 80 };
function enquiryCors(request) {
  const origin = request.headers.get('origin') || '';
  return ENQUIRY_ORIGIN.test(origin) ? { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'POST, OPTIONS', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400', vary: 'origin' } : null;
}
async function enquiry(request, env) {
  const cors = enquiryCors(request);
  const reply = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...headers('application/json'), ...(cors || {}) } });
  if (!cors) return reply({ ok: false, error: 'not allowed' }, 403);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'POST') return reply({ ok: false, error: 'not allowed' }, 405);
  let b;
  try { b = await request.json(); } catch (e) { return reply({ ok: false, error: 'Something went wrong with the form. Please email instead.' }, 400); }
  b = b && typeof b === 'object' ? b : {};
  // Bots: the hidden field is filled, or the form was sent faster than a person can type.
  const why = str(b.website, 200) || str(b.leave_blank, 200) ? 'The hidden field was filled in' : Number(b.elapsed) < 3000 ? 'Sent within 3 seconds' : '';
  const name = str(b.name, 80), email = str(b.email, 120), message = str(b.message, 3000);
  const fields = Object.fromEntries(Object.entries(ENQUIRY_FIELDS).map(([k, n]) => [k, str(b[k], n)]));
  if (why && (message.length < 10 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email))) return reply({ ok: true }); // nothing worth keeping
  if (!name) return reply({ ok: false, field: 'name', error: 'Add your name.' }, 400);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return reply({ ok: false, field: 'email', error: 'Check your email address.' }, 400);
  if (message.length < 10) return reply({ ok: false, field: 'message', error: 'Add a line or two about your project.' }, 400);
  const canEmail = !!(env.ALERT_EMAIL && env.ALLOWED_EMAIL);
  if (!canEmail && !env.VISITS) return reply({ ok: false, error: 'The form is offline right now. Please email instead.' }, 503);
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  if (env.DRIVE_KV) {
    const hour = new Date().toISOString().slice(0, 13), day = hour.slice(0, 10);
    const [mine, all] = await Promise.all([kvGet(env, `enquiry:ip:${hour}:${ip}`), kvGet(env, `enquiry:day:${day}`)]);
    if ((mine || 0) >= 5 || (all || 0) >= 40) return reply({ ok: false, error: 'Too many messages right now. Please email instead.' }, 429);
    await Promise.all([env.DRIVE_KV.put(`enquiry:ip:${hour}:${ip}`, JSON.stringify((mine || 0) + 1), { expirationTtl: 7200 }), env.DRIVE_KV.put(`enquiry:day:${day}`, JSON.stringify((all || 0) + 1), { expirationTtl: 172800 })]);
  }
  const id = await saveMessage(env, { status: why ? 'spam' : 'new', why, name, email, message, ...fields, country: str((request.cf || {}).country, 2) });
  if (why) return reply({ ok: true });
  const details = [['Name', name], ['Email', email], ['Package', fields.package], ['Seen on', fields.project], ['Budget', fields.budget], ['Start', fields.timeline]].filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`);
  const lines = [...details, '', message, '', '--', 'Sent from the Contact page on brandsbykasun.com. Reply to this email to answer the client directly.'];
  try {
    if (!canEmail) throw new Error('Email is not set up');
    await env.ALERT_EMAIL.send({ to: env.ALLOWED_EMAIL, from: { email: 'panel@brandsbykasun.com', name: 'brandsbykasun.com' }, replyTo: { email, name }, subject: `New enquiry: ${fields.package || 'Project'} from ${name}`, text: lines.join('\n') });
  } catch (err) {
    if (env.DRIVE_KV) await kvPut(env, 'enquiry:error', { at: new Date().toISOString(), error: clip(String(err.message || err), 200) });
    // Saved in the panel: the client's message has arrived, even though the email has not.
    return id ? reply({ ok: true }) : reply({ ok: false, error: 'The message couldn\'t be sent. Please email instead.' }, 502);
  }
  if (id) { try { await env.VISITS.prepare('UPDATE messages SET emailed = 1 WHERE id = ?').bind(id).run(); } catch (err) { /* only the note in the panel */ } }
  if (env.DRIVE_KV) await kvPut(env, 'enquiry:last', { at: new Date().toISOString(), package: fields.package || '' });
  return reply({ ok: true });
}

// ---------- Messages (the panel's record of enquiries) ----------
// Table messages in the D1 database VISITS, made on first use. Kept until the owner deletes a message. Never written to
// the log archive: the repository is public. Answers are sent from the owner's Gmail, not from here.
const MESSAGES_TABLE = "CREATE TABLE IF NOT EXISTS messages (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'new', emailed INTEGER NOT NULL DEFAULT 0, why TEXT, name TEXT, email TEXT, message TEXT, package TEXT, project TEXT, budget TEXT, timeline TEXT, country TEXT)";
async function saveMessage(env, m) {
  if (!env.VISITS) return 0;
  try {
    await env.VISITS.prepare(MESSAGES_TABLE).run();
    const r = await env.VISITS.prepare('INSERT INTO messages (at, status, why, name, email, message, package, project, budget, timeline, country) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id')
      .bind(Date.now(), m.status, m.why || '', m.name, m.email, m.message, m.package || '', m.project || '', m.budget || '', m.timeline || '', m.country || '').first();
    return (r && r.id) || 0;
  } catch (err) {
    if (env.DRIVE_KV) await kvPut(env, 'message:error', { at: new Date().toISOString(), error: clip(String(err.message || err), 200) });
    return 0;
  }
}
const MESSAGE_STATUS = { read: 'read', unread: 'new', archive: 'archived', spam: 'spam' };
async function messagesRoute(request, env) {
  if (!env.VISITS) return json({ connected: false, messages: [] });
  try {
    await env.VISITS.prepare(MESSAGES_TABLE).run();
    if (request.method === 'GET') {
      const r = await env.VISITS.prepare('SELECT id, at, status, emailed, why, name, email, message, package, project, budget, timeline, country FROM messages ORDER BY at DESC, id DESC LIMIT 1000').all();
      return json({ connected: true, messages: r.results || [] });
    }
    if (request.method !== 'POST' || request.headers.get('x-panel') !== '1') return json({ ok: false, error: 'not allowed' }, 403);
    const b = (await request.json().catch(() => null)) || {};
    const id = Number(b.id);
    if (!Number.isInteger(id) || id < 1) return json({ ok: false, error: 'Which message?' }, 400);
    if (b.action === 'delete') await env.VISITS.prepare('DELETE FROM messages WHERE id = ?').bind(id).run();
    else if (Object.hasOwn(MESSAGE_STATUS, b.action)) await env.VISITS.prepare('UPDATE messages SET status = ? WHERE id = ?').bind(MESSAGE_STATUS[b.action], id).run();
    else return json({ ok: false, error: 'Unknown action' }, 400);
    return json({ ok: true });
  } catch (err) { return json({ connected: false, ok: false, error: clip(String(err.message || err), 200), messages: [] }, 500); }
}

// ---------- Visitor quality (public beacon from brandsbykasun.com, 2026-12-19) ----------
// site.js reports page views, clicks on email / Instagram / Dribbble / Upwork / LinkedIn, and a sent enquiry.
// No cookies and nothing stored on the visitor's device: one visitor's events are tied together with a hash of
// address + browser + a random daily salt. The salt is deleted the next day, so the hash can't be traced back or
// followed from one day to the next. The address itself is never stored. Events are kept 90 days in D1 (VISITS).
// The owner's devices (kr_owner cookie) are refused here and not sent by site.js. Branch previews are saved as
// kind "preview" (for testing) and never shown.
const VISIT_TYPES = ['view', 'email', 'instagram', 'dribbble', 'upwork', 'linkedin', 'enquiry'];
const VISIT_LIMITS = { visitor: 120, day: 5000 };
const VISIT_KEEP_DAYS = 90;
const VISIT_GAP_MS = 30 * 60000; // 30 quiet minutes end a visit
const BOT_UA = /(?<!cu)bot|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|scrap|monitor|uptime|python|curl|wget|axios|okhttp|java\/|go-http|node-fetch|phantom|selenium|puppeteer|playwright|facebookexternalhit|whatsapp|gptbot|claude|perplexity|bytespider/i;
const BOT_NETWORK = /amazon|google cloud|microsoft|digitalocean|hetzner|ovh|contabo|vultr|alibaba|tencent|leaseweb|scaleway/i;
function visitKind(request, b) {
  const ua = request.headers.get('user-agent') || '';
  const cf = request.cf || {};
  if (!ua || BOT_UA.test(ua) || b.bot || cf.verifiedBotCategory || !request.headers.get('accept-language') || BOT_NETWORK.test(cf.asOrganization || '')) return 'bot';
  return (request.headers.get('origin') || '') === SITE ? 'person' : 'preview';
}
const visitDevice = (ua) => (/ipad|tablet/i.test(ua) || (/android/i.test(ua) && !/mobile/i.test(ua)) ? 'tablet' : /mobi|iphone|android/i.test(ua) ? 'phone' : 'desktop');
function visitSource(ref) {
  let h = '';
  try { h = new URL(String(ref)).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
  if (!h || h === SITE_HOST || h.endsWith('.pages.dev')) return '';
  return clip(/(^|\.)google\./.test(h) ? 'Google' : /(^|\.)bing\.com$/.test(h) ? 'Bing' : h, 80);
}
async function visit(request, env) {
  const cors = enquiryCors(request);
  const done = (status = 204) => new Response(null, { status, headers: { ...headers('text/plain'), ...(cors || {}) } });
  if (!cors) return done(403);
  if (request.method === 'OPTIONS') return done();
  if (request.method !== 'POST') return done(405);
  if (readCookie(request, OWNER_COOKIE) === '1' || readCookie(request, 'panel_session')) return done(); // the owner
  let b;
  try { const raw = await request.text(); b = raw.length < 2000 ? JSON.parse(raw) : null; } catch (e) { b = null; }
  const path = b && typeof b === 'object' ? String(b.path || '') : '';
  if (!b || !VISIT_TYPES.includes(b.type) || !/^\/[a-z0-9/_.-]{0,120}$/i.test(path)) return done(400);
  if (!env.VISITS) return done(503);
  const now = Date.now(), day = new Date(now).toISOString().slice(0, 10), db = env.VISITS;
  try {
    let salt = await db.prepare("SELECT value FROM daily WHERE day = ? AND key = 'salt'").bind(day).first();
    if (!salt) {
      await db.batch([
        db.prepare("INSERT OR IGNORE INTO daily (day, key, value) VALUES (?, 'salt', ?)").bind(day, randomHex(24)),
        db.prepare('DELETE FROM daily WHERE day < ?').bind(day),
        db.prepare("DELETE FROM events WHERE at < ? OR (kind = 'preview' AND at < ?)").bind(now - VISIT_KEEP_DAYS * 864e5, now - 864e5),
      ]);
      salt = await db.prepare("SELECT value FROM daily WHERE day = ? AND key = 'salt'").bind(day).first();
    }
    const ua = request.headers.get('user-agent') || '';
    const who = (await sha256hex(`${salt.value}|${request.headers.get('cf-connecting-ip') || ''}|${ua}`)).slice(0, 20);
    const count = (key) => db.prepare('INSERT INTO daily (day, key, n) VALUES (?, ?, 1) ON CONFLICT (day, key) DO UPDATE SET n = n + 1 RETURNING n').bind(day, key).first();
    if ((await count(`v:${who}`)).n > VISIT_LIMITS.visitor) return done(429);
    if ((await count('all')).n > VISIT_LIMITS.day) return done(429);
    const country = /^[A-Z]{2}$/.test((request.cf || {}).country || '') ? request.cf.country : '';
    await db.prepare('INSERT INTO events (at, visitor, kind, type, path, country, device, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(now, who, visitKind(request, b), b.type, path, country, visitDevice(ua), visitSource(b.ref)).run();
  } catch (err) {
    return done(503); // never disturbs the visitor; the Health page checks the database
  }
  return done();
}

const projectSlug = (path) => { const m = String(path).match(/^\/projects\/([^/]+)\/?$/); return m ? m[1] : ''; };
// Events (oldest first) → visits, each with a level and the reason for it in plain words.
function buildVisits(rows) {
  const open = new Map(), visits = [];
  for (const r of rows) {
    let v = open.get(r.visitor);
    if (!v || r.at - v.end > VISIT_GAP_MS) {
      v = { start: r.at, end: r.at, country: r.country || '', device: r.device || '', source: '', steps: [] };
      open.set(r.visitor, v); visits.push(v);
    }
    v.end = r.at;
    if (!v.source && r.source) v.source = r.source;
    const last = v.steps[v.steps.length - 1];
    if (!last || last.type !== r.type || last.path !== r.path) v.steps.push({ type: r.type, path: r.path });
  }
  for (const v of visits) {
    const has = (t) => v.steps.some((s) => s.type === t);
    const seen = (p) => v.steps.some((s) => s.type === 'view' && s.path.replace(/([^/])$/, '$1/') === p);
    v.projects = [...new Set(v.steps.filter((s) => s.type === 'view').map((s) => projectSlug(s.path)).filter(Boolean))];
    v.contact = seen('/contact/');
    const n = v.projects.length, social = ['instagram', 'dribbble', 'upwork', 'linkedin'].filter(has);
    const why = [];
    if (has('enquiry')) why.push('sent an enquiry');
    if (has('email')) why.push('clicked your email');
    if (v.contact) why.push('opened Contact');
    if (n) why.push(n === 1 ? 'viewed a project' : `viewed ${n} projects`);
    if (seen('/services/')) why.push('looked at Services');
    if (social.length) why.push(`went to your ${social.map((s) => ({ instagram: 'Instagram', dribbble: 'Dribbble', upwork: 'Upwork', linkedin: 'LinkedIn' }[s])).join(' and ')}`);
    v.why = why;
    v.level = has('enquiry') || has('email') ? 'contacted' : v.contact && n ? 'strong' : v.contact || n > 1 || social.length || (n && seen('/services/')) ? 'interested' : 'looking';
  }
  return visits;
}
async function visitorStats(env) {
  if (!env.VISITS) return { connected: false };
  const from = Date.now() - 30 * 864e5;
  try {
    const [rows, bots, first] = await env.VISITS.batch([
      env.VISITS.prepare("SELECT at, visitor, type, path, country, device, source FROM events WHERE kind = 'person' AND at >= ? ORDER BY at DESC, id DESC LIMIT 5000").bind(from),
      env.VISITS.prepare("SELECT COUNT(*) AS views, COUNT(DISTINCT visitor) AS n FROM events WHERE kind = 'bot' AND at >= ?").bind(from),
      env.VISITS.prepare("SELECT MIN(at) AS at FROM events WHERE kind <> 'preview'"),
    ]);
    const visits = buildVisits((rows.results || []).reverse());
    const pairs = {}, clicks = {};
    visits.forEach((v) => {
      const p = [...v.projects].sort();
      p.forEach((a, i) => p.slice(i + 1).forEach((b) => { const k = `${a}|${b}`; pairs[k] = (pairs[k] || 0) + 1; }));
      new Set(v.steps.map((s) => s.type)).forEach((t) => { if (t !== 'view') clicks[t] = (clicks[t] || 0) + 1; });
    });
    const level = (l) => visits.filter((v) => v.level === l).length;
    return {
      connected: true, at: new Date().toISOString(), since: (first.results[0] || {}).at || null,
      totals: { visits: visits.length, contact: visits.filter((v) => v.contact).length, contacted: level('contacted'), strong: level('strong'), interested: level('interested'), bots: (bots.results[0] || {}).n || 0 },
      clicks, pairs: Object.entries(pairs).map(([k, n]) => ({ a: k.split('|')[0], b: k.split('|')[1], n })).sort((x, y) => y.n - x.n).slice(0, 8),
      visits: visits.reverse().filter((v, i) => i < 40 || v.level !== 'looking').slice(0, 80).map((v) => ({ ...v, steps: v.steps.slice(0, 20) })),
    };
  } catch (err) {
    return { connected: true, error: clip(String(err.message || err), 200) };
  }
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
// The owner's visits are never counted (owner, 2026-12-18): no switch. Every sign-in and every
// panel visit (re)sets the cookie for 400 days, so it never runs out on a device that's used.
// An old "count me" choice (kr_owner_off) from the earlier switch is cleared.
function ownerCookies(url) {
  return [ownerCookie(url, true), cookie(`${OWNER_COOKIE}_off`, '', 0)];
}
function withCookies(res, cookies) {
  const h = new Headers(res.headers);
  cookies.forEach((c) => h.append('set-cookie', c));
  return new Response(res.body, { status: res.status, headers: h });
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
  // Signing in also marks this browser as the owner's, so its visits are never counted.
  return redirect('/', [cookie('panel_session', session, SESSION_DAYS * 86400), clearState, ...ownerCookies(url)]);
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
// drive.file: only the files the panel makes. webmasters: Search Console, to tell Google about new
// pages and check they are indexed (see Google indexing below).
const DRIVE_SCOPE = 'openid email https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/webmasters';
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
  await kvPut(env, 'drive:auth', { v: 1, token: await sealToken(env, tokens.refresh_token), email: allowed, connectedAt: new Date().toISOString(), scopes: clip(tokens.scope, 600) });
  if (String(tokens.scope || '').split(' ').includes(GSC_SCOPE)) await kvPut(env, 'index:pending', { at: new Date(0).toISOString() }); // first check on the next tick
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
    // A project deleted with the panel's Trash button: its Website copy (the panel's copy of the
    // site images, with its details and change history) goes to Drive's trash, and the panel
    // forgets its records. The owner's own PNGs and Editable files folders are never touched.
    const live = new Set(projects.map((p) => clip(p.slug, 60)));
    const trashed = (await kvGet(env, 'work:trashed')) || {};
    let trashedLeft = Object.keys(trashed).length;
    for (const slug of Object.keys(trashed)) {
      if (live.has(slug)) { delete trashed[slug]; continue; } // published again since: nothing to delete
      const copy = find((a) => a.kr_kind === 'sub' && a.kr_slug === slug && a.kr_sub === 'copy');
      if (copy) {
        if (!left(1)) out();
        await trash(copy);
        report.removed += 1;
        report.changes.push(`${slug}: deleted from the site, so its Website copy went to Drive's trash`);
      }
      delete state.history[slug];
      delete state.dirty[slug];
      delete trashed[slug];
    }
    if (trashedLeft !== Object.keys(trashed).length) await kvPut(env, 'work:trashed', trashed);
    for (const f of files.filter((x) => x.appProperties && x.appProperties.kr_kind === 'project' && !live.has(x.appProperties.kr_slug))) {
      const slug = f.appProperties.kr_slug;
      if (!state.history[slug] && !find((a) => a.kr_kind === 'sub' && a.kr_slug === slug && a.kr_sub === 'copy')) continue; // trashed: nothing left to note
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

// ---------- Work: upload, edit and trash projects from the panel ----------
// The site's source of truth stays the repository: data/projects.json plus the images in
// assets/. The panel writes them with a GitHub key (GITHUB_TOKEN, a fine-grained token for this
// one repository with Contents: read and write). Images are prepared in the browser (PNG → WebP
// in five sizes, SEO names, embedded credit) and sent one file at a time (/api/work/blob); a
// change is then saved as one commit on main (/api/work/commit). Publishing on main starts the
// usual pipeline: Cloudflare Pages rebuilds the site, and the Drive copy runs.
const GH_API = `https://api.github.com/repos/${REPO}`;
const WORK_FILE = 'data/projects.json';
const NEW_ASSET = /^assets\/(responsive\/)?[a-z0-9]+(-[a-z0-9]+)*\.webp$/; // what the panel may add
const ANY_ASSET = /^assets\/[A-Za-z0-9._\-/ ]+\.(webp|png|jpe?g|avif|mp4)$/; // what may already be there
const MAX_BLOB = 4 * 1024 * 1024;

function ghError(status, data) {
  const msg = data && data.message ? ` (${clip(data.message, 120)})` : '';
  if (status === 401) return 'GitHub refused the panel\'s key: it may have expired. The Health page says how to make a new one.';
  if (status === 403 || status === 404) return `The panel's GitHub key can't change the repository${msg}.`;
  if (status === 409 || status === 422) return `GitHub refused the change${msg}. Reload the Projects page and try again.`;
  return `GitHub answered ${status}${msg}. Try again in a minute.`;
}
async function gh(env, path, init = {}) {
  const res = await fetch(`${GH_API}${path}`, {
    method: init.method || 'GET',
    headers: { 'user-agent': 'studio-panel', accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', authorization: `Bearer ${String(env.GITHUB_TOKEN).trim()}`, ...(init.body ? { 'content-type': 'application/json' } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
  if (!res.ok) throw Object.assign(new Error(ghError(res.status, data)), { status: res.status });
  return { data, res };
}
function bytesToB64(buf) {
  const bytes = new Uint8Array(buf); let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const b64ToText = (b64) => new TextDecoder().decode(Uint8Array.from(atob(String(b64).replace(/\s/g, '')), (c) => c.charCodeAt(0)));

// The current Work page: the projects, the file's id (to spot changes made elsewhere) and the
// GitHub id of every file in assets/ (so renaming or reordering needs no new upload).
async function workRead(env) {
  if (!env.GITHUB_TOKEN) return { connected: false };
  const ref = (await gh(env, '/git/ref/heads/main')).data;
  const commit = (await gh(env, `/git/commits/${ref.object.sha}`)).data;
  const tree = (await gh(env, `/git/trees/${commit.tree.sha}?recursive=1`)).data;
  const pj = (tree.tree || []).find((x) => x.path === WORK_FILE);
  if (!pj) throw new Error('data/projects.json is missing from the repository.');
  const blob = (await gh(env, `/git/blobs/${pj.sha}`)).data;
  const files = {};
  (tree.tree || []).forEach((x) => { if (x.type === 'blob' && x.path.startsWith('assets/')) files[x.path] = x.sha; });
  const sf = (tree.tree || []).find((x) => x.path === SITE_FILE);
  const site = sf ? JSON.parse(b64ToText((await gh(env, `/git/blobs/${sf.sha}`)).data.content)) : null;
  return { connected: true, commit: ref.object.sha, sha: pj.sha, projects: JSON.parse(b64ToText(blob.content)), files, site, siteSha: sf ? sf.sha : null };
}

async function workBlob(request, env) {
  const path = String(request.headers.get('x-path') || '');
  if (!NEW_ASSET.test(path)) return json({ ok: false, error: 'Only WebP images made by the panel can be added.' }, 400);
  const buf = await request.arrayBuffer();
  const b = new Uint8Array(buf);
  const isWebp = b.length > 12 && String.fromCharCode(...b.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...b.subarray(8, 12)) === 'WEBP';
  if (!isWebp) return json({ ok: false, error: 'That file is not a WebP image.' }, 400);
  if (buf.byteLength > MAX_BLOB) return json({ ok: false, error: 'That image is too large (over 4 MB).' }, 400);
  const out = (await gh(env, '/git/blobs', { method: 'POST', body: { content: bytesToB64(buf), encoding: 'base64' } })).data;
  return json({ ok: true, path, sha: out.sha });
}

// Checks a project list from the panel and keeps only known fields.
const str = (v, n) => clip(String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim(), n);
function cleanProjects(list, exists) {
  if (!Array.isArray(list) || list.length > 200) throw new Error('The project list is not valid.');
  const seen = new Set();
  const asset = (v, what) => {
    const s = String(v || '');
    if (!s.startsWith('/')) throw new Error(`${what}: missing image.`);
    const path = decodeURIComponent(s.slice(1));
    if (!ANY_ASSET.test(path) || path.includes('..')) throw new Error(`${what}: "${clip(s, 80)}" is not a site image.`);
    if (!exists(path)) throw new Error(`${what}: ${clip(path, 80)} isn't in the site files.`);
    return s;
  };
  return list.map((p, i) => {
    const slug = str(p.slug, 60);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) throw new Error(`Project ${i + 1}: the web address name is not valid.`);
    if (seen.has(slug)) throw new Error(`Two projects share the address "${slug}".`);
    seen.add(slug);
    const title = str(p.title, 120);
    if (!title) throw new Error(`Project ${i + 1}: a name is needed.`);
    const url = str(p.clientUrl, 300);
    if (url && !/^https?:\/\/[^\s/$.?#][^\s]*$/i.test(url)) throw new Error(`${title}: the client website must start with https://`);
    const year = str(p.year, 4);
    if (year && !/^\d{4}$/.test(year)) throw new Error(`${title}: the year must be four digits.`);
    const out = { slug, title };
    [['category', 60], ['discipline', 160], ['client', 120]].forEach(([k, n]) => { out[k] = str(p[k], n); });
    if (url) out.clientUrl = url;
    out.year = year;
    out.scope = str(p.scope, 300);
    const kws = (Array.isArray(p.keywords) ? p.keywords : []).map((k) => str(k, 40).replace(/^#/, '')).filter(Boolean);
    if (kws.length > 10) throw new Error(`${title}: at most 10 keywords.`);
    if (kws.length) out.keywords = [...new Set(kws)];
    out.cover = asset(p.cover, `${title} cover`);
    out.coverAlt = str(p.coverAlt, 300);
    [['summary', 400], ['idea', 600], ['overview', 4000], ['seoTitle', 120], ['seoDescription', 320]].forEach(([k, n]) => { out[k] = str(p[k], n); });
    if (p.seoAuto === true) out.seoAuto = true;
    if (p.hidden === true) out.hidden = true; // hidden from the site (Work page, its page, sitemap); kept in the files and Drive
    // In the panel's Trash: off the site like hidden, files kept so it can be restored. ISO date of when it was trashed.
    if (typeof p.trashed === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(p.trashed)) out.trashed = p.trashed; // the panel writes this project's Google text (not hand-written)
    const gallery = Array.isArray(p.gallery) ? p.gallery : [];
    if (gallery.length > 80) throw new Error(`${title}: at most 80 images.`);
    out.gallery = gallery.map((g) => {
      const type = g.type === 'video' ? 'video' : 'image';
      const item = { type, src: asset(g.src, title) };
      if (type === 'video' && g.poster) item.poster = asset(g.poster, `${title} poster`);
      if (g.alt) item.alt = str(g.alt, 300);
      if (g.caption) item.caption = str(g.caption, 200);
      item.layout = ['wide', 'full', 'tall'].includes(g.layout) ? g.layout : 'wide';
      if (g.hidden === true) item.hidden = true;
      return item;
    });
    return out;
  });
}

// Every file a project list uses, with the sizes the site makes from each image.
function usedAssets(projects) {
  const used = new Set();
  const add = (src) => {
    if (!src) return;
    const path = decodeURIComponent(String(src).slice(1));
    used.add(path);
    const m = /^assets\/(.+)\.(webp|png|jpe?g|avif)$/i.exec(path);
    if (m && !m[1].includes('/')) {
      used.add(`assets/${m[1]}-1440.webp`); used.add(`assets/${m[1]}-1920.webp`);
      used.add(`assets/responsive/${m[1]}-480.webp`); used.add(`assets/responsive/${m[1]}-960.webp`);
    }
  };
  projects.forEach((p) => { add(p.cover); (p.gallery || []).forEach((g) => { add(g.src); add(g.poster); }); });
  return used;
}

async function workCommit(request, env) {
  let body;
  try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'bad body' }, 400); }
  const message = str(body.message, 120) || 'Projects updated from the panel';
  const add = body.add && typeof body.add === 'object' ? body.add : {};
  const remove = Array.isArray(body.remove) ? body.remove.map(String) : [];
  if (Object.keys(add).length > 600 || remove.length > 600) return json({ ok: false, error: 'Too many files in one change.' }, 400);
  for (const [path, sha] of Object.entries(add)) {
    if (!(NEW_ASSET.test(path) || ANY_ASSET.test(path)) || path.includes('..') || !/^[0-9a-f]{40}$/.test(String(sha))) return json({ ok: false, error: `Not a site image: ${clip(path, 80)}` }, 400);
  }
  const ref = (await gh(env, '/git/ref/heads/main')).data;
  const head = ref.object.sha;
  const commit = (await gh(env, `/git/commits/${head}`)).data;
  const tree = (await gh(env, `/git/trees/${commit.tree.sha}?recursive=1`)).data;
  const have = new Map((tree.tree || []).filter((x) => x.type === 'blob').map((x) => [x.path, x.sha]));
  if (have.get(WORK_FILE) !== body.base) return json({ ok: false, conflict: true, error: 'The Work page changed somewhere else since you opened it. Reload the Projects page and make your change again.' }, 409);
  let projects;
  try { projects = cleanProjects(body.projects, (path) => have.has(path) || Object.prototype.hasOwnProperty.call(add, path)); } catch (err) { return json({ ok: false, error: err.message }, 400); }
  // A file is only deleted when it is in assets/, really there, and used by no project.
  const used = usedAssets(projects);
  const gone = [...new Set(remove)].filter((p) => p.startsWith('assets/') && !p.includes('..') && have.has(p) && !used.has(p) && !Object.prototype.hasOwnProperty.call(add, p));
  const text = `${JSON.stringify(projects, null, 2)}\n`;
  const pjBlob = (await gh(env, '/git/blobs', { method: 'POST', body: { content: text, encoding: 'utf-8' } })).data;
  const entries = [
    { path: WORK_FILE, mode: '100644', type: 'blob', sha: pjBlob.sha },
    ...Object.entries(add).map(([path, sha]) => ({ path, mode: '100644', type: 'blob', sha })),
    ...gone.map((path) => ({ path, mode: '100644', type: 'blob', sha: null })),
  ];
  const newTree = (await gh(env, '/git/trees', { method: 'POST', body: { base_tree: commit.tree.sha, tree: entries } })).data;
  const made = (await gh(env, '/git/commits', { method: 'POST', body: { message, tree: newTree.sha, parents: [head] } })).data;
  try {
    await gh(env, '/git/refs/heads/main', { method: 'PATCH', body: { sha: made.sha, force: false } });
  } catch (err) {
    if (err.status === 422 || err.status === 409) return json({ ok: false, conflict: true, error: 'The site changed while saving. Reload the Projects page and try again.' }, 409);
    throw err;
  }
  const trashed = str(body.trash, 60);
  if (trashed && env.DRIVE_KV && !projects.some((p) => p.slug === trashed)) {
    const t = (await kvGet(env, 'work:trashed')) || {};
    t[trashed] = new Date().toISOString();
    await kvPut(env, 'work:trashed', t);
    // Deleted forever: the panel forgets its Google check too (Drive sync clears the rest).
    const ix = await kvGet(env, 'index:state');
    if (ix && ix.pages) { Object.keys(ix.pages).filter((u) => u.endsWith(`/projects/${trashed}/`)).forEach((u) => delete ix.pages[u]); await kvPut(env, 'index:state', ix); }
  }
  if (env.DRIVE_KV) {
    await kvPut(env, 'work:last', { at: new Date().toISOString(), message, commit: made.sha });
    await kvPut(env, 'index:pending', { at: new Date().toISOString(), commit: made.sha }); // Google is told in the background
  }
  return json({ ok: true, commit: made.sha, sha: pjBlob.sha, removed: gone.length });
}

// ---- Site text (data/site.json): what Pages CMS's "Site information" used to edit ----
// Homepage Google description, contact email, social links and the Studio page. Only these
// fields are written; anything else in the file is kept as it is. Site rule: no phone numbers.
const SITE_FILE = 'data/site.json';
const PHONE = /\+?\d[\d\s().-]{7,}\d/;
function cleanSite(input, current) {
  const s = input && typeof input === 'object' ? input : {};
  const list = (v, max, what) => { const a = Array.isArray(v) ? v : []; if (a.length > max) throw new Error(`At most ${max} ${what}.`); return a; };
  const out = {};
  out.metaDescription = str(s.metaDescription, 320);
  const email = str(s.email, 120);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('The contact email doesn\'t look like an email address.');
  out.email = email;
  out.socials = list(s.socials, 12, 'social links').map((x) => {
    const label = str(x && x.label, 40), url = str(x && x.url, 300);
    if (!label || !url) throw new Error('Each social link needs a platform name and a web address.');
    if (!/^https:\/\/[^\s"'<>]+$/i.test(url)) throw new Error(`${label}: the web address must start with https://`);
    return { label, url };
  });
  out.aboutHeadline = str(s.aboutHeadline, 300);
  out.aboutIntro = str(s.aboutIntro, 2000);
  out.aboutApproach = str(s.aboutApproach, 2000);
  out.principles = list(s.principles, 8, 'principles').map((x) => str(x, 120)).filter(Boolean);
  out.capabilities = list(s.capabilities, 20, 'disciplines').map((x) => str(x, 80)).filter(Boolean);
  out.experience = list(s.experience, 20, 'experience entries').map((x) => {
    const e = x || {};
    const item = { company: str(e.company, 80), role: str(e.role, 120), period: str(e.period, 40), details: list(e.details, 6, 'lines per experience entry').map((d) => str(d, 400)).filter(Boolean) };
    if (!item.company && !item.role) throw new Error('Each experience entry needs a company or a role.');
    return item;
  });
  // Services page (/services/, 2026-12-18): only checked when the panel sends it (older saves keep the file's own).
  if ('packages' in s) {
    out.servicesHeadline = str(s.servicesHeadline, 200);
    out.servicesIntro = str(s.servicesIntro, 2000);
    out.packagesNote = str(s.packagesNote, 400);
    out.servicesCta = str(s.servicesCta, 400);
    out.packages = list(s.packages, 6, 'packages').map((x) => {
      const p = x || {};
      const name = str(p.name, 60), price = Number(p.price);
      if (!name) throw new Error('Each package needs a name.');
      if (!Number.isFinite(price) || price < 1 || price > 1000000 || Math.round(price) !== price) throw new Error(`${name}: the price must be a whole number of dollars, like 1500.`);
      return { name, price, time: str(p.time, 40), summary: str(p.summary, 300), ...(str(p.bestFor, 120) ? { bestFor: str(p.bestFor, 120) } : {}), includes: list(p.includes, 12, 'lines per package').map((d) => str(d, 200)).filter(Boolean), ...(p.featured === true ? { featured: true } : {}) };
    });
    // One recommended package at most (the raised card on /services/, 2026-12-19): the first ticked one wins.
    let seenFeatured = false;
    out.packages.forEach((p) => { if (p.featured) { if (seenFeatured) delete p.featured; seenFeatured = true; } });
    if (!out.packages.length) throw new Error('The Services page needs at least one package.');
    out.process = list(s.process, 10, 'process steps').map((x) => str(x, 200)).filter(Boolean);
    out.terms = list(s.terms, 10, '"Good to know" lines').map((x) => str(x, 200)).filter(Boolean);
    out.testimonials = list(s.testimonials, 12, 'client quotes').map((x) => {
      const t = x || {};
      const item = { quote: str(t.quote, 800), name: str(t.name, 80), detail: str(t.detail, 120), ...(str(t.project, 80) ? { project: str(t.project, 80) } : {}) };
      if (!item.quote || !item.name) throw new Error('Each client quote needs the words and the client\'s name.');
      return item;
    });
    out.faq = list(s.faq, 15, 'questions').map((x) => {
      const f = x || {};
      const item = { q: str(f.q, 200), a: str(f.a, 1000) };
      if (!item.q || !item.a) throw new Error('Each question needs an answer.');
      return item;
    });
  }
  const all = JSON.stringify(out);
  if (PHONE.test(all.replace(/\d{4}\s*[–-]\s*\d{4}/g, ''))) throw new Error('A phone number can\'t go on the site (site rule). Take it out and save again.');
  // Keep every other field, in the file's own order.
  const merged = {};
  Object.keys(current || {}).forEach((k) => { merged[k] = Object.prototype.hasOwnProperty.call(out, k) ? out[k] : current[k]; });
  Object.keys(out).forEach((k) => { if (!(k in merged)) merged[k] = out[k]; });
  return merged;
}
async function workSite(request, env) {
  let body;
  try { body = await request.json(); } catch (e) { return json({ ok: false, error: 'bad body' }, 400); }
  const ref = (await gh(env, '/git/ref/heads/main')).data;
  const head = ref.object.sha;
  const commit = (await gh(env, `/git/commits/${head}`)).data;
  const tree = (await gh(env, `/git/trees/${commit.tree.sha}?recursive=1`)).data;
  const cur = (tree.tree || []).find((x) => x.path === SITE_FILE);
  if (!cur || cur.sha !== body.base) return json({ ok: false, conflict: true, error: 'The site text changed somewhere else since you opened it. Reload the page and make your change again.' }, 409);
  const current = JSON.parse(b64ToText((await gh(env, `/git/blobs/${cur.sha}`)).data.content));
  let site;
  try { site = cleanSite(body.site, current); } catch (err) { return json({ ok: false, error: err.message }, 400); }
  const changed = Object.keys(site).filter((k) => JSON.stringify(site[k]) !== JSON.stringify(current[k]));
  if (!changed.length) return json({ ok: true, unchanged: true, sha: cur.sha });
  const blob = (await gh(env, '/git/blobs', { method: 'POST', body: { content: `${JSON.stringify(site, null, 2)}\n`, encoding: 'utf-8' } })).data;
  const newTree = (await gh(env, '/git/trees', { method: 'POST', body: { base_tree: commit.tree.sha, tree: [{ path: SITE_FILE, mode: '100644', type: 'blob', sha: blob.sha }] } })).data;
  const NAMES = { metaDescription: 'homepage description', email: 'contact email', socials: 'social links', aboutHeadline: 'Studio statement', aboutIntro: 'Studio introduction', aboutApproach: 'Studio approach', principles: 'principles', capabilities: 'disciplines', experience: 'experience',
    servicesHeadline: 'Services headline', servicesIntro: 'Services introduction', packages: 'packages and prices', packagesNote: 'packages note', process: 'process', terms: 'good to know', servicesCta: 'Services contact line', testimonials: 'client quotes', faq: 'questions' };
  const message = `Updated site text: ${changed.map((k) => NAMES[k] || k).join(', ')} (from the panel)`;
  const made = (await gh(env, '/git/commits', { method: 'POST', body: { message, tree: newTree.sha, parents: [head] } })).data;
  try { await gh(env, '/git/refs/heads/main', { method: 'PATCH', body: { sha: made.sha, force: false } }); } catch (err) {
    if (err.status === 422 || err.status === 409) return json({ ok: false, conflict: true, error: 'The site changed while saving. Reload the page and try again.' }, 409);
    throw err;
  }
  if (env.DRIVE_KV) {
    await kvPut(env, 'work:last', { at: new Date().toISOString(), message, commit: made.sha });
    await kvPut(env, 'index:pending', { at: new Date().toISOString(), commit: made.sha });
  }
  return json({ ok: true, commit: made.sha, sha: blob.sha, changed });
}

// After a publish: has the site finished rebuilding, and does the project page open?
// Reads the Cloudflare Pages check run of that commit, then asks the site for the page.
async function workBuild(url, env) {
  const sha = String(url.searchParams.get('commit') || '');
  const slug = String(url.searchParams.get('slug') || '');
  if (!/^[0-9a-f]{40}$/.test(sha) || (slug && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug))) return json({ error: 'bad request' }, 400);
  const runs = (await gh(env, `/commits/${sha}/check-runs`)).data.check_runs || [];
  const run = runs.find((r) => /^Cloudflare Pages/i.test(r.name));
  let state = !run ? 'waiting' : run.status !== 'completed' ? 'building' : run.conclusion === 'success' ? 'built' : run.conclusion === 'skipped' || run.conclusion === 'cancelled' ? 'waiting' : 'failed';
  let live = null;
  if (slug && state !== 'failed') {
    const r = await fetch(`${SITE}/projects/${slug}/?panel=${Date.now()}`, { headers: { 'user-agent': 'studio-panel' }, cf: { cacheTtl: 0 } });
    live = r.status === 200;
  }
  return json({ state, live });
}

// ---------- Image descriptions: Cloudflare Workers AI reads each image ----------
// The editor sends a small JPEG (about 560px); the model writes one plain sentence about what is
// visible. The project name is added in front by the editor when it saves (alt = "Title: description").
// Mistral Small 3.1 (Apache 2.0, no licence step). Free daily allowance: 10,000 Neurons, about
// 150+ images a day; past that Cloudflare refuses until 00:00 UTC (the Free plan is never charged).
const DESCRIBE_MODEL = '@cf/mistralai/mistral-small-3.1-24b-instruct';
const DESCRIBE_MAX = 700 * 1024;
const DESCRIBE_PROMPT = 'You write alt text for images in a brand designer\'s portfolio. Describe only what is visible: '
  + 'the item (for example business card, packaging, shopping bag, signage, logo, poster, website on a laptop), its materials, colours and setting. '
  + 'Reply with one plain sentence of 6 to 16 words and nothing else, no full stop at the end. '
  + 'Do not start with "An image of", "A photo of", "This image" or similar. '
  + 'Do not guess names, brands or words you cannot read clearly. Use words a person would type into a search.';
function cleanDescription(text) {
  let s = String(text || '').replace(/\s+/g, ' ').trim();
  s = s.split(/(?<=[.!?])\s/)[0];                                  // first sentence only
  s = s.replace(/^["'“”‘’\s]+|["'“”‘’\s]+$/g, '')
    .replace(/^(alt text|description)\s*:\s*/i, '')
    .replace(/^(this|the)\s+(image|photo|picture)\s+(shows|features|depicts|displays)\s+/i, '')
    .replace(/^(an?\s+)?(image|photo|picture|photograph)\s+(of|showing)\s+/i, '')
    .replace(/[.。]+$/, '').trim();
  if (!s) return '';
  s = s.charAt(0).toUpperCase() + s.slice(1);
  return s.length > 150 ? s.slice(0, 150).replace(/\s+\S*$/, '') : s;
}
async function workDescribe(request, env) {
  if (!env.AI) return json({ ok: false, error: 'Image descriptions are not set up.' }, 503);
  const type = (request.headers.get('content-type') || '').split(';')[0].trim();
  if (!/^image\/(jpeg|png|webp)$/.test(type)) return json({ ok: false, error: 'Send a JPEG, PNG or WebP image.' }, 400);
  const buf = await request.arrayBuffer();
  if (!buf.byteLength || buf.byteLength > DESCRIBE_MAX) return json({ ok: false, error: 'The image is too large to describe (send a small copy).' }, 413);
  let context = '';
  try { context = clip(decodeURIComponent(request.headers.get('x-context') || ''), 160); } catch (e) { context = ''; }
  const content = [];
  if (context) content.push({ type: 'text', text: `For context only (do not repeat it): this image is from the project "${context}".` });
  content.push({ type: 'image_url', image_url: { url: `data:${type};base64,${bytesToB64(buf)}` } });
  let out;
  try {
    out = await env.AI.run(DESCRIBE_MODEL, { messages: [{ role: 'system', content: DESCRIBE_PROMPT }, { role: 'user', content }], max_tokens: 60, temperature: 0.2 });
  } catch (err) {
    const msg = String(err.message || err);
    if (/neuron|allocation|daily|quota|4006/i.test(msg)) return json({ ok: false, limit: true, error: 'Today\'s free allowance for image descriptions is used up. It resets at 05:30 Sri Lanka time; you can type descriptions yourself meanwhile.' }, 429);
    return json({ ok: false, error: `Cloudflare couldn't read the image: ${clip(msg, 160)}` }, 502);
  }
  const description = cleanDescription(out && (out.response || (out.choices && out.choices[0] && out.choices[0].message && out.choices[0].message.content)));
  if (!description) return json({ ok: false, error: 'Cloudflare returned no description. Try again, or type one.' }, 502);
  return json({ ok: true, description });
}
// An image already on the site, served from the panel's own address so the editor can read its pixels.
async function workImage(url) {
  const src = url.searchParams.get('src') || '';
  if (!/^\/assets\/[\w.\-]+\.(webp|jpe?g|png|avif)$/i.test(src)) return json({ ok: false, error: 'Not a site image.' }, 400);
  const res = await fetch(SITE + src, { cf: { cacheTtl: 300 } });
  if (!res.ok) return json({ ok: false, error: `The site answered ${res.status}.` }, 502);
  return new Response(res.body, { headers: { 'content-type': res.headers.get('content-type') || 'image/webp', 'cache-control': 'private, max-age=300' } });
}

async function workRoute(request, url, env) {
  // Reading images doesn't need GitHub.
  if (url.pathname === '/api/work/describe' && request.method === 'POST') {
    if (request.headers.get('x-panel') !== '1') return json({ ok: false, error: 'not allowed' }, 403);
    return workDescribe(request, env);
  }
  if (url.pathname === '/api/work/image' && request.method === 'GET') return workImage(url);
  if (!env.GITHUB_TOKEN) return json({ connected: false, error: 'The panel has no GitHub key yet.' }, url.pathname === '/api/work' ? 200 : 503);
  // Changes need the panel's own header: another site can't send it (no CORS here).
  if (request.method === 'POST' && request.headers.get('x-panel') !== '1') return json({ ok: false, error: 'not allowed' }, 403);
  try {
    if (url.pathname === '/api/work' && request.method === 'GET') return json(await workRead(env));
    if (url.pathname === '/api/work/build' && request.method === 'GET') return await workBuild(url, env);
    if (url.pathname === '/api/work/blob' && request.method === 'POST') return await workBlob(request, env);
    if (url.pathname === '/api/work/commit' && request.method === 'POST') return await workCommit(request, env);
    if (url.pathname === '/api/work/site' && request.method === 'POST') return await workSite(request, env);
  } catch (err) {
    return json({ ok: false, error: clip(String(err.message || err), 240) }, 502);
  }
  return json({ error: 'not found' }, 404);
}

// ---------- Google indexing: quiet, in the background ----------
// After a publish, Google Search Console is told the sitemap changed (it lists every project page
// and its images). Once a day the panel asks Search Console whether each page is indexed. Nothing
// is shown unless something is wrong: the Health page reads the result (group "Google").
// Uses the same Google connection as Drive sync, with Search Console allowed (GSC_SCOPE).
// Google has no "index this page now" button for ordinary pages (its Indexing API is only for job
// posts and live streams), so the sitemap plus a daily check is the real, allowed route.
const GSC_SCOPE = 'https://www.googleapis.com/auth/webmasters';
const SITEMAP_URL = 'https://brandsbykasun.com/sitemap.xml';
const INDEX_WAIT_MS = 5 * 60 * 1000;      // let the site finish rebuilding before telling Google
const INDEX_NEW_DAYS = 14;                // a new page usually takes up to two weeks
const hasGsc = (auth) => !!auth && String(auth.scopes || '').split(' ').includes(GSC_SCOPE);

function gscError(status, body) {
  const m = body && body.error && body.error.message ? clip(body.error.message, 140) : '';
  if (status === 403 && /has not been used|disabled/i.test(m)) return 'The Search Console API is turned off in Google Cloud.';
  if (status === 403) return `Search Console refused the panel${m ? ` (${m})` : ''}.`;
  if (status === 401) return 'Google ended the connection. Connect Google again on the Drive sync page.';
  return `Search Console answered ${status}${m ? `: ${m}` : ''}.`;
}

// One background round. submit: tell Google about the sitemap. inspect: check each page.
async function indexRun(env, { submit = false, inspect = false } = {}) {
  const state = (await kvGet(env, 'index:state')) || { pages: {} };
  state.pages = state.pages || {};
  const auth = await kvGet(env, 'drive:auth');
  const now = new Date().toISOString();
  if (!hasGsc(auth) || auth.broken) { state.connected = false; state.at = now; await kvPut(env, 'index:state', state); return state; }
  state.connected = true;
  const run = { used: 0, budget: 40 };
  try {
    const token = await accessToken(env, auth, run);
    const g = async (u, init = {}) => {
      run.used += 1;
      const r = await fetch(u, { method: init.method || 'GET', headers: { authorization: `Bearer ${token}`, ...(init.body ? { 'content-type': 'application/json' } : {}) }, body: init.body ? JSON.stringify(init.body) : undefined });
      const b = r.status === 204 ? {} : await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error(gscError(r.status, b)), { status: r.status });
      return b;
    };
    if (!state.site) {
      const sites = await g('https://www.googleapis.com/webmasters/v3/sites');
      const list = (sites.siteEntry || []).filter((s) => s.permissionLevel !== 'siteUnverifiedUser').map((s) => s.siteUrl);
      state.site = list.find((s) => s === `sc-domain:${SITE_HOST}`) || list.find((s) => s === `${SITE}/`) || null;
      if (!state.site) throw new Error(`${SITE_HOST} isn't in this Google account's Search Console.`);
    }
    const site = encodeURIComponent(state.site), feed = encodeURIComponent(SITEMAP_URL);
    if (submit) { await g(`https://www.googleapis.com/webmasters/v3/sites/${site}/sitemaps/${feed}`, { method: 'PUT' }); state.submittedAt = now; }
    if (submit || inspect) {
      const sm = await g(`https://www.googleapis.com/webmasters/v3/sites/${site}/sitemaps/${feed}`);
      state.sitemap = { errors: Number(sm.errors || 0), warnings: Number(sm.warnings || 0), lastDownloaded: sm.lastDownloaded || null, pending: !!sm.isPending };
    }
    if (inspect) {
      run.used += 1;
      const pj = await fetch(`https://raw.githubusercontent.com/${REPO}/main/data/projects.json`, { headers: { 'user-agent': 'studio-panel' } });
      const projects = pj.ok ? (await pj.json()).filter((p) => p && p.slug && !p.hidden && !p.trashed) : []; // hidden or trashed projects have no page
      const urls = [`${SITE}/`, `${SITE}/work/`, `${SITE}/services/`, `${SITE}/about/`, `${SITE}/contact/`, ...projects.reverse().slice(0, 10).map((p) => `${SITE}/projects/${p.slug}/`)];
      const pages = {};
      for (const u of urls) {
        const before = state.pages[u] || {};
        const page = { firstSeen: before.firstSeen || now };
        try {
          const res = await g('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', { method: 'POST', body: { inspectionUrl: u, siteUrl: state.site } });
          const s = (res.inspectionResult && res.inspectionResult.indexStatusResult) || {};
          Object.assign(page, { verdict: s.verdict || 'VERDICT_UNSPECIFIED', coverage: clip(s.coverageState || '', 120), lastCrawl: s.lastCrawlTime || null, fetch: s.pageFetchState || '', robots: s.robotsTxtState || '', checkedAt: now });
        } catch (err) { Object.assign(page, before, { error: clip(err.message, 160), checkedAt: now }); }
        pages[u] = page;
      }
      state.pages = pages; // pages no longer on the site drop out
      state.inspectedAt = now;
    }
    delete state.error;
  } catch (err) {
    state.error = clip(String(err.message || err), 200);
    if (err.status === 401 || err.reconnect) state.reconnect = true;
  }
  state.at = now;
  await kvPut(env, 'index:state', state);
  return state;
}

// ---- SEO opportunities: Search Console rows → decisions (panel page "Google search") ----
// Compares the last 28 days with the 28 before. Every list has a minimum, so two or three impressions never
// become "advice". Searches for the owner's or a project's own name are marked, not counted as opportunities.
const SEO_MIN = { lowClicks: 20, losing: 10, advice: 3 };
const SEO_COMMON = new Set('a an and the for in of to on with by my your best top near me brand brands branding identity logo logos design designer designers designs designing graphic visual studio agency freelance freelancer portfolio creative hire service services website web art director direction'.split(' '));
const seoWords = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
const seoPath = (u) => { try { return new URL(u).pathname; } catch (e) { return String(u || ''); } };
function seoOpportunities({ now = [], prev = [], pagesNow = [], pagesPrev = [], projects = [] }) {
  const r1 = (n) => Math.round(n * 10) / 10;
  const info = projects.map((p) => ({ slug: p.slug, title: p.title || p.slug, name: seoWords(p.title || p.slug), words: new Set(seoWords([p.title, p.discipline, p.scope, p.summary, p.overview, p.seoTitle, p.seoDescription, (p.keywords || []).join(' ')].join(' '))) }));
  const group = (rows) => {
    const m = new Map();
    rows.forEach((r) => {
      const [query, page] = r.keys || [];
      if (!query) return;
      const i = Number(r.impressions || 0), q = m.get(query) || { query, clicks: 0, impressions: 0, sum: 0, pages: [] };
      q.clicks += Number(r.clicks || 0); q.impressions += i; q.sum += Number(r.position || 0) * i;
      q.pages.push({ path: page ? seoPath(page) : '', impressions: i });
      m.set(query, q);
    });
    return m;
  };
  const before = group(prev);
  const kindOf = (query) => {
    const w = seoWords(query);
    if (/kasun|ranawake|brands\s*by/i.test(query)) return 'you';
    return info.some((p) => p.name.length && (p.name.every((x) => w.includes(x)) || (w.length === 1 && w[0] === p.name[0]))) ? 'project' : 'search';
  };
  const queries = [...group(now).values()].map((q) => {
    const position = r1(q.impressions ? q.sum / q.impressions : 0);
    const old = before.get(q.query);
    return { query: clip(q.query, 120), clicks: q.clicks, impressions: q.impressions, position, before: old ? old.impressions : 0,
      page: q.pages.sort((a, b) => b.impressions - a.impressions)[0].path, kind: kindOf(q.query),
      status: position <= 10 ? 'first' : position <= 20 ? 'near' : 'far', isNew: !old };
  }).sort((a, b) => (a.kind === 'search' ? 0 : 1) - (b.kind === 'search' ? 0 : 1) || b.impressions - a.impressions);

  const toPage = (r) => ({ path: seoPath((r.keys || [])[0]), clicks: Number(r.clicks || 0), impressions: Number(r.impressions || 0), position: r1(Number(r.position || 0)) });
  const now2 = pagesNow.map(toPage), old2 = pagesPrev.map(toPage);
  const lowClicks = now2.filter((p) => p.impressions >= SEO_MIN.lowClicks && p.clicks / p.impressions < 0.02)
    .sort((a, b) => b.impressions - a.impressions).slice(0, 6).map((p) => ({ ...p, reason: p.position <= 10 ? 'title' : 'ranking' }));
  const losing = old2.map((o) => ({ path: o.path, before: o.impressions, impressions: (now2.find((p) => p.path === o.path) || { impressions: 0 }).impressions }))
    .filter((p) => p.before >= SEO_MIN.losing && p.impressions <= p.before * 0.7).sort((a, b) => (b.before - b.impressions) - (a.before - a.impressions)).slice(0, 6);

  // Which page to improve, and for which search: the page Google already shows, or the project that fits the words.
  const advice = [];
  const taken = new Set();
  queries.filter((q) => q.kind === 'search' && q.impressions >= SEO_MIN.advice && q.position > 3 && q.position <= 40)
    .map((q) => ({ q, score: q.impressions * (q.status === 'near' ? 1 : q.status === 'first' ? 0.6 : 0.4) })).sort((a, b) => b.score - a.score)
    .forEach(({ q }) => {
      if (advice.length >= 3) return;
      const topic = seoWords(q.query).filter((w) => !SEO_COMMON.has(w) && w.length > 2);
      let project = info.find((p) => `/projects/${p.slug}/` === q.page);
      const shown = !!project;
      if (!project && topic.length) project = info.map((p) => ({ p, n: topic.filter((w) => p.words.has(w)).length })).filter((x) => x.n).sort((a, b) => b.n - a.n).map((x) => x.p)[0];
      const key = project ? project.slug : q.page;
      if (taken.has(key)) return;
      taken.add(key);
      advice.push({ type: 'search', query: q.query, position: q.position, impressions: q.impressions, status: q.status, page: q.page, project: project ? project.slug : '', shown, missing: project ? seoWords(q.query).filter((w) => w.length > 2 && !['for', 'the', 'and', 'near', 'best', 'top'].includes(w) && !project.words.has(w)) : [] });
    });
  lowClicks.filter((p) => p.reason === 'title').forEach((p) => { const s = projectSlug(p.path); if (advice.length < 4 && s && !taken.has(s)) { taken.add(s); advice.push({ type: 'clicks', page: p.path, project: s, impressions: p.impressions, clicks: p.clicks, position: p.position }); } });
  losing.forEach((p) => { const s = projectSlug(p.path); if (advice.length < 4 && s && !taken.has(s)) { taken.add(s); advice.push({ type: 'losing', page: p.path, project: s, before: p.before, impressions: p.impressions }); } });
  return { queries: queries.slice(0, 40), lowClicks, losing, advice, min: SEO_MIN };
}

// Google search figures for the Dashboard (Search Console "Performance"): the last 28 days that
// Google has data for (it runs about 2 days behind). Kept 6 hours in KV `index:search`.
async function searchStats(env, force = false) {
  if (!env.DRIVE_KV) return { connected: false };
  const cached = await kvGet(env, 'index:search');
  if (cached && 'seo' in cached && !force && Date.now() - Date.parse(cached.at) < 6 * 3600000) return cached;
  const auth = await kvGet(env, 'drive:auth');
  if (!hasGsc(auth) || auth.broken) return { connected: false };
  const run = { used: 0, budget: 10 };
  try {
    const token = await accessToken(env, auth, run);
    const g = async (u, body) => {
      run.used += 1;
      const r = await fetch(u, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(gscError(r.status, b));
      return b;
    };
    const state = (await kvGet(env, 'index:state')) || {};
    let site = state.site;
    if (!site) {
      const list = ((await g('https://www.googleapis.com/webmasters/v3/sites')).siteEntry || []).filter((s) => s.permissionLevel !== 'siteUnverifiedUser').map((s) => s.siteUrl);
      site = list.find((s) => s === `sc-domain:${SITE_HOST}`) || list.find((s) => s === `${SITE}/`);
      if (!site) throw new Error(`${SITE_HOST} isn't in this Google account's Search Console.`);
    }
    const day = (ms) => new Date(ms).toISOString().slice(0, 10);
    const endDate = day(Date.now() - 2 * 864e5), startDate = day(Date.now() - 29 * 864e5);
    const url = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`;
    const [tot, qs, ps] = [await g(url, { startDate, endDate }), await g(url, { startDate, endDate, dimensions: ['query'], rowLimit: 8 }), await g(url, { startDate, endDate, dimensions: ['page'], rowLimit: 5 })];
    const t = (tot.rows || [])[0] || {};
    // The opportunities are extra: if Google refuses this part, the figures above still show.
    let seo = null;
    try {
      const prevTo = day(Date.now() - 30 * 864e5), prevFrom = day(Date.now() - 57 * 864e5);
      const q = async (from, to, dimensions) => (await g(url, { startDate: from, endDate: to, dimensions, rowLimit: 500 })).rows || [];
      const pj = await fetch(`https://raw.githubusercontent.com/${REPO}/main/data/projects.json`, { headers: { 'user-agent': 'studio-panel' } });
      const projects = pj.ok ? (await pj.json()).filter((p) => p && p.slug && !p.hidden && !p.trashed) : [];
      seo = seoOpportunities({ now: await q(startDate, endDate, ['query', 'page']), prev: await q(prevFrom, prevTo, ['query', 'page']), pagesNow: await q(startDate, endDate, ['page']), pagesPrev: await q(prevFrom, prevTo, ['page']), projects });
    } catch (err) { seo = { error: clip(String(err.message || err), 200) }; }
    const row = (r) => ({ key: clip((r.keys || [])[0], 160), clicks: Number(r.clicks || 0), impressions: Number(r.impressions || 0), position: Math.round(Number(r.position || 0) * 10) / 10 });
    const out = {
      connected: true, at: new Date().toISOString(), from: startDate, to: endDate,
      totals: { clicks: Number(t.clicks || 0), impressions: Number(t.impressions || 0), ctr: Number(t.ctr || 0), position: Math.round(Number(t.position || 0) * 10) / 10 },
      queries: (qs.rows || []).map(row), pages: (ps.rows || []).map(row), seo,
    };
    await kvPut(env, 'index:search', out);
    return out;
  } catch (err) {
    return { connected: true, error: clip(String(err.message || err), 200), ...(cached ? { stale: cached } : {}) };
  }
}

// ---- Email alerts: a real problem on Health is emailed once (through Cloudflare Email Routing) ----
// Only "problem" checks, only when new: a problem that stays is not sent again; if it clears and
// comes back, it is. To the panel's own account (ALLOWED_EMAIL, a verified Email Routing address).
async function sendAlert(env, subject, text) {
  if (!env.ALERT_EMAIL || !env.ALLOWED_EMAIL) return false;
  // Email Service's structured send; free plan: only to verified destination addresses (the owner's Gmail).
  await env.ALERT_EMAIL.send({ to: String(env.ALLOWED_EMAIL).trim(), from: 'panel@brandsbykasun.com', subject, text });
  return true;
}
async function alertNewProblems(env, run) {
  if (!env.DRIVE_KV) return;
  const problems = run.checks.filter((c) => c.status === 'error');
  const prev = (await kvGet(env, 'alert:sent')) || {};
  const fresh = problems.filter((c) => !prev[c.id]);
  const next = {};
  problems.forEach((c) => { next[c.id] = prev[c.id] || run.at; });
  if (fresh.length && env.ALERT_EMAIL) {
    const lines = fresh.map((c) => `• ${c.name} (${c.group})\n  ${c.detail}\n  Where: ${c.source}${c.fix ? `\n  Fix: ${c.fix}` : ''}`).join('\n\n');
    const text = `The Studio panel found ${fresh.length === 1 ? 'a new problem' : `${fresh.length} new problems`}:\n\n${lines}\n\nAll checks: https://admin.brandsbykasun.com/#health\n\nYou get one email per new problem. It isn't sent again while the problem stays.`;
    try { await sendAlert(env, `Studio panel: ${fresh.length === 1 ? 'a problem needs you' : `${fresh.length} problems need you`}`, text); await env.DRIVE_KV.delete('alert:error'); }
    catch (err) { await kvPut(env, 'alert:error', { at: run.at, error: clip(String(err.message || err), 200) }); fresh.forEach((c) => { delete next[c.id]; }); }
  }
  await kvPut(env, 'alert:sent', next);
}

// The hourly tick: after a publish (5 minutes on), tell Google; once a day, check every page.
async function indexTick(env, when = new Date()) {
  if (!env.DRIVE_KV) return null;
  const pending = await kvGet(env, 'index:pending');
  const submit = !!pending && when.getTime() - Date.parse(pending.at) >= INDEX_WAIT_MS;
  const inspect = when.getUTCHours() === 1;
  if (!submit && !inspect) return null;
  const state = await indexRun(env, { submit, inspect });
  if (submit && !state.error) await env.DRIVE_KV.delete('index:pending');
  return state;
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
    projects = pr.ok ? (await pr.json()).filter((p) => p && p.slug && !p.hidden && !p.trashed).slice(-10) : []; // hidden or trashed projects have no page to check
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
  const pages = [['/work/', 'Work page'], ['/services/', 'Services page'], ['/about/', 'Studio page'], ['/contact/', 'Contact page']].concat(projects.map((p) => [`/projects/${p.slug}/`, `Project: ${p.title}`]));
  const pageResults = await Promise.all(pages.map(([path]) => timed(`https://${SITE_HOST}${path}`, { method: 'HEAD' })));
  pages.forEach(([path, name], i) => {
    const { r, err, ms } = pageResults[i];
    const st = err ? 'error' : r.status === 200 ? 'ok' : 'error';
    add(W, `page:${path}`, `${name} loads`, `brandsbykasun.com${path}`, st, err || `${r.status} in ${ms} ms`, st === 'ok' ? '' : 'Check this page in the latest site build (Cloudflare Pages deployments), or that the project exists in data/projects.json.');
  });
  const covers = projects.map((p) => p.cover).filter(Boolean);
  const coverResults = await Promise.all(covers.map((c) => timed(`https://${SITE_HOST}${c}`, { method: 'HEAD' })));
  const brokenCovers = covers.filter((c, i) => coverResults[i].err || coverResults[i].r.status !== 200);
  add(W, 'covers', 'Project cover images load', 'brandsbykasun.com/assets (from GitHub assets/)', covers.length ? (brokenCovers.length ? 'error' : 'ok') : 'info',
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
  const www = await timed(`https://www.${SITE_HOST}/about/`);
  const wwwOk = !www.err && www.r.status === 301 && (www.r.headers.get('location') || '').startsWith(`https://${SITE_HOST}/about/`);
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
  // The panel's own GitHub key (uploads, edits and trash on the Projects page).
  const keyWhere = 'Cloudflare → studio-panel → Settings → Variables and secrets → GITHUB_TOKEN';
  if (!env.GITHUB_TOKEN) add(G, 'ghkey', 'Panel can publish projects (GitHub key)', keyWhere, 'info', 'No key yet, so projects can\'t be uploaded from the panel.', 'Make a fine-grained GitHub token for this repository (Contents: read and write) and add it as GITHUB_TOKEN.');
  else {
    try {
      const r = await fetch(GH_API, { headers: { 'user-agent': 'studio-panel', accept: 'application/vnd.github+json', authorization: `Bearer ${String(env.GITHUB_TOKEN).trim()}` } });
      const exp = r.headers.get('github-authentication-token-expiration');
      const days = exp ? Math.floor((Date.parse(exp.replace(' UTC', 'Z').replace(' ', 'T')) - Date.now()) / 864e5) : null;
      if (!r.ok) add(G, 'ghkey', 'Panel can publish projects (GitHub key)', keyWhere, 'error', r.status === 401 ? 'GitHub refused the key: it has expired or was deleted.' : `GitHub answered ${r.status}.`, 'Make a new fine-grained token (this repository, Contents: read and write) and replace GITHUB_TOKEN.');
      else add(G, 'ghkey', 'Panel can publish projects (GitHub key)', keyWhere, days !== null && days < 14 ? 'warn' : 'ok', days === null ? 'Working (no end date)' : `Working · ends in ${days} day${days === 1 ? '' : 's'}`, days !== null && days < 14 ? 'Make a new key before it ends and replace GITHUB_TOKEN, or uploads stop.' : '');
    } catch (err) { add(G, 'ghkey', 'Panel can publish projects (GitHub key)', keyWhere, 'info', `Couldn't check: ${clip(String(err.message || err), 120)}`, ''); }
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
  if (env.VISITS) {
    try { await env.VISITS.prepare('SELECT 1 AS ok FROM events LIMIT 1').first(); add(C, 'visits', 'Visitor records reachable', 'Cloudflare → Storage & databases → D1 → studio-panel-visits', 'ok', 'Bound as VISITS'); }
    catch (err) { add(C, 'visits', 'Visitor records reachable', 'Cloudflare → Storage & databases → D1 → studio-panel-visits', 'error', clip(String(err.message || err), 160), 'Open the database in Cloudflare and check that its tables are there.'); }
  }
  // The contact form: saved in the panel, then emailed. A later success clears an older error.
  if (env.DRIVE_KV) {
    const [ee, el, me] = await Promise.all([kvGet(env, 'enquiry:error'), kvGet(env, 'enquiry:last'), kvGet(env, 'message:error')]);
    const mailBad = ee && (!el || ee.at > el.at), saveBad = me && (!el || me.at > el.at);
    add(C, 'enquiries', 'Enquiries are saved and emailed to you', 'Panel → Messages, and Cloudflare → Email → Email Routing', saveBad || mailBad ? 'error' : 'ok',
      saveBad ? `The last enquiry couldn't be saved here: ${me.error}` : mailBad ? `The last enquiry couldn't be emailed (it is on the Messages page): ${ee.error}` : el ? `Last one ${String(el.at).slice(0, 10)}` : 'None sent yet',
      saveBad ? 'Check the studio-panel-visits database in Cloudflare.' : mailBad ? 'Read it on the Messages page, then check that Email Routing is on and your Gmail address is a verified destination.' : '');
  }

  // ---- Drive sync ----
  // Email alerts for new problems (Cloudflare Email Routing, binding ALERT_EMAIL).
  if (env.DRIVE_KV) {
    const ae = await kvGet(env, 'alert:error');
    add(C, 'alerts', 'Problems are emailed to you', 'Cloudflare → Email → Email Routing (Worker binding ALERT_EMAIL)', !env.ALERT_EMAIL ? 'info' : ae ? 'warn' : 'ok', !env.ALERT_EMAIL ? 'Not set up: problems only show here.' : ae ? `The last alert couldn't be sent: ${ae.error}` : 'On: a new problem is emailed to you once', ae ? 'Check that Email Routing is on and your Gmail address is a verified destination.' : '');
  }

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

  // ---- Google: is the site being indexed? (the background check's last result; no extra requests) ----
  const GG = 'Google';
  if (env.DRIVE_KV) {
    const [ix, gauth] = await Promise.all([kvGet(env, 'index:state'), kvGet(env, 'drive:auth')]);
    const conn = 'Panel → Drive sync → Connect Google again (allow Search Console)';
    if (!hasGsc(gauth)) add(GG, 'gsc', 'Search Console connected', conn, 'info', 'Not connected yet. Google still finds new pages through the sitemap, but the panel can\'t tell if one fails.', 'Open Drive sync and connect Google again, allowing Search Console.');
    else if (!ix || !ix.at) add(GG, 'gsc', 'Search Console connected', 'Google Search Console', 'info', 'Connected. The first check runs within the hour.', '');
    else {
      const fix = ix.reconnect ? 'Open Drive sync and connect Google again.' : /turned off in Google Cloud/.test(ix.error || '') ? 'Google Cloud → APIs & Services → Library → Google Search Console API → Enable.' : 'Usually temporary; it tries again every hour.';
      add(GG, 'gsc', 'Search Console connected', 'Google Search Console', ix.error ? 'warn' : 'ok', ix.error || `${ix.site} · checked ${historyStamp(ix.at)}`, ix.error ? fix : '');
      if (ix.sitemap) {
        const sm = ix.sitemap;
        add(GG, 'gscsitemap', 'Google reads the sitemap', 'Google Search Console → Sitemaps', sm.errors ? 'error' : sm.warnings ? 'warn' : 'ok', `${sm.errors} errors, ${sm.warnings} warnings${sm.lastDownloaded ? ` · last read ${String(sm.lastDownloaded).slice(0, 10)}` : ''}${sm.pending ? ' · reading now' : ''}`, sm.errors || sm.warnings ? 'Open Search Console → Sitemaps → sitemap.xml to see the lines Google flagged.' : '');
      }
      for (const [u, p] of Object.entries(ix.pages || {})) {
        const path = u.slice(SITE.length) || '/';
        const age = (Date.now() - Date.parse(p.firstSeen || ix.at)) / 864e5;
        let st, detail, pfix = '';
        if (p.error && !p.verdict) { st = 'info'; detail = `Couldn't check: ${p.error}`; }
        else if (p.verdict === 'PASS') { st = 'ok'; detail = `Indexed${p.lastCrawl ? ` · Google last visited ${String(p.lastCrawl).slice(0, 10)}` : ''}`; }
        else if (p.verdict === 'FAIL') { st = 'error'; detail = p.coverage || 'Google can\'t index this page'; pfix = 'Search Console → URL inspection → this page shows why. Fix it, then choose Request indexing.'; }
        else if (age < INDEX_NEW_DAYS) { st = 'info'; detail = `New page: not in Google yet (${p.coverage || 'waiting'}). This usually takes up to two weeks.`; }
        else { st = 'warn'; detail = `Not indexed after ${Math.floor(age)} days: ${p.coverage || 'unknown'}`; pfix = 'Search Console → URL inspection → this page → Request indexing.'; }
        add(GG, `index:${path}`, `In Google: ${path}`, 'Google Search Console → URL inspection', st, detail, pfix);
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
  await alertNewProblems(env, run).catch(() => {});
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
<body><main class="box"><div class="logo">K</div><h1>Privacy · Studio panel</h1><div class="s">admin.brandsbykasun.com · updated 19 December 2026</div>
<p>The Studio panel is a private tool used only by its owner, Kasun Ranawake (brandsbykasun.com). Nobody else can sign in.</p>
<ul>
<li><b>Google sign-in</b> is used only to check that the person signing in is the owner (name and email address are not stored beyond a signed session cookie that lasts 7 days).</li>
<li><b>Google Drive</b>: with the owner's permission, the panel copies the projects published on brandsbykasun.com into the owner's own Drive. It uses Google's narrowest Drive permission, so it can only see and change the folders and files it created itself. It never deletes anything.</li>
<li>The Drive connection is stored encrypted, only to keep that copy up to date. It can be removed at any time from the panel or from the Google account's security settings.</li>
<li><b>Visits to brandsbykasun.com</b>: the site counts page views and clicks on contact and social links without cookies and without storing anything on the visitor's device. Visits are grouped with a code that changes every day; IP addresses are not stored. Country, device type and the referring site are kept for 90 days.</li>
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
const PANEL_HTML = "\u003c!DOCTYPE html\u003e\n\u003chtml lang=\"en\" data-theme=\"dark\"\u003e\n\u003chead\u003e\n\u003cmeta charset=\"utf-8\"\u003e\n\u003cmeta name=\"viewport\" content=\"width=device-width,initial-scale=1\"\u003e\n\u003cmeta name=\"robots\" content=\"noindex,nofollow\"\u003e\n\u003c!-- build-worker.ps1 switches this to 1 in the copy the Worker serves; opened as a file it stays 0. --\u003e\n\u003cmeta name=\"panel-online\" content=\"1\"\u003e\n\u003cmeta name=\"color-scheme\" content=\"dark light\"\u003e\n\u003ctitle\u003eStudio · Kasun Ranawake\u003c/title\u003e\n\u003c!--\n  Studio panel (2026-12-15, v2 \"SaaS\" design): the private dashboard for brandsbykasun.com,\n  built to grow into a home for other digital products later.\n  Dark by default (light via the theme button). Font: Apple\u0027s system font on Apple devices,\n  Inter elsewhere (the closest free match to SF Pro).\n  Live data from /api/summary when served by the Worker. No made-up figures: where there is\n  no real figure yet, the page says so. Visitor figures count from a clean start (STATS_FROM)\n  and leave out the owner\u0027s visits and bots. Prepare images works anywhere and runs in the browser.\n--\u003e\n\u003clink rel=\"preconnect\" href=\"https://fonts.googleapis.com\"\u003e\n\u003clink rel=\"preconnect\" href=\"https://fonts.gstatic.com\" crossorigin\u003e\n\u003clink href=\"https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700\u0026display=swap\" rel=\"stylesheet\"\u003e\n\u003cstyle\u003e\n:root{\n  --sans:-apple-system,BlinkMacSystemFont,\"SF Pro Text\",\"SF Pro Display\",\"Inter\",\"Segoe UI Variable Text\",\"Segoe UI\",system-ui,sans-serif;\n  --mono:ui-monospace,\"SF Mono\",Menlo,\"Cascadia Mono\",Consolas,monospace;\n  --radius:16px; --radius-sm:10px;\n  /* dark (default) */\n  --bg:#0b0b0c; --side:#0f0f10; --surface:#141416; --surface-2:#19191c; --raised:#202024;\n  --line:#232327; --line-2:#2f2f34; --ink:#f4f4f5; --ink-2:#d4d4d8; --muted:#8e8e98; --faint:#5f5f68;\n  --btn:#1d1d21; --btn-hover:#25252a; --primary:#f4f4f5; --primary-ink:#0b0b0c;\n  --area:rgba(255,255,255,.05); --hatch:rgba(255,255,255,.13); --grid:#222226;\n  --live:#4ade80; --warn:#fbbf24; --warn-bg:rgba(251,191,36,.12); --bad:#f87171; --bad-bg:rgba(248,113,113,.12);\n  --shadow:0 1px 0 rgba(255,255,255,.03) inset, 0 8px 24px rgba(0,0,0,.25);\n  /* colour: monochrome, with a tiny green accent (= --live) for \"live / on / up\" only.\n     Amber and red appear only when something needs attention. */\n  --ni:#fbbf24; --poor:#f87171;\n}\nhtml[data-theme=\"light\"]{\n  --bg:#f5f5f6; --side:#fafafa; --surface:#ffffff; --surface-2:#f6f6f7; --raised:#eeeef0;\n  --line:#e6e6e9; --line-2:#d8d8dd; --ink:#0b0b0c; --ink-2:#3f3f46; --muted:#71717a; --faint:#a1a1aa;\n  --btn:#ffffff; --btn-hover:#f4f4f5; --primary:#0b0b0c; --primary-ink:#ffffff;\n  --area:rgba(0,0,0,.035); --hatch:rgba(0,0,0,.12); --grid:#ececef;\n  --live:#16a34a; --warn:#b45309; --warn-bg:#fef3c7; --bad:#b91c1c; --bad-bg:#fee2e2;\n  --shadow:0 1px 2px rgba(0,0,0,.04), 0 6px 20px rgba(0,0,0,.04);\n  --ni:#d97706; --poor:#dc2626;\n}\n*{box-sizing:border-box}\nhtml,body{margin:0}\nbody{font:14px/1.5 var(--sans);color:var(--ink);background:var(--bg);-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;font-feature-settings:\"cv11\",\"ss01\";letter-spacing:-.005em}\nbutton,input{font:inherit;color:inherit}\na{color:inherit}\nsvg.i{width:18px;height:18px;flex:none;stroke:currentColor;fill:none;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}\n.mono,code{font-family:var(--mono);font-size:12px}\n.label{font-size:13px;font-weight:500;color:var(--muted)}\n\n/* ===== Shell ===== */\n.app{display:grid;grid-template-columns:272px minmax(0,1fr);min-height:100vh}\n.side{background:var(--side);border-right:1px solid var(--line);position:sticky;top:0;height:100vh;display:flex;flex-direction:column;padding:14px 12px;gap:10px;overflow:hidden}\n.ws{display:flex;align-items:center;gap:11px;width:100%;padding:9px 10px;border:1px solid var(--line);border-radius:12px;background:var(--surface);cursor:default;text-align:left}\n.ws-logo{width:32px;height:32px;border-radius:9px;background:var(--ink);color:var(--bg);display:grid;place-items:center;font-weight:700;font-size:15px;flex:none}\n.ws-name{display:flex;flex-direction:column;line-height:1.2;min-width:0}\n.ws-name b{font-weight:600;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n.ws-name small{color:var(--muted);font-size:12px}\n.ws svg{margin-left:auto;color:var(--muted)}\n.search{display:flex;align-items:center;gap:9px;padding:0 10px;height:38px;border-radius:10px;color:var(--muted)}\n.search:focus-within{background:var(--surface);box-shadow:0 0 0 1px var(--line-2) inset}\n.search input{flex:1;min-width:0;border:0;background:transparent;outline:none;color:var(--ink);font-size:14px}\n.search input::placeholder{color:var(--muted)}\nkbd{font:500 11px/1 var(--sans);color:var(--muted);border:1px solid var(--line-2);border-radius:6px;padding:4px 7px;background:var(--surface)}\n.nav{display:flex;flex-direction:column;gap:1px;overflow:auto;flex:1;margin:0 -4px;padding:0 4px;scrollbar-width:none}\n.nav::-webkit-scrollbar{display:none}\n.nav .group{font-size:12px;font-weight:500;color:var(--faint);padding:14px 10px 6px}\n.nav .sep{height:1px;background:var(--line);margin:10px 6px}\n.nav a{display:flex;align-items:center;gap:11px;padding:8px 10px;border-radius:9px;text-decoration:none;color:var(--ink-2);font-size:14px;font-weight:450;cursor:pointer}\n.nav a svg{color:var(--muted)}\n.nav a:hover{background:var(--surface)}\n.nav a.active{background:var(--surface-2);color:var(--ink);box-shadow:0 0 0 1px var(--line) inset}\n.nav a.active svg{color:var(--ink)}\n.nav a.soon{color:var(--faint);pointer-events:none}\n.nav a.soon svg{color:var(--faint)}\n.nav a.hidden{display:none}\n.tag{margin-left:auto;font-size:11px;font-weight:500;color:var(--muted);background:var(--raised);border-radius:999px;padding:2px 8px}\n.tag.live{color:var(--live);background:transparent;box-shadow:0 0 0 1px var(--line-2) inset}\n.dot{width:9px;height:9px;border-radius:3px;flex:none;margin:0 4px}\n.promo{border:1px solid var(--line);border-radius:14px;padding:14px;background:var(--surface);position:relative}\n.promo .pi{width:34px;height:34px;border-radius:10px;border:1px solid var(--line-2);display:grid;place-items:center;margin-bottom:10px;background:var(--surface-2)}\n.promo b{display:block;font-weight:600;font-size:14px}\n.promo p{margin:3px 0 12px;color:var(--muted);font-size:13px;line-height:1.45}\n.me{display:flex;align-items:center;gap:10px;padding:8px 6px 2px;border-top:1px solid var(--line)}\n.avatar{width:30px;height:30px;border-radius:50%;background:linear-gradient(135deg,#3f3f46,#18181b);color:#fff;display:grid;place-items:center;font-size:12px;font-weight:600;flex:none}\n.me-text{min-width:0;flex:1;line-height:1.25}\n.me-text b{display:block;font-size:13px;font-weight:600}\n.me-text small{display:block;font-size:11.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n.icon-btn{width:36px;height:36px;border-radius:10px;border:1px solid var(--line);background:var(--btn);display:grid;place-items:center;cursor:pointer;color:var(--ink-2);text-decoration:none;flex:none}\n.icon-btn:hover{background:var(--btn-hover)}\n.icon-btn[hidden]{display:none}\n.side-status{font-size:11.5px;color:var(--muted);line-height:1.45;padding:0 6px}\n.side-status b{color:var(--live);font-weight:600}\n\n.main{min-width:0;padding:0 36px 70px}\n.top{display:flex;align-items:center;justify-content:space-between;gap:16px;height:68px;border-bottom:1px solid var(--line);margin:0 -36px 28px;padding:0 36px;position:sticky;top:0;background:color-mix(in srgb,var(--bg) 86%,transparent);backdrop-filter:blur(10px);z-index:5}\n.crumb{display:flex;align-items:center;gap:10px;font-size:15px;font-weight:500;color:var(--ink-2)}\n.crumb svg{color:var(--muted)}\n.head-actions{display:flex;gap:8px;align-items:center}\n.hero{margin-bottom:24px}\n.hero h1{margin:0;font-size:30px;line-height:1.15;font-weight:600;letter-spacing:-.025em}\n.hero .date{margin-top:6px;color:var(--muted);font-size:13.5px}\n.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:36px;padding:0 14px;border-radius:10px;border:1px solid var(--line);background:var(--btn);cursor:pointer;font-size:13.5px;font-weight:500;text-decoration:none;white-space:nowrap;color:var(--ink)}\n.btn:hover:not(:disabled){background:var(--btn-hover)}\n.btn.primary{background:var(--primary);color:var(--primary-ink);border-color:var(--primary)}\n.btn.primary:hover:not(:disabled){opacity:.9;background:var(--primary)}\n.btn.block{width:100%}\n.btn:disabled{opacity:.4;cursor:default}\n.btn svg{width:15px;height:15px}\n\n.page{display:none}\n.page.on{display:block;animation:fade .25s ease}\n@keyframes fade{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}\n.grid{display:grid;gap:16px;margin-bottom:16px}\n.g4{grid-template-columns:repeat(4,minmax(0,1fr))}\n.g2{grid-template-columns:repeat(2,minmax(0,1fr))}\n.g21{grid-template-columns:minmax(0,1.85fr) minmax(0,1fr)}\n.g12{grid-template-columns:minmax(0,1fr) minmax(0,1.4fr)}\n\n/* ===== Cards ===== */\n.card{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:20px 22px;position:relative;overflow:hidden;min-width:0;box-shadow:var(--shadow)}\n.card-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:18px}\n.card-head .label{font-size:15px;font-weight:600;color:var(--ink);letter-spacing:-.01em}\n.chip{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:500;color:var(--ink-2);border:1px solid var(--line-2);border-radius:999px;padding:3px 10px;white-space:nowrap;background:var(--surface-2);text-decoration:none}\n.chip.dark{background:var(--primary);color:var(--primary-ink);border-color:var(--primary)}\n.chip.sample{border-style:dashed;color:var(--muted);background:transparent}\n.chip.real::before{content:\"\";width:6px;height:6px;border-radius:50%;background:var(--live)}\n.chips{display:flex;gap:6px;flex-wrap:wrap;align-items:center}\n\n.score{padding:18px 20px 20px}\n.score .label{font-size:13px}\n.score .v{font-size:32px;font-weight:600;letter-spacing:-.03em;line-height:1.1;margin-top:10px;font-variant-numeric:tabular-nums}\n.score .v small{font-size:13px;font-weight:500;color:var(--muted);letter-spacing:0;margin-left:6px}\n.score .sub{font-size:12.5px;color:var(--muted);margin-top:4px}\n.bar{height:6px;background:var(--raised);border-radius:99px;margin:16px 0 10px;overflow:hidden}\n.bar i{display:block;height:100%;background:var(--ink);border-radius:99px}\n.score .foot{font-size:12.5px;color:var(--ink-2)}\n.score .foot.muted{color:var(--muted)}\n.score .edge{display:none}\n.score .corner{position:absolute;top:16px;right:16px}\n\n/* ===== Charts ===== */\n.chart{width:100%;height:auto;display:block;overflow:visible}\n.chart .grid-l{stroke:var(--grid);stroke-width:1}\n.chart .ax{font:500 10.5px var(--sans);fill:var(--muted)}\n.chart .s1{fill:none;stroke:var(--ink);stroke-width:2.2}\n.chart .s2{fill:none;stroke:var(--muted);stroke-width:1.6;stroke-dasharray:5 5}\n.chart .area{fill:url(#hatch)}\n.chart .hatch-l{stroke:var(--hatch);stroke-width:1}\n.chart .d1{fill:var(--ink)}\n.chart .d2{fill:var(--muted)}\n.chart .hit{fill:transparent;cursor:crosshair}\n.legend{display:flex;gap:16px;justify-content:flex-end;font-size:12px;color:var(--ink-2);margin:-6px 0 8px}\n.legend span{display:inline-flex;align-items:center;gap:7px}\n.legend i{width:16px;height:0;border-top:2px solid var(--ink);display:inline-block}\n.legend i.dash{border-top:1.6px dashed var(--muted)}\n\n.hbars{display:flex;flex-direction:column;gap:15px}\n.hb-top{display:flex;justify-content:space-between;gap:10px;font-size:13.5px}\n.hb-top .val{font-weight:600;font-size:13px;font-variant-numeric:tabular-nums}\n.hb-top .val small{color:var(--muted);font-weight:400;margin-left:6px}\n.hb .bar{margin:8px 0 0;height:6px}\n.hb.soft .bar i{background:var(--faint)}\n\n.list{list-style:none;margin:0;padding:0}\n.list li{display:flex;align-items:center;gap:14px;padding:12px 0;border-bottom:1px solid var(--line);font-size:14px}\n.list li:last-child{border-bottom:0}\n.list .end{margin-left:auto;font-size:12px;color:var(--muted);white-space:nowrap}\n.check{appearance:none;-webkit-appearance:none;width:19px;height:19px;border:1.5px solid var(--line-2);border-radius:6px;margin:0;flex:none;cursor:pointer;display:grid;place-items:center;background:var(--surface-2)}\n.check:checked{background:var(--ink);border-color:var(--ink)}\n.check:checked::after{content:\"\";width:9px;height:5px;border-left:2px solid var(--bg);border-bottom:2px solid var(--bg);transform:translateY(-1px) rotate(-45deg)}\n.check:focus-visible{outline:2px solid var(--ink);outline-offset:2px}\n.btn:focus-visible,.nav a:focus-visible,.chip:focus-visible,.icon-btn:focus-visible,.ptools button:focus-visible,.pai:focus-visible,.stacts button:focus-visible,.seg button:focus-visible,.chipset button:focus-visible,a:focus-visible{outline:2px solid var(--ink);outline-offset:2px}\n.list li.done span.t{color:var(--muted);text-decoration:line-through}\n\ntable{width:100%;border-collapse:collapse;font-size:13.5px}\nth{font-size:12px;font-weight:500;color:var(--muted);text-align:left;padding:0 10px 12px 0;border-bottom:1px solid var(--line);white-space:nowrap}\ntd{padding:13px 10px 13px 0;border-bottom:1px solid var(--line);vertical-align:middle}\ntr:last-child td{border-bottom:0}\ntd.num,th.num{text-align:right;font-variant-numeric:tabular-nums}\n.status{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:500;padding:3px 9px;border-radius:999px;background:var(--surface-2);box-shadow:0 0 0 1px var(--line-2) inset;white-space:nowrap}\n.status.live::before,.status.good::before{content:\"\";width:6px;height:6px;border-radius:50%;background:var(--live)}\n.status.live.good::before{display:none}\n.status.good{color:var(--ink-2)}\n\n.kv{display:grid;grid-template-columns:auto 1fr;gap:12px 16px;font-size:13.5px;margin:0}\n.kv dt{color:var(--muted)}\n.kv dd{margin:0;text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}\n\n.stack{display:flex;height:10px;border-radius:99px;overflow:hidden;background:var(--raised);margin:8px 0 14px;gap:2px}\n.stack i{display:block;height:100%}\n.stack i:nth-child(1){background:var(--ink)}\n.stack i:nth-child(2){background:var(--muted)}\n.stack i:nth-child(3){background:var(--faint)}\n.key{display:flex;gap:16px;flex-wrap:wrap;font-size:12.5px;color:var(--ink-2)}\n.key span{display:inline-flex;align-items:center;gap:6px}\n.key i{width:9px;height:9px;border-radius:3px;display:inline-block}\n\n.roadmap{list-style:none;margin:0;padding:0}\n.roadmap li{display:grid;grid-template-columns:34px 1fr auto;gap:12px;align-items:start;padding:14px 0;border-bottom:1px solid var(--line)}\n.roadmap li:last-child{border-bottom:0}\n.roadmap .n{font-size:12px;font-weight:600;width:28px;height:28px;border-radius:50%;border:1.5px solid var(--line-2);display:grid;place-items:center;color:var(--muted)}\n.roadmap li.done .n{background:var(--ink);border-color:var(--ink);color:var(--bg)}\n.roadmap li.now .n{border-color:var(--ink);color:var(--ink)}\n.roadmap b{display:block;font-weight:600;font-size:14px}\n.roadmap p{margin:2px 0 0;font-size:13px;color:var(--muted)}\n\n.note{font-size:13px;line-height:1.55;color:var(--ink-2);background:var(--surface-2);border:1px solid var(--line);border-radius:12px;padding:12px 14px}\n.note b{font-weight:600;color:var(--ink)}\n.tree{list-style:none;margin:0;padding:0;font-size:13.5px}\n.tree li{display:flex;align-items:center;gap:8px;padding:7px 0;border-bottom:1px dashed var(--line)}\n.tree li:last-child{border-bottom:0}\n.tree .i{width:15px;height:15px;color:var(--muted);flex:none}\n.tree .d1{padding-left:18px}.tree .d2{padding-left:36px}.tree .d3{padding-left:54px}\n.tree .end{margin-left:auto;font-size:12px;color:var(--muted);white-space:nowrap}\n.drive-actions{display:flex;gap:8px;flex-wrap:wrap}\n.hgrid{display:grid;grid-template-columns:150px 1fr;gap:6px 12px;align-items:center;font-size:12.5px}\n.hgrid .row-l{color:var(--ink-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n.hgrid .cells{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(10px,1fr);gap:3px}\n.hgrid .c{height:18px;border-radius:4px;background:var(--line-2)}\n.hgrid .c.info{background:var(--surface-2);box-shadow:0 0 0 1px var(--line-2) inset}\n.hgrid .c.warn{background:var(--ni)}\n.hgrid .c.error{background:var(--poor)}\n.hgrid .c.none{background:transparent;box-shadow:0 0 0 1px var(--line) inset}\n.hgrid .axis{grid-column:2;display:flex;justify-content:space-between;color:var(--muted);font-size:11px;margin-top:2px}\n.hkey{display:flex;gap:14px;flex-wrap:wrap;font-size:12px;color:var(--muted);margin-top:14px}\n.hkey .hkey-note{margin-left:auto}\n.hkey i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px;vertical-align:-1px}\n.hrow-group td{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--muted);padding-top:16px}\n.status.info{color:var(--muted)}\n.fixnote{font-size:12px;color:var(--muted);margin-top:3px}\n.seg{display:flex;gap:6px;flex-wrap:wrap}\n.seg button{display:inline-flex;align-items:center;gap:7px;height:30px;padding:0 12px;border-radius:999px;border:1px solid var(--line-2);background:transparent;color:var(--ink-2);font:inherit;font-size:12.5px;font-weight:500;cursor:pointer}\n.seg button:hover{background:var(--surface-2)}\n.seg button[aria-pressed=\"true\"]{background:var(--primary);color:var(--primary-ink);border-color:var(--primary)}\n.seg button .n{font-variant-numeric:tabular-nums;opacity:.7}\n.seg button .d{width:6px;height:6px;border-radius:50%;background:var(--muted)}\n.seg button .d.ok{background:var(--live)}.seg button .d.warn{background:var(--ni)}.seg button .d.error{background:var(--poor)}.seg button .d.info{background:transparent;box-shadow:0 0 0 1px var(--muted) inset}\n.scrollbox{max-height:440px;overflow:auto;border:1px solid var(--line);border-radius:12px;padding:0 14px;overscroll-behavior:contain}\n.scrollbox th{position:sticky;top:0;background:var(--surface);z-index:1;padding-top:12px}\n.scrollbox .hrow-group td{position:sticky;top:36px;background:var(--surface)}\n\n/* ===== Upload / edit a project ===== */\n.field{display:flex;flex-direction:column;gap:7px;margin-bottom:16px}\n.field label{font-size:13px;font-weight:500;color:var(--ink-2)}\n.field label .opt{font-weight:400;color:var(--muted);margin-left:4px}\n.field input,.field select,.field textarea,.addrow input{height:42px;border:1px solid var(--line-2);border-radius:10px;padding:0 14px;font:inherit;font-size:14.5px;background:var(--surface-2);color:var(--ink);outline:none;width:100%}\n.field textarea{height:auto;padding:10px 14px;line-height:1.5;resize:vertical}\n.field input:focus,.field select:focus,.field textarea:focus,.addrow input:focus{border-color:var(--ink)}\n.field input[hidden]{display:none}\n.field input:disabled{opacity:.45;cursor:not-allowed}\n#edSave[hidden]{display:none}\n.row2{display:grid;grid-template-columns:1fr 1fr;gap:12px}\n.chipset{display:flex;flex-wrap:wrap;gap:6px}\n.msgs{list-style:none;margin:14px 0 0;padding:0}\n.msgs\u003eli{border-top:1px solid var(--line)}\n.msg-top{display:grid;grid-template-columns:8px minmax(0,1fr) auto;align-items:baseline;gap:4px 12px;width:100%;padding:14px 0;border:0;background:none;color:var(--ink);font:inherit;font-size:14px;text-align:left;cursor:pointer}\n.msg-top i{width:8px;height:8px;border-radius:50%;align-self:center}\n.msg-top.new i{background:var(--live)}\n.msg-top.new b{font-weight:600}\n.msg-top b{font-weight:500}\n.msg-top small{display:block;margin-top:3px;color:var(--muted);font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}\n.msg-top time{color:var(--muted);font-size:12.5px;white-space:nowrap}\n.msg-body{padding:0 0 18px 20px}\n.msg-body p{margin:0 0 14px;max-width:68ch;white-space:pre-wrap;overflow-wrap:anywhere;font-size:14px;line-height:1.6}\n.msg-body dl{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:4px 16px;margin:0 0 16px;font-size:13px}\n.msg-body dt{color:var(--muted)}\n.msg-body dd{margin:0;overflow-wrap:anywhere}\n.msg-body .rowact{justify-content:flex-start;flex-wrap:wrap}\n.msgs .sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}\n.msg-note{display:block;margin-bottom:20px;text-decoration:none;color:var(--ink);font-size:14px}\n.msg-note[hidden]{display:none}\n.chipset button{height:30px;padding:0 12px;border-radius:999px;border:1px solid var(--line-2);background:transparent;color:var(--ink-2);font:inherit;font-size:12.5px;cursor:pointer}\n.chipset button[aria-pressed=\"true\"]{background:var(--primary);color:var(--primary-ink);border-color:var(--primary)}\n.addrow{display:flex;gap:8px;margin-top:8px}\n.addrow input{height:36px;font-size:13.5px}\n.tagbox{display:flex;flex-wrap:wrap;gap:6px;align-items:center;border:1px solid var(--line-2);border-radius:10px;padding:7px;background:var(--surface-2);min-height:42px;cursor:text}\n.tagbox:focus-within{border-color:var(--ink)}\n.tagbox input{flex:1;min-width:140px;border:0;background:transparent;color:var(--ink);font:inherit;font-size:14px;outline:none;height:26px;padding:0 6px}\n.tag{display:inline-flex;align-items:center;gap:4px;height:26px;padding:0 4px 0 10px;border-radius:999px;background:var(--raised);font-size:12.5px;color:var(--ink)}\n.tag button{width:20px;height:20px;border:0;border-radius:50%;background:transparent;color:var(--muted);cursor:pointer;display:grid;place-items:center;padding:0}\n.tag button:hover{color:var(--ink);background:var(--line-2)}\n.tag button svg{width:11px;height:11px}\n.serp{font-size:13px;line-height:1.45}\n.serp .u{color:var(--muted);font-size:12px}\n.serp .h{color:var(--ink);font-size:17px;margin:3px 0}\n.serp .d{color:var(--ink-2)}\n.serp .f{margin-top:10px;font-size:12px;color:var(--muted)}\n.stlist{display:flex;flex-direction:column;gap:8px}\n.strow{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;align-items:start}\n.strow.soc{border:1px solid var(--line);border-radius:12px;padding:8px}\n.strow.soc .socf{display:flex;flex-direction:column;gap:6px;min-width:0}\n.strow input,.strow select,.strow textarea{height:38px;border:1px solid var(--line-2);border-radius:10px;padding:0 12px;font:inherit;font-size:14px;background:var(--surface-2);color:var(--ink);outline:none;width:100%}\n.strow textarea{height:auto;padding:8px 12px;line-height:1.5;resize:vertical}\n.strow input:focus,.strow select:focus,.strow textarea:focus{border-color:var(--ink)}\n.stexp input:focus,.stexp textarea:focus{border-color:var(--ink)}\n.stacts{display:flex;gap:4px}\n.stacts button{width:30px;height:30px;border-radius:8px;border:1px solid var(--line);background:var(--btn);color:var(--ink-2);cursor:pointer;display:grid;place-items:center;padding:0}\n.stacts button:disabled{opacity:.35;cursor:default}\n.stacts button svg{width:13px;height:13px}\n.stexp{border:1px solid var(--line);border-radius:12px;padding:12px;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px}\n.stexp .row3{display:grid;grid-template-columns:1fr 1fr 140px;gap:8px}\n.stexp .row3 input,.stexp \u003e div \u003e input,.stexp textarea{height:38px;border:1px solid var(--line-2);border-radius:10px;padding:0 12px;font:inherit;font-size:14px;background:var(--surface-2);color:var(--ink);outline:none;width:100%}\n.stexp textarea{height:auto;padding:8px 12px;line-height:1.5;resize:vertical;margin-top:8px}\n.kwsugg-label{font-size:12px;color:var(--muted);margin:12px 0 6px}\n#kwSugg button{height:28px;font-size:12px}\n#projDrop{display:flex;flex-direction:column;align-items:center;gap:6px;border:1.5px dashed var(--line-2);border-radius:14px;padding:34px 20px;text-align:center;cursor:pointer;background:var(--surface-2);transition:border-color .15s}\n#projDrop:hover,#projDrop.over{border-color:var(--ink)}\n#projDrop:focus-visible{outline:2px solid var(--ink);outline-offset:3px}\n#projDrop .i{width:22px;height:22px;color:var(--muted);margin-bottom:4px}\n#projDrop strong{font-weight:600;font-size:15px}\n#projDrop span{font-size:12.5px;color:var(--muted);max-width:460px}\n#projDrop .manual{margin-top:4px;color:var(--ink-2)}\n#projDrop .manual a{color:var(--ink);text-decoration:underline;text-underline-offset:3px}\n#projDropCard[hidden]{display:none}\ntr.is-hidden td{color:var(--muted)}\ntr.is-hidden td b{color:var(--muted)}\n.ed-top{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:16px;flex-wrap:wrap}\n.ed-top-r{display:flex;align-items:center;gap:10px}\n#edBlocked{margin:0 0 16px}\n#upCard[hidden]{display:none}\n.sthead{font-size:15px;font-weight:600;margin:30px 0 14px;color:var(--ink)}\n#stServices[hidden]{display:none}\n@media (max-width:760px){[data-page=\"projects\"] .opt{display:none}.rowact{flex-wrap:wrap}}\n.gsstats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:2px 0 14px}\n.gsstats b{display:block;font-size:26px;font-weight:600;letter-spacing:-.02em;line-height:1.1}\n.gsstats span{font-size:12px;color:var(--muted)}\n.gslabel{font-size:12.5px;color:var(--muted);margin:4px 0 6px}\n.gsstats.four{grid-template-columns:repeat(4,minmax(0,1fr))}\n.adv{align-items:flex-start}\n.adv-t{flex:1;min-width:0}\n.adv-t p{margin:4px 0 0;color:var(--muted);font-size:13.5px;line-height:1.5;max-width:75ch}\n.list .t small{display:block;color:var(--muted);font-size:12.5px;margin-top:3px;line-height:1.45}\n.tscroll{overflow-x:auto}\n.was{font-size:11px;color:var(--muted)}\n.vqscroll{max-height:460px;overflow-y:auto;margin-top:6px}\n.j-main{flex:1;min-width:0}\n.j-path{display:flex;flex-wrap:wrap;align-items:center;gap:6px}\n.j-path i{font-style:normal;color:var(--faint)}\n.j-path .chip.key{color:var(--ink);border-color:var(--ink-2)}\n.j-main small{display:block;color:var(--muted);font-size:12.5px;margin-top:6px;line-height:1.45}\n@media (max-width:640px){.gsstats.four{grid-template-columns:repeat(2,minmax(0,1fr))}.adv,.journeys li{flex-wrap:wrap}.adv-t,.j-main{flex-basis:100%}}\n.nav .tag[hidden]{display:none}\n.upmark{font-size:10.5px;font-weight:700;border-radius:999px;padding:2px 7px;background:var(--primary);color:var(--primary-ink)}\n.trashrow{align-items:center}\n.trashrow img{width:64px;height:48px;object-fit:cover;border-radius:8px;background:var(--raised);flex:none}\n.trashrow .t small{display:block;font-size:12px;color:var(--muted);margin-top:2px}\n.greet-ico{display:inline-grid;place-items:center;width:1.15em;height:1.15em;margin-right:.35em;vertical-align:-.16em}\n.greet-ico svg{width:100%;height:100%}\n.uprow{display:grid;grid-template-columns:44px minmax(0,1.3fr) minmax(80px,1fr) 44px 22px;gap:12px;align-items:center;padding:9px 0;border-top:1px solid var(--line)}\n.uprow:first-child{border-top:0}\n.uprow img{width:44px;height:33px;object-fit:cover;border-radius:6px;background:var(--raised);display:block}\n.uprow .upn{min-width:0;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n.uprow .upn small{display:block;font-size:11px;color:var(--muted);overflow:hidden;text-overflow:ellipsis}\n.upbar{height:4px;border-radius:99px;background:var(--raised);overflow:hidden}\n.upbar i{display:block;height:100%;width:0;background:var(--ink);transition:width .15s}\n.uppct{font-size:12px;color:var(--ink-2);text-align:right;font-variant-numeric:tabular-nums}\n.upico{width:20px;height:20px;display:grid;place-items:center}\n.upico svg{width:16px;height:16px}\n.upico.done{color:var(--live)}\n.upico.fail{color:var(--bad)}\n.uprow.is-fail .upn small{color:var(--bad)}\n#upFoot{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:12px;font-size:13px;color:var(--ink-2)}\n#upFoot:empty{display:none}\n#orderNote{margin-top:14px;font-size:12.5px;line-height:1.55;border-radius:10px;padding:10px 12px;background:var(--warn-bg);color:var(--warn)}\n#orderNote ul{margin:4px 0 0;padding-left:18px}\n#orderNote label{display:flex;gap:8px;align-items:center;margin-top:8px;color:var(--ink);font-weight:500;cursor:pointer}\n.btn.danger{background:var(--bad-bg);color:var(--bad);border-color:transparent}\n.btn.danger:hover:not(:disabled){filter:brightness(1.1);background:var(--bad-bg)}\n.btn.small{height:30px;padding:0 10px;font-size:12.5px}\n.rowact{display:flex;gap:6px;justify-content:flex-end}\ndialog#confirmDlg{border:1px solid var(--line-2);border-radius:16px;background:var(--surface);color:var(--ink);padding:22px 22px 18px;max-width:420px;width:calc(100% - 40px);box-shadow:0 20px 60px rgba(0,0,0,.45)}\ndialog#confirmDlg::backdrop{background:rgba(0,0,0,.55)}\ndialog#confirmDlg h3{margin:0 0 8px;font-size:17px;font-weight:600}\ndialog#confirmDlg p{margin:0 0 18px;font-size:13.5px;line-height:1.55;color:var(--ink-2)}\n.dlg-actions{display:flex;justify-content:flex-end;gap:8px}\n.pcard.is-hidden .thumb img,.pcard.is-hidden .thumb video{opacity:.35}\n.pbadge{position:absolute;left:7px;bottom:7px;font-size:10.5px;font-weight:600;background:var(--surface);color:var(--ink-2);border-radius:6px;padding:3px 7px}\n.pcap{width:100%;margin-top:7px;height:30px;border:1px solid var(--line);border-radius:8px;padding:0 9px;font:inherit;font-size:12px;background:var(--surface);color:var(--ink);outline:none}\n.pcap:focus{border-color:var(--ink)}\n.pdesc{display:flex;gap:6px;align-items:center;margin-top:7px}\n.pdesc .pcap{margin-top:0;flex:1;min-width:0}\n.pdesc .pcap:disabled{opacity:.7}\n.pai{flex:none;width:30px;height:30px;display:grid;place-items:center;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--ink-2);cursor:pointer;padding:0}\n.pai svg{width:15px;height:15px}\n.pai .spin{margin:0}\n.pai:hover:not(:disabled){color:var(--ink);border-color:var(--ink)}\n.pai:disabled{cursor:default;opacity:.6}\n.edtools{display:flex;gap:8px;align-items:center}\n.edtools .btn[hidden]{display:none}\n.psel{height:24px;border:1px solid var(--line);border-radius:6px;background:var(--surface);color:var(--ink-2);font:inherit;font-size:11px;padding:0 4px}\n.field .hint{font-size:12.5px;color:var(--muted)}\n.field .hint code{color:var(--ink)}\n#drop{border:1.5px dashed var(--line-2);border-radius:14px;padding:30px 20px;text-align:center;cursor:pointer;background:var(--surface-2);transition:border-color .15s}\n#drop:hover,#drop.over{border-color:var(--ink)}\n#drop:focus-visible{outline:2px solid var(--ink);outline-offset:3px}\n#drop strong{display:block;font-weight:600;font-size:15px}\n#drop span{font-size:12.5px;color:var(--muted)}\n#drop.compact{padding:14px 18px}\n.progress{height:3px;background:var(--raised);border-radius:99px;overflow:hidden;margin-top:14px;opacity:0;transition:opacity .2s}\n.progress.on{opacity:1}\n.progress i{display:block;height:100%;width:0;background:var(--ink);transition:width .25s}\n#pgrid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px;margin-top:4px}\n@media (max-width:1200px){#pgrid{grid-template-columns:repeat(3,minmax(0,1fr))}}\n@media (max-width:820px){#pgrid{grid-template-columns:repeat(2,minmax(0,1fr))}}\n.empty{grid-column:1/-1;text-align:center;color:var(--muted);font-size:13px;padding:24px 0 6px}\n.pcard{position:relative;border:1px solid var(--line);border-radius:12px;overflow:hidden;background:var(--surface-2);cursor:grab}\n.pcard.selected{border-color:var(--ink);box-shadow:0 0 0 1px var(--ink)}\n.pcard.dragging{opacity:.35}\n.pcard.target{box-shadow:0 0 0 2px var(--ink)}\n.thumb{aspect-ratio:4/3;background:var(--raised);position:relative;overflow:hidden}\n.thumb img,.thumb video{width:100%;height:100%;object-fit:cover;display:block;pointer-events:none}\n.pnum{position:absolute;left:7px;top:7px;font-size:11px;font-weight:600;background:var(--surface);border-radius:6px;padding:3px 7px}\n.phero{position:absolute;left:7px;bottom:7px;font-size:10.5px;font-weight:600;background:var(--primary);color:var(--primary-ink);border-radius:6px;padding:3px 7px}\n.ptools{display:flex;justify-content:space-between;gap:8px;padding:10px 10px 2px}\n.ptools button{flex:1;max-width:40px;height:32px;border-radius:9px;border:1px solid var(--line-2);background:var(--btn);color:var(--ink-2);cursor:pointer;display:grid;place-items:center;padding:0}\n.ptools button:hover:not(:disabled){background:var(--btn-hover);color:var(--ink)}\n.ptools button svg{width:15px;height:15px}\n.pmark{position:absolute;right:8px;top:8px;display:grid;place-items:center;border-radius:999px;font-size:10.5px;font-weight:700;letter-spacing:.02em}\n.pmark.ok{width:22px;height:22px;background:var(--live);color:#0b0b0c}\n.pmark.ok svg{width:13px;height:13px}\n.pmark.new{height:20px;padding:0 7px;background:var(--primary);color:var(--primary-ink)}\n.ptools button:disabled{opacity:.35;cursor:default}\n.pmeta{padding:9px 11px 11px}\n.pname{font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}\n.prow{display:flex;justify-content:space-between;align-items:center;gap:6px;margin-top:6px;font-size:11px;color:var(--muted)}\n.pill{font-size:10.5px;font-weight:600;border-radius:999px;padding:2px 8px;white-space:nowrap}\n.pill.ok{background:var(--primary);color:var(--primary-ink)}\n.pill.warn{background:var(--warn-bg);color:var(--warn)}\n.pill.bad{background:var(--bad-bg);color:var(--bad)}\n.pill.busy{background:var(--raised);color:var(--muted)}\n.insp-media{aspect-ratio:4/3;background:var(--raised);border-radius:10px;overflow:hidden;margin-bottom:14px}\n.insp-media img,.insp-media video{width:100%;height:100%;object-fit:contain;display:block}\n.compare{display:grid;grid-template-columns:1fr auto 1fr;gap:8px;align-items:center;margin-bottom:14px}\n.compare .box{border:1px solid var(--line);border-radius:10px;padding:9px 11px;background:var(--surface-2)}\n.compare .box .label{font-size:11px}\n.compare .box b{display:block;font-size:20px;font-weight:600;letter-spacing:-.02em;margin-top:2px}\n.compare .box span{font-size:11px;color:var(--muted)}\n.compare svg{width:14px;height:14px;color:var(--muted)}\n.warnbox{font-size:12.5px;border-radius:10px;padding:9px 11px;margin-top:12px;background:var(--warn-bg);color:var(--warn)}\n.warnbox.bad{background:var(--bad-bg);color:var(--bad)}\n.spin{width:11px;height:11px;border:2px solid var(--line-2);border-top-color:var(--ink);border-radius:50%;display:inline-block;vertical-align:-2px;margin-right:5px;animation:spin .8s linear infinite}\n@keyframes spin{to{transform:rotate(360deg)}}\n\n#toast{position:fixed;left:50%;bottom:24px;transform:translate(-50%,16px);background:var(--primary);color:var(--primary-ink);padding:11px 16px;border-radius:12px;font-size:13px;opacity:0;pointer-events:none;transition:opacity .2s,transform .2s;max-width:min(560px,90vw);z-index:20;box-shadow:0 10px 30px rgba(0,0,0,.3)}\n#toast.on{opacity:1;transform:translate(-50%,0)}\n#toast.has-act.on{pointer-events:auto;display:flex;align-items:center;gap:14px}\n.toast-act{border:0;background:transparent;color:inherit;font:inherit;font-weight:600;text-decoration:underline;text-underline-offset:3px;cursor:pointer;padding:2px 0}\n#tip{position:fixed;pointer-events:none;background:var(--primary);color:var(--primary-ink);font-size:12px;padding:6px 10px;border-radius:8px;opacity:0;transition:opacity .1s;z-index:20;white-space:nowrap}\n\n/* ===== Accent (kept tiny: green only for live / on / up) ===== */\n.t-ni{--tone:var(--ni)} .t-poor{--tone:var(--poor)} .t-mute{--tone:var(--faint)}\n.score .label{display:flex;align-items:center;gap:10px}\n.ico{width:30px;height:30px;border-radius:9px;display:grid;place-items:center;flex:none;background:var(--surface-2);color:var(--ink-2);box-shadow:0 0 0 1px var(--line-2) inset}\n.ico svg{width:16px;height:16px}\n.score .bar i,.hb .bar i{background:var(--tone,var(--ink))}\n.hb.soft .bar i{background:var(--faint)}\n.score .foot .up{color:var(--live);font-weight:600}\n.score .foot .down{color:var(--poor);font-weight:600}\n.nav a.active svg{color:var(--live)}\n.status.ni{color:var(--ni)} .status.ni::before{content:\"\";width:6px;height:6px;border-radius:50%;background:var(--ni)}\n.status.poor{color:var(--poor)} .status.poor::before{content:\"\";width:6px;height:6px;border-radius:50%;background:var(--poor)}\n/* charts v2: true-size SVG, thin green line + soft glow, dotted guides, hover guide */\n.chart{width:100%;max-width:100%;height:auto;display:block;overflow:visible}\n.chart .grid-l{stroke:var(--line);stroke-width:1;stroke-dasharray:2 5}\n.chart .base{stroke:var(--line-2);stroke-width:1}\n.chart .ax{font:500 11px var(--sans);fill:var(--faint);font-variant-numeric:tabular-nums;letter-spacing:.01em}\n.chart .s1{fill:none;stroke:var(--live);stroke-width:1.75;stroke-linejoin:round;stroke-linecap:round}\n.chart .s2{fill:none;stroke:var(--muted);stroke-width:1.25;stroke-dasharray:3 4;stroke-linecap:round;opacity:.75}\n.chart .g-top{stop-color:var(--live);stop-opacity:.11}\n.chart .g-bot{stop-color:var(--live);stop-opacity:0}\n.chart .last{fill:var(--live);stroke:var(--surface);stroke-width:2}\n.chart .last-pulse{fill:var(--live);opacity:.25;transform-box:fill-box;transform-origin:center;animation:pulse 2.4s ease-out infinite}\n@keyframes pulse{0%{transform:scale(1);opacity:.35}100%{transform:scale(3.2);opacity:0}}\n.chart .col .vline{stroke:var(--line-2);stroke-width:1;stroke-dasharray:2 3;opacity:0}\n.chart .col .pt{opacity:0}\n.chart .col .pt.p1{fill:var(--live);stroke:var(--surface);stroke-width:2}\n.chart .col .pt.p2{fill:var(--muted);stroke:var(--surface);stroke-width:2}\n.chart .col:hover .vline,.chart .col:hover .pt{opacity:1}\n.legend i{border-top:1.75px solid var(--live)}\n.legend i.dash{border-top:1.25px dashed var(--muted)}\n/* ===== Smaller screens ===== */\n@media (max-width:1240px){.g4{grid-template-columns:repeat(2,minmax(0,1fr))}}\n@media (max-width:1100px){.g21,.g12{grid-template-columns:minmax(0,1fr)}}\n@media (max-width:860px){\n  .app{grid-template-columns:1fr}\n  .side{position:static;height:auto;border-right:0;border-bottom:1px solid var(--line);padding:10px 12px}\n  .search,.promo,.nav .group,.nav .sep,.nav .product,.side-status,.me{display:none}\n  .nav{flex-direction:row;overflow-x:auto;flex:none}\n  .nav a{flex:none}\n  .main{padding:0 16px 60px}\n  .top{margin:0 -16px 22px;padding:0 16px}\n  .g2{grid-template-columns:minmax(0,1fr)}\n}\n@media (max-width:520px){.g4{grid-template-columns:minmax(0,1fr)}.hero h1{font-size:25px}}\n@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}\n\u003c/style\u003e\n\u003cscript\u003e\n  // Dark by default; the theme button saves a choice of light.\n  try { if (localStorage.getItem(\u0027panel-theme\u0027) === \u0027light\u0027) document.documentElement.dataset.theme = \u0027light\u0027; } catch (e) {}\n\u003c/script\u003e\n\u003c/head\u003e\n\u003cbody\u003e\n\u003cdiv class=\"app\"\u003e\n  \u003caside class=\"side\"\u003e\n    \u003cdiv class=\"ws\" title=\"Workspace\"\u003e\n      \u003cspan class=\"ws-logo\"\u003eK\u003c/span\u003e\n      \u003cspan class=\"ws-name\"\u003e\u003cb\u003eKasun Ranawake\u003c/b\u003e\u003csmall\u003eStudio\u003c/small\u003e\u003c/span\u003e\n      \u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003cpath d=\"m7 15 5 5 5-5\"/\u003e\u003cpath d=\"m7 9 5-5 5 5\"/\u003e\u003c/svg\u003e\n    \u003c/div\u003e\n    \u003clabel class=\"search\"\u003e\n      \u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003ccircle cx=\"11\" cy=\"11\" r=\"7\"/\u003e\u003cpath d=\"m21 21-4.3-4.3\"/\u003e\u003c/svg\u003e\n      \u003cinput id=\"navSearch\" type=\"text\" placeholder=\"Search\" aria-label=\"Search the panel\" autocomplete=\"off\"\u003e\n      \u003ckbd\u003e/\u003c/kbd\u003e\n    \u003c/label\u003e\n    \u003cnav class=\"nav\" aria-label=\"Panel\"\u003e\n      \u003cdiv class=\"group\"\u003ePortfolio site\u003c/div\u003e\n      \u003ca href=\"#dashboard\" data-page=\"dashboard\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003crect x=\"3\" y=\"3\" width=\"7\" height=\"7\" rx=\"1.5\"/\u003e\u003crect x=\"14\" y=\"3\" width=\"7\" height=\"7\" rx=\"1.5\"/\u003e\u003crect x=\"3\" y=\"14\" width=\"7\" height=\"7\" rx=\"1.5\"/\u003e\u003crect x=\"14\" y=\"14\" width=\"7\" height=\"7\" rx=\"1.5\"/\u003e\u003c/svg\u003eDashboard\u003c/a\u003e\n      \u003ca href=\"#messages\" data-page=\"messages\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003crect x=\"3\" y=\"5\" width=\"18\" height=\"14\" rx=\"2\"/\u003e\u003cpath d=\"m4 7 8 6 8-6\"/\u003e\u003c/svg\u003eMessages\u003cspan class=\"tag\" id=\"msgTag\" hidden\u003e\u003c/span\u003e\u003c/a\u003e\n      \u003ca href=\"#analytics\" data-page=\"analytics\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003cpath d=\"M3 3v18h18\"/\u003e\u003cpath d=\"m7 15 4-4 3 3 5-6\"/\u003e\u003c/svg\u003eAnalytics\u003c/a\u003e\n      \u003ca href=\"#search\" data-page=\"search\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003ccircle cx=\"11\" cy=\"11\" r=\"7\"/\u003e\u003cpath d=\"m21 21-4.3-4.3\"/\u003e\u003cpath d=\"M8 12l2-2 1.5 1.5L14 9\"/\u003e\u003c/svg\u003eGoogle search\u003c/a\u003e\n      \u003ca href=\"#projects\" data-page=\"projects\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003crect x=\"3\" y=\"4\" width=\"18\" height=\"16\" rx=\"2\"/\u003e\u003ccircle cx=\"9\" cy=\"10\" r=\"2\"/\u003e\u003cpath d=\"m21 16-5-5-9 9\"/\u003e\u003c/svg\u003eProjects\u003c/a\u003e\n      \u003ca href=\"#trash\" data-page=\"trash\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003cpath d=\"M3 6h18\"/\u003e\u003cpath d=\"M8 6V4h8v2\"/\u003e\u003cpath d=\"M6 6l1 14h10l1-14\"/\u003e\u003c/svg\u003eTrash\u003cspan class=\"tag\" id=\"trashTag\" hidden\u003e\u003c/span\u003e\u003c/a\u003e\n      \u003ca href=\"#sitetext\" data-page=\"sitetext\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003cpath d=\"M4 6h16\"/\u003e\u003cpath d=\"M4 12h10\"/\u003e\u003cpath d=\"M4 18h13\"/\u003e\u003c/svg\u003eSite text\u003c/a\u003e\n      \u003ca href=\"#health\" data-page=\"health\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003cpath d=\"M12 3l8 3v6c0 4.5-3.4 8.2-8 9-4.6-.8-8-4.5-8-9V6z\"/\u003e\u003cpath d=\"m9 12 2 2 4-4\"/\u003e\u003c/svg\u003eHealth\u003cspan class=\"tag\" id=\"healthTag\" hidden\u003e\u003c/span\u003e\u003c/a\u003e\n      \u003ca href=\"#performance\" data-page=\"performance\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003cpath d=\"M12 14l3.5-3.5\"/\u003e\u003cpath d=\"M3.3 17a10 10 0 1 1 17.4 0\"/\u003e\u003c/svg\u003ePerformance\u003c/a\u003e\n      \u003cdiv class=\"group\"\u003eFiles\u003c/div\u003e\n      \u003ca href=\"#files\" data-page=\"files\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003cellipse cx=\"12\" cy=\"5\" rx=\"8\" ry=\"3\"/\u003e\u003cpath d=\"M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5\"/\u003e\u003cpath d=\"M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3\"/\u003e\u003c/svg\u003eFile server\u003c/a\u003e\n\n      \u003ca href=\"#drive\" data-page=\"drive\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003cpath d=\"M21 12a9 9 0 1 1-3-6.7L21 8\"/\u003e\u003cpath d=\"M21 3v5h-5\"/\u003e\u003c/svg\u003eDrive sync\u003cspan class=\"tag\" id=\"driveTag\"\u003eSet up\u003c/span\u003e\u003c/a\u003e\n      \u003cdiv class=\"sep\"\u003e\u003c/div\u003e\n      \u003cdiv class=\"group\"\u003eYour site\u003c/div\u003e\n      \u003ca class=\"product\" href=\"https://brandsbykasun.com/\" target=\"_blank\" rel=\"noopener\"\u003e\u003cspan class=\"dot\" style=\"background:#e5e5e5\"\u003e\u003c/span\u003ebrandsbykasun.com\u003cspan class=\"tag live\"\u003eLive\u003c/span\u003e\u003c/a\u003e\n    \u003c/nav\u003e\n    \u003cdiv class=\"promo\"\u003e\n      \u003cdiv class=\"pi\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003cpath d=\"M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z\"/\u003e\u003cpath d=\"M12 11v5\"/\u003e\u003cpath d=\"m9.5 13.5 2.5-2.5 2.5 2.5\"/\u003e\u003c/svg\u003e\u003c/div\u003e\n      \u003cb id=\"promoTitle\"\u003eKeep a copy in Google Drive\u003c/b\u003e\n      \u003cp id=\"promoText\"\u003eEvery project on your Work page, copied into your Drive each time you publish.\u003c/p\u003e\n      \u003ca class=\"btn block\" href=\"#drive\" id=\"promoBtn\"\u003eSet up Drive sync\u003c/a\u003e\n    \u003c/div\u003e\n    \u003cdiv class=\"side-status\" id=\"sideFoot\"\u003eNo live figures yet.\u003c/div\u003e\n    \u003cdiv class=\"me\"\u003e\n      \u003cspan class=\"avatar\"\u003eK\u003c/span\u003e\n      \u003cspan class=\"me-text\"\u003e\u003cb\u003eKasun Ranawake\u003c/b\u003e\u003csmall\u003eOwner · private\u003c/small\u003e\u003c/span\u003e\n      \u003ca class=\"icon-btn\" id=\"signout\" href=\"/logout\" title=\"Sign out\" aria-label=\"Sign out\" hidden\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003cpath d=\"M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4\"/\u003e\u003cpath d=\"m16 17 5-5-5-5\"/\u003e\u003cpath d=\"M21 12H9\"/\u003e\u003c/svg\u003e\u003c/a\u003e\n    \u003c/div\u003e\n  \u003c/aside\u003e\n\n  \u003cmain class=\"main\"\u003e\n    \u003cheader class=\"top\"\u003e\n      \u003cdiv class=\"crumb\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003crect x=\"3\" y=\"3\" width=\"7\" height=\"7\" rx=\"1.5\"/\u003e\u003crect x=\"14\" y=\"3\" width=\"7\" height=\"7\" rx=\"1.5\"/\u003e\u003crect x=\"3\" y=\"14\" width=\"7\" height=\"7\" rx=\"1.5\"/\u003e\u003crect x=\"14\" y=\"14\" width=\"7\" height=\"7\" rx=\"1.5\"/\u003e\u003c/svg\u003e\u003cspan id=\"crumb\"\u003eDashboard\u003c/span\u003e\u003c/div\u003e\n      \u003cdiv class=\"head-actions\"\u003e\n        \u003cbutton class=\"icon-btn\" id=\"theme\" type=\"button\" aria-label=\"Switch to light mode\" title=\"Light or dark\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003ccircle cx=\"12\" cy=\"12\" r=\"4\"/\u003e\u003cpath d=\"M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4\"/\u003e\u003c/svg\u003e\u003c/button\u003e\n        \u003ca class=\"btn primary\" href=\"https://brandsbykasun.com/\" target=\"_blank\" rel=\"noopener\"\u003eOpen site\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003cpath d=\"M7 17 17 7\"/\u003e\u003cpath d=\"M8 7h9v9\"/\u003e\u003c/svg\u003e\u003c/a\u003e\n      \u003c/div\u003e\n    \u003c/header\u003e\n    \u003cdiv class=\"hero\"\u003e\u003ch1 id=\"title\"\u003eHello, Kasun\u003c/h1\u003e\u003cdiv class=\"date\" id=\"today\"\u003e\u003c/div\u003e\u003c/div\u003e\n\n    \u003c!-- ============ 01 DASHBOARD ============ --\u003e\n    \u003csection class=\"page\" data-page=\"dashboard\"\u003e\n      \u003ca class=\"card msg-note\" id=\"msgNote\" href=\"#messages\" hidden\u003e\u003c/a\u003e\n      \u003cdiv class=\"grid g4\" id=\"dashScores\"\u003e\u003c/div\u003e\n\n      \u003cdiv class=\"grid g21\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eWeekly traffic\u003c/div\u003e\u003cdiv class=\"chips\"\u003e\u003cspan class=\"chip sample\" data-src=\"traffic\"\u003eNo data\u003c/span\u003e\u003cspan class=\"chip\"\u003eLast 7 days\u003c/span\u003e\u003c/div\u003e\u003c/div\u003e\n          \u003cdiv class=\"legend\"\u003e\u003cspan\u003e\u003ci\u003e\u003c/i\u003eVisitors\u003c/span\u003e\u003cspan\u003e\u003ci class=\"dash\"\u003e\u003c/i\u003ePage views ÷ 3\u003c/span\u003e\u003c/div\u003e\n          \u003cdiv id=\"chWeek\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eVisitors by hour\u003c/div\u003e\u003cspan class=\"chip sample\" data-src=\"hours\"\u003eNo data\u003c/span\u003e\u003c/div\u003e\n          \u003cdiv id=\"chHour\"\u003e\u003c/div\u003e\n          \u003cdiv class=\"label\" id=\"hourNote\" style=\"color:var(--muted);margin-top:8px;font-size:10px\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n\n      \u003cdiv class=\"grid g2\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eViews per project\u003c/div\u003e\u003cdiv class=\"chips\"\u003e\u003cspan class=\"chip sample\" data-src=\"pages\"\u003eNo data\u003c/span\u003e\u003cspan class=\"chip\"\u003e30 days\u003c/span\u003e\u003c/div\u003e\u003c/div\u003e\n          \u003cdiv class=\"hbars\" id=\"hbProjects\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eGoogle search\u003c/div\u003e\u003cdiv class=\"chips\"\u003e\u003cspan class=\"chip sample\" id=\"gsChip\"\u003eNo data\u003c/span\u003e\u003ca class=\"chip\" href=\"#search\"\u003eWhat to improve\u003c/a\u003e\u003c/div\u003e\u003c/div\u003e\n          \u003cdiv id=\"gsBody\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n\n      \u003cdiv class=\"grid g2\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eFile server\u003c/div\u003e\u003ca class=\"chip\" href=\"#files\" style=\"text-decoration:none\"\u003eOpen ↗\u003c/a\u003e\u003c/div\u003e\n          \u003cdiv class=\"hbars\" id=\"hbStorage\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003ePerformance\u003c/div\u003e\u003cdiv class=\"chips\"\u003e\u003cspan class=\"chip sample\" data-src=\"vitals\"\u003eNo data\u003c/span\u003e\u003cspan class=\"chip\"\u003eReal visitors\u003c/span\u003e\u003c/div\u003e\u003c/div\u003e\n          \u003cdiv class=\"hbars\" id=\"hbVitals\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n    \u003c/section\u003e\n\n    \u003c!-- ============ MESSAGES (enquiries from the Contact page) ============ --\u003e\n    \u003csection class=\"page\" data-page=\"messages\"\u003e\n      \u003cdiv class=\"card\"\u003e\n        \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eEnquiries from your Contact page\u003c/div\u003e\u003cdiv class=\"chips\"\u003e\u003cbutton class=\"btn small\" type=\"button\" id=\"msgRefresh\"\u003eRefresh\u003c/button\u003e\u003cbutton class=\"btn small\" type=\"button\" id=\"msgCsv\"\u003eDownload list\u003c/button\u003e\u003c/div\u003e\u003c/div\u003e\n        \u003cdiv class=\"chipset\" id=\"msgFilter\" role=\"group\" aria-label=\"Which messages to show\"\u003e\u003c/div\u003e\n        \u003cul class=\"msgs\" id=\"msgList\"\u003e\u003c/ul\u003e\n      \u003c/div\u003e\n      \u003cp class=\"hint\" style=\"margin-top:14px\"\u003eEvery message is saved here and also emailed to you. \"Reply in Gmail\" opens a new email to the client, with their message below it. Messages stay until you delete them.\u003c/p\u003e\n    \u003c/section\u003e\n    \u003c!-- ============ 02 ANALYTICS ============ --\u003e\n    \u003csection class=\"page\" data-page=\"analytics\"\u003e\n      \u003cdiv class=\"grid g4\" id=\"anaScores\"\u003e\u003c/div\u003e\n      \u003cdiv class=\"card\" style=\"margin-bottom:20px\"\u003e\n        \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eTraffic\u003c/div\u003e\u003cdiv class=\"chips\"\u003e\u003cspan class=\"chip sample\" data-src=\"traffic\"\u003eNo data\u003c/span\u003e\u003cspan class=\"chip\"\u003eLast 30 days\u003c/span\u003e\u003c/div\u003e\u003c/div\u003e\n        \u003cdiv class=\"legend\"\u003e\u003cspan\u003e\u003ci\u003e\u003c/i\u003eVisitors\u003c/span\u003e\u003cspan\u003e\u003ci class=\"dash\"\u003e\u003c/i\u003ePage views ÷ 3\u003c/span\u003e\u003c/div\u003e\n        \u003cdiv id=\"ch30\"\u003e\u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"card\" style=\"margin-bottom:20px\"\u003e\n        \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eVisitor quality\u003c/div\u003e\u003cdiv class=\"chips\"\u003e\u003cspan class=\"chip sample\" id=\"vqChip\"\u003eNo data\u003c/span\u003e\u003cspan class=\"chip\"\u003eLast 30 days\u003c/span\u003e\u003c/div\u003e\u003c/div\u003e\n        \u003cdiv id=\"vqStats\"\u003e\u003c/div\u003e\n        \u003cdiv class=\"chipset\" id=\"vqFilter\" role=\"group\" aria-label=\"Which visits to show\"\u003e\u003c/div\u003e\n        \u003cdiv class=\"vqscroll\" id=\"vqList\"\u003e\u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"grid g2\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eProjects viewed together\u003c/div\u003e\u003c/div\u003e\n          \u003cdiv class=\"hbars\" id=\"vqPairs\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eClicks to reach you\u003c/div\u003e\u003c/div\u003e\n          \u003cdiv id=\"vqClicks\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"grid g2\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eTop pages\u003c/div\u003e\u003cspan class=\"chip sample\" data-src=\"pages\"\u003eNo data\u003c/span\u003e\u003c/div\u003e\n          \u003ctable\u003e\u003cthead\u003e\u003ctr\u003e\u003cth\u003ePage\u003c/th\u003e\u003cth class=\"num\"\u003eViews\u003c/th\u003e\u003cth class=\"num\"\u003eShare\u003c/th\u003e\u003c/tr\u003e\u003c/thead\u003e\u003ctbody id=\"tPages\"\u003e\u003c/tbody\u003e\u003c/table\u003e\n        \u003c/div\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eWhere visitors come from\u003c/div\u003e\u003cspan class=\"chip sample\" data-src=\"sources\"\u003eNo data\u003c/span\u003e\u003c/div\u003e\n          \u003cdiv class=\"hbars\" id=\"hbSources\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"grid g2\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eCountries\u003c/div\u003e\u003cspan class=\"chip sample\" data-src=\"countries\"\u003eNo data\u003c/span\u003e\u003c/div\u003e\n          \u003cdiv class=\"hbars\" id=\"hbCountries\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eDevices\u003c/div\u003e\u003cspan class=\"chip sample\" data-src=\"devices\"\u003eNo data\u003c/span\u003e\u003c/div\u003e\n          \u003cdiv id=\"devices\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n    \u003c/section\u003e\n\n    \u003c!-- ============ GOOGLE SEARCH (SEO opportunities) ============ --\u003e\n    \u003csection class=\"page\" data-page=\"search\"\u003e\n      \u003cdiv class=\"card\" style=\"margin-bottom:20px\"\u003e\n        \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eWhat to improve next\u003c/div\u003e\u003cdiv class=\"chips\"\u003e\u003cspan class=\"chip sample\" id=\"seoChip\"\u003eNo data\u003c/span\u003e\u003cspan class=\"chip\" id=\"seoRange\"\u003eLast 28 days\u003c/span\u003e\u003c/div\u003e\u003c/div\u003e\n        \u003cdiv id=\"seoStats\"\u003e\u003c/div\u003e\n        \u003cdiv id=\"seoAdvice\"\u003e\u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"card\" style=\"margin-bottom:20px\"\u003e\n        \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eSearches that show your site\u003c/div\u003e\u003c/div\u003e\n        \u003cdiv id=\"seoQueries\"\u003e\u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"grid g2\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eShown often, rarely opened\u003c/div\u003e\u003c/div\u003e\n          \u003cdiv id=\"seoLow\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003ePages being shown less\u003c/div\u003e\u003cspan class=\"chip\"\u003evs the 28 days before\u003c/span\u003e\u003c/div\u003e\n          \u003cdiv id=\"seoLosing\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n    \u003c/section\u003e\n\n    \u003c!-- ============ 03 PROJECTS ============ --\u003e\n    \u003csection class=\"page\" data-page=\"projects\"\u003e\n      \u003cdiv class=\"card\" id=\"projDropCard\" style=\"margin-bottom:20px\"\u003e\n        \u003cdiv id=\"projDrop\" tabindex=\"0\" role=\"button\" aria-label=\"Upload a project: drop its folder or images, or press Enter to choose files\"\u003e\n          \u003csvg class=\"i\" viewBox=\"0 0 24 24\" aria-hidden=\"true\"\u003e\u003cpath d=\"M12 15V3\"/\u003e\u003cpath d=\"m7 8 5-5 5 5\"/\u003e\u003cpath d=\"M5 21h14\"/\u003e\u003c/svg\u003e\n          \u003cstrong\u003eDrop a project folder or its images here\u003c/strong\u003e\n          \u003cspan\u003eNumbered 01, 02, 03…, in PNG or JPG. The panel prepares the images, names them for Google and publishes the project.\u003c/span\u003e\n          \u003cspan class=\"manual\"\u003eor \u003ca href=\"#\" id=\"projPick\"\u003eupload manually\u003c/a\u003e\u003c/span\u003e\n        \u003c/div\u003e\n        \u003cinput id=\"projPicker\" type=\"file\" multiple accept=\".png,.jpg,.jpeg,image/png,image/jpeg\" hidden\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"card\" id=\"projectsCard\" style=\"margin-bottom:20px\"\u003e\n        \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eAll projects\u003c/div\u003e\u003cdiv class=\"chips\"\u003e\u003cspan class=\"chip sample\" data-src=\"pages\" data-live=\"Views: live\"\u003eViews: no data\u003c/span\u003e\u003c/div\u003e\u003c/div\u003e\n        \u003cdiv class=\"note warnbox\" id=\"workNote\" hidden style=\"margin:0 0 14px\"\u003e\u003c/div\u003e\n        \u003cdiv style=\"overflow-x:auto\"\u003e\n          \u003ctable\u003e\n            \u003cthead\u003e\u003ctr\u003e\u003cth class=\"opt\"\u003e#\u003c/th\u003e\u003cth\u003eProject\u003c/th\u003e\u003cth class=\"opt\"\u003eDiscipline\u003c/th\u003e\u003cth class=\"num\"\u003eYear\u003c/th\u003e\u003cth class=\"num opt\"\u003eMedia\u003c/th\u003e\u003cth class=\"num opt\"\u003eViews · 30d\u003c/th\u003e\u003cth class=\"opt\"\u003eShare\u003c/th\u003e\u003cth\u003e\u003c/th\u003e\u003c/tr\u003e\u003c/thead\u003e\n            \u003ctbody id=\"tProjects\"\u003e\u003c/tbody\u003e\n          \u003c/table\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"grid g2\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eNot on the site\u003c/div\u003e\u003cspan class=\"chip\"\u003eDrafts and hidden\u003c/span\u003e\u003c/div\u003e\n          \u003cul class=\"list\" id=\"draftList\"\u003e\u003c/ul\u003e\n        \u003c/div\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eHow a project goes live\u003c/div\u003e\u003c/div\u003e\n          \u003cdiv class=\"note\"\u003e\u003cb\u003eDrop the project folder\u003c/b\u003e in the box at the top (or upload manually), pick the details, add keywords, then \u003cb\u003ePublish\u003c/b\u003e. The panel makes the site images, names them for Google, and the project is live in about a minute. Google is told about it on its own, and \u003cb\u003eDrive sync\u003c/b\u003e keeps a copy in Drive. If anything fails, the Health page says so.\u003c/div\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n    \u003c/section\u003e\n\n    \u003c!-- ============ 04 FILE SERVER ============ --\u003e\n    \u003csection class=\"page\" data-page=\"files\"\u003e\n      \u003cdiv class=\"grid g4\" id=\"fileScores\"\u003e\u003c/div\u003e\n      \u003cdiv class=\"grid g12\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eWhere your files live\u003c/div\u003e\u003c/div\u003e\n          \u003cul class=\"roadmap\"\u003e\n            \u003cli class=\"done\"\u003e\u003cspan class=\"n\"\u003e1\u003c/span\u003e\u003cdiv\u003e\u003cb\u003eGoogle Drive\u003c/b\u003e\u003cp\u003eOne folder per project: your editable files and PNGs, plus a copy of everything published on the site (kept in step by Drive sync). 15 GB free, with a 30-day trash and version history.\u003c/p\u003e\u003c/div\u003e\u003cspan class=\"chip\"\u003eHome\u003c/span\u003e\u003c/li\u003e\n            \u003cli class=\"done\"\u003e\u003cspan class=\"n\"\u003e2\u003c/span\u003e\u003cdiv\u003e\u003cb\u003eGitHub\u003c/b\u003e\u003cp\u003eThe site\u0027s web-size copies (about 1 MB each), with every past version kept for good.\u003c/p\u003e\u003c/div\u003e\u003cspan class=\"chip\"\u003eBackup\u003c/span\u003e\u003c/li\u003e\n            \u003cli class=\"done\"\u003e\u003cspan class=\"n\"\u003e3\u003c/span\u003e\u003cdiv\u003e\u003cb\u003eCloudflare\u003c/b\u003e\u003cp\u003eServes the site fast worldwide. Rebuilt from GitHub on every publish.\u003c/p\u003e\u003c/div\u003e\u003cspan class=\"chip\"\u003eLive\u003c/span\u003e\u003c/li\u003e\n          \u003c/ul\u003e\n        \u003c/div\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eLargest files on the site\u003c/div\u003e\u003cspan class=\"chip real\" data-src=\"repo\"\u003eReal · 15 Dec\u003c/span\u003e\u003c/div\u003e\n          \u003ctable\u003e\u003cthead\u003e\u003ctr\u003e\u003cth\u003eFile\u003c/th\u003e\u003cth class=\"num\"\u003eSize\u003c/th\u003e\u003cth class=\"num\"\u003eLimit\u003c/th\u003e\u003c/tr\u003e\u003c/thead\u003e\u003ctbody id=\"tLargest\"\u003e\u003c/tbody\u003e\u003c/table\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"card\"\u003e\n        \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eLimits to keep in mind\u003c/div\u003e\u003cspan class=\"chip real\"\u003eReal\u003c/span\u003e\u003c/div\u003e\n        \u003cdl class=\"kv\"\u003e\n          \u003cdt\u003eOne file on the site\u003c/dt\u003e\u003cdd\u003eunder 25 MB (Cloudflare refuses bigger)\u003c/dd\u003e\n          \u003cdt\u003eImages\u003c/dt\u003e\u003cdd\u003eabout 2000px, WebP, under 1 MB\u003c/dd\u003e\n          \u003cdt\u003eFilms (MP4)\u003c/dt\u003e\u003cdd\u003eunder 20 MB\u003c/dd\u003e\n          \u003cdt\u003eFiles on the site\u003c/dt\u003e\u003cdd id=\"filesUsed\"\u003e20,000 max · 139 used\u003c/dd\u003e\n          \u003cdt\u003eSite builds\u003c/dt\u003e\u003cdd\u003e500 a month, free\u003c/dd\u003e\n          \u003cdt\u003eGoogle Drive\u003c/dt\u003e\u003cdd\u003e15 GB, shared with Gmail and Photos\u003c/dd\u003e\n        \u003c/dl\u003e\n      \u003c/div\u003e\n    \u003c/section\u003e\n\n    \u003c!-- ============ HEALTH ============ --\u003e\n    \u003csection class=\"page\" data-page=\"health\"\u003e\n      \u003cdiv class=\"grid g4\" id=\"healthScores\"\u003e\u003c/div\u003e\n      \u003cdiv class=\"card\" style=\"margin-bottom:20px\"\u003e\n        \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eHealth log\u003c/div\u003e\u003cdiv class=\"drive-actions\"\u003e\u003cspan class=\"chip\" id=\"healthRange\"\u003e—\u003c/span\u003e\u003cbutton class=\"btn primary\" id=\"healthCheckBtn\" type=\"button\"\u003eCheck now\u003c/button\u003e\u003c/div\u003e\u003c/div\u003e\n        \u003cdiv class=\"hgrid\" id=\"healthGrid\"\u003e\u003c/div\u003e\n        \u003cdiv class=\"hkey\"\u003e\u003cspan\u003e\u003ci style=\"background:var(--line-2)\"\u003e\u003c/i\u003eFine\u003c/span\u003e\u003cspan\u003e\u003ci style=\"background:var(--surface-2);box-shadow:0 0 0 1px var(--line-2) inset\"\u003e\u003c/i\u003eCouldn\u0027t check\u003c/span\u003e\u003cspan\u003e\u003ci style=\"background:var(--ni)\"\u003e\u003c/i\u003eNeeds a look\u003c/span\u003e\u003cspan\u003e\u003ci style=\"background:var(--poor)\"\u003e\u003c/i\u003eProblem\u003c/span\u003e\u003cspan\u003e\u003ci style=\"box-shadow:0 0 0 1px var(--line) inset\"\u003e\u003c/i\u003eNo check that time\u003c/span\u003e\u003cspan class=\"hkey-note\"\u003eLast 7 days here. Older checks are saved in the repo (panel-logs branch).\u003c/span\u003e\u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"card\" style=\"margin-bottom:20px\"\u003e\n        \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eNeeds attention\u003c/div\u003e\u003cspan class=\"chip\" id=\"healthIssuesCount\"\u003e—\u003c/span\u003e\u003c/div\u003e\n        \u003cdiv style=\"overflow-x:auto\"\u003e\u003ctable\u003e\u003cthead\u003e\u003ctr\u003e\u003cth\u003eStatus\u003c/th\u003e\u003cth\u003eCheck\u003c/th\u003e\u003cth\u003eWhere it comes from\u003c/th\u003e\u003cth\u003eWhat was found\u003c/th\u003e\u003c/tr\u003e\u003c/thead\u003e\u003ctbody id=\"tHealthIssues\"\u003e\u003c/tbody\u003e\u003c/table\u003e\u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"card\"\u003e\n        \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eAll checks\u003c/div\u003e\u003cdiv class=\"seg\" id=\"healthFilter\" role=\"group\" aria-label=\"Show checks by status\"\u003e\u003c/div\u003e\u003c/div\u003e\n        \u003cdiv class=\"scrollbox\"\u003e\u003ctable\u003e\u003cthead\u003e\u003ctr\u003e\u003cth\u003eStatus\u003c/th\u003e\u003cth\u003eCheck\u003c/th\u003e\u003cth\u003eWhere it comes from\u003c/th\u003e\u003cth\u003eResult\u003c/th\u003e\u003c/tr\u003e\u003c/thead\u003e\u003ctbody id=\"tHealthAll\"\u003e\u003c/tbody\u003e\u003c/table\u003e\u003c/div\u003e\n      \u003c/div\u003e\n    \u003c/section\u003e\n\n    \u003c!-- ============ DRIVE SYNC ============ --\u003e\n    \u003csection class=\"page\" data-page=\"drive\"\u003e\n      \u003cdiv class=\"grid g4\" id=\"driveScores\"\u003e\u003c/div\u003e\n      \u003cdiv class=\"grid g21\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eYour projects in Drive\u003c/div\u003e\u003cdiv class=\"drive-actions\" id=\"driveActions\"\u003e\u003c/div\u003e\u003c/div\u003e\n          \u003cdiv style=\"overflow-x:auto\"\u003e\u003ctable\u003e\u003cthead\u003e\u003ctr\u003e\u003cth\u003eProject\u003c/th\u003e\u003cth class=\"num\"\u003eFiles\u003c/th\u003e\u003cth class=\"num\"\u003eSize\u003c/th\u003e\u003cth\u003eStatus\u003c/th\u003e\u003cth\u003e\u003c/th\u003e\u003c/tr\u003e\u003c/thead\u003e\u003ctbody id=\"tDrive\"\u003e\u003c/tbody\u003e\u003c/table\u003e\u003c/div\u003e\n          \u003cdiv class=\"label\" id=\"driveProgress\" style=\"color:var(--muted);margin-top:12px;font-size:11px\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eFolders in your Drive\u003c/div\u003e\u003ca class=\"chip\" id=\"driveRootLink\" href=\"https://drive.google.com/drive/my-drive\" target=\"_blank\" rel=\"noopener\" style=\"text-decoration:none\"\u003eOpen ↗\u003c/a\u003e\u003c/div\u003e\n          \u003cul class=\"tree\" id=\"driveTree\"\u003e\u003c/ul\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"grid g2\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eRecent copies\u003c/div\u003e\u003cspan class=\"chip\"\u003eLast 7 days\u003c/span\u003e\u003c/div\u003e\n          \u003cul class=\"list\" id=\"driveRuns\"\u003e\u003c/ul\u003e\n        \u003c/div\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eHow it works\u003c/div\u003e\u003cspan class=\"chip real\"\u003eReal\u003c/span\u003e\u003c/div\u003e\n          \u003cdl class=\"kv\"\u003e\n            \u003cdt\u003eWhat is copied\u003c/dt\u003e\u003cdd\u003eevery project on the Work page\u003c/dd\u003e\n            \u003cdt\u003eWhich files\u003c/dt\u003e\u003cdd\u003eimages and films as published, plus details\u003c/dd\u003e\n            \u003cdt\u003eWhen\u003c/dt\u003e\u003cdd\u003eeach time you publish (no schedule)\u003c/dd\u003e\n            \u003cdt\u003eChanged file\u003c/dt\u003e\u003cdd\u003ereplaces the old one in place\u003c/dd\u003e\n            \u003cdt\u003eImage taken out\u003c/dt\u003e\u003cdd\u003etaken out of the copy too\u003c/dd\u003e\n            \u003cdt\u003eChange history\u003c/dt\u003e\u003cdd\u003edated list in each project folder\u003c/dd\u003e\n            \u003cdt\u003ePanel can see\u003c/dt\u003e\u003cdd\u003eonly the folders it made\u003c/dd\u003e\n          \u003c/dl\u003e\n          \u003cdiv class=\"note\" id=\"driveConn\" style=\"margin-top:16px\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n    \u003c/section\u003e\n\n    \u003c!-- ============ TRASH ============ --\u003e\n    \u003csection class=\"page\" data-page=\"trash\"\u003e\n      \u003cdiv class=\"card\"\u003e\n        \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eTrash\u003c/div\u003e\u003cspan class=\"chip\"\u003eRestore or delete forever\u003c/span\u003e\u003c/div\u003e\n        \u003cul class=\"list\" id=\"trashList\"\u003e\u003c/ul\u003e\n      \u003c/div\u003e\n    \u003c/section\u003e\n\n    \u003c!-- ============ SITE TEXT (was Pages CMS \"Site information\") ============ --\u003e\n    \u003csection class=\"page\" data-page=\"sitetext\"\u003e\n      \u003cdiv class=\"ed-top\"\u003e\n        \u003cspan class=\"hint\" style=\"max-width:560px\"\u003eYour homepage description for Google, contact details, the Studio page and the Services page with its prices. Saved changes are live in about a minute.\u003c/span\u003e\n        \u003cdiv class=\"ed-top-r\"\u003e\u003cspan class=\"chip\" id=\"stState\"\u003eLoading…\u003c/span\u003e\u003cbutton class=\"btn primary\" id=\"stSave\" type=\"button\" disabled\u003eSave changes\u003c/button\u003e\u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"note warnbox bad\" id=\"stBlocked\" hidden\u003e\u003c/div\u003e\n      \u003cdiv class=\"grid g2\" style=\"margin-bottom:20px\"\u003e\n        \u003cdiv\u003e\n          \u003cdiv class=\"card\" style=\"margin-bottom:20px\"\u003e\n            \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eHomepage\u003c/div\u003e\u003c/div\u003e\n            \u003cdiv class=\"field\"\u003e\u003clabel for=\"stMeta\"\u003eDescription in Google and link previews\u003c/label\u003e\u003ctextarea id=\"stMeta\" data-k=\"metaDescription\" rows=\"3\" maxlength=\"320\"\u003e\u003c/textarea\u003e\u003cdiv class=\"hint\"\u003e\u003cspan id=\"stMetaCount\"\u003e0\u003c/span\u003e characters. Google shows about 155.\u003c/div\u003e\u003c/div\u003e\n          \u003c/div\u003e\n          \u003cdiv class=\"card\"\u003e\n            \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eContact\u003c/div\u003e\u003c/div\u003e\n            \u003cdiv class=\"field\"\u003e\u003clabel for=\"stEmail\"\u003eContact email\u003c/label\u003e\u003cinput id=\"stEmail\" data-k=\"email\" type=\"email\" maxlength=\"120\" autocomplete=\"off\"\u003e\u003c/div\u003e\n            \u003cdiv class=\"field\"\u003e\u003clabel\u003eSocial links \u003cspan class=\"opt\"\u003eshown in the contact panel, in this order\u003c/span\u003e\u003c/label\u003e\u003cdiv id=\"stSocials\" class=\"stlist\"\u003e\u003c/div\u003e\u003cdiv class=\"addrow\"\u003e\u003cbutton class=\"btn\" type=\"button\" data-add=\"socials\"\u003e+ Add a social link\u003c/button\u003e\u003c/div\u003e\u003c/div\u003e\n          \u003c/div\u003e\n        \u003c/div\u003e\n        \u003cdiv\u003e\n          \u003cdiv class=\"card\" style=\"margin-bottom:20px\"\u003e\n            \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eStudio page\u003c/div\u003e\u003c/div\u003e\n            \u003cdiv class=\"field\"\u003e\u003clabel for=\"stHead\"\u003eStatement (the large headline)\u003c/label\u003e\u003ctextarea id=\"stHead\" data-k=\"aboutHeadline\" rows=\"2\" maxlength=\"300\"\u003e\u003c/textarea\u003e\u003c/div\u003e\n            \u003cdiv class=\"field\"\u003e\u003clabel for=\"stIntro\"\u003eIntroduction\u003c/label\u003e\u003ctextarea id=\"stIntro\" data-k=\"aboutIntro\" rows=\"5\" maxlength=\"2000\"\u003e\u003c/textarea\u003e\u003c/div\u003e\n            \u003cdiv class=\"field\"\u003e\u003clabel for=\"stApproach\"\u003e[Approach]\u003c/label\u003e\u003ctextarea id=\"stApproach\" data-k=\"aboutApproach\" rows=\"4\" maxlength=\"2000\"\u003e\u003c/textarea\u003e\u003c/div\u003e\n          \u003c/div\u003e\n          \u003cdiv class=\"card\" style=\"margin-bottom:20px\"\u003e\n            \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003e[Principles]\u003c/div\u003e\u003cspan class=\"chip\"\u003eThree or four reads best\u003c/span\u003e\u003c/div\u003e\n            \u003cdiv id=\"stPrinciples\" class=\"stlist\"\u003e\u003c/div\u003e\u003cdiv class=\"addrow\"\u003e\u003cbutton class=\"btn\" type=\"button\" data-add=\"principles\"\u003e+ Add a principle\u003c/button\u003e\u003c/div\u003e\n          \u003c/div\u003e\n          \u003cdiv class=\"card\"\u003e\n            \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003e[Disciplines]\u003c/div\u003e\u003c/div\u003e\n            \u003cdiv id=\"stCaps\" class=\"stlist\"\u003e\u003c/div\u003e\u003cdiv class=\"addrow\"\u003e\u003cbutton class=\"btn\" type=\"button\" data-add=\"capabilities\"\u003e+ Add a discipline\u003c/button\u003e\u003c/div\u003e\n          \u003c/div\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"card\"\u003e\n        \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003e[Experience]\u003c/div\u003e\u003cspan class=\"chip\"\u003eNewest first\u003c/span\u003e\u003c/div\u003e\n        \u003cdiv id=\"stExp\" class=\"stlist\"\u003e\u003c/div\u003e\u003cdiv class=\"addrow\"\u003e\u003cbutton class=\"btn\" type=\"button\" data-add=\"experience\"\u003e+ Add a role\u003c/button\u003e\u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv id=\"stServices\"\u003e\n      \u003ch2 class=\"sthead\"\u003eServices page\u003c/h2\u003e\n      \u003cdiv class=\"grid g2\" style=\"margin-bottom:20px\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eTop of the page\u003c/div\u003e\u003ca class=\"chip\" href=\"https://brandsbykasun.com/services/\" target=\"_blank\" rel=\"noopener\"\u003eOpen the page\u003c/a\u003e\u003c/div\u003e\n          \u003cdiv class=\"field\"\u003e\u003clabel for=\"svHead\"\u003eStatement (the large headline)\u003c/label\u003e\u003ctextarea id=\"svHead\" data-k=\"servicesHeadline\" rows=\"2\" maxlength=\"200\"\u003e\u003c/textarea\u003e\u003c/div\u003e\n          \u003cdiv class=\"field\"\u003e\u003clabel for=\"svIntro\"\u003eIntroduction\u003c/label\u003e\u003ctextarea id=\"svIntro\" data-k=\"servicesIntro\" rows=\"5\" maxlength=\"2000\"\u003e\u003c/textarea\u003e\u003c/div\u003e\n        \u003c/div\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eUnder the packages\u003c/div\u003e\u003c/div\u003e\n          \u003cdiv class=\"field\"\u003e\u003clabel for=\"svNote\"\u003eNote under the prices\u003c/label\u003e\u003ctextarea id=\"svNote\" data-k=\"packagesNote\" rows=\"3\" maxlength=\"400\"\u003e\u003c/textarea\u003e\u003c/div\u003e\n          \u003cdiv class=\"field\"\u003e\u003clabel for=\"svCta\"\u003e[Start a project] text\u003c/label\u003e\u003ctextarea id=\"svCta\" data-k=\"servicesCta\" rows=\"3\" maxlength=\"400\"\u003e\u003c/textarea\u003e\u003cdiv class=\"hint\"\u003eThe \"Start a project\" button below it opens your contact panel.\u003c/div\u003e\u003c/div\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"card\" style=\"margin-bottom:20px\"\u003e\n        \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003e[Packages]\u003c/div\u003e\u003cspan class=\"chip\"\u003ePrices in US dollars, shown as \"From $…\"\u003c/span\u003e\u003c/div\u003e\n        \u003cdiv id=\"stPkgs\" class=\"stlist\"\u003e\u003c/div\u003e\u003cdiv class=\"addrow\"\u003e\u003cbutton class=\"btn\" type=\"button\" data-add=\"packages\"\u003e+ Add a package\u003c/button\u003e\u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"grid g2\" style=\"margin-bottom:20px\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003e[Process]\u003c/div\u003e\u003cspan class=\"chip\"\u003eNumbered in this order\u003c/span\u003e\u003c/div\u003e\n          \u003cdiv id=\"stProcess\" class=\"stlist\"\u003e\u003c/div\u003e\u003cdiv class=\"addrow\"\u003e\u003cbutton class=\"btn\" type=\"button\" data-add=\"process\"\u003e+ Add a step\u003c/button\u003e\u003c/div\u003e\n        \u003c/div\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003e[Good to know]\u003c/div\u003e\u003c/div\u003e\n          \u003cdiv id=\"stTerms\" class=\"stlist\"\u003e\u003c/div\u003e\u003cdiv class=\"addrow\"\u003e\u003cbutton class=\"btn\" type=\"button\" data-add=\"terms\"\u003e+ Add a line\u003c/button\u003e\u003c/div\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"card\" style=\"margin-bottom:20px\"\u003e\n        \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003e[Client words]\u003c/div\u003e\u003cspan class=\"chip\"\u003eShown only when there\u0027s at least one\u003c/span\u003e\u003c/div\u003e\n        \u003cdiv id=\"stQuotes\" class=\"stlist\"\u003e\u003c/div\u003e\u003cdiv class=\"addrow\"\u003e\u003cbutton class=\"btn\" type=\"button\" data-add=\"testimonials\"\u003e+ Add a client quote\u003c/button\u003e\u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"card\"\u003e\n        \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003e[Questions]\u003c/div\u003e\u003cspan class=\"chip\"\u003eAnswers what clients search\u003c/span\u003e\u003c/div\u003e\n        \u003cdiv id=\"stFaq\" class=\"stlist\"\u003e\u003c/div\u003e\u003cdiv class=\"addrow\"\u003e\u003cbutton class=\"btn\" type=\"button\" data-add=\"faq\"\u003e+ Add a question\u003c/button\u003e\u003c/div\u003e\n      \u003c/div\u003e\n      \u003c/div\u003e\n    \u003c/section\u003e\n\n    \u003c!-- ============ 05 UPLOAD / EDIT A PROJECT ============ --\u003e\n    \u003csection class=\"page\" data-page=\"editor\"\u003e\n      \u003cdiv class=\"ed-top\"\u003e\n        \u003ca class=\"btn\" href=\"#projects\"\u003e← All projects\u003c/a\u003e\n        \u003cdiv class=\"ed-top-r\"\u003e\u003cspan class=\"chip\" id=\"edState\"\u003eNew project\u003c/span\u003e\u003cbutton class=\"btn\" id=\"edSave\" type=\"button\" disabled title=\"Keeps your work without putting it on the site. Save as often as you like.\"\u003eSave draft\u003c/button\u003e\u003cbutton class=\"btn primary\" id=\"edPublish\" type=\"button\" disabled\u003ePublish\u003c/button\u003e\u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"note warnbox bad\" id=\"edBlocked\" hidden\u003e\u003c/div\u003e\n      \u003cdiv class=\"card\" id=\"dropCard\" style=\"margin-bottom:20px\"\u003e\n        \u003cdiv id=\"drop\" tabindex=\"0\" role=\"button\" aria-label=\"Add or replace images (PNG or JPG)\"\u003e\n          \u003cstrong id=\"dropTitle\"\u003eDrop your images here\u003c/strong\u003e\n          \u003cspan id=\"dropHint\"\u003eOr click to choose. PNG or JPG. Number them 01, 02, 03… and the panel keeps that order. The first image is the hero and the Work thumbnail.\u003c/span\u003e\n        \u003c/div\u003e\n        \u003cinput id=\"picker\" type=\"file\" multiple accept=\".png,.jpg,.jpeg,image/png,image/jpeg\" hidden\u003e\n        \u003cdiv class=\"progress\" id=\"progress\"\u003e\u003ci\u003e\u003c/i\u003e\u003c/div\u003e\n        \u003cdiv id=\"orderNote\" hidden\u003e\u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"card\" id=\"upCard\" hidden style=\"margin-bottom:20px\"\u003e\n        \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\" id=\"upTitle\"\u003eUploading\u003c/div\u003e\u003cspan class=\"chip\" id=\"upSum\"\u003e\u003c/span\u003e\u003c/div\u003e\n        \u003cdiv id=\"upList\"\u003e\u003c/div\u003e\n        \u003cdiv id=\"upFoot\"\u003e\u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"grid g21\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eImages\u003c/div\u003e\u003cdiv class=\"edtools\"\u003e\u003cbutton type=\"button\" class=\"btn small\" id=\"descAll\" hidden title=\"Cloudflare reads each image and writes a short description; you can edit every one\"\u003eDescribe images\u003c/button\u003e\u003cspan class=\"chip\" id=\"edCount\"\u003e0 images\u003c/span\u003e\u003c/div\u003e\u003c/div\u003e\n          \u003cdiv id=\"pgrid\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n        \u003cdiv\u003e\n          \u003cdiv class=\"card\" style=\"margin-bottom:20px\"\u003e\n            \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eProject details\u003c/div\u003e\u003c/div\u003e\n            \u003cdiv class=\"field\"\u003e\u003clabel for=\"fTitle\"\u003eProject name\u003c/label\u003e\u003cinput id=\"fTitle\" type=\"text\" maxlength=\"120\" autocomplete=\"off\" placeholder=\"Project name\"\u003e\u003c/div\u003e\n            \u003cdiv class=\"field\"\u003e\u003clabel for=\"fIdea\"\u003eThe idea\u003c/label\u003e\u003ctextarea id=\"fIdea\" rows=\"2\" maxlength=\"600\" placeholder=\"One line on the thinking behind it\"\u003e\u003c/textarea\u003e\u003c/div\u003e\n            \u003cdiv class=\"field\"\u003e\u003clabel for=\"fOverview\"\u003eProject overview\u003c/label\u003e\u003ctextarea id=\"fOverview\" rows=\"6\" maxlength=\"4000\" placeholder=\"What the project is and what you made\"\u003e\u003c/textarea\u003e\u003c/div\u003e\n            \u003cdiv class=\"row2\"\u003e\n              \u003cdiv class=\"field\"\u003e\u003clabel for=\"fIndustry\"\u003eIndustry\u003c/label\u003e\u003cselect id=\"fIndustry\"\u003e\u003c/select\u003e\u003cinput id=\"fIndustryNew\" type=\"text\" maxlength=\"60\" placeholder=\"New industry\" hidden\u003e\u003c/div\u003e\n              \u003cdiv class=\"field\"\u003e\u003clabel for=\"fDiscipline\"\u003eDiscipline\u003c/label\u003e\u003cselect id=\"fDiscipline\"\u003e\u003c/select\u003e\u003cinput id=\"fDisciplineNew\" type=\"text\" maxlength=\"80\" placeholder=\"New discipline\" hidden\u003e\u003c/div\u003e\n            \u003c/div\u003e\n            \u003cdiv class=\"hint\" style=\"margin:-8px 0 16px\"\u003eOn the project page it reads \u003cb id=\"fDisciplineShow\"\u003eIndustry · Discipline\u003c/b\u003e.\u003c/div\u003e\n            \u003cdiv class=\"field\"\u003e\u003clabel\u003eScope \u003cspan class=\"opt\"\u003epick all that apply\u003c/span\u003e\u003c/label\u003e\u003cdiv class=\"chipset\" id=\"fScope\"\u003e\u003c/div\u003e\u003cdiv class=\"addrow\"\u003e\u003cinput id=\"fScopeNew\" type=\"text\" maxlength=\"60\" placeholder=\"Add to scope\"\u003e\u003cbutton class=\"btn\" id=\"fScopeAdd\" type=\"button\"\u003eAdd\u003c/button\u003e\u003c/div\u003e\u003c/div\u003e\n            \u003cdiv class=\"row2\"\u003e\n              \u003cdiv class=\"field\"\u003e\u003clabel for=\"fYear\"\u003eYear\u003c/label\u003e\u003cselect id=\"fYear\"\u003e\u003c/select\u003e\u003c/div\u003e\n              \u003cdiv class=\"field\"\u003e\u003clabel for=\"fCategory\"\u003eWork page filter\u003c/label\u003e\u003cselect id=\"fCategory\"\u003e\u003c/select\u003e\u003c/div\u003e\n            \u003c/div\u003e\n            \u003cdiv class=\"field\"\u003e\u003clabel for=\"fClient\"\u003eClient\u003c/label\u003e\u003cselect id=\"fClient\"\u003e\u003c/select\u003e\u003cinput id=\"fClientNew\" type=\"text\" maxlength=\"120\" placeholder=\"New client name\" hidden\u003e\u003c/div\u003e\n            \u003cdiv class=\"field\"\u003e\u003clabel for=\"fClientUrl\"\u003eClient website \u003cspan class=\"opt\"\u003eoptional\u003c/span\u003e\u003c/label\u003e\u003cinput id=\"fClientUrl\" type=\"url\" maxlength=\"300\" placeholder=\"https://\" autocomplete=\"off\"\u003e\u003cdiv class=\"hint\" id=\"fClientUrlHint\"\u003eMakes the client name on the project page a link to their site. Leave it empty if they don\u0027t have one.\u003c/div\u003e\u003c/div\u003e\n          \u003c/div\u003e\n          \u003cdiv class=\"card\" style=\"margin-bottom:20px\"\u003e\n            \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eKeywords\u003c/div\u003e\u003cspan class=\"chip\" id=\"kwCount\"\u003e0 / 10\u003c/span\u003e\u003c/div\u003e\n            \u003cdiv class=\"tagbox\" id=\"kwBox\"\u003e\u003cinput id=\"kwInput\" type=\"text\" maxlength=\"40\" placeholder=\"Type a keyword, press Enter\" autocomplete=\"off\"\u003e\u003c/div\u003e\n            \u003cdiv class=\"kwsugg-label\"\u003eSuggestions: click to add\u003c/div\u003e\n            \u003cdiv class=\"chipset\" id=\"kwSugg\"\u003e\u003c/div\u003e\n            \u003cdiv class=\"hint\" style=\"margin-top:8px\"\u003eUp to 10, like hashtags. Google doesn\u0027t read hashtags, so the panel works them into what Google does read: the page title, its description, the image file names and the image descriptions.\u003c/div\u003e\n          \u003c/div\u003e\n          \u003cdiv class=\"card\"\u003e\n            \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eHow it shows on Google\u003c/div\u003e\u003c/div\u003e\n            \u003cdiv class=\"serp\" id=\"serp\"\u003e\u003c/div\u003e\n          \u003c/div\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n    \u003c/section\u003e\n    \u003c!-- ============ 07 PERFORMANCE ============ --\u003e\n    \u003csection class=\"page\" data-page=\"performance\"\u003e\n      \u003cdiv class=\"grid g4\" id=\"perfScores\"\u003e\u003c/div\u003e\n      \u003cdiv class=\"grid g21\"\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eLoading time (LCP) per day\u003c/div\u003e\u003cdiv class=\"chips\"\u003e\u003cspan class=\"chip sample\" data-src=\"vitalsDaily\"\u003eNo data\u003c/span\u003e\u003cspan class=\"chip\" id=\"lcpRange\"\u003eLast 14 days\u003c/span\u003e\u003c/div\u003e\u003c/div\u003e\n          \u003cdiv class=\"legend\" id=\"lcpLegend\"\u003e\u003cspan\u003e\u003ci\u003e\u003c/i\u003ePhones\u003c/span\u003e\u003cspan\u003e\u003ci class=\"dash\"\u003e\u003c/i\u003eDesktop\u003c/span\u003e\u003c/div\u003e\n          \u003cdiv id=\"chLcp\"\u003e\u003c/div\u003e\n        \u003c/div\u003e\n        \u003cdiv class=\"card\"\u003e\n          \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eSite checks\u003c/div\u003e\u003cspan class=\"chip real\"\u003eReal\u003c/span\u003e\u003c/div\u003e\n          \u003cul class=\"list\"\u003e\n            \u003cli\u003e\u003cspan class=\"status live good\"\u003ePass\u003c/span\u003e\u003cspan class=\"t\"\u003eSite audit, 7 pages × 6 sizes\u003c/span\u003e\u003cspan class=\"end\"\u003e14 Dec\u003c/span\u003e\u003c/li\u003e\n            \u003cli\u003e\u003cspan class=\"status live good\"\u003ePass\u003c/span\u003e\u003cspan class=\"t\"\u003eNo text under 11px on phones\u003c/span\u003e\u003cspan class=\"end\"\u003e14 Dec\u003c/span\u003e\u003c/li\u003e\n            \u003cli\u003e\u003cspan class=\"status live good\"\u003ePass\u003c/span\u003e\u003cspan class=\"t\"\u003eTap targets 24px or more\u003c/span\u003e\u003cspan class=\"end\"\u003e14 Dec\u003c/span\u003e\u003c/li\u003e\n            \u003cli\u003e\u003cspan class=\"status live good\"\u003ePass\u003c/span\u003e\u003cspan class=\"t\"\u003eSitemap read by Google\u003c/span\u003e\u003cspan class=\"end\"\u003e15 Dec\u003c/span\u003e\u003c/li\u003e\n          \u003c/ul\u003e\n        \u003c/div\u003e\n      \u003c/div\u003e\n      \u003cdiv class=\"card\"\u003e\n        \u003cdiv class=\"card-head\"\u003e\u003cdiv class=\"label\"\u003eSpeed per page\u003c/div\u003e\u003cspan class=\"chip sample\" data-src=\"vitalsPages\"\u003eNo data\u003c/span\u003e\u003c/div\u003e\n        \u003cdiv style=\"overflow-x:auto\"\u003e\u003ctable\u003e\u003cthead\u003e\u003ctr\u003e\u003cth\u003ePage\u003c/th\u003e\u003cth class=\"num\"\u003eLoading (LCP)\u003c/th\u003e\u003cth class=\"num\"\u003eResponse (INP)\u003c/th\u003e\u003cth class=\"num\"\u003eStability (CLS)\u003c/th\u003e\u003cth\u003eRating\u003c/th\u003e\u003c/tr\u003e\u003c/thead\u003e\u003ctbody id=\"tSpeed\"\u003e\u003c/tbody\u003e\u003c/table\u003e\u003c/div\u003e\n      \u003c/div\u003e\n    \u003c/section\u003e\n\n  \u003c/main\u003e\n\u003c/div\u003e\n\u003cdialog id=\"confirmDlg\"\u003e\u003cform method=\"dialog\"\u003e\u003ch3 id=\"cfTitle\"\u003e\u003c/h3\u003e\u003cp id=\"cfText\"\u003e\u003c/p\u003e\u003cdiv class=\"dlg-actions\"\u003e\u003cbutton class=\"btn\" id=\"cfNo\" value=\"no\"\u003eCancel\u003c/button\u003e\u003cbutton class=\"btn danger\" id=\"cfYes\" value=\"yes\"\u003eDelete\u003c/button\u003e\u003c/div\u003e\u003c/form\u003e\u003c/dialog\u003e\n\n\u003cdiv id=\"toast\" role=\"status\" aria-live=\"polite\"\u003e\u003c/div\u003e\n\u003cdiv id=\"tip\" aria-hidden=\"true\"\u003e\u003c/div\u003e\n\n\u003cscript\u003e\n(() =\u003e {\n  const $ = (id) =\u003e document.getElementById(id);\n  const esc = (s) =\u003e String(s).replace(/[\u0026\u003c\u003e\"\u0027]/g, (c) =\u003e ({ \u0027\u0026\u0027: \u0027\u0026amp;\u0027, \u0027\u003c\u0027: \u0027\u0026lt;\u0027, \u0027\u003e\u0027: \u0027\u0026gt;\u0027, \u0027\"\u0027: \u0027\u0026quot;\u0027, \"\u0027\": \u0027\u0026#39;\u0027 }[c]));\n  const fmt = (n) =\u003e Number(n).toLocaleString(\u0027en-US\u0027);\n\n  // ================= DATA =================\n  // The page starts with a snapshot (real) and example figures (sample). When it\u0027s served\n  // online by the panel Worker, /api/summary replaces them with live figures (see applyLive).\n  const today = new Date();\n  const LIVE = {};   // section name → true once live figures arrived\n  const dayLabel = (d) =\u003e d.toLocaleDateString(\u0027en-US\u0027, { weekday: \u0027short\u0027, timeZone: \u0027UTC\u0027 });\n  const dateLabel = (d) =\u003e d.toLocaleDateString(\u0027en-GB\u0027, { day: \u0027numeric\u0027, month: \u0027short\u0027, timeZone: \u0027UTC\u0027 });\n  const daysBack = (n) =\u003e { const d = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate(), 12)); d.setUTCDate(d.getUTCDate() - n); return d; };\n  const sum = (list, f) =\u003e list.reduce((s, x) =\u003e s + (f ? f(x) : x), 0);\n  const pct = (part, whole) =\u003e (whole ? Math.round((part / whole) * 100) : 0);\n\n  // REAL snapshot (GitHub, 15 Dec 2026), newest first like the site\n  let PROJECTS = [\n    { slug: \u0027gudfellas\u0027, title: \u0027Gudfellas Studio\u0027, discipline: \u0027Creative studio · Brand identity\u0027, year: 2026, media: 9 },\n    { slug: \u0027formwork\u0027, title: \u0027Formwork Architects\u0027, discipline: \u0027Architecture · Studio identity\u0027, year: 2025, media: 8 },\n    { slug: \u0027aterra\u0027, title: \u0027Aterra\u0027, discipline: \u0027Furniture · Brand identity\u0027, year: 2026, media: 8 },\n  ];\n  const MB = 1048576;\n  let REPO = {\n    files: 139, bytes: 7.8 * MB, media: 119, mediaBytes: 7.5 * MB, historyKB: 22 * 1024,\n    largest: [\n      { path: \u0027assets/Stduio-00.mp4\u0027, bytes: 1.54 * MB }, { path: \u0027assets/Studio-03-1920.webp\u0027, bytes: 0.24 * MB },\n      { path: \u0027assets/Aterra-06-1920.webp\u0027, bytes: 0.22 * MB }, { path: \u0027assets/Aterra-01-1920.webp\u0027, bytes: 0.19 * MB },\n      { path: \u0027assets/Studio-03.webp\u0027, bytes: 0.19 * MB },\n    ],\n  };\n  // Visitor figures: empty until real ones arrive from /api/summary. No made-up numbers, ever.\n  let DAYS = [];\n  let HOURS24 = new Array(24).fill(0);\n  let PAGES = [];\n  let SOURCES = [];\n  let COUNTRIES = [];\n  let DEVICES = [];\n  let VITALS = { lcp: null, inp: null, cls: null, samples: 0 };   // lcp and inp in ms\n  let VDAILY = { labels: [], series: [{ name: \u0027All visitors\u0027, values: [], style: 1, fill: true }] };\n  let VPAGES = [];\n  let STATS_FROM = null;   // the clean start: figures count from this moment\n\n  // Friendly names for paths\n  function pageTitle(path) {\n    const clean = path.replace(/\\/index\\.html$/, \u0027/\u0027).replace(/([^/])$/, \u0027$1/\u0027);\n    const fixed = { \u0027/\u0027: \u0027Home\u0027, \u0027/work/\u0027: \u0027Work\u0027, \u0027/services/\u0027: \u0027Services\u0027, \u0027/about/\u0027: \u0027Studio\u0027, \u0027/contact/\u0027: \u0027Contact\u0027, \u0027/404.html/\u0027: \u0027Page not found\u0027 };\n    if (fixed[clean]) return fixed[clean];\n    const m = clean.match(/^\\/projects\\/([^/]+)\\/$/);\n    if (m) { const p = PROJECTS.find((x) =\u003e x.slug === m[1]); return p ? p.title : m[1]; }\n    return path;\n  }\n  function viewsFor(path) {\n    return sum(PAGES.filter((p) =\u003e p.path.replace(/([^/])$/, \u0027$1/\u0027) === path), (p) =\u003e p.views);\n  }\n  // Cloudflare Web Analytics reports LCP and INP in microseconds (checked on live data,\n  // 15 Dec 2026: LCP 704000 = 0.7 s); CLS is a plain number.\n  const toMs = (v) =\u003e (v == null ? null : v / 1000);\n  const toCls = (v) =\u003e (v == null ? null : v);\n  const countryName = (() =\u003e {\n    let names = null;\n    try { names = new Intl.DisplayNames([\u0027en\u0027], { type: \u0027region\u0027 }); } catch (e) {}\n    return (code) =\u003e { if (!code || code.length !== 2 || !names) return code || \u0027Unknown\u0027; try { return names.of(code.toUpperCase()) || code; } catch (e) { return code; } };\n  })();\n\n  function applyLive(d) {\n    STATS_FROM = d.statsFrom || null;\n    if (d.projects \u0026\u0026 d.projects.length) { PROJECTS = d.projects; LIVE.projects = true; }\n    if (d.repo) { REPO = d.repo; LIVE.repo = true; }\n    if (d.traffic) { DAYS = d.traffic.map((r) =\u003e ({ date: new Date(r.date + \u0027T12:00:00Z\u0027), visits: r.visits, views: r.views })); LIVE.traffic = true; }\n    if (d.pages) { PAGES = d.pages.filter((p) =\u003e p.path); LIVE.pages = true; }\n    if (d.sources) {\n      const merged = {};\n      d.sources.forEach((s) =\u003e { const n = !s.name || s.name === \u0027brandsbykasun.com\u0027 ? \u0027Direct or internal\u0027 : s.name.replace(/^www\\./, \u0027\u0027); merged[n] = (merged[n] || 0) + s.visits; });\n      SOURCES = Object.entries(merged).map(([name, visits]) =\u003e ({ name, visits })).filter((s) =\u003e s.visits \u003e 0).sort((a, b) =\u003e b.visits - a.visits);\n      LIVE.sources = true;\n    }\n    if (d.countries) { COUNTRIES = d.countries.filter((c) =\u003e c.visits \u003e 0).map((c) =\u003e ({ name: countryName(c.name), visits: c.visits })); LIVE.countries = true; }\n    if (d.devices) { DEVICES = d.devices; LIVE.devices = true; }\n    if (d.hours) { HOURS24 = d.hours; LIVE.hours = true; }\n    // vitals can be null when there aren\u0027t enough visits yet: still \"live\", just empty.\n    if (\u0027vitals\u0027 in d \u0026\u0026 !(d.errors || {}).vitals) {\n      VITALS = d.vitals ? { lcp: toMs(d.vitals.lcp), inp: toMs(d.vitals.inp), cls: toCls(d.vitals.cls), samples: d.vitals.samples } : { lcp: null, inp: null, cls: null, samples: 0 };\n      LIVE.vitals = true;\n    }\n    if (d.vitalsDaily) {\n      VDAILY = { labels: d.vitalsDaily.map((r) =\u003e dateLabel(new Date(r.date + \u0027T12:00:00Z\u0027))),\n        series: [{ name: \u0027All visitors\u0027, values: d.vitalsDaily.map((r) =\u003e +((toMs(r.lcp) || 0) / 1000).toFixed(2)), style: 1, fill: true }] };\n      LIVE.vitalsDaily = true;\n    }\n    if (d.vitalsPages) { VPAGES = d.vitalsPages.map((r) =\u003e ({ path: r.path, lcp: toMs(r.lcp), inp: toMs(r.inp), cls: toCls(r.cls) })); LIVE.vitalsPages = true; }\n\n    const time = new Date(d.generated || Date.now()).toLocaleTimeString(\u0027en-GB\u0027, { hour: \u00272-digit\u0027, minute: \u00272-digit\u0027 });\n    const notLive = Object.keys(d.errors || {});\n    $(\u0027sideFoot\u0027).innerHTML = `\u003cb\u003e● Live\u003c/b\u003e · updated ${time}.${STATS_FROM ? ` Counting since ${sinceText()}.` : \u0027\u0027}${d.botsExcluded === false ? \u0027 Bots included.\u0027 : \u0027\u0027}` +\n      (notLive.length ? ` Still sample: ${esc(notLive.join(\u0027, \u0027))}.` : \u0027\u0027);\n    Object.keys(drawn).forEach((k) =\u003e delete drawn[k]);\n    route();\n  }\n  function markLive() {\n    document.querySelectorAll(\u0027.chip[data-src]\u0027).forEach((c) =\u003e {\n      if (!LIVE[c.dataset.src]) return;\n      c.textContent = c.dataset.live || \u0027Live\u0027;\n      c.classList.remove(\u0027sample\u0027); c.classList.add(\u0027real\u0027);\n    });\n  }\n\n  // ================= CHARTS =================\n  function niceMax(v) {\n    if (!(v \u003e 0)) return 10;\n    const p = Math.pow(10, Math.floor(Math.log10(v))); const n = v / p;\n    return (n \u003c= 1 ? 1 : n \u003c= 2 ? 2 : n \u003c= 2.5 ? 2.5 : n \u003c= 5 ? 5 : 10) * p;\n  }\n  function smooth(pts) {\n    if (!pts.length) return \u0027\u0027;\n    let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;\n    for (let i = 0; i \u003c pts.length - 1; i++) {\n      const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2, t = 0.18;\n      const c1 = [p1[0] + (p2[0] - p0[0]) * t, p1[1] + (p2[1] - p0[1]) * t];\n      const c2 = [p2[0] - (p3[0] - p1[0]) * t, p2[1] - (p3[1] - p1[1]) * t];\n      d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;\n    }\n    return d;\n  }\n  // series: [{values, name, style: 1|2, fill}]; unit is shown in tooltips.\n  // Drawn at the element\u0027s real pixel width (1 SVG unit = 1 px), so lines and labels are\n  // the same size in every chart. Style: thin green line + soft green glow, dotted guides,\n  // a dot on the latest value, and a hover guide with the values of that column.\n  function lineChart(el, { labels, series, width = 720, height = 240, steps = 4, unit = \u0027\u0027, every = 1, max }) {\n    if (!labels.length) { el.innerHTML = \u0027\u003cdiv class=\"empty\"\u003eNo data yet.\u003c/div\u003e\u0027; return; }\n    const gid = el.id || \u0027c\u0027;\n    const W = Math.max(240, Math.round(el.clientWidth || width));\n    const H = height;\n    const pad = { l: 34, r: 12, t: 14, b: 28 };\n    const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;\n    const top = max || niceMax(Math.max(...series.flatMap((s) =\u003e s.values)) * 1.05);\n    // pick 4 or 5 guide lines so the scale shows whole numbers where possible\n    if (!max \u0026\u0026 top % steps !== 0 \u0026\u0026 top % 5 === 0) steps = 5;\n    if (!max \u0026\u0026 top \u003c steps) steps = Math.max(1, top);   // tiny counts: no half-visits on the scale\n    const x = (i) =\u003e pad.l + (labels.length === 1 ? iw / 2 : (i * iw) / (labels.length - 1));\n    const y = (v) =\u003e pad.t + ih - (Math.min(v, top) / top) * ih;\n    const f1 = (n) =\u003e n.toFixed(1);\n    // keep x labels at least ~52px apart\n    const step = Math.max(every, Math.ceil((labels.length * 52) / iw));\n    let svg = \u0027\u0027;\n    for (let k = 0; k \u003c= steps; k++) {\n      const v = (top * k) / steps, yy = f1(y(v));\n      svg += `\u003cline class=\"${k === 0 ? \u0027base\u0027 : \u0027grid-l\u0027}\" x1=\"${pad.l}\" x2=\"${W - pad.r}\" y1=\"${yy}\" y2=\"${yy}\"/\u003e`;\n      svg += `\u003ctext class=\"ax\" x=\"${pad.l - 10}\" y=\"${f1(+yy + 3.5)}\" text-anchor=\"end\"\u003e${+v.toFixed(2)}\u003c/text\u003e`;\n    }\n    labels.forEach((l, i) =\u003e {\n      if (i % step === 0 || i === labels.length - 1) {\n        const anchor = i === 0 ? \u0027start\u0027 : i === labels.length - 1 ? \u0027end\u0027 : \u0027middle\u0027;\n        svg += `\u003ctext class=\"ax\" x=\"${f1(x(i))}\" y=\"${H - 8}\" text-anchor=\"${anchor}\"\u003e${esc(l)}\u003c/text\u003e`;\n      }\n    });\n    const allPts = series.map((s) =\u003e s.values.map((v, i) =\u003e [x(i), y(v)]));\n    // draw the comparison (style 2) first, the main line on top\n    [...series.keys()].sort((a, b) =\u003e series[b].style - series[a].style).forEach((si) =\u003e {\n      const s = series[si], pts = allPts[si], d = smooth(pts);\n      if (s.fill) svg += `\u003cpath d=\"${d} L${f1(x(pts.length - 1))},${pad.t + ih} L${pad.l},${pad.t + ih} Z\" fill=\"url(#grad-${gid})\"/\u003e`;\n      svg += `\u003cpath class=\"s${s.style}\" d=\"${d}\"/\u003e`;\n    });\n    const mainIdx = series.findIndex((s) =\u003e s.style === 1);\n    if (mainIdx \u003e= 0) {\n      const last = allPts[mainIdx][allPts[mainIdx].length - 1];\n      svg += `\u003ccircle class=\"last-pulse\" cx=\"${f1(last[0])}\" cy=\"${f1(last[1])}\" r=\"4\"/\u003e\u003ccircle class=\"last\" cx=\"${f1(last[0])}\" cy=\"${f1(last[1])}\" r=\"3.5\"/\u003e`;\n    }\n    // hover columns: a guide line, dots on each series, and the tooltip text\n    const colW = iw / Math.max(1, labels.length - 1);\n    labels.forEach((l, i) =\u003e {\n      const tip = series.map((s) =\u003e `${s.name}: ${s.tipValues ? s.tipValues[i] : s.values[i]}${unit}`).join(\u0027 · \u0027);\n      const xx = f1(x(i));\n      svg += `\u003cg class=\"col\"\u003e\u003cline class=\"vline\" x1=\"${xx}\" x2=\"${xx}\" y1=\"${pad.t}\" y2=\"${pad.t + ih}\"/\u003e` +\n        series.map((s, si) =\u003e `\u003ccircle class=\"pt p${s.style}\" cx=\"${xx}\" cy=\"${f1(allPts[si][i][1])}\" r=\"${s.style === 1 ? 4 : 3}\"/\u003e`).join(\u0027\u0027) +\n        `\u003crect class=\"hit\" x=\"${f1(x(i) - colW / 2)}\" y=\"${pad.t}\" width=\"${f1(colW)}\" height=\"${ih}\" data-tip=\"${esc(l + \u0027 — \u0027 + tip)}\"/\u003e\u003c/g\u003e`;\n    });\n    const defs = `\u003cdefs\u003e\u003clinearGradient id=\"grad-${gid}\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"\u003e\u003cstop offset=\"0\" class=\"g-top\"/\u003e\u003cstop offset=\"1\" class=\"g-bot\"/\u003e\u003c/linearGradient\u003e\u003c/defs\u003e`;\n    el.innerHTML = `\u003csvg class=\"chart\" width=\"${W}\" height=\"${H}\" viewBox=\"0 0 ${W} ${H}\" role=\"img\" aria-label=\"Line chart\"\u003e${defs}${svg}\u003c/svg\u003e`;\n  }\n  // rows: [label, value, max, valueText, soft, tone]; tone is \u0027t-ni\u0027 or \u0027t-poor\u0027 (only when a figure needs attention).\n  function hbars(el, rows) {\n    if (!rows.length) { el.innerHTML = \u0027\u003cdiv class=\"empty\"\u003eNo data yet.\u003c/div\u003e\u0027; return; }\n    el.innerHTML = rows.map(([label, v, max, text, soft, tone]) =\u003e `\n      \u003cdiv class=\"hb${soft ? \u0027 soft\u0027 : \u0027\u0027}${tone ? \u0027 \u0027 + tone : \u0027\u0027}\"\u003e\u003cdiv class=\"hb-top\"\u003e\u003cspan\u003e${esc(label)}\u003c/span\u003e\u003cspan class=\"val\"\u003e${text}\u003c/span\u003e\u003c/div\u003e\n      \u003cdiv class=\"bar\"\u003e\u003ci style=\"width:${Math.max(1.5, Math.min(100, max ? (v / max) * 100 : 0)).toFixed(1)}%\"\u003e\u003c/i\u003e\u003c/div\u003e\u003c/div\u003e`).join(\u0027\u0027);\n  }\n  // Speed figures stay neutral when good; amber or red only when they need attention (Google\u0027s thresholds).\n  const rateTone = (v, goodMax, poorMin) =\u003e (v == null ? \u0027t-mute\u0027 : v \u003c= goodMax ? \u0027\u0027 : v \u003c poorMin ? \u0027t-ni\u0027 : \u0027t-poor\u0027);\n\n  // Small line icons for the figure cards, picked by the card\u0027s label.\n  const ICON_PATHS = {\n    users: \u0027\u003ccircle cx=\"9\" cy=\"8\" r=\"3.5\"/\u003e\u003cpath d=\"M2.5 20a6.5 6.5 0 0 1 13 0\"/\u003e\u003cpath d=\"M16 4.5a3.5 3.5 0 0 1 0 7\"/\u003e\u003cpath d=\"M18.5 20a6.5 6.5 0 0 0-3-5.5\"/\u003e\u0027,\n    eye: \u0027\u003cpath d=\"M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z\"/\u003e\u003ccircle cx=\"12\" cy=\"12\" r=\"3\"/\u003e\u0027,\n    gauge: \u0027\u003cpath d=\"M12 14l3.5-3.5\"/\u003e\u003cpath d=\"M3.3 17a10 10 0 1 1 17.4 0\"/\u003e\u0027,\n    grid: \u0027\u003crect x=\"3\" y=\"3\" width=\"7\" height=\"7\" rx=\"1.5\"/\u003e\u003crect x=\"14\" y=\"3\" width=\"7\" height=\"7\" rx=\"1.5\"/\u003e\u003crect x=\"3\" y=\"14\" width=\"7\" height=\"7\" rx=\"1.5\"/\u003e\u003crect x=\"14\" y=\"14\" width=\"7\" height=\"7\" rx=\"1.5\"/\u003e\u0027,\n    link: \u0027\u003cpath d=\"M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7\"/\u003e\u003cpath d=\"M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7\"/\u003e\u0027,\n    phone: \u0027\u003crect x=\"6\" y=\"2\" width=\"12\" height=\"20\" rx=\"2.5\"/\u003e\u003cpath d=\"M11 18h2\"/\u003e\u0027,\n    file: \u0027\u003cpath d=\"M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z\"/\u003e\u003cpath d=\"M14 2v6h6\"/\u003e\u0027,\n    image: \u0027\u003crect x=\"3\" y=\"4\" width=\"18\" height=\"16\" rx=\"2\"/\u003e\u003ccircle cx=\"9\" cy=\"10\" r=\"2\"/\u003e\u003cpath d=\"m21 16-5-5-9 9\"/\u003e\u0027,\n    branch: \u0027\u003ccircle cx=\"6\" cy=\"5\" r=\"2.5\"/\u003e\u003ccircle cx=\"6\" cy=\"19\" r=\"2.5\"/\u003e\u003ccircle cx=\"18\" cy=\"8\" r=\"2.5\"/\u003e\u003cpath d=\"M6 7.5v9\"/\u003e\u003cpath d=\"M18 10.5c0 4-6 3-11 6.5\"/\u003e\u0027,\n    cloud: \u0027\u003cpath d=\"M17.5 19H7a5 5 0 1 1 1-9.9A6 6 0 0 1 19.5 11 4 4 0 0 1 17.5 19z\"/\u003e\u0027,\n    activity: \u0027\u003cpath d=\"M22 12h-4l-3 9L9 3l-3 9H2\"/\u003e\u0027,\n    pointer: \u0027\u003cpath d=\"m4 4 7 17 2.5-7.5L21 11z\"/\u003e\u0027,\n    layers: \u0027\u003cpath d=\"m12 2 10 5-10 5L2 7z\"/\u003e\u003cpath d=\"m2 17 10 5 10-5\"/\u003e\u003cpath d=\"m2 12 10 5 10-5\"/\u003e\u0027,\n    hammer: \u0027\u003cpath d=\"m15 12-8.5 8.5a2.1 2.1 0 0 1-3-3L12 9\"/\u003e\u003cpath d=\"m17.6 15.4 4.4-4.4-6-6-4.4 4.4\"/\u003e\u0027,\n    check: \u0027\u003cpath d=\"M9 11l3 3 8-8\"/\u003e\u003cpath d=\"M20 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11\"/\u003e\u0027,\n    wallet: \u0027\u003cpath d=\"M20 7H5a2 2 0 0 1 0-4h13v4\"/\u003e\u003cpath d=\"M3 5v14a2 2 0 0 0 2 2h15V7\"/\u003e\u003ccircle cx=\"16\" cy=\"14\" r=\"1.2\"/\u003e\u0027,\n  };\n  const ICON_FOR = {\n    \u0027Visitors\u0027: \u0027users\u0027, \u0027Page views\u0027: \u0027eye\u0027, \u0027Loading (LCP)\u0027: \u0027gauge\u0027, \u0027Portfolio\u0027: \u0027grid\u0027, \u0027Top source\u0027: \u0027link\u0027, \u0027On phones\u0027: \u0027phone\u0027,\n    \u0027Site files\u0027: \u0027file\u0027, \u0027Images \u0026 films\u0027: \u0027image\u0027, \u0027GitHub repo\u0027: \u0027branch\u0027, \u0027Google Drive\u0027: \u0027cloud\u0027, \u0027Page loads measured\u0027: \u0027activity\u0027,\n    \u0027Response (INP)\u0027: \u0027pointer\u0027, \u0027Stability (CLS)\u0027: \u0027layers\u0027, \u0027Drive\u0027: \u0027cloud\u0027, \u0027Checks passing\u0027: \u0027check\u0027, \u0027Problems\u0027: \u0027activity\u0027, \u0027Needs a look\u0027: \u0027eye\u0027, \u0027Last check\u0027: \u0027activity\u0027, \u0027Copied to Drive\u0027: \u0027image\u0027, \u0027Drive storage\u0027: \u0027layers\u0027, \u0027Last sync\u0027: \u0027activity\u0027, \u0027Panel build\u0027: \u0027hammer\u0027, \u0027Projects live\u0027: \u0027grid\u0027, \u0027To do\u0027: \u0027check\u0027, \u0027Monthly cost\u0027: \u0027wallet\u0027,\n  };\n  const icon = (label) =\u003e `\u003cspan class=\"ico\"\u003e\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e${ICON_PATHS[ICON_FOR[label]] || ICON_PATHS.grid}\u003c/svg\u003e\u003c/span\u003e`;\n\n  // cards: [label, value, small, percent, foot, chip, tone]; chip is \u0027Real\u0027, or \u0027Sample|section\u0027 (shows \u0027Live\u0027 once that section\u0027s real figures arrive, otherwise \u0027No data\u0027).\n  // Cards are neutral; a tone (amber/red) is only given when a figure needs attention.\n  function scoreCards(el, cards) {\n    el.innerHTML = cards.map(([label, v, small, p, foot, chip, tone], i) =\u003e {\n      let chipHtml = \u0027\u0027;\n      if (chip) {\n        const [kind, src] = chip.split(\u0027|\u0027);\n        const live = src \u0026\u0026 LIVE[src];\n        chipHtml = `\u003cspan class=\"chip ${live || kind === \u0027Real\u0027 ? \u0027real\u0027 : \u0027sample\u0027} corner\"\u003e${live ? \u0027Live\u0027 : kind === \u0027Sample\u0027 ? \u0027No data\u0027 : kind}\u003c/span\u003e`;\n      }\n      const w = Math.max(0, Math.min(100, p || 0)).toFixed(1);\n      const footHtml = String(foot).replace(/^([+-]\\d+%)/, (m) =\u003e `\u003cspan class=\"${m[0] === \u0027-\u0027 ? \u0027down\u0027 : \u0027up\u0027}\"\u003e${m}\u003c/span\u003e`);\n      return `\u003cdiv class=\"card score ${tone || \u0027\u0027}\"\u003e${chipHtml}\n        \u003cdiv class=\"label\"\u003e${icon(label)}${label}\u003c/div\u003e\u003cdiv class=\"v\"\u003e${v}\u003csmall\u003e${small}\u003c/small\u003e\u003c/div\u003e\n        \u003cdiv class=\"bar\"\u003e\u003ci style=\"width:${w}%\"\u003e\u003c/i\u003e\u003c/div\u003e\u003cdiv class=\"foot\"\u003e${footHtml}\u003c/div\u003e\n        \u003cdiv class=\"edge\" style=\"width:${w}%\"\u003e\u003c/div\u003e\u003c/div\u003e`;\n    }).join(\u0027\u0027);\n  }\n  const mbText = (bytes) =\u003e (bytes / MB).toFixed(bytes \u003c 10 * MB ? 1 : 0) + \u0027 MB\u0027;\n  const secText = (ms) =\u003e (ms == null ? \u0027—\u0027 : (ms / 1000).toFixed(1) + \u0027 s\u0027);\n\n  // Chart tooltips\n  const tip = $(\u0027tip\u0027);\n  document.addEventListener(\u0027mousemove\u0027, (e) =\u003e {\n    const t = e.target.closest \u0026\u0026 e.target.closest(\u0027[data-tip]\u0027);\n    if (!t) { tip.style.opacity = 0; return; }\n    tip.textContent = t.dataset.tip; tip.style.opacity = 1;\n    const x = Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth - 10);\n    tip.style.left = x + \u0027px\u0027; tip.style.top = (e.clientY - 34) + \u0027px\u0027;\n  });\n\n  // ================= PAGES =================\n  // Honest empty states: when there\u0027s no real figure yet, say so instead of showing one.\n  const NONE = \u0027—\u0027;\n  const sinceText = () =\u003e (STATS_FROM ? new Date(STATS_FROM).toLocaleString(\u0027en-GB\u0027, { day: \u0027numeric\u0027, month: \u0027short\u0027, hour: \u00272-digit\u0027, minute: \u00272-digit\u0027 }) : null);\n  const emptyNote = (el, text) =\u003e { el.innerHTML = `\u003cdiv class=\"empty\"\u003e${text}\u003c/div\u003e`; };\n  const notYet = () =\u003e (LIVE.traffic ? `No visits yet${sinceText() ? ` since ${sinceText()}` : \u0027\u0027}.` : \u0027No visitor figures yet. They appear here once the panel is online.\u0027);\n\n  function weekFigures() {\n    const last = DAYS.slice(-7), prev = DAYS.slice(-14, -7);\n    const v7 = sum(last, (d) =\u003e d.visits), p7 = sum(last, (d) =\u003e d.views), vPrev = sum(prev, (d) =\u003e d.visits);\n    return { last, v7, p7, vPrev, change: prev.length === 7 \u0026\u0026 vPrev ? Math.round(((v7 - vPrev) / vPrev) * 100) : null };\n  }\n  function lcpBar(ms) { return ms == null ? 0 : Math.max(4, Math.min(100, 100 * (1 - (ms / 1000 - 0.5) / 3.5))); }\n  const hasTraffic = () =\u003e LIVE.traffic \u0026\u0026 sum(DAYS, (d) =\u003e d.views) \u003e 0;\n\n  // ---- Google search (Search Console \"Performance\"), last 28 days that Google has data for ----\n  let SEARCH = null, searchLoading = false;\n  function loadSearch() {\n    if (searchLoading || document.querySelector(\u0027meta[name=\"panel-online\"]\u0027).content !== \u00271\u0027) return;\n    searchLoading = true;\n    fetch(\u0027/api/search\u0027, { credentials: \u0027same-origin\u0027 }).then((r) =\u003e (r.ok ? r.json() : null)).then((d) =\u003e { SEARCH = d || { error: \u0027The panel didn\\\u0027t answer.\u0027 }; })\n      .catch(() =\u003e { SEARCH = { error: \u0027No connection.\u0027 }; })\n      .finally(() =\u003e { searchLoading = false; if (document.querySelector(\u0027.page.on\u0027)?.dataset.page === \u0027dashboard\u0027) drawSearch(); if (document.querySelector(\u0027.page.on\u0027)?.dataset.page === \u0027search\u0027) drawSeo(); });\n  }\n  function drawSearch() {\n    const el = $(\u0027gsBody\u0027), chip = $(\u0027gsChip\u0027);\n    const s = SEARCH \u0026\u0026 (SEARCH.totals ? SEARCH : SEARCH.stale);\n    chip.textContent = s ? \u0027Live\u0027 : \u0027No data\u0027; chip.classList.toggle(\u0027real\u0027, !!s); chip.classList.toggle(\u0027sample\u0027, !s);\n    if (document.querySelector(\u0027meta[name=\"panel-online\"]\u0027).content !== \u00271\u0027) { emptyNote(el, \u0027Google figures show when the panel is online.\u0027); return; }\n    if (!SEARCH) { emptyNote(el, \u0027Asking Google…\u0027); loadSearch(); return; }\n    if (SEARCH.connected === false) { emptyNote(el, \u0027Connect Search Console on the Drive sync page to see how you show up in Google.\u0027); return; }\n    if (!s) { emptyNote(el, `Google\u0027s figures didn\u0027t load: ${esc(SEARCH.error || \u0027no answer\u0027)}. They try again next time you open the panel.`); return; }\n    const t = s.totals;\n    if (!t.impressions) { emptyNote(el, \u0027Google hasn\\\u0027t shown your site in search results in these 28 days yet. This fills in as your pages get indexed.\u0027); return; }\n    el.innerHTML = `\u003cdiv class=\"gsstats\"\u003e\u003cdiv\u003e\u003cb\u003e${fmt(t.clicks)}\u003c/b\u003e\u003cspan\u003evisits from Google\u003c/span\u003e\u003c/div\u003e\u003cdiv\u003e\u003cb\u003e${fmt(t.impressions)}\u003c/b\u003e\u003cspan\u003etimes shown in results\u003c/span\u003e\u003c/div\u003e\u003cdiv\u003e\u003cb\u003e${t.position.toFixed(1)}\u003c/b\u003e\u003cspan\u003eaverage position\u003c/span\u003e\u003c/div\u003e\u003c/div\u003e`\n      + (s.queries.length ? `\u003cdiv class=\"gslabel\"\u003eWhat people searched\u003c/div\u003e\u003cul class=\"list\"\u003e${s.queries.slice(0, 6).map((q) =\u003e `\u003cli\u003e\u003cspan class=\"t\"\u003e${esc(q.key)}\u003c/span\u003e\u003cspan class=\"end\"\u003e${fmt(q.clicks)} visit${q.clicks === 1 ? \u0027\u0027 : \u0027s\u0027}, shown ${fmt(q.impressions)}\u003c/span\u003e\u003c/li\u003e`).join(\u0027\u0027)}\u003c/ul\u003e`\n        : \u0027\u003cdiv class=\"gslabel\"\u003eGoogle lists search words once enough people have searched them.\u003c/div\u003e\u0027)\n      + (SEARCH.error ? `\u003cdiv class=\"gslabel\"\u003eThe latest update failed (${esc(SEARCH.error)}); these are the last figures.\u003c/div\u003e` : \u0027\u0027);\n  }\n\n  // ---- Google search page: Search Console figures turned into what to do next (/api/search → seo) ----\n  const seoPage = (path) =\u003e (path ? pageTitle(path) : \u0027Your site\u0027);\n  const times = (n) =\u003e `${fmt(n)} time${n === 1 ? \u0027\u0027 : \u0027s\u0027}`;\n  const quoted = (s) =\u003e `“${esc(s)}”`;\n  const editLink = (slug) =\u003e (PROJECTS.some((p) =\u003e p.slug === slug) ? `\u003ca class=\"btn small\" href=\"#editor/${encodeURIComponent(slug)}\"\u003eEdit project\u003c/a\u003e` : \u0027\u0027);\n  function adviceHTML(a) {\n    const name = a.project ? pageTitle(`/projects/${a.project}/`) : seoPage(a.page);\n    let what, todo;\n    if (a.type === \u0027search\u0027) {\n      what = `${quoted(a.query)} showed your site ${times(a.impressions)}, at position ${a.position}${a.project \u0026\u0026 !a.shown ? `, with ${esc(seoPage(a.page))}. ${esc(name)} fits this search better.` : \u0027.\u0027}`;\n      const miss = (a.missing || []).slice(0, 4).map(quoted).join(\u0027, \u0027);\n      todo = a.project ? (miss ? `Its text doesn\u0027t mention ${miss} yet. Add it to the overview and keywords, if it\u0027s true of the project.` : \u0027Its text already uses these words. A longer overview and fuller image descriptions would help it climb.\u0027)\n        : \u0027No project covers this search yet, so use these words in the page\\\u0027s own text.\u0027;\n    } else if (a.type === \u0027clicks\u0027) {\n      what = `It was shown ${times(a.impressions)} on page one but opened ${times(a.clicks)}.`;\n      todo = \u0027Open the project and make the first sentence of the overview say who it was for and what you made. Google shows that text.\u0027;\n    } else {\n      what = `It was shown ${times(a.impressions)} in these 28 days, down from ${fmt(a.before)} in the 28 days before.`;\n      todo = \u0027Refresh it: add a new image or a few more lines to the overview.\u0027;\n    }\n    return `\u003cli class=\"adv\"\u003e\u003cdiv class=\"adv-t\"\u003e\u003cb\u003eImprove ${esc(name)}\u003c/b\u003e\u003cp\u003e${what}\u003c/p\u003e\u003cp\u003e${todo}\u003c/p\u003e\u003c/div\u003e${a.project ? editLink(a.project) : \u0027\u003ca class=\"btn small\" href=\"#sitetext\"\u003eSite text\u003c/a\u003e\u0027}\u003c/li\u003e`;\n  }\n  function drawSeo() {\n    const s = SEARCH \u0026\u0026 (SEARCH.totals ? SEARCH : SEARCH.stale), o = s \u0026\u0026 s.seo;\n    $(\u0027seoChip\u0027).textContent = s ? \u0027Live\u0027 : \u0027No data\u0027; $(\u0027seoChip\u0027).classList.toggle(\u0027real\u0027, !!s); $(\u0027seoChip\u0027).classList.toggle(\u0027sample\u0027, !s);\n    const all = [\u0027seoAdvice\u0027, \u0027seoQueries\u0027, \u0027seoLow\u0027, \u0027seoLosing\u0027];\n    const say = (t) =\u003e { $(\u0027seoStats\u0027).innerHTML = \u0027\u0027; all.forEach((id, i) =\u003e { if (i) $(id).innerHTML = \u0027\u003cdiv class=\"empty\"\u003eNothing to show yet.\u003c/div\u003e\u0027; else emptyNote($(id), t); }); };\n    if (!ONLINE) { say(\u0027Google figures show when the panel is online.\u0027); return; }\n    if (!SEARCH) { say(\u0027Asking Google…\u0027); loadSearch(); return; }\n    if (SEARCH.connected === false) { say(\u0027Connect Search Console on the Drive sync page to see how you show up in Google.\u0027); return; }\n    if (!s) { say(`Google\u0027s figures didn\u0027t load: ${esc(SEARCH.error || \u0027no answer\u0027)}. They try again next time you open the panel.`); return; }\n    const t = s.totals;\n    $(\u0027seoRange\u0027).textContent = `${dateLabel(new Date(s.from + \u0027T12:00:00Z\u0027))} to ${dateLabel(new Date(s.to + \u0027T12:00:00Z\u0027))}`;\n    $(\u0027seoStats\u0027).innerHTML = `\u003cdiv class=\"gsstats\"\u003e\u003cdiv\u003e\u003cb\u003e${fmt(t.impressions)}\u003c/b\u003e\u003cspan\u003etimes shown in results\u003c/span\u003e\u003c/div\u003e\u003cdiv\u003e\u003cb\u003e${fmt(t.clicks)}\u003c/b\u003e\u003cspan\u003evisits from Google\u003c/span\u003e\u003c/div\u003e\u003cdiv\u003e\u003cb\u003e${t.impressions ? t.position.toFixed(1) : NONE}\u003c/b\u003e\u003cspan\u003eaverage position\u003c/span\u003e\u003c/div\u003e\u003c/div\u003e`;\n    if (!o || o.error) { all.forEach((id) =\u003e emptyNote($(id), `This part didn\u0027t load${o \u0026\u0026 o.error ? `: ${esc(o.error)}` : \u0027\u0027}. It tries again in a few hours.`)); return; }\n    $(\u0027seoAdvice\u0027).innerHTML = o.advice.length ? `\u003cul class=\"list\"\u003e${o.advice.map(adviceHTML).join(\u0027\u0027)}\u003c/ul\u003e`\n      : `\u003cdiv class=\"empty\"\u003eNo clear opportunity yet. A suggestion appears once a search that isn\u0027t your own or a project\u0027s name has shown your site ${o.min.advice} times or more.\u003c/div\u003e`;\n    const tag = (q) =\u003e (q.kind === \u0027you\u0027 ? \u0027\u003cspan class=\"status info\"\u003eYour name\u003c/span\u003e\u0027 : q.kind === \u0027project\u0027 ? \u0027\u003cspan class=\"status info\"\u003eProject name\u003c/span\u003e\u0027\n      : q.status === \u0027near\u0027 ? \u0027\u003cspan class=\"status ni\"\u003eClose to page one\u003c/span\u003e\u0027 : q.status === \u0027first\u0027 ? \u0027\u003cspan class=\"status good\"\u003eOn page one\u003c/span\u003e\u0027 : \u0027\u003cspan class=\"status info\"\u003eFurther back\u003c/span\u003e\u0027);\n    $(\u0027seoQueries\u0027).innerHTML = o.queries.length ? `\u003cdiv class=\"tscroll\"\u003e\u003ctable\u003e\u003cthead\u003e\u003ctr\u003e\u003cth\u003eSearch\u003c/th\u003e\u003cth\u003ePage shown\u003c/th\u003e\u003cth class=\"num\"\u003eShown\u003c/th\u003e\u003cth class=\"num\"\u003eVisits\u003c/th\u003e\u003cth class=\"num\"\u003ePosition\u003c/th\u003e\u003cth\u003eWhere it stands\u003c/th\u003e\u003c/tr\u003e\u003c/thead\u003e\u003ctbody\u003e${o.queries.map((q) =\u003e `\u003ctr\u003e\u003ctd\u003e${esc(q.query)}${q.isNew ? \u0027 \u003cspan class=\"chip\"\u003eNew\u003c/span\u003e\u0027 : \u0027\u0027}\u003c/td\u003e\u003ctd\u003e${esc(seoPage(q.page))}\u003c/td\u003e\u003ctd class=\"num\"\u003e${fmt(q.impressions)}${q.isNew ? \u0027\u0027 : `\u003cdiv class=\"was\"\u003ewas ${fmt(q.before)}\u003c/div\u003e`}\u003c/td\u003e\u003ctd class=\"num\"\u003e${fmt(q.clicks)}\u003c/td\u003e\u003ctd class=\"num\"\u003e${q.position.toFixed(1)}\u003c/td\u003e\u003ctd\u003e${tag(q)}\u003c/td\u003e\u003c/tr\u003e`).join(\u0027\u0027)}\u003c/tbody\u003e\u003c/table\u003e\u003c/div\u003e`\n      : \u0027\u003cdiv class=\"empty\"\u003eGoogle lists search words once enough people have searched them.\u003c/div\u003e\u0027;\n    $(\u0027seoLow\u0027).innerHTML = o.lowClicks.length ? `\u003cul class=\"list\"\u003e${o.lowClicks.map((p) =\u003e `\u003cli\u003e\u003cspan class=\"t\"\u003e${esc(seoPage(p.path))}\u003csmall\u003e${p.reason === \u0027title\u0027 ? \u0027On page one, so the title or description isn\\\u0027t drawing people in.\u0027 : `At position ${p.position}, most people never scroll that far. Ranking comes first.`}\u003c/small\u003e\u003c/span\u003e\u003cspan class=\"end\"\u003eshown ${fmt(p.impressions)}, ${fmt(p.clicks)} visit${p.clicks === 1 ? \u0027\u0027 : \u0027s\u0027}\u003c/span\u003e\u003c/li\u003e`).join(\u0027\u0027)}\u003c/ul\u003e`\n      : `\u003cdiv class=\"empty\"\u003eNone. A page is listed after ${o.min.lowClicks} showings with almost no visits.\u003c/div\u003e`;\n    $(\u0027seoLosing\u0027).innerHTML = o.losing.length ? `\u003cul class=\"list\"\u003e${o.losing.map((p) =\u003e `\u003cli\u003e\u003cspan class=\"t\"\u003e${esc(seoPage(p.path))}\u003c/span\u003e\u003cspan class=\"end\"\u003e${fmt(p.before)} → ${fmt(p.impressions)}, down ${pct(p.before - p.impressions, p.before)}%\u003c/span\u003e\u003c/li\u003e`).join(\u0027\u0027)}\u003c/ul\u003e`\n      : `\u003cdiv class=\"empty\"\u003eNone. A page is listed when it had ${o.min.losing} showings or more and lost about a third of them.\u003c/div\u003e`;\n  }\n\n  // ---- Visitor quality (Analytics page): journeys from the site\u0027s own counter (/api/visitors) ----\n  let VISITORS = null, visitorsAt = 0, visitorsBusy = false, visitFilter = \u0027worth\u0027;\n  const LEVELS = { contacted: [\u0027Hot lead\u0027, \u0027good\u0027], strong: [\u0027Strong lead\u0027, \u0027good\u0027], interested: [\u0027Interested\u0027, \u0027good\u0027], looking: [\u0027Just looking\u0027, \u0027info\u0027] };\n  const CLICKS = { email: \u0027Email\u0027, instagram: \u0027Instagram\u0027, dribbble: \u0027Dribbble\u0027, upwork: \u0027Upwork\u0027, linkedin: \u0027LinkedIn\u0027, enquiry: \u0027Enquiry sent\u0027 };\n  const stepName = (s) =\u003e (s.type !== \u0027view\u0027 ? CLICKS[s.type] : ({ \u0027/services/\u0027: \u0027Services\u0027, \u0027/contact/\u0027: \u0027Contact\u0027 }[s.path.replace(/([^/])$/, \u0027$1/\u0027)] || pageTitle(s.path)));\n  function loadVisitors() {\n    if (visitorsBusy || !ONLINE) return;\n    visitorsBusy = true;\n    fetch(\u0027/api/visitors\u0027, { credentials: \u0027same-origin\u0027 }).then((r) =\u003e (r.status === 401 ? location.reload() : r.ok ? r.json() : null)).then((d) =\u003e { VISITORS = d || { error: \u0027the panel didn\\\u0027t answer\u0027 }; })\n      .catch(() =\u003e { VISITORS = { error: \u0027no connection\u0027 }; })\n      .finally(() =\u003e { visitorsBusy = false; visitorsAt = Date.now(); drawVisitors(); });\n  }\n  function drawVisitors() {\n    const d = VISITORS, ok = d \u0026\u0026 d.totals;\n    $(\u0027vqChip\u0027).textContent = ok ? \u0027Live\u0027 : \u0027No data\u0027; $(\u0027vqChip\u0027).classList.toggle(\u0027real\u0027, !!ok); $(\u0027vqChip\u0027).classList.toggle(\u0027sample\u0027, !ok);\n    const say = (t) =\u003e { $(\u0027vqStats\u0027).innerHTML = \u0027\u0027; $(\u0027vqFilter\u0027).innerHTML = \u0027\u0027; emptyNote($(\u0027vqList\u0027), t); emptyNote($(\u0027vqPairs\u0027), \u0027Nothing to show yet.\u0027); emptyNote($(\u0027vqClicks\u0027), \u0027Nothing to show yet.\u0027); };\n    if (!ONLINE) { say(\u0027Visitor journeys show when the panel is online.\u0027); return; }\n    if (!d || (Date.now() - visitorsAt \u003e 60000 \u0026\u0026 !visitorsBusy)) { loadVisitors(); if (!d) { say(\u0027Loading visits…\u0027); return; } }\n    if (d.connected === false) { say(\u0027The visitor database isn\\\u0027t connected. See the Health page.\u0027); return; }\n    if (!ok) { say(`Visits didn\u0027t load: ${esc(d.error || \u0027no answer\u0027)}. Open this page again in a minute.`); return; }\n    const t = d.totals, worth = d.visits.filter((v) =\u003e v.level !== \u0027looking\u0027);\n    $(\u0027vqStats\u0027).innerHTML = `\u003cdiv class=\"gsstats four\"\u003e\u003cdiv\u003e\u003cb\u003e${fmt(t.contacted + t.strong)}\u003c/b\u003e\u003cspan\u003ehot or strong leads\u003c/span\u003e\u003c/div\u003e\u003cdiv\u003e\u003cb\u003e${fmt(t.interested)}\u003c/b\u003e\u003cspan\u003einterested\u003c/span\u003e\u003c/div\u003e\u003cdiv\u003e\u003cb\u003e${fmt(t.contact)}\u003c/b\u003e\u003cspan\u003eopened Contact\u003c/span\u003e\u003c/div\u003e\u003cdiv\u003e\u003cb\u003e${fmt(t.bots)}\u003c/b\u003e\u003cspan\u003elikely bots, left out\u003c/span\u003e\u003c/div\u003e\u003c/div\u003e`;\n    if (!t.visits) {\n      $(\u0027vqFilter\u0027).innerHTML = \u0027\u0027;\n      emptyNote($(\u0027vqList\u0027), `No visits counted yet${d.since ? \u0027\u0027 : \u0027. Counting starts when the new website script is live\u0027}. Your own visits never show here.`);\n    } else {\n      $(\u0027vqFilter\u0027).innerHTML = [[\u0027worth\u0027, \u0027Worth a look\u0027, worth.length], [\u0027all\u0027, \u0027Every visit\u0027, t.visits]].map(([k, l, n]) =\u003e `\u003cbutton type=\"button\" data-vq=\"${k}\" aria-pressed=\"${visitFilter === k}\"\u003e${l} ${fmt(n)}\u003c/button\u003e`).join(\u0027\u0027);\n      const list = visitFilter === \u0027worth\u0027 ? worth : d.visits;\n      $(\u0027vqList\u0027).innerHTML = list.length ? `\u003cul class=\"list journeys\"\u003e${list.map((v) =\u003e `\u003cli\u003e\u003cdiv class=\"j-main\"\u003e\u003cdiv class=\"j-path\"\u003e${v.steps.map((s) =\u003e `\u003cspan class=\"chip${s.type !== \u0027view\u0027 || s.path.startsWith(\u0027/contact\u0027) ? \u0027 key\u0027 : \u0027\u0027}\"\u003e${esc(stepName(s))}\u003c/span\u003e`).join(\u0027\u003ci aria-hidden=\"true\"\u003e›\u003c/i\u003e\u0027)}\u003c/div\u003e\n        \u003csmall\u003e${esc([v.country ? countryName(v.country) : \u0027Unknown country\u0027, v.device, v.source ? `from ${v.source}` : \u0027came directly\u0027, whenText(v.start)].filter(Boolean).join(\u0027, \u0027))}${v.why.length ? `. ${esc(v.why.join(\u0027, \u0027).replace(/^./, (c) =\u003e c.toUpperCase()))}.` : \u0027.\u0027}\u003c/small\u003e\u003c/div\u003e\u003cspan class=\"status ${LEVELS[v.level][1]}\"\u003e${LEVELS[v.level][0]}\u003c/span\u003e\u003c/li\u003e`).join(\u0027\u0027)}\u003c/ul\u003e`\n        : \u0027\u003cdiv class=\"empty\"\u003eNo one has opened Contact, viewed two projects or clicked through to your profiles yet.\u003c/div\u003e\u0027;\n    }\n    const top = d.pairs.length ? d.pairs[0].n : 1, title = (slug) =\u003e pageTitle(`/projects/${slug}/`);\n    if (d.pairs.length) hbars($(\u0027vqPairs\u0027), d.pairs.map((p) =\u003e [`${title(p.a)} and ${title(p.b)}`, p.n, top, `${fmt(p.n)}\u003csmall\u003evisit${p.n === 1 ? \u0027\u0027 : \u0027s\u0027}\u003c/small\u003e`]));\n    else emptyNote($(\u0027vqPairs\u0027), \u0027No one has viewed two projects in one visit yet.\u0027);\n    const c = [\u0027email\u0027, \u0027enquiry\u0027, \u0027upwork\u0027, \u0027instagram\u0027, \u0027dribbble\u0027, \u0027linkedin\u0027].map((k) =\u003e [CLICKS[k], d.clicks[k] || 0]);\n    if (t.visits) $(\u0027vqClicks\u0027).innerHTML = `\u003cul class=\"list\"\u003e${c.map(([l, n]) =\u003e `\u003cli\u003e\u003cspan class=\"t\"\u003e${l}\u003c/span\u003e\u003cspan class=\"end\"\u003e${n ? `${fmt(n)} visit${n === 1 ? \u0027\u0027 : \u0027s\u0027}` : NONE}\u003c/span\u003e\u003c/li\u003e`).join(\u0027\u0027)}\u003c/ul\u003e`;\n    else emptyNote($(\u0027vqClicks\u0027), \u0027No clicks yet.\u0027);\n  }\n  $(\u0027vqFilter\u0027).addEventListener(\u0027click\u0027, (e) =\u003e { const b = e.target.closest(\u0027[data-vq]\u0027); if (b) { visitFilter = b.dataset.vq; drawVisitors(); } });\n\n  function drawDashboard() {\n    const w = weekFigures();\n    const t = LIVE.traffic;\n    scoreCards($(\u0027dashScores\u0027), [\n      [\u0027Visitors\u0027, t ? fmt(w.v7) : NONE, t ? \u0027/ 7 days\u0027 : \u0027\u0027, t ? pct(w.v7, Math.max(w.v7, w.vPrev, 1)) : 0,\n        !t ? \u0027Waiting for live figures\u0027 : w.change == null ? `Counting since ${sinceText() || \u0027the clean start\u0027}` : `${w.change \u003e= 0 ? \u0027+\u0027 : \u0027\u0027}${w.change}% vs last week`, \u0027Sample|traffic\u0027],\n      [\u0027Page views\u0027, t ? fmt(w.p7) : NONE, t ? \u0027/ 7 days\u0027 : \u0027\u0027, t \u0026\u0026 w.p7 ? pct(w.p7, Math.max(w.p7, w.v7 * 4)) : 0,\n        t \u0026\u0026 w.v7 ? `${(w.p7 / w.v7).toFixed(1)} pages per visit` : t ? \u0027No visits yet\u0027 : \u0027Waiting for live figures\u0027, \u0027Sample|traffic\u0027],\n      [\u0027Loading (LCP)\u0027, VITALS.lcp == null ? NONE : (VITALS.lcp / 1000).toFixed(1), VITALS.lcp == null ? \u0027\u0027 : \u0027s\u0027, lcpBar(VITALS.lcp),\n        VITALS.lcp == null ? \u0027Not enough visits yet\u0027 : VITALS.lcp \u003c= 2500 ? \u0027Good: under 2.5 s\u0027 : \u0027Slow: over 2.5 s\u0027, \u0027Sample|vitals\u0027, rateTone(VITALS.lcp, 2500, 4000)],\n      (() =\u003e { const on = PROJECTS.filter((p) =\u003e !p.off).length, off = PROJECTS.length - on; return [\u0027Projects\u0027, String(on), \u0027on the site\u0027, on ? 100 : 0, off ? `Plus ${off} not on the site (draft or hidden)` : \u0027Everything is published\u0027, \u0027Real\u0027]; })(),\n    ]);\n    if (hasTraffic()) {\n      lineChart($(\u0027chWeek\u0027), { labels: w.last.map((d) =\u003e dayLabel(d.date)), series: [\n        { name: \u0027Visitors\u0027, values: w.last.map((d) =\u003e d.visits), style: 1, fill: true },\n        { name: \u0027Page views\u0027, values: w.last.map((d) =\u003e Math.round(d.views / 3)), tipValues: w.last.map((d) =\u003e d.views), style: 2 } ] });\n    } else emptyNote($(\u0027chWeek\u0027), notYet());\n    const two = Array.from({ length: 12 }, (_, i) =\u003e HOURS24[2 * i] + HOURS24[2 * i + 1]);\n    if (LIVE.hours \u0026\u0026 sum(two) \u003e 0) {\n      lineChart($(\u0027chHour\u0027), { labels: two.map((_, i) =\u003e String(2 * i).padStart(2, \u00270\u0027)), unit: \u0027 visitors\u0027,\n        series: [{ name: \u0027Visitors\u0027, values: two, style: 1, fill: true }] });\n      const peak = two.indexOf(Math.max(...two));\n      $(\u0027hourNote\u0027).textContent = `Colombo time · busiest ${String(2 * peak).padStart(2, \u00270\u0027)}:00–${String(2 * peak + 2).padStart(2, \u00270\u0027)}:00`;\n    } else { emptyNote($(\u0027chHour\u0027), notYet()); $(\u0027hourNote\u0027).textContent = \u0027Colombo time\u0027; }\n    if (LIVE.pages \u0026\u0026 PAGES.length) {\n      const pv = PROJECTS.map((p) =\u003e [p.title, viewsFor(`/projects/${p.slug}/`)]);\n      const home = viewsFor(\u0027/\u0027), services = viewsFor(\u0027/services/\u0027), contact = viewsFor(\u0027/contact/\u0027);\n      const top = Math.max(1, home, services, contact, ...pv.map((r) =\u003e r[1]));\n      hbars($(\u0027hbProjects\u0027), pv.map(([tt, v]) =\u003e [tt, v, top, `${fmt(v)}\u003csmall\u003eviews\u003c/small\u003e`])\n        .concat([[\u0027Services page\u0027, services, top, `${fmt(services)}\u003csmall\u003eviews\u003c/small\u003e`, true], [\u0027Contact page\u0027, contact, top, `${fmt(contact)}\u003csmall\u003eviews\u003c/small\u003e`, true], [\u0027Homepage\u0027, home, top, `${fmt(home)}\u003csmall\u003eviews\u003c/small\u003e`, true]]));\n    } else emptyNote($(\u0027hbProjects\u0027), notYet());\n    drawSearch();\n    const live = LIVE.repo ? \u0027live\u0027 : `snapshot ${dateLabel(new Date(Date.UTC(2026, 11, 15, 12)))}`;\n    hbars($(\u0027hbStorage\u0027), [\n      [\u0027GitHub · site files\u0027, REPO.bytes, 1000 * MB, `${mbText(REPO.bytes)}\u003csmall\u003e${fmt(REPO.files)} files · ${live}\u003c/small\u003e`],\n      [\u0027GitHub · with full history\u0027, REPO.historyKB * 1024, 1000 * MB, `${mbText(REPO.historyKB * 1024)}\u003csmall\u003eof ~1 GB comfortable · ${live}\u003c/small\u003e`],\n      [\u0027Cloudflare · files on the site\u0027, REPO.files, 20000, `${fmt(REPO.files)}\u003csmall\u003eof 20,000 · ${live}\u003c/small\u003e`],\n      driveStorageRow(),\n    ]);\n    if (VITALS.lcp != null) {\n      hbars($(\u0027hbVitals\u0027), [\n        [\u0027Loading (LCP)\u0027, VITALS.lcp || 0, 4000, `${secText(VITALS.lcp)}\u003csmall\u003egood under 2.5 s\u003c/small\u003e`, false, rateTone(VITALS.lcp, 2500, 4000)],\n        [\u0027Response (INP)\u0027, VITALS.inp || 0, 500, `${VITALS.inp == null ? NONE : Math.round(VITALS.inp) + \u0027 ms\u0027}\u003csmall\u003egood under 200 ms\u003c/small\u003e`, false, rateTone(VITALS.inp, 200, 500)],\n        [\u0027Stability (CLS)\u0027, VITALS.cls || 0, 0.25, `${VITALS.cls == null ? NONE : VITALS.cls.toFixed(2)}\u003csmall\u003egood under 0.1\u003c/small\u003e`, false, rateTone(VITALS.cls, 0.1, 0.25)],\n      ]);\n    } else emptyNote($(\u0027hbVitals\u0027), LIVE.vitals ? \u0027Not enough visits yet to measure speed.\u0027 : \u0027Speed figures appear here once the panel is online.\u0027);\n  }\n\n  function drawAnalytics() {\n    drawVisitors();\n    const t = LIVE.traffic;\n    const sumV = sum(DAYS, (d) =\u003e d.visits), sumP = sum(DAYS, (d) =\u003e d.views);\n    const srcTotal = sum(SOURCES, (s) =\u003e s.visits), devTotal = sum(DEVICES, (s) =\u003e s.visits);\n    const topSrc = SOURCES[0];\n    const share = (type) =\u003e pct(sum(DEVICES.filter((d) =\u003e d.type.toLowerCase() === type), (d) =\u003e d.visits), devTotal);\n    const period = DAYS.length \u0026\u0026 DAYS.length \u003c 30 ? `/ ${DAYS.length} day${DAYS.length === 1 ? \u0027\u0027 : \u0027s\u0027}` : \u0027/ 30 days\u0027;\n    scoreCards($(\u0027anaScores\u0027), [\n      [\u0027Visitors\u0027, t ? fmt(sumV) : NONE, t ? period : \u0027\u0027, t \u0026\u0026 sumV ? 70 : 0, t ? `Since ${sinceText() || \u0027the clean start\u0027}` : \u0027Waiting for live figures\u0027, \u0027Sample|traffic\u0027],\n      [\u0027Page views\u0027, t ? fmt(sumP) : NONE, t ? period : \u0027\u0027, t \u0026\u0026 sumP ? 64 : 0, t \u0026\u0026 sumV ? `${(sumP / sumV).toFixed(1)} pages per visit` : t ? \u0027No visits yet\u0027 : \u0027Waiting for live figures\u0027, \u0027Sample|traffic\u0027],\n      [\u0027Top source\u0027, topSrc ? `${pct(topSrc.visits, srcTotal)}%` : NONE, \u0027\u0027, topSrc ? pct(topSrc.visits, srcTotal) : 0, topSrc ? esc(topSrc.name) : \u0027No visits yet\u0027, \u0027Sample|sources\u0027],\n      [\u0027On phones\u0027, devTotal ? `${share(\u0027mobile\u0027)}%` : NONE, \u0027\u0027, devTotal ? share(\u0027mobile\u0027) : 0, devTotal ? `Desktop ${share(\u0027desktop\u0027)}% · tablet ${share(\u0027tablet\u0027)}%` : \u0027No visits yet\u0027, \u0027Sample|devices\u0027],\n    ]);\n    if (hasTraffic()) {\n      lineChart($(\u0027ch30\u0027), { labels: DAYS.map((d) =\u003e dateLabel(d.date)), every: 5, height: 280, series: [\n        { name: \u0027Visitors\u0027, values: DAYS.map((d) =\u003e d.visits), style: 1, fill: true },\n        { name: \u0027Page views\u0027, values: DAYS.map((d) =\u003e Math.round(d.views / 3)), tipValues: DAYS.map((d) =\u003e d.views), style: 2 } ] });\n    } else emptyNote($(\u0027ch30\u0027), notYet());\n    const total = sum(PAGES, (p) =\u003e p.views);\n    $(\u0027tPages\u0027).innerHTML = PAGES.slice(0, 10).map((p) =\u003e `\u003ctr\u003e\u003ctd\u003e${esc(pageTitle(p.path))}\u003cdiv class=\"mono\" style=\"font-size:11px;color:var(--muted)\"\u003e${esc(p.path)}\u003c/div\u003e\u003c/td\u003e\u003ctd class=\"num\"\u003e${fmt(p.views)}\u003c/td\u003e\u003ctd class=\"num\"\u003e${pct(p.views, total)}%\u003c/td\u003e\u003c/tr\u003e`).join(\u0027\u0027)\n      || `\u003ctr\u003e\u003ctd colspan=\"3\" class=\"empty\"\u003e${notYet()}\u003c/td\u003e\u003c/tr\u003e`;\n    if (SOURCES.length) hbars($(\u0027hbSources\u0027), SOURCES.slice(0, 8).map((s) =\u003e [s.name, s.visits, srcTotal, `${pct(s.visits, srcTotal)}%`]));\n    else emptyNote($(\u0027hbSources\u0027), notYet());\n    const cTotal = sum(COUNTRIES, (c) =\u003e c.visits);\n    if (COUNTRIES.length) hbars($(\u0027hbCountries\u0027), COUNTRIES.slice(0, 8).map((c) =\u003e [c.name, c.visits, cTotal, `${pct(c.visits, cTotal)}%`]));\n    else emptyNote($(\u0027hbCountries\u0027), notYet());\n    if (devTotal) {\n      const d = share(\u0027desktop\u0027), m = share(\u0027mobile\u0027), tb = share(\u0027tablet\u0027);\n      $(\u0027devices\u0027).innerHTML = `\u003cdiv class=\"stack\"\u003e\u003ci style=\"width:${d}%\"\u003e\u003c/i\u003e\u003ci style=\"width:${m}%\"\u003e\u003c/i\u003e\u003ci style=\"width:${tb}%\"\u003e\u003c/i\u003e\u003c/div\u003e\n        \u003cdiv class=\"key\"\u003e\u003cspan\u003e\u003ci style=\"background:var(--ink)\"\u003e\u003c/i\u003eDesktop ${d}%\u003c/span\u003e\u003cspan\u003e\u003ci style=\"background:var(--muted)\"\u003e\u003c/i\u003ePhone ${m}%\u003c/span\u003e\u003cspan\u003e\u003ci style=\"background:var(--faint)\"\u003e\u003c/i\u003eTablet ${tb}%\u003c/span\u003e\u003c/div\u003e`;\n    } else emptyNote($(\u0027devices\u0027), notYet());\n  }\n\n  function drawProjects() {\n    const views = PROJECTS.map((p) =\u003e viewsFor(`/projects/${p.slug}/`));\n    const total = sum(views);\n    const known = LIVE.pages;\n    const canEdit = ONLINE \u0026\u0026 WORK \u0026\u0026 WORK.connected;\n    $(\u0027tProjects\u0027).innerHTML = !PROJECTS.length ? `\u003ctr\u003e\u003ctd colspan=\"8\" class=\"empty\"\u003e${canEdit ? \u0027No projects yet. Drop a project folder in the box above to publish your first one.\u0027 : \u0027No projects yet.\u0027}\u003c/td\u003e\u003c/tr\u003e` : PROJECTS.map((p, i) =\u003e `\u003ctr${p.off ? \u0027 class=\"is-hidden\"\u0027 : \u0027\u0027}\u003e\u003ctd class=\"mono opt\" style=\"font-size:12px;color:var(--muted)\"\u003e${String(i + 1).padStart(2, \u00270\u0027)}\u003c/td\u003e\n        \u003ctd\u003e\u003cb style=\"font-weight:500\"\u003e${esc(p.title)}\u003c/b\u003e${p.off ? \u0027 \u003cspan class=\"chip\"\u003eNot on the site\u003c/span\u003e\u0027 : \u0027\u0027}\u003cdiv class=\"mono\" style=\"font-size:11px;color:var(--muted)\"\u003e/projects/${esc(p.slug)}/\u003c/div\u003e\u003c/td\u003e\n        \u003ctd class=\"opt\"\u003e${esc(p.discipline || \u0027\u0027)}\u003c/td\u003e\u003ctd class=\"num\"\u003e${esc(p.year || \u0027\u0027)}\u003c/td\u003e\u003ctd class=\"num opt\"\u003e${p.media}\u003c/td\u003e\n        \u003ctd class=\"num opt\"\u003e${known ? fmt(views[i]) : NONE}\u003c/td\u003e\n        \u003ctd class=\"opt\"\u003e${known \u0026\u0026 total ? `\u003cdiv class=\"bar\" style=\"margin:0;width:90px\"\u003e\u003ci style=\"width:${pct(views[i], total)}%\"\u003e\u003c/i\u003e\u003c/div\u003e` : `\u003cspan style=\"color:var(--faint)\"\u003e${NONE}\u003c/span\u003e`}\u003c/td\u003e\n        \u003ctd\u003e${canEdit ? `\u003cdiv class=\"rowact\"\u003e\u003ca class=\"btn small\" href=\"#editor/${encodeURIComponent(p.slug)}\"\u003eEdit\u003c/a\u003e\u003cbutton class=\"btn small\" type=\"button\" data-toggle=\"${esc(p.slug)}\" title=\"${p.off ? \u0027Put it back on the website\u0027 : \u0027Take it off the website for now (nothing is deleted)\u0027}\"${busy ? \u0027 disabled\u0027 : \u0027\u0027}\u003e${p.off ? \u0027Show\u0027 : \u0027Hide\u0027}\u003c/button\u003e\u003cbutton class=\"btn small danger\" type=\"button\" data-trash=\"${esc(p.slug)}\" title=\"Move to Trash (you can restore it)\"${busy ? \u0027 disabled\u0027 : \u0027\u0027}\u003eTrash\u003c/button\u003e\u003c/div\u003e` : \u0027\u0027}\u003c/td\u003e\u003c/tr\u003e`).join(\u0027\u0027);\n    $(\u0027projDropCard\u0027).hidden = !canEdit;\n    const offList = PROJECTS.filter((p) =\u003e p.off);\n    $(\u0027draftList\u0027).innerHTML = offList.length ? offList.map((p) =\u003e `\u003cli\u003e\u003cspan class=\"t\"\u003e\u003cb style=\"font-weight:500\"\u003e${esc(p.title)}\u003c/b\u003e\u003c/span\u003e${canEdit ? `\u003ca class=\"btn small\" href=\"#editor/${encodeURIComponent(p.slug)}\"\u003eEdit\u003c/a\u003e` : \u0027\u0027}\u003c/li\u003e`).join(\u0027\u0027)\n      : \u0027\u003cli\u003e\u003cspan class=\"t\" style=\"color:var(--muted)\"\u003eNothing waiting. A new upload saved with Save draft, or a project you hide, shows here until it goes on the site.\u003c/span\u003e\u003c/li\u003e\u0027;\n    const why = !ONLINE ? \u0027\u0027 : workError || (WORK \u0026\u0026 !WORK.connected ? \u0027Uploading needs the panel\\\u0027s GitHub key: see the Health page.\u0027 : \u0027\u0027);\n    $(\u0027workNote\u0027).hidden = !why; $(\u0027workNote\u0027).textContent = why;\n  }\n\n  function drawFiles() {\n    const live = \u0027Real|repo\u0027;\n    scoreCards($(\u0027fileScores\u0027), [\n      [\u0027Site files\u0027, fmt(REPO.files), \u0027/ 20,000\u0027, Math.max(1, pct(REPO.files, 20000)), `${mbText(REPO.bytes)} in total`, live],\n      [\u0027Images \u0026 films\u0027, fmt(REPO.media), \u0027files\u0027, pct(REPO.media, REPO.files), `${mbText(REPO.mediaBytes)} · average ${Math.round(REPO.mediaBytes / Math.max(1, REPO.media) / 1024)} KB`, live],\n      [\u0027GitHub repo\u0027, (REPO.historyKB / 1024).toFixed(0), \u0027MB\u0027, Math.max(1, pct(REPO.historyKB, 1024 * 1024)), \u0027All history included\u0027, live],\n      driveCard(),\n    ]);\n    $(\u0027tLargest\u0027).innerHTML = REPO.largest.slice(0, 6).map((f) =\u003e {\n      const name = f.path.split(\u0027/\u0027).pop();\n      const limit = /\\.mp4$/i.test(name) ? \u002725 MB\u0027 : /\\.(webp|jpe?g|png)$/i.test(name) ? \u00271 MB\u0027 : NONE;\n      return `\u003ctr\u003e\u003ctd class=\"mono\" style=\"font-size:12px\"\u003e${esc(name)}\u003c/td\u003e\u003ctd class=\"num\"\u003e${(f.bytes / MB).toFixed(2)} MB\u003c/td\u003e\u003ctd class=\"num\" style=\"color:var(--muted)\"\u003e${limit}\u003c/td\u003e\u003c/tr\u003e`;\n    }).join(\u0027\u0027);\n    $(\u0027filesUsed\u0027).textContent = `20,000 max · ${fmt(REPO.files)} used`;\n  }\n\n  function drawPerformance() {\n    const good = (v, limit) =\u003e (v == null ? 0 : Math.max(4, Math.min(100, 100 * (1 - v / (limit * 2)))));\n    scoreCards($(\u0027perfScores\u0027), [\n      [\u0027Page loads measured\u0027, VITALS.samples ? fmt(VITALS.samples) : NONE, VITALS.samples ? `since ${sinceText() || \u0027start\u0027}` : \u0027\u0027, VITALS.samples ? 100 : 0,\n        \u0027From real visitors\\\u0027 browsers\u0027, \u0027Sample|vitals\u0027],\n      [\u0027Loading (LCP)\u0027, VITALS.lcp == null ? NONE : (VITALS.lcp / 1000).toFixed(1), VITALS.lcp == null ? \u0027\u0027 : \u0027s\u0027, lcpBar(VITALS.lcp), \u0027Good is under 2.5 s\u0027, \u0027Sample|vitals\u0027, rateTone(VITALS.lcp, 2500, 4000)],\n      [\u0027Response (INP)\u0027, VITALS.inp == null ? NONE : String(Math.round(VITALS.inp)), VITALS.inp == null ? \u0027\u0027 : \u0027ms\u0027, good(VITALS.inp, 200), \u0027Good is under 200 ms\u0027, \u0027Sample|vitals\u0027, rateTone(VITALS.inp, 200, 500)],\n      [\u0027Stability (CLS)\u0027, VITALS.cls == null ? NONE : VITALS.cls.toFixed(2), \u0027\u0027, good(VITALS.cls, 0.1), \u0027Good is under 0.1\u0027, \u0027Sample|vitals\u0027, rateTone(VITALS.cls, 0.1, 0.25)],\n    ]);\n    $(\u0027lcpRange\u0027).textContent = sinceText() ? `Since ${sinceText()}` : \u0027Last 30 days\u0027;\n    $(\u0027lcpLegend\u0027).innerHTML = VDAILY.labels.length ? VDAILY.series.map((s) =\u003e `\u003cspan\u003e\u003ci${s.style === 2 ? \u0027 class=\"dash\"\u0027 : \u0027\u0027}\u003e\u003c/i\u003e${esc(s.name)}\u003c/span\u003e`).join(\u0027\u0027) : \u0027\u0027;\n    if (VDAILY.labels.length) lineChart($(\u0027chLcp\u0027), { labels: VDAILY.labels, every: Math.max(1, Math.round(VDAILY.labels.length / 7)), unit: \u0027 s\u0027, max: 3, steps: 6, series: VDAILY.series });\n    else emptyNote($(\u0027chLcp\u0027), LIVE.vitalsDaily ? \u0027Not enough visits yet to measure speed.\u0027 : \u0027Speed figures appear here once the panel is online.\u0027);\n    const rate = (l, i, c) =\u003e (l == null ? NONE : l \u003c= 2500 \u0026\u0026 (i == null || i \u003c= 200) \u0026\u0026 (c == null || c \u003c= 0.1) ? \u0027Good\u0027 : \u0027Needs work\u0027);\n    $(\u0027tSpeed\u0027).innerHTML = VPAGES.slice(0, 10).map((p) =\u003e { const r = rate(p.lcp, p.inp, p.cls); return `\u003ctr\u003e\u003ctd\u003e${esc(pageTitle(p.path))}\u003c/td\u003e\u003ctd class=\"num\"\u003e${secText(p.lcp)}\u003c/td\u003e\n      \u003ctd class=\"num\"\u003e${p.inp == null ? NONE : Math.round(p.inp) + \u0027 ms\u0027}\u003c/td\u003e\u003ctd class=\"num\"\u003e${p.cls == null ? NONE : p.cls.toFixed(2)}\u003c/td\u003e\n      \u003ctd\u003e\u003cspan class=\"status ${r === \u0027Needs work\u0027 ? \u0027ni\u0027 : \u0027good\u0027}\"\u003e${r}\u003c/span\u003e\u003c/td\u003e\u003c/tr\u003e`; }).join(\u0027\u0027) || \u0027\u003ctr\u003e\u003ctd colspan=\"5\" class=\"empty\"\u003eNot enough visits yet.\u003c/td\u003e\u003c/tr\u003e\u0027;\n  }\n\n  // ================= HEALTH =================\n  // From /api/health: real checks across the site, DNS/email, the domain, GitHub, Cloudflare\n  // and Drive sync. Nothing here is made up; checks that can\u0027t run say so.\n  let HEALTH = null, healthBusy = false, healthFilter = \u0027all\u0027;\n  const HGROUPS = [\u0027Website\u0027, \u0027Security\u0027, \u0027DNS \u0026 email\u0027, \u0027Domain (Namecheap)\u0027, \u0027GitHub\u0027, \u0027Cloudflare\u0027, \u0027Drive sync\u0027, \u0027Google\u0027, \u0027Accounts\u0027];\n  const HLABEL = { ok: \u0027Fine\u0027, warn: \u0027Needs a look\u0027, error: \u0027Problem\u0027, info: \"Couldn\u0027t check\" };\n  const hStatus = (s) =\u003e `\u003cspan class=\"status ${s === \u0027ok\u0027 ? \u0027live good\u0027 : s === \u0027warn\u0027 ? \u0027ni\u0027 : s === \u0027error\u0027 ? \u0027poor\u0027 : \u0027info\u0027}\"\u003e${HLABEL[s] || s}\u003c/span\u003e`;\n  const whenText = (iso) =\u003e new Date(iso).toLocaleString(\u0027en-GB\u0027, { day: \u0027numeric\u0027, month: \u0027short\u0027, hour: \u00272-digit\u0027, minute: \u00272-digit\u0027 });\n  function updateHealthTag() {\n    const tag = $(\u0027healthTag\u0027);\n    if (!HEALTH || !HEALTH.totals) { tag.hidden = true; return; }\n    const n = HEALTH.totals.error + HEALTH.totals.warn;\n    tag.hidden = false;\n    tag.textContent = n ? String(n) : \u0027OK\u0027;\n    tag.classList.toggle(\u0027live\u0027, !n);\n  }\n  function drawHealth() {\n    const online = document.querySelector(\u0027meta[name=\"panel-online\"]\u0027).content === \u00271\u0027;\n    const h = HEALTH;\n    const tt = h \u0026\u0026 h.totals;\n    const total = tt ? tt.ok + tt.warn + tt.error + tt.info : 0;\n    scoreCards($(\u0027healthScores\u0027), [\n      [\u0027Checks passing\u0027, tt ? String(tt.ok) : NONE, tt ? `/ ${total}` : \u0027\u0027, tt ? pct(tt.ok, Math.max(1, total)) : 0, tt ? (tt.info ? `${tt.info} couldn\u0027t run this time` : \u0027Every check ran\u0027) : online ? \u0027Checking…\u0027 : \u0027Runs when the panel is online\u0027, tt ? \u0027Real\u0027 : \u0027\u0027],\n      [\u0027Problems\u0027, tt ? String(tt.error) : NONE, \u0027\u0027, tt \u0026\u0026 tt.error ? 100 : 0, tt ? (tt.error ? \u0027Fix these first: see below\u0027 : \u0027None right now\u0027) : \u0027—\u0027, tt ? \u0027Real\u0027 : \u0027\u0027, tt \u0026\u0026 tt.error ? \u0027t-poor\u0027 : \u0027\u0027],\n      [\u0027Needs a look\u0027, tt ? String(tt.warn) : NONE, \u0027\u0027, tt \u0026\u0026 tt.warn ? 100 : 0, tt ? (tt.warn ? \u0027Not urgent: see below\u0027 : \u0027Nothing\u0027) : \u0027—\u0027, tt ? \u0027Real\u0027 : \u0027\u0027, tt \u0026\u0026 tt.warn ? \u0027t-ni\u0027 : \u0027\u0027],\n      [\u0027Last check\u0027, h ? ago(h.at) : NONE, \u0027\u0027, h ? 100 : 0, h ? `${h.trigger === \u0027daily\u0027 ? \u0027Daily check\u0027 : h.trigger === \u0027manual\u0027 ? \u0027Checked by you\u0027 : \u0027When the panel opened\u0027} · daily at 06:00` : \u0027Daily at 06:00 Sri Lanka time\u0027, h ? \u0027Real\u0027 : \u0027\u0027],\n    ]);\n    $(\u0027healthCheckBtn\u0027).disabled = !online || healthBusy;\n    $(\u0027healthCheckBtn\u0027).textContent = healthBusy ? \u0027Checking…\u0027 : \u0027Check now\u0027;\n    const hist = h \u0026\u0026 h.history ? h.history.slice(0, 30).reverse() : [];\n    $(\u0027healthRange\u0027).textContent = hist.length ? `${hist.length} check${hist.length === 1 ? \u0027\u0027 : \u0027s\u0027} · last 7 days · since ${whenText(hist[0].at)}` : \u0027No checks yet\u0027;\n    if (!hist.length) { emptyNote($(\u0027healthGrid\u0027), online ? \u0027The first check is running…\u0027 : \u0027Health checks run when the panel is online.\u0027); }\n    else {\n      const cols = Math.max(hist.length, 12);\n      const pad = cols - hist.length;\n      $(\u0027healthGrid\u0027).innerHTML = HGROUPS.map((g) =\u003e `\u003cdiv class=\"row-l\"\u003e${esc(g)}\u003c/div\u003e\u003cdiv class=\"cells\" style=\"grid-template-columns:repeat(${cols},1fr)\"\u003e` +\n        Array.from({ length: pad }, () =\u003e \u0027\u003ci class=\"c none\"\u003e\u003c/i\u003e\u0027).join(\u0027\u0027) +\n        hist.map((run) =\u003e {\n          const s = run.groups[g] || \u0027none\u0027;\n          const issues = (run.issues || []).filter((x) =\u003e x.group === g);\n          const tipText = `${g} · ${whenText(run.at)} — ${s === \u0027none\u0027 ? \u0027not checked\u0027 : issues.length ? issues.map((x) =\u003e `${HLABEL[x.status]}: ${x.name} (${x.detail})`).join(\u0027 · \u0027) : HLABEL[s]}`;\n          return `\u003ci class=\"c ${s === \u0027ok\u0027 ? \u0027\u0027 : s}\" data-tip=\"${esc(tipText)}\"\u003e\u003c/i\u003e`;\n        }).join(\u0027\u0027) + \u0027\u003c/div\u003e\u0027).join(\u0027\u0027) +\n        `\u003cdiv class=\"axis\"\u003e\u003cspan\u003e${hist.length ? esc(whenText(hist[0].at)) : \u0027\u0027}\u003c/span\u003e\u003cspan\u003eLatest: ${esc(whenText(hist[hist.length - 1].at))}\u003c/span\u003e\u003c/div\u003e`;\n    }\n    const checks = (h \u0026\u0026 h.checks) || [];\n    const rank = { error: 0, warn: 1, info: 2, ok: 3 };\n    const issues = checks.filter((c) =\u003e c.status === \u0027error\u0027 || c.status === \u0027warn\u0027).sort((a, b) =\u003e rank[a.status] - rank[b.status]);\n    $(\u0027healthIssuesCount\u0027).textContent = h ? (issues.length ? `${issues.length} item${issues.length === 1 ? \u0027\u0027 : \u0027s\u0027}` : \u0027All clear\u0027) : \u0027—\u0027;\n    $(\u0027tHealthIssues\u0027).innerHTML = issues.map((c) =\u003e `\u003ctr\u003e\u003ctd\u003e${hStatus(c.status)}\u003c/td\u003e\u003ctd\u003e\u003cb style=\"font-weight:500\"\u003e${esc(c.name)}\u003c/b\u003e\u003cdiv class=\"mono\" style=\"font-size:11px;color:var(--muted)\"\u003e${esc(c.group)}\u003c/div\u003e\u003c/td\u003e\n      \u003ctd\u003e${esc(c.source)}\u003c/td\u003e\u003ctd\u003e${esc(c.detail)}${c.fix ? `\u003cdiv class=\"fixnote\"\u003e\u003cb\u003eFix:\u003c/b\u003e ${esc(c.fix)}\u003c/div\u003e` : \u0027\u0027}\u003c/td\u003e\u003c/tr\u003e`).join(\u0027\u0027)\n      || `\u003ctr\u003e\u003ctd colspan=\"4\" class=\"empty\"\u003e${h ? \u0027Nothing needs attention right now.\u0027 : online ? \u0027Checking…\u0027 : \u0027Runs when the panel is online.\u0027}\u003c/td\u003e\u003c/tr\u003e`;\n    // Status filter: All / Problem / Needs a look / Couldn\u0027t check / Fine, each with its count.\n    const counts = { all: checks.length, error: 0, warn: 0, info: 0, ok: 0 };\n    checks.forEach((c) =\u003e { counts[c.status] = (counts[c.status] || 0) + 1; });\n    if (healthFilter !== \u0027all\u0027 \u0026\u0026 !counts[healthFilter]) healthFilter = \u0027all\u0027;\n    $(\u0027healthFilter\u0027).innerHTML = [[\u0027all\u0027, \u0027All\u0027], [\u0027error\u0027, \u0027Problem\u0027], [\u0027warn\u0027, \u0027Needs a look\u0027], [\u0027info\u0027, \"Couldn\u0027t check\"], [\u0027ok\u0027, \u0027Fine\u0027]]\n      .filter(([k]) =\u003e k === \u0027all\u0027 || counts[k])\n      .map(([k, label]) =\u003e `\u003cbutton type=\"button\" data-hfilter=\"${k}\" aria-pressed=\"${healthFilter === k}\"\u003e${k === \u0027all\u0027 ? \u0027\u0027 : `\u003ci class=\"d ${k}\"\u003e\u003c/i\u003e`}${label}\u003cspan class=\"n\"\u003e${counts[k]}\u003c/span\u003e\u003c/button\u003e`).join(\u0027\u0027);\n    const shown = checks.filter((c) =\u003e healthFilter === \u0027all\u0027 || c.status === healthFilter);\n    $(\u0027tHealthAll\u0027).innerHTML = HGROUPS.filter((g) =\u003e shown.some((c) =\u003e c.group === g)).map((g) =\u003e `\u003ctr class=\"hrow-group\"\u003e\u003ctd colspan=\"4\"\u003e${esc(g)}\u003c/td\u003e\u003c/tr\u003e` +\n      shown.filter((c) =\u003e c.group === g).map((c) =\u003e `\u003ctr\u003e\u003ctd\u003e${hStatus(c.status)}\u003c/td\u003e\u003ctd\u003e${esc(c.name)}\u003c/td\u003e\u003ctd style=\"color:var(--muted)\"\u003e${esc(c.source)}\u003c/td\u003e\u003ctd\u003e${esc(c.detail)}\u003c/td\u003e\u003c/tr\u003e`).join(\u0027\u0027)).join(\u0027\u0027)\n      || `\u003ctr\u003e\u003ctd colspan=\"4\" class=\"empty\"\u003e${online ? \u0027Checking…\u0027 : \u0027Runs when the panel is online.\u0027}\u003c/td\u003e\u003c/tr\u003e`;\n    updateHealthTag();\n  }\n  function setHealth(d) {\n    HEALTH = d;\n    updateHealthTag();\n    if (document.querySelector(\u0027.page.on\u0027)?.dataset.page === \u0027health\u0027) { drawHealth(); markLive(); }\n  }\n  function loadHealth(fresh) {\n    healthBusy = !!fresh;\n    if (document.querySelector(\u0027.page.on\u0027)?.dataset.page === \u0027health\u0027) drawHealth();\n    return fetch(`/api/health${fresh ? \u0027?fresh=1\u0027 : \u0027\u0027}`, { credentials: \u0027same-origin\u0027 })\n      .then((r) =\u003e (r.status === 401 ? location.reload() : r.ok ? r.json() : null))\n      .then((d) =\u003e { healthBusy = false; if (d \u0026\u0026 d.checks) { setHealth(d); if (fresh) toast(d.totals.error + d.totals.warn ? `Checked: ${d.totals.error} problem${d.totals.error === 1 ? \u0027\u0027 : \u0027s\u0027}, ${d.totals.warn} to look at.` : \u0027Checked: everything is fine.\u0027); } else if (fresh) { drawHealth(); toast(\"Couldn\u0027t run the checks just now.\"); } })\n      .catch(() =\u003e { healthBusy = false; drawHealth(); });\n  }\n  document.addEventListener(\u0027click\u0027, (e) =\u003e {\n    if (e.target.closest(\u0027#healthCheckBtn\u0027)) loadHealth(true);\n    const f = e.target.closest(\u0027[data-hfilter]\u0027);\n    if (f) { healthFilter = f.dataset.hfilter; drawHealth(); markLive(); const box = document.querySelector(\u0027[data-page=health] .scrollbox\u0027); if (box) box.scrollTop = 0; }\n  });\n\n  // ================= DRIVE SYNC =================\n  // Filled from /api/drive/status when the panel is online. Nothing here is made up.\n  let DRIVE = null;            // null = not known yet (offline, or still loading)\n  let driveBusy = false;\n  const ago = (iso) =\u003e {\n    if (!iso) return NONE;\n    const m = Math.round((Date.now() - Date.parse(iso)) / 60000);\n    if (m \u003c 1) return \u0027just now\u0027;\n    if (m \u003c 60) return `${m} min ago`;\n    const h = Math.round(m / 60);\n    if (h \u003c 24) return `${h} h ago`;\n    return new Date(iso).toLocaleDateString(\u0027en-GB\u0027, { day: \u0027numeric\u0027, month: \u0027short\u0027 });\n  };\n  const gbText = (b) =\u003e (b \u003e= 1073741824 ? (b / 1073741824).toFixed(1) + \u0027 GB\u0027 : mbText(b));\n  const driveOn = () =\u003e !!(DRIVE \u0026\u0026 DRIVE.connected \u0026\u0026 !DRIVE.reconnect);\n  const folderUrl = (id) =\u003e (id ? `https://drive.google.com/drive/folders/${encodeURIComponent(id)}` : \u0027https://drive.google.com/drive/my-drive\u0027);\n  function driveTotals() {\n    const s = DRIVE \u0026\u0026 DRIVE.summary;\n    if (!s) return null;\n    const onSite = sum(s.projects, (p) =\u003e p.onSite), inDrive = sum(s.projects, (p) =\u003e p.inDrive);\n    return { onSite, inDrive, files: s.files, bytes: s.bytes };\n  }\n  function driveStorageRow() {\n    const tt = driveTotals();\n    if (!driveOn()) return [\u0027Google Drive\u0027, 0, 1, `${NONE}\u003csmall\u003e${DRIVE \u0026\u0026 DRIVE.reconnect ? \u0027reconnect needed\u0027 : \u0027Drive sync not set up\u0027}\u003c/small\u003e`, true];\n    if (!tt) return [\u0027Google Drive · site copy\u0027, 0, 1, `${NONE}\u003csmall\u003efirst sync not finished\u003c/small\u003e`, true];\n    const q = DRIVE.quota;\n    return [\u0027Google Drive · site copy\u0027, tt.bytes, q \u0026\u0026 q.limit ? q.limit : 15 * 1073741824, `${mbText(tt.bytes)}\u003csmall\u003e${fmt(tt.inDrive)} of ${fmt(tt.onSite)} files · live\u003c/small\u003e`];\n  }\n  function driveCard() {\n    const tt = driveTotals(), q = DRIVE \u0026\u0026 DRIVE.quota;\n    if (!driveOn()) return [\u0027Google Drive\u0027, NONE, \u0027\u0027, 0, DRIVE \u0026\u0026 DRIVE.reconnect ? \u0027Reconnect needed\u0027 : \u0027Drive sync not set up yet\u0027, \u0027\u0027];\n    return [\u0027Google Drive\u0027, q ? gbText(q.used) : NONE, q \u0026\u0026 q.limit ? `/ ${gbText(q.limit)}` : \u0027\u0027, q \u0026\u0026 q.limit ? Math.max(1, pct(q.used, q.limit)) : 0,\n      tt ? `Site copy: ${fmt(tt.inDrive)} files, ${mbText(tt.bytes)}` : \u0027First sync not finished\u0027, \u0027Real\u0027];\n  }\n  function updateDriveChrome() {\n    const tag = $(\u0027driveTag\u0027);\n    const on = driveOn();\n    tag.textContent = on ? \u0027On\u0027 : DRIVE \u0026\u0026 DRIVE.reconnect ? \u0027Fix\u0027 : \u0027Set up\u0027;\n    tag.classList.toggle(\u0027live\u0027, on);\n    $(\u0027promoTitle\u0027).textContent = on ? \u0027Drive copy is on\u0027 : DRIVE \u0026\u0026 DRIVE.reconnect ? \u0027Drive needs reconnecting\u0027 : \u0027Keep a copy in Google Drive\u0027;\n    $(\u0027promoText\u0027).textContent = on\n      ? `Copied to Drive each time you publish. Last copy ${ago(DRIVE.lastSync)}.`\n      : \u0027Every project on your Work page, copied into your Drive each time you publish.\u0027;\n    $(\u0027promoBtn\u0027).textContent = on ? \u0027Open Drive sync\u0027 : \u0027Set up Drive sync\u0027;\n  }\n  function drawDrive() {\n    const online = document.querySelector(\u0027meta[name=\"panel-online\"]\u0027).content === \u00271\u0027;\n    const on = driveOn(), tt = driveTotals(), q = DRIVE \u0026\u0026 DRIVE.quota;\n    const last = DRIVE \u0026\u0026 (DRIVE.lastRun || (DRIVE.runs || [])[0]);\n    const complete = tt \u0026\u0026 tt.inDrive \u003e= tt.onSite \u0026\u0026 !(DRIVE \u0026\u0026 DRIVE.inProgress);\n    scoreCards($(\u0027driveScores\u0027), [\n      [\u0027Drive\u0027, on ? \u0027On\u0027 : DRIVE \u0026\u0026 DRIVE.reconnect ? \u0027Fix\u0027 : \u0027Off\u0027, \u0027\u0027, on ? 100 : 0,\n        on ? esc(DRIVE.email || \u0027\u0027) : DRIVE \u0026\u0026 DRIVE.reconnect ? \u0027Connect Drive again\u0027 : DRIVE ? \u0027Not connected yet\u0027 : online ? \u0027Checking…\u0027 : \u0027Opens when the panel is online\u0027, on ? \u0027Real\u0027 : \u0027\u0027],\n      [\u0027Copied to Drive\u0027, tt \u0026\u0026 on ? fmt(tt.inDrive) : NONE, tt \u0026\u0026 on ? `/ ${fmt(tt.onSite)} files` : \u0027\u0027, tt \u0026\u0026 on ? pct(tt.inDrive, Math.max(1, tt.onSite)) : 0,\n        !on ? \u0027Images and films from the site\u0027 : !tt ? \u0027First sync not finished\u0027 : complete ? \u0027Everything on the site is in Drive\u0027 : \u0027Still copying: press Sync now\u0027, on \u0026\u0026 tt ? \u0027Real\u0027 : \u0027\u0027],\n      [\u0027Drive storage\u0027, on \u0026\u0026 q ? gbText(q.used) : NONE, on \u0026\u0026 q \u0026\u0026 q.limit ? `/ ${gbText(q.limit)}` : \u0027\u0027, on \u0026\u0026 q \u0026\u0026 q.limit ? Math.max(1, pct(q.used, q.limit)) : 0,\n        on \u0026\u0026 tt ? `Site copy uses ${mbText(tt.bytes)}` : \u0027Shared with Gmail and Photos\u0027, on \u0026\u0026 q ? \u0027Real\u0027 : \u0027\u0027],\n      [\u0027Last sync\u0027, on \u0026\u0026 DRIVE.lastSync ? ago(DRIVE.lastSync) : NONE, \u0027\u0027, on \u0026\u0026 DRIVE.lastSync ? 100 : 0,\n        on ? (last \u0026\u0026 last.errors \u0026\u0026 last.errors.length ? \u0027Last run had a problem: see below\u0027 : \u0027Runs after each publish\u0027) : \u0027Runs after each publish once set up\u0027, on \u0026\u0026 DRIVE.lastSync ? \u0027Real\u0027 : \u0027\u0027],\n    ]);\n    const acts = $(\u0027driveActions\u0027);\n    if (on) {\n      acts.innerHTML = `\u003ca class=\"btn\" href=\"${folderUrl(DRIVE.rootId)}\" target=\"_blank\" rel=\"noopener\"\u003eOpen in Drive\u003c/a\u003e\u003cbutton class=\"btn primary\" id=\"driveSyncBtn\" type=\"button\"${driveBusy ? \u0027 disabled\u0027 : \u0027\u0027}\u003e${driveBusy ? \u0027Syncing…\u0027 : \u0027Sync now\u0027}\u003c/button\u003e`;\n    } else {\n      acts.innerHTML = online ? `\u003ca class=\"btn primary\" href=\"/drive/connect\"\u003eConnect Google Drive\u003c/a\u003e` : \u0027\u003cspan class=\"chip sample\"\u003eOffline copy\u003c/span\u003e\u0027;\n    }\n    const s = DRIVE \u0026\u0026 DRIVE.summary;\n    $(\u0027tDrive\u0027).innerHTML = on \u0026\u0026 s ? s.projects.map((pr) =\u003e {\n      const full = pr.inDrive \u003e= pr.onSite;\n      return `\u003ctr\u003e\u003ctd\u003e\u003cb style=\"font-weight:500\"\u003e${esc(pr.title)}\u003c/b\u003e\u003cdiv class=\"mono\" style=\"font-size:11px;color:var(--muted)\"\u003eWork → ${esc(pr.title)} → Website copy\u003c/div\u003e\u003c/td\u003e\n        \u003ctd class=\"num\"\u003e${fmt(pr.inDrive)} / ${fmt(pr.onSite)}\u003c/td\u003e\u003ctd class=\"num\"\u003e${mbText(pr.bytes)}\u003c/td\u003e\n        \u003ctd\u003e\u003cspan class=\"status ${full ? \u0027live good\u0027 : \u0027ni\u0027}\"\u003e${full ? \u0027In Drive\u0027 : \u0027Copying\u0027}\u003c/span\u003e\u003c/td\u003e\n        \u003ctd\u003e${pr.folderId ? `\u003ca class=\"chip\" href=\"${folderUrl(pr.folderId)}\" target=\"_blank\" rel=\"noopener\" style=\"text-decoration:none\"\u003eOpen ↗\u003c/a\u003e` : \u0027\u0027}\u003c/td\u003e\u003c/tr\u003e`;\n    }).join(\u0027\u0027) : `\u003ctr\u003e\u003ctd colspan=\"5\" class=\"empty\"\u003e${on ? \u0027Press Sync now to make the first copy.\u0027 : \u0027Connect Google Drive and your Work page projects will be copied here.\u0027}\u003c/td\u003e\u003c/tr\u003e`;\n    $(\u0027driveRootLink\u0027).href = folderUrl(on \u0026\u0026 DRIVE.rootId);\n    const FOLDER = \u0027\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003cpath d=\"M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z\"/\u003e\u003c/svg\u003e\u0027;\n    const names = s ? s.projects.map((pr) =\u003e pr.title) : PROJECTS.map((pr) =\u003e pr.title);\n    const first = names[0] || \u0027Project\u0027;\n    $(\u0027driveTree\u0027).innerHTML = [\n      [\u0027\u0027, \u0027brandsbykasun.com\u0027, \u0027made by the panel\u0027],\n      [\u0027d1\u0027, \u0027Work\u0027, `${names.length} project${names.length === 1 ? \u0027\u0027 : \u0027s\u0027}`],\n      [\u0027d2\u0027, first, \u0027one folder per project\u0027],\n      [\u0027d3\u0027, \u0027Website copy\u0027, \u0027updated on each publish\u0027],\n      [\u0027d3\u0027, \u0027PNGs\u0027, \u0027yours: finished images\u0027],\n      [\u0027d3\u0027, \u0027Editable files\u0027, \u0027yours: working files\u0027],\n      [\u0027d1\u0027, \u0027Site backups\u0027, \u0027dated copy on each change\u0027],\n    ].map(([d, n, e]) =\u003e `\u003cli class=\"${d}\"\u003e${FOLDER}\u003cspan\u003e${esc(n)}\u003c/span\u003e\u003cspan class=\"end\"\u003e${esc(e)}\u003c/span\u003e\u003c/li\u003e`).join(\u0027\u0027);\n    const runs = (DRIVE \u0026\u0026 DRIVE.runs) || [];\n    const runText = (r) =\u003e {\n      const bits = [];\n      if (r.folders) bits.push(`${r.folders} folder${r.folders === 1 ? \u0027\u0027 : \u0027s\u0027} made`);\n      if (r.uploaded) bits.push(`${r.uploaded} file${r.uploaded === 1 ? \u0027\u0027 : \u0027s\u0027} added`);\n      if (r.updated) bits.push(`${r.updated} replaced`);\n      if (r.removed) bits.push(`${r.removed} taken out`);\n      if (r.cleaned) bits.push(`${r.cleaned} double${r.cleaned === 1 ? \u0027\u0027 : \u0027s\u0027} moved to Drive\u0027s trash`);\n      if (r.remaining) bits.push(\u0027more next round\u0027);\n      return bits.join(\u0027 · \u0027) || \u0027Nothing changed\u0027;\n    };\n    $(\u0027driveRuns\u0027).innerHTML = on \u0026\u0026 runs.length ? runs.slice(0, 6).map((r) =\u003e {\n      const bad = r.errors \u0026\u0026 r.errors.length;\n      return `\u003cli\u003e\u003cspan class=\"status ${bad ? \u0027ni\u0027 : \u0027live good\u0027}\"\u003e${bad ? \u0027Problem\u0027 : \u0027OK\u0027}\u003c/span\u003e\u003cspan class=\"t\"\u003e${esc(bad ? r.errors[0] : runText(r))}${!bad \u0026\u0026 r.changes \u0026\u0026 r.changes.length ? `\u003cdiv style=\"font-size:12px;color:var(--muted);margin-top:2px\"\u003e${esc(r.changes.slice(0, 3).join(\u0027 · \u0027))}${r.changes.length \u003e 3 ? ` · +${r.changes.length - 3} more` : \u0027\u0027}\u003c/div\u003e` : \u0027\u0027}\u003c/span\u003e\u003cspan class=\"end\"\u003e${r.trigger === \u0027publish\u0027 ? \u0027Publish\u0027 : \u0027You\u0027} · ${ago(r.at)}\u003c/span\u003e\u003c/li\u003e`;\n    }).join(\u0027\u0027) : `\u003cli\u003e\u003cspan class=\"t\" style=\"color:var(--muted)\"\u003e${on ? (DRIVE.lastSync ? \u0027No copies in the last 7 days. Older ones are saved in the repo (panel-logs branch).\u0027 : \u0027No syncs yet.\u0027) : \u0027Syncs will be listed here.\u0027}\u003c/span\u003e\u003c/li\u003e`;\n    $(\u0027driveConn\u0027).innerHTML = on\n      ? `Connected to \u003cb\u003e${esc(DRIVE.email || \u0027\u0027)}\u003c/b\u003e since ${esc(new Date(DRIVE.connectedAt).toLocaleDateString(\u0027en-GB\u0027, { day: \u0027numeric\u0027, month: \u0027short\u0027, year: \u0027numeric\u0027 }))}. Google\u0027s narrowest Drive permission: the panel can\u0027t see anything else in your Drive. \u003ca href=\"#drive\" id=\"driveDisconnect\"\u003eDisconnect\u003c/a\u003e`\n      : DRIVE \u0026\u0026 DRIVE.reconnect\n        ? `\u003cb\u003eReconnect needed.\u003c/b\u003e ${esc(DRIVE.reconnect)} \u003ca href=\"/drive/connect\"\u003eConnect again\u003c/a\u003e`\n        : \u0027Connecting asks Google for one permission: \u003cb\u003eonly the files this panel makes\u003c/b\u003e. It can\\\u0027t see or change anything else in your Drive.\u0027;\n    updateDriveChrome();\n  }\n  function setDrive(d) {\n    DRIVE = d;\n    updateDriveChrome();\n    drawn.files = false;\n    const name = document.querySelector(\u0027.page.on\u0027)?.dataset.page;\n    if (name === \u0027drive\u0027 || name === \u0027dashboard\u0027 || name === \u0027files\u0027) { DRAW[name](); markLive(); }\n  }\n  function loadDrive() {\n    return fetch(\u0027/api/drive/status\u0027, { credentials: \u0027same-origin\u0027 }).then((r) =\u003e (r.ok ? r.json() : null)).then((d) =\u003e { if (d) setDrive(d); }).catch(() =\u003e {});\n  }\n  // Sync now: copies whatever main holds now (normally the GitHub Action does this after each\n  // publish). One round copies what fits in a single Cloudflare run (about 20 files);\n  // keep going round by round until everything is in Drive.\n  async function driveSyncNow() {\n    if (driveBusy) return;\n    driveBusy = true; drawDrive();\n    let copied = 0, rounds = 0, last = null;\n    try {\n      for (; rounds \u003c 25; rounds++) {\n        const r = await fetch(\u0027/api/drive/sync\u0027, { method: \u0027POST\u0027, credentials: \u0027same-origin\u0027 });\n        if (r.status === 401) { location.reload(); return; }\n        last = await r.json();\n        if (last.report) copied += (last.report.uploaded || 0) + (last.report.updated || 0);\n        $(\u0027driveProgress\u0027).textContent = `Syncing… ${copied} file${copied === 1 ? \u0027\u0027 : \u0027s\u0027} copied so far`;\n        if (last.busy) await new Promise((res) =\u003e setTimeout(res, 4000));\n        if (!last.remaining) break;\n      }\n    } catch (e) { last = { ok: false, report: { errors: [\"Couldn\u0027t reach the panel. Try again in a minute.\"] } }; }\n    driveBusy = false;\n    $(\u0027driveProgress\u0027).textContent = \u0027\u0027;\n    const errs = last \u0026\u0026 last.report \u0026\u0026 last.report.errors;\n    toast(errs \u0026\u0026 errs.length ? `Sync stopped: ${errs[0]}` : copied ? `Done: ${copied} file${copied === 1 ? \u0027\u0027 : \u0027s\u0027} copied to Drive.` : \u0027Done: Drive already matches the site.\u0027);\n    await loadDrive();\n  }\n  document.addEventListener(\u0027click\u0027, (e) =\u003e {\n    if (e.target.closest(\u0027#driveSyncBtn\u0027)) driveSyncNow();\n    if (e.target.closest(\u0027#driveDisconnect\u0027)) {\n      e.preventDefault();\n      if (!confirm(\u0027Disconnect Google Drive? Your files stay in Drive; the panel just stops copying.\u0027)) return;\n      fetch(\u0027/api/drive/disconnect\u0027, { method: \u0027POST\u0027, credentials: \u0027same-origin\u0027 }).then(() =\u003e { toast(\u0027Drive disconnected. Your files are still in Drive.\u0027); loadDrive(); });\n    }\n  });\n\n  // ================= ROUTER \u0026 HEADER =================\n  const TITLES = { messages: \u0027Messages\u0027, dashboard: \u0027Dashboard\u0027, analytics: \u0027Analytics\u0027, search: \u0027Google search\u0027, projects: \u0027Projects\u0027, health: \u0027Health\u0027, files: \u0027File server\u0027, drive: \u0027Drive sync\u0027, editor: \u0027Upload project\u0027, sitetext: \u0027Site text\u0027, trash: \u0027Trash\u0027, performance: \u0027Performance\u0027 };\n  // Greeting by the time of day, with a small colourful picture for each part of the day.\n  const GREET_ICONS = {\n    morning: \u0027\u003csvg viewBox=\"0 0 48 48\" aria-hidden=\"true\"\u003e\u003cdefs\u003e\u003clinearGradient id=\"gm\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"\u003e\u003cstop offset=\"0\" stop-color=\"#ffd36b\"/\u003e\u003cstop offset=\"1\" stop-color=\"#ff8a3d\"/\u003e\u003c/linearGradient\u003e\u003c/defs\u003e\u003cg stroke=\"#ffb547\" stroke-width=\"2.6\" stroke-linecap=\"round\"\u003e\u003cpath d=\"M24 8v5M10.5 14.5l3.5 3.5M37.5 14.5 34 18M5 28h5M38 28h5\"/\u003e\u003c/g\u003e\u003cpath d=\"M12 32a12 12 0 0 1 24 0z\" fill=\"url(#gm)\"/\u003e\u003cpath d=\"M6 35h36\" stroke=\"#7aa7ff\" stroke-width=\"2.6\" stroke-linecap=\"round\"/\u003e\u003cpath d=\"M12 40h24\" stroke=\"#7aa7ff\" stroke-width=\"2.6\" stroke-linecap=\"round\" opacity=\".6\"/\u003e\u003c/svg\u003e\u0027,\n    afternoon: \u0027\u003csvg viewBox=\"0 0 48 48\" aria-hidden=\"true\"\u003e\u003cdefs\u003e\u003cradialGradient id=\"ga\" cx=\".4\" cy=\".35\" r=\".7\"\u003e\u003cstop offset=\"0\" stop-color=\"#fff3a6\"/\u003e\u003cstop offset=\".6\" stop-color=\"#ffd23f\"/\u003e\u003cstop offset=\"1\" stop-color=\"#ffb020\"/\u003e\u003c/radialGradient\u003e\u003c/defs\u003e\u003cg stroke=\"#ffc53d\" stroke-width=\"2.6\" stroke-linecap=\"round\"\u003e\u003cpath d=\"M24 4v5M24 39v5M4 24h5M39 24h5M9.9 9.9l3.5 3.5M34.6 34.6l3.5 3.5M9.9 38.1l3.5-3.5M34.6 13.4l3.5-3.5\"/\u003e\u003c/g\u003e\u003ccircle cx=\"24\" cy=\"24\" r=\"10\" fill=\"url(#ga)\"/\u003e\u003c/svg\u003e\u0027,\n    evening: \u0027\u003csvg viewBox=\"0 0 48 48\" aria-hidden=\"true\"\u003e\u003cdefs\u003e\u003clinearGradient id=\"ge\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"\u003e\u003cstop offset=\"0\" stop-color=\"#ff9a5a\"/\u003e\u003cstop offset=\"1\" stop-color=\"#ff4f7b\"/\u003e\u003c/linearGradient\u003e\u003c/defs\u003e\u003cpath d=\"M10 30a14 14 0 0 1 28 0z\" fill=\"url(#ge)\"/\u003e\u003cpath d=\"M5 33h38\" stroke=\"#b07cff\" stroke-width=\"2.6\" stroke-linecap=\"round\"/\u003e\u003cpath d=\"M11 38h26\" stroke=\"#8b6bff\" stroke-width=\"2.6\" stroke-linecap=\"round\" opacity=\".75\"/\u003e\u003cpath d=\"M17 43h14\" stroke=\"#6b5bff\" stroke-width=\"2.6\" stroke-linecap=\"round\" opacity=\".5\"/\u003e\u003c/svg\u003e\u0027,\n    night: \u0027\u003csvg viewBox=\"0 0 48 48\" aria-hidden=\"true\"\u003e\u003cdefs\u003e\u003clinearGradient id=\"gn\" x1=\"0\" y1=\"0\" x2=\"1\" y2=\"1\"\u003e\u003cstop offset=\"0\" stop-color=\"#c7b8ff\"/\u003e\u003cstop offset=\"1\" stop-color=\"#6d5bff\"/\u003e\u003c/linearGradient\u003e\u003c/defs\u003e\u003cpath d=\"M30 8a15 15 0 1 0 10 25A13 13 0 0 1 30 8z\" fill=\"url(#gn)\"/\u003e\u003cg fill=\"#ffe27a\"\u003e\u003cpath d=\"M11 9l1.2 2.6L15 13l-2.8 1.3L11 17l-1.2-2.7L7 13l2.8-1.4z\"/\u003e\u003ccircle cx=\"40\" cy=\"11\" r=\"1.6\"/\u003e\u003ccircle cx=\"7\" cy=\"27\" r=\"1.3\"/\u003e\u003c/g\u003e\u003c/svg\u003e\u0027,\n  };\n  function partOfDay(d = new Date()) { const h = d.getHours(); return h \u003e= 5 \u0026\u0026 h \u003c 12 ? \u0027morning\u0027 : h \u003e= 12 \u0026\u0026 h \u003c 17 ? \u0027afternoon\u0027 : h \u003e= 17 \u0026\u0026 h \u003c 21 ? \u0027evening\u0027 : \u0027night\u0027; }\n  const greetingHTML = () =\u003e { const p = partOfDay(); return `\u003cspan class=\"greet-ico\"\u003e${GREET_ICONS[p]}\u003c/span\u003eGood ${p}, Kasun`; };\n  setInterval(() =\u003e { if (document.querySelector(\u0027.page.on\u0027)?.dataset.page === \u0027dashboard\u0027) $(\u0027title\u0027).innerHTML = greetingHTML(); }, 5 * 60 * 1000);\n  const drawn = {};\n  const DRAW = { messages: () =\u003e drawMessages(), dashboard: drawDashboard, analytics: drawAnalytics, search: () =\u003e drawSeo(), projects: drawProjects, files: drawFiles, drive: drawDrive, health: drawHealth, editor: () =\u003e {}, sitetext: () =\u003e drawSite(), trash: () =\u003e drawTrash(), performance: drawPerformance };\n  function route() {\n    const [page, arg] = (location.hash || \u0027#dashboard\u0027).slice(1).split(\u0027/\u0027);\n    const name = document.querySelector(`.page[data-page=\"${page}\"]`) ? page : \u0027dashboard\u0027;\n    document.querySelectorAll(\u0027.page\u0027).forEach((p) =\u003e p.classList.toggle(\u0027on\u0027, p.dataset.page === name));\n    document.querySelectorAll(\u0027.nav a[data-page]\u0027).forEach((a) =\u003e {\n      const on = a.dataset.page === name;\n      a.classList.toggle(\u0027active\u0027, on);\n      if (on) a.setAttribute(\u0027aria-current\u0027, \u0027page\u0027); else a.removeAttribute(\u0027aria-current\u0027);\n    });\n    const label = name === \u0027editor\u0027 ? (arg ? \u0027Edit project\u0027 : \u0027Upload project\u0027) : TITLES[name];\n    document.querySelectorAll(\u0027.nav a[data-page=\"projects\"]\u0027).forEach((a) =\u003e { if (name === \u0027editor\u0027) a.classList.add(\u0027active\u0027); });\n    if (name === \u0027dashboard\u0027) $(\u0027title\u0027).innerHTML = greetingHTML(); else $(\u0027title\u0027).textContent = label;\n    $(\u0027crumb\u0027).textContent = label;\n    document.title = `${label} · Studio`;\n    if (name === \u0027editor\u0027) drawEditor(decodeURIComponent(arg || \u0027\u0027));\n    if (DRAW[name] \u0026\u0026 (!drawn[name] || name === \u0027dashboard\u0027 || name === \u0027search\u0027 || name === \u0027analytics\u0027 || name === \u0027drive\u0027 || name === \u0027health\u0027 || name === \u0027sitetext\u0027 || name === \u0027trash\u0027)) { DRAW[name](); drawn[name] = true; }\n    markLive();\n    window.scrollTo(0, 0);\n  }\n  // Leaving a page with unsaved changes asks first (editor and Site text).\n  let currentHash = location.hash, leaving = false;\n  const pageOf = (h) =\u003e ((h || \u0027#dashboard\u0027).slice(1).split(\u0027/\u0027)[0] || \u0027dashboard\u0027);\n  window.addEventListener(\u0027hashchange\u0027, async () =\u003e {\n    const from = currentHash, to = location.hash, fromPage = pageOf(from);\n    const unsaved = !leaving \u0026\u0026 from !== to \u0026\u0026 ((fromPage === \u0027editor\u0027 \u0026\u0026 editorUnsaved()) || (fromPage === \u0027sitetext\u0027 \u0026\u0026 siteDirty));\n    if (unsaved) {\n      history.replaceState(null, \u0027\u0027, from || \u0027#dashboard\u0027);\n      const what = fromPage === \u0027editor\u0027 ? \u0027this project\u0027 : \u0027the site text\u0027;\n      const ok = await askConfirm(\u0027Leave without saving?\u0027, `Your changes to ${what} aren\u0027t saved yet. Stay to save them, or leave and lose them.`, \u0027Leave without saving\u0027, \u0027Stay\u0027);\n      if (!ok) return;\n      if (fromPage === \u0027editor\u0027) draft = null; else { siteDirty = false; SITE = null; }\n      leaving = true; location.hash = to; return;\n    }\n    leaving = false; currentHash = location.hash; route();\n  });\n  // Charts are drawn at their real size, so redraw the visible page when the window changes width.\n  let resizeTimer, lastWidth = window.innerWidth;\n  window.addEventListener(\u0027resize\u0027, () =\u003e {\n    if (window.innerWidth === lastWidth) return;\n    lastWidth = window.innerWidth;\n    clearTimeout(resizeTimer);\n    resizeTimer = setTimeout(() =\u003e {\n      const name = document.querySelector(\u0027.page.on\u0027)?.dataset.page;\n      if (DRAW[name]) { DRAW[name](); markLive(); }\n      Object.keys(drawn).forEach((k) =\u003e { if (k !== name) delete drawn[k]; });\n    }, 150);\n  });\n  $(\u0027today\u0027).textContent = today.toLocaleDateString(\u0027en-US\u0027, { weekday: \u0027long\u0027, year: \u0027numeric\u0027, month: \u0027long\u0027, day: \u0027numeric\u0027 });\n  // Theme: dark by default; the button flips to light and remembers it.\n  const SUN = \u0027\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003ccircle cx=\"12\" cy=\"12\" r=\"4\"/\u003e\u003cpath d=\"M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4\"/\u003e\u003c/svg\u003e\u0027;\n  const MOON = \u0027\u003csvg class=\"i\" viewBox=\"0 0 24 24\"\u003e\u003cpath d=\"M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z\"/\u003e\u003c/svg\u003e\u0027;\n  function syncThemeButton() {\n    const light = document.documentElement.dataset.theme === \u0027light\u0027;\n    $(\u0027theme\u0027).innerHTML = light ? MOON : SUN;\n    $(\u0027theme\u0027).setAttribute(\u0027aria-label\u0027, light ? \u0027Switch to dark mode\u0027 : \u0027Switch to light mode\u0027);\n  }\n  $(\u0027theme\u0027).addEventListener(\u0027click\u0027, () =\u003e {\n    const light = document.documentElement.dataset.theme !== \u0027light\u0027;\n    document.documentElement.dataset.theme = light ? \u0027light\u0027 : \u0027dark\u0027;\n    try { localStorage.setItem(\u0027panel-theme\u0027, light ? \u0027light\u0027 : \u0027dark\u0027); } catch (e) {}\n    syncThemeButton();\n  });\n  syncThemeButton();\n\n  // Search: filters the menu as you type; Enter opens the first match; \"/\" jumps here.\n  const navSearch = $(\u0027navSearch\u0027);\n  const navLinks = [...document.querySelectorAll(\u0027.nav a[data-page]\u0027)];\n  navSearch.addEventListener(\u0027input\u0027, () =\u003e {\n    const q = navSearch.value.trim().toLowerCase();\n    navLinks.forEach((a) =\u003e a.classList.toggle(\u0027hidden\u0027, !!q \u0026\u0026 !a.textContent.toLowerCase().includes(q)));\n  });\n  navSearch.addEventListener(\u0027keydown\u0027, (e) =\u003e {\n    if (e.key === \u0027Enter\u0027) {\n      const first = navLinks.find((a) =\u003e !a.classList.contains(\u0027hidden\u0027));\n      if (first) { location.hash = first.getAttribute(\u0027href\u0027); navSearch.value = \u0027\u0027; navSearch.dispatchEvent(new Event(\u0027input\u0027)); navSearch.blur(); }\n    }\n    if (e.key === \u0027Escape\u0027) { navSearch.value = \u0027\u0027; navSearch.dispatchEvent(new Event(\u0027input\u0027)); navSearch.blur(); }\n  });\n  document.addEventListener(\u0027keydown\u0027, (e) =\u003e {\n    if (e.key === \u0027/\u0027 \u0026\u0026 !/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) { e.preventDefault(); navSearch.focus(); }\n  });\n\n  let toastTimer;\n  // A short message at the bottom. With an action (like Undo) it stays longer and can be clicked.\n  function toast(text, action) {\n    const t = $(\u0027toast\u0027);\n    t.textContent = text;\n    t.classList.toggle(\u0027has-act\u0027, !!action);\n    if (action) {\n      const b = document.createElement(\u0027button\u0027); b.type = \u0027button\u0027; b.className = \u0027toast-act\u0027; b.textContent = action.label;\n      b.addEventListener(\u0027click\u0027, () =\u003e { t.classList.remove(\u0027on\u0027); action.run(); });\n      t.appendChild(b);\n    }\n    t.classList.add(\u0027on\u0027);\n    clearTimeout(toastTimer); toastTimer = setTimeout(() =\u003e t.classList.remove(\u0027on\u0027), action ? 8000 : 4200);\n  }\n\n  // ================= UPLOAD \u0026 EDIT PROJECTS =================\n  // A project is published from here: drop the images (PNG or JPG), fill in the details, Publish. The browser\n  // makes the site images (WebP in five sizes, SEO file names, credit embedded in each file),\n  // the panel saves everything on GitHub as one change, and the site rebuilds on its own.\n  // The site orders a project\u0027s media by the number at the end of each file name (lowest = hero\n  // and Work thumbnail), so the editor names files by position: what you see is what the site shows.\n  const ONLINE = document.querySelector(\u0027meta[name=\"panel-online\"]\u0027).content === \u00271\u0027;\n  const MAX_SIDE = 2000, MAX_BYTES = 1000 * 1000, SMALL_SIDE = 1200, VARIANTS = [1920, 1440, 960, 480];\n  const CATEGORIES = { identity: \u0027Brand identity\u0027, architecture: \u0027Architecture\u0027, hospitality: \u0027Hospitality\u0027, furniture: \u0027Furniture\u0027, other: \u0027Other\u0027 };\n  const OWNER = \u0027Kasun Ranawake\u0027;\n  // Lists to pick from (plus everything used before, and \"Add new…\"). Generic terms only.\n  const INDUSTRIES = [\u0027Architecture\u0027, \u0027Beauty\u0027, \u0027Creative studio\u0027, \u0027Culture and arts\u0027, \u0027Education\u0027, \u0027Fashion\u0027, \u0027Finance\u0027, \u0027Food and beverage\u0027, \u0027Furniture\u0027, \u0027Health and wellness\u0027, \u0027Hospitality\u0027, \u0027Interiors\u0027, \u0027Real estate\u0027, \u0027Retail\u0027, \u0027Sport\u0027, \u0027Technology\u0027, \u0027Travel\u0027];\n  const DISCIPLINES = [\u0027Brand identity\u0027, \u0027Visual identity\u0027, \u0027Studio identity\u0027, \u0027Rebrand\u0027, \u0027Packaging design\u0027, \u0027Art direction\u0027, \u0027Editorial design\u0027, \u0027Web design\u0027, \u0027Typography\u0027, \u0027Illustration\u0027, \u0027Signage and wayfinding\u0027, \u0027Motion design\u0027, \u0027Campaign\u0027];\n  const SCOPES = [\u0027Brand strategy\u0027, \u0027Naming\u0027, \u0027Logo design\u0027, \u0027Brand identity\u0027, \u0027Visual identity\u0027, \u0027Typography\u0027, \u0027Color palette\u0027, \u0027Art direction\u0027, \u0027Photography direction\u0027, \u0027Packaging\u0027, \u0027Editorial design\u0027, \u0027Print collateral\u0027, \u0027Signage\u0027, \u0027Website design\u0027, \u0027Digital applications\u0027, \u0027Social media\u0027, \u0027Motion\u0027, \u0027Brand guidelines\u0027];\n  const CATEGORY_FOR = { Architecture: \u0027architecture\u0027, Interiors: \u0027architecture\u0027, \u0027Real estate\u0027: \u0027architecture\u0027, Hospitality: \u0027hospitality\u0027, \u0027Food and beverage\u0027: \u0027hospitality\u0027, Travel: \u0027hospitality\u0027, Furniture: \u0027furniture\u0027 };\n  const splitDiscipline = (s) =\u003e { const parts = String(s || \u0027\u0027).split(/\\s*[·•]\\s*/).filter(Boolean); return parts.length \u003e 1 ? [parts[0], parts.slice(1).join(\u0027 · \u0027)] : [\u0027\u0027, parts[0] || \u0027\u0027]; };\n  const pgrid = $(\u0027pgrid\u0027), drop = $(\u0027drop\u0027), picker = $(\u0027picker\u0027);\n  let WORK = null, workError = \u0027\u0027, workLoading = null;\n  let draft = null, nextId = 1, busy = false;\n  const ICON = {\n    left: \u0027\u003csvg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"\u003e\u003cpath d=\"m15 18-6-6 6-6\"/\u003e\u003c/svg\u003e\u0027,\n    right: \u0027\u003csvg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"\u003e\u003cpath d=\"m9 18 6-6-6-6\"/\u003e\u003c/svg\u003e\u0027,\n    remove: \u0027\u003csvg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"\u003e\u003cpath d=\"M18 6 6 18M6 6l12 12\"/\u003e\u003c/svg\u003e\u0027,\n    eye: \u0027\u003csvg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"\u003e\u003cpath d=\"M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z\"/\u003e\u003ccircle cx=\"12\" cy=\"12\" r=\"3\"/\u003e\u003c/svg\u003e\u0027,\n    eyeOff: \u0027\u003csvg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"\u003e\u003cpath d=\"M17.9 17.9A10.4 10.4 0 0 1 12 19c-6.4 0-10-7-10-7a18.5 18.5 0 0 1 4.1-5.1M9.9 5.2A9.6 9.6 0 0 1 12 5c6.4 0 10 7 10 7a18.6 18.6 0 0 1-2.2 3.2M1 1l22 22\"/\u003e\u003cpath d=\"M14.1 14.1a3 3 0 1 1-4.2-4.2\"/\u003e\u003c/svg\u003e\u0027,\n    swap: \u0027\u003csvg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"\u003e\u003cpath d=\"M21 12a9 9 0 0 1-15.5 6.3L3 16\"/\u003e\u003cpath d=\"M3 21v-5h5\"/\u003e\u003cpath d=\"M3 12a9 9 0 0 1 15.5-6.3L21 8\"/\u003e\u003cpath d=\"M21 3v5h-5\"/\u003e\u003c/svg\u003e\u0027,\n  };\n\n  // ---- names and text the panel writes for Google ----\n  const slugify = (s) =\u003e String(s || \u0027\u0027).toLowerCase().normalize(\u0027NFKD\u0027).replace(/[\\u0300-\\u036f]/g, \u0027\u0027).replace(/\u0026/g, \u0027 and \u0027).replace(/[^a-z0-9]+/g, \u0027-\u0027).replace(/^-+|-+$/g, \u0027\u0027);\n  const titleCase = (s) =\u003e String(s).replace(/(^|\\s)([a-z])/g, (m, a, b) =\u003e a + b.toUpperCase());\n  const pad2 = (n) =\u003e String(n).padStart(2, \u00270\u0027);\n  const mediaNumber = (v) =\u003e { const m = String(v || \u0027\u0027).match(/[-_](\\d{1,3})\\.[a-z0-9]+$/i); return m ? Number(m[1]) : null; };\n  const pathOf = (src) =\u003e decodeURIComponent(String(src || \u0027\u0027).replace(/^\\/+/, \u0027\u0027));\n  const stemOf = (path) =\u003e path.replace(/^assets\\//, \u0027\u0027).replace(/\\.[^.]+$/, \u0027\u0027);\n  function variantsOf(path) {\n    const s = stemOf(path);\n    if (s.includes(\u0027/\u0027) || /\\.mp4$/i.test(path)) return [path];\n    return [path, `assets/${s}-1920.webp`, `assets/${s}-1440.webp`, `assets/responsive/${s}-960.webp`, `assets/responsive/${s}-480.webp`];\n  }\n  const variantPath = (stem, w) =\u003e (w \u003e= 1440 ? `assets/${stem}-${w}.webp` : `assets/responsive/${stem}-${w}.webp`);\n  function fileStem(slug, keywords, discipline) {\n    const kw = slugify((keywords[0] || String(discipline || \u0027\u0027).split(/[·,]/).pop() || \u0027\u0027)).split(\u0027-\u0027).filter(Boolean).slice(0, 4).join(\u0027-\u0027);\n    if (!kw) return slug;\n    if (kw.startsWith(slug)) return kw;\n    return `${slug}-${kw}`.split(\u0027-\u0027).slice(0, 8).join(\u0027-\u0027);\n  }\n  function firstSentence(text, max) {\n    const t = String(text || \u0027\u0027).replace(/\\s+/g, \u0027 \u0027).trim();\n    const m = t.match(/^.+?[.!?](\\s|$)/);\n    let s = (m ? m[0] : t).trim();\n    if (s.length \u003e max) s = s.slice(0, max - 1).replace(/\\s+\\S*$/, \u0027\u0027) + \u0027…\u0027;\n    return s;\n  }\n  function seoFor(d) {\n    const kw = d.keywords[0] || String(d.discipline || \u0027\u0027).split(/\\s*[·,]\\s*/).pop() || \u0027\u0027;\n    const head = kw \u0026\u0026 !d.title.toLowerCase().includes(kw.toLowerCase()) ? `${d.title} ${titleCase(kw)}` : d.title;\n    const title = `${head} | ${OWNER}`.length \u003c= 62 ? `${head} | ${OWNER}` : `${d.title} | ${OWNER}`;\n    let desc = String(d.overview || d.idea || \u0027\u0027).replace(/\\s+/g, \u0027 \u0027).trim();\n    if (desc.length \u003e 155) desc = desc.slice(0, 152).replace(/\\s+\\S*$/, \u0027\u0027).replace(/[,;:]$/, \u0027\u0027) + \u0027…\u0027;\n    if (desc \u0026\u0026 desc.length \u003c 120) desc = `${desc.replace(/\\.?$/, \u0027.\u0027)} By ${OWNER}.`;\n    return { seoTitle: title, seoDescription: desc || `${d.title}, a ${String(d.discipline || \u0027design\u0027).toLowerCase()} project by ${OWNER}.`, summary: firstSentence(d.overview || d.idea, 200) };\n  }\n  // Image descriptions are the site\u0027s alt text. One written from the image (descAuto) is saved as\n  // \"Project title: description\"; one you wrote yourself is saved exactly as you wrote it.\n  // Hand-written projects show their saved alt text as it is; automatic projects show only real descriptions.\n  function descLoad(p, it) {\n    const alt = String(it.alt || \u0027\u0027).trim();\n    if (!alt) return { desc: \u0027\u0027, descAuto: false };\n    if (p.seoAuto !== true) return { desc: alt, descAuto: false };\n    const pre = `${p.title}: `;\n    const rest = alt.startsWith(pre) ? alt.slice(pre.length).trim() : \u0027\u0027;\n    return rest \u0026\u0026 rest !== it.caption ? { desc: rest, descAuto: true } : { desc: \u0027\u0027, descAuto: false };\n  }\n  const altText = (d, it, i) =\u003e {\n    if (!it.desc) return altFor(d, it, i);\n    const named = d.title \u0026\u0026 it.desc.toLowerCase().startsWith(d.title.toLowerCase());\n    return it.descAuto \u0026\u0026 !named ? `${d.title}: ${it.desc}` : it.desc;\n  };\n  function altFor(d, it, i) {\n    if (it.caption) return `${d.title}: ${it.caption}`;\n    const kws = d.keywords.length ? d.keywords : String(d.scope || d.discipline || \u0027project\u0027).split(/\\s*·\\s*/);\n    return `${d.title} ${String(kws[i % kws.length] || \u0027project\u0027).toLowerCase()}`;\n  }\n\n  // ---- file order: the numbers in your file names ----\n  // The number that orders a file: the last number in its name, ignoring copy marks like \" (1)\" or \" copy 2\".\n  // Camera-style numbers (over 999, like IMG_4821) don\u0027t say where a picture goes, so they count as no number.\n  const rawNumber = (name) =\u003e { const m = String(name).replace(/\\.[^.]+$/, \u0027\u0027).replace(/\\s*\\(\\d+\\)\\s*$/, \u0027\u0027).replace(/[\\s_-]*copy(\\s*\\d+)?\\s*$/i, \u0027\u0027).match(/(\\d+)(?!.*\\d)/); return m ? Number(m[1]) : null; };\n  const lastNumber = (name) =\u003e { const n = rawNumber(name); return n !== null \u0026\u0026 n \u003c= 999 ? n : null; };\n  const ODD = /(copy|final|untitled|screen ?shot|^img[_ -]?\\d|^dsc|^image\\s*\\d*$|\\(\\d+\\)|new folder)/i;\n  function orderCheck(files) {\n    const rows = files.map((f) =\u003e ({ f, n: lastNumber(f.name) }));\n    const natural = (a, b) =\u003e a.f.name.localeCompare(b.f.name, undefined, { numeric: true, sensitivity: \u0027base\u0027 });\n    const numbered = rows.filter((r) =\u003e r.n !== null).sort((a, b) =\u003e a.n - b.n || natural(a, b));\n    const plain = rows.filter((r) =\u003e r.n === null).sort(natural);\n    const notes = [];\n    if (plain.length) notes.push(plain.length === 1 ? `No order number in ${plain[0].f.name}, so it\u0027s placed last. Rename it (01, 02…) or move it into place below.` : `No order number in these names, so they\u0027re placed last: ${plain.map((r) =\u003e r.f.name).join(\u0027, \u0027)}. Rename them (01, 02…) or move them into place below.`);\n    const byN = {};\n    numbered.forEach((r) =\u003e { (byN[r.n] = byN[r.n] || []).push(r.f.name); });\n    Object.entries(byN).filter(([, v]) =\u003e v.length \u003e 1).forEach(([n, v]) =\u003e notes.push(`Two files are number ${n}: ${v.join(\u0027 and \u0027)}. Check which comes first.`));\n    const odd = rows.filter((r) =\u003e ODD.test(r.f.name) || (rawNumber(r.f.name) || 0) \u003e 999);\n    if (odd.length) notes.push(`${odd.length === 1 ? \u0027This name looks\u0027 : \u0027These names look\u0027} like a camera, screenshot or copy name, not a project number: ${odd.map((r) =\u003e r.f.name).join(\u0027, \u0027)}.`);\n    const ns = [...new Set(numbered.map((r) =\u003e r.n))];\n    if (ns.length \u003e 1) {\n      const missing = [];\n      for (let n = ns[0] + 1; n \u003c ns[ns.length - 1] \u0026\u0026 missing.length \u003c 8; n++) if (!ns.includes(n)) missing.push(n);\n      if (missing.length) notes.push(`Number${missing.length === 1 ? \u0027\u0027 : \u0027s\u0027} ${missing.join(\u0027, \u0027)} ${missing.length === 1 ? \u0027is\u0027 : \u0027are\u0027} missing. Fine if that\u0027s on purpose.`);\n    }\n    return { order: [...numbered, ...plain].map((r) =\u003e r.f), notes, confirm: plain.length \u003e 0 || odd.length \u003e 0 || Object.values(byN).some((v) =\u003e v.length \u003e 1) };\n  }\n\n  // ---- images: PNG or JPG → WebP (five sizes) with the credit embedded ----\n  const IMG_OK = /\\.(png|jpe?g)$/i;\n  const toBlob = (canvas, type, q) =\u003e new Promise((res) =\u003e canvas.toBlob(res, type, q));\n  function drawScaled(source, w, h, tw, th) {\n    let cur = source, cw = w, ch = h;\n    while (cw / 2 \u003e= tw * 1.0001 \u0026\u0026 ch / 2 \u003e= th) {\n      const c = document.createElement(\u0027canvas\u0027); c.width = Math.round(cw / 2); c.height = Math.round(ch / 2);\n      const x = c.getContext(\u00272d\u0027); x.imageSmoothingQuality = \u0027high\u0027; x.drawImage(cur, 0, 0, c.width, c.height);\n      cur = c; cw = c.width; ch = c.height;\n    }\n    const out = document.createElement(\u0027canvas\u0027); out.width = tw; out.height = th;\n    const ctx = out.getContext(\u00272d\u0027); ctx.imageSmoothingQuality = \u0027high\u0027; ctx.drawImage(cur, 0, 0, tw, th);\n    return out;\n  }\n  const xmlEsc = (s) =\u003e String(s).replace(/\u0026/g, \u0027\u0026amp;\u0027).replace(/\u003c/g, \u0027\u0026lt;\u0027).replace(/\u003e/g, \u0027\u0026gt;\u0027).replace(/\"/g, \u0027\u0026quot;\u0027);\n  function xmpPacket(m) {\n    return `\u003c?xpacket begin=\"\\uFEFF\" id=\"W5M0MpCehiHzreSzNTczkc9d\"?\u003e\u003cx:xmpmeta xmlns:x=\"adobe:ns:meta/\"\u003e\u003crdf:RDF xmlns:rdf=\"http://www.w3.org/1999/02/22-rdf-syntax-ns#\"\u003e`\n      + \u0027\u003crdf:Description rdf:about=\"\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:photoshop=\"http://ns.adobe.com/photoshop/1.0/\" xmlns:xmpRights=\"http://ns.adobe.com/xap/1.0/rights/\"\u003e\u0027\n      + `\u003cdc:title\u003e\u003crdf:Alt\u003e\u003crdf:li xml:lang=\"x-default\"\u003e${xmlEsc(m.title)}\u003c/rdf:li\u003e\u003c/rdf:Alt\u003e\u003c/dc:title\u003e`\n      + `\u003cdc:description\u003e\u003crdf:Alt\u003e\u003crdf:li xml:lang=\"x-default\"\u003e${xmlEsc(m.description)}\u003c/rdf:li\u003e\u003c/rdf:Alt\u003e\u003c/dc:description\u003e`\n      + `\u003cdc:creator\u003e\u003crdf:Seq\u003e\u003crdf:li\u003e${OWNER}\u003c/rdf:li\u003e\u003c/rdf:Seq\u003e\u003c/dc:creator\u003e`\n      + `\u003cdc:rights\u003e\u003crdf:Alt\u003e\u003crdf:li xml:lang=\"x-default\"\u003e© ${xmlEsc(m.year)} ${OWNER}. All rights reserved.\u003c/rdf:li\u003e\u003c/rdf:Alt\u003e\u003c/dc:rights\u003e`\n      + (m.keywords.length ? `\u003cdc:subject\u003e\u003crdf:Bag\u003e${m.keywords.map((k) =\u003e `\u003crdf:li\u003e${xmlEsc(k)}\u003c/rdf:li\u003e`).join(\u0027\u0027)}\u003c/rdf:Bag\u003e\u003c/dc:subject\u003e` : \u0027\u0027)\n      + `\u003cphotoshop:Credit\u003e${OWNER}\u003c/photoshop:Credit\u003e\u003cxmpRights:Marked\u003eTrue\u003c/xmpRights:Marked\u003e\u003cxmpRights:WebStatement\u003ehttps://brandsbykasun.com/\u003c/xmpRights:WebStatement\u003e`\n      + \u0027\u003c/rdf:Description\u003e\u003c/rdf:RDF\u003e\u003c/x:xmpmeta\u003e\u003c?xpacket end=\"w\"?\u003e\u0027;\n  }\n  // Adds an XMP chunk (and the VP8X header it needs) to a WebP file. If the result can\u0027t be\n  // read back, the plain image is used: the picture always wins over its metadata.\n  async function withXmp(blob, w, h, meta) {\n    const src = new Uint8Array(await blob.arrayBuffer());\n    const tag = (o) =\u003e String.fromCharCode(src[o], src[o + 1], src[o + 2], src[o + 3]);\n    if (src.length \u003c 20 || tag(0) !== \u0027RIFF\u0027 || tag(8) !== \u0027WEBP\u0027) return blob;\n    const chunks = []; let off = 12;\n    while (off + 8 \u003c= src.length) {\n      const size = src[off + 4] | (src[off + 5] \u003c\u003c 8) | (src[off + 6] \u003c\u003c 16) | (src[off + 7] \u003c\u003c 24);\n      chunks.push({ id: tag(off), data: src.subarray(off + 8, off + 8 + size) });\n      off += 8 + size + (size \u0026 1);\n    }\n    if (chunks.some((c) =\u003e c.id === \u0027XMP \u0027)) return blob;\n    const chunk = (id, data) =\u003e {\n      const out = new Uint8Array(8 + data.length + (data.length \u0026 1));\n      for (let i = 0; i \u003c 4; i++) out[i] = id.charCodeAt(i);\n      new DataView(out.buffer).setUint32(4, data.length, true); out.set(data, 8);\n      return out;\n    };\n    let parts;\n    const vp8x = chunks.find((c) =\u003e c.id === \u0027VP8X\u0027);\n    if (vp8x) { const d = new Uint8Array(vp8x.data); d[0] |= 0x04; parts = chunks.map((c) =\u003e chunk(c.id, c === vp8x ? d : c.data)); }\n    else {\n      const d = new Uint8Array(10); let flags = 0x04;\n      if (chunks[0] \u0026\u0026 chunks[0].id === \u0027VP8L\u0027 \u0026\u0026 chunks[0].data.length \u003e 4 \u0026\u0026 (chunks[0].data[4] \u0026 0x10)) flags |= 0x10;\n      d[0] = flags; const W = w - 1, H = h - 1;\n      d[4] = W \u0026 255; d[5] = (W \u003e\u003e 8) \u0026 255; d[6] = (W \u003e\u003e 16) \u0026 255; d[7] = H \u0026 255; d[8] = (H \u003e\u003e 8) \u0026 255; d[9] = (H \u003e\u003e 16) \u0026 255;\n      parts = [chunk(\u0027VP8X\u0027, d), ...chunks.map((c) =\u003e chunk(c.id, c.data))];\n    }\n    parts.push(chunk(\u0027XMP \u0027, new TextEncoder().encode(xmpPacket(meta))));\n    const head = new Uint8Array(12); head.set([82, 73, 70, 70]); head.set([87, 69, 66, 80], 8);\n    new DataView(head.buffer).setUint32(4, 4 + parts.reduce((s, p) =\u003e s + p.length, 0), true);\n    const out = new Blob([head, ...parts], { type: \u0027image/webp\u0027 });\n    try { (await createImageBitmap(out)).close(); return out; } catch (e) { return blob; }\n  }\n  async function makeImages(file) {\n    if (!IMG_OK.test(file.name)) throw new Error(\u0027Only PNG or JPG files can be uploaded.\u0027);\n    let bmp;\n    try { bmp = await createImageBitmap(file); } catch (e) { throw new Error(\"Can\u0027t read this image. Export it again as PNG or JPG.\"); }\n    const w = bmp.width, h = bmp.height;\n    try {\n      const scale = Math.min(1, MAX_SIDE / Math.max(w, h));\n      let tw = Math.round(w * scale), th = Math.round(h * scale), base = null;\n      for (let round = 0; round \u003c 6 \u0026\u0026 !base; round++) {\n        const canvas = drawScaled(bmp, w, h, tw, th);\n        for (const q of [0.9, 0.85, 0.8, 0.75, 0.7, 0.64, 0.58]) {\n          const blob = await toBlob(canvas, \u0027image/webp\u0027, q);\n          if (!blob || blob.type !== \u0027image/webp\u0027) throw new Error(\"This browser can\u0027t make WebP images. Use Chrome or Edge.\");\n          if (blob.size \u003c MAX_BYTES) { base = { blob, w: tw, h: th }; break; }\n        }\n        if (!base) { tw = Math.round(tw * 0.9); th = Math.round(th * 0.9); }\n      }\n      if (!base) throw new Error(\"Couldn\u0027t get this image under 1 MB.\");\n      const sizes = {};\n      for (const vw of VARIANTS) {\n        if (vw \u003e= base.w) continue;\n        const vh = Math.round(base.h * vw / base.w);\n        sizes[vw] = { blob: await toBlob(drawScaled(bmp, w, h, vw, vh), \u0027image/webp\u0027, 0.82), w: vw, h: vh };\n      }\n      return { base, sizes, srcW: w, srcH: h, layout: w / h \u003e= 1.9 ? \u0027full\u0027 : h \u003e w * 1.1 ? \u0027tall\u0027 : \u0027wide\u0027 };\n    } finally { bmp.close(); }\n  }\n\n  // ---- the draft: one project being uploaded or edited ----\n  function orderedMedia(p) {\n    const cover = { type: \u0027image\u0027, src: p.cover, alt: p.coverAlt, isCover: true };\n    const seen = new Set();\n    let list = [cover, ...(p.gallery || [])].filter((it) =\u003e { const k = pathOf(it.src); if (!it.src || seen.has(k)) return false; seen.add(k); return true; });\n    if (list.every((it) =\u003e mediaNumber(it.src) !== null)) list = list.map((it, i) =\u003e ({ it, i })).sort((a, b) =\u003e mediaNumber(a.it.src) - mediaNumber(b.it.src) || a.i - b.i).map((x) =\u003e x.it);\n    return list;\n  }\n  function newDraft() {\n    return { slug: \u0027\u0027, isNew: true, title: \u0027\u0027, idea: \u0027\u0027, overview: \u0027\u0027, discipline: \u0027\u0027, scope: [], year: String(new Date().getFullYear()), category: \u0027identity\u0027, client: \u0027Self-initiated\u0027, clientUrl: \u0027\u0027, keywords: [], items: [], removed: [], notes: [], confirm: false, confirmed: false, seoAuto: true, original: null };\n  }\n  function draftFrom(p) {\n    const d = newDraft();\n    Object.assign(d, { slug: p.slug, isNew: false, title: p.title || \u0027\u0027, idea: p.idea || \u0027\u0027, overview: p.overview || \u0027\u0027, discipline: p.discipline || \u0027\u0027, scope: String(p.scope || \u0027\u0027).split(/\\s*[·•]\\s*/).filter(Boolean),\n      year: p.year || \u0027\u0027, category: p.category || \u0027other\u0027, client: p.client || \u0027\u0027, clientUrl: p.clientUrl || \u0027\u0027, keywords: (p.keywords || []).slice(0, 10), seoAuto: p.seoAuto === true, original: p, projectHidden: p.hidden === true, categoryTouched: true });\n    d.items = orderedMedia(p).map((it) =\u003e ({ id: nextId++, type: it.type === \u0027video\u0027 ? \u0027video\u0027 : \u0027image\u0027, src: it.src, path: pathOf(it.src), poster: it.poster || \u0027\u0027, alt: it.alt || \u0027\u0027, ...descLoad(p, it), caption: it.caption || \u0027\u0027, layout: it.layout || \u0027wide\u0027, hidden: !!it.hidden, isCover: !!it.isCover }));\n    return d;\n  }\n  const visibleItems = () =\u003e draft.items.filter((it) =\u003e !it.hidden);\n  // What would be saved, to tell whether anything changed since opening (or the last save).\n  function snapshot(d) {\n    return JSON.stringify({ t: d.title, i: d.idea, o: d.overview, di: d.discipline, s: d.scope, y: d.year, c: d.category, cl: d.client, u: d.clientUrl, k: d.keywords,\n      items: d.items.map((it) =\u003e [it.id, it.path || \u0027\u0027, !!it.file, !!it.hidden, it.caption || \u0027\u0027, it.layout || \u0027\u0027, it.desc || \u0027\u0027, !!it.descAuto]), r: d.removed.length });\n  }\n  const changed = () =\u003e !draft || draft.isNew || !draft.snap || snapshot(draft) !== draft.snap;\n\n  function addFiles(files) {\n    const png = files.filter((f) =\u003e IMG_OK.test(f.name));\n    const other = files.filter((f) =\u003e !png.includes(f));\n    if (other.length) toast(`Only PNG or JPG files can be uploaded. Skipped: ${other.slice(0, 4).map((f) =\u003e f.name).join(\u0027, \u0027)}${other.length \u003e 4 ? \u0027…\u0027 : \u0027\u0027}`);\n    if (!png.length) return;\n    // A file numbered like an image already here replaces that image (03 replaces image 03);\n    // everything else is added after the others, in file-number order.\n    const rest = [], replaced = [], used = new Set();\n    orderCheck(png).order.forEach((file) =\u003e {\n      const n = lastNumber(file.name), target = n ? draft.items[n - 1] : null;\n      if (target \u0026\u0026 target.type === \u0027image\u0027 \u0026\u0026 !used.has(target)) {\n        used.add(target);\n        if (target.url) URL.revokeObjectURL(target.url); if (target.outUrl) URL.revokeObjectURL(target.outUrl);\n        Object.assign(target, { file, url: URL.createObjectURL(file), out: null, outUrl: \u0027\u0027, busy: true, error: \u0027\u0027, warn: \u0027\u0027, alt: \u0027\u0027, desc: \u0027\u0027, descAuto: false, mark: \u0027replaced\u0027, saved: false });\n        replaced.push(target);\n      } else rest.push(file);\n    });\n    const check = orderCheck(rest);\n    draft.notes = rest.length ? check.notes : []; draft.confirm = rest.length ? check.confirm : false; draft.confirmed = false;\n    const fresh = check.order.map((file) =\u003e ({ id: nextId++, type: \u0027image\u0027, file, url: URL.createObjectURL(file), out: null, busy: true, error: \u0027\u0027, warn: \u0027\u0027, desc: \u0027\u0027, descAuto: false, caption: \u0027\u0027, layout: \u0027wide\u0027, hidden: false, mark: \u0027new\u0027 }));\n    draft.items = draft.items.concat(fresh);\n    if (replaced.length) toast(`Replaced ${replaced.length} image${replaced.length === 1 ? \u0027\u0027 : \u0027s\u0027} (matched by number)${fresh.length ? ` and added ${fresh.length}` : \u0027\u0027}.`);\n    renderEditor();\n    [...replaced, ...fresh].forEach((it) =\u003e processItem(it));\n  }\n  let queue = Promise.resolve();\n  function processItem(it) {\n    queue = queue.then(async () =\u003e {\n      if (!draft || !draft.items.includes(it)) return;\n      try {\n        it.out = await makeImages(it.file);\n        it.outUrl = URL.createObjectURL(it.out.base.blob);\n        it.layout = it.out.layout;\n        if (Math.max(it.out.srcW, it.out.srcH) \u003c SMALL_SIDE) it.warn = `Small (${it.out.srcW}×${it.out.srcH}px): may look soft on big screens.`;\n      } catch (e) { it.error = e.message; }\n      it.busy = false;\n      renderEditor();\n      if (!it.error \u0026\u0026 !it.desc) describeLater(it);\n    });\n    return queue;\n  }\n\n  // ---- image descriptions: Cloudflare reads each image and writes one sentence (you can edit it) ----\n  // Saved as the image\u0027s alt text, \"Project title: description\", which Google and screen readers use.\n  let descWaiting = [], descRunning = 0, descStopped = false;\n  function describeLater(it) {\n    if (!ONLINE || descStopped || it.type !== \u0027image\u0027 || descWaiting.includes(it) || it.descBusy) return;\n    descWaiting.push(it); it.descBusy = \u0027wait\u0027; paintDesc(it); descPump();\n  }\n  function descPump() {\n    while (descRunning \u003c 2 \u0026\u0026 descWaiting.length) {\n      const it = descWaiting.shift();\n      descRunning += 1;\n      describeNow(it).finally(() =\u003e { descRunning -= 1; descPump(); });\n    }\n  }\n  // A small JPEG copy (560px on the long side) is all the model needs.\n  async function smallJpeg(it) {\n    const src = it.outUrl || it.url || (it.src ? `/api/work/image?src=${encodeURIComponent(it.src)}` : \u0027\u0027);\n    if (!src) throw new Error(\u0027No image to read.\u0027);\n    const img = new Image();\n    await new Promise((ok, bad) =\u003e { img.onload = ok; img.onerror = () =\u003e bad(new Error(\u0027Could not load the image.\u0027)); img.src = src; });\n    const k = Math.min(1, 560 / Math.max(img.naturalWidth, img.naturalHeight));\n    const c = document.createElement(\u0027canvas\u0027); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);\n    const g = c.getContext(\u00272d\u0027); g.fillStyle = \u0027#fff\u0027; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);\n    return await new Promise((ok, bad) =\u003e c.toBlob((b) =\u003e (b ? ok(b) : bad(new Error(\u0027Could not read the image.\u0027))), \u0027image/jpeg\u0027, 0.82));\n  }\n  async function describeNow(it) {\n    if (!draft || !draft.items.includes(it)) { it.descBusy = false; return; }\n    it.descBusy = \u0027run\u0027; paintDesc(it);\n    const before = it.desc;\n    try {\n      const blob = await smallJpeg(it);\n      const r = await fetch(\u0027/api/work/describe\u0027, { method: \u0027POST\u0027, body: blob, headers: { \u0027x-panel\u0027: \u00271\u0027, \u0027content-type\u0027: \u0027image/jpeg\u0027, \u0027x-context\u0027: encodeURIComponent([draft.title, draft.discipline].filter(Boolean).join(\u0027, \u0027)) } });\n      const d = await r.json().catch(() =\u003e ({}));\n      if (!r.ok || !d.ok) {\n        if (d.limit) { descStopped = true; descWaiting.forEach((x) =\u003e { x.descBusy = false; paintDesc(x); }); descWaiting = []; }\n        throw new Error(d.error || `The panel answered ${r.status}.`);\n      }\n      if (it.desc === before) { it.desc = d.description; it.descAuto = true; }   // never overwrite what you typed meanwhile\n    } catch (e) {\n      if (!it.descErrShown) toast(e.message);\n      it.descErrShown = true;\n    }\n    it.descBusy = false; paintDesc(it); renderState();\n  }\n  const SPARK = \u0027\u003csvg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"\u003e\u003cpath d=\"M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6\"/\u003e\u003c/svg\u003e\u0027;\n  function descRow(it) {\n    if (it.type !== \u0027image\u0027) return \u0027\u0027;\n    const busy = !!it.descBusy;\n    const ph = busy ? (it.descBusy === \u0027wait\u0027 ? \u0027Waiting to read the image…\u0027 : \u0027Reading the image…\u0027) : \u0027What\\\u0027s in the image (for Google)\u0027;\n    return `\u003cdiv class=\"pdesc\" data-descrow=\"${it.id}\"\u003e\u003cinput class=\"pcap\" data-desc=\"${it.id}\" maxlength=\"150\" placeholder=\"${ph}\" value=\"${esc(it.desc || \u0027\u0027)}\"${busy ? \u0027 disabled\u0027 : \u0027\u0027} title=\"${it.descAuto ? `Saved on the site as “${esc(draft.title || \u0027Project\u0027)}: …”` : \u0027Saved on the site exactly as written\u0027}\"\u003e`\n      + `\u003cbutton type=\"button\" class=\"pai\" data-describe=\"${it.id}\" title=\"${it.desc ? \u0027Write it again from the image\u0027 : \u0027Write it from the image\u0027}\" aria-label=\"Describe from the image\"${busy || !ONLINE ? \u0027 disabled\u0027 : \u0027\u0027}\u003e${busy ? \u0027\u003cspan class=\"spin\"\u003e\u003c/span\u003e\u0027 : SPARK}\u003c/button\u003e\u003c/div\u003e`;\n  }\n  function paintDesc(it) {\n    const row = pgrid.querySelector(`[data-descrow=\"${it.id}\"]`);\n    if (row) row.outerHTML = descRow(it);\n    paintDescAll();\n  }\n  const undescribed = () =\u003e (draft ? draft.items.filter((it) =\u003e it.type === \u0027image\u0027 \u0026\u0026 !it.error \u0026\u0026 !it.busy \u0026\u0026 !it.desc \u0026\u0026 !it.descBusy) : []);\n  function paintDescAll() {\n    const b = $(\u0027descAll\u0027); if (!b) return;\n    const n = undescribed().length;\n    b.hidden = !ONLINE || !n || descStopped;\n    b.textContent = `Describe ${n} image${n === 1 ? \u0027\u0027 : \u0027s\u0027}`;\n  }\n\n  // ---- form ----\n  const uniq = (arr) =\u003e [...new Set(arr.map((s) =\u003e String(s || \u0027\u0027).trim()).filter(Boolean))].sort((a, b) =\u003e a.localeCompare(b));\n  function fillChoice(sel, values, current, extra = []) {\n    const vals = uniq([...values, ...extra, current]);\n    sel.innerHTML = (current ? \u0027\u0027 : \u0027\u003coption value=\"\" selected\u003eChoose…\u003c/option\u003e\u0027) + vals.map((v) =\u003e `\u003coption value=\"${esc(v)}\"${v === current ? \u0027 selected\u0027 : \u0027\u0027}\u003e${esc(v)}\u003c/option\u003e`).join(\u0027\u0027) + \u0027\u003coption value=\"__new\"\u003eAdd new…\u003c/option\u003e\u0027;\n  }\n  function choiceValue(sel, input) { return sel.value === \u0027__new\u0027 ? input.value.trim() : sel.value; }\n  function bindChoice(sel, input) {\n    sel.addEventListener(\u0027change\u0027, () =\u003e { input.hidden = sel.value !== \u0027__new\u0027; if (!input.hidden) input.focus(); readForm(); });\n    input.addEventListener(\u0027input\u0027, readForm);\n  }\n  // Self-initiated work has no client site: the box is greyed out and emptied, and the project page shows \"Self-initiated\".\n  function syncClientUrl() {\n    const self = /^self[- ]initiated$/i.test(draft.client || \u0027\u0027);\n    const el = $(\u0027fClientUrl\u0027);\n    el.disabled = self;\n    if (self) el.value = \u0027\u0027;\n    el.placeholder = self ? \u0027Not needed for self-initiated work\u0027 : \u0027https://\u0027;\n    $(\u0027fClientUrlHint\u0027).textContent = self ? \u0027Self-initiated: the project page shows \"Self-initiated\" as the client, with no link.\u0027 : \u0027Makes the client name on the project page a link to their site. Leave it empty if they don\\\u0027t have one.\u0027;\n  }\n  function fillForm() {\n    const all = WORK ? WORK.projects : [];\n    $(\u0027fTitle\u0027).value = draft.title; $(\u0027fIdea\u0027).value = draft.idea; $(\u0027fOverview\u0027).value = draft.overview; $(\u0027fClientUrl\u0027).value = draft.clientUrl;\n    const [ind, disc] = splitDiscipline(draft.discipline);\n    fillChoice($(\u0027fIndustry\u0027), [...INDUSTRIES, ...all.map((p) =\u003e splitDiscipline(p.discipline)[0])], ind); $(\u0027fIndustryNew\u0027).hidden = true; $(\u0027fIndustryNew\u0027).value = \u0027\u0027;\n    fillChoice($(\u0027fDiscipline\u0027), [...DISCIPLINES, ...all.map((p) =\u003e splitDiscipline(p.discipline)[1])], disc); $(\u0027fDisciplineNew\u0027).hidden = true; $(\u0027fDisciplineNew\u0027).value = \u0027\u0027;\n    fillChoice($(\u0027fClient\u0027), all.map((p) =\u003e p.client), draft.client, [\u0027Self-initiated\u0027]); $(\u0027fClientNew\u0027).hidden = true; $(\u0027fClientNew\u0027).value = \u0027\u0027;\n    const y = new Date().getFullYear(), years = []; for (let i = y + 1; i \u003e= 2015; i--) years.push(String(i));\n    if (draft.year \u0026\u0026 !years.includes(draft.year)) years.push(draft.year);\n    $(\u0027fYear\u0027).innerHTML = years.map((v) =\u003e `\u003coption${v === draft.year ? \u0027 selected\u0027 : \u0027\u0027}\u003e${v}\u003c/option\u003e`).join(\u0027\u0027);\n    const cats = { ...CATEGORIES }; all.forEach((p) =\u003e { if (p.category \u0026\u0026 !cats[p.category]) cats[p.category] = titleCase(p.category); });\n    $(\u0027fCategory\u0027).innerHTML = Object.entries(cats).map(([k, v]) =\u003e `\u003coption value=\"${esc(k)}\"${k === draft.category ? \u0027 selected\u0027 : \u0027\u0027}\u003e${esc(v)}\u003c/option\u003e`).join(\u0027\u0027);\n    $(\u0027fDisciplineShow\u0027).textContent = draft.discipline || \u0027Industry · Discipline\u0027;\n    syncClientUrl();\n    renderScope(); renderTags();\n  }\n  function scopeOptions() { return uniq([...SCOPES, ...(WORK ? WORK.projects : []).flatMap((p) =\u003e String(p.scope || \u0027\u0027).split(/\\s*[·•]\\s*/)), ...draft.scope]); }\n  function renderScope() {\n    $(\u0027fScope\u0027).innerHTML = scopeOptions().map((s) =\u003e `\u003cbutton type=\"button\" aria-pressed=\"${draft.scope.includes(s)}\" data-scope=\"${esc(s)}\"\u003e${esc(s)}\u003c/button\u003e`).join(\u0027\u0027);\n  }\n  function renderTags() {\n    $(\u0027kwBox\u0027).querySelectorAll(\u0027.tag\u0027).forEach((t) =\u003e t.remove());\n    draft.keywords.forEach((k, i) =\u003e {\n      const s = document.createElement(\u0027span\u0027); s.className = \u0027tag\u0027;\n      s.innerHTML = `${esc(k)}\u003cbutton type=\"button\" data-kw=\"${i}\" aria-label=\"Remove ${esc(k)}\"\u003e${ICON.remove}\u003c/button\u003e`;\n      $(\u0027kwBox\u0027).insertBefore(s, $(\u0027kwInput\u0027));\n    });\n    $(\u0027kwCount\u0027).textContent = `${draft.keywords.length} / 10`;\n    renderSugg();\n    $(\u0027kwInput\u0027).disabled = draft.keywords.length \u003e= 10;\n    $(\u0027kwInput\u0027).placeholder = draft.keywords.length \u003e= 10 ? \u002710 keywords: the most that helps\u0027 : \u0027Type a keyword, press Enter\u0027;\n  }\n  // Keyword ideas from what you picked: industry, discipline and scope (click to add).\n  function suggestions() {\n    const [ind, disc] = splitDiscipline(draft.discipline);\n    const i = ind.toLowerCase(), d = disc.toLowerCase(), out = [];\n    if (i \u0026\u0026 d) out.push(`${i} ${d}`);\n    if (d) out.push(d, `${d} design`.replace(/design design/, \u0027design\u0027));\n    if (i) out.push(`${i} branding`, `${i} logo`, `${i} brand`);\n    draft.scope.forEach((s) =\u003e out.push(s.toLowerCase()));\n    if (draft.client \u0026\u0026 !/^self[- ]initiated$/i.test(draft.client)) out.push(`${draft.client.toLowerCase()} branding`);\n    out.push(\u0027brand designer\u0027, \u0027brand identity designer\u0027);\n    const have = new Set(draft.keywords.map((k) =\u003e k.toLowerCase()));\n    return [...new Set(out.map((s) =\u003e s.replace(/\\s+/g, \u0027 \u0027).trim()))].filter((s) =\u003e s \u0026\u0026 s.length \u003c= 40 \u0026\u0026 !have.has(s)).slice(0, 12);\n  }\n  function renderSugg() {\n    const list = draft.keywords.length \u003e= 10 ? [] : suggestions();\n    $(\u0027kwSugg\u0027).innerHTML = list.map((s) =\u003e `\u003cbutton type=\"button\" data-sugg=\"${esc(s)}\"\u003e+ ${esc(s)}\u003c/button\u003e`).join(\u0027\u0027) || \u0027\u003cspan class=\"hint\"\u003ePick an industry, discipline and scope for ideas.\u003c/span\u003e\u0027;\n  }\n  function addKeyword(raw) {\n    raw.split(/[,#\\n]/).map((s) =\u003e s.replace(/\\s+/g, \u0027 \u0027).trim()).filter(Boolean).forEach((k) =\u003e {\n      if (draft.keywords.length \u003c 10 \u0026\u0026 !draft.keywords.some((x) =\u003e x.toLowerCase() === k.toLowerCase())) draft.keywords.push(k.slice(0, 40));\n    });\n    renderTags(); renderSerp();\n  }\n  function readForm() {\n    if (!draft) return;\n    draft.title = $(\u0027fTitle\u0027).value.trim(); draft.idea = $(\u0027fIdea\u0027).value.trim(); draft.overview = $(\u0027fOverview\u0027).value.trim();\n    const ind = choiceValue($(\u0027fIndustry\u0027), $(\u0027fIndustryNew\u0027)), disc = choiceValue($(\u0027fDiscipline\u0027), $(\u0027fDisciplineNew\u0027));\n    draft.discipline = [ind, disc].filter(Boolean).join(\u0027 · \u0027); draft.client = choiceValue($(\u0027fClient\u0027), $(\u0027fClientNew\u0027));\n    $(\u0027fDisciplineShow\u0027).textContent = draft.discipline || \u0027Industry · Discipline\u0027;\n    // The Work page filter follows the industry until you pick one yourself.\n    if (!draft.categoryTouched \u0026\u0026 ind) { const c = CATEGORY_FOR[ind] || (/identity|brand/i.test(disc) ? \u0027identity\u0027 : \u0027other\u0027); $(\u0027fCategory\u0027).value = c; }\n    draft.year = $(\u0027fYear\u0027).value; draft.category = $(\u0027fCategory\u0027).value;\n    syncClientUrl();\n    draft.clientUrl = $(\u0027fClientUrl\u0027).value.trim();\n    renderSugg(); renderSerp(); renderState();\n  }\n  function renderSerp() {\n    const slug = draft.slug || slugify(draft.title) || \u0027project-name\u0027;\n    const s = seoFor(draft);\n    const keep = !draft.isNew \u0026\u0026 !draft.seoAuto \u0026\u0026 draft.original;\n    const title = keep \u0026\u0026 draft.original.seoTitle ? draft.original.seoTitle : s.seoTitle;\n    const desc = keep \u0026\u0026 draft.original.seoDescription ? draft.original.seoDescription : s.seoDescription;\n    $(\u0027serp\u0027).innerHTML = `\u003cdiv class=\"u\"\u003ebrandsbykasun.com › projects › ${esc(slug)}\u003c/div\u003e\u003cdiv class=\"h\"\u003e${esc(draft.title ? title : \u0027Project name | \u0027 + OWNER)}\u003c/div\u003e\u003cdiv class=\"d\"\u003e${esc(draft.title ? desc : \u0027The project overview becomes the description Google shows.\u0027)}\u003c/div\u003e`\n      + `\u003cdiv class=\"f\"\u003eImage files: \u003cspan class=\"mono\"\u003e${esc(fileStem(slug, draft.keywords, draft.discipline))}-01.webp\u003c/span\u003e, -02…${keep ? \u0027 · This project keeps its hand-written Google title and description.\u0027 : \u0027\u0027}\u003c/div\u003e`;\n  }\n\n  // ---- images grid ----\n  function pillFor(it) {\n    if (it.busy) return \u0027\u003cspan class=\"pill busy\"\u003e\u003cspan class=\"spin\"\u003e\u003c/span\u003eWorking\u003c/span\u003e\u0027;\n    if (it.error) return \u0027\u003cspan class=\"pill bad\"\u003eCan\\\u0027t use\u003c/span\u003e\u0027;\n    if (it.warn) return \u0027\u003cspan class=\"pill warn\"\u003eCheck\u003c/span\u003e\u0027;\n    if (it.hidden) return \u0027\u003cspan class=\"pill busy\"\u003eHidden\u003c/span\u003e\u0027;\n    return it.file ? (it.mark === \u0027replaced\u0027 ? \u0027\u003cspan class=\"pill ok\"\u003eReplacement\u003c/span\u003e\u0027 : \u0027\u003cspan class=\"pill ok\"\u003eNew\u003c/span\u003e\u0027) : it.saved ? \u0027\u003cspan class=\"pill busy\"\u003eSaved\u003c/span\u003e\u0027 : \u0027\u003cspan class=\"pill busy\"\u003eOn site\u003c/span\u003e\u0027;\n  }\n  function renderEditor() {\n    if (!draft) return;\n    const items = draft.items;\n    drop.classList.toggle(\u0027compact\u0027, items.length \u003e 0);\n    const firstVisible = items.find((it) =\u003e !it.hidden \u0026\u0026 !it.error);\n    pgrid.innerHTML = !items.length ? \u0027\u003cdiv class=\"empty\"\u003eNo images yet. Drop the project\\\u0027s images above.\u003c/div\u003e\u0027 : items.map((it, i) =\u003e {\n      const src = it.outUrl || it.url || (it.src \u0026\u0026 it.src.startsWith(\u0027/\u0027) ? `https://brandsbykasun.com${it.src}` : it.src) || \u0027\u0027;\n      const media = it.type === \u0027video\u0027 ? `\u003cvideo src=\"${esc(src)}\" muted loop playsinline${ONLINE ? \u0027 autoplay\u0027 : \u0027\u0027}\u003e\u003c/video\u003e` : (src ? `\u003cimg src=\"${esc(src)}\" alt=\"\" loading=\"lazy\"\u003e` : \u0027\u0027);\n      const dim = it.busy ? \u0027Preparing…\u0027 : it.error ? esc(it.error) : it.out ? `${it.out.base.w}×${it.out.base.h} · ${Object.keys(it.out.sizes).length + 1} sizes` : it.type === \u0027video\u0027 ? \u0027Film\u0027 : esc(stemOf(it.path || \u0027\u0027));\n      return `\u003cdiv class=\"pcard${it.hidden ? \u0027 is-hidden\u0027 : \u0027\u0027}\" draggable=\"true\" data-id=\"${it.id}\" tabindex=\"0\" aria-label=\"Image ${i + 1}\"\u003e\n        \u003cdiv class=\"thumb\"\u003e${media}\u003cspan class=\"pnum\"\u003e${pad2(i + 1)}\u003c/span\u003e${it === firstVisible ? \u0027\u003cspan class=\"phero\"\u003eHero\u003c/span\u003e\u0027 : it.hidden ? \u0027\u003cspan class=\"pbadge\"\u003eHidden\u003c/span\u003e\u0027 : it.type === \u0027video\u0027 ? \u0027\u003cspan class=\"pbadge\"\u003eFilm\u003c/span\u003e\u0027 : \u0027\u0027}${it.mark === \u0027replaced\u0027 ? `\u003cspan class=\"pmark ok\" title=\"Replaced\"\u003e${CHECK}\u003c/span\u003e` : it.mark === \u0027new\u0027 ? \u0027\u003cspan class=\"pmark new\" title=\"Newly added\"\u003eNEW\u003c/span\u003e\u0027 : \u0027\u0027}\u003c/div\u003e\n          \u003cdiv class=\"ptools\"\u003e\n            \u003cbutton type=\"button\" data-act=\"left\" title=\"Move earlier\" aria-label=\"Move earlier\" ${i === 0 ? \u0027disabled\u0027 : \u0027\u0027}\u003e${ICON.left}\u003c/button\u003e\n            \u003cbutton type=\"button\" data-act=\"right\" title=\"Move later\" aria-label=\"Move later\" ${i === items.length - 1 ? \u0027disabled\u0027 : \u0027\u0027}\u003e${ICON.right}\u003c/button\u003e\n            \u003cbutton type=\"button\" data-act=\"hide\" title=\"${it.hidden ? \u0027Show on the site\u0027 : \u0027Hide from the site for now\u0027}\" aria-label=\"${it.hidden ? \u0027Show\u0027 : \u0027Hide\u0027}\"\u003e${it.hidden ? ICON.eye : ICON.eyeOff}\u003c/button\u003e\n            ${it.type === \u0027image\u0027 ? `\u003cbutton type=\"button\" data-act=\"replace\" title=\"Replace with another image (PNG or JPG)\" aria-label=\"Replace\"\u003e${ICON.swap}\u003c/button\u003e` : \u0027\u0027}\n            \u003cbutton type=\"button\" data-act=\"remove\" title=\"Delete this image\" aria-label=\"Delete\"\u003e${ICON.remove}\u003c/button\u003e\n          \u003c/div\u003e\n        \u003cdiv class=\"pmeta\"\u003e\u003cdiv class=\"prow\" style=\"margin-top:0\"\u003e\u003cspan title=\"${it.file ? esc(it.file.name) : \u0027\u0027}\"\u003e${dim}\u003c/span\u003e${pillFor(it)}\u003c/div\u003e\n          ${it.warn ? `\u003cdiv class=\"prow\" style=\"color:var(--warn)\"\u003e${esc(it.warn)}\u003c/div\u003e` : \u0027\u0027}\n          ${descRow(it)}\n          \u003cdiv class=\"prow\"\u003e\u003cinput class=\"pcap\" data-cap=\"${it.id}\" maxlength=\"200\" ${it === firstVisible ? \u0027disabled placeholder=\"The hero image has no caption\" value=\"\"\u0027 : `placeholder=\"Caption (optional)\" value=\"${esc(it.caption || \u0027\u0027)}\"`}\u003e\u003c/div\u003e\n          \u003cdiv class=\"prow\"\u003e\u003cspan\u003eWidth on page\u003c/span\u003e\u003cselect class=\"psel\" data-layout=\"${it.id}\"\u003e${[\u0027wide\u0027, \u0027full\u0027, \u0027tall\u0027].map((l) =\u003e `\u003coption value=\"${l}\"${it.layout === l ? \u0027 selected\u0027 : \u0027\u0027}\u003e${{ wide: \u0027Wide\u0027, full: \u0027Full width\u0027, tall: \u0027Tall\u0027 }[l]}\u003c/option\u003e`).join(\u0027\u0027)}\u003c/select\u003e\u003c/div\u003e\n        \u003c/div\u003e\u003c/div\u003e`;\n    }).join(\u0027\u0027);\n    const on = items.filter((it) =\u003e !it.hidden).length;\n    $(\u0027edCount\u0027).textContent = `${items.length} image${items.length === 1 ? \u0027\u0027 : \u0027s\u0027}${items.length !== on ? ` · ${items.length - on} hidden` : \u0027\u0027}`;\n    paintDescAll();\n    const note = $(\u0027orderNote\u0027);\n    note.hidden = !draft.notes.length;\n    note.innerHTML = draft.notes.length ? `\u003cb\u003eCheck the order\u003c/b\u003e\u003cul\u003e${draft.notes.map((n) =\u003e `\u003cli\u003e${esc(n)}\u003c/li\u003e`).join(\u0027\u0027)}\u003c/ul\u003e${draft.confirm ? `\u003clabel\u003e\u003cinput type=\"checkbox\" id=\"orderOk\"${draft.confirmed ? \u0027 checked\u0027 : \u0027\u0027}\u003e The order above is right\u003c/label\u003e` : \u0027\u0027}` : \u0027\u0027;\n    renderPending();\n    $(\u0027dropTitle\u0027).textContent = draft.isNew ? \u0027Drop your images here\u0027 : \u0027Drop images to add or replace\u0027;\n    $(\u0027dropHint\u0027).textContent = draft.isNew ? \u0027Or click to choose. PNG or JPG. Number them 01, 02, 03… and the panel keeps that order. The first image is the hero and the Work thumbnail.\u0027 : \u0027Or click to choose. PNG or JPG. A file numbered like an image here replaces it (03 replaces image 03); other files are added at the end.\u0027;\n    const busyN = items.filter((it) =\u003e it.busy).length, p = $(\u0027progress\u0027);\n    p.classList.toggle(\u0027on\u0027, busyN \u003e 0);\n    p.querySelector(\u0027i\u0027).style.width = items.length ? ((items.length - busyN) / items.length) * 100 + \u0027%\u0027 : \u00270\u0027;\n    renderState();\n  }\n  function problems() {\n    const out = [];\n    if (!draft.title) out.push(\u0027Add the project name.\u0027);\n    if (!visibleItems().some((it) =\u003e it.type === \u0027image\u0027 \u0026\u0026 !it.error)) out.push(\u0027Add at least one visible image.\u0027);\n    if (draft.items.some((it) =\u003e it.busy)) out.push(\u0027Images are still being prepared.\u0027);\n    if (draft.items.some((it) =\u003e it.error)) out.push(\u0027Delete the images marked \"Can\\\u0027t use\".\u0027);\n    if (draft.confirm \u0026\u0026 !draft.confirmed) out.push(\u0027Check the image order and tick \"The order above is right\".\u0027);\n    if (draft.clientUrl \u0026\u0026 !/^https?:\\/\\/\\S+\\.\\S+/i.test(draft.clientUrl)) out.push(\u0027The client website must start with https://\u0027);\n    if ($(\u0027fDiscipline\u0027).value === \u0027__new\u0027 \u0026\u0026 !$(\u0027fDisciplineNew\u0027).value.trim()) out.push(\u0027Type the new discipline.\u0027);\n    if ($(\u0027fIndustry\u0027).value === \u0027__new\u0027 \u0026\u0026 !$(\u0027fIndustryNew\u0027).value.trim()) out.push(\u0027Type the new industry.\u0027);\n    if ($(\u0027fClient\u0027).value === \u0027__new\u0027 \u0026\u0026 !draft.client) out.push(\u0027Type the new client name.\u0027);\n    return out;\n  }\n  function renderState() {\n    if (!draft) return;\n    const ready = ONLINE \u0026\u0026 WORK \u0026\u0026 WORK.connected \u0026\u0026 !busy;\n    const issues = problems();\n    // Not on the site yet (new, or a saved draft, or hidden): Save draft + Publish. Live: one Save changes.\n    const live = !draft.isNew \u0026\u0026 !draft.projectHidden;\n    // Save buttons light up only when something changed (a new project, or any edit since the last save).\n    const dirty = changed();\n    $(\u0027edPublish\u0027).disabled = !ready || issues.length \u003e 0 || (live \u0026\u0026 !dirty);\n    $(\u0027edPublish\u0027).title = issues.length ? issues.join(\u0027 \u0027) : live \u0026\u0026 !dirty ? \u0027Nothing has changed yet.\u0027 : \u0027\u0027;\n    $(\u0027edSave\u0027).hidden = live;\n    $(\u0027edSave\u0027).disabled = !ready || issues.length \u003e 0 || !dirty;\n    $(\u0027edSave\u0027).title = issues.length ? issues.join(\u0027 \u0027) : \u0027Keeps your work without putting it on the site. Save as often as you like.\u0027;\n    if (!busy) { $(\u0027edPublish\u0027).textContent = live ? \u0027Save changes\u0027 : \u0027Publish\u0027; $(\u0027edSave\u0027).textContent = draft.isNew ? \u0027Save draft\u0027 : \u0027Save\u0027; }\n    $(\u0027edState\u0027).textContent = draft.isNew ? \u0027New project\u0027 : draft.projectHidden ? `Draft, not on the site: ${draft.title || draft.original.title}` : `Editing: ${draft.original.title}`;\n    const blocked = $(\u0027edBlocked\u0027);\n    const why = !ONLINE ? \u0027Uploading works when the panel is online (admin.brandsbykasun.com).\u0027\n      : workError ? workError\n      : WORK \u0026\u0026 !WORK.connected ? \u0027The panel has no GitHub key yet, so it can\\\u0027t publish. See the Health page.\u0027 : \u0027\u0027;\n    blocked.hidden = !why; blocked.textContent = why;\n  }\n\n  // ---- publish: one commit with every file and the new Work page ----\n  function buildProject(d, stem) {\n    const lead = d.items[0] \u0026\u0026 d.items[0].type === \u0027video\u0027 ? 0 : 1;\n    const named = d.items.map((it, i) =\u003e ({ it, path: `assets/${stem}-${pad2(lead + i)}.${it.type === \u0027video\u0027 ? \u0027mp4\u0027 : \u0027webp\u0027}` }));\n    const seo = seoFor(d);\n    const keep = !d.isNew \u0026\u0026 !d.seoAuto \u0026\u0026 d.original;\n    const coverEntry = named.find((x) =\u003e !x.it.hidden \u0026\u0026 x.it.type === \u0027image\u0027);\n    const p = {\n      slug: d.slug, title: d.title, category: d.category, discipline: d.discipline, client: d.client, ...(d.clientUrl ? { clientUrl: d.clientUrl } : {}),\n      year: d.year, scope: d.scope.join(\u0027 · \u0027), keywords: d.keywords, ...(d.projectHidden ? { hidden: true } : {}),\n      cover: `/${coverEntry.path}`, coverAlt: altText(d, coverEntry.it, 0),\n      summary: keep \u0026\u0026 d.original.summary ? d.original.summary : seo.summary, idea: d.idea, overview: d.overview,\n      seoTitle: keep \u0026\u0026 d.original.seoTitle ? d.original.seoTitle : seo.seoTitle, seoDescription: keep \u0026\u0026 d.original.seoDescription ? d.original.seoDescription : seo.seoDescription,\n      ...(d.seoAuto ? { seoAuto: true } : {}),\n      gallery: named.filter((x) =\u003e x !== coverEntry).map((x, i) =\u003e {\n        const it = x.it;\n        const g = { type: it.type, src: `/${x.path}`, alt: altText(d, it, i + 1), layout: it.layout || \u0027wide\u0027 };\n        if (it.caption) g.caption = it.caption;\n        if (it.type === \u0027video\u0027 \u0026\u0026 it.poster) g.poster = it.poster;\n        if (it.hidden) g.hidden = true;\n        return g;\n      }),\n    };\n    return { p, named };\n  }\n  // One file to GitHub through the panel, reporting how much of it has been sent.\n  function send(path, blob, onProgress = () =\u003e {}) {\n    return new Promise((resolve, reject) =\u003e {\n      const x = new XMLHttpRequest();\n      x.open(\u0027POST\u0027, \u0027/api/work/blob\u0027);\n      x.withCredentials = true;\n      x.setRequestHeader(\u0027x-panel\u0027, \u00271\u0027); x.setRequestHeader(\u0027x-path\u0027, path); x.setRequestHeader(\u0027content-type\u0027, \u0027image/webp\u0027);\n      x.upload.onprogress = (e) =\u003e { if (e.lengthComputable) onProgress(Math.min(e.loaded, blob.size)); };\n      x.onload = () =\u003e {\n        let d = {}; try { d = JSON.parse(x.responseText); } catch (e) { d = {}; }\n        if (x.status \u003e= 200 \u0026\u0026 x.status \u003c 300 \u0026\u0026 d.sha) resolve(d.sha); else reject(new Error(d.error || `Upload failed (${x.status}).`));\n      };\n      x.onerror = () =\u003e reject(new Error(\u0027Upload stopped: check the internet connection, then press Publish again.\u0027));\n      x.send(blob);\n    });\n  }\n  // ---- the upload list: each image with its percentage, a green check when done ----\n  const CHECK = \u0027\u003csvg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.6\" stroke-linecap=\"round\" stroke-linejoin=\"round\"\u003e\u003cpath d=\"M20 6 9 17l-5-5\"/\u003e\u003c/svg\u003e\u0027;\n  const CROSS = \u0027\u003csvg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.4\" stroke-linecap=\"round\"\u003e\u003cpath d=\"M18 6 6 18M6 6l12 12\"/\u003e\u003c/svg\u003e\u0027;\n  let up = null, upFrame = 0;\n  function upPaint() {\n    if (upFrame) return;\n    upFrame = requestAnimationFrame(() =\u003e {\n      upFrame = 0;\n      if (!up) return;\n      const rows = [...up.groups, up.save, ...(up.live ? [up.live] : [])];\n      $(\u0027upList\u0027).innerHTML = rows.map((g) =\u003e {\n        const pct = g.state === \u0027done\u0027 ? 100 : g.total ? Math.floor((g.loaded / g.total) * 100) : 0;\n        const ico = g.state === \u0027done\u0027 ? `\u003cspan class=\"upico done\" title=\"Done\"\u003e${CHECK}\u003c/span\u003e` : g.state === \u0027fail\u0027 ? `\u003cspan class=\"upico fail\" title=\"Failed\"\u003e${CROSS}\u003c/span\u003e` : g.state === \u0027up\u0027 ? \u0027\u003cspan class=\"upico\"\u003e\u003cspan class=\"spin\"\u003e\u003c/span\u003e\u003c/span\u003e\u0027 : \u0027\u003cspan class=\"upico\"\u003e\u003c/span\u003e\u0027;\n        return `\u003cdiv class=\"uprow${g.state === \u0027fail\u0027 ? \u0027 is-fail\u0027 : \u0027\u0027}\"\u003e${g.thumb ? `\u003cimg src=\"${esc(g.thumb)}\" alt=\"\"\u003e` : \u0027\u003cspan\u003e\u003c/span\u003e\u0027}\u003cdiv class=\"upn\"\u003e${esc(g.label)}\u003csmall\u003e${esc(g.state === \u0027fail\u0027 ? g.error : g.sub)}\u003c/small\u003e\u003c/div\u003e\u003cdiv class=\"upbar\"\u003e\u003ci style=\"width:${pct}%\"\u003e\u003c/i\u003e\u003c/div\u003e\u003cspan class=\"uppct\"\u003e${g.state === \u0027wait\u0027 ? \u0027\u0027 : pct + \u0027%\u0027}\u003c/span\u003e${ico}\u003c/div\u003e`;\n      }).join(\u0027\u0027);\n      const done = up.groups.filter((g) =\u003e g.state === \u0027done\u0027).length;\n      const bytes = up.groups.reduce((s, g) =\u003e s + (g.state === \u0027done\u0027 ? g.total || 1 : g.loaded), 0), all = up.groups.reduce((s, g) =\u003e s + (g.total || g.guess), 0) || 1;\n      $(\u0027upSum\u0027).textContent = up.groups.length ? `Images ${done} of ${up.groups.length} · ${up.save.state === \u0027done\u0027 ? 100 : Math.min(99, Math.floor((bytes / all) * 100))}%` : \u0027No new images\u0027;\n      $(\u0027upTitle\u0027).textContent = up.live \u0026\u0026 up.live.state === \u0027done\u0027 ? \u0027Live on the site\u0027 : up.save.state === \u0027done\u0027 ? (up.draftSave ? \u0027Saved\u0027 : \u0027Published\u0027) : up.failed ? \u0027Upload stopped\u0027 : \u0027Uploading\u0027;\n    });\n  }\n  // After a publish the site rebuilds (about a minute). The link is only offered once the page really opens.\n  const wait = (ms) =\u003e new Promise((r) =\u003e setTimeout(r, ms));\n  function liveFoot(slug, ready, note) {\n    const view = ready ? `\u003ca class=\"btn\" href=\"https://brandsbykasun.com/projects/${encodeURIComponent(slug)}/\" target=\"_blank\" rel=\"noopener\"\u003eView on the site ↗\u003c/a\u003e` : \u0027\u003cspan class=\"btn\" aria-disabled=\"true\" style=\"opacity:.5;cursor:default\"\u003e\u003cspan class=\"spin\"\u003e\u003c/span\u003eWaiting for the site…\u003c/span\u003e\u0027;\n    $(\u0027upFoot\u0027).innerHTML = `${view}\u003ca class=\"btn primary\" href=\"#projects\"\u003eBack to projects\u003c/a\u003e\u003cspan\u003e${esc(note)}\u003c/span\u003e`;\n  }\n  async function watchLive(commit, slug, u) {\n    const t0 = Date.now();\n    for (let i = 0; up === u \u0026\u0026 Date.now() - t0 \u003c 6 * 60 * 1000; i++) {\n      await wait(i ? 5000 : 12000);\n      if (up !== u) return;\n      let d = null;\n      try { d = await (await fetch(`/api/work/build?commit=${commit}\u0026slug=${encodeURIComponent(slug)}`, { credentials: \u0027same-origin\u0027 })).json(); } catch (e) { d = null; }\n      if (d \u0026\u0026 d.state === \u0027failed\u0027) {\n        u.live.state = \u0027fail\u0027; u.live.error = \u0027The site build failed, so this change is not live yet. The Health page says where.\u0027; upPaint();\n        liveFoot(slug, false, \u0027Your project is saved; nothing is lost.\u0027); return;\n      }\n      // Live when the rebuild is done and the page opens (or, if the build can\u0027t be seen, when the page opens after 2 minutes).\n      if (d \u0026\u0026 d.live \u0026\u0026 (d.state === \u0027built\u0027 || Date.now() - t0 \u003e 120000)) {\n        u.live.state = \u0027done\u0027; u.live.sub = \u0027Live now. Drive gets a copy and Google is told, on their own.\u0027; upPaint();\n        liveFoot(slug, true, \u0027\u0027); toast(\u0027Your project is live on the site.\u0027); return;\n      }\n      u.live.loaded = Math.min(0.95, (Date.now() - t0) / 90000); upPaint();\n    }\n    if (up === u) { u.live.state = \u0027done\u0027; u.live.sub = \u0027Taking longer than usual: the link should work in a minute.\u0027; upPaint(); liveFoot(slug, true, \u0027\u0027); }\n  }\n  // Before saving, the card lists what will change: replaced images (check mark) and new ones (NEW).\n  function renderPending() {\n    if (!draft || busy) return;\n    const pend = draft.items.map((it, i) =\u003e ({ it, i })).filter(({ it }) =\u003e it.file \u0026\u0026 it.mark);\n    if (!pend.length) { if (!up) $(\u0027upCard\u0027).hidden = true; return; }\n    up = null;\n    $(\u0027upCard\u0027).hidden = false;\n    $(\u0027upTitle\u0027).textContent = \u0027Ready to save\u0027;\n    $(\u0027upSum\u0027).textContent = `${pend.filter((x) =\u003e x.it.mark === \u0027replaced\u0027).length} replaced · ${pend.filter((x) =\u003e x.it.mark === \u0027new\u0027).length} new`;\n    $(\u0027upList\u0027).innerHTML = pend.map(({ it, i }) =\u003e `\u003cdiv class=\"uprow\"\u003e\u003cimg src=\"${esc(it.outUrl || it.url || \u0027\u0027)}\" alt=\"\"\u003e\u003cdiv class=\"upn\"\u003e${esc(it.file.name)}\u003csmall\u003e${it.mark === \u0027replaced\u0027 ? `Replaces image ${pad2(i + 1)}` : `New image ${pad2(i + 1)}`}${it.busy ? \u0027 · preparing…\u0027 : \u0027\u0027}\u003c/small\u003e\u003c/div\u003e\u003cdiv class=\"upbar\"\u003e\u003ci style=\"width:0\"\u003e\u003c/i\u003e\u003c/div\u003e\u003cspan class=\"uppct\"\u003e\u003c/span\u003e${it.mark === \u0027replaced\u0027 ? `\u003cspan class=\"upico done\" title=\"Replaced\"\u003e${CHECK}\u003c/span\u003e` : \u0027\u003cspan class=\"upmark\" title=\"New\"\u003eNEW\u003c/span\u003e\u0027}\u003c/div\u003e`).join(\u0027\u0027);\n    $(\u0027upFoot\u0027).innerHTML = \u0027\u003cspan\u003ePress \u0027 + ($(\u0027edPublish\u0027).textContent || \u0027Save\u0027) + \u0027 to put these on the site.\u003c/span\u003e\u0027;\n  }\n  function upShow(groups, moved, isNew, draftSave) {\n    up = { draftSave, groups, failed: false, save: { label: draftSave ? \u0027Save the draft (not on the site)\u0027 : isNew ? \u0027Publish the project on the site\u0027 : \u0027Save the changes on the site\u0027, sub: moved ? `Also ${moved} image${moved === 1 ? \u0027\u0027 : \u0027s\u0027} already on the site, renamed into place (no upload)` : \u0027Work page, project page and Google sitemap\u0027, thumb: \u0027\u0027, state: \u0027wait\u0027, loaded: 0, total: 1, guess: 1 } };\n    $(\u0027upCard\u0027).hidden = false; $(\u0027upFoot\u0027).innerHTML = \u0027\u0027;\n    $(\u0027upCard\u0027).scrollIntoView({ behavior: \u0027smooth\u0027, block: \u0027start\u0027 });\n    upPaint();\n  }\n  async function commit(body) {\n    const r = await fetch(\u0027/api/work/commit\u0027, { method: \u0027POST\u0027, credentials: \u0027same-origin\u0027, headers: { \u0027x-panel\u0027: \u00271\u0027, \u0027content-type\u0027: \u0027application/json\u0027 }, body: JSON.stringify({ base: WORK.sha, ...body }) });\n    const d = await r.json().catch(() =\u003e ({}));\n    if (!r.ok || !d.ok) throw new Error(d.error || `Saving failed (${r.status}).`);\n    return d;\n  }\n  // mode \u0027publish\u0027: on the site. mode \u0027save\u0027: keep it as it is (a new project is saved as a draft, off the site).\n  async function publish(mode = \u0027publish\u0027) {\n    readForm();\n    if (problems().length || busy) return;\n    busy = true; renderState();\n    const btn = mode === \u0027save\u0027 ? $(\u0027edSave\u0027) : $(\u0027edPublish\u0027);\n    try {\n      const d = draft;\n      const wasNew = d.isNew, wasHidden = !!d.projectHidden;\n      if (mode === \u0027publish\u0027) d.projectHidden = false; else if (d.isNew) d.projectHidden = true;\n      const taken = new Set(WORK.projects.map((p) =\u003e p.slug));\n      if (d.isNew) { let s = slugify(d.title) || \u0027project\u0027, n = 2; const base = s; while (taken.has(s)) s = `${base}-${n++}`; d.slug = s; }\n      const stem = fileStem(d.slug, d.keywords, d.discipline);\n      const { p, named } = buildProject(d, stem);\n      const add = {}, remove = new Set(d.removed.flatMap(variantsOf));\n      // one row per image that needs uploading (each image goes up in up to five sizes)\n      const groups = []; let moved = 0;\n      for (const [idx, { it, path }] of named.entries()) {\n        if (it.out) {\n          const s = stemOf(path), meta = { title: d.title, description: altFor(d, it, idx), year: d.year || new Date().getFullYear(), keywords: d.keywords };\n          const jobs = [[path, () =\u003e withXmp(it.out.base.blob, it.out.base.w, it.out.base.h, meta)]];\n          VARIANTS.forEach((w) =\u003e { if (it.out.sizes[w]) jobs.push([variantPath(s, w), () =\u003e withXmp(it.out.sizes[w].blob, w, it.out.sizes[w].h, meta)]); });\n          groups.push({ label: it.file ? it.file.name : path.split(\u0027/\u0027).pop(), sub: `→ ${path.split(\u0027/\u0027).pop()} · ${jobs.length} size${jobs.length === 1 ? \u0027\u0027 : \u0027s\u0027}`, thumb: it.outUrl || it.url || \u0027\u0027, jobs, state: \u0027wait\u0027, loaded: 0, total: 0, guess: it.out.base.blob.size * 1.8 });\n          if (it.path) variantsOf(it.path).forEach((v) =\u003e remove.add(v)); // a replaced image: its old files go (unless reused)\n        } else if (it.path !== path) {\n          // same picture, new place or name: move the files GitHub already has (no upload)\n          const oldV = variantsOf(it.path), newV = it.type === \u0027video\u0027 ? [path] : variantsOf(path);\n          oldV.forEach((ov, k) =\u003e { if (WORK.files[ov] \u0026\u0026 newV[k]) add[newV[k]] = WORK.files[ov]; remove.add(ov); });\n          moved += 1;\n        }\n      }\n      upShow(groups, moved, d.isNew, mode === \u0027save\u0027 \u0026\u0026 d.projectHidden);\n      async function sendGroup(g) {\n        g.state = \u0027up\u0027; upPaint();\n        try {\n          const blobs = [];\n          for (const [path, make] of g.jobs) blobs.push([path, await make()]);\n          g.total = blobs.reduce((sum, [, b]) =\u003e sum + b.size, 0);\n          let sent = 0;\n          for (const [path, blob] of blobs) {\n            add[path] = await send(path, blob, (n) =\u003e { g.loaded = sent + n; upPaint(); });\n            sent += blob.size; g.loaded = sent; upPaint();\n          }\n          g.state = \u0027done\u0027; upPaint();\n        } catch (err) { g.state = \u0027fail\u0027; g.error = err.message; up.failed = true; upPaint(); throw err; }\n      }\n      // Three images at a time (each image\u0027s sizes go one after another).\n      let nextG = 0, doneG = 0, failed = null;\n      const lane = async () =\u003e { while (nextG \u003c groups.length \u0026\u0026 !failed) { const g = groups[nextG++]; try { await sendGroup(g); doneG += 1; btn.textContent = `Uploading ${doneG} of ${groups.length}…`; } catch (err) { failed = failed || err; } } };\n      btn.textContent = `Uploading 0 of ${groups.length}…`;\n      await Promise.all([lane(), lane(), lane()]);\n      if (failed) throw failed;\n      btn.textContent = \u0027Saving…\u0027;\n      up.save.state = \u0027up\u0027; up.save.loaded = 0.5; upPaint();\n      const projects = WORK.projects.filter((x) =\u003e x.slug !== d.slug);\n      const at = WORK.projects.findIndex((x) =\u003e x.slug === d.slug);\n      if (at \u003c 0) projects.push(p); else projects.splice(at, 0, p);\n      let res;\n      try { res = await commit({ projects, add, remove: [...remove].filter((x) =\u003e !(x in add)), message: `${mode === \u0027save\u0027 \u0026\u0026 d.projectHidden ? \u0027Saved draft\u0027 : wasNew || wasHidden ? \u0027Published project\u0027 : \u0027Updated project\u0027}: ${d.title} (from the panel)` }); }\n      catch (err) { up.save.state = \u0027fail\u0027; up.save.error = err.message; up.failed = true; upPaint(); throw err; }\n      up.save.state = \u0027done\u0027; up.save.sub = p.hidden ? \u0027Saved as a draft: not on the site. Keep editing and save again, or Publish.\u0027 : \u0027Saved. It goes live on the site in about a minute.\u0027; upPaint();\n      if (p.hidden) $(\u0027upFoot\u0027).innerHTML = \u0027\u003cspan\u003eYour draft is safe. Change anything and press Save again; only new or replaced images are uploaded.\u003c/span\u003e\u0027;\n      else {\n        up.live = { label: \u0027Live on the site\u0027, sub: \u0027The site is rebuilding: usually about a minute\u0027, thumb: \u0027\u0027, state: \u0027up\u0027, loaded: 0.05, total: 1, guess: 1 };\n        upPaint(); liveFoot(d.slug, false, \u0027You can leave this page; it carries on.\u0027);\n        if (res \u0026\u0026 res.commit) watchLive(res.commit, d.slug, up);\n      }\n      toast(p.hidden ? `Draft saved: ${d.title}. It\u0027s not on the site yet.` : `${wasNew || wasHidden ? \u0027Published\u0027 : \u0027Saved\u0027}: ${d.title}. The site is updating; the link appears when it\u0027s live.`);\n      // The draft now matches what was saved: images are in place, so the next save only sends what changes.\n      named.forEach(({ it, path }) =\u003e { it.path = path; it.src = `/${path}`; if (it.out) { it.out = null; it.file = null; it.saved = true; } it.alt = it.alt || \u0027\u0027; });\n      Object.assign(d, { isNew: false, removed: [], notes: [], confirm: false, confirmed: false, original: p });\n      d.snap = snapshot(d);\n      busy = false;\n      await loadWork(true);\n      renderEditor(); renderSerp(); renderState();\n      void res;\n    } catch (e) {\n      busy = false;\n      toast(e.message || \u0027Publishing failed. Nothing was changed on the site.\u0027);\n      renderState();\n      if (/changed somewhere else|changed while saving/i.test(e.message)) loadWork(true);\n    }\n  }\n\n  // ---- trash a project ----\n  function askConfirm(title, text, yes, no = \u0027Cancel\u0027) {\n    const dlg = $(\u0027confirmDlg\u0027);\n    $(\u0027cfTitle\u0027).textContent = title; $(\u0027cfText\u0027).textContent = text; $(\u0027cfYes\u0027).textContent = yes; $(\u0027cfNo\u0027).textContent = no;\n    return new Promise((res) =\u003e { dlg.returnValue = \u0027\u0027; dlg.addEventListener(\u0027close\u0027, () =\u003e res(dlg.returnValue === \u0027yes\u0027), { once: true }); dlg.showModal(); });\n  }\n  // Trash: a project moved to the Trash leaves the site (like hidden) but keeps its files and\n  // details, so Restore puts it back exactly as it was. Delete forever removes it everywhere:\n  // the site\u0027s files, the Drive \"Website copy\" (to Drive\u0027s trash) and the panel\u0027s records.\n  async function trashProject(slug) {\n    const p = WORK \u0026\u0026 WORK.projects.find((x) =\u003e x.slug === slug);\n    if (!p || busy) return;\n    busy = true; drawProjects();\n    try {\n      await commit({ projects: WORK.projects.map((x) =\u003e (x.slug === slug ? { ...x, trashed: new Date().toISOString() } : x)), add: {}, remove: [], message: `Moved to Trash: ${p.title} (from the panel)` });\n      toast(`Moved to Trash: ${p.title}. It goes off the site in about a minute.`, { label: \u0027Undo\u0027, run: () =\u003e restoreProject(slug) });\n    } catch (e) { toast(e.message); }\n    busy = false;\n    await loadWork(true);\n  }\n  async function restoreProject(slug) {\n    if (workLoading) await workLoading; // Undo right after a change: wait for the fresh list first\n    const p = WORK \u0026\u0026 WORK.projects.find((x) =\u003e x.slug === slug);\n    if (!p || busy) return;\n    busy = true; drawTrash();\n    try {\n      await commit({ projects: WORK.projects.map((x) =\u003e { if (x.slug !== slug) return x; const c = { ...x }; delete c.trashed; return c; }), add: {}, remove: [], message: `Restored project: ${p.title} (from the panel)` });\n      toast(p.hidden ? `Restored: ${p.title}. It was hidden before, so it stays hidden.` : `Restored: ${p.title}. It\u0027s back on the site in about a minute.`);\n    } catch (e) { toast(e.message); }\n    busy = false;\n    await loadWork(true);\n  }\n  async function deleteForever(slug) {\n    const p = WORK \u0026\u0026 WORK.projects.find((x) =\u003e x.slug === slug);\n    if (!p || busy) return;\n    const ok = await askConfirm(`Delete \"${p.title}\" forever?`, \u0027Its images and details are deleted from the site files, the panel\\\u0027s Website copy in Google Drive goes to Drive\\\u0027s trash, and the panel forgets its records. Your own PNGs and Editable files in Drive stay. This can\\\u0027t be undone.\u0027, \u0027Delete forever\u0027);\n    if (!ok) return;\n    busy = true; drawTrash();\n    try {\n      const files = orderedMedia(p).flatMap((it) =\u003e [...variantsOf(pathOf(it.src)), ...(it.poster ? [pathOf(it.poster)] : [])]);\n      await commit({ projects: WORK.projects.filter((x) =\u003e x.slug !== slug), add: {}, remove: files, trash: slug, message: `Deleted forever: ${p.title} (from the panel)` });\n      toast(`Deleted forever: ${p.title}.`);\n    } catch (e) { toast(e.message); }\n    busy = false;\n    await loadWork(true);\n  }\n  function drawTrash() {\n    const list = (WORK \u0026\u0026 WORK.connected ? WORK.projects : []).filter((p) =\u003e p.trashed).sort((a, b) =\u003e b.trashed.localeCompare(a.trashed));\n    $(\u0027trashTag\u0027).hidden = !list.length; $(\u0027trashTag\u0027).textContent = String(list.length);\n    const thumb = (p) =\u003e { const m = orderedMedia(p).find((it) =\u003e it.type !== \u0027video\u0027) || {}; return m.src ? `https://brandsbykasun.com${m.src}` : \u0027\u0027; };\n    $(\u0027trashList\u0027).innerHTML = !ONLINE ? \u0027\u003cli\u003e\u003cspan class=\"t\" style=\"color:var(--muted)\"\u003eThe Trash opens when the panel is online.\u003c/span\u003e\u003c/li\u003e\u0027\n      : !(WORK \u0026\u0026 WORK.connected) ? \u0027\u003cli\u003e\u003cspan class=\"t\" style=\"color:var(--muted)\"\u003eLoading…\u003c/span\u003e\u003c/li\u003e\u0027\n      : list.length ? list.map((p) =\u003e `\u003cli class=\"trashrow\"\u003e\u003cimg src=\"${esc(thumb(p))}\" alt=\"\" loading=\"lazy\"\u003e\u003cspan class=\"t\"\u003e\u003cb style=\"font-weight:500\"\u003e${esc(p.title)}\u003c/b\u003e\u003csmall\u003e${esc(p.discipline || \u0027\u0027)} · moved to Trash ${esc(whenText(p.trashed))}\u003c/small\u003e\u003c/span\u003e\u003cspan class=\"rowact\"\u003e\u003cbutton class=\"btn small\" type=\"button\" data-restore=\"${esc(p.slug)}\"${busy ? \u0027 disabled\u0027 : \u0027\u0027}\u003eRestore\u003c/button\u003e\u003cbutton class=\"btn small danger\" type=\"button\" data-forever=\"${esc(p.slug)}\"${busy ? \u0027 disabled\u0027 : \u0027\u0027}\u003eDelete forever\u003c/button\u003e\u003c/span\u003e\u003c/li\u003e`).join(\u0027\u0027)\n      : \u0027\u003cli\u003e\u003cspan class=\"t\" style=\"color:var(--muted)\"\u003eThe Trash is empty. Projects you trash on the Projects page wait here until you restore them or delete them forever.\u003c/span\u003e\u003c/li\u003e\u0027;\n  }\n  // ---- hide or show a whole project (nothing is deleted; Drive keeps its copy) ----\n  async function toggleProject(slug) {\n    if (workLoading) await workLoading;\n    const p = WORK \u0026\u0026 WORK.projects.find((x) =\u003e x.slug === slug);\n    if (!p || busy) return;\n    const hide = p.hidden !== true;\n    busy = true; drawProjects();\n    try {\n      const projects = WORK.projects.map((x) =\u003e { if (x.slug !== slug) return x; const c = { ...x }; if (hide) c.hidden = true; else delete c.hidden; return c; });\n      await commit({ projects, add: {}, remove: [], message: `${hide ? \u0027Hid\u0027 : \u0027Showed\u0027} project: ${p.title} (from the panel)` });\n      toast(hide ? `Hidden: ${p.title}. It goes off the site in about a minute; nothing was deleted.` : `Back on the site: ${p.title}, in about a minute.`, { label: \u0027Undo\u0027, run: () =\u003e toggleProject(slug) });\n    } catch (e) { toast(e.message); }\n    busy = false;\n    await loadWork(true);\n  }\n  // ---- drop a whole project folder on the Projects page: straight into a new upload ----\n  async function startUpload(entries, files) {\n    if (!(ONLINE \u0026\u0026 WORK \u0026\u0026 WORK.connected)) { toast(\u0027Uploading works once the panel has its GitHub key.\u0027); return; }\n    const folder = entries.length === 1 \u0026\u0026 entries[0].isDirectory ? entries[0] : null;\n    let found = files || [];\n    if (entries.length) { found = []; for (const en of entries) found = found.concat(await readEntry(en)); }\n    draft = null; leaving = true; location.hash = \u0027#editor\u0027; currentHash = \u0027#editor\u0027; route();\n    if (folder) { $(\u0027fTitle\u0027).value = folder.name.replace(/[-_]+/g, \u0027 \u0027).replace(/^\\d+\\s+/, \u0027\u0027).trim(); readForm(); }\n    addFiles(found);\n  }\n  const pdrop = $(\u0027projDrop\u0027), ppick = $(\u0027projPicker\u0027);\n  [\u0027dragenter\u0027, \u0027dragover\u0027].forEach((ev) =\u003e pdrop.addEventListener(ev, (e) =\u003e { e.preventDefault(); pdrop.classList.add(\u0027over\u0027); }));\n  pdrop.addEventListener(\u0027dragleave\u0027, (e) =\u003e { if (!pdrop.contains(e.relatedTarget)) pdrop.classList.remove(\u0027over\u0027); });\n  pdrop.addEventListener(\u0027click\u0027, (e) =\u003e { e.preventDefault(); ppick.click(); });\n  pdrop.addEventListener(\u0027keydown\u0027, (e) =\u003e { if (e.key === \u0027Enter\u0027 || e.key === \u0027 \u0027) { e.preventDefault(); ppick.click(); } });\n  ppick.addEventListener(\u0027change\u0027, () =\u003e { const files = [...ppick.files]; ppick.value = \u0027\u0027; if (files.length) startUpload([], files); });\n  pdrop.addEventListener(\u0027drop\u0027, (e) =\u003e {\n    pdrop.classList.remove(\u0027over\u0027); e.preventDefault();\n    const entries = [...e.dataTransfer.items].map((i) =\u003e i.webkitGetAsEntry \u0026\u0026 i.webkitGetAsEntry()).filter(Boolean);\n    startUpload(entries, [...e.dataTransfer.files]);\n  });\n\n  // ---- loading, opening, events ----\n  function loadWork(force) {\n    if (!ONLINE) return Promise.resolve(null);\n    if (workLoading \u0026\u0026 !force) return workLoading;\n    workLoading = fetch(\u0027/api/work\u0027, { credentials: \u0027same-origin\u0027 })\n      .then((r) =\u003e r.json().then((d) =\u003e ({ r, d })))\n      .then(({ r, d }) =\u003e {\n        if (!r.ok \u0026\u0026 d.connected !== false) { workError = d.error || \u0027The projects couldn\\\u0027t load just now.\u0027; return null; }\n        workError = \u0027\u0027; WORK = d;\n        if (d.connected \u0026\u0026 Array.isArray(d.projects)) {\n          PROJECTS = d.projects.filter((p) =\u003e !p.trashed).slice().reverse().map((p) =\u003e ({ slug: p.slug, title: p.title, discipline: p.discipline, year: p.year, media: orderedMedia(p).length, hidden: (p.gallery || []).filter((g) =\u003e g.hidden).length, off: p.hidden === true }));\n        }\n        return d;\n      })\n      .catch(() =\u003e { workError = \u0027The projects couldn\\\u0027t load just now. Check the connection and reload.\u0027; return null; })\n      .finally(() =\u003e { const name = document.querySelector(\u0027.page.on\u0027)?.dataset.page; if (name === \u0027projects\u0027) drawProjects(); if (name === \u0027editor\u0027) renderState(); if (name === \u0027sitetext\u0027) drawSite(); drawTrash(); });\n    return workLoading;\n  }\n  function openEditor(slug) {\n    const p = slug \u0026\u0026 WORK \u0026\u0026 WORK.projects.find((x) =\u003e x.slug === slug);\n    if (draft \u0026\u0026 draft.items) draft.items.forEach((it) =\u003e { if (it.url) URL.revokeObjectURL(it.url); if (it.outUrl) URL.revokeObjectURL(it.outUrl); });\n    draft = p ? draftFrom(p) : newDraft();\n    if (p) { fillForm(); readForm(); draft.snap = snapshot(draft); }\n    up = null; $(\u0027upCard\u0027).hidden = true; $(\u0027upFoot\u0027).innerHTML = \u0027\u0027;\n    fillForm(); renderEditor(); renderSerp();\n  }\n  function drawEditor(arg) {\n    const want = arg || \u0027\u0027;\n    if (!draft || draft.published || (draft.slug || \u0027\u0027) !== want || (!want \u0026\u0026 !draft.isNew)) {\n      if (want \u0026\u0026 ONLINE \u0026\u0026 !WORK) { loadWork().then(() =\u003e { if ((location.hash || \u0027\u0027).startsWith(\u0027#editor\u0027)) openEditor(want); }); draft = newDraft(); fillForm(); renderEditor(); renderSerp(); return; }\n      openEditor(want);\n    } else renderState();\n  }\n  function move(id, delta) {\n    const i = draft.items.findIndex((it) =\u003e it.id === id), j = i + delta;\n    if (i \u003c 0 || j \u003c 0 || j \u003e= draft.items.length) return;\n    [draft.items[i], draft.items[j]] = [draft.items[j], draft.items[i]]; renderEditor();\n  }\n  let dragId = null, replaceId = null;\n  pgrid.addEventListener(\u0027dragstart\u0027, (e) =\u003e { const c = e.target.closest(\u0027.pcard\u0027); if (!c) return; dragId = Number(c.dataset.id); c.classList.add(\u0027dragging\u0027); e.dataTransfer.effectAllowed = \u0027move\u0027; e.dataTransfer.setData(\u0027text/plain\u0027, String(dragId)); });\n  pgrid.addEventListener(\u0027dragend\u0027, () =\u003e { dragId = null; renderEditor(); });\n  pgrid.addEventListener(\u0027dragover\u0027, (e) =\u003e { if (dragId === null) return; const c = e.target.closest(\u0027.pcard\u0027); if (!c) return; e.preventDefault(); pgrid.querySelectorAll(\u0027.target\u0027).forEach((x) =\u003e x.classList.remove(\u0027target\u0027)); if (Number(c.dataset.id) !== dragId) c.classList.add(\u0027target\u0027); });\n  pgrid.addEventListener(\u0027drop\u0027, (e) =\u003e {\n    if (dragId === null) return; e.preventDefault(); e.stopPropagation();\n    const c = e.target.closest(\u0027.pcard\u0027); if (!c) return;\n    const from = draft.items.findIndex((it) =\u003e it.id === dragId), to = draft.items.findIndex((it) =\u003e it.id === Number(c.dataset.id));\n    if (from \u003c 0 || to \u003c 0 || from === to) return;\n    const [m] = draft.items.splice(from, 1); draft.items.splice(to, 0, m); dragId = null; renderEditor();\n  });\n  pgrid.addEventListener(\u0027click\u0027, (e) =\u003e {\n    const c = e.target.closest(\u0027.pcard\u0027), btn = e.target.closest(\u0027button[data-act]\u0027);\n    if (!c || !btn) return;\n    const id = Number(c.dataset.id), it = draft.items.find((x) =\u003e x.id === id);\n    if (btn.dataset.act === \u0027left\u0027) move(id, -1);\n    if (btn.dataset.act === \u0027right\u0027) move(id, 1);\n    if (btn.dataset.act === \u0027hide\u0027) { it.hidden = !it.hidden; renderEditor(); }\n    if (btn.dataset.act === \u0027replace\u0027) { replaceId = id; picker.multiple = false; picker.click(); }\n    if (btn.dataset.act === \u0027remove\u0027) {\n      if (it.path) draft.removed.push(it.path);\n      if (it.url) URL.revokeObjectURL(it.url); if (it.outUrl) URL.revokeObjectURL(it.outUrl);\n      draft.items = draft.items.filter((x) =\u003e x.id !== id); renderEditor();\n    }\n  });\n  pgrid.addEventListener(\u0027input\u0027, (e) =\u003e {\n    const cap = Number(e.target.dataset.cap), dsc = Number(e.target.dataset.desc);\n    const it = draft.items.find((x) =\u003e x.id === (cap || dsc)); if (!it) return;\n    if (cap) it.caption = e.target.value.trim();\n    else {\n      it.desc = e.target.value.replace(/\\s+/g, \u0027 \u0027).trim();\n      // Text that already starts with the project name is yours as written; empty is nothing.\n      const t = String(draft.title || \u0027\u0027).trim().toLowerCase();\n      if (!it.desc || (t \u0026\u0026 it.desc.toLowerCase().startsWith(t))) it.descAuto = false;\n    }\n  });\n  pgrid.addEventListener(\u0027click\u0027, (e) =\u003e {\n    const b = e.target.closest(\u0027[data-describe]\u0027); if (!b) return;\n    const it = draft.items.find((x) =\u003e x.id === Number(b.dataset.describe));\n    if (it) { it.descErrShown = false; descStopped = false; describeLater(it); }\n  });\n  $(\u0027descAll\u0027).addEventListener(\u0027click\u0027, () =\u003e { descStopped = false; undescribed().forEach((it) =\u003e { it.descErrShown = false; describeLater(it); }); });\n  pgrid.addEventListener(\u0027change\u0027, (e) =\u003e { const id = Number(e.target.dataset.layout); if (!id) return; const it = draft.items.find((x) =\u003e x.id === id); if (it) it.layout = e.target.value; });\n  $(\u0027orderNote\u0027).addEventListener(\u0027change\u0027, (e) =\u003e { if (e.target.id === \u0027orderOk\u0027) { draft.confirmed = e.target.checked; renderState(); } });\n  drop.addEventListener(\u0027click\u0027, () =\u003e { replaceId = null; picker.multiple = true; picker.click(); });\n  drop.addEventListener(\u0027keydown\u0027, (e) =\u003e { if (e.key === \u0027Enter\u0027 || e.key === \u0027 \u0027) { e.preventDefault(); drop.click(); } });\n  picker.addEventListener(\u0027change\u0027, () =\u003e {\n    const files = [...picker.files]; picker.value = \u0027\u0027;\n    if (replaceId !== null) {\n      const it = draft.items.find((x) =\u003e x.id === replaceId), f = files[0]; replaceId = null;\n      if (!it || !f) return;\n      if (!IMG_OK.test(f.name)) { toast(\u0027Only PNG or JPG files can be uploaded.\u0027); return; }\n      Object.assign(it, { file: f, url: URL.createObjectURL(f), out: null, outUrl: \u0027\u0027, busy: true, error: \u0027\u0027, warn: \u0027\u0027, alt: \u0027\u0027 });\n      renderEditor(); processItem(it); return;\n    }\n    addFiles(files);\n  });\n  [\u0027dragenter\u0027, \u0027dragover\u0027].forEach((t) =\u003e drop.addEventListener(t, (e) =\u003e { if (dragId !== null) return; e.preventDefault(); drop.classList.add(\u0027over\u0027); }));\n  [\u0027dragleave\u0027, \u0027drop\u0027].forEach((t) =\u003e drop.addEventListener(t, () =\u003e drop.classList.remove(\u0027over\u0027)));\n  async function readEntry(entry) {\n    if (entry.isFile) return [await new Promise((res, rej) =\u003e entry.file(res, rej))];\n    const reader = entry.createReader(), children = [];\n    for (;;) { const batch = await new Promise((res, rej) =\u003e reader.readEntries(res, rej)); if (!batch.length) break; children.push(...batch); }\n    const pngDirs = children.filter((c) =\u003e c.isDirectory \u0026\u0026 /^png/i.test(c.name.trim()));\n    const pick = pngDirs.length ? pngDirs : children.filter((c) =\u003e !(c.isDirectory \u0026\u0026 /^editable/i.test(c.name.trim())));\n    let out = []; for (const c of pick) out = out.concat(await readEntry(c)); return out;\n  }\n  drop.addEventListener(\u0027drop\u0027, async (e) =\u003e {\n    if (dragId !== null) return; e.preventDefault();\n    const entries = [...e.dataTransfer.items].map((i) =\u003e i.webkitGetAsEntry \u0026\u0026 i.webkitGetAsEntry()).filter(Boolean);\n    if (!entries.length) { addFiles([...e.dataTransfer.files]); return; }\n    const folder = entries.length === 1 \u0026\u0026 entries[0].isDirectory ? entries[0] : null;\n    let found = []; for (const en of entries) found = found.concat(await readEntry(en));\n    if (folder \u0026\u0026 !$(\u0027fTitle\u0027).value.trim()) { $(\u0027fTitle\u0027).value = folder.name.replace(/[-_]+/g, \u0027 \u0027).trim(); readForm(); }\n    addFiles(found);\n  });\n  window.addEventListener(\u0027dragover\u0027, (e) =\u003e e.preventDefault());\n  window.addEventListener(\u0027drop\u0027, (e) =\u003e e.preventDefault());\n  [\u0027fTitle\u0027, \u0027fIdea\u0027, \u0027fOverview\u0027, \u0027fClientUrl\u0027].forEach((idf) =\u003e $(idf).addEventListener(\u0027input\u0027, readForm));\n  [\u0027fYear\u0027, \u0027fCategory\u0027].forEach((idf) =\u003e $(idf).addEventListener(\u0027change\u0027, readForm));\n  bindChoice($(\u0027fDiscipline\u0027), $(\u0027fDisciplineNew\u0027));\n  bindChoice($(\u0027fIndustry\u0027), $(\u0027fIndustryNew\u0027));\n  bindChoice($(\u0027fClient\u0027), $(\u0027fClientNew\u0027));\n  $(\u0027fScope\u0027).addEventListener(\u0027click\u0027, (e) =\u003e {\n    const b = e.target.closest(\u0027button[data-scope]\u0027); if (!b) return;\n    const s = b.dataset.scope; draft.scope = draft.scope.includes(s) ? draft.scope.filter((x) =\u003e x !== s) : [...draft.scope, s];\n    renderScope(); renderSugg(); renderSerp();\n  });\n  const addScope = () =\u003e { const v = $(\u0027fScopeNew\u0027).value.trim(); if (!v) return; if (!draft.scope.includes(v)) draft.scope.push(v.slice(0, 60)); $(\u0027fScopeNew\u0027).value = \u0027\u0027; renderScope(); };\n  $(\u0027fScopeAdd\u0027).addEventListener(\u0027click\u0027, addScope);\n  $(\u0027fScopeNew\u0027).addEventListener(\u0027keydown\u0027, (e) =\u003e { if (e.key === \u0027Enter\u0027) { e.preventDefault(); addScope(); } });\n  $(\u0027kwInput\u0027).addEventListener(\u0027keydown\u0027, (e) =\u003e {\n    if (e.key === \u0027Enter\u0027 || e.key === \u0027,\u0027) { e.preventDefault(); addKeyword($(\u0027kwInput\u0027).value); $(\u0027kwInput\u0027).value = \u0027\u0027; }\n    if (e.key === \u0027Backspace\u0027 \u0026\u0026 !$(\u0027kwInput\u0027).value \u0026\u0026 draft.keywords.length) { draft.keywords.pop(); renderTags(); renderSerp(); }\n  });\n  $(\u0027kwInput\u0027).addEventListener(\u0027paste\u0027, (e) =\u003e { const t = (e.clipboardData || window.clipboardData).getData(\u0027text\u0027); if (/[,#\\n]/.test(t)) { e.preventDefault(); addKeyword(t); } });\n  $(\u0027kwInput\u0027).addEventListener(\u0027blur\u0027, () =\u003e { if ($(\u0027kwInput\u0027).value.trim()) { addKeyword($(\u0027kwInput\u0027).value); $(\u0027kwInput\u0027).value = \u0027\u0027; } });\n  $(\u0027kwSugg\u0027).addEventListener(\u0027click\u0027, (e) =\u003e { const b = e.target.closest(\u0027button[data-sugg]\u0027); if (b) addKeyword(b.dataset.sugg); });\n  $(\u0027fCategory\u0027).addEventListener(\u0027change\u0027, () =\u003e { if (draft) draft.categoryTouched = true; });\n  $(\u0027kwBox\u0027).addEventListener(\u0027click\u0027, (e) =\u003e { const b = e.target.closest(\u0027button[data-kw]\u0027); if (b) { draft.keywords.splice(Number(b.dataset.kw), 1); renderTags(); renderSerp(); } else $(\u0027kwInput\u0027).focus(); });\n  // Any change on the page re-checks whether there is something to save (real time).\n  const edSection = document.querySelector(\u0027section.page[data-page=\"editor\"]\u0027);\n  [\u0027input\u0027, \u0027change\u0027, \u0027click\u0027].forEach((ev) =\u003e edSection.addEventListener(ev, () =\u003e setTimeout(() =\u003e { if (draft \u0026\u0026 !busy) renderState(); }, 0)));\n  $(\u0027edPublish\u0027).addEventListener(\u0027click\u0027, () =\u003e publish(\u0027publish\u0027));\n  $(\u0027edSave\u0027).addEventListener(\u0027click\u0027, () =\u003e publish(\u0027save\u0027));\n  $(\u0027trashList\u0027).addEventListener(\u0027click\u0027, (e) =\u003e { const r = e.target.closest(\u0027button[data-restore]\u0027); if (r) restoreProject(r.dataset.restore); const f = e.target.closest(\u0027button[data-forever]\u0027); if (f) deleteForever(f.dataset.forever); });\n  $(\u0027tProjects\u0027).addEventListener(\u0027click\u0027, (e) =\u003e { const b = e.target.closest(\u0027button[data-trash]\u0027); if (b) trashProject(b.dataset.trash); const h = e.target.closest(\u0027button[data-toggle]\u0027); if (h) toggleProject(h.dataset.toggle); });\n  function editorUnsaved() { if (!draft || busy) return false; return draft.isNew ? !!(draft.title || draft.items.length) : changed(); }\n  window.addEventListener(\u0027beforeunload\u0027, (e) =\u003e { if (busy || editorUnsaved()) { e.preventDefault(); e.returnValue = \u0027\u0027; } });\n\n  // ================= SITE TEXT =================\n  // What Pages CMS\u0027s \"Site information\" used to edit: data/site.json (homepage description,\n  // contact email, social links, the Studio page). Saved as one commit; live in about a minute.\n  const PLATFORMS = [\u0027LinkedIn\u0027, \u0027Instagram\u0027, \u0027Behance\u0027, \u0027Dribbble\u0027, \u0027Upwork\u0027, \u0027X\u0027, \u0027Facebook\u0027, \u0027Pinterest\u0027, \u0027YouTube\u0027, \u0027TikTok\u0027, \u0027Threads\u0027, \u0027Vimeo\u0027];\n  const UP = \u0027\u003csvg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"\u003e\u003cpath d=\"m18 15-6-6-6 6\"/\u003e\u003c/svg\u003e\u0027;\n  const DOWN = \u0027\u003csvg viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2.2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"\u003e\u003cpath d=\"m6 9 6 6 6-6\"/\u003e\u003c/svg\u003e\u0027;\n  let SITE = null, siteDirty = false, siteBusy = false, siteWatch = 0;\n  const clone = (v) =\u003e JSON.parse(JSON.stringify(v));\n  const acts = (list, i, n) =\u003e `\u003cdiv class=\"stacts\"\u003e\u003cbutton type=\"button\" data-move=\"${list}\" data-i=\"${i}\" data-d=\"-1\" title=\"Move up\" aria-label=\"Move up\" ${i === 0 ? \u0027disabled\u0027 : \u0027\u0027}\u003e${UP}\u003c/button\u003e\u003cbutton type=\"button\" data-move=\"${list}\" data-i=\"${i}\" data-d=\"1\" title=\"Move down\" aria-label=\"Move down\" ${i === n - 1 ? \u0027disabled\u0027 : \u0027\u0027}\u003e${DOWN}\u003c/button\u003e\u003cbutton type=\"button\" data-del=\"${list}\" data-i=\"${i}\" title=\"Remove\" aria-label=\"Remove\"\u003e${ICON.remove}\u003c/button\u003e\u003c/div\u003e`;\n  function siteState(text) { $(\u0027stState\u0027).textContent = text; }\n  function siteRender() {\n    if (!SITE) return;\n    document.querySelectorAll(\u0027section.page[data-page=\"sitetext\"] [data-k]\u0027).forEach((el) =\u003e { el.value = SITE[el.dataset.k] || \u0027\u0027; });\n    $(\u0027stMetaCount\u0027).textContent = String((SITE.metaDescription || \u0027\u0027).length);\n    const socials = SITE.socials || [];\n    $(\u0027stSocials\u0027).innerHTML = socials.map((s, i) =\u003e {\n      const known = PLATFORMS.includes(s.label) || !s.label;\n      const opts = [...PLATFORMS, ...(known ? [] : [s.label])].map((p) =\u003e `\u003coption${p === s.label ? \u0027 selected\u0027 : \u0027\u0027}\u003e${esc(p)}\u003c/option\u003e`).join(\u0027\u0027);\n      return `\u003cdiv class=\"strow soc\"\u003e\u003cdiv class=\"socf\"\u003e\u003cselect data-soc=\"${i}\" data-f=\"label\" aria-label=\"Platform\"\u003e${s.label ? \u0027\u0027 : \u0027\u003coption value=\"\" selected\u003eChoose…\u003c/option\u003e\u0027}${opts}\u003c/select\u003e\u003cinput data-soc=\"${i}\" data-f=\"url\" type=\"url\" placeholder=\"https://\" value=\"${esc(s.url || \u0027\u0027)}\" aria-label=\"Profile web address\"\u003e\u003c/div\u003e${acts(\u0027socials\u0027, i, socials.length)}\u003c/div\u003e`;\n    }).join(\u0027\u0027) || \u0027\u003cspan class=\"hint\"\u003eNo social links yet.\u003c/span\u003e\u0027;\n    const line = (list, ph, max = 120) =\u003e (SITE[list] || []).map((v, i, a) =\u003e `\u003cdiv class=\"strow\"\u003e\u003cinput data-li=\"${list}\" data-i=\"${i}\" maxlength=\"${max}\" placeholder=\"${ph}\" value=\"${esc(v)}\"\u003e${acts(list, i, a.length)}\u003c/div\u003e`).join(\u0027\u0027) || \u0027\u003cspan class=\"hint\"\u003eNone yet.\u003c/span\u003e\u0027;\n    // Services page: shown once the site file has it (it always does after the 2026-12-18 publish).\n    $(\u0027stServices\u0027).hidden = !Array.isArray(SITE.packages);\n    if (Array.isArray(SITE.packages)) {\n      const pk = SITE.packages;\n      $(\u0027stPkgs\u0027).innerHTML = pk.map((p, i) =\u003e `\u003cdiv class=\"stexp\"\u003e\u003cdiv\u003e\u003cdiv class=\"row3\"\u003e\u003cinput data-pkg=\"${i}\" data-f=\"name\" placeholder=\"Package name\" maxlength=\"60\" value=\"${esc(p.name || \u0027\u0027)}\" aria-label=\"Package name\"\u003e\u003cinput data-pkg=\"${i}\" data-f=\"price\" type=\"number\" min=\"1\" step=\"1\" placeholder=\"Price in USD, e.g. 1500\" value=\"${esc(p.price || \u0027\u0027)}\" aria-label=\"Starting price in US dollars\"\u003e\u003cinput data-pkg=\"${i}\" data-f=\"time\" placeholder=\"Time, e.g. 3 to 4 weeks\" maxlength=\"40\" value=\"${esc(p.time || \u0027\u0027)}\" aria-label=\"Typical time\"\u003e\u003c/div\u003e\n        \u003cinput data-pkg=\"${i}\" data-f=\"summary\" placeholder=\"One line about what it is\" maxlength=\"300\" value=\"${esc(p.summary || \u0027\u0027)}\" aria-label=\"Summary\" style=\"margin-top:8px\"\u003e\n        \u003cinput data-pkg=\"${i}\" data-f=\"bestFor\" placeholder=\"Best for: who should pick this one\" maxlength=\"120\" value=\"${esc(p.bestFor || \u0027\u0027)}\" aria-label=\"Best for\" style=\"margin-top:8px\"\u003e\n        \u003ctextarea data-pkg=\"${i}\" data-f=\"includes\" rows=\"4\" placeholder=\"What\u0027s included. One item per line.\" style=\"margin-top:8px\"\u003e${esc((p.includes || []).join(\u0027\\n\u0027))}\u003c/textarea\u003e\n        \u003clabel class=\"hint\" style=\"display:flex;align-items:center;gap:8px;margin-top:8px\"\u003e\u003cinput type=\"checkbox\" data-pkg=\"${i}\" data-f=\"featured\"${p.featured ? \u0027 checked\u0027 : \u0027\u0027}\u003e Recommended (raised, with the black button; one package only)\u003c/label\u003e\u003c/div\u003e${acts(\u0027packages\u0027, i, pk.length)}\u003c/div\u003e`).join(\u0027\u0027) || \u0027\u003cspan class=\"hint\"\u003eNo packages yet. The page needs at least one.\u003c/span\u003e\u0027;\n      $(\u0027stProcess\u0027).innerHTML = line(\u0027process\u0027, \u0027One step, one sentence\u0027, 200);\n      $(\u0027stTerms\u0027).innerHTML = line(\u0027terms\u0027, \u0027One short line\u0027, 200);\n      const tq = SITE.testimonials || [];\n      $(\u0027stQuotes\u0027).innerHTML = tq.map((t, i) =\u003e `\u003cdiv class=\"stexp\"\u003e\u003cdiv\u003e\u003ctextarea data-tst=\"${i}\" data-f=\"quote\" rows=\"3\" maxlength=\"800\" placeholder=\"What the client said\"\u003e${esc(t.quote || \u0027\u0027)}\u003c/textarea\u003e\n        \u003cdiv class=\"row3\" style=\"margin-top:8px;grid-template-columns:1fr 1fr\"\u003e\u003cinput data-tst=\"${i}\" data-f=\"name\" placeholder=\"Name as they\u0027d like it, e.g. Sarah M.\" maxlength=\"80\" value=\"${esc(t.name || \u0027\u0027)}\" aria-label=\"Client name\"\u003e\u003cinput data-tst=\"${i}\" data-f=\"detail\" placeholder=\"Role and company (optional)\" maxlength=\"120\" value=\"${esc(t.detail || \u0027\u0027)}\" aria-label=\"Role and company\"\u003e\u003c/div\u003e\n        \u003cinput data-tst=\"${i}\" data-f=\"project\" placeholder=\"Project, e.g. Logo design (optional)\" maxlength=\"80\" value=\"${esc(t.project || \u0027\u0027)}\" aria-label=\"Project\" style=\"margin-top:8px\"\u003e\u003c/div\u003e${acts(\u0027testimonials\u0027, i, tq.length)}\u003c/div\u003e`).join(\u0027\u0027) || \u0027\u003cspan class=\"hint\"\u003eNo client quotes yet.\u003c/span\u003e\u0027;\n      const fq = SITE.faq || [];\n      $(\u0027stFaq\u0027).innerHTML = fq.map((f, i) =\u003e `\u003cdiv class=\"stexp\"\u003e\u003cdiv\u003e\u003cinput data-faq=\"${i}\" data-f=\"q\" placeholder=\"The question\" maxlength=\"200\" value=\"${esc(f.q || \u0027\u0027)}\" aria-label=\"Question\"\u003e\n        \u003ctextarea data-faq=\"${i}\" data-f=\"a\" rows=\"2\" maxlength=\"1000\" placeholder=\"The answer\" style=\"margin-top:8px\"\u003e${esc(f.a || \u0027\u0027)}\u003c/textarea\u003e\u003c/div\u003e${acts(\u0027faq\u0027, i, fq.length)}\u003c/div\u003e`).join(\u0027\u0027) || \u0027\u003cspan class=\"hint\"\u003eNo questions yet.\u003c/span\u003e\u0027;\n    }\n    $(\u0027stPrinciples\u0027).innerHTML = line(\u0027principles\u0027, \u0027One short line\u0027);\n    $(\u0027stCaps\u0027).innerHTML = line(\u0027capabilities\u0027, \u0027A discipline\u0027);\n    const exp = SITE.experience || [];\n    $(\u0027stExp\u0027).innerHTML = exp.map((e, i) =\u003e `\u003cdiv class=\"stexp\"\u003e\u003cdiv\u003e\u003cdiv class=\"row3\"\u003e\u003cinput data-exp=\"${i}\" data-f=\"company\" placeholder=\"Company\" maxlength=\"80\" value=\"${esc(e.company || \u0027\u0027)}\"\u003e\u003cinput data-exp=\"${i}\" data-f=\"role\" placeholder=\"Role\" maxlength=\"120\" value=\"${esc(e.role || \u0027\u0027)}\"\u003e\u003cinput data-exp=\"${i}\" data-f=\"period\" placeholder=\"Period, e.g. 2021 – 2026\" maxlength=\"40\" value=\"${esc(e.period || \u0027\u0027)}\"\u003e\u003c/div\u003e\n      \u003ctextarea data-exp=\"${i}\" data-f=\"details\" rows=\"2\" placeholder=\"Short description (optional). One paragraph per line.\"\u003e${esc((e.details || []).join(\u0027\\n\u0027))}\u003c/textarea\u003e\u003c/div\u003e${acts(\u0027experience\u0027, i, exp.length)}\u003c/div\u003e`).join(\u0027\u0027) || \u0027\u003cspan class=\"hint\"\u003eNo roles yet.\u003c/span\u003e\u0027;\n  }\n  function siteSync() {\n    const ok = ONLINE \u0026\u0026 WORK \u0026\u0026 WORK.connected \u0026\u0026 WORK.site;\n    $(\u0027stBlocked\u0027).hidden = !!ok || !ONLINE;\n    $(\u0027stBlocked\u0027).textContent = workError || (WORK \u0026\u0026 !WORK.connected ? \u0027Editing the site text needs the panel\\\u0027s GitHub key: see the Health page.\u0027 : \u0027Loading the site text…\u0027);\n    $(\u0027stSave\u0027).disabled = !ok || !siteDirty || siteBusy;\n    if (!ONLINE) siteState(\u0027Works when the panel is online\u0027);\n  }\n  function drawSite() {\n    if (WORK \u0026\u0026 WORK.site \u0026\u0026 (!SITE || !siteDirty)) { SITE = clone(WORK.site); siteRender(); siteState(\u0027Saved\u0027); }\n    siteSync();\n  }\n  function siteChanged() { siteDirty = true; siteState(\u0027Not saved yet\u0027); siteSync(); }\n  const stPage = document.querySelector(\u0027section.page[data-page=\"sitetext\"]\u0027);\n  stPage.addEventListener(\u0027input\u0027, (e) =\u003e {\n    const el = e.target; if (!SITE) return;\n    if (el.dataset.k) { SITE[el.dataset.k] = el.value; if (el.dataset.k === \u0027metaDescription\u0027) $(\u0027stMetaCount\u0027).textContent = String(el.value.length); }\n    else if (el.dataset.li) SITE[el.dataset.li][Number(el.dataset.i)] = el.value;\n    else if (el.dataset.soc) SITE.socials[Number(el.dataset.soc)][el.dataset.f] = el.value;\n    else if (el.dataset.exp) { const x = SITE.experience[Number(el.dataset.exp)]; x[el.dataset.f] = el.dataset.f === \u0027details\u0027 ? el.value.split(\u0027\\n\u0027) : el.value; }\n    else if (el.dataset.pkg \u0026\u0026 el.dataset.f === \u0027featured\u0027) {\n      // One recommended package: ticking one unticks the others.\n      SITE.packages.forEach((p, n) =\u003e { if (n === Number(el.dataset.pkg)) { if (el.checked) p.featured = true; else delete p.featured; } else delete p.featured; });\n      stPage.querySelectorAll(\u0027input[data-f=\"featured\"]\u0027).forEach((c) =\u003e { c.checked = !!SITE.packages[Number(c.dataset.pkg)].featured; });\n    }\n    else if (el.dataset.pkg) { const x = SITE.packages[Number(el.dataset.pkg)]; const f = el.dataset.f; x[f] =f === \u0027includes\u0027 ? el.value.split(\u0027\\n\u0027) : f === \u0027price\u0027 ? (el.value === \u0027\u0027 ? \u0027\u0027 : Number(el.value)) : el.value; }\n    else if (el.dataset.tst) SITE.testimonials[Number(el.dataset.tst)][el.dataset.f] = el.value;\n    else if (el.dataset.faq) SITE.faq[Number(el.dataset.faq)][el.dataset.f] = el.value;\n    else return;\n    siteChanged();\n  });\n  stPage.addEventListener(\u0027change\u0027, (e) =\u003e { if (e.target.dataset.soc \u0026\u0026 e.target.tagName === \u0027SELECT\u0027) { SITE.socials[Number(e.target.dataset.soc)].label = e.target.value; siteChanged(); } });\n  stPage.addEventListener(\u0027click\u0027, (e) =\u003e {\n    const b = e.target.closest(\u0027button\u0027); if (!b || !SITE) return;\n    if (b.dataset.add) {\n      const k = b.dataset.add; SITE[k] = SITE[k] || [];\n      SITE[k].push(k === \u0027socials\u0027 ? { label: \u0027\u0027, url: \u0027\u0027 } : k === \u0027experience\u0027 ? { company: \u0027\u0027, role: \u0027\u0027, period: \u0027\u0027, details: [] }\n        : k === \u0027packages\u0027 ? { name: \u0027\u0027, price: \u0027\u0027, time: \u0027\u0027, summary: \u0027\u0027, bestFor: \u0027\u0027, includes: [] } : k === \u0027testimonials\u0027 ? { quote: \u0027\u0027, name: \u0027\u0027, detail: \u0027\u0027, project: \u0027\u0027 } : k === \u0027faq\u0027 ? { q: \u0027\u0027, a: \u0027\u0027 } : \u0027\u0027);\n      if (k === \u0027experience\u0027) SITE[k].unshift(SITE[k].pop()); // newest first\n      siteRender(); siteChanged();\n    } else if (b.dataset.move) {\n      const a = SITE[b.dataset.move], i = Number(b.dataset.i), j = i + Number(b.dataset.d);\n      if (j \u003c 0 || j \u003e= a.length) return;\n      [a[i], a[j]] = [a[j], a[i]]; siteRender(); siteChanged();\n    } else if (b.dataset.del) { SITE[b.dataset.del].splice(Number(b.dataset.i), 1); siteRender(); siteChanged(); }\n  });\n  // Prices are typed in two places: the packages, and any text that mentions a price (questions, notes).\n  // Before saving, list dollar amounts in the text that aren\u0027t a package price anymore.\n  function stalePrices(s) {\n    if (!Array.isArray(s.packages)) return [];\n    const real = new Set(s.packages.map((p) =\u003e Number(p.price)).filter((n) =\u003e n \u003e 0));\n    const text = [s.servicesIntro, s.packagesNote, s.servicesCta, ...(s.terms || []), ...(s.process || []), ...(s.faq || []).flatMap((f) =\u003e [f.q, f.a]), ...(s.packages || []).flatMap((p) =\u003e [p.summary, p.bestFor || \u0027\u0027, ...(p.includes || [])])].join(\u0027 \u0027);\n    return [...new Set((text.match(/\\$\\s?\\d+(?:,\\d{3})*/g) || []).filter((m) =\u003e !real.has(Number(m.replace(/[^\\d]/g, \u0027\u0027)))))];\n  }\n  $(\u0027stSave\u0027).addEventListener(\u0027click\u0027, async () =\u003e {\n    if (!SITE || siteBusy) return;\n    const stale = stalePrices(SITE);\n    if (stale.length \u0026\u0026 !(await askConfirm(\u0027Prices in the text don\\\u0027t match\u0027, `The Services text mentions ${stale.join(\u0027, \u0027)}, which isn\u0027t a package price. Check the questions and notes, or save anyway.`, \u0027Save anyway\u0027, \u0027Go back and check\u0027))) return;\n    siteBusy = true; siteSync(); siteState(\u0027Saving…\u0027);\n    const body = clone(SITE);\n    (body.experience || []).forEach((x) =\u003e { x.details = (x.details || []).map((d) =\u003e d.trim()).filter(Boolean); });\n    body.socials = (body.socials || []).filter((s) =\u003e s.label || s.url);\n    if (Array.isArray(body.packages)) {\n      body.packages.forEach((p) =\u003e { p.includes = (p.includes || []).map((d) =\u003e String(d).trim()).filter(Boolean); });\n      [\u0027process\u0027, \u0027terms\u0027].forEach((k) =\u003e { body[k] = (body[k] || []).map((d) =\u003e String(d).trim()).filter(Boolean); });\n      body.testimonials = (body.testimonials || []).filter((t) =\u003e t.quote || t.name);\n      body.faq = (body.faq || []).filter((f) =\u003e f.q || f.a);\n    }\n    try {\n      const r = await fetch(\u0027/api/work/site\u0027, { method: \u0027POST\u0027, credentials: \u0027same-origin\u0027, headers: { \u0027x-panel\u0027: \u00271\u0027, \u0027content-type\u0027: \u0027application/json\u0027 }, body: JSON.stringify({ base: WORK.siteSha, site: body }) });\n      const d = await r.json().catch(() =\u003e ({}));\n      if (!r.ok || !d.ok) throw new Error(d.error || `Saving failed (${r.status}).`);\n      siteDirty = false; siteBusy = false;\n      if (d.unchanged) { siteState(\u0027Saved: nothing had changed\u0027); siteSync(); return; }\n      toast(\u0027Site text saved. It\\\u0027s live on the site in about a minute.\u0027);\n      siteState(\u0027Saved · going live…\u0027);\n      await loadWork(true);\n      const mine = ++siteWatch, t0 = Date.now();\n      while (mine === siteWatch \u0026\u0026 Date.now() - t0 \u003c 6 * 60 * 1000) {\n        await wait(8000);\n        const s = await fetch(`/api/work/build?commit=${d.commit}`, { credentials: \u0027same-origin\u0027 }).then((x) =\u003e x.json()).catch(() =\u003e null);\n        if (s \u0026\u0026 s.state === \u0027built\u0027) { if (mine === siteWatch) { siteState(\u0027Live on the site ✓\u0027); toast(\u0027Your site text is live.\u0027); } return; }\n        if (s \u0026\u0026 s.state === \u0027failed\u0027) { if (mine === siteWatch) siteState(\u0027Saved, but the site build failed: see Health\u0027); return; }\n      }\n    } catch (err) {\n      siteBusy = false; siteState(\u0027Not saved\u0027); toast(err.message);\n      if (/changed somewhere else|changed while saving/i.test(err.message)) { siteDirty = false; await loadWork(true); }\n    }\n    siteSync();\n  });\n  window.addEventListener(\u0027beforeunload\u0027, (e) =\u003e { if (siteDirty) { e.preventDefault(); e.returnValue = \u0027\u0027; } });\n\n  // ---------- Messages: a record of every enquiry. Answers go out from Gmail. ----------\n  let MSG = null, msgFilter = \u0027inbox\u0027, msgOpen = 0, msgLoading = false;\n  const MSG_VIEWS = { inbox: [\u0027Inbox\u0027, (m) =\u003e m.status === \u0027new\u0027 || m.status === \u0027read\u0027], archived: [\u0027Archived\u0027, (m) =\u003e m.status === \u0027archived\u0027], spam: [\u0027Possible spam\u0027, (m) =\u003e m.status === \u0027spam\u0027] };\n  async function loadMessages() {\n    if (!ONLINE || msgLoading) return;\n    msgLoading = true;\n    try {\n      const r = await fetch(\u0027/api/messages\u0027, { credentials: \u0027same-origin\u0027 });\n      const d = await r.json();\n      MSG = r.ok \u0026\u0026 d.connected ? d : { error: d.error || \u0027The messages didn\\\u0027t load.\u0027, messages: MSG ? MSG.messages : [] };\n    } catch (e) { MSG = { error: \u0027No connection. Your messages are safe; try Refresh.\u0027, messages: MSG ? MSG.messages : [] }; }\n    msgLoading = false;\n    drawMessages();\n  }\n  function replyLink(m) {\n    const first = m.name.trim().split(/\\s+/)[0] || \u0027\u0027;\n    const quoted = m.message.slice(0, 900).split(\u0027\\n\u0027).map((l) =\u003e `\u003e ${l}`).join(\u0027\\n\u0027);\n    const body = `Hi ${first},\\n\\nThank you for your message.\\n\\n\\n\\nKasun Ranawake\\nhttps://brandsbykasun.com\\n\\nYour message on ${new Date(m.at).toLocaleDateString(\u0027en-GB\u0027, { day: \u0027numeric\u0027, month: \u0027long\u0027, year: \u0027numeric\u0027 })}:\\n${quoted}`;\n    return `https://mail.google.com/mail/?view=cm\u0026fs=1\u0026to=${encodeURIComponent(m.email)}\u0026su=${encodeURIComponent(`Re: ${m.package || \u0027Your project\u0027}`)}\u0026body=${encodeURIComponent(body)}`;\n  }\n  function drawMessages() {\n    const list = MSG ? MSG.messages : [], count = (k) =\u003e list.filter(MSG_VIEWS[k][1]).length, fresh = list.filter((m) =\u003e m.status === \u0027new\u0027).length;\n    $(\u0027msgTag\u0027).hidden = !fresh; $(\u0027msgTag\u0027).textContent = String(fresh);\n    $(\u0027msgNote\u0027).hidden = !fresh; $(\u0027msgNote\u0027).textContent = fresh ? `You have ${fresh} new ${fresh === 1 ? \u0027message\u0027 : \u0027messages\u0027} from your website. Open ${fresh === 1 ? \u0027it\u0027 : \u0027them\u0027}` : \u0027\u0027;\n    $(\u0027msgFilter\u0027).innerHTML = Object.entries(MSG_VIEWS).map(([k, [label]]) =\u003e `\u003cbutton type=\"button\" data-msgview=\"${k}\" aria-pressed=\"${msgFilter === k}\"\u003e${label} ${count(k)}\u003c/button\u003e`).join(\u0027\u0027);\n    const none = (t) =\u003e `\u003cli\u003e\u003cdiv class=\"empty\"\u003e${t}\u003c/div\u003e\u003c/li\u003e`;\n    if (!ONLINE) { $(\u0027msgList\u0027).innerHTML = none(\u0027Messages show when the panel is online.\u0027); return; }\n    if (!MSG) { $(\u0027msgList\u0027).innerHTML = none(\u0027Loading…\u0027); loadMessages(); return; }\n    const shown = list.filter(MSG_VIEWS[msgFilter][1]);\n    const focused = document.activeElement \u0026\u0026 document.activeElement.dataset ? document.activeElement.dataset.msg : \u0027\u0027;\n    $(\u0027msgList\u0027).innerHTML = (MSG.error ? none(esc(MSG.error)) : \u0027\u0027) + (shown.length ? shown.map((m) =\u003e {\n      const open = m.id === msgOpen;\n      const facts = [[\u0027Email\u0027, m.email], [\u0027Package\u0027, m.package], [\u0027Seen on\u0027, m.project], [\u0027Budget\u0027, m.budget], [\u0027Start\u0027, m.timeline], [\u0027Country\u0027, m.country], [\u0027Why here\u0027, m.status === \u0027spam\u0027 ? m.why || \u0027You marked it as spam\u0027 : \u0027\u0027], [\u0027Email to you\u0027, m.status !== \u0027spam\u0027 \u0026\u0026 !m.emailed ? \u0027Not sent. This page has the only copy.\u0027 : \u0027\u0027]].filter(([, v]) =\u003e v);\n      const act = (a, label, cls = \u0027\u0027) =\u003e `\u003cbutton class=\"btn small${cls}\" type=\"button\" data-msgact=\"${a}\" data-id=\"${m.id}\"\u003e${label}\u003c/button\u003e`;\n      return `\u003cli\u003e\u003cbutton class=\"msg-top${m.status === \u0027new\u0027 ? \u0027 new\u0027 : \u0027\u0027}\" type=\"button\" data-msg=\"${m.id}\" aria-expanded=\"${open}\"\u003e\u003ci\u003e\u003c/i\u003e\u003cspan style=\"min-width:0\"\u003e\u003cb\u003e${esc(m.name)}\u003c/b\u003e${m.status === \u0027new\u0027 ? \u0027\u003cspan class=\"sr\"\u003e (new)\u003c/span\u003e\u0027 : \u0027\u0027}\u003csmall\u003e${esc([m.package, m.message.replace(/\\s+/g, \u0027 \u0027)].filter(Boolean).join(\u0027: \u0027).slice(0, 160))}\u003c/small\u003e\u003c/span\u003e\u003ctime\u003e${esc(whenText(m.at))}\u003c/time\u003e\u003c/button\u003e${open ? `\u003cdiv class=\"msg-body\"\u003e\u003cp\u003e${esc(m.message)}\u003c/p\u003e\u003cdl\u003e${facts.map(([k, v]) =\u003e `\u003cdt\u003e${k}\u003c/dt\u003e\u003cdd\u003e${esc(v)}\u003c/dd\u003e`).join(\u0027\u0027)}\u003c/dl\u003e\u003cdiv class=\"rowact\"\u003e\u003ca class=\"btn small primary\" href=\"${esc(replyLink(m))}\" target=\"_blank\" rel=\"noopener noreferrer\"\u003eReply in Gmail\u003c/a\u003e${m.status === \u0027spam\u0027 ? act(\u0027read\u0027, \u0027Not spam\u0027) : m.status === \u0027archived\u0027 ? act(\u0027read\u0027, \u0027Move to inbox\u0027) : act(\u0027unread\u0027, \u0027Mark as new\u0027) + act(\u0027archive\u0027, \u0027Archive\u0027) + act(\u0027spam\u0027, \u0027Spam\u0027)}${act(\u0027delete\u0027, \u0027Delete forever\u0027, \u0027 danger\u0027)}\u003c/div\u003e\u003c/div\u003e` : \u0027\u0027}\u003c/li\u003e`;\n    }).join(\u0027\u0027) : MSG.error ? \u0027\u0027 : none(msgFilter === \u0027inbox\u0027 ? \u0027No messages yet. New enquiries appear here as soon as someone sends the form.\u0027 : \u0027Nothing here.\u0027));\n    if (focused) document.querySelector(`[data-msg=\"${focused}\"]`)?.focus();\n  }\n  async function messageAct(id, action) {\n    const r = await fetch(\u0027/api/messages\u0027, { method: \u0027POST\u0027, credentials: \u0027same-origin\u0027, headers: { \u0027x-panel\u0027: \u00271\u0027, \u0027content-type\u0027: \u0027application/json\u0027 }, body: JSON.stringify({ id, action }) }).then((x) =\u003e x.json()).catch(() =\u003e null);\n    if (!r || !r.ok) { toast((r \u0026\u0026 r.error) || \u0027That didn\\\u0027t work. Try again.\u0027); await loadMessages(); return false; }\n    const next = { read: \u0027read\u0027, unread: \u0027new\u0027, archive: \u0027archived\u0027, spam: \u0027spam\u0027 }[action];\n    if (MSG) MSG.messages = action === \u0027delete\u0027 ? MSG.messages.filter((m) =\u003e m.id !== id) : MSG.messages.map((m) =\u003e (m.id === id ? { ...m, status: next } : m));\n    drawMessages();\n    return true;\n  }\n  $(\u0027msgFilter\u0027).addEventListener(\u0027click\u0027, (e) =\u003e { const b = e.target.closest(\u0027[data-msgview]\u0027); if (b) { msgFilter = b.dataset.msgview; msgOpen = 0; drawMessages(); } });\n  $(\u0027msgRefresh\u0027).addEventListener(\u0027click\u0027, loadMessages);\n  $(\u0027msgList\u0027).addEventListener(\u0027click\u0027, async (e) =\u003e {\n    const top = e.target.closest(\u0027[data-msg]\u0027), act = e.target.closest(\u0027[data-msgact]\u0027);\n    if (top) {\n      const id = Number(top.dataset.msg), m = MSG.messages.find((x) =\u003e x.id === id);\n      msgOpen = msgOpen === id ? 0 : id;\n      drawMessages();\n      document.querySelector(`[data-msg=\"${id}\"]`)?.focus();\n      if (msgOpen \u0026\u0026 m \u0026\u0026 m.status === \u0027new\u0027) messageAct(id, \u0027read\u0027);\n    } else if (act) {\n      const id = Number(act.dataset.id), action = act.dataset.msgact, m = MSG.messages.find((x) =\u003e x.id === id);\n      if (action === \u0027delete\u0027 \u0026\u0026 !(await askConfirm(\u0027Delete this message forever?\u0027, `The message from ${m.name} will be gone from the panel. This can\u0027t be undone. The email in your Gmail stays.`, \u0027Delete forever\u0027))) return;\n      if (action !== \u0027read\u0027) msgOpen = 0;\n      if (await messageAct(id, action)) toast({ read: \u0027Moved to the inbox.\u0027, unread: \u0027Marked as new.\u0027, archive: \u0027Archived.\u0027, spam: \u0027Moved to possible spam.\u0027, delete: \u0027Deleted.\u0027 }[action]);\n    }\n  });\n  // A spreadsheet of everything kept here. Cells that start like a formula get a leading quote mark, so nothing can run.\n  $(\u0027msgCsv\u0027).addEventListener(\u0027click\u0027, () =\u003e {\n    const list = MSG ? MSG.messages : [];\n    if (!list.length) { toast(\u0027There are no messages to download yet.\u0027); return; }\n    const cell = (v) =\u003e `\"${String(v == null ? \u0027\u0027 : v).replace(/^([=+\\-@\\t\\r])/, \"\u0027$1\").replace(/\"/g, \u0027\"\"\u0027)}\"`;\n    const rows = [[\u0027Date\u0027, \u0027Status\u0027, \u0027Name\u0027, \u0027Email\u0027, \u0027Package\u0027, \u0027Seen on\u0027, \u0027Budget\u0027, \u0027Start\u0027, \u0027Country\u0027, \u0027Message\u0027], ...list.map((m) =\u003e [new Date(m.at).toISOString().slice(0, 16).replace(\u0027T\u0027, \u0027 \u0027), m.status, m.name, m.email, m.package, m.project, m.budget, m.timeline, m.country, m.message])];\n    const a = document.createElement(\u0027a\u0027);\n    a.href = URL.createObjectURL(new Blob([\u0027\\ufeff\u0027 + rows.map((r) =\u003e r.map(cell).join(\u0027,\u0027)).join(\u0027\\r\\n\u0027)], { type: \u0027text/csv;charset=utf-8\u0027 }));\n    a.download = `enquiries-${new Date().toISOString().slice(0, 10)}.csv`;\n    a.click(); setTimeout(() =\u003e URL.revokeObjectURL(a.href), 5000);\n  });\n\n  // Exposed for testing only.\n  window.__panel = { setMessages(m) { MSG = m; drawMessages(); }, replyLink, applyLive, setDrive, setHealth, orderCheck, seoFor, fileStem, altFor, withXmp, makeImages, buildProject, draftFrom, addFiles, publish, trashProject, restoreProject, deleteForever, drawTrash, toggleProject, startUpload, openEditor, setWork(w) { WORK = w; }, get draft() { return draft; } };\n  route();\n  loadWork();\n\n  // Online (served by the panel Worker): load live figures. Opened as a file: keep the snapshot.\n  if (document.querySelector(\u0027meta[name=\"panel-online\"]\u0027).content === \u00271\u0027) {\n    $(\u0027signout\u0027).hidden = false;\n    fetch(\u0027/api/summary\u0027, { credentials: \u0027same-origin\u0027 })\n      .then((r) =\u003e (r.status === 401 ? location.reload() : r.ok ? r.json() : Promise.reject(r.status)))\n      .then((d) =\u003e { if (d) applyLive(d); })\n      .catch(() =\u003e { $(\u0027sideFoot\u0027).textContent = \"Live figures couldn\u0027t load just now. Showing the last snapshot.\"; });\n\n    loadHealth(false);\n    loadMessages();\n    setInterval(() =\u003e { if (!document.hidden) loadMessages(); }, 5 * 60 * 1000);\n    loadDrive().then(() =\u003e {\n      const back = new URLSearchParams(location.search).get(\u0027drive\u0027);\n      if (!back) return;\n      history.replaceState(null, \u0027\u0027, location.pathname + location.hash);\n      const msgs = {\n        cancelled: \u0027Drive wasn\\\u0027t connected: Google sign-in was cancelled.\u0027,\n        noscope: \u0027Drive wasn\\\u0027t connected: the Drive box was left unticked on Google\\\u0027s screen. Try again and tick it.\u0027,\n        norefresh: \u0027Google didn\\\u0027t give lasting access. Try connecting again.\u0027,\n        wrongaccount: \u0027That Google account isn\\\u0027t the studio\\\u0027s. Connect with the studio\\\u0027s account.\u0027,\n        google: \u0027Google didn\\\u0027t confirm the connection. Try again.\u0027,\n        signin: \u0027Sign in to the panel first, then connect Drive.\u0027,\n        nokv: \u0027Drive storage isn\\\u0027t set up in Cloudflare yet.\u0027,\n      };\n      if (back === \u0027connected\u0027) { toast(\u0027Google Drive connected. Making the first copy now…\u0027); location.hash = \u0027#drive\u0027; driveSyncNow(); }\n      else if (msgs[back]) toast(msgs[back]);\n    });\n  }\n})();\n\u003c/script\u003e\n\u003c/body\u003e\n\u003c/html\u003e\n";
