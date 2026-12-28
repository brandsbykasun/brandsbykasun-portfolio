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
    // The current page is marked here, not by script, so the line under it is there from the first moment and can
    // slide from page to page.
    const key = (file.match(/^(work|projects|services|about|contact)\//) || [])[1];
    if (key) content = content.replaceAll(`data-nav="${key === 'projects' ? 'work' : key}"`, (nav) => `${nav} aria-current="page"`);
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

// Project facts: a row of label/value pairs under the introduction (Client, Discipline, Year, Scope).
function renderMetadata(project) {
  const category = project.discipline || project.category || '';
  const services = String(project.scope || '').split(/\s*[·•]\s*/).map((item) => item.trim()).filter(Boolean);
  const rows = [];
  if (project.client && String(project.client).trim()) {
    // A client website (optional, set in the Studio panel) makes the name a link to their site.
    const url = clientURL(project);
    const name = escapeHTML(project.client);
    rows.push(`<div><dt>Client</dt><dd>${url ? `<a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer">${name}</a>` : name}</dd></div>`);
  }
  if (category) rows.push(`<div><dt>Discipline</dt><dd>${escapeHTML(category).replace(/\s*·\s*/g, ', ')}</dd></div>`);
  if (project.year) rows.push(`<div><dt>Year</dt><dd>${escapeHTML(project.year)}</dd></div>`);
  if (services.length) rows.push(`<div><dt>Scope</dt><dd>${services.map((item) => escapeHTML(item)).join(', ')}</dd></div>`);
  return rows.join('\n');
}
function gallerySource(item) {
  // New Pages CMS entries use dedicated image/video fields. Keep `src`
  // as a fallback so every existing project entry remains compatible.
  return item.type === 'video'
    ? (item.video || item.src || '')
    : (item.image || item.src || '');
}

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
  // Gallery: "tall" images sit two to a row on wide screens; "wide" and "full" span the page width (max 1536px).
  const sizes = layout === 'tall' ? '(max-width: 760px) 100vw, 744px' : '(max-width: 1680px) 100vw, 1536px';
  return `<figure class="gallery-item ${layout}"><div class="gallery-media"><img src="${escapeHTML(src)}"${imageSrcset} sizes="${sizes}" width="${dimensions.w}" height="${dimensions.h}" alt="${escapeHTML(item.alt || project.title)}" loading="lazy" decoding="async"></div>${caption}</figure>`;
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
// The rhythm of a project page (owner preview 2026-12-23): the hero large, then two side by side, then one large, and so on.
// Only stills of the same shape are paired; films and images set to "full" or "tall" keep their own layout.
function pairedMedia(items) {
  const shape = (item) => {
    if (!item || item.type === 'video' || ['full', 'tall'].includes(item.layout)) return 0;
    const d = imageSize(gallerySource(item));
    return d && d.w && d.h ? d.w / d.h : 0;
  };
  const half = new Set();
  for (let i = 1; i < items.length;) {
    const a = shape(items[i]);
    const b = shape(items[i + 1]);
    if (!a || !b || Math.abs(a - b) > 0.02) { i += 1; continue; }
    half.add(i).add(i + 1);
    i += 2;
    // One large image after each pair, unless exactly two are left: those make the last pair.
    if (items.length - i !== 2) i += 1;
  }
  return half;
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
  const half = pairedMedia(items);
  const HALF_SIZES = 'sizes="(max-width: 640px) 100vw, (max-width: 1680px) 50vw, 744px"';
  const paired = (html, i) => (half.has(i) ? html.replace('gallery-item wide', 'gallery-item half').replace(/sizes="[^"]*"/, HALF_SIZES) : html);
  const media = items.map((item, i) => paired(openable(renderMediaItem(item, i, project), item), i));
  // The thinking comes right after the opening picture, where people read it.
  media.splice(1, 0, ideaHTML(project));
  return media.filter(Boolean).join('\n');
}
// The idea behind the project: one paragraph per blank line. Left out when empty.
function ideaHTML(project) {
  const idea = String(project.idea || '').trim();
  if (!idea) return '';
  return `<section class="split idea" aria-labelledby="idea-title"><h2 class="section-title" id="idea-title">The idea</h2><div class="idea-text">${idea.split(/\n\s*\n/).map((p) => `<p>${escapeHTML(p.trim())}</p>`).join('')}</div></section>`;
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
      return mark(`<figure class="gallery-item wide"><div class="gallery-media"><img src="${escapeHTML(publicPath(project.cover))}"${srcset ? ` srcset="${escapeHTML(srcset)}"` : ''} sizes="(max-width: 1680px) 100vw, 1536px" width="${dims.w}" height="${dims.h}" alt="${escapeHTML(item.alt)}" ${hero ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async"></div></figure>`);
    }
    const html = renderGalleryItem(item, i, project);
    return hero ? opening(html.replace('loading="lazy"', 'fetchpriority="high"')) : html;
}

// "More work" at the end of a project page: the next two projects as the same cards as the homepage
// (one component), wrapping around so every page has some. With a single project there's nothing to show.
function renderProjectNavigation(projects, index) {
  const others = [];
  for (let k = 1; k < projects.length && others.length < 2; k++) others.push(projects[(index + k) % projects.length]);
  return others.map((p) => renderProjectCard(p, 1, 'h3')).join('\n');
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
    breadcrumbs([['Home', `${BASE_URL}/`], ['Work', `${BASE_URL}/work/`], [project.title, pageURL]])
  ] };
  let html = template;
  const replacements = {
    SEO_TITLE: escapeHTML(title),
    SEO_DESCRIPTION: escapeHTML(description),
    CANONICAL: pageURL,
    ABSOLUTE_COVER: shareImage,
    JSON_LD: ldJSON(jsonLD),
    COVER: publicPath(project.cover),
    COVER_SRCSET: escapeHTML(responsiveSrcset(project.cover)),
    COVER_ALT: escapeHTML(project.coverAlt || project.title),
    COVER_WIDTH: String(imageSize(project.cover).w),
    COVER_HEIGHT: String(imageSize(project.cover).h),
    PROJECT_NUMBER: String(index + 1).padStart(2, '0'),
    TINT_CLASS: TINTS[project.slug] ? ` has-tint tint-${project.slug}` : '',
    PAGE_COLOR: TINTS[project.slug] || '#FFFFFF',
    PROJECT_TITLE: escapeHTML(project.title),
    OVERVIEW: escapeHTML(overview).replace(/\n/g, '<br>'),
    METADATA: renderMetadata(project),
    GALLERY: renderProjectMedia(project),
    PROJECT_NAVIGATION: renderProjectNavigation(projects, index),
    CTA: ctaHTML(),
    ...listingParts(project, site)
  };
  for (const [key, value] of Object.entries(replacements)) html = html.replaceAll(`{{${key}}}`, () => value);
  assertNoPlaceholders(html, `projects/${project.slug}`);
  write(`projects/${project.slug}/index.html`, html);
}

// Project page parts: the photos for the full-screen viewer, and the price box after the images (a bar at the bottom on
// phones and tablets) with the closest package and a link that carries it to the Contact form.
function listingParts(project, site) {
  const esc = escapeHTML;
  const stills = projectStills(project);
  const pkg = packageFor(project, servicesData(site).packages);
  const contact = pkg ? `/contact/?package=${encodeURIComponent(pkg.name)}&project=${encodeURIComponent(project.title)}` : '/contact/';
  return {
    PHOTOS_JSON: escapeHTML(JSON.stringify(stills.map((s) => ({ src: publicPath(s.src), srcset: responsiveSrcset(s.src), alt: s.alt })))),
    BOOK_CARD: `<h3>${pkg ? esc(pkg.name) : 'Start a project'}</h3>
          <p class="plan-text">Want something similar?</p>
          ${pkg ? planPrice({ ...pkg, featured: false }) : ''}
          <a class="btn btn-primary btn-block" href="${contact}">Start a project</a>
          ${pkg ? `<a class="link" href="/services/#${slugOf(pkg.name)}">See what's included</a>` : ''}`,
    BOOK_BAR: pkg ? `<div class="book-bar"><p><strong>From ${esc(usd(pkg.price))}</strong><span>${esc(pkg.name)}</span></p><a class="btn btn-primary" href="${contact}">Start a project</a></div>` : ''
  };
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
const OPENING = `(()=>{
if(!('onpagereveal' in window))return;
if(!matchMedia('(prefers-reduced-motion: reduce)').matches)try{const s=new CSSStyleSheet();s.replaceSync('@view-transition{navigation:auto}');document.adoptedStyleSheets=[s]}catch(e){}
const slug=(u)=>((String(u||'').match(/\\/projects\\/([^\\/?#]+)/)||[])[1]||'');
const seen=(el)=>{if(!el)return null;const r=el.getBoundingClientRect();return r.width&&r.bottom>80&&r.top<innerHeight-20?el:null};
const card=(s)=>s?seen([...document.querySelectorAll('[data-opens]')].find((el)=>el.dataset.opens===s)):null;
const page=()=>seen(document.querySelector('#opening .gallery-media'));
const clear=()=>document.querySelectorAll('.is-opening').forEach((el)=>el.classList.remove('is-opening'));
const mark=(el,t)=>{clear();if(el)el.classList.add('is-opening');t.finished.finally(clear).catch(()=>{})};
let last='';
document.addEventListener('click',(e)=>{const a=e.target.closest&&e.target.closest('a[href]');if(a)last=slug(a.href)});
addEventListener('pageswap',(e)=>{if(!e.viewTransition)return;const to=e.activation&&e.activation.entry?slug(e.activation.entry.url):last;mark(card(to)||page(),e.viewTransition)});
addEventListener('pagereveal',(e)=>{if(!e.viewTransition)return;const n=window.navigation&&navigation.activation;const from=n&&n.from?slug(n.from.url):last;mark(card(from)||page(),e.viewTransition)});
})();`;
// Pages of this site are fetched when someone points at a link, so they open at once. Only fetched, not run: no visit is counted.
const AHEAD = JSON.stringify({ prefetch: [{ where: { and: [{ href_matches: '/*' }, { not: { href_matches: '/assets/*' } }] }, eagerness: 'moderate' }] });
// Each project's pale page colour (data/tints.json, slug to #RRGGBB), added to the end of the one stylesheet by the build.
// A project without one stays white.
const TINTS = Object.fromEntries(Object.entries(JSON.parse(read('data/tints.json'))).filter(([slug, hex]) => /^[a-z0-9-]+$/.test(slug) && /^#[0-9a-f]{6}$/i.test(hex)));
const headAssets = () => `<script>${OPENING}</script>
  <script type="speculationrules">${AHEAD}</script>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Schibsted+Grotesk:wght@400..500&display=swap" rel="stylesheet">
  <link rel="icon" href="/favicon.ico" sizes="32x32">
  <link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
  <link rel="apple-touch-icon" href="/assets/apple-touch-icon.png">
  <link rel="stylesheet" href="/assets/css/site.css?v=${ASSET_VERSION}">`;
const ICONS = {
  menu: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h16M4 16h16"/></svg>',
  close: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>'
};
// The site's main links, in one place: the header and the phone menu use this list.
const NAV = [['/work/', 'work', 'Work'], ['/services/', 'services', 'Services'], ['/about/', 'about', 'About'], ['/contact/', 'contact', 'Contact']];
// The brand mark, top left: the owner's own SVG when one was uploaded in the Studio panel (site.json `logo`), else the name as text.
function logoHTML(site) {
  const logo = site && site.logo;
  const good = (src) => /^\/assets\/logo\/[a-z0-9-]+\.svg$/.test(String(src || '')) && fs.existsSync(path.join(ROOT, cleanPath(src)));
  if (!logo || !good(logo.src)) return 'Kasun Ranawake';
  const img = (src, w, h, cls) => `<img${cls ? ` class="${cls}"` : ''} src="${src}" width="${Math.round(Number(w)) || 160}" height="${Math.round(Number(h)) || 32}" alt="Kasun Ranawake">`;
  return img(logo.src, logo.width, logo.height, '');
}
const headerHTML = (site) => `<a class="skip-link" href="#main">Skip to content</a>
    <header class="site-header">
      <div class="site-header-in">
        <a class="site-logo" href="/" aria-label="Kasun Ranawake, home">${logoHTML(site)}</a>
        <nav class="site-nav" aria-label="Main navigation">${NAV.map(([href, key, label]) => `<a href="${href}" data-nav="${key}">${label}</a>`).join('')}</nav>
        <div class="header-actions">
          <button class="icon-btn menu-toggle" type="button" aria-expanded="false" aria-controls="site-menu" aria-label="Open menu">${ICONS.menu}</button>
        </div>
      </div>
    </header>
    <div class="site-menu" id="site-menu" role="dialog" aria-modal="true" aria-label="Menu" hidden>
      <div class="site-menu-top"><a class="site-logo" href="/">${logoHTML(site)}</a><button class="icon-btn" type="button" data-menu-close aria-label="Close menu">${ICONS.close}</button></div>
      <nav class="site-menu-nav" aria-label="Menu links">${NAV.map(([href, key, label]) => `<a href="${href}" data-nav="${key}">${label}</a>`).join('')}</nav>
    </div>`;
// SITE-WIDE FOOTER RULE: this is the only footer markup for the whole site (every template uses {{FOOTER}}).
// One line (owner's picture, 2026-12-23): name and place on the left, profiles on the right, no page links. Upwork is not
// here: its link stands beside the Reviews title.
const footerHTML = (site) => `<footer class="site-footer">
      <div class="wrap">
        <p>© <span data-year>${new Date().getFullYear()}</span> Kasun Ranawake, Colombo, <span data-clock>GMT+5:30</span></p>
        <ul>${(site.socials || []).filter((s) => s.url && !/upwork/i.test(String(s.label))).map((s) => `<li><a href="${escapeHTML(s.url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(s.label)}</a></li>`).join('')}</ul>
      </div>
    </footer>`;
// Homepage "Latest work" (owner 2026-12-23: "restore the previous slideshow"): the newest project's images as a fast
// slideshow (site.js steps it; reduced motion keeps the first image), with its name and a link under it. With a single
// image it falls back to the hero.
function renderFeature(project) {
  const esc = escapeHTML;
  const href = `/projects/${esc(project.slug)}/`;
  const heroItem = orderedProjectMedia(project)[0];
  const still = projectHeroStill(project);
  const stills = projectStills(project).slice(0, 6);
  const sizes = '(max-width: 1680px) 100vw, 1536px';
  const media = stills.length > 1
    ? `<span class="feature-slides" data-slides>${stills.map((s, i) => imgTag(s.src, s.alt, sizes, { lazy: false, high: i === 0 }).replace('<img ', `<img class="${i === 0 ? 'is-on' : ''}" `)).join('')}</span>`
    : heroItem && heroItem.type === 'video'
      ? `<video src="${esc(publicPath(gallerySource(heroItem)))}" poster="${esc(publicPath(still.src))}" autoplay muted loop playsinline preload="metadata" aria-hidden="true"></video>`
      : imgTag(still.src, still.alt, sizes, { lazy: false, high: true });
  return `<a class="feature-media"${opensHTML(project)} href="${href}" tabindex="-1" aria-hidden="true">${media}</a>
        <div class="feature-caption">
          <div>
            <h2><span class="visually-hidden">Latest work: </span>${esc(project.title)}</h2>
            <p class="note">${esc(lineFor(project))}</p>
          </div>
          <a class="link" href="${href}">View project</a>
        </div>`;
}
// Homepage, "The Letter" (owner 2026-12-28, picture 8b): four words in the first sentence choose which pictures of the three
// newest projects show under it (site.js). data/letter.json says which picture belongs to which word; a project or a
// picture that isn't there gets the project's own pictures in order, so a new project works without an entry.
const LETTER = JSON.parse(read('data/letter.json'));
const LETTER_WORDS = [['logo', 'logos'], ['type', 'type'], ['color', 'color'], ['rules', 'rules']];
const LETTER_FIRST = 'color';
const letterPicture = (project, key, i) => {
  const stills = projectStills(project);
  const wanted = cleanPath((LETTER[project.slug] || {})[key]);
  return stills.find((s) => cleanPath(s.src) === wanted) || stills[i % stills.length];
};
const letterName = (project) => (LETTER[project.slug] || {}).name || project.title;
const inSentence = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} <span class="soft">and</span> ${list[list.length - 1]}`);
const renderLetterWords = () => {
  const [logo, type, color, rules] = LETTER_WORDS.map(([key, word]) => `<button class="letter-word" type="button" data-show="${key}" aria-pressed="${key === LETTER_FIRST}">${word}</button>`);
  return `${logo}, ${type}, ${color} <span class="soft">and the</span> ${rules}`;
};
const renderLetterPictures = (projects) => `<div class="letter-pictures">${projects.slice(0, 3).map((project, n) => `
          <a class="letter-picture"${opensHTML(project)} href="/projects/${escapeHTML(project.slug)}/" aria-label="${escapeHTML(`${project.title}, view project`)}">${LETTER_WORDS.map(([key], i) => {
    const s = letterPicture(project, key, i);
    const first = key === LETTER_FIRST;
    return imgTag(s.src, s.alt, n ? '(max-width: 640px) 50vw, 28vw' : '(max-width: 640px) 100vw, 45vw', first ? { lazy: false, high: n === 0 } : undefined).replace('<img ', `<img data-word="${key}"${first ? ' class="is-on"' : ''} `);
  }).join('')}</a>`).join('')}
        </div>`;
const renderLetterProjects = (site, projects) => {
  const links = projects.slice(0, 3).map((project) => `<a class="letter-link" href="/projects/${escapeHTML(project.slug)}/">${imgTag(letterPicture(project, 'small', 0).src, '', '150px')}<span>${escapeHTML(letterName(project))}</span></a>`);
  const photo = (site.profile || {}).photo;
  return `See ${inSentence(links)}. ${projects.length > 3 ? '<a class="letter-link" href="/work/"><span>See all projects.</span></a> ' : ''}<a class="letter-link soft" href="/about/">${photo ? `<img class="letter-face" src="${escapeHTML(photo)}" width="640" height="640" alt="Kasun Ranawake" decoding="async">` : ''}<span>12 years in design,</span> <span>5 at Ogilvy.</span></a>`;
};
// The prices as sentences. The words are written for the three packages; a renamed or new package shows its own name.
const LETTER_PRICES = { 'logo-and-wordmark': 'Logos from', 'brand-identity': 'Brand identities from', 'brand-identity-digital': 'With motion and web, from' };
const renderLetterPrices = (data) => data.packages.map((p, i) => `<a class="letter-link${i ? ' soft' : ''}" href="/services/#${slugOf(p.name)}"><span>${escapeHTML(LETTER_PRICES[slugOf(p.name)] || `${p.name} from`)} ${escapeHTML(usd(p.price))}.</span></a>`).join(' ');
const renderLetterQuotes = (site, data) => (data.testimonials.length ? `    <section aria-labelledby="home-quotes">
      <div class="wrap">
        <h2 class="visually-hidden" id="home-quotes">Reviews</h2>
        ${ratingHTML(site)}
        <div class="letter-quotes">
          ${data.testimonials.slice(0, 3).map((t) => praiseHTML(t, false)).join('')}
        </div>
      </div>
    </section>` : '');
// Closing statement (owner's own words, "On Building Brands") at the end of every page except About, Contact and 404 (one component).
const ctaHTML = () => `<section class="cta" aria-labelledby="cta-title">
        <div class="wrap">
          <h2 id="cta-title">A logo is never the goal. <span class="soft">Recognition is.</span></h2>
          <div class="actions"><a class="btn btn-primary" href="/contact/">Start a project</a></div>
        </div>
      </section>`;
// The website is white, with no dark version (owner 2026-12-23).
const shell = (html, site) => html
  .replaceAll('{{HEAD_ASSETS}}', () => headAssets())
  .replaceAll('{{HEADER}}', () => headerHTML(site))
  .replaceAll('{{FOOTER}}', () => footerHTML(site))
  .replaceAll('{{CTA}}', () => ctaHTML())
  .replaceAll('{{ASSET_VERSION}}', ASSET_VERSION);

// Branded share image (1200x630, the name in Inter inside the line frame) for every page but projects, which use their cover.
const SHARE_IMAGE = `${BASE_URL}/assets/og/og-image.png`;
// Share image size and description, written next to every og:image (see write()), so link previews
// (LinkedIn, Facebook, WhatsApp, X) know the picture before downloading it and can describe it.
const SHARE_DETAILS = new Map([[SHARE_IMAGE, { w: 1200, h: 630, alt: 'Kasun Ranawake, Brand Identity & Art Direction' }]]);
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
    .map((it) => (it.type === 'video' ? (it.poster ? { src: it.poster, alt: it.alt || project.title } : null) : { src: gallerySource(it), alt: it.alt || project.coverAlt || project.title }))
    .filter((x) => x && x.src && !seen.has(cleanPath(x.src)) && seen.add(cleanPath(x.src)));
}
const imgTag = (src, alt, sizes, { lazy = true, high = false } = {}) => {
  const dims = imageSize(src);
  const srcset = responsiveSrcset(src);
  return `<img src="${escapeHTML(publicPath(src))}"${srcset ? ` srcset="${escapeHTML(srcset)}"` : ''} sizes="${sizes}" width="${dims.w}" height="${dims.h}" alt="${escapeHTML(alt)}"${high ? ' fetchpriority="high"' : lazy ? ' loading="lazy"' : ''} decoding="async">`;
};
// "Self-initiated" is shown inside each project only (Details), not on the cards (owner 2026-12-19).
const lineFor = (project) => project.discipline || categoryLabel(project.category);
// Work page (owner's picture, 2026-12-23): a plain tile. One image, then name and year, field and number of images.
// No swiping, no large first project. The image turns monochrome when pointed at (CSS).
function renderWorkTile(project, index) {
  const esc = escapeHTML;
  const href = `/projects/${esc(project.slug)}/`;
  const stills = projectStills(project);
  const sizes = '(max-width: 640px) 100vw, (max-width: 1680px) 33vw, 480px';
  const client = String(project.client || '').trim();
  const whose = client && client !== project.title && !/^self[- ]initiated$/i.test(client) ? client : '';
  const field = String(lineFor(project) || '').split(/\s*[·•]\s*/).filter(Boolean).join(', ');
  const image = stills.length ? imgTag(stills[0].src, stills[0].alt, sizes, index < 3 ? { lazy: false, high: index === 0 } : undefined) : '';
  return `<article class="work-card work-tile">
          <a class="card-media"${opensHTML(project)} href="${href}" tabindex="-1" aria-hidden="true">${image}</a>
          <a class="work-link" href="${href}">
            <span class="work-meta"><h2 class="work-title">${esc(project.title)}</h2><span class="work-year">${esc([whose, project.year].filter(Boolean).join(', '))}</span></span>
            <span class="work-info"><span>${esc(field)}</span><span>${stills.length} ${stills.length === 1 ? 'image' : 'images'}</span></span>
          </a>
        </article>`;
}
// Project card, one component for the homepage row and "More work": one picture, then title, year and discipline. No sliding,
// no dots (owner 2026-12-23: "you just need to click on the project"). Pointing at it zooms the picture a little and shows
// "View project". If the hero is a film (Name-00.mp4) it plays muted on a loop (owner rule 2026-12-14).
// The text is the one accessible link; the picture repeats it for mouse and touch, hidden from screen readers.
function renderProjectCard(project, index, heading = 'h3', { eager = false, wide = false } = {}) {
  const esc = escapeHTML;
  const href = `/projects/${esc(project.slug)}/`;
  const heroItem = orderedProjectMedia(project)[0];
  const still = projectStills(project)[0];
  const sizes = `(max-width: 640px) 100vw, (max-width: 1024px) 50vw, ${wide ? 744 : 480}px`;
  const picture = !still ? '' : heroItem && heroItem.type === 'video'
    ? `<video src="${esc(publicPath(gallerySource(heroItem)))}" poster="${esc(publicPath(still.src))}" autoplay muted loop playsinline preload="metadata"></video>`
    : imgTag(still.src, still.alt, sizes, eager ? { lazy: false, high: index === 0 } : undefined);
  return `<article class="work-card">
          <a class="card-media"${opensHTML(project)} href="${href}" tabindex="-1" aria-hidden="true" draggable="false">${picture}<span class="card-open">View project</span></a>
          <a class="work-link" href="${href}">
            <span class="work-meta"><${heading} class="work-title">${esc(project.title)}</${heading}><span class="work-year">${esc(project.year || '')}</span></span>
            <span class="work-line">${esc(lineFor(project))}</span>
          </a>
        </article>`;
}
// The price and the grey line under it, the same on the homepage and on Services (owner's picture, 2026-12-23).
const planPrice = (p) => `<p class="plan-price"><strong>${escapeHTML(usd(p.price))}</strong></p>
              <p class="plan-text">${['From, per project', p.time, p.featured && 'Recommended'].filter(Boolean).map(escapeHTML).join('. ')}</p>`;
// Services on the homepage: a compact version of the pricing cards (owner). Name, summary, price and time only; the
// whole card opens the full card on /services/, where the list of what's included is.
const renderTiles = (data) => data.packages.map((p) => `<a class="plan plan--compact${p.featured ? ' plan--featured' : ''}" href="/services/#${slugOf(p.name)}">
              <h3>${escapeHTML(p.name)}</h3>
              <p class="plan-text">${escapeHTML(p.summary)}</p>
              ${planPrice(p)}
              <span class="link">See what's included</span>
            </a>`).join('\n            ');
// The site's icons: one family of thin, round lines from Lucide (lucide.dev, ISC; licence in tools/lucide-LICENSE.txt), 24 x 24.
// Decoration only. They replaced the pixel icons (owner 2026-12-23).
const SYMBOLS = {
  pencil: '<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
  cup: '<path d="M10 2v2M14 2v2M6 2v2"/><path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/>',
  browser: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M10 4v4M2 8h20M6 4v4"/>',
  letter: '<path d="M12 4v16M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2M9 20h6"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  folderopen: '<path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>',
  mail: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
  compass: '<circle cx="12" cy="12" r="10"/><path d="m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z"/>'
};
const symbol = (name) => {
  if (!SYMBOLS[name]) throw new Error(`No icon called "${name}".`);
  return `<svg class="symbol" viewBox="0 0 24 24" aria-hidden="true">${SYMBOLS[name]}</svg>`;
};
// The designer. Homepage: round photo in the middle of two thin rings with four icon tiles, then name, role, one
// sentence (profile.intro). Studio: the page headline and intro with the same photo graphic beside them (owner).
const designerPhoto = (p) => (p.photo ? `<figure class="designer-photo"><img src="${escapeHTML(p.photo)}" width="640" height="640" alt="Kasun Ranawake" decoding="async"></figure>` : '');
// The photo inside two rings with the four icon tiles: the homepage and the top of Studio, nowhere else.
const portrait = (p) => (p.photo ? `<div class="portrait">${designerPhoto(p)}${['pencil', 'cup', 'browser', 'letter'].map((n) => `<span class="portrait-icon portrait-icon--${n}">${symbol(n)}</span>`).join('')}</div>` : '');
function renderDesigner(site, opts = {}) {
  const p = site.profile || {};
  if (opts.studio) {
    return `<div class="studio-top">
          <div>
            <h1 id="about-title">${escapeHTML(site.aboutHeadline || 'Kasun Ranawake is a brand identity designer and art director.')}</h1>
            <p class="lead">${escapeHTML(site.aboutIntro || '')}</p>
            <div class="actions"><a class="btn btn-primary" href="/contact/">Start a project</a></div>
          </div>
          ${portrait(p)}
        </div>`;
  }
  return `<div class="designer">
          <h2 class="section-title" id="designer-title">Kasun Ranawake <span class="soft">${escapeHTML(p.role || 'Brand identity designer')}</span></h2>
          <div class="designer-text">
            ${p.intro ? `<p class="lead">${escapeHTML(p.intro)}</p>` : ''}
            <div class="actions"><a class="btn btn-secondary" href="/about/">About me</a></div>
          </div>
          ${portrait(p)}
        </div>`;
}
// A folder with folders or files inside is drawn open. Nothing moves (owner 2026-12-23).
const treeHTML = (entries) => `<ul>${entries.filter((f) => f && f.name).map((f) => {
  const inner = [...(Array.isArray(f.folders) ? f.folders : []), ...(Array.isArray(f.files) ? f.files.map((x) => ({ ...x, file: true })) : [])];
  const icon = symbol(inner.length ? 'folderopen' : f.file ? 'file' : 'folder');
  return `<li>${icon}${f.file ? `<span class="tree-file">${escapeHTML(f.name)}</span>` : `<strong>${escapeHTML(f.name)}</strong>`}${f.contents ? `<span class="tree-note">${escapeHTML(f.contents)}</span>` : ''}${inner.length ? `<div class="tree-sub">${treeHTML(inner)}</div>` : ''}</li>`;
}).join('')}</ul>`;
// What the client receives (handover in site.json): one folder with its folders, as a small file tree. Studio only.
function renderHandover(site) {
  const h = site.handover || {};
  const folders = (Array.isArray(h.folders) ? h.folders : []).filter((f) => f && f.name);
  if (!folders.length) return '';
  return `<section aria-labelledby="handover-title">
      <div class="wrap split">
        <h2 class="section-title" id="handover-title">What you receive</h2>
        <div>
          <p class="note">${h.intro ? `${escapeHTML(h.intro)} ` : ''}<a class="inline-link" href="/services/">See the packages</a></p>
          <div class="tree"><p class="tree-root">${symbol('folder')}<strong>${escapeHTML(h.root || 'Your brand')}</strong></p>
          ${treeHTML(folders)}</div>
        </div>
      </div>
    </section>`;
}
// Which package a project is closest to, for the project page's "Want something similar?" card.
function packageFor(project, packages) {
  if (!packages.length) return null;
  const s = `${project.scope || ''} ${(project.keywords || []).join(' ')} ${project.discipline || ''}`.toLowerCase();
  const by = (re) => packages.find((p) => re.test(p.name.toLowerCase()));
  if (/website|web|digital|motion|social/.test(s)) return by(/digital/) || packages[packages.length - 1];
  if (/identity|brand/.test(s)) return by(/^brand identity$/) || packages[Math.min(1, packages.length - 1)];
  return packages[0];
}
// About page lists (owner's PDF, 2026-12-23): a short title, one grey line under it, and the years on the right.
const rowHTML = (title, text = '', side = '') => `<li class="row"><div><h3>${escapeHTML(title)}</h3>${text ? `<p class="note">${escapeHTML(text)}</p>` : ''}</div>${side ? `<span class="row-side">${escapeHTML(side)}</span>` : ''}</li>`;
const noStop = (s) => String(s || '').trim().replace(/\.$/, '');
const plainRows = (list) => (list || []).map(noStop).filter(Boolean).map((x) => rowHTML(x)).join('');
// A principle's first sentence is its title, the rest goes under it.
const renderPrinciples = (site) => (site.principles || []).map((p) => String(p || '').trim()).filter(Boolean).map((p) => {
  const [, title, rest] = p.match(/^(.+?)\.\s+(.+)$/s) || [null, noStop(p), ''];
  return rowHTML(title, rest);
}).join('');
// Experience: the role and the details make one line. Older entries that only have "Company, Role" in `role` still work.
const renderExperience = (site) => (site.experience || []).map((e) => {
  let company = String(e.company || '').trim();
  let role = String(e.role || '').trim();
  if (!company && role.includes(',')) {
    const parts = role.split(',').map((part) => part.trim());
    company = parts[0];
    role = parts.slice(1).join(', ');
  }
  const details = (Array.isArray(e.details) ? e.details : [e.details]).map((d) => String(d || '').trim()).filter(Boolean).join(' ');
  return rowHTML(noStop(company), [role && `${noStop(role)}.`, details].filter(Boolean).join(' '), String(e.period || '').trim());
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
// Client words: shown on Services (and the homepage) once there is at least one.
// All the Upwork reviews are 5.0 (owner), so every card has five stars. A review with another rating would need a
// rating field first. Open rows: the person on the left (initials in a circle, name, position, company), the words on the right with the
// stars and the project under them. No labels (owner).
const STAR = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1.8l2.4 5 5.4.7-4 3.8 1 5.4L10 14.1l-4.8 2.6 1-5.4-4-3.8 5.4-.7z"/></svg>';
// "detail" is "position, company": the company is what follows the last comma and gets its own line.
const initialsOf = (name) => { const w = name.split(/\s+/); return (w[0][0] + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase(); };
// Homepage and Services, one design (owner, 2026-12-23): the first review leads in a wide soft box, the others are small and stacked beside it, so
// the section doesn't look like the three price cards above it. The rating is shown once, beside the title. "short" is a
// sentence copied word for word from the review; anything that isn't in the review is ignored and the whole review is
// shown. The homepage shows the short ones, Services the whole reviews.
const praiseText = (t) => { const s = String(t.short || '').trim(); return s && t.quote.includes(s) ? s : t.quote; };
const praiseHTML = (t, full, cls = '') => `<figure class="praise${cls}">
            <blockquote><p>&ldquo;${escapeHTML(full ? t.quote : praiseText(t))}&rdquo;</p></blockquote>
            <figcaption><span class="initials" aria-hidden="true">${escapeHTML(initialsOf(t.name))}</span><span class="quote-who"><strong>${escapeHTML(t.name)}</strong>${[t.detail, t.project].filter(Boolean).map((x) => `<span>${escapeHTML(x)}</span>`).join('')}</span></figcaption>
          </figure>`;
const renderPraise = ({ testimonials: [first, ...rest] }, full) => praiseHTML(first, full, ' praise--lead box')
  + (rest.length ? `<div class="praise-rest">${rest.map((t) => praiseHTML(t, full)).join('')}</div>` : '');
const ratingHTML = (site) => {
  const up = (site.socials || []).find((s) => /upwork/i.test(String(s.label)));
  return up ? `<p class="note quotes-from"><span class="stars">${STAR.repeat(5)}</span>5.0 on <a class="inline-link" href="${escapeHTML(up.url)}" target="_blank" rel="noopener noreferrer">Upwork</a></p>` : '';
};
const renderReviews = (site, data, id, full = false) => {
  if (!data.testimonials.length) return '';
  return `<section aria-labelledby="${id}">
      <div class="wrap">
        <div class="section-head"><h2 class="section-title" id="${id}">Reviews</h2>${ratingHTML(site)}</div>
        <div class="praises">
          ${renderPraise(data, full)}
        </div>
      </div>
    </section>`;
};
function buildServicesPage(site, personLD) {
  const esc = escapeHTML;
  const data = servicesData(site);
  if (!data.packages.length) throw new Error('data/site.json: the Services page needs at least one package with a name and a price.');
  const pageURL = `${BASE_URL}/services/`;
  const lowest = Math.min(...data.packages.map((p) => p.price));
  const title = 'Brand Identity & Logo Design Services | Kasun Ranawake';
  const description = `Brand identity and logo design packages for businesses worldwide, from ${usd(lowest)}. Clear scope, two rounds of changes, by ex-Ogilvy Art Director Kasun Ranawake.`;
  // Pricing cards (owner's picture, 2026-12-23): name, one grey text (summary and who it is best for), price, list,
  // button. The package marked "featured" in site.json has the white outline and the word "Recommended". The button
  // takes the package name to the Contact page.
  const packagesHTML = data.packages.map((p) => `<article class="plan${p.featured ? ' plan--featured' : ''}" id="${slugOf(p.name)}" aria-labelledby="plan-${slugOf(p.name)}">
              <h3 id="plan-${slugOf(p.name)}">${esc(p.name)}</h3>
              <p class="plan-text">${esc(p.summary)}${p.bestFor ? ` Best for ${esc(p.bestFor.charAt(0).toLowerCase() + p.bestFor.slice(1))}` : ''}</p>
              ${planPrice(p)}
              <ul class="plan-list" aria-label="Included">${p.includes.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
              <a class="btn btn-primary" href="/contact/?package=${encodeURIComponent(p.name)}" aria-label="Start a project: ${esc(p.name)}">Start a project</a>
            </article>`).join('\n          ');
  const processHTML = data.process.map((s, i) => `<li><span>${i + 1}</span><p>${esc(s)}</p></li>`).join('');
  const termsHTML = data.terms.map((s) => `<li>${esc(s)}</li>`).join('');
  const faqHTML = data.faq.map((f) => `<details class="faq-item"><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join('\n          ');
  const testimonialsHTML = renderReviews(site, data, 'quotes-title', true);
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
  const fill = {
    TITLE: esc(title), DESCRIPTION: esc(description), OG_IMAGE: SHARE_IMAGE, JSON_LD: ldJSON(jsonLD),
    SERVICES_HEADLINE: esc(site.servicesHeadline || 'Brand identity and logo design.'),
    SERVICES_INTRO: esc(site.servicesIntro || ''),
    PACKAGES: packagesHTML, PACKAGES_NOTE: esc(site.packagesNote || ''),
    PROCESS: processHTML, TERMS: termsHTML,
    TESTIMONIALS: testimonialsHTML, FAQ: faqHTML
  };
  for (const [key, value] of Object.entries(fill)) html = html.replaceAll(`{{${key}}}`, () => value);
  assertNoPlaceholders(html, 'services');
  write('services/index.html', html);
}

// ---------- Contact page (/contact/, owner 2026-12-18: a page instead of the pop-up panel) ----------
// The email address is written split (data-user / data-domain) and joined by site.js, so the page also works
// with Cloudflare's email protection; the visible address is a normal mailto link.
function buildContactPage(site, personLD) {
  const esc = escapeHTML;
  const data = servicesData(site);
  const email = String(site.email || '').trim();
  const [user, domain] = email.split('@');
  const cta = site.servicesCta || 'Tell me what you need. I\'ll reply with a price.';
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
    SYMBOL_MAIL: symbol('mail'),
    // One sentence, "I'll reply with a price, usually within a day." (owner's picture): replyTime starts in lower case.
    CONTACT_LEAD: esc(site.replyTime ? `${cta.replace(/\.$/, '')}, ${site.replyTime}` : cta),
    PACKAGE_OPTIONS: data.packages.map((p) => `<option>${esc(p.name)}</option>`).join('')
  };
  for (const [key, value] of Object.entries(fill)) html = html.replaceAll(`{{${key}}}`, () => value);
  assertNoPlaceholders(html, 'contact');
  write('contact/index.html', html);
}

// ---------- Work page (/work/, owner 2026-12-19) ----------
// The homepage row under the slideshow (owner 2026-12-23): every other project in one strip that scrolls sideways.
// Most viewed first, then newest first. The panel only gives the names of projects opened by enough people, never figures.
// If it can't be reached, the row is newest first and the build goes on.
async function mostViewed() {
  try {
    const res = await fetch('https://admin.brandsbykasun.com/api/popular', { signal: AbortSignal.timeout(5000) });
    const list = res.ok ? (await res.json()).projects : [];
    return Array.isArray(list) ? list.map(String) : [];
  } catch (err) { console.warn('Most viewed projects not available, so the homepage row is newest first.'); return []; }
}
const renderWorkNav = (count) => (count > 1 ? `<div class="work-nav" data-work-nav hidden><a class="link" href="/work/">See all projects</a><div class="work-steps"><button class="icon-btn" type="button" data-work-prev aria-label="Previous project"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg></button><button class="icon-btn" type="button" data-work-next aria-label="Next project"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg></button></div></div>` : '');
// The Work page: every project, newest first.
const projectList = (projects, id, name) => ({ '@type': 'ItemList', '@id': id, name, itemListElement: projects.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: `${BASE_URL}/projects/${p.slug}/`, name: p.title })) });
function buildWorkPage(site, personLD, projects) {
  const esc = escapeHTML;
  const pageURL = `${BASE_URL}/work/`;
  const title = 'Brand Identity Projects | Kasun Ranawake';
  const description = 'All brand identity and art direction projects by Kasun Ranawake, newest first. See the logo, type, color and applications for each one.';
  const jsonLD = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'CollectionPage', '@id': `${pageURL}#page`, url: pageURL, name: title, description, isPartOf: { '@id': WEBSITE_ID }, about: { '@id': PERSON_ID }, mainEntity: { '@id': `${pageURL}#projects` } },
    projectList(projects, `${pageURL}#projects`, 'All projects'),
    ...personLD['@graph'],
    breadcrumbs([['Home', `${BASE_URL}/`], ['Work', pageURL]])
  ] };
  let html = shell(read('work-template.html'), site);
  const fill = {
    TITLE: esc(title), DESCRIPTION: esc(description), OG_IMAGE: SHARE_IMAGE, JSON_LD: ldJSON(jsonLD),
    WORK_LEAD: 'Brand identity and art direction projects, newest first.',
    PROJECT_GRID: projects.map((p, i) => renderWorkTile(p, i)).join('\n        ')
  };
  for (const [key, value] of Object.entries(fill)) html = html.replaceAll(`{{${key}}}`, () => value);
  assertNoPlaceholders(html, 'work');
  write('work/index.html', html);
}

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
  fs.appendFileSync(path.join(OUT, 'assets', 'css', 'site.css'), `\n/* Project page colours (data/tints.json) */\n${Object.entries(TINTS).map(([slug, hex]) => `.tint-${slug}:not(.is-past-work){--paper:${hex}}`).join('\n')}\n`);

  const personLD = { '@context': 'https://schema.org', '@graph': [personNode(site), websiteNode()] };
  const out = (file, html) => { assertNoPlaceholders(html, file); write(file, html); };
  const services = servicesData(site);

  // Homepage: The Letter (owner 2026-12-28). Large sentences, pictures that follow a word, prices, reviews, the invitation.
  const homeLD = { '@context': 'https://schema.org', '@graph': [personNode(site), websiteNode(),
    projectList(orderedProjects, `${BASE_URL}/#work`, 'Selected work')] };
  const home = shell(read('index.html'), site)
    .replaceAll('{{HOMEPAGE_DESCRIPTION}}', () => esc(site.metaDescription || 'Selected brand identity, art direction and visual design projects by Kasun Ranawake, a brand identity designer with 12 years in design.'))
    .replaceAll('{{HOMEPAGE_IMAGE}}', SHARE_IMAGE)
    .replace('{{PERSON_SCHEMA}}', () => ldJSON(homeLD))
    .replace('{{LETTER_WORDS}}', () => renderLetterWords())
    .replace('{{LETTER_PICTURES}}', () => renderLetterPictures(orderedProjects))
    .replace('{{LETTER_PROJECTS}}', () => renderLetterProjects(site, orderedProjects))
    .replace('{{LETTER_PRICES}}', () => renderLetterPrices(services))
    .replace('{{QUOTES}}', () => renderLetterQuotes(site, services));
  out('index.html', home);

  const aboutPage = shell(read('about-template.html'), site)
    .replace('{{DESIGNER}}', () => renderDesigner(site, { studio: true }))
    .replace('{{HANDOVER}}', () => renderHandover(site))
    .replace('{{ABOUT_APPROACH}}', () => esc(site.aboutApproach || 'Approach'))
    .replace('{{CAPABILITIES}}', () => plainRows(site.capabilities))
    // Who this suits (goodFit in site.json). Only the welcoming half: the owner's "not a fit" list was left out on purpose.
    .replace('{{GOOD_FIT}}', () => plainRows(site.goodFit))
    .replace('{{PRINCIPLES}}', () => renderPrinciples(site))
    .replace('{{EXPERIENCE_LIST}}', () => renderExperience(site))
    .replaceAll('{{OG_IMAGE}}', SHARE_IMAGE)
    .replace('{{JSON_LD}}', () => ldJSON({ '@context': 'https://schema.org', '@graph': [
      { '@type': 'ProfilePage', '@id': `${BASE_URL}/about/#page`, url: `${BASE_URL}/about/`, name: 'About Kasun Ranawake',
        isPartOf: { '@id': WEBSITE_ID }, mainEntity: { '@id': PERSON_ID } },
      personNode(site), websiteNode(),
      breadcrumbs([['Home', `${BASE_URL}/`], ['About', `${BASE_URL}/about/`]])
    ] }));
  out('about/index.html', aboutPage);
  buildWorkPage(site, personLD, orderedProjects);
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
    .replace('{{MAIN}}', `<section class="page-top" aria-labelledby="nf-title">
        <div class="wrap">
          ${symbol('compass')}
          <h1 id="nf-title">This page doesn't exist.</h1>
          <p class="lead">The address may have changed.</p>
          <div class="actions"><a class="btn btn-primary" href="/">Go to the homepage</a></div>
        </div>
      </section>`));

  const projectTemplate = shell(read('project-template.html'), site);
  // Previous/next links follow the Work page order (newest first) and wrap around.
  orderedProjects.forEach((project, index) => buildProjectPage(project, index, orderedProjects, site, projectTemplate));

  // Old addresses from earlier versions of the site, sent somewhere real (the #services section no longer exists).
  // /approach/ was reported as a 404 by Google Search Console (2026-12-15).
  // /projects/ itself has no page (each project lives under it): send it to the Work page (2026-12-18).
  // /services/ is a real page since 2026-12-18 (it used to send people to /about/).
  // /work/ is a real page again (2026-12-19; it sent people to the homepage for a day); /contact/ too (2026-12-18).
  write('_redirects', '/approach/ /about/ 301\n/projects/ /work/ 301\n/brand-check/ /services/ 301\n');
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
  const urls = [`${BASE_URL}/`, `${BASE_URL}/work/`, `${BASE_URL}/services/`, `${BASE_URL}/about/`, `${BASE_URL}/contact/`, ...projects.map((project) => `${BASE_URL}/projects/${project.slug}/`)];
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
