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

// Who it was for, the year and the scope, in grey under the text of a project. The client's name links to their site when one is
// set in the Studio panel.
function renderFacts(project) {
  const url = clientURL(project);
  const name = escapeHTML(String(project.client || '').trim());
  const who = url ? `<a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer">${name}</a>` : name;
  const scope = String(project.scope || '').split(/\s*[·•]\s*/).map((item) => item.trim()).filter(Boolean)
    .map((item, i) => escapeHTML(i ? lowerFirst(item) : item)).join(', ');
  const lines = [[who, project.year && escapeHTML(project.year)].filter(Boolean).join(', '), scope].filter(Boolean);
  return lines.length ? `<p class="grey">${lines.join('<br>')}</p>` : '';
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

// Every picture of a project has the same size, in the two right columns of three (owner 2026-12-28). site.js fetches ahead with the same sizes.
const PIECE_SIZES = '(max-width: 700px) 100vw, 66vw';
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
  return `<figure class="gallery-item ${layout}"><div class="gallery-media"><img src="${escapeHTML(src)}"${imageSrcset} sizes="${PIECE_SIZES}" width="${dimensions.w}" height="${dimensions.h}" alt="${escapeHTML(item.alt || project.title)}" loading="lazy" decoding="async"></div>${caption}</figure>`;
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
  return items.map((item, i) => openable(renderMediaItem(item, i, project), item)).join('\n');
}
// The text of a project: what it is, then the idea (one paragraph per blank line).
function projectText(project) {
  return [project.overview || project.summary, ...String(project.idea || '').split(/\n\s*\n/)].map((p) => String(p || '').trim()).filter(Boolean)
    .map((p) => `<p>${escapeHTML(p)}</p>`).join('\n          ');
}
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
      return mark(`<figure class="gallery-item wide"><div class="gallery-media"><img src="${escapeHTML(publicPath(project.cover))}"${srcset ? ` srcset="${escapeHTML(srcset)}"` : ''} sizes="${PIECE_SIZES}" width="${dims.w}" height="${dims.h}" alt="${escapeHTML(item.alt)}" ${hero ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async"></div></figure>`);
    }
    const html = renderGalleryItem(item, i, project);
    return hero ? opening(html.replace('loading="lazy"', 'fetchpriority="high"')) : html;
}

// "More work" at the end of a project page: three pictures of the other projects, in the same grid as the homepage, starting with
// the next project. Left out while there is only one project.
function renderMoreWork(projects, index) {
  const others = [...projects.slice(index + 1), ...projects.slice(0, index)];
  const tiles = gridPictures(others).slice(0, 3);
  return tiles.length ? `<section class="section section--wide" aria-labelledby="more-title">
      <h2 class="title" id="more-title">More work</h2>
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
  const replacements = {
    SEO_TITLE: escapeHTML(title),
    SEO_DESCRIPTION: escapeHTML(description),
    CANONICAL: pageURL,
    ABSOLUTE_COVER: shareImage,
    JSON_LD: ldJSON(jsonLD),
    PROJECT_TITLE: escapeHTML(project.title),
    PROJECT_TEXT: projectText(project),
    FACTS: renderFacts(project),
    GALLERY: renderProjectMedia(project),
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
// Redesign 2026-12-18 (owner: "like Apple, Figma, Notion and Airbnb designers built it"): one typeface, Inter.
// A project's picture opens into its page and closes back into its card (owner 2026-12-23). The browser asks for it before
// the page is first drawn, which is before site.js runs, so this one small script stands in the head. It only marks the
// picture (.is-opening); the movement is in site.css, "Motion". Browsers without page transitions ignore it.
// Its second line allows page transitions before any stylesheet is here: when Google's font file arrived before site.css, the
// browser found no permission yet and skipped the movement, about every second time (measured 2026-12-23).
// A project has several pictures in the grid: the one that was pressed is the one that moves.
const OPENING = `(()=>{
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
const headAssets = () => `<script>${OPENING}</script>
  <script type="speculationrules">${AHEAD}</script>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:opsz,wght@14..32,400..500&display=swap" rel="stylesheet">
  <link rel="icon" href="/favicon.ico" sizes="32x32">
  <link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
  <link rel="apple-touch-icon" href="/assets/apple-touch-icon.png">
  <link rel="stylesheet" href="/assets/css/site.css?v=${ASSET_VERSION}">`;
// The site's main links, in one place. The homepage is the Work page.
const NAV = [['/', 'work', 'Work'], ['/services/', 'services', 'Services'], ['/about/', 'about', 'About'], ['/contact/', 'contact', 'Contact']];
// The name, top left: the owner's own SVG when one was uploaded in the Studio panel (site.json `logo`), else the name as text.
function logoHTML(site) {
  const logo = site && site.logo;
  const good = (src) => /^\/assets\/logo\/[a-z0-9-]+\.svg$/.test(String(src || '')) && fs.existsSync(path.join(ROOT, cleanPath(src)));
  if (!logo || !good(logo.src)) return 'Kasun Ranawake';
  return `<img src="${logo.src}" width="${Math.round(Number(logo.width)) || 160}" height="${Math.round(Number(logo.height)) || 32}" alt="Kasun Ranawake">`;
}
const mailLink = (email) => `<a href="mailto:${escapeHTML(email)}">${escapeHTML(email)}</a>`;
// The only header: name and profession, the menu, the email address, on the three columns of the grid.
const headerHTML = (site) => `<a class="skip-link" href="#main">Skip to content</a>
  <header class="site-header grid">
    <div><a class="site-name" href="/">${logoHTML(site)}</a><p>Brand identity designer<br>and art director</p></div>
    <nav class="site-nav" aria-label="Main navigation">${NAV.map(([href, key, label]) => `<a href="${href}" data-nav="${key}">${label}</a>`).join('')}</nav>
    <p class="site-mail">${mailLink(String(site.email || '').trim())}</p>
  </header>`;
// The only footer, on the same three columns.
const footerHTML = (site) => `<footer class="site-footer" id="site-footer">
    <div class="grid">
      <p>${mailLink(String(site.email || '').trim())}</p>
      <ul>${(site.socials || []).filter((s) => s.url).map((s) => `<li><a href="${escapeHTML(s.url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(s.label)}</a></li>`).join('')}</ul>
      <p class="foot-end">&copy; <span data-year>${new Date().getFullYear()}</span> Kasun Ranawake<br>Colombo, <span data-clock>GMT+5:30</span></p>
    </div>
  </footer>`;
// The large words that open a page: the headline in black and the first sentence of its introduction in grey. What is left of the
// introduction stands under it in reading size.
const sayHTML = (id, headline, text = '', attr = '') => {
  const [, first, rest] = String(text).trim().match(/^(.+?[.!?])\s+(.+)$/s) || [null, String(text).trim(), ''];
  return `<div class="say"${attr}><h1 id="${id}">${escapeHTML(headline)}</h1>${first ? ` <p>${escapeHTML(first)}</p>` : ''}</div>${rest ? `
        <p class="lead">${escapeHTML(rest).replace(/\n/g, '<br>')}</p>` : ''}`;
};
// A section: its title in the first column, its content in the other two.
const sectionHTML = (id, title, body, aside = '') => `<section class="section grid" aria-labelledby="${id}">
      <div class="side"><h2 class="title" id="${id}">${escapeHTML(title)}</h2>${aside}</div>
      <div class="main">${body}</div>
    </section>`;
// The one list: a thin line above every entry, and up to two parts that stand on the grid's second and third column.
const rowHTML = (first, second = '', kind = '') => `<li class="row${kind ? ` row--${kind}` : ''}">${first}${second}</li>`;
// The website is white, with no dark version (owner 2026-12-23).
const shell = (html, site) => html
  .replaceAll('{{HEAD_ASSETS}}', () => headAssets())
  .replaceAll('{{HEADER}}', () => headerHTML(site))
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
// ---------- The project grid (owner's picture, 2027-01-01) ----------
// Three pictures in a row, close together, each with the project's name, what the picture shows and a plus. Every project gives three,
// so the rows are always full, however many projects there are. The projects take turns, newest first.
// Which three: `first`, `second` and `third` in data/letter.json, else the project's pictures in order. The panel keeps those
// names right when pictures are renamed (followLetter); new projects need nothing.
const LETTER = JSON.parse(read('data/letter.json'));
const EACH = 3;
function gridPictures(projects) {
  const rows = projects.map((project) => {
    const all = projectStills(project), chosen = LETTER[project.slug] || {};
    const picked = ['first', 'second', 'third'].map((k) => all.find((s) => chosen[k] && cleanPath(s.src) === cleanPath(chosen[k]))).filter(Boolean);
    return [...picked, ...all.filter((s) => !picked.includes(s))].map((still) => ({ project, still }));
  });
  const tiles = [];
  const most = Math.max(0, ...rows.map((r) => r.length));
  const wanted = projects.length * EACH;
  // A project with fewer pictures is made up for by the others. With a multiple of three projects each round starts one further,
  // so a project isn't three times in the same column.
  for (let n = 0; n < most && tiles.length < wanted; n++) {
    const turn = rows.length % 3 === 0 ? n % rows.length : 0;
    for (const row of [...rows.slice(turn), ...rows.slice(0, turn)]) if (row[n] && tiles.length < wanted) tiles.push(row[n]);
  }
  return tiles.length > EACH ? tiles.slice(0, tiles.length - (tiles.length % EACH)) : tiles;
}
const TILE_SIZES = '(max-width: 700px) 50vw, 33vw';
const tilesHTML = (tiles, high = 0) => `<ul class="tiles">${tiles.map(({ project, still }, i) => {
  const what = still.caption ? lowerFirst(still.caption) : fieldFor(project).split(', ').map(lowerFirst).join(', ');
  return `
        <li><a class="tile" href="/projects/${escapeHTML(project.slug)}/"><span class="tile-picture"${opensHTML(project)}>${imgTag(still.src, still.alt, TILE_SIZES, i < high ? { lazy: false, high: i === 0 } : undefined)}</span><span class="tile-name"><span><strong>${escapeHTML(project.title)}</strong>${what ? `, ${escapeHTML(what)}` : ''}</span><span class="tile-plus" aria-hidden="true"></span></span></a></li>`;
}).join('')}
      </ul>`;

// ---------- About ----------
const noStop = (s) => String(s || '').trim().replace(/\.$/, '');
const strong = (s) => `<h3>${escapeHTML(s)}</h3>`;
const grey = (s) => (s ? `<p class="grey">${escapeHTML(s)}</p>` : '');
// A principle's first sentence is its title, the rest stands beside it.
const renderPrinciples = (site) => cleanList(site.principles).map((p) => {
  const [, title, rest] = p.match(/^(.+?)\.\s+(.+)$/s) || [null, noStop(p), ''];
  return rowHTML(strong(title), grey(rest));
}).join('');
// Experience: the years, then where and what. Older entries that only have "Company, Role" in `role` still work.
const renderExperience = (site) => (site.experience || []).map((e) => {
  let company = String(e.company || '').trim();
  let role = String(e.role || '').trim();
  if (!company && role.includes(',')) [company, role] = [role.slice(0, role.indexOf(',')).trim(), role.slice(role.indexOf(',') + 1).trim()];
  const details = cleanList(Array.isArray(e.details) ? e.details : [e.details]).join(' ');
  return rowHTML(`<p class="grey">${escapeHTML(String(e.period || '').trim())}</p>`, `<div>${strong(noStop(company))}${grey([role && `${noStop(role)}.`, details].filter(Boolean).join(' '))}</div>`);
}).join('');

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
// Client reviews, one design on the homepage and Services: black boxes, three to a row. "short" is a sentence copied word for word
// from the review; anything that isn't in the review is ignored.
const praiseText = (t) => (t.short && t.quote.includes(t.short) ? t.short : t.quote);
const renderReviews = (site, data) => (data.testimonials.length ? `<section class="section section--wide" aria-labelledby="reviews-title">
      <div class="side"><h2 class="title" id="reviews-title">Reviews</h2>${(site.socials || []).some((s) => /upwork/i.test(String(s.label))) ? '<p class="grey">5.0 on Upwork</p>' : ''}</div>
      <div class="three">${data.testimonials.map((t) => `
        <figure class="review">
          <blockquote class="large"><p>&ldquo;${escapeHTML(praiseText(t))}&rdquo;</p></blockquote>
          <figcaption><strong>${escapeHTML(t.name)}</strong>${t.detail ? `<br>${escapeHTML(t.detail)}` : ''}</figcaption>
        </figure>`).join('')}
      </div>
    </section>` : '');
// Homepage: each package on one line.
const renderPackageRows = (data) => `<ul>${data.packages.map((p) => rowHTML(`<h3 class="large"><a href="/services/#${slugOf(p.name)}">${escapeHTML(p.name)}</a></h3>`, `<p class="ends"><span class="grey">${escapeHTML(p.time)}</span><span>From ${escapeHTML(usd(p.price))}</span></p>`)).join('')}</ul>`;
const renderPackages = (data) => data.packages.map((p) => `
        <article class="package" id="${slugOf(p.name)}" aria-labelledby="package-${slugOf(p.name)}">
          <div><h3 class="large" id="package-${slugOf(p.name)}">${escapeHTML(p.name)}</h3>${grey(p.bestFor || p.summary)}</div>
          <div><p class="grey">From</p><p class="title">${escapeHTML(usd(p.price))}</p></div>
          <p>${escapeHTML(p.time)}${p.featured ? ' <span class="mark">Recommended</span>' : ''}</p>
          <ul aria-label="Included">${p.includes.map((x) => `<li>${escapeHTML(x)}</li>`).join('')}</ul>
          <p><a class="link" href="/contact/?package=${encodeURIComponent(p.name)}" aria-label="Start a project: ${escapeHTML(p.name)}">Start a project</a></p>
        </article>`).join('');

// ---------- Services page (/services/) ----------
function buildServicesPage(site, personLD) {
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
  const list = (rows) => `<ul>${rows.join('')}</ul>`;
  const fill = {
    TITLE: esc(title), DESCRIPTION: esc(description), OG_IMAGE: SHARE_IMAGE, JSON_LD: ldJSON(jsonLD),
    SERVICES_TOP: sayHTML('services-title', site.servicesHeadline || 'Brand identity and logo design.', site.servicesIntro),
    PACKAGES: renderPackages(data), PACKAGES_NOTE: esc(site.packagesNote || ''),
    PROCESS: data.process.length ? sectionHTML('process-title', 'How it works', `<ol>${data.process.map((s, i) => rowHTML(`<span>${i + 1}</span>`, `<p class="large">${esc(s)}</p>`, 'number')).join('')}</ol>`) : '',
    TERMS: data.terms.length ? sectionHTML('terms-title', 'Good to know', list(data.terms.map((s) => rowHTML(`<p>${esc(s)}</p>`, '', 'whole')))) : '',
    FAQ: data.faq.length ? sectionHTML('faq-title', 'Questions', list(data.faq.map((f) => rowHTML(strong(f.q), grey(f.a)))), '<p><a class="link" href="/contact/">Ask me something else</a></p>') : '',
    QUOTES: renderReviews(site, data)
  };
  for (const [key, value] of Object.entries(fill)) html = html.replaceAll(`{{${key}}}`, () => value);
  assertNoPlaceholders(html, 'services');
  write('services/index.html', html);
}

// ---------- Contact page (/contact/, owner 2026-12-18: a page instead of the pop-up panel) ----------
// The email address is written split (data-user / data-domain) and joined by site.js, so the page also works
// with Cloudflare's email protection; the visible address is a normal mailto link.
// One answer out of a few, as buttons (styles: .pick). An empty value is sent as no answer.
const picksHTML = (name, answers) => answers.map(([text, value = text]) => `<label class="pick"><input type="radio" name="${name}" value="${escapeHTML(value)}"><span>${escapeHTML(text)}</span></label>`).join('');

function buildContactPage(site, personLD) {
  const esc = escapeHTML;
  const data = servicesData(site);
  const email = String(site.email || '').trim();
  const [user, domain] = email.split('@');
  const cta = site.servicesCta || 'Tell me what you need. I\'ll reply with a price.';
  // The first sentence is the headline, the rest goes on in grey.
  const [, ask, answer] = (site.replyTime ? `${cta.replace(/\.$/, '')}, ${site.replyTime}` : cta).match(/^(.+?[.!?])\s+(.+)$/s) || [null, cta, ''];
  const contactTop = `<div class="say" data-form-lead><h1 id="contact-title">${esc(ask)}</h1>${answer ? ` <p>${esc(answer)}</p>` : ''}</div>`;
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
    PACKAGE_PICKS: picksHTML('package', [...data.packages.map((p) => [p.name]), ['Not sure yet', '']]),
    BUDGET_PICKS: picksHTML('budget', [['Under $1,000'], ['$1,000 to $3,000'], ['$3,000 to $6,000'], ['$6,000 or more'], ['Not sure yet', '']]),
    START_PICKS: picksHTML('timeline', [['As soon as possible'], ['Within a month'], ['In 1 to 3 months'], ['Just exploring']])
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

  // Homepage: what I do in one sentence, the project grid, the packages on one line each, the reviews.
  const homeLD = { '@context': 'https://schema.org', '@graph': [personNode(site), websiteNode(),
    projectList(orderedProjects, `${BASE_URL}/#work`, 'Work')] };
  const home = shell(read('index.html'), site)
    .replaceAll('{{HOMEPAGE_DESCRIPTION}}', () => esc(site.metaDescription || 'Brand identity projects by Kasun Ranawake, a brand identity designer with 12 years in design.'))
    .replaceAll('{{HOMEPAGE_IMAGE}}', SHARE_IMAGE)
    .replace('{{PERSON_SCHEMA}}', () => ldJSON(homeLD))
    .replace('{{WHO}}', () => esc((site.profile || {}).intro || 'You talk to the person doing the design.'))
    .replace('{{PROJECTS}}', () => tilesHTML(gridPictures(orderedProjects), EACH))
    .replace('{{PACKAGES}}', () => sectionHTML('services-title', 'Services', renderPackageRows(services), '<p><a class="link" href="/services/">What you get</a></p>'))
    .replace('{{QUOTES}}', () => renderReviews(site, services));
  out('index.html', home);

  const photo = (site.profile || {}).photo;
  const aboutPage = shell(read('about-template.html'), site)
    .replace('{{ABOUT_TOP}}', () => sayHTML('about-title', site.aboutHeadline || 'I\'m Kasun Ranawake, a brand identity designer.', site.aboutIntro))
    .replace('{{PHOTO}}', () => (photo ? `<figure class="photo"><img src="${esc(photo)}" width="${imageSize(photo).w}" height="${imageSize(photo).h}" alt="Kasun Ranawake" decoding="async"></figure>` : ''))
    .replace('{{PRINCIPLES}}', () => sectionHTML('approach-title', 'How I work', `<ul>${renderPrinciples(site)}</ul>`, grey(site.aboutApproach)))
    .replace('{{CAPABILITIES}}', () => sectionHTML('disciplines-title', 'What I do', `<ul>${cleanList(site.capabilities).map((x) => rowHTML(strong(noStop(x)), '', 'whole')).join('')}</ul>`))
    .replace('{{EXPERIENCE}}', () => sectionHTML('experience-title', 'Experience', `<ol>${renderExperience(site)}</ol>`))
    .replaceAll('{{OG_IMAGE}}', SHARE_IMAGE)
    .replace('{{JSON_LD}}', () => ldJSON({ '@context': 'https://schema.org', '@graph': [
      { '@type': 'ProfilePage', '@id': `${BASE_URL}/about/#page`, url: `${BASE_URL}/about/`, name: 'About Kasun Ranawake',
        isPartOf: { '@id': WEBSITE_ID }, mainEntity: { '@id': PERSON_ID } },
      personNode(site), websiteNode(),
      breadcrumbs([['Home', `${BASE_URL}/`], ['About', `${BASE_URL}/about/`]])
    ] }));
  out('about/index.html', aboutPage);
  buildServicesPage(site, personLD);
  buildContactPage(site, personLD);

  const layout = shell(read('layout.html'), site);
  out('404.html', layout
    .replaceAll('{{TITLE}}', 'Page not found | Kasun Ranawake').replaceAll('{{DESCRIPTION}}', 'This page could not be found.')
    .replaceAll('{{CANONICAL}}', `${BASE_URL}/`).replaceAll('{{OG_IMAGE}}', SHARE_IMAGE)
    .replace('{{ROBOTS}}', '<meta name="robots" content="noindex">')
    // A missing page has no canonical address and no structured data.
    .replace(/\n\s*<link rel="canonical"[^>]*>/, '')
    .replace(/\n\s*<script type="application\/ld\+json">\{\{JSON_LD\}\}<\/script>/, '')
    .replace('{{MAIN}}', () => `    <section class="section grid" aria-labelledby="nf-title">
      <p class="title">404</p>
      <div class="main">
        ${sayHTML('nf-title', 'This page doesn\'t exist.', 'The address may have changed.')}
        <p class="lead"><a class="link" href="/">See my work</a></p>
      </div>
    </section>`));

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
