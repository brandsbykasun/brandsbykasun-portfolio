const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = __dirname;
const OUT = path.join(ROOT, 'dist');
const BASE_URL = 'https://brandsbykasun.com';

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
// Inline scripts in the pages, allowed one by one in the Content-Security-Policy by their
// SHA-256 fingerprint (so no other inline script can run). JSON-LD data blocks don't run and aren't counted.
const inlineScriptHashes = new Set();
const write = (file, content) => {
  const target = path.join(OUT, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (file.endsWith('.html')) {
    content = withShareDetails(content);
    // The current page is marked here, not by script. The homepage is the Work page; a project belongs to it.
    const key = file === 'index.html' ? 'work' : (file.match(/^(projects|services|about|contact)\//) || [])[1];
    if (key) content = content.replaceAll(`data-nav="${key === 'projects' ? 'work' : key}"`, (nav) => `${nav} aria-current="${key === 'projects' ? 'true' : 'page'}"`);
    for (const m of String(content).matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/gi)) {
      if (/type=["']?application\/ld\+json/i.test(m[1]) || !m[2].trim()) continue;
      inlineScriptHashes.add(`'sha256-${crypto.createHash('sha256').update(m[2], 'utf8').digest('base64')}'`);
    }
  }
  fs.writeFileSync(target, content);
};
const escapeHTML = (value = '') => String(value).replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));
const cleanPath = (value = '') => String(value).replace(/^\/+/, '').replace(/["'<>]/g, '');
const publicPath = (value = '') => '/' + cleanPath(value);
const absoluteURL = (value = '') => BASE_URL + publicPath(value);
const responsiveSrcset = (value = '') => {
  const filename = path.basename(cleanPath(value));
  const stem = filename.replace(/\.[^.]+$/, '');
  const entries = [];
  const candidates = [
    [path.join(ROOT, 'assets', 'responsive', `${stem}-480.webp`), `/assets/responsive/${stem}-480.webp 480w`],
    [path.join(ROOT, 'assets', 'responsive', `${stem}-960.webp`), `/assets/responsive/${stem}-960.webp 960w`],
    [path.join(ROOT, 'assets', `${stem}-1440.webp`), `/assets/${stem}-1440.webp 1440w`],
    [path.join(ROOT, 'assets', `${stem}-1920.webp`), `/assets/${stem}-1920.webp 1920w`],
    [path.join(ROOT, cleanPath(value)), `${publicPath(value)} 2048w`]
  ];
  for (const [file, descriptor] of candidates) {
    if (fs.existsSync(file)) entries.push(descriptor);
  }
  return entries.join(', ');
};
const categoryLabel = (category = '') => ({
  identity: 'Brand identity', architecture: 'Architecture', hospitality: 'Hospitality', furniture: 'Furniture', other: 'Other'
}[category] || 'Visual design');
const socialLinks = (site) => (site.socials || []).map((item) =>
  `<a href="${escapeHTML(item.url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(item.label)}</a>`
).join('');

function assertAssetExists(value, context) {
  const file = path.join(ROOT, cleanPath(value));
  if (!fs.existsSync(file)) throw new Error(`Missing asset for ${context}: ${value}`);
}

// Reads real pixel size from webp, png or jpeg so the browser reserves the right space (no layout jump)
function imageSize(value) {
  try {
    const buf = fs.readFileSync(path.join(ROOT, cleanPath(value)));
    if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
      const chunk = buf.toString('ascii', 12, 16);
      if (chunk === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
      if (chunk === 'VP8L') { const n = buf.readUInt32LE(21); return { w: (n & 0x3fff) + 1, h: ((n >> 14) & 0x3fff) + 1 }; }
      if (chunk === 'VP8X') return { w: buf.readUIntLE(24, 3) + 1, h: buf.readUIntLE(27, 3) + 1 };
    }
    if (buf.readUInt32BE(0) === 0x89504e47) return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i < buf.length) {
        if (buf[i] !== 0xff) { i++; continue; }
        const marker = buf[i + 1];
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };
        i += 2 + buf.readUInt16BE(i + 2);
      }
    }
  } catch (error) { /* fall back below */ }
  return { w: 2048, h: 1536 };
}

// The client's website, only when it is a plain http(s) address and the work had a client.
const clientURL = (project) => {
  const url = String(project.clientUrl || '').trim();
  if (!/^https?:\/\/[^\s"'<>]+$/i.test(url) || /^self[- ]initiated$/i.test(String(project.client || '').trim())) return '';
  return url;
};

// Who it was for, the field, the year and the scope of a project, as a list with thin lines. The client's name links to their site
// when one is set in the Studio panel.
function renderFacts(project) {
  const url = clientURL(project);
  const name = escapeHTML(String(project.client || '').trim());
  const scope = String(project.scope || '').split(/\s*[·•]\s*/).map((item) => escapeHTML(item.trim())).filter(Boolean).join('<br>');
  const facts = [['Client', url ? `<a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer">${name}</a>` : name],
    ['Field', escapeHTML(fieldFor(project))], ['Year', escapeHTML(project.year || '')], ['Scope', scope]].filter(([, value]) => value);
  return `<dl class="facts">${facts.map(([key, value]) => `<div><dt>${key}</dt><dd>${value}</dd></div>`).join('')}</dl>`;
}
// "Book spread" inside a sentence: small first letter, except for names in capitals.
const lowerFirst = (s) => (/^[A-Z][a-z]/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s);
function gallerySource(item) {
  // New Pages CMS entries use dedicated image/video fields. Keep `src`
  // as a fallback so every existing project entry remains compatible.
  return item.type === 'video'
    ? (item.video || item.src || '')
    : (item.image || item.src || '');
}

// Every picture of a project has the same size. site.js fetches the first one ahead with the same size.
const pieceSizes = () => '(max-width: 900px) 100vw, 920px';
function renderGalleryItem(item, index, project) {
  const source = gallerySource(item);
  const src = publicPath(source);
  const layout = ['wide', 'tall', 'full'].includes(item.layout) ? item.layout : 'wide';
  // A real figure caption (figcaption), so search engines tie the words to the image. Same look (class "caption").
  const caption = item.caption ? `<figcaption class="caption">${escapeHTML(item.caption)}</figcaption>` : '';
  if (item.type === 'video') {
    const poster = item.poster ? ` poster="${escapeHTML(publicPath(item.poster))}"` : '';
    // The size of its still, so the page keeps the right space while the film loads.
    const size = item.poster ? imageSize(item.poster) : null;
    const space = size && size.w && size.h ? ` width="${size.w}" height="${size.h}"` : '';
    return `<figure class="gallery-item ${layout}"><div class="gallery-media"><video src="${escapeHTML(src)}"${poster}${space} autoplay muted loop playsinline preload="metadata" aria-label="${escapeHTML(item.alt || project.title)}"></video></div>${caption}</figure>`;
  }
  const srcset = responsiveSrcset(source);
  const dimensions = imageSize(source);
  const imageSrcset = srcset ? ` srcset="${escapeHTML(srcset)}"` : '';
  return `<figure class="gallery-item ${layout}"><div class="gallery-media"><img src="${escapeHTML(src)}"${imageSrcset} sizes="${pieceSizes(index)}" width="${dimensions.w}" height="${dimensions.h}" alt="${escapeHTML(item.alt || project.title)}" loading="lazy" decoding="async"></div>${caption}</figure>`;
}

// Project page media: the cover plus the gallery, in file-number order, so the lowest number
// (Name-01, or a 00 video) is always the hero at the top. If any file has no number at the end
// of its name, the original order is kept: cover first, then the gallery as listed in the CMS.
const mediaNumber = (value) => { const m = String(value || '').match(/[-_](\d{1,3})\.[a-z0-9]+$/i); return m ? Number(m[1]) : null; };
function orderedProjectMedia(project) {
  const coverItem = { type: 'image', src: project.cover, alt: project.coverAlt || project.title, isCover: true };
  const seen = new Set();
  let items = [coverItem, ...(project.gallery || [])].filter((item) => {
    const key = cleanPath(gallerySource(item));
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (items.every((item) => mediaNumber(gallerySource(item)) !== null)) {
    items = items.map((item, i) => ({ item, i })).sort((a, b) => (mediaNumber(gallerySource(a.item)) - mediaNumber(gallerySource(b.item))) || (a.i - b.i)).map(({ item }) => item);
  }
  return items;
}
// The project's hero as a still image, for the Work card thumbnail (owner rule 2026-12-14):
// the first item of the project page (lowest file number: Name-00 / Name-01 …). If that first item is a
// video, use its poster; with no poster, the next still image in order. Falls back to the cover.
function projectHeroStill(project) {
  const items = orderedProjectMedia(project);
  const first = items[0];
  if (first && first.type === 'video' && first.poster) {
    const alt = (items.find((i) => i.type !== 'video' && cleanPath(gallerySource(i)) === cleanPath(first.poster)) || {}).alt;
    return { src: first.poster, alt: alt || first.alt || project.coverAlt || project.title };
  }
  const still = items.find((i) => i.type !== 'video');
  if (still) return { src: gallerySource(still), alt: still.alt || project.coverAlt || project.title };
  return { src: project.cover, alt: project.coverAlt || project.title };
}
function renderProjectMedia(project) {
  let items = orderedProjectMedia(project);
  // A film right after the cover opens on the same picture, so it takes the cover's place at the top.
  if (items[0].isCover && items[1] && items[1].type === 'video') items = [{ ...items[1], poster: items[1].poster || project.cover }, ...items.slice(2)];
  // Every still opens the full-screen viewer at that photo (the order of projectStills, which data-photos uses).
  const stills = projectStills(project);
  const openable = (html, item) => {
    const n = stills.findIndex((x) => cleanPath(x.src) === cleanPath(item.isCover ? project.cover : gallerySource(item)));
    return n < 0 || item.type === 'video' ? html : html.replace(/<div class="gallery-media">(<img[^>]*>)<\/div>/, (all, img) => `<button class="gallery-media" type="button" data-open-photo="${n}" aria-label="Open image ${n + 1} of ${stills.length}">${img}</button>`);
  };
  return items.map((item, i) => openable(renderMediaItem(item, i, project), item));
}
// The idea of a project, one paragraph per blank line.
const projectText = (project) => String(project.idea || '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).map((p) => `<p>${escapeHTML(p)}</p>`).join('\n          ');
// The first picture of a project page: the one a card's picture grows into (see OPENING).
const opening = (html) => html.replace('<figure ', '<figure id="opening" ').replace('decoding="async"', 'decoding="sync"');
// On every picture that leads to a project: which project, and its first picture, fetched as soon as someone points at it.
function opensHTML(project) {
  const first = orderedProjectMedia(project);
  const film = first[0].type === 'video' ? first[0] : (first[0].isCover && first[1] && first[1].type === 'video' ? first[1] : null);
  const src = film ? (film.poster || project.cover) : gallerySource(first[0]);
  const srcset = film ? '' : responsiveSrcset(src);
  return ` data-opens="${escapeHTML(project.slug)}" data-picture="${escapeHTML(publicPath(src))}"${srcset ? ` data-pictures="${escapeHTML(srcset)}"` : ''}`;
}
function renderMediaItem(item, i, project) {
    const hero = i === 0;
    if (item.isCover) {
      const dims = imageSize(project.cover);
      const srcset = responsiveSrcset(project.cover);
      const mark = hero ? opening : (html) => html;
      return mark(`<figure class="gallery-item wide"><div class="gallery-media"><img src="${escapeHTML(publicPath(project.cover))}"${srcset ? ` srcset="${escapeHTML(srcset)}"` : ''} sizes="${pieceSizes(i)}" width="${dims.w}" height="${dims.h}" alt="${escapeHTML(item.alt)}" ${hero ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async"></div></figure>`);
    }
    const html = renderGalleryItem(item, i, project);
    return hero ? opening(html.replace('loading="lazy"', 'fetchpriority="high"')) : html;
}

// "More work" at the end of a project page: up to two other projects in the same grid as the homepage, starting with the next
// project. Left out while there is only one project.
function renderMoreWork(projects, index) {
  const tiles = gridPictures([...projects.slice(index + 1), ...projects.slice(0, index)], 2);
  return tiles.length ? `<section class="inner more" aria-labelledby="more-title">
      <h2 id="more-title">More work</h2>
      ${tilesHTML(tiles)}
    </section>` : '';
}

// Keywords for structured data: the scope, plus the project's own keywords (set in the Studio panel).
const keywordsFor = (project, scope) => {
  const seen = new Set();
  return [...scope, ...(Array.isArray(project.keywords) ? project.keywords : [])].map((k) => String(k).trim()).filter((k) => k && !seen.has(k.toLowerCase()) && seen.add(k.toLowerCase()));
};

function buildProjectPage(project, index, projects, site, template) {
  const title = project.seoTitle || `${project.title} | Brand Identity by Kasun Ranawake`;
  const description = project.seoDescription || project.summary || `${project.title} project by Kasun Ranawake, independent brand identity and visual designer.`;
  const overview = project.overview || project.summary || '';
  const pageURL = `${BASE_URL}/projects/${project.slug}/`;
  // Share image = the project's hero still (same rule as the Work thumbnail), not the CMS cover.
  const heroStill = projectHeroStill(project);
  const heroImage = absoluteURL(heroStill.src || project.cover);
  // Share picture: a 1200 x 630 JPG in assets/og when there is one, because some apps don't show WebP. Else the hero.
  const shareFile = `assets/og/${project.slug}.jpg`;
  const hasShare = fs.existsSync(path.join(ROOT, shareFile));
  const shareImage = hasShare ? absoluteURL(`/${shareFile}`) : heroImage;
  const heroSize = hasShare ? { w: 1200, h: 630 } : imageSize(heroStill.src || project.cover);
  SHARE_DETAILS.set(shareImage, { w: heroSize.w, h: heroSize.h, alt: heroStill.alt || project.title });
  const scope = String(project.scope || '').split(/\s*[·•]\s*/).map((s) => s.trim()).filter(Boolean);
  const selfInitiated = /^self[- ]initiated$/i.test(String(project.client || '').trim());
  const jsonLD = { '@context': 'https://schema.org', '@graph': [
    {
      '@type': 'CreativeWork', '@id': `${pageURL}#work`, name: project.title, description, url: pageURL, image: heroImage,
      creator: { '@id': PERSON_ID }, isPartOf: { '@id': WEBSITE_ID },
      ...(project.discipline ? { genre: String(project.discipline) } : {}),
      ...(keywordsFor(project, scope).length ? { keywords: keywordsFor(project, scope).join(', ') } : {}),
      ...(project.year ? { dateCreated: String(project.year) } : {}),
      ...(project.client && !selfInitiated ? { sourceOrganization: { '@type': 'Organization', name: String(project.client), ...(clientURL(project) ? { url: clientURL(project) } : {}) } } : {})
    },
    breadcrumbs([['Work', `${BASE_URL}/`], [project.title, pageURL]])
  ] };
  let html = template;
  const [first, ...pictures] = renderProjectMedia(project);
  const replacements = {
    SEO_TITLE: escapeHTML(title),
    SEO_DESCRIPTION: escapeHTML(description),
    CANONICAL: pageURL,
    ABSOLUTE_COVER: shareImage,
    JSON_LD: ldJSON(jsonLD),
    PROJECT_TITLE: escapeHTML(project.title),
    PROJECT_LEAD: escapeHTML(overview),
    PROJECT_TEXT: projectText(project),
    BACK: goHTML('/#work', 'All work', true),
    FACTS: renderFacts(project),
    GALLERY: [first, ...pictures].join('\n'),
    MORE_WORK: renderMoreWork(projects, index),
    // For the full-screen viewer.
    PHOTOS_JSON: escapeHTML(JSON.stringify(projectStills(project).map((s) => ({ src: publicPath(s.src), srcset: responsiveSrcset(s.src), alt: s.alt }))))
  };
  for (const [key, value] of Object.entries(replacements)) html = html.replaceAll(`{{${key}}}`, () => value);
  assertNoPlaceholders(html, `projects/${project.slug}`);
  write(`projects/${project.slug}/index.html`, html);
}

function assertNoPlaceholders(html, page) {
  const left = html.match(/\{\{[A-Z0-9_]+\}\}/g);
  if (left) throw new Error(`Unresolved placeholder(s) in ${page}: ${[...new Set(left)].join(', ')}`);
}


const ASSET_VERSION = Date.now().toString(36);
// The first line marks <html> with .js: the menu button on phones works.
// A project's picture opens into its page and closes back into its card (owner 2026-12-23). The browser asks for it before
// the page is first drawn, which is before site.js runs, so this one small script stands in the head. It only marks the
// picture (.is-opening); the movement is in site.css, "Motion". Browsers without page transitions ignore it.
// Its second line allows page transitions before any stylesheet is here: when Google's font file arrived before site.css, the
// browser found no permission yet and skipped the movement, about every second time (measured 2026-12-23).
// A project has several pictures in the grid: the one that was pressed is the one that moves.
const OPENING = `(()=>{
const R=document.documentElement;R.classList.add('js');
if(!('onpagereveal' in window))return;
if(!matchMedia('(prefers-reduced-motion: reduce)').matches)try{const s=new CSSStyleSheet();s.replaceSync('@view-transition{navigation:auto}');document.adoptedStyleSheets=[s]}catch(e){}
const slug=(u)=>((String(u||'').match(/\\/projects\\/([^\\/?#]+)/)||[])[1]||'');
const seen=(el)=>{if(!el)return null;const r=el.getBoundingClientRect();return r.width&&r.bottom>80&&r.top<innerHeight-20?el:null};
let last='',pressed=null;
const card=(s)=>{if(!s)return null;const all=[...document.querySelectorAll('[data-opens]')].filter((el)=>el.dataset.opens===s);return (all.includes(pressed)&&seen(pressed))||all.map(seen).find(Boolean)||null};
const page=()=>seen(document.querySelector('#opening .gallery-media'));
const clear=()=>document.querySelectorAll('.is-opening').forEach((el)=>el.classList.remove('is-opening'));
const mark=(el,t)=>{clear();if(el)el.classList.add('is-opening');t.ready.catch(()=>{});t.finished.finally(clear).catch(()=>{})};
document.addEventListener('click',(e)=>{const a=e.target.closest&&e.target.closest('a[href]');if(a){last=slug(a.href);pressed=a.querySelector('[data-opens]')}});
addEventListener('pageswap',(e)=>{if(!e.viewTransition)return;const to=e.activation&&e.activation.entry?slug(e.activation.entry.url):last;mark(card(to)||page(),e.viewTransition)});
addEventListener('pagereveal',(e)=>{if(!e.viewTransition)return;const n=window.navigation&&navigation.activation;const from=n&&n.from?slug(n.from.url):last;mark(card(from)||page(),e.viewTransition)});
})();`;
// Pages of this site are fetched when someone points at a link, so they open at once. Only fetched, not run: no visit is counted.
const AHEAD = JSON.stringify({ prefetch: [{ where: { and: [{ href_matches: '/*' }, { not: { href_matches: '/assets/*' } }] }, eagerness: 'moderate' }] });
const ENTERING = `(()=>{const n=performance.getEntriesByType('navigation')[0],t=n?n.type:'';if(window!==top||t==='back_forward'||(t!=='reload'&&document.referrer.startsWith(location.origin+'/')))return;document.documentElement.classList.add('is-entering')})()`;
// KASUN in the letters of the footer. A straight edge fills it from left to right. A mask, not a clipPath: until the font is there a mask hides everything, a clipPath shows a box.
const NAME_FONT = `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bebas+Neue&amp;text=KASUN%C2%A9&amp;display=block">`;
const INTRO = `<div class="intro" aria-hidden="true"><svg viewBox="50 -863 2347 875"><mask id="intro-name" maskUnits="userSpaceOnUse" x="50" y="-863" width="2347" height="875"><text>KASUN</text></mask><g mask="url(#intro-name)"><rect x="50" y="-863" width="2347" height="875"/><rect class="intro-fill" x="50" y="-863" width="2347" height="875"/></g></svg></div>`;
const headAssets = () => `<script>${OPENING}</script>
  <script>${ENTERING}</script>
  ${NAME_FONT}
  <script type="speculationrules">${AHEAD}</script>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Geist:wght@400..500&family=Geist+Mono&display=swap" rel="stylesheet">
  <link rel="icon" href="/favicon.ico" sizes="32x32">
  <link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
  <link rel="apple-touch-icon" href="/assets/apple-touch-icon.png">
  <link rel="stylesheet" href="/assets/css/site.css?v=${ASSET_VERSION}">`;
// The site's main links, in one place. The homepage is the Work page.
const NAV = [['/#work', 'work', 'Work'], ['/services/', 'services', 'Services'], ['/about/', 'about', 'About'], ['/contact/', 'contact', 'Contact']];
// The name: the owner's own SVG when one was uploaded in the Studio panel (site.json `logo`), else the words given.
function logoHTML(site, words) {
  const logo = site && site.logo;
  const good = (src) => /^\/assets\/logo\/[a-z0-9-]+\.svg$/.test(String(src || '')) && fs.existsSync(path.join(ROOT, cleanPath(src)));
  if (!logo || !good(logo.src)) return words;
  return `<img src="${logo.src}" width="${Math.round(Number(logo.width)) || 160}" height="${Math.round(Number(logo.height)) || 32}" alt="Kasun Ranawake">`;
}
const mailLink = (email) => `<a href="mailto:${escapeHTML(email)}">${escapeHTML(email)}</a>`;
// A link on its own line. `back` is for the way back from a project.
const goHTML = (href, text, back = false, attr = '') => `<a class="link${back ? ' link--back' : ''}" href="${href}"${attr}>${escapeHTML(text)}</a>`;
// Small drawings: 3 x 3 places of 4px with 4px between, 20px in all (size and movement after primary.studio, the shapes are our own).
// On the left of a section all six move one place on, about four times a second (site.js). Decoration only.
const DOTS = { heart: '101111010', diamond: '010101010', zig: '110010011', tee: '111010010', up: '010111101', cup: '111100111' };
const dotIcon = (name) => `<svg class="dots" viewBox="0 0 20 20" aria-hidden="true">${[...DOTS[name]].map((on, i) => `<rect${on === '1' ? ' class="on"' : ''} x="${(i % 3) * 8}" y="${Math.floor(i / 3) * 8}" width="4" height="4"/>`).join('')}</svg>`;
// The only header: the name, the menu in the middle, when to expect an answer, and on phones a button.
const headerHTML = (site) => `<a class="skip-link" href="#main">Skip to content</a>
  <header class="bar" data-bar>
    <a class="bar-name" href="/" aria-label="Kasun Ranawake, home">${logoHTML(site, 'Kasun Ranawake')}</a>
    <button class="bar-menu" type="button" aria-expanded="false" aria-controls="menu" data-menu><span data-menu-word>Menu</span><span class="plus" aria-hidden="true"></span></button>
    <nav class="site-nav" id="menu" aria-label="Main navigation">${NAV.map(([href, key, label]) => `<a href="${href}" data-nav="${key}">${label}</a>`).join('')}</nav>
    <a class="bar-note label" href="/contact/">${escapeHTML(String(site.replyTime || '').trim().replace(/\.$/, '').replace(/^usually/i, 'Usually replies'))}</a>
  </header>`;
// The moving strip above the footer: what a client can count on. Every line must also be true on Services. The list is repeated until
// half of it is wider than any screen; only the first copy is read by screen readers.
const STRIP = ['One designer, start to finish', 'A fixed quote before we start', 'Two rounds of changes', '50% to start', 'You own the final files', 'Working worldwide', '10+ years in design'];
const stripHTML = () => `<div class="strip" data-drift="60"><div class="strip-track">${Array.from({ length: 6 }, (_, i) => `<ul${i ? ' aria-hidden="true"' : ''}>${STRIP.map((x) => `<li>${escapeHTML(x)}</li>`).join('')}</ul>`).join('')}</div></div>`;
// The only footer (owner's draft): the strip, five short columns and the name as wide as the page.
// The viewBox is the edge of the drawn letters (Bebas Neue, 1000px),
// so they start and end exactly with the header: measure it again after a change of font or word. The font file (NAME_FONT) holds only these six signs.
const footerHTML = (site) => {
  const cta = splitIntro(site.servicesCta);
  return `${stripHTML()}
  <footer class="site-footer" id="site-footer">
    <div class="foot-cols">
      <div><p class="label grey">Kasun Ranawake</p><p>Brand identity designer.</p><p>Logos and brand identities for growing businesses.</p></div>
      <div><p class="label grey">Contact</p><p class="foot-mail">${mailLink(String(site.email || '').trim())}</p><p class="grey">Colombo, <span data-clock>GMT+5:30</span></p></div>
      <div><p class="label grey">Elsewhere</p><ul>${(site.socials || []).filter((s) => s.url).map((s) => `<li><a href="${escapeHTML(s.url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(s.label)}</a></li>`).join('')}</ul></div>
      <div><p class="label grey">Index</p><ul>${NAV.map(([href, , label]) => `<li><a href="${href}">${label}</a></li>`).join('')}</ul></div>
      <div><p class="label grey">Not sure yet?</p><p>${escapeHTML(cta.first)}</p><p class="grey">${escapeHTML(cta.rest)}</p><p>${goHTML('/contact/', 'Send a message')}</p></div>
    </div>
    <svg class="foot-mark" viewBox="41 -710 2657 360" role="img" aria-label="Kasun, copyright"><text>KASUN<tspan x="1981">&copy;</tspan></text></svg>
  </footer>`;
};
// The opening of every page but the homepage and projects: a large sentence and the rest of its introduction.
const splitIntro = (text) => { const m = String(text || '').trim().match(/^(.+?[.!?])\s+(.+)$/s); return m ? { first: m[1], rest: m[2] } : { first: String(text || '').trim(), rest: '' }; };
const sayHTML = (id, words, attr = '') => `<h1 class="hero page-top" id="${id}"${attr}>${escapeHTML(words.filter(Boolean).join(' '))}</h1>`;
// The same with its introduction beside it, on one line with the first words of the title.
const headHTML = (id, title, text) => `<div class="inner page-head"><h1 class="hero" id="${id}">${escapeHTML(title)}</h1>${text ? `<p class="lead">${escapeHTML(text).replace(/\n/g, '<br>')}</p>` : ''}</div>`;
// A section: the large title on the left, with six small drawings under it or nothing, and what belongs to it on the right.
// `name` puts a small name and the drawings on the left instead, and the title above the content.
const dotBox = () => `<div class="dot-box">${Object.keys(DOTS).map(dotIcon).join('')}</div>`;
const sectionHTML = (id, title, body, side = '', name = '') => {
  const h2 = `<h2 class="say" id="${id}">${escapeHTML(title)}</h2>`;
  return `<section class="section${name ? ' section--side' : ''}" aria-labelledby="${id}">
      <div class="section-side">${name ? `<p class="section-name">${escapeHTML(name)}</p>` : h2}${side}</div>
      <div class="section-main">${name ? `
        ${h2}` : ''}
        ${body}
      </div>
    </section>`;
};
// Facts side by side, each with a small label above it.
const factsHTML = (list) => `<dl class="triple">${list.map(([label, text]) => `<div><dt class="label grey">${escapeHTML(label)}</dt><dd>${escapeHTML(text)}</dd></div>`).join('')}</dl>`;
// The one list row: a number or years, then words, then grey text. Without `title` only a number and words.
const rowHTML = (first, text, title = '') => `<li class="row${title ? '' : ' row--text'}"><p class="grey">${escapeHTML(first)}</p>${title ? `<h3 class="lead">${escapeHTML(title)}</h3>` : ''}<p${title ? ' class="grey"' : ''}>${escapeHTML(text)}</p></li>`;
const pairsHTML = (list, label = '', last = '') => `<ul class="pairs"${label ? ` aria-label="${escapeHTML(label)}"` : ''}>${list.map((x) => `<li>${escapeHTML(x)}</li>`).join('')}${last ? `<li>${last}</li>` : ''}</ul>`;
// Every page is dark; there is no light version.
const shell = (html, site) => html
  .replaceAll('{{HEAD_ASSETS}}', () => headAssets())
  .replaceAll('{{HEADER}}', () => INTRO + headerHTML(site))
  .replaceAll('{{FOOTER}}', () => footerHTML(site))
  .replaceAll('{{ASSET_VERSION}}', ASSET_VERSION);

// Share picture (1200x630) for every page but projects, which use their own.
const SHARE_IMAGE = `${BASE_URL}/assets/og/og-image.png`;
// Share image size and description, written next to every og:image (see write()), so link previews
// (LinkedIn, Facebook, WhatsApp, X) know the picture before downloading it and can describe it.
const SHARE_DETAILS = new Map([[SHARE_IMAGE, { w: 1200, h: 630, alt: 'Kasun Ranawake, brand identity designer and art director' }]]);
const withShareDetails = (html) => String(html).replace(/(\n?)([ \t]*)<meta property="og:image" content="([^"]+)">/, (all, nl, indent, url) => {
  const d = SHARE_DETAILS.get(url);
  if (!d) return all;
  return `${all}\n${indent}<meta property="og:image:width" content="${d.w}">\n${indent}<meta property="og:image:height" content="${d.h}">\n${indent}<meta property="og:image:alt" content="${escapeHTML(d.alt)}">`;
}).replace(/([ \t]*)<meta name="twitter:image" content="([^"]+)">/, (all, indent, url) => {
  const d = SHARE_DETAILS.get(url);
  return d ? `${all}\n${indent}<meta name="twitter:image:alt" content="${escapeHTML(d.alt)}">` : all;
});

// Structured data (schema.org JSON-LD). One Person and one WebSite, referenced by @id from every page,
// so search engines connect all pages to the same person. Never add a street address, phone or "Sri Lanka" here (CLAUDE.md).
const PERSON_ID = `${BASE_URL}/#person`;
const WEBSITE_ID = `${BASE_URL}/#website`;
const ldJSON = (value) => JSON.stringify(value).replace(/</g, '\\u003c');
const personNode = (site) => ({
  '@type': 'Person', '@id': PERSON_ID, name: 'Kasun Ranawake', url: `${BASE_URL}/`,
  jobTitle: 'Brand Identity Designer and Art Director',
  ...(site.profile && site.profile.photo ? { image: absoluteURL(site.profile.photo) } : {}),
  ...(site.metaDescription ? { description: String(site.metaDescription) } : {}),
  ...((site.capabilities || []).filter(Boolean).length ? { knowsAbout: site.capabilities.filter(Boolean).map(String) } : {}),
  sameAs: (site.socials || []).map((s) => s.url).filter(Boolean)
});
const websiteNode = () => ({ '@type': 'WebSite', '@id': WEBSITE_ID, url: `${BASE_URL}/`, name: 'Kasun Ranawake', publisher: { '@id': PERSON_ID } });
const breadcrumbs = (items) => ({ '@type': 'BreadcrumbList', itemListElement: items.map(([name, url], i) => ({ '@type': 'ListItem', position: i + 1, name, item: url })) });

// Still images of a project in page order (a film counts as its poster): for the cards, the slideshow and the viewer.
function projectStills(project) {
  const seen = new Set();
  return orderedProjectMedia(project)
    .map((it) => (it.type === 'video' ? (it.poster ? { src: it.poster, alt: it.alt || project.title } : null) : { src: gallerySource(it), alt: it.alt || project.coverAlt || project.title, caption: it.caption }))
    .filter((x) => x && x.src && !seen.has(cleanPath(x.src)) && seen.add(cleanPath(x.src)));
}
const imgTag = (src, alt, sizes, { lazy = true, high = false } = {}) => {
  const dims = imageSize(src);
  const srcset = responsiveSrcset(src);
  return `<img src="${escapeHTML(publicPath(src))}"${srcset ? ` srcset="${escapeHTML(srcset)}"` : ''} sizes="${sizes}" width="${dims.w}" height="${dims.h}" alt="${escapeHTML(alt)}"${high ? ' fetchpriority="high"' : lazy ? ' loading="lazy"' : ''} decoding="async">`;
};
const lineFor = (project) => project.discipline || categoryLabel(project.category);
const fieldFor = (project) => String(lineFor(project) || '').split(/\s*[·•]\s*/).filter(Boolean).join(', ');
// ---------- The project grid ----------
// Every project once, newest first, so new work always stands top left (owner). Empty places stay empty. The picture: `first` in
// data/letter.json, else the project's own first one. The panel keeps that name right when pictures are renamed (followLetter).
const LETTER = JSON.parse(read('data/letter.json'));
const gridPictures = (projects, places) => projects.map((project) => {
  const all = projectStills(project), wish = (LETTER[project.slug] || {}).first;
  return { project, still: all.find((s) => wish && cleanPath(s.src) === cleanPath(wish)) || all[0] };
}).filter((tile) => tile.still).slice(0, places);
const TILE_SIZES = '(max-width: 700px) 100vw, (max-width: 1480px) 50vw, 670px';
const tilesHTML = (tiles, paged = false) => `<ul class="tiles${paged ? ' tiles--pages" data-pages="4' : ''}">${tiles.map(({ project, still }) => `
        <li><a class="tile" href="/projects/${escapeHTML(project.slug)}/"><span class="tile-picture"${opensHTML(project)}>${imgTag(still.src, still.alt, TILE_SIZES)}</span><span class="tile-words"><span aria-hidden="true">&rarr;</span> ${escapeHTML(project.title)}<span class="visually-hidden">, ${escapeHTML([fieldFor(project), project.year].filter(Boolean).join(', '))}</span></span></a></li>`).join('')}
      </ul>`;
// The homepage's grid: four projects at a time. From the fifth on, Previous and Next stand under it (site.js). Without JavaScript
// every project simply shows.
const workHTML = (tiles) => (tiles.length <= 4 ? tilesHTML(tiles) : `${tilesHTML(tiles, true)}
      <div class="tiles-nav" role="group" aria-label="More projects">
        <button class="label" type="button" data-go="-1" aria-disabled="true"><span aria-hidden="true">&larr;</span> Previous</button>
        <p class="visually-hidden" role="status"></p>
        <button class="label" type="button" data-go="1">Next <span aria-hidden="true">&rarr;</span></button>
      </div>`);
// The homepage's wide picture: every picture of every project, newest project first, one after the other (site.js). The three
// steps on it are still words: what the work does for a business.
const PROMISES = ['Be recognized', 'Look the same everywhere', 'Work well on every screen'];
const renderStage = (projects) => {
  const slides = projects.flatMap((project) => projectStills(project).map((still) => ({ project, still })));
  return `<div class="stage">${slides.map(({ project, still }, i) => `<a class="stage-picture${i ? '' : ' is-on'}" data-slide href="/projects/${escapeHTML(project.slug)}/" aria-label="${escapeHTML(`${project.title}, view project`)}">${imgTag(still.src, still.alt, '(max-width: 700px) 135vw, (max-width: 1440px) 100vw, 1400px', i ? undefined : { lazy: false, high: true })}</a>`).join('')}<ul class="promises">${PROMISES.map((x) => `<li><span aria-hidden="true">&rarr;</span> ${escapeHTML(x)}</li>`).join('')}</ul></div>`;
};

// ---------- About ----------
const noStop = (s) => String(s || '').trim().replace(/\.$/, '');
// Each principle: its first sentence is the title, the rest stands beside it.
const renderPrinciples = (site) => `<ol>${cleanList(site.principles).map((p) => {
  const [, title, rest] = p.match(/^(.+?)\.\s+(.+)$/s) || [null, noStop(p), ''];
  return `<li class="row row--pair"><h3 class="lead">${escapeHTML(title)}</h3><p class="grey">${escapeHTML(rest)}</p></li>`;
}).join('')}</ol>`;
// Experience, one row for each job as on a CV: the years, the role, and the company with what was done, each on its own line.
// Older entries that only have "Company, Role" in `role` still work.
const renderExperience = (site) => (site.experience || []).map((e) => {
  let company = String(e.company || '').trim();
  let role = String(e.role || '').trim();
  if (!company && role.includes(',')) [company, role] = [role.slice(0, role.indexOf(',')).trim(), role.slice(role.indexOf(',') + 1).trim()];
  const details = cleanList(Array.isArray(e.details) ? e.details : [e.details]);
  return `<li class="row"><p class="grey">${escapeHTML(String(e.period || '').trim())}</p><h3 class="lead">${escapeHTML(noStop(role || company))}</h3><div class="job">${role && company ? `<p>${escapeHTML(company)}</p>` : ''}${details.length ? `<ul class="grey">${details.map((d) => `<li>${escapeHTML(d)}</li>`).join('')}</ul>` : ''}</div></li>`;
}).join('');
// Four figures on About. Each is said elsewhere on the site or can be checked on Upwork.
const FIGURES = [['10+', 'Years in design'], ['1', 'Designer, start to finish'], ['2', 'Rounds of changes in every package'], ['5.0', 'On Upwork']];
const renderFigures = () => `<ul class="figures">${FIGURES.map(([n, text]) => `<li><p class="say">${n}</p><p class="grey">${text}</p></li>`).join('')}</ul>`;

// ---------- Services page (/services/, owner 2026-12-18) ----------
// Packages with "from" prices in US dollars, the process, terms, client words (when there are any) and
// questions. All text comes from data/site.json (editable on the panel's Site text page).
const usd = (n) => `$${Number(n).toLocaleString('en-US')}`;
const cleanList = (list) => (Array.isArray(list) ? list : []).map((s) => String(s || '').trim()).filter(Boolean);
const slugOf = (s) => String(s).toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function servicesData(site) {
  const packages = (Array.isArray(site.packages) ? site.packages : [])
    .filter((p) => p && String(p.name || '').trim() && Number(p.price) > 0)
    .map((p) => ({ name: String(p.name).trim(), price: Math.round(Number(p.price)), time: String(p.time || '').trim(), summary: String(p.summary || '').trim(), bestFor: String(p.bestFor || '').trim(), includes: cleanList(p.includes), featured: p.featured === true }));
  const faq = (Array.isArray(site.faq) ? site.faq : []).filter((f) => f && String(f.q || '').trim() && String(f.a || '').trim()).map((f) => ({ q: String(f.q).trim(), a: String(f.a).trim() }));
  const testimonials = (Array.isArray(site.testimonials) ? site.testimonials : []).filter((t) => t && String(t.quote || '').trim() && String(t.name || '').trim())
    .map((t) => ({ quote: String(t.quote).trim(), short: String(t.short || '').trim(), name: String(t.name).trim(), detail: String(t.detail || '').trim(), project: String(t.project || '').trim() }));
  return { packages, faq, testimonials, process: cleanList(site.process), terms: cleanList(site.terms) };
}
// Client reviews as cards that move slowly to the left, the same on the homepage and Services. "short" is a sentence copied word for word
// from the review; anything that isn't in the review is ignored. New reviews join by themselves. The list is repeated so the row never
// ends; only the first copy is read by screen readers and shown with reduced motion.
const praiseText = (t) => (t.short && t.quote.includes(t.short) ? t.short : t.quote);
const initials = (name) => String(name).trim().split(/\s+/).map((w) => w[0]).filter((c, i, all) => i === 0 || i === all.length - 1).join('');
const reviewCard = (t) => `<li><figure class="review"><blockquote class="lead"><p>&ldquo;${escapeHTML(praiseText(t))}&rdquo;</p></blockquote><figcaption><span class="review-mark" aria-hidden="true">${escapeHTML(initials(t.name))}</span><span>${escapeHTML(t.name)}${t.detail ? `<br><span class="grey">${escapeHTML(t.detail)}</span>` : ''}</span></figcaption></figure></li>`;
const renderReviews = (site, list) => {
  if (!list.length) return '';
  const half = Math.max(1, Math.ceil(6 / list.length));   // half of the row is always wider than the page
  return `<section class="section reviews" aria-labelledby="reviews-title">
      <div class="reviews-top"><h2 id="reviews-title">Reviews</h2>${(site.socials || []).some((s) => /upwork/i.test(String(s.label))) ? '<p class="label grey">5.0 on Upwork</p>' : ''}</div>
      <div class="reviews-window" data-drift="30"><div class="reviews-track">${Array.from({ length: half * 2 }, (_, i) => `<ul${i ? ' aria-hidden="true"' : ''}>${list.map(reviewCard).join('')}</ul>`).join('')}</div></div>
    </section>`;
};
// The packages side by side: price, name, for whom, what is in it. Each panel is higher than the one before; the recommended one has a stripe in the accent colour on top.
const renderPackages = (data) => `<div class="plans">${data.packages.map((p) => `
        <article class="plan${p.featured ? ' plan--main' : ''}" id="${slugOf(p.name)}">
          <p class="label">${p.featured ? 'Recommended' : 'From'}</p>
          <p class="say">${escapeHTML(usd(p.price))}</p>
          <h3 class="lead">${escapeHTML(p.name)}</h3>
          <p class="grey">${escapeHTML(p.bestFor || p.summary)} Takes ${escapeHTML(p.time)}.</p>
          <ul class="plan-list" aria-label="Included">${p.includes.map((x) => `<li>${escapeHTML(x)}</li>`).join('')}</ul>
          <a class="btn btn--line" href="/contact/?package=${encodeURIComponent(p.name)}" aria-label="Start a project: ${escapeHTML(p.name)}">Start a project</a>
        </article>`).join('')}
      </div>`;

// ---------- Services page (/services/) ----------
function buildServicesPage(site, personLD, projects) {
  const esc = escapeHTML;
  const data = servicesData(site);
  if (!data.packages.length) throw new Error('data/site.json: the Services page needs at least one package with a name and a price.');
  const pageURL = `${BASE_URL}/services/`;
  const lowest = Math.min(...data.packages.map((p) => p.price));
  const title = 'Brand Identity & Logo Design Services | Kasun Ranawake';
  const description = `Brand identity and logo design packages for businesses worldwide, from ${usd(lowest)}. Clear scope, two rounds of changes, by Kasun Ranawake.`;
  const jsonLD = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'WebPage', '@id': `${pageURL}#page`, url: pageURL, name: title, isPartOf: { '@id': WEBSITE_ID }, about: { '@id': `${pageURL}#service` } },
    { '@type': 'Service', '@id': `${pageURL}#service`, name: 'Brand identity and logo design', serviceType: 'Brand identity design',
      provider: { '@id': PERSON_ID }, areaServed: 'Worldwide', url: pageURL,
      hasOfferCatalog: { '@type': 'OfferCatalog', name: 'Packages', itemListElement: data.packages.map((p) => ({
        '@type': 'Offer', name: p.name, ...(p.summary ? { description: p.summary } : {}), url: `${pageURL}#${slugOf(p.name)}`,
        priceCurrency: 'USD', price: String(p.price),
        priceSpecification: { '@type': 'PriceSpecification', priceCurrency: 'USD', minPrice: p.price }
      })) } },
    ...(data.faq.length ? [{ '@type': 'FAQPage', '@id': `${pageURL}#faq`, mainEntity: data.faq.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) }] : []),
    ...personLD['@graph'],
    breadcrumbs([['Home', `${BASE_URL}/`], ['Services', pageURL]])
  ] };
  let html = shell(read('services-template.html'), site);
  const intro = splitIntro(site.servicesIntro), more = splitIntro(intro.rest);
  const fill = {
    TITLE: esc(title), DESCRIPTION: esc(description), OG_IMAGE: SHARE_IMAGE, JSON_LD: ldJSON(jsonLD),
    // The homepage already opens with the headline and the first sentence, so this page opens with the second.
    SERVICES_TOP: headHTML('services-title', more.first || site.servicesHeadline, [more.rest, site.packagesNote].filter(Boolean).join(' ')),
    PACKAGES: `<section class="inner" aria-labelledby="packages-title"><h2 class="visually-hidden" id="packages-title">Packages</h2>${renderPackages(data)}</section>`,
    PROCESS: data.process.length ? sectionHTML('process-title', 'How it works', `<ol>${data.process.map((s, i) => rowHTML(String(i + 1), s)).join('')}</ol>`) : '',
    TERMS: data.terms.length ? sectionHTML('terms-title', 'Good to know', pairsHTML(data.terms)) : '',
    FAQ: data.faq.length ? sectionHTML('faq-title', 'Questions', `<div>${data.faq.map((f) => `<details class="question" name="questions"><summary><h3>${esc(f.q)}</h3><span class="plus" aria-hidden="true"></span></summary><p>${esc(f.a)}</p></details>`).join('')}</div><p>${goHTML('/contact/', 'Ask me something else')}</p>`) : '',
    QUOTES: renderReviews(site, data.testimonials)
  };
  for (const [key, value] of Object.entries(fill)) html = html.replaceAll(`{{${key}}}`, () => value);
  assertNoPlaceholders(html, 'services');
  write('services/index.html', html);
}

// ---------- Contact page (/contact/, owner 2026-12-18: a page instead of the pop-up panel) ----------
// The email address is written split (data-user / data-domain) and joined by site.js, so the page also works
// with Cloudflare's email protection; the visible address is a normal mailto link.
// One answer out of a few. An empty value is sent as no answer, and it is the one chosen at first.
const optionsHTML = (answers) => answers.map(([text, value = text]) => `<option value="${escapeHTML(value)}">${escapeHTML(text)}</option>`).join('');

function buildContactPage(site, personLD) {
  const esc = escapeHTML;
  const data = servicesData(site);
  const email = String(site.email || '').trim();
  const [user, domain] = email.split('@');
  const cta = site.servicesCta || 'Tell me what you need. I\'ll reply with a price.';
  const contactTop = sayHTML('contact-title', [site.replyTime ? `${cta.replace(/\.$/, '')}, ${site.replyTime}` : cta], ' data-form-lead');
  const pageURL = `${BASE_URL}/contact/`;
  const title = 'Contact | Kasun Ranawake, Brand Identity Designer';
  const description = 'Start a brand identity or logo design project with Kasun Ranawake. Tell me about your business and what you need, and I\'ll reply with next steps and a quote.';
  const jsonLD = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'ContactPage', '@id': `${pageURL}#page`, url: pageURL, name: title, isPartOf: { '@id': WEBSITE_ID }, mainEntity: { '@id': PERSON_ID } },
    ...personLD['@graph'],
    breadcrumbs([['Home', `${BASE_URL}/`], ['Contact', pageURL]])
  ] };
  let html = shell(read('contact-template.html'), site);
  const fill = {
    TITLE: esc(title), DESCRIPTION: esc(description), OG_IMAGE: SHARE_IMAGE, JSON_LD: ldJSON(jsonLD),
    EMAIL: esc(email), EMAIL_USER: esc(user || ''), EMAIL_DOMAIN: esc(domain || ''),
    CONTACT_TOP: contactTop,
    PACKAGE_OPTIONS: optionsHTML([['Not sure yet', ''], ...data.packages.map((p) => [p.name])]),
    BUDGET_OPTIONS: optionsHTML([['Not sure yet', ''], ['Under $1,000'], ['$1,000 to $3,000'], ['$3,000 to $6,000'], ['$6,000 or more']]),
    START_OPTIONS: optionsHTML([['Not sure yet', ''], ['As soon as possible'], ['Within a month'], ['In 1 to 3 months'], ['Just exploring']])
  };
  for (const [key, value] of Object.entries(fill)) html = html.replaceAll(`{{${key}}}`, () => value);
  assertNoPlaceholders(html, 'contact');
  write('contact/index.html', html);
}

const projectList = (projects, id, name) => ({ '@type': 'ItemList', '@id': id, name, itemListElement: projects.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: `${BASE_URL}/projects/${p.slug}/`, name: p.title })) });

function assertStylesheetHealthy() {
  const css = read('assets/css/site.css');
  let depth = 0;
  let quote = '';
  let comment = false;
  let escaped = false;

  for (let i = 0; i < css.length; i++) {
    const char = css[i];
    const next = css[i + 1];

    if (comment) {
      if (char === '*' && next === '/') { comment = false; i++; }
      continue;
    }
    if (quote) {
      if (escaped) { escaped = false; continue; }
      if (char === '\\') { escaped = true; continue; }
      if (char === quote) quote = '';
      continue;
    }
    if (char === '/' && next === '*') { comment = true; i++; continue; }
    if (char === '"' || char === "'") { quote = char; continue; }
    if (char === '{') depth++;
    if (char === '}') {
      depth--;
      if (depth < 0) throw new Error('CSS syntax error: unexpected closing brace.');
    }
  }

  if (comment) throw new Error('CSS syntax error: unclosed comment.');
  if (quote) throw new Error('CSS syntax error: unclosed string.');
  if (depth !== 0) throw new Error('CSS syntax error: unclosed CSS block.');
  // Owner rule (CLAUDE.md "Rules for Claude Code"): no important-flags, ever. Fail the build so it can't creep back.
  const important = css.replace(/\/\*[\s\S]*?\*\//g, '').match(/!\s*important/gi);
  if (important) throw new Error(`CSS rule broken: ${important.length} "!important" found in site.css. Change the rule at its source instead (see CLAUDE.md).`);
  if (/^\s*1,400\.\.700&display=swap/m.test(css)) {
    throw new Error('CSS contains a detached font-import fragment.');
  }

  for (const asset of [
    'assets/js/site.js',
    'assets/favicon.svg'
  ]) {
    if (!fs.existsSync(path.join(ROOT, asset))) throw new Error('Missing required site asset: ' + asset);
  }
}

async function main() {
  assertStylesheetHealthy();
  const rawProjects = JSON.parse(read('data/projects.json'));
  if (!Array.isArray(rawProjects)) throw new Error('data/projects.json must be a list of projects.');
  // Resilience for CMS edits: an unfinished project (no cover, empty gallery item, bad slug)
  // is repaired or skipped with a warning instead of failing the whole build, so one
  // incomplete entry can never block every other update from going live.
  const assetExists = (value) => Boolean(value) && fs.existsSync(path.join(ROOT, cleanPath(value)));
  const slugs = new Set();
  const projects = [];
  // Images hidden in the Studio panel (a hidden project's, or single hidden images): the homepage reel
  // also scans assets/, so it is told to leave these out too.
  const withheld = new Set();
  rawProjects.forEach((project, i) => {
    const name = project && (project.title || project.slug) || `entry ${i + 1}`;
    if (!project || !project.slug || !/^[a-z0-9-]+$/.test(project.slug)) { console.warn(`Skipped project "${name}": missing or invalid URL slug.`); return; }
    if (slugs.has(project.slug)) { console.warn(`Skipped project "${name}": duplicate slug "${project.slug}".`); return; }
    // Hidden in the Studio panel: kept in the data and in Drive, left off the site (no page, not on Work, not in the sitemap).
    // In the panel's Trash (`trashed`: date) is treated the same: off the site, files kept for Restore.
    if (project.hidden === true || project.trashed) {
      [project.cover, ...(project.gallery || []).flatMap((item) => [item && gallerySource(item), item && item.poster])].filter(Boolean).forEach((src) => withheld.add(publicPath(src)));
      console.log(`Project "${name}" is ${project.trashed ? 'in the Trash' : 'hidden'}: not built.`);
      return;
    }
    const gallery = (project.gallery || []).filter((item) => {
      // Hidden in the Studio panel: kept in the project's files, left off the site everywhere.
      if (item && item.hidden === true) { withheld.add(publicPath(gallerySource(item))); return false; }
      const source = item && gallerySource(item);
      if (!assetExists(source)) { console.warn(`Project "${name}": skipped a gallery item with no uploaded file.`); return false; }
      if (item.poster && !assetExists(item.poster)) { console.warn(`Project "${name}": removed a missing video poster.`); delete item.poster; }
      return true;
    });
    let cover = project.cover;
    if (!assetExists(cover)) {
      const firstImage = gallery.find((item) => item.type !== 'video');
      if (!firstImage) { console.warn(`Skipped project "${name}": no cover image and no gallery image to use instead.`); return; }
      console.warn(`Project "${name}": no cover image, using its first gallery image.`);
      cover = gallerySource(firstImage);
    }
    slugs.add(project.slug);
    projects.push({ ...project, title: project.title || project.slug, cover, gallery });
  });
  if (projects.length === 0) throw new Error('data/projects.json must contain at least one complete project.');
  // The CMS appends new projects to the end of the data file.
  // Reverse a copy so the newest additions appear first everywhere (Work grid, homepage, next-project links).
  const orderedProjects = projects.slice().reverse();
  const site = JSON.parse(read('data/site.json'));
  const esc = escapeHTML;

  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  // Copy the complete asset directory, including local font files.
  fs.cpSync(path.join(ROOT, 'assets'), path.join(OUT, 'assets'), { recursive: true });

  const personLD = { '@context': 'https://schema.org', '@graph': [personNode(site), websiteNode()] };
  const out = (file, html) => { assertNoPlaceholders(html, file); write(file, html); };
  const services = servicesData(site);

  // Homepage, in the order of the owner's draft (2027-01-01): who, facts, wide picture, one sentence, projects, about, reviews.
  const homeLD = { '@context': 'https://schema.org', '@graph': [personNode(site), websiteNode(),
    projectList(orderedProjects, `${BASE_URL}/#work`, 'Work')] };
  const home = shell(read('index.html'), site)
    .replaceAll('{{HOMEPAGE_DESCRIPTION}}', () => esc(site.metaDescription || 'Brand identity projects by Kasun Ranawake, a brand identity designer with 10+ years in design.'))
    .replaceAll('{{HOMEPAGE_IMAGE}}', SHARE_IMAGE)
    .replace('{{PERSON_SCHEMA}}', () => ldJSON(homeLD))
    .replace('{{STAGE}}', () => renderStage(orderedProjects))
    .replace('{{FACTS}}', () => factsHTML([['Experience', '10+ years in design'], ['Focus', 'Logos and brand identities'], ['Work', 'Remote, worldwide']]))
    .replace('{{PROJECTS}}', () => workHTML(gridPictures(orderedProjects, Infinity)))
    .replace('{{QUOTES}}', () => renderReviews(site, services.testimonials))
    .replace('{{WHO}}', () => sectionHTML('who-title', 'You talk to the person doing the design.', `<p class="grey who-text">${esc((site.profile || {}).intro || '')}</p>
        ${pairsHTML(cleanList(site.capabilities).map(noStop), 'What I do', goHTML('/services/', 'See all packages and prices'))}`, dotBox(), 'About'));
  out('index.html', home);

  const photo = (site.profile || {}).photo;
  const aboutIntro = splitIntro(site.aboutIntro);
  const aboutPage = shell(read('about-template.html'), site)
    .replace('{{ABOUT_TOP}}', () => headHTML('about-title', site.aboutHeadline || 'I\'m Kasun Ranawake, a brand identity designer.', aboutIntro.first))
    .replace('{{WHO}}', () => `<section class="inner who" aria-label="Kasun Ranawake">${photo ? `<img src="${esc(photo)}" width="${imageSize(photo).w}" height="${imageSize(photo).h}" alt="Kasun Ranawake" decoding="async">` : ''}<div><p class="say">${esc(aboutIntro.rest)}</p>${renderFigures()}</div></section>`)
    .replace('{{PRINCIPLES}}', () => sectionHTML('approach-title', site.aboutApproach || 'How I work', renderPrinciples(site), dotBox()))
    .replace('{{EXPERIENCE}}', () => sectionHTML('experience-title', 'Experience', `<ol>${renderExperience(site)}</ol>`))
    .replaceAll('{{OG_IMAGE}}', SHARE_IMAGE)
    .replace('{{JSON_LD}}', () => ldJSON({ '@context': 'https://schema.org', '@graph': [
      { '@type': 'ProfilePage', '@id': `${BASE_URL}/about/#page`, url: `${BASE_URL}/about/`, name: 'About Kasun Ranawake',
        isPartOf: { '@id': WEBSITE_ID }, mainEntity: { '@id': PERSON_ID } },
      personNode(site), websiteNode(),
      breadcrumbs([['Home', `${BASE_URL}/`], ['About', `${BASE_URL}/about/`]])
    ] }));
  out('about/index.html', aboutPage);
  buildServicesPage(site, personLD, orderedProjects);
  buildContactPage(site, personLD);

  const layout = shell(read('layout.html'), site);
  out('404.html', layout
    .replaceAll('{{TITLE}}', 'Page not found | Kasun Ranawake').replaceAll('{{DESCRIPTION}}', 'This page could not be found.')
    .replaceAll('{{CANONICAL}}', `${BASE_URL}/`).replaceAll('{{OG_IMAGE}}', SHARE_IMAGE)
    .replace('{{ROBOTS}}', '<meta name="robots" content="noindex">')
    // A missing page has no canonical address and no structured data.
    .replace(/\n\s*<link rel="canonical"[^>]*>/, '')
    .replace(/\n\s*<script type="application\/ld\+json">\{\{JSON_LD\}\}<\/script>/, '')
    .replace('{{MAIN}}', () => `    ${sayHTML('nf-title', ['This page doesn\'t exist.', 'The address may have changed.'])}
    <p class="page-lead">${goHTML('/#work', 'See my work')}</p>`));

  const projectTemplate = shell(read('project-template.html'), site);
  // Previous/next links follow the Work page order (newest first) and wrap around.
  orderedProjects.forEach((project, index) => buildProjectPage(project, index, orderedProjects, site, projectTemplate));

  // Old addresses from earlier versions of the site, sent somewhere real (the #services section no longer exists).
  // /approach/ was reported as a 404 by Google Search Console (2026-12-15).
  // The homepage is the Work page since 2027-01-01, so /work/ and /projects/ go there.
  // /services/ is a real page since 2026-12-18 (it used to send people to /about/).
  write('_redirects', '/approach/ /about/ 301\n/work/ / 301\n/projects/ / 301\n/brand-check/ /services/ 301\n');
  // The Cloudflare *.pages.dev addresses (production and branch previews) serve full copies of the site;
  // tell search engines not to index them, so only brandsbykasun.com is indexed. The real domain is unaffected.
  // HSTS (2026-12-15): browsers always use https for this domain and its subdomains for a year.
  // Content-Security-Policy (2026-12-15): only the site's own files, Google Fonts, and Cloudflare's
  // Web Analytics beacon may load; inline scripts only by fingerprint; no plugins, no framing by
  // other sites. Cloudflare adds two scripts itself (email-decode on this domain, the analytics
  // beacon on static.cloudflareinsights.com, which reports to /cdn-cgi/rum on this domain).
  const csp = [
    "default-src 'self'",
    `script-src 'self' ${[...inlineScriptHashes].sort().join(' ')} https://static.cloudflareinsights.com`.replace(/\s+/g, ' '),
    "style-src 'self' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data:",
    "media-src 'self'",
    "connect-src 'self' https://cloudflareinsights.com https://admin.brandsbykasun.com",
    "frame-ancestors 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    'upgrade-insecure-requests',
  ].join('; ');
  // An uploaded logo gets its own rules: it may use its own styles, can run nothing, and its name changes with its content.
  write('_headers', '/*\n  Strict-Transport-Security: max-age=31536000; includeSubDomains\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  X-Frame-Options: SAMEORIGIN\n  Permissions-Policy: camera=(), microphone=(), geolocation=()\n  Content-Security-Policy: ' + csp + '\n\nhttps://:project.pages.dev/*\n  X-Robots-Tag: noindex\n\nhttps://:version.:project.pages.dev/*\n  X-Robots-Tag: noindex\n\n/assets/logo/*\n  ! Content-Security-Policy\n  Content-Security-Policy: default-src \'none\'; style-src \'unsafe-inline\'; sandbox\n  Cache-Control: public, max-age=31536000, immutable\n');
  const urls = [`${BASE_URL}/`, `${BASE_URL}/services/`, `${BASE_URL}/about/`, `${BASE_URL}/contact/`, ...projects.map((project) => `${BASE_URL}/projects/${project.slug}/`)];
  // Image sitemap: each project page lists its still images (hero first), so the work can be found in Google Images.
  const pageImages = {};
  orderedProjects.forEach((project) => {
    const stills = orderedProjectMedia(project).map((item) => (item.type === 'video' ? item.poster : gallerySource(item)))
      .filter((src) => src && /\.(avif|webp|png|jpe?g)$/i.test(String(src)));
    pageImages[`${BASE_URL}/projects/${project.slug}/`] = [...new Set(stills.map((src) => absoluteURL(src)))];
  });
  const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  write('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${urls.map((url) => `  <url><loc>${xmlEsc(url)}</loc>${(pageImages[url] || []).map((img) => `<image:image><image:loc>${xmlEsc(img)}</image:loc></image:image>`).join('')}</url>`).join('\n')}\n</urlset>\n`);
  // /cdn-cgi/ holds Cloudflare's own links (email protection); they aren't pages, so Google is told to skip them.
  write('robots.txt', `User-agent: *\nAllow: /\nDisallow: /cdn-cgi/\n\nSitemap: ${BASE_URL}/sitemap.xml\n`);
  // Browsers and search engines still request /favicon.ico at the site root.
  if (fs.existsSync(path.join(ROOT, 'assets', 'favicon.ico'))) fs.copyFileSync(path.join(ROOT, 'assets', 'favicon.ico'), path.join(OUT, 'favicon.ico'));
  console.log(`Built homepage, about page and ${projects.length} project pages into dist/`);
}

main().catch((err) => { console.error(err); process.exit(1); });
