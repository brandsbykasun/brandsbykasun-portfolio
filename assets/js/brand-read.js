/* Brand check page only: reads a website and reports what it can prove. It runs in the visitor's browser; each file comes
   through /api/brand-check, because a browser may not open other websites itself. Rules: every result shows its evidence;
   "fail" only for what is certainly wrong, "look" for what the owner should judge, "skip" for what can't be checked.
   What comes back is only ever read as text, never put on the page as HTML. */
(() => {
'use strict';
const API = '/api/brand-check', MAX_FETCHES = 60;
const MAX_HTML = 2500000, MAX_CSS = 600000, MAX_SHEETS = 30;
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
  constructor() { this.left = MAX_FETCHES; this.reason = ''; }
  async open(url, as, start) {
    if (this.left <= 0) return null;
    this.left -= 1;
    let res;
    try { res = await fetch(API, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ get: url, as, start }), signal: AbortSignal.timeout(20000) }); } catch (e) { this.reason = navigator.onLine === false ? 'offline' : ''; return null; }
    const status = Number(res.headers.get('x-site-status')), at = publicURL(res.headers.get('x-site-url') || '');
    if (!status || !at) { try { const said = (await res.json()).reason; if (/^(busy|limit|refused|address)$/.test(said)) this.reason = said; } catch (e) { /* no reason given */ } return null; }
    return { res, status, ok: status >= 200 && status < 300, url: at, type: res.headers.get('x-site-type') || '' };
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
  async page(url, start) {
    const got = await this.open(url, 'page', start);
    if (!got) return null;
    const html = /html|^$/.test(got.type) ? new TextDecoder().decode(await this.bytes(got.res, MAX_HTML)) : '';
    return { url: got.url, status: got.status, html };
  }
  async css(url) {
    const got = await this.open(url, 'css');
    if (!got || !got.ok) return null;
    return new TextDecoder().decode(await this.bytes(got.res, MAX_CSS));
  }
  // 'yes', 'missing' (the server says it isn't there) or 'unknown' (blocked or no answer: never counted as a fail).
  async image(url, max = 0) {
    const got = await this.open(url, 'image');
    if (!got) return { state: 'unknown' };
    const gone = got.status === 404 || got.status === 410, page = got.ok && /text\/html/.test(got.type);   // a page instead of a picture: often a guard, not proof
    const data = got.ok && max ? await this.bytes(got.res, max) : null;
    if (!max && got.res.body) got.res.body.cancel().catch(() => {});
    return { state: gone ? 'missing' : page ? 'page' : got.ok ? 'yes' : 'unknown', url: got.url, type: got.type, data };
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
const ICON_FONT = /icon|cons$|awesome|fontello|glyph|dashicon|swiper|slick|moon|themify|linearicon|material symbols|woocommerce|star|flexslider|videojs|vjs|social|lightgallery|lg$|^fl-|etmodules|^fa[ -]|symbols|emoji|arrows?$|password|fallback|adobe ?blank|ui-font|chevron|latepoint|intents|^vc[ _]grid|vcpb|^wf[ _-]?[0-9a-f]{8,}|fontcolors|arabic|hebrew|thai|devanagari|bengali|tamil|armenian|georgian|ethiopic|khmer|cyrillic|greek|japanese|korean|chinese|cjk|widgets?$|brands$|^surecookie|reviewsio|[ -](jp|kr|sc|tc|hk)$/i;
const GENERIC_FONT = /^(inherit|initial|unset|revert|serif|sans|sans-serif|display|body|text|code|heading|headings|title|button|primary|secondary|(sf[ -])?(heading|body)[ -]?font|monospace|cursive|fantasy|system-ui|ui-.*|-apple-system|blinkmacsystemfont|math|times new)$/i;
// Names a website's builder gave its fonts, like "mainFont": there is a font, but not which one.
const CODE_FONT = /^(font|(main|primary|secondary|tertiary|accent|custom|brand|base|items?|site)[ -]?(text|font|typeface))$/i;
function fontName(raw) {
  const s = String(raw).replace(/["']/g, '').replace(/\s*placeholder$/i, '').replace(/[ -]\d{2}-[a-z]+\d*$/i, '').replace(/^_+/, '').replace(/_[0-9a-f]{5,8}$/i, '').replace(/_/g, ' ').replace(/\+/g, ' ')
    .replace(/[\s-]*(variable|var|vf|web|webfont|regular|roman|book|buch|leicht|kr[aä]ftig|halbfett|fett|extended|expanded|condensed|compressed|narrow|light|thin|hairline|medium|bold|semi ?bold|demi ?bold|demi|extra ?bold|extra ?light|extra ?condensed|semi ?condensed|extra ?expanded|ultra ?light|ultra|heavy|black|italic|oblique|normal|w0?\d|\d{3})(?=$|[\s-])/gi, '')
    .replace(/\s+/g, ' ').replace(/^[\s-]+|[\s-]+$/g, '');
  return s.length > 2 && s.length < 50 ? s : '';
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
  const add = (raw) => { const name = fontName(raw); if (name && !ICON_FONT.test(String(raw).replace(/["']/g, '').trim()) && !GENERIC_FONT.test(name)) { const k = plain(name).replace(/(std|pro)$/, ''); if (!loaded.has(k)) loaded.set(k, { name, raws: new Set() }); loaded.get(k).raws.add(String(raw).replace(/["']/g, '').trim().toLowerCase()); } };
  const rest = css.replace(/@font-face\s*\{([^}]*)\}/gi, (all, inside) => { const m = inside.match(/font-family\s*:\s*([^;]+)/i); if (m) add(m[1].trim()); return ' '; });
  for (const m of css.matchAll(/@import\s+(?:url\()?\s*["']?([^"')\s;]+)/gi)) googleFonts(m[1]).forEach(add);
  linked.forEach(add);
  // Only fonts the styles really ask for. WordPress lists its own ready-made choices as --wp--preset; those don't count.
  let asked = '';
  for (const m of rest.matchAll(/(font-family|[{;\s]font|--[\w-]+)\s*:\s*([^;}]{2,300})/gi)) if (!/^--wp--preset/i.test(m[1])) asked += `|${m[2].toLowerCase()}`;
  asked = asked.replace(/["']/g, '');
  /* Members of one family count once: "Veneer Soft" and "Veneer", "SF Header Nexa" and "Nexa". */
  const used = [...loaded].filter(([, f]) => [...f.raws].some((r) => asked.includes(r)));
  return used.filter(([k], i) => !used.some(([o], n) => n !== i && o.length > 2 && o !== k && (k.startsWith(o) || k.endsWith(o)))).map(([, f]) => f.name);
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
const bare = (host) => host.replace(/^www\./, '');
// The main word of the address: "dishoom" in www.dishoom.com, "hiutdenim" in hiutdenim.co.uk.
const mainWord = (host) => bare(host).split('.').slice(0, -1).filter((x, i) => !(i && /^(co|com|org|net|gov|ac)$/.test(x))).pop() || '';

// A drawing in the page itself. Its colors often come from the site's styles, which aren't read here: "mono" says so.
function drawing(svg) {
  if (svg.length > 40000 || /<(use|image|foreignObject|script|animate)\b/i.test(svg) || !/<(path|polygon|rect|circle|text)\b/i.test(svg)) return { drawn: true };
  const mono = /currentcolor|var\(|<(?:path|g|polygon|rect|circle)\b[^>]*\sclass=/i.test(svg) || !/(fill|stroke)\s*[=:]\s*["']?\s*(#|rgb|white|black|url)/i.test(svg);
  const clean = svg.replace(/^<svg\b[^>]*>/i, (tag) => {
    const a = attrs(tag), box = a.viewbox || (parseFloat(a.width) && parseFloat(a.height) ? `0 0 ${parseFloat(a.width)} ${parseFloat(a.height)}` : '');
    const fill = a.fill && !/var\(/.test(a.fill) ? ` fill="${a.fill.replace(/[^#\w(),.% -]/g, '')}"` : '';
    return box ? `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="${box.replace(/[^\d.\s,-]/g, '')}"${fill}>` : '';
  }).replace(/var\([^()]*(\([^()]*\)[^()]*)*\)/g, 'currentColor');
  return clean.startsWith('<svg') ? { drawn: true, svg: clean, mono } : { drawn: true };
}
function picture(img) {
  const set = String(img.srcset || img['data-srcset'] || '').split(/,\s+/).map((x) => x.trim().split(/\s+/)).filter((x) => x[0]);
  const widest = set.map(([src, d]) => ({ src, n: parseFloat(d) || 1 })).sort((a, b) => b.n - a.n)[0];
  let src = (widest && widest.src) || [img['data-src'], img['data-lazy-src'], img.src].find((x) => x && !x.startsWith('data:')) || img.src || '';
  src = src.replace(/\{width\}/gi, '600').replace(/\{height\}/gi, '600');
  return src && !/[{}]/.test(src) ? { src, shown: /^\d+(px)?$/.test(img.width || '') ? parseInt(img.width, 10) : 0 } : null;
}
function findLogo(page) {
  const end = page.body.search(/<\/header>/i);
  const area = end > 0 ? page.body.slice(0, end) : page.body.slice(0, 150000);
  const lower = area.toLowerCase(), host = bare(page.url.hostname);
  const theirs = (t) => { const of = /\blogo of (.{3,})/i.exec(t.alt || ''); return of && !plain(of[1]).includes(plain(mainWord(host))); };   // "Brand logo of ...": a row of sister brands
  const first = (inside) => {
    const svg = inside.search(/<svg\b/i), pic = inside.search(/<img\b/i);
    if (svg >= 0 && (pic < 0 || svg < pic)) return drawing((inside.slice(svg).match(/^<svg\b[\s\S]*?<\/svg>/i) || [''])[0]);
    const img = pic >= 0 && tags(inside, 'img')[0];
    return img && !theirs(img) ? picture(img) : null;
  };
  // The logo is nearly always the link back to the homepage.
  let words = '', seen = 0;
  for (const m of area.matchAll(/<a\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    if (!a.href || a.href.startsWith('#')) continue;
    const to = publicURL(a.href, page.root);
    if (!to || bare(to.hostname) !== host || !(/^\/([a-z]{2}([-_][a-z]{2})?\/?|index\.\w+)?$/i.test(to.pathname) || to.pathname === page.url.pathname)) continue;
    if ((seen += 1) > 8) break;
    const from = m.index + m[0].length, close = lower.indexOf('</a>', from);
    const inside = area.slice(from, close > 0 ? Math.min(close, from + 60000) : from + 6000);
    if (/skip|icon-home|home-icon|breadcrumb/i.test(`${a.class || ''} ${inside.slice(0, 200)}`)) continue;
    const got = first(inside);
    if (got) return got;
    const text = tidy(inside), key = plain(text);
    if (!words && key.length > 1 && text.length < 60 && (plain(host).includes(key) || key.includes(plain(mainWord(host))) || key === plain(statedName(page)))) words = text;
  }
  // Or an element that calls itself the logo.
  for (const m of [...area.matchAll(/<(a|div|span|h1|figure)\b[^>]*\s(?:class|id)\s*=\s*["'][^"']*(?:logo(?!s)|site-?brand|navbar-brand)/gi)].slice(0, 6)) {
    const rest = area.slice(m.index, m.index + 40000), stop = rest.toLowerCase().indexOf(`</${m[1].toLowerCase()}>`);
    const got = first(stop > 0 ? rest.slice(0, stop) : rest.slice(0, 6000));
    if (got) return got;
  }
  const img = tags(area, 'img').find((t) => { if (theirs(t)) return false; const x = [t.class, t.id, t.alt, t.src, t['data-src']].join(' '); return /logo/i.test(x) && !/logos/i.test(x) && (end > 0 || plain(x).includes(plain(mainWord(host)))); });   // without a header, only a picture with the site's own name
  return (img && picture(img)) || (words ? { words } : null);
}

// ---------- The checks ----------
const result = (state) => (id, found, show) => ({ id, state, found, ...(show ? { show } : {}) });
const pass = result('pass'), fail = result('fail'), look = result('look'), skip = result('skip');

async function tabIcon(home, read) {
  const links = home.links.filter((l) => /(^|\s)icon(\s|$)/i.test(l.rel || '') && l.href);
  // The biggest one, so it can be shown clearly.
  const size = (l) => (/svg/i.test(`${l.type} ${l.href}`) ? 999 : parseInt(l.sizes, 10) || 0);
  const link = links.sort((a, b) => size(b) - size(a))[0];
  if (link && link.href.startsWith('data:')) return link.href.length > 40 ? pass('tab', 'Your website has its own tab icon.', { src: link.href.slice(0, 60000) }) : fail('tab', 'Your website has no tab icon.');
  const got = await read.image(new URL(link ? link.href : '/favicon.ico', link ? home.root : home.url).href);
  if (got.url && /w-logo-blue/.test(got.url.href)) return fail('tab', 'The tab shows the WordPress logo, not yours.', { src: got.url.href });
  if (got.state === 'yes') return pass('tab', 'Your website has its own tab icon.', { src: got.url.href });
  if (got.state === 'missing' || (!link && got.state === 'page')) return fail('tab', link ? 'A tab icon is set, but the picture is missing.' : 'I found no tab icon.');
  return skip('tab', link ? 'A tab icon is set, but its address didn\'t answer me.' : 'The icon address didn\'t answer me.');
}
async function phoneIcon(home, read) {
  const size = (l) => parseInt(l.sizes, 10) || 0;
  const link = home.links.filter((l) => /apple-touch-icon/i.test(l.rel || '') && l.href).sort((a, b) => size(b) - size(a))[0];
  if (link && link.href.startsWith('data:')) return pass('phone-icon', 'An icon is set for phones.', { src: link.href.slice(0, 60000) });
  const got = await read.image(new URL(link ? link.href : '/apple-touch-icon.png', link ? home.root : home.url).href);
  if (got.state === 'yes') return pass('phone-icon', 'An icon is set for phones.', { src: got.url.href });
  if (got.state === 'missing' || (!link && got.state === 'page')) return fail('phone-icon', link ? 'A phone icon is set, but the picture is missing.' : 'I found no phone icon.');
  return skip('phone-icon', link ? 'A phone icon is set, but its address didn\'t answer me.' : 'The icon address didn\'t answer me.');
}
async function shareImage(home, read) {
  const show = { title: tidy(home.meta['og:title'] || home.title), text: tidy(home.meta['og:description'] || home.meta.description || '') };
  const src = home.meta['og:image'] || home.meta['og:image:url'] || home.meta['og:image:secure_url'] || home.meta['twitter:image'] || home.meta['twitter:image:src'];
  if (!src) return fail('share-image', 'No share picture is set. Apps show your link without one, or pick one themselves.', show);
  const url = publicURL(src, home.url);
  if (!url) return fail('share-image', 'A share picture is set, but its address doesn\'t work.', show);
  const got = await read.image(url.href);
  if (got.state === 'missing') return fail('share-image', 'A share picture is set, but the file is missing.', show);
  if (got.state !== 'yes') return skip('share-image', 'A share picture is set, but its address didn\'t answer me.', show);
  return pass('share-image', 'Your link is shared with this picture.', { ...show, src: got.url.href });
}
function searchText(home) {
  const id = 'share-text', title = home.title, about = tidy(home.meta.description || ''), show = { title, text: about };
  if (!title) return home.cut ? skip(id, 'The page was too long to read to the end.') : fail(id, 'The homepage has no title.', show);
  if (/just another wordpress site/i.test(`${title} ${about}`)) return fail(id, 'It still says "Just another WordPress site".', show);
  if (GENERIC.test(title)) return fail(id, `The title only says "${clip(title, 40)}".`, show);
  if (/^(add a description|lorem ipsum|(your|enter|insert) (site |page |a )?description)/i.test(about)) return fail(id, 'The description is still the sample text.', show);
  if (!about) return fail(id, 'There\'s a title, but no description.', show);
  return pass(id, 'The homepage has a title and a description.', show);
}
async function logo(home, read) {
  const found = findLogo(home);
  if (!found) return skip('logo', 'I couldn\'t find your logo at the top of the page.');
  if (found.words) return pass('logo', 'The top of your page shows your name as text, so it\'s always sharp.', { words: found.words });
  if (found.drawn) return pass('logo', 'Your logo is a vector drawing, sharp at any size.', found.svg ? { svg: found.svg, mono: found.mono } : null);
  if (/^data:image\//i.test(found.src)) return /svg/i.test(found.src.slice(0, 30)) ? pass('logo', 'Your logo is a vector file, sharp at any size.', { src: found.src.slice(0, 60000) }) : skip('logo', 'The logo file couldn\'t be measured.');
  const url = publicURL(found.src, home.root);
  if (!url) return skip('logo', 'The logo file couldn\'t be read.');
  // Shopify and Squarespace send small copies of a larger file: ask for the large one (never larger than the original).
  if (/\/cdn\/shop\/|cdn\.shopify\.com/i.test(url.href)) { url.searchParams.set('width', '1000'); url.searchParams.delete('height'); url.pathname = url.pathname.replace(/_(\d+x\d*|x\d+)(@\dx)?(?=\.\w+$)/i, ''); }
  if (/squarespace-cdn\.com$/i.test(url.hostname)) url.searchParams.set('format', '1000w');
  let got = await read.image(url.href, 65536);
  if (got.state !== 'yes' || !(got.data && got.data.length)) got = await read.image(new URL(found.src, home.root).href, 65536);   // the large copy didn't come: the one the page uses
  if (got.state === 'missing') return fail('logo', 'The logo picture is missing.');
  if (got.state !== 'yes') return skip('logo', 'The logo file didn\'t answer me.');
  const show = { src: got.url.href };
  if (/svg/i.test(got.type) || /\.svg$/i.test(got.url.pathname)) return pass('logo', 'Your logo is a vector file, sharp at any size.', show);
  const width = imageSize(got.data);
  if (!width) return skip('logo', 'I couldn\'t measure the logo file.', show);
  // Many sites write the file's own width as its shown width, so only a really small file is called small.
  if (width >= 120 || (found.shown && width >= found.shown * 1.8)) return pass('logo', `The logo file is ${width} pixels wide.`, show);
  return fail('logo', `The logo file is only ${width} pixels wide, so it can look blurry on new screens.`, show);
}
async function fonts(home, read) {
  // Wix loads the same fonts of its own on every website, so what's in the files isn't what the owner chose.
  if (/static\.parastorage\.com|static\.wixstatic\.com/i.test(home.html)) return skip('fonts', 'Your website is made with Wix, which adds fonts of its own, so I can\'t tell which ones you chose.');
  const sheets = home.links.filter((l) => /stylesheet/i.test(l.rel || '') && l.href && !/print/i.test(l.media || ''));
  const google = [...home.links].flatMap((l) => (l.href ? googleFonts(l.href) : []));
  const own = sheets.filter((l) => !googleFonts(l.href).length).map((l) => publicURL(l.href, home.root)).filter(Boolean);
  const texts = await Promise.all(own.slice(0, MAX_SHEETS).map((x) => read.css(x.href)));
  const inline = [...home.body.matchAll(/style\s*=\s*"([^"]*font-family[^"]*)"/gi)].slice(0, 200).map((m) => decode(m[1])).join(';');
  const all = fontsIn([...home.styles, ...texts.filter(Boolean), `x{${inline}}`].join('\n').slice(0, 1200000), google), names = all.filter((x) => !CODE_FONT.test(x)), coded = all.length - names.length, show = { names: names.slice(0, 12), more: Math.max(0, names.length - 12) };
  // How many fonts are right is the owner's call, and some are used on one page only: never a fail.
  if (names.length > 3) return look('fonts', `Your website's style files name ${names.length} fonts.`, show);
  if (texts.includes(null) || own.length > MAX_SHEETS) return skip('fonts', 'Some style files couldn\'t be read, so I can\'t count them all.', names.length ? show : null);
  if (coded) return skip('fonts', names.length ? 'Some of your fonts have code names in the style files, so I can\'t count them all.' : 'Your fonts have code names in the style files, so I can\'t tell which ones they are.', names.length ? show : null);
  if (!names.length) return skip('fonts', 'I found no fonts of your own. Your website may use the ones on each visitor\'s computer.');
  return pass('fonts', names.length === 1 ? 'Your website\'s style files name 1 font.' : `Your website\'s style files name ${names.length} fonts.`, show);
}
function phoneSetup(home) {
  return /width\s*=\s*device-width/i.test(home.meta.viewport || '') ? pass('phone', 'Your pages are set up for phone screens.') : fail('phone', 'Your pages aren\'t set up for phone screens.');
}
const SMALL_HEADING = /^(hello|hi( there)?|introducing|(join|sign up (to|for)) (our|the) (mailing list|newsletter)|contact( us)?|menu|search|(our )?blog|news(letter)?|(our|my|the) story|about( us)?|cart|your cart.*|follow us.*|sign up.*|subscribe.*|slideshow heading|cookies?.*|press.*|heading|our shop|shop|faqs?)\W*$/i;
function heading(home, name) {
  /* A picture in the heading speaks through its description, but "Brand logo" or a file name says no more than the name. */
  const alt = (x) => { const a = tidy((tags(x, 'img')[0] || {}).alt); return /\blogo\b|_logo|logo_|\.(png|svg|jpe?g|webp)$/i.test(a.replace(/-/g, ' ')) ? name : a; };
  const all = [...home.body.matchAll(/<h1\b[^>]*>([\s\S]{0,8000}?)<\/h1>/gi)].map((m) => tidy(m[1]) || alt(m[1])).filter(Boolean);
  if (/^welcome$/i.test(all[0]) && /^to\b/i.test(all[1] || '')) all.splice(0, 2, all.slice(0, 2).join(' '));
  if (!all.length) return home.text.length < 400 || home.cut ? skip('heading', 'I couldn\'t find enough text on the page to judge this.') : look('heading', 'No text on your homepage is marked as its main heading (H1).');
  const only = (h) => { const k = plain(h.replace(/\blogo\b|\W*\bgo to (the )?home ?page\b|\s*\.(com|net|org|co)\b/gi, '')); return !k || GENERIC.test(h) || k === plain(name) || k === plain(mainWord(home.url.hostname)); };
  /* The logo is often marked as a heading too, so the first one that says something counts. */
  const says = all.find((h) => !only(h) && !SMALL_HEADING.test(h));
  if (says) return pass('heading', 'This is the main heading on your homepage. Does it say what you do?', { words: clip(says, 160) });
  return look('heading', GENERIC.test(all[0]) || !only(all[0]) ? 'Your main heading doesn\'t say what you do.' : 'Your main heading is only your name.', { words: clip(all[0], 160) });
}
// The name to look for: what the site states, or the main word of its address, as the titles spell it.
function nameOf(pages, typed) {
  if (typed) { const first = plain(typed.replace(/^the\s+/i, '').split(/\s+/)[0]), key = plain(typed.replace(/\b(ltd|limited|llc|inc|pty|gmbh|bv|lda|company|co)\b\.?/gi, '').replace(/^the\s+/i, '')) || plain(typed); return { typed, key, first: first.length > 3 && !/^(cafe|coffee|bakery|studio|house|shop|store|hotel|restaurant|little|good|best|love|home|design|london|dubai|sydney|melbourne)$/.test(first) ? first : key, stated: [], word: plain(mainWord(pages[0].url.hostname)), shown: typed }; }
  const stated = pages.map(statedName).filter(Boolean), word = plain(mainWord(pages[0].url.hostname));
  const parts = pages.flatMap((p) => p.title.split(/\s+[|\-–—•·:»]\s+|\s*[|•»]\s*|:\s+/)).map((x) => x.trim()).filter((x) => plain(x).length > 1);
  return { stated, word, shown: stated[0] || parts.find((x) => plain(x) === word) || parts.find((x) => plain(x).includes(word)) || '' };
}
function sameName(pages, name) {
  const id = 'name', titled = pages.filter((p) => p.title), show = { titles: titled.map((p) => clip(p.title, 90)) };
  if (titled.length < 2) return skip(id, 'I could only read one page, so there\'s nothing to compare.');
  const other = name.stated.find((n) => { const a = plain(n), b = plain(name.stated[0]); return !a.includes(b) && !b.includes(a); });
  if (other) return look(id, `Your pages give two names: "${clip(name.stated[0], 40)}" and "${clip(other, 40)}".`, show);
  if (name.typed) {
    /* The visitor told us the name. A shorter form in the title is fine: "Dishoom" for "Dishoom Indian Restaurants",
       "Haku Coffee" for "Haku Speciality Coffee". */
    const has = (p) => plain(p.title).includes(name.key) || plain(p.title).includes(name.first) || p.title.split(/\s+[|\-–—•·:»]\s+|\s*[|•»]\s*|:\s+/).some((x) => plain(x).length > 3 && !GENERIC.test(x) && name.key.startsWith(plain(x)));
    const missing = titled.filter((p) => !has(p));
    if (!missing.length) return pass(id, `Your name is in the title of all ${titled.length} pages I read.`, show);
    if (missing.length === titled.length) return look(id, `"${clip(name.typed, 40)}" isn't in the ${titled.length} page titles I read.`, show);
    return look(id, missing.length === 1 ? `One page title doesn't have your name: "${clip(missing[0].title, 50)}".` : `${missing.length} page titles don't have your name.`, show);
  }
  // "Dishoom Indian Restaurants" is on a page that says "Dishoom": the main word is enough.
  const keys = [...name.stated.map(plain), name.word].filter((k) => k.length > 1);
  const without = titled.filter((p) => !keys.some((k) => plain(p.title).includes(k)));
  if (!without.length) return pass(id, `Your name is in the title of all ${titled.length} pages I read.`, show);
  if (without.length === titled.length && !name.stated.length) return skip(id, 'I couldn\'t tell which name to look for.', show);
  return look(id, without.length === 1 ? `One page title doesn't have your name: "${clip(without[0].title, 50)}".` : `${without.length} page titles don't have your name.`, show);
}
const SOCIAL = /^https?:\/\/(?:[a-z-]+\.)?(instagram|facebook|tiktok|linkedin|youtube|pinterest|twitter|x|threads|dribbble|behance|vimeo)\.(?:com|net)(\/[^?#]*)?/i;
function social(home) {
  const links = tags(home.body, 'a').map((a) => (a.href || '').match(SOCIAL)).filter(Boolean).filter((m) => !/^\/(sharer?|share|intent|pin\/create|sharing)/i.test(m[2] || ''));
  const label = (n) => ({ instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok', linkedin: 'LinkedIn', youtube: 'YouTube', pinterest: 'Pinterest', twitter: 'X', x: 'X', threads: 'Threads', dribbble: 'Dribbble', behance: 'Behance', vimeo: 'Vimeo' }[n.toLowerCase()]);
  const good = new Set(links.filter((m) => (m[2] || '/').replace(/\//g, '')).map((m) => label(m[1])));
  const empty = [...new Set(links.map((m) => label(m[1])))].filter((n) => !good.has(n));
  if (empty.length) return fail('social', `The ${empty[0]} link opens ${empty[0]}'s homepage, not your profile.`);
  return good.size ? pass('social', `Links to ${[...good].join(', ')}.`) : skip('social', 'I found no social links on your homepage.');
}

// ---------- Links that aren't a website of one's own: profiles, reviews, listings, shops, link pages ----------
const PLACES = new Map(Object.entries({
  instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok', linkedin: 'LinkedIn', youtube: 'YouTube', pinterest: 'Pinterest', twitter: 'X', snapchat: 'Snapchat', whatsapp: 'WhatsApp', telegram: 'Telegram', reddit: 'Reddit', vimeo: 'Vimeo',
  yelp: 'Yelp', tripadvisor: 'Tripadvisor', trustpilot: 'Trustpilot', google: 'Google', yellowpages: 'Yellow Pages', thumbtack: 'Thumbtack', houzz: 'Houzz', checkatrade: 'Checkatrade', foursquare: 'Foursquare', zomato: 'Zomato', opentable: 'OpenTable', thefork: 'TheFork', justdial: 'Justdial', nextdoor: 'Nextdoor', glassdoor: 'Glassdoor', crunchbase: 'Crunchbase', wikipedia: 'Wikipedia',
  airbnb: 'Airbnb', agoda: 'Agoda', expedia: 'Expedia', vrbo: 'Vrbo', ubereats: 'Uber Eats', doordash: 'DoorDash', deliveroo: 'Deliveroo', grubhub: 'Grubhub', talabat: 'Talabat', treatwell: 'Treatwell', booksy: 'Booksy', eventbrite: 'Eventbrite',
  etsy: 'Etsy', amazon: 'Amazon', ebay: 'eBay', depop: 'Depop', redbubble: 'Redbubble', aliexpress: 'AliExpress', gumtree: 'Gumtree', notonthehighstreet: 'Not On The High Street',
  behance: 'Behance', dribbble: 'Dribbble', fiverr: 'Fiverr', upwork: 'Upwork', '99designs': '99designs', linktr: 'Linktree', dropbox: 'Dropbox', canva: 'Canva'
}));
// Names that are also ordinary words or very short: only these exact addresses.
const PLACE_HOSTS = new Map(Object.entries({
  'x.com': 'X', 'fb.com': 'Facebook', 'fb.me': 'Facebook', 'youtu.be': 'YouTube', 'pin.it': 'Pinterest', 'lnkd.in': 'LinkedIn', 'wa.me': 'WhatsApp', 't.me': 'Telegram', 'threads.net': 'Threads', 'threads.com': 'Threads', 'medium.com': 'Medium',
  'g.page': 'Google', 'goo.gl': 'Google', 'g.co': 'Google', 'share.google': 'Google', 'yell.com': 'Yell', 'angi.com': 'Angi', 'bark.com': 'Bark', 'clutch.co': 'Clutch', 'bbb.org': 'the Better Business Bureau', 'timeout.com': 'Time Out',
  'booking.com': 'Booking.com', 'hotels.com': 'Hotels.com', 'just-eat.co.uk': 'Just Eat', 'fresha.com': 'Fresha', 'noon.com': 'noon', 'walmart.com': 'Walmart', 'freelancer.com': 'Freelancer', 'contra.com': 'Contra', 'apps.apple.com': 'the App Store',
  'beacons.ai': 'Beacons', 'bio.link': 'Bio Link', 'lnk.bio': 'Lnk.Bio', 'linkin.bio': 'Linkin.bio', 'taplink.cc': 'Taplink'
}));
const inside = (u) => u.pathname.split('/').filter((x) => x && !/^([a-z]{2}([-_][a-z]{2})?|index\.\w+|home)$/i.test(x)).length > 0;
function placeOf(u, brand) {
  const host = bare(u.hostname), word = mainWord(host);
  if (/^sites\.google\.com$|\.business\.site$/.test(host)) return '';   // websites people make there are their own
  const name = [...PLACE_HOSTS].filter(([h]) => host === h || host.endsWith(`.${h}`)).map(([, n]) => n)[0] || PLACES.get(word) || '';
  return name && !inside(u) && plain(brand) === plain(name) ? '' : name;   // Etsy may check Etsy
}
// Does the address carry the brand's name: "harbourpine.com" for "Harbour & Pine Coffee"?
function belongs(host, brand) {
  const w = plain(mainWord(host)), all = plain(brand), words = String(brand).split(/[^\p{L}\p{N}]+/u).map(plain).filter(Boolean);
  return Boolean(w && all) && (w === all || (all.length > 2 && w.includes(all)) || (w.length > 2 && all.includes(w)) || words.some((x) => x.length > 3 && plain(bare(host).split('.').slice(0, -1).join('')).includes(x)) || (words.length > 1 && w === words.map((x) => x[0]).join('')));
}
const parse = (typed) => (typed && !/\s|@/.test(typed.split(/[/?#]/)[/^[a-z]+:\/\//i.test(typed) ? 2 : 0] || '') && !/\s/.test(typed) ? publicURL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`) : null);
/* Before the check starts: { place } for a profile or listing, { unsure } for a page on a website that doesn't carry the brand's name. */
function linkKind(typed, brand) {
  if (/^@[\w.-]+$/.test(typed)) return { place: 'profile' };
  const u = parse(typed);
  if (!u) return { wrong: true };
  const place = placeOf(u, brand);
  if (place) return { place };
  return inside(u) && !belongs(u.hostname, brand) && u.hostname !== 'sites.google.com' ? { unsure: bare(u.hostname) } : {};
}
// Pages that aren't the real homepage: a bot check, a step on the way, a parked address, or nothing without a browser.
const BLOCKED = /^(just a moment|attention required|access denied|are you a robot|security check|one moment, please|403 forbidden|verify(ing)? you)/i;
const PARKING = /(^|\.)(sedoparking\.com|sedo\.com|hugedomains\.com|afternic\.com|dan\.com|bodis\.com|parkingcrew\.net|above\.com)$/i;
const PARKED = /\b(domain (name )?(is )?(for sale|parked)|buy this domain|this domain (is|may be) for sale|parked free|make sure your domain has been added to your account|this domain (name )?(has been|is) registered|future home of)\b/i;
async function check(target, typed) {
  const read = new Reader();
  let first = await read.page(target.href, true);
  if (!first && /^(limit|busy|refused)$/.test(read.reason)) return { ok: false, reason: read.reason };
  if (!first && target.protocol === 'https:') { target.protocol = 'http:'; first = await read.page(target.href); }
  if (!first) return { ok: false, reason: read.reason || 'closed' };
  // One step on, when the page only sends visitors somewhere else.
  const refresh = tags(first.html, 'meta').find((m) => /^refresh$/i.test(m['http-equiv'] || ''));
  const next = refresh && (refresh.content || '').match(/^\s*[0-5]\s*[;,]\s*url\s*=\s*['"]?([^'"]+)/i);
  if (next && publicURL(next[1], first.url)) first = (await read.page(publicURL(next[1], first.url).href)) || first;
  const home = readPage(first);
  home.cut = first.html.length > MAX_HTML * 0.95;
  const place = placeOf(home.url, typed);   // a short link or an own address that only forwards to a profile
  if (place) return { ok: false, reason: 'place', place };
  if (first.status >= 400 || !first.html || BLOCKED.test(home.title)) return { ok: false, reason: [404, 410].includes(first.status) || first.status >= 500 ? 'closed' : 'blocked' };
  if (PARKING.test(home.url.hostname) || home.text.length < 1500 && PARKED.test(`${home.title} ${home.text}`)) return { ok: false, reason: 'parked' };
  if (/^(redirecting|loading|please wait)\b/i.test(home.title) || (home.text.length < 200 && !home.meta['og:title'] && !home.meta.description && !/<h1\b/i.test(home.body))) return { ok: false, reason: 'empty' };
  const host = bare(home.url.hostname);
  const seen = new Set([home.url.pathname.replace(/\/+$/, '')]);
  const inner = [];
  /* The address may forward to a page on someone else's website, like a restaurant group. The logo and icons there aren't the brand's own. */
  const guest = plain(mainWord(target.hostname)) !== plain(mainWord(home.url.hostname)) && home.url.pathname.replace(/\/+$/, '').length > 6;
  const theirs = (id) => skip(id, `Your address opens a page on ${host}, so I didn't count what's there as yours.`);
  for (const a of guest ? [] : tags(home.body, 'a')) {
    const u = a.href && !/^(#|mailto:|tel:|javascript:)/i.test(a.href) && publicURL(a.href, home.root);
    if (!u || bare(u.hostname) !== host || /\.(pdf|jpe?g|png|webp|gif|svg|zip|docx?|mp4)$/i.test(u.pathname) || /login|sign-?in|cart|checkout|account|wp-admin|cdn-cgi|privacy|terms|polic|accessibility|cookie|legal/i.test(u.pathname)) continue;
    const key = u.pathname.replace(/\/+$/, '');
    if (!key || seen.has(key)) continue;
    seen.add(key); u.hash = '';
    inner.push(u);
  }
  inner.sort((a, b) => Number(/about|contact|menu|rooms|story/i.test(b.pathname)) - Number(/about|contact|menu|rooms|story/i.test(a.pathname)));
  const [more, tab, phoneIc, image, mark, type] = await Promise.all([
    Promise.all(inner.slice(0, 2).map((u) => read.page(u.href))),
    guest ? theirs('tab') : tabIcon(home, read), guest ? theirs('phone-icon') : phoneIcon(home, read), shareImage(home, read), guest ? theirs('logo') : logo(home, read), guest ? theirs('fonts') : fonts(home, read)
  ]);
  const pages = [home, ...more.filter((p) => p && p.status < 400 && p.html).map(readPage).filter((p) => !BLOCKED.test(p.title))];
  const name = nameOf(pages, typed);
  return {
    ok: true, site: host, name: clip(name.shown || host, 40), title: clip(home.title || host, 90), pages: pages.length,
    checks: [image, searchText(home), mark, tab, phoneIc, sameName(pages, name), heading(home, name.shown), type, phoneSetup(home), social(home),
      home.url.protocol === 'https:' ? pass('secure', 'Your address is secure (https).') : fail('secure', 'Your address opens without https.')]
  };
}

/* What the visitor typed: "example.com" or a full address. */
async function website(typed, brand) {
  const target = parse(typed);
  if (!target) return { ok: false, reason: 'address' };
  target.hash = '';
  if (placeOf(target, brand)) return { ok: false, reason: 'place', place: placeOf(target, brand) };
  if (inside(target) && belongs(target.hostname, brand)) { target.pathname = '/'; target.search = ''; }   // their own "about" page: the homepage is what gets checked
  try { return await check(target, clip(tidy(String(brand || '').slice(0, 200)), 60)); } catch (e) { return { ok: false, reason: 'blocked' }; }
}
window.BrandRead = { website, linkKind };
})();
