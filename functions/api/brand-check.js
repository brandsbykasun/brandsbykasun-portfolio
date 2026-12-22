// Brand check (owner's plan, 2026-12-23): POST /api/brand-check { url } reads a public website and reports what it can prove.
// A Cloudflare Pages Function: it runs with the website, apart from the Studio panel, and has no keys, storage or secrets.
// Rules: every result shows its evidence; what can't be checked is "skip" and never counts as a fail; nothing is saved.
const AGENT = 'Mozilla/5.0 (compatible; BrandCheck/1.0; +https://brandsbykasun.com/brand-check/)';
const MAX_FETCHES = 40, TIMEOUT = 8000, PER_HOUR = 30;
const MAX_HTML = 900000, MAX_CSS = 350000, MAX_SHEETS = 14;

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

// ---------- Reading ----------
class Reader {
  constructor() { this.left = MAX_FETCHES; }
  // Follows redirects itself, so every step is checked to be a public address.
  async open(url, accept) {
    let at = publicURL(url);
    for (let step = 0; at && step < 6; step += 1) {
      if (this.left <= 0) return null;
      this.left -= 1;
      let res;
      try { res = await fetch(at.href, { redirect: 'manual', headers: { 'user-agent': AGENT, accept, 'accept-language': 'en' }, signal: AbortSignal.timeout(TIMEOUT) }); } catch (e) { return null; }
      const to = res.status >= 300 && res.status < 400 && res.headers.get('location');
      if (!to) return { res, url: at };
      if (res.body) res.body.cancel().catch(() => {});
      at = publicURL(to, at);
    }
    return null;
  }
  async bytes(res, max) {
    if (!res.body) return new Uint8Array();
    const reader = res.body.getReader(), parts = [];
    let size = 0;
    try {
      while (size < max) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value); size += value.length;
      }
    } catch (e) { /* what arrived is used */ }
    reader.cancel().catch(() => {});
    const all = new Uint8Array(size);
    let at = 0;
    parts.forEach((p) => { all.set(p, at); at += p.length; });
    return all.subarray(0, max);
  }
  async page(url) {
    const got = await this.open(url, 'text/html,application/xhtml+xml');
    if (!got) return null;
    const type = got.res.headers.get('content-type') || '';
    const html = /html|^$/.test(type) ? new TextDecoder().decode(await this.bytes(got.res, MAX_HTML)) : '';
    return { url: got.url, status: got.res.status, html };
  }
  async css(url) {
    const got = await this.open(url, 'text/css,*/*;q=0.1');
    if (!got || !got.res.ok) return null;
    return new TextDecoder().decode(await this.bytes(got.res, MAX_CSS));
  }
  // 'yes', 'missing' (the server says it isn't there) or 'unknown' (blocked or no answer: never counted as a fail).
  async image(url, max = 0) {
    const got = await this.open(url, 'image/*,*/*;q=0.5');
    if (!got) return { state: 'unknown' };
    const { res } = got, type = res.headers.get('content-type') || '';
    const gone = res.status === 404 || res.status === 410 || (res.ok && /text\/html/.test(type));
    const data = res.ok && max ? await this.bytes(res, max) : null;
    if (!max && res.body) res.body.cancel().catch(() => {});
    return { state: gone ? 'missing' : res.ok ? 'yes' : 'unknown', url: got.url, type, data };
  }
}

// ---------- HTML ----------
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ', ndash: '-', mdash: '-', rsquo: '\'', lsquo: '\'', eacute: 'é', middot: '·', bull: '•', reg: '®', trade: '™' };
const decode = (s) => String(s).replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (all, k) => {
  if (k[0] !== '#') return NAMED[k.toLowerCase()] || all;
  const n = /^#x/i.test(k) ? parseInt(k.slice(2), 16) : Number(k.slice(1));
  return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
});
const tidy = (s) => decode(String(s || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1).trim()}…` : s);
function attrs(tag) {
  const out = {};
  for (const m of tag.matchAll(/([a-z][\w:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) {
    const k = m[1].toLowerCase();
    if (!(k in out)) out[k] = decode(m[2] ?? m[3] ?? m[4] ?? '').trim();
  }
  return out;
}
const tags = (html, name) => [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, 'gi'))].map((m) => ({ ...attrs(m[0]), at: m.index }));

function readPage(page) {
  const styles = [...page.html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1]);
  const data = [...page.html.matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  const html = page.html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  const meta = {};
  tags(html, 'meta').forEach((m) => { const k = (m.property || m.name || '').toLowerCase(); if (k && m.content && !meta[k]) meta[k] = m.content; });
  const base = tags(html, 'base')[0];
  const root = (base && base.href && publicURL(base.href, page.url)) || page.url;
  // The page's own title comes before any title inside a drawing (svg).
  const title = tidy((html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i) || [])[1]);
  const body = html.slice(Math.max(0, html.search(/<body\b/i)));
  return { url: page.url, root, html, body, styles, data, meta, title, links: tags(html, 'link'), text: tidy(body.slice(0, 300000)) };
}
const GENERIC = /^(home|homepage|home ?page|index|welcome|untitled.*|my (site|website|blog|store|shop)|website|new site|page 1)$/i;
const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, 'and').replace(/[^\p{L}\p{N}]+/gu, '');

// The business name as the site itself states it: the share name first, then the data written for Google.
function statedName(page) {
  if (page.meta['og:site_name'] && !GENERIC.test(page.meta['og:site_name'])) return page.meta['og:site_name'];
  for (const text of page.data) {
    let d;
    try { d = JSON.parse(text); } catch (e) { continue; }
    const list = [d].flat().flatMap((x) => (x && x['@graph'] ? [x['@graph']].flat() : [x]));
    const org = list.find((x) => x && x.name && /Organization|Business|Restaurant|Cafe|Hotel|Lodging|Store|Bakery|Brand|WebSite/i.test([x['@type']].flat().join(' ')));
    if (org && typeof org.name === 'string') return tidy(org.name);
  }
  return '';
}

// ---------- Fonts ----------
const ICON_FONT = /icon|awesome|fontello|glyph|dashicon|swiper|slick|moon|themify|linearicon|material symbols|woocommerce|star|flexslider|videojs|vjs|social|lightgallery|lg$|^fl-|etmodules|^fa[ -]|symbols|emoji|arrows?$|password|fallback|adobe ?blank|ui-font/i;
const GENERIC_FONT = /^(inherit|initial|unset|revert|serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-.*|-apple-system|blinkmacsystemfont|math)$/i;
function fontName(raw) {
  const s = String(raw).replace(/["']/g, '').replace(/^_+/, '').replace(/_[0-9a-f]{5,8}$/i, '').replace(/_/g, ' ').replace(/\+/g, ' ')
    .replace(/[\s-]*(variable|var|vf|web|webfont|regular|roman|book|buch|leicht|kr[aä]ftig|halbfett|fett|extended|expanded|condensed|compressed|narrow|light|thin|hairline|medium|bold|semi ?bold|demi ?bold|demi|extra ?bold|extra ?light|ultra ?light|ultra|heavy|black|italic|oblique|normal|w0?\d|\d{3})(?=$|[\s-])/gi, '')
    .replace(/\s+/g, ' ').trim();
  return s.length > 1 && s.length < 50 ? s : '';
}
function googleFonts(href) {
  try {
    const u = new URL(href, 'https://fonts.googleapis.com');
    if (!/(^|\.)fonts\.(googleapis|bunny)\.(com|net)$/.test(u.hostname)) return [];
    return u.searchParams.getAll('family').flatMap((f) => f.split('|')).map((f) => f.split(':')[0].trim()).filter(Boolean);
  } catch (e) { return []; }
}
function fontsIn(css, linked) {
  const loaded = new Map();
  const add = (raw) => { const name = fontName(raw); if (name && !ICON_FONT.test(raw) && !GENERIC_FONT.test(name)) { const k = plain(name).replace(/(std|pro)$/, ''); if (!loaded.has(k)) loaded.set(k, { name, raws: new Set() }); loaded.get(k).raws.add(String(raw).replace(/["']/g, '').trim().toLowerCase()); } };
  const rest = css.replace(/@font-face\s*\{([^}]*)\}/gi, (all, inside) => { const m = inside.match(/font-family\s*:\s*([^;]+)/i); if (m) add(m[1].trim()); return ' '; });
  for (const m of css.matchAll(/@import\s+(?:url\()?\s*["']?([^"')\s;]+)/gi)) googleFonts(m[1]).forEach(add);
  linked.forEach(add);
  // Only fonts the styles really ask for. WordPress lists its own ready-made choices as --wp--preset; those don't count.
  let asked = '';
  for (const m of rest.matchAll(/(font-family|[{;\s]font|--[\w-]+)\s*:\s*([^;}]{2,300})/gi)) if (!/^--wp--preset/i.test(m[1])) asked += `|${m[2].toLowerCase()}`;
  asked = asked.replace(/["']/g, '');
  return [...loaded.values()].filter((f) => [...f.raws].some((r) => asked.includes(r))).map((f) => f.name);
}

// ---------- Logo ----------
function imageSize(d) {
  if (!d || d.length < 30) return null;
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  if (v.getUint32(0) === 0x89504e47) return v.getUint32(16);
  if (v.getUint32(0) === 0x47494638) return v.getUint16(6, true);
  if (v.getUint32(0) === 0x52494646 && v.getUint32(8) === 0x57454250) {
    const kind = v.getUint32(12);
    if (kind === 0x56503858) return 1 + (d[24] | d[25] << 8 | d[26] << 16);
    if (kind === 0x5650384c) return 1 + ((d[21] | d[22] << 8) & 0x3fff);
    if (kind === 0x56503820) return v.getUint16(26, true) & 0x3fff;
  }
  if (v.getUint16(0) === 0xffd8) {
    let i = 2;
    while (i + 9 < d.length) {
      if (d[i] !== 0xff) return null;
      const mark = d[i + 1];
      if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) return v.getUint16(i + 7);
      i += 2 + v.getUint16(i + 2);
    }
  }
  return null;
}
function findLogo(page) {
  const end = page.body.search(/<\/header>/i);
  const top = end > 0 ? page.body.slice(0, end) : page.body.slice(0, 60000);
  const start = Math.max(0, top.search(/<header\b/i));
  const area = top.slice(start);
  const imgs = tags(area, 'img');
  const named = (t) => /logo|brand/i.test([t.class, t.id, t.alt, t.src, t['data-src']].join(' '));
  let img = imgs.find(named);
  // Only a drawing inside the logo's own element counts, never a menu or search icon that comes after it.
  for (const m of [...area.matchAll(/<(a|div|span|h1|figure)\b[^>]*\s(?:class|id)\s*=\s*["'][^"']*(?:logo|site-?brand|navbar-brand)/gi)].slice(0, 6)) {
    const rest = area.slice(m.index, m.index + 6000), end = rest.toLowerCase().indexOf(`</${m[1].toLowerCase()}>`);
    const inside = end > 0 ? rest.slice(0, end) : rest;
    const svg = inside.search(/<svg\b/i), pic = inside.search(/<img\b/i);
    if (svg >= 0 && (pic < 0 || svg < pic)) return { drawn: true };
    if (!img && pic >= 0) img = tags(inside, 'img')[0];
  }
  if (!img) return null;
  const set = String(img.srcset || img['data-srcset'] || '').split(/,\s+/).map((x) => x.trim().split(/\s+/)).filter((x) => x[0]);
  const widest = set.map(([src, d]) => ({ src, n: parseFloat(d) || 1 })).sort((a, b) => b.n - a.n)[0];
  const src = (widest && widest.src) || [img['data-src'], img['data-lazy-src'], img.src].find((s) => s && !s.startsWith('data:')) || img.src || '';
  return { src, shown: /^\d+(px)?$/.test(img.width || '') ? parseInt(img.width, 10) : 0 };
}

// ---------- The checks ----------
const pass = (id, found) => ({ id, state: 'pass', found });
const fail = (id, found) => ({ id, state: 'fail', found });
const skip = (id, found) => ({ id, state: 'skip', found });

async function tabIcon(home, read) {
  const link = home.links.find((l) => /(^|\s)icon(\s|$)/i.test(l.rel || '') && l.href);
  if (link && link.href.startsWith('data:')) return link.href.length > 40 ? pass('tab', 'Your site has its own tab icon.') : fail('tab', 'The tab icon is switched off.');
  const got = await read.image(new URL(link ? link.href : '/favicon.ico', link ? home.root : home.url).href);
  if (got.url && /w-logo-blue/.test(got.url.href)) return fail('tab', 'The browser tab shows the WordPress logo.');
  if (got.state === 'yes') return pass('tab', 'Your site has its own tab icon.');
  if (got.state === 'missing') return fail('tab', link ? 'A tab icon is set, but the picture is missing.' : 'No tab icon was found.');
  return link ? pass('tab', 'A tab icon is set.') : skip('tab', 'The icon address didn\'t answer.');
}
async function phoneIcon(home, read) {
  if (home.links.some((l) => /apple-touch-icon/i.test(l.rel || '') && l.href)) return pass('phone-icon', 'An icon is set for phone home screens.');
  const got = await read.image(new URL('/apple-touch-icon.png', home.url).href);
  if (got.state === 'yes') return pass('phone-icon', 'An icon is set for phone home screens.');
  return got.state === 'missing' ? fail('phone-icon', 'No phone icon was found.') : skip('phone-icon', 'The icon address didn\'t answer.');
}
async function shareImage(home, read) {
  const src = home.meta['og:image'] || home.meta['og:image:url'] || home.meta['og:image:secure_url'] || home.meta['twitter:image'];
  if (!src) return fail('share-image', 'No share image is set.');
  const url = publicURL(src, home.url);
  if (!url) return fail('share-image', 'A share image is set, but its address doesn\'t work.');
  const got = await read.image(url.href);
  return got.state === 'missing' ? fail('share-image', 'A share image is set, but the picture is missing.') : pass('share-image', 'A share image is set.');
}
function shareText(home) {
  const title = home.meta['og:title'] || home.title, about = home.meta['og:description'] || home.meta.description;
  if (!title) return fail('share-text', 'The homepage has no title.');
  if (GENERIC.test(title) && home.title && !GENERIC.test(home.title)) return fail('share-text', `When your link is shared, the title only says "${clip(title, 40)}".`);
  if (/^(add a description|lorem ipsum|(your|enter|insert) (site |page |a )?description)/i.test(about || '')) return fail('share-text', `The description still says "${clip(about, 50)}".`);
  if (GENERIC.test(title)) return fail('share-text', `The title only says "${clip(title, 40)}".`);
  if (/just another wordpress site/i.test(`${title} ${about}`)) return fail('share-text', 'It still says "Just another WordPress site".');
  if (!about) return fail('share-text', `The title is "${clip(title, 70)}", with no description.`);
  return pass('share-text', `"${clip(tidy(title), 70)}"`);
}
async function logo(home, read) {
  const found = findLogo(home);
  if (!found) return skip('logo', 'I couldn\'t find a logo picture at the top of the page.');
  if (found.drawn || /\.svg(\?|$)|^data:image\/svg/i.test(found.src)) return pass('logo', 'Your logo is a vector file, sharp at any size.');
  const url = publicURL(found.src, home.root);
  if (!url) return skip('logo', 'The logo file couldn\'t be read.');
  const got = await read.image(url.href, 65536);
  if (got.state === 'missing') return fail('logo', 'The logo picture is missing.');
  if (/svg/.test(got.type || '')) return pass('logo', 'Your logo is a vector file, sharp at any size.');
  const width = imageSize(got.data);
  if (!width) return skip('logo', 'The logo file couldn\'t be measured.');
  // Many sites write the file's own width as its shown width, so only a really small file is called small.
  const enough = width >= 120 || (found.shown && width >= found.shown * 1.8);
  if (enough) return pass('logo', `The logo picture is ${width} pixels wide.`);
  return fail('logo', `The logo picture is only ${width} pixels wide.`);
}
async function fonts(home, read) {
  const sheets = home.links.filter((l) => /stylesheet/i.test(l.rel || '') && l.href && !/print/i.test(l.media || ''));
  const google = [...home.links].flatMap((l) => (l.href ? googleFonts(l.href) : []));
  const own = sheets.filter((l) => !googleFonts(l.href).length).map((l) => publicURL(l.href, home.root)).filter(Boolean);
  const texts = await Promise.all(own.slice(0, MAX_SHEETS).map((u) => read.css(u.href)));
  const inline = [...home.body.matchAll(/style\s*=\s*"([^"]*font-family[^"]*)"/gi)].slice(0, 200).map((m) => decode(m[1])).join(';');
  const names = fontsIn([...home.styles, ...texts.filter(Boolean), `x{${inline}}`].join('\n').slice(0, 1200000), google);
  if (names.length > 3) return fail('fonts', `${names.length} fonts found: ${names.slice(0, 6).join(', ')}${names.length > 6 ? ' and more' : ''}.`);
  if (texts.includes(null) || own.length > MAX_SHEETS) return skip('fonts', 'Some style files couldn\'t be read, so I can\'t count them all.');
  if (!names.length) return skip('fonts', 'No fonts of your own were found.');
  return pass('fonts', `${names.length === 1 ? '1 font' : `${names.length} fonts`} found: ${names.join(', ')}.`);
}
function phoneSetup(home) {
  return /width\s*=\s*device-width/i.test(home.meta.viewport || '') ? pass('phone', 'Pages are set up to fit phone screens.') : fail('phone', 'Pages aren\'t set up to fit phone screens.');
}
function heading(home) {
  const all = [...home.body.matchAll(/<h1\b[^>]*>([\s\S]{0,4000}?)<\/h1>/gi)].map((m) => tidy(m[1]) || tidy((tags(m[1], 'img')[0] || {}).alt)).filter(Boolean);
  if (all.length && all.every((h) => GENERIC.test(h))) return fail('heading', `The main heading only says "${clip(all[0], 40)}".`);
  if (all.length) return pass('heading', `"${clip(all.find((h) => !GENERIC.test(h)), 70)}"`);
  return home.text.length < 400 ? skip('heading', 'The page is built in the browser, so I couldn\'t read it.') : fail('heading', 'The homepage has no main heading.');
}
function sameName(pages) {
  const id = 'name', titled = pages.filter((p) => p.title);
  if (titled.length < 2) return skip(id, 'I could only read one page.');
  const stated = [...new Map(pages.map(statedName).filter(Boolean).map((n) => [plain(n), n])).values()];
  if (stated.length > 1 && !stated.every((n) => plain(stated[0]).includes(plain(n)) || plain(n).includes(plain(stated[0])))) return fail(id, `Two names found: "${clip(stated[0], 40)}" and "${clip(stated[1], 40)}".`);
  const parts = (t) => t.split(/\s+[|\-–—•·:»]\s+|\s*[|•»]\s*|:\s+/).map((x) => x.trim()).filter((x) => plain(x).length > 1);
  const name = stated[0] || parts(titled[0].title).find((part) => titled.every((p) => plain(p.title).includes(plain(part))));
  if (!name) return fail(id, 'The page titles don\'t share one business name.');
  const without = titled.find((p) => !plain(p.title).includes(plain(name)));
  if (without) return stated.length ? fail(id, `The name is "${clip(name, 40)}", but one page is titled "${clip(without.title, 60)}".`) : fail(id, 'The page titles don\'t share one business name.');
  return pass(id, `"${clip(name, 50)}" is on all ${titled.length} pages I read.`);
}
const SOCIAL = /^https?:\/\/(?:[a-z-]+\.)?(instagram|facebook|tiktok|linkedin|youtube|pinterest|twitter|x|threads)\.(?:com|net)(\/[^?#]*)?/i;
function social(home) {
  const links = tags(home.body, 'a').map((a) => (a.href || '').match(SOCIAL)).filter(Boolean).filter((m) => !/^\/(sharer?|share|intent|pin\/create|sharing)/i.test(m[2] || ''));
  const label = (n) => ({ instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok', linkedin: 'LinkedIn', youtube: 'YouTube', pinterest: 'Pinterest', twitter: 'X', x: 'X', threads: 'Threads' }[n.toLowerCase()]);
  const good = new Set(links.filter((m) => (m[2] || '/').replace(/\//g, '')).map((m) => label(m[1])));
  const empty = [...new Set(links.map((m) => label(m[1])))].filter((n) => !good.has(n));
  if (empty.length) return fail('social', `The ${empty[0]} link goes to ${empty[0]}'s homepage, not to your profile.`);
  return good.size ? pass('social', `Links to ${[...good].join(', ')}.`) : skip('social', 'No social links were found on the homepage.');
}

async function check(target) {
  const read = new Reader();
  let first = await read.page(target.href);
  if (!first && target.protocol === 'https:') { target.protocol = 'http:'; first = await read.page(target.href); }
  if (!first) return { ok: false, reason: 'closed' };
  const home = readPage(first);
  if (first.status >= 400 || !first.html || /^(just a moment|attention required|access denied|are you a robot|security check|one moment, please)/i.test(home.title)) return { ok: false, reason: [404, 410].includes(first.status) || first.status >= 500 ? 'closed' : 'blocked' };
  const host = home.url.hostname.replace(/^www\./, '');
  const seen = new Set([home.url.pathname.replace(/\/+$/, '')]);
  const inner = [];
  for (const a of tags(home.body, 'a')) {
    const u = a.href && !/^(#|mailto:|tel:|javascript:)/i.test(a.href) && publicURL(a.href, home.root);
    if (!u || u.hostname.replace(/^www\./, '') !== host || /\.(pdf|jpe?g|png|webp|gif|svg|zip|docx?|mp4)$/i.test(u.pathname) || /login|cart|checkout|account|wp-admin|cdn-cgi|privacy|terms|polic|accessibility|cookie|legal/i.test(u.pathname)) continue;
    const key = u.pathname.replace(/\/+$/, '');
    if (!key || seen.has(key)) continue;
    seen.add(key); u.hash = '';
    inner.push(u);
  }
  inner.sort((a, b) => Number(/about|contact|menu|rooms|story/i.test(b.pathname)) - Number(/about|contact|menu|rooms|story/i.test(a.pathname)));
  const [more, tab, phoneIc, image, mark, type] = await Promise.all([
    Promise.all(inner.slice(0, 2).map((u) => read.page(u.href))),
    tabIcon(home, read), phoneIcon(home, read), shareImage(home, read), logo(home, read), fonts(home, read)
  ]);
  const pages = [home, ...more.filter((p) => p && p.status < 400 && p.html).map(readPage)];
  return {
    ok: true, site: host, pages: pages.length,
    checks: [mark, tab, phoneIc, image, shareText(home), type, sameName(pages), heading(home), phoneSetup(home), social(home),
      home.url.protocol === 'https:' ? pass('secure', 'Your address starts with https.') : fail('secure', 'Your address opens without https.')]
  };
}

// A few checks an hour for each visitor, counted in Cloudflare's own short-term cache (nothing is stored elsewhere).
async function tooMany(request, waitUntil) {
  try {
    const key = new Request(`https://brand-check.brandsbykasun.com/limit/${encodeURIComponent(request.headers.get('cf-connecting-ip') || 'unknown')}/${new Date().toISOString().slice(0, 13)}`);
    const had = await caches.default.match(key), n = had ? Number(await had.text()) || 0 : 0;
    if (n >= PER_HOUR) return true;
    waitUntil(caches.default.put(key, new Response(String(n + 1), { headers: { 'cache-control': 'max-age=3600' } })));
  } catch (e) { /* counting never stops a check */ }
  return false;
}

export async function onRequestPost({ request, waitUntil }) {
  // Only this website's own page may ask.
  if (request.headers.get('origin') !== new URL(request.url).origin) return json({ ok: false, reason: 'refused' }, 403);
  let typed = '';
  try { typed = String((await request.json()).url || '').trim().slice(0, 300); } catch (e) { /* handled below */ }
  const target = typed && !/\s|@/.test(typed) ? publicURL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`) : null;
  if (!target) return json({ ok: false, reason: 'address' }, 400);
  target.hash = '';
  if (await tooMany(request, waitUntil)) return json({ ok: false, reason: 'busy' }, 429);
  try { return json(await check(target)); } catch (e) { return json({ ok: false, reason: 'blocked' }); }
}
