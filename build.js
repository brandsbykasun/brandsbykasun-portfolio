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
    rows.push(`<div class="fact"><dt>Client</dt><dd>${url ? `<a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer">${name}</a>` : name}</dd></div>`);
  }
  if (category) rows.push(`<div class="fact"><dt>Discipline</dt><dd>${escapeHTML(category)}</dd></div>`);
  if (project.year) rows.push(`<div class="fact"><dt>Year</dt><dd>${escapeHTML(project.year)}</dd></div>`);
  if (services.length) rows.push(`<div class="fact fact--wide"><dt>Scope</dt><dd><ul class="fact-list">${services.map((item) => `<li>${escapeHTML(item)}</li>`).join('')}</ul></dd></div>`);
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
    return `<figure class="gallery-item ${layout}"><div class="gallery-media"><video src="${escapeHTML(src)}"${poster} autoplay muted loop playsinline preload="metadata" aria-label="${escapeHTML(item.alt || project.title)}"></video></div>${caption}</figure>`;
  }
  const srcset = responsiveSrcset(source);
  const dimensions = imageSize(source);
  const imageSrcset = srcset ? ` srcset="${escapeHTML(srcset)}"` : '';
  // Gallery: "tall" images sit two to a row on wide screens; "wide" and "full" span the page width (max 1280px).
  const sizes = layout === 'tall' ? '(max-width: 760px) 100vw, 640px' : '(max-width: 1280px) 100vw, 1280px';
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
function renderProjectMedia(project) {
  const items = orderedProjectMedia(project);
  return items.map((item, i) => {
    const hero = i === 0;
    if (item.isCover) {
      const dims = imageSize(project.cover);
      const srcset = responsiveSrcset(project.cover);
      return `<figure class="gallery-item wide"><div class="gallery-media"><img src="${escapeHTML(publicPath(project.cover))}"${srcset ? ` srcset="${escapeHTML(srcset)}"` : ''} sizes="(max-width: 1280px) 100vw, 1280px" width="${dims.w}" height="${dims.h}" alt="${escapeHTML(item.alt)}" ${hero ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async"></div></figure>`;
    }
    const html = renderGalleryItem(item, i, project);
    return hero ? html.replace('loading="lazy"', 'fetchpriority="high"') : html;
  }).join('\n');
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
  const heroSize = imageSize(heroStill.src || project.cover);
  SHARE_DETAILS.set(heroImage, { w: heroSize.w, h: heroSize.h, alt: heroStill.alt || project.title });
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
    breadcrumbs([['Home', `${BASE_URL}/`], [project.title, pageURL]])
  ] };
  let html = template;
  const replacements = {
    SEO_TITLE: escapeHTML(title),
    SEO_DESCRIPTION: escapeHTML(description),
    CANONICAL: pageURL,
    ABSOLUTE_COVER: heroImage,
    JSON_LD: ldJSON(jsonLD),
    COVER: publicPath(project.cover),
    COVER_SRCSET: escapeHTML(responsiveSrcset(project.cover)),
    COVER_ALT: escapeHTML(project.coverAlt || project.title),
    COVER_WIDTH: String(imageSize(project.cover).w),
    COVER_HEIGHT: String(imageSize(project.cover).h),
    PROJECT_NUMBER: String(index + 1).padStart(2, '0'),
    PROJECT_TITLE: escapeHTML(project.title),
    OVERVIEW: escapeHTML(overview).replace(/\n/g, '<br>'),
    IDEA_HTML: project.idea && String(project.idea).trim() ? `<p class="project-idea">${escapeHTML(String(project.idea).trim())}</p>` : '',
    METADATA: renderMetadata(project),
    GALLERY: renderProjectMedia(project),
    PROJECT_NAVIGATION: renderProjectNavigation(projects, index),
    CTA: ctaHTML(),
    SUBLINE: escapeHTML([lineFor(project), project.year].filter(Boolean).join(' · ')),
    ...listingParts(project, site)
  };
  for (const [key, value] of Object.entries(replacements)) html = html.replaceAll(`{{${key}}}`, () => value);
  assertNoPlaceholders(html, `projects/${project.slug}`);
  write(`projects/${project.slug}/index.html`, html);
}

// Project page parts in Airbnb's listing layout: a photo mosaic (one large, up to four small) whose tiles open
// the full-screen viewer at that photo, and the "Want something similar?" card (sticky on wide screens, a bar
// at the bottom on phones) with the closest package and a link that carries it to the Contact form.
function listingParts(project, site) {
  const esc = escapeHTML;
  const stills = projectStills(project);
  const tiles = stills.slice(0, 5).map((s, i) => `<button class="mosaic-item${i === 0 ? ' mosaic-item--main' : ''}" type="button" data-open-photo="${i}" aria-label="Open photo ${i + 1} of ${stills.length}">${imgTag(s.src, s.alt, i === 0 ? '(max-width: 760px) 100vw, 640px' : '(max-width: 760px) 50vw, 320px', { lazy: i > 0, high: i === 0 })}</button>`).join('');
  const pkg = packageFor(project, servicesData(site).packages);
  const contact = pkg ? `/contact/?package=${encodeURIComponent(pkg.name)}&project=${encodeURIComponent(project.title)}` : '/contact/';
  const book = pkg ? `<p class="book-label">Want something similar?</p>
            <p class="book-price">From ${esc(usd(pkg.price))}</p>
            <p class="book-package">${esc(pkg.name)}${pkg.time ? ` · ${esc(pkg.time)}` : ''}</p>
            <a class="btn btn-primary btn-block" href="${contact}">Start a similar project</a>
            <a class="btn btn-secondary btn-block" href="/services/#${slugOf(pkg.name)}">See what's included</a>
            <p class="book-note">No commitment. Every project is quoted after a short call.</p>` : '';
  return {
    MOSAIC: `<div class="mosaic mosaic--${Math.min(stills.length, 5)}">${tiles}</div>${stills.length > 1 ? `<button class="btn btn-secondary btn-small mosaic-all" type="button" data-open-photo="0">Show all ${stills.length} photos</button>` : ''}`,
    PHOTOS_JSON: escapeHTML(JSON.stringify(stills.map((s) => ({ src: publicPath(s.src), srcset: responsiveSrcset(s.src), alt: s.alt })))),
    BOOK_CARD: book,
    BOOK_BAR: pkg ? `<div class="book-bar"><p><strong>From ${esc(usd(pkg.price))}</strong><span>${esc(pkg.name)}</span></p><a class="btn btn-primary btn-small" href="${contact}">Start a similar project</a></div>` : '',
    HOST_ROW: `<a class="host-row" href="/about/">${site.profile && site.profile.photo ? `<img src="${esc(site.profile.photo)}" width="640" height="640" alt="" loading="lazy" decoding="async">` : ''}<span><strong>Designed by Kasun Ranawake</strong><span>${esc((site.profile && site.profile.role) || 'Brand identity designer')}</span></span></a>`
  };
}

function assertNoPlaceholders(html, page) {
  const left = html.match(/\{\{[A-Z0-9_]+\}\}/g);
  if (left) throw new Error(`Unresolved placeholder(s) in ${page}: ${[...new Set(left)].join(', ')}`);
}


const ASSET_VERSION = Date.now().toString(36);
// Redesign 2026-12-18 (owner: "like Apple, Figma, Notion and Airbnb designers built it"): one typeface, Inter.
// The small inline script sets dark mode before the first paint (no white flash); build.js fingerprints it for the CSP.
const headAssets = () => `<script>try{if(localStorage.getItem('kasun-theme')==='dark')document.documentElement.dataset.theme='dark'}catch(e){}</script>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:opsz,wght@14..32,400..600&family=IBM+Plex+Mono&display=swap" rel="stylesheet">
  <link rel="icon" href="/favicon.ico" sizes="32x32">
  <link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/assets/css/site.css?v=${ASSET_VERSION}">`;
const ICONS = {
  moon: '<svg class="icon icon-moon" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/></svg>',
  sun: '<svg class="icon icon-sun" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  menu: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h16M4 16h16"/></svg>',
  close: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>'
};
// The site's main links, in one place: header, phone menu and footer all use this list.
const NAV = [['/#work', 'work', 'Work'], ['/services/', 'services', 'Services'], ['/about/', 'about', 'Studio'], ['/contact/', 'contact', 'Contact']];
const headerHTML = () => `<a class="skip-link" href="#main">Skip to content</a>
    <header class="site-header">
      <div class="site-header-in">
        <a class="site-logo" href="/" aria-label="Kasun Ranawake, home">Kasun Ranawake</a>
        <nav class="site-nav" aria-label="Main navigation">${NAV.slice(0, 3).map(([href, key, label]) => `<a href="${href}" data-nav="${key}">${label}</a>`).join('')}</nav>
        <div class="header-actions">
          <button class="icon-btn theme-toggle" type="button" aria-label="Switch to dark mode" aria-pressed="false">${ICONS.moon}${ICONS.sun}</button>
          <a class="btn btn-primary btn-small header-cta" href="/contact/" data-nav="contact">Contact</a>
          <button class="icon-btn menu-toggle" type="button" aria-expanded="false" aria-controls="site-menu" aria-label="Open menu">${ICONS.menu}</button>
        </div>
      </div>
    </header>
    <div class="site-menu" id="site-menu" role="dialog" aria-modal="true" aria-label="Menu" hidden>
      <div class="site-menu-top"><a class="site-logo" href="/">Kasun Ranawake</a><button class="icon-btn" type="button" data-menu-close aria-label="Close menu">${ICONS.close}</button></div>
      <nav class="site-menu-nav" aria-label="Menu links">${NAV.map(([href, key, label]) => `<a href="${href}" data-nav="${key}">${label}</a>`).join('')}</nav>
    </div>`;
// SITE-WIDE FOOTER RULE: this is the only footer markup for the whole site (every template uses {{FOOTER}}).
const footerHTML = (site) => `<footer class="site-footer" aria-label="Practice information">
      <div class="wrap">
        <div class="footer-grid">
          <div class="footer-brand">
            <a class="site-logo" href="/">Kasun Ranawake</a>
            <p>Independent design practice for brand identity and art direction. Working with clients worldwide.</p>
          </div>
          <div class="footer-col"><h2>Site</h2><ul>${NAV.map(([href, , label]) => `<li><a href="${href}">${label}</a></li>`).join('')}</ul></div>
          <div class="footer-col"><h2>Follow</h2><ul>${(site.socials || []).map((s) => `<li><a href="${escapeHTML(s.url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(s.label)}</a></li>`).join('')}</ul></div>
          <div class="footer-col"><h2>Studio</h2><ul><li>Colombo, Sri Lanka</li><li><span class="footer-clock"><span class="footer-clock-dot" aria-hidden="true"></span><time data-local-time>GMT+5:30</time></span></li></ul></div>
        </div>
        <div class="footer-bottom"><span>© <span data-year>${new Date().getFullYear()}</span> Kasun Ranawake</span><span>Brand identity and art direction</span></div>
      </div>
    </footer>`;
// Closing invitation used at the end of every page except Contact (one component).
const ctaHTML = () => `<section class="cta" aria-labelledby="cta-title">
        <div class="wrap">
          <h2 id="cta-title">Have a project in mind?</h2>
          <p class="lead">Tell me about your business and what you need. I'll reply with next steps and a quote.</p>
          <div class="actions"><a class="btn btn-primary" href="/contact/">Start a project</a><a class="btn btn-secondary" href="/services/">See services and prices</a></div>
        </div>
      </section>`;
const shell = (html, site) => html
  .replaceAll('{{HEAD_ASSETS}}', () => headAssets())
  .replaceAll('{{HEADER}}', () => headerHTML(site))
  .replaceAll('{{FOOTER}}', () => footerHTML(site))
  .replaceAll('{{CTA}}', () => ctaHTML())
  .replaceAll('{{ASSET_VERSION}}', ASSET_VERSION);

// Branded share image (1200x630, KASUN RANAWAKE in Bebas) for home, Work, Studio and 404. Project pages keep their own cover.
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
  ...(site.aboutHeadline ? { description: String(site.aboutHeadline) } : {}),
  ...((site.capabilities || []).filter(Boolean).length ? { knowsAbout: site.capabilities.filter(Boolean).map(String) } : {}),
  sameAs: (site.socials || []).map((s) => s.url).filter(Boolean)
});
const websiteNode = () => ({ '@type': 'WebSite', '@id': WEBSITE_ID, url: `${BASE_URL}/`, name: 'Kasun Ranawake', publisher: { '@id': PERSON_ID } });
const breadcrumbs = (items) => ({ '@type': 'BreadcrumbList', itemListElement: items.map(([name, url], i) => ({ '@type': 'ListItem', position: i + 1, name, item: url })) });

// Still images of a project in page order (a film counts as its poster): for card swiping, the mosaic and the viewer.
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
const lineFor = (project) => [project.discipline || categoryLabel(project.category), /^self[- ]initiated$/i.test(String(project.client || '').trim()) ? 'Self-initiated' : ''].filter(Boolean).join(' · ');
// Project card (Airbnb-style), one component for the homepage grid and "More work": up to five images you can
// swipe (or step with the arrows on hover), dots showing where you are, then title, year and discipline.
// If the hero is a film (Name-00.mp4) the first slide plays it muted on a loop (owner rule 2026-12-14).
// Images turn monochrome on hover (owner rule 2026-12-14). The text is the one accessible link; the image links
// repeat it for mouse and touch, hidden from screen readers.
function renderProjectCard(project, index, heading = 'h3') {
  const esc = escapeHTML;
  const href = `/projects/${esc(project.slug)}/`;
  const heroItem = orderedProjectMedia(project)[0];
  const stills = projectStills(project).slice(0, 5);
  const sizes = '(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 420px';
  const slides = stills.map((s, i) => (i === 0 && heroItem && heroItem.type === 'video'
    ? `<video src="${esc(publicPath(gallerySource(heroItem)))}" poster="${esc(publicPath(s.src))}" autoplay muted loop playsinline preload="metadata"></video>`
    : imgTag(s.src, s.alt, sizes)));
  const many = slides.length > 1;
  return `<article class="work-card" data-category="${esc(project.category || 'other')}">
          <div class="card-media"${many ? ' data-carousel' : ''}>
            <div class="card-track">${slides.map((m) => `<a class="card-slide" href="${href}" tabindex="-1" aria-hidden="true">${m}</a>`).join('')}</div>
            ${many ? `<button class="card-arrow card-arrow--prev" type="button" data-carousel-prev aria-label="Previous image of ${esc(project.title)}"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg></button>
            <button class="card-arrow card-arrow--next" type="button" data-carousel-next aria-label="Next image of ${esc(project.title)}"><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg></button>
            <div class="card-dots" aria-hidden="true">${slides.map((_, i) => `<span${i === 0 ? ' class="is-on"' : ''}></span>`).join('')}</div>` : ''}
          </div>
          <a class="work-link" href="${href}">
            <span class="work-meta"><${heading} class="work-title">${esc(project.title)}</${heading}><span class="work-year">${esc(project.year || '')}</span></span>
            <span class="work-line">${esc(lineFor(project))}</span>
          </a>
        </article>`;
}
// Homepage feature (Apple-style): the newest project's hero, large, with its name and a link under it.
function renderFeature(project) {
  const esc = escapeHTML;
  const href = `/projects/${esc(project.slug)}/`;
  const heroItem = orderedProjectMedia(project)[0];
  const still = projectHeroStill(project);
  // Owner 2026-12-19: the latest project's images as a fast slideshow (site.js steps it; reduced motion keeps the
  // first image). With a single image it falls back to the hero (a 00 film plays as before).
  const stills = projectStills(project).slice(0, 6);
  const media = stills.length > 1
    ? `<span class="feature-slides" data-slides>${stills.map((s, i) => imgTag(s.src, s.alt, '(max-width: 1160px) 100vw, 1160px', { lazy: false, high: i === 0 }).replace('<img ', `<img class="${i === 0 ? 'is-on' : ''}" `)).join('')}</span>`
    : heroItem && heroItem.type === 'video'
      ? `<video src="${esc(publicPath(gallerySource(heroItem)))}" poster="${esc(publicPath(still.src))}" autoplay muted loop playsinline preload="metadata" aria-hidden="true"></video>`
      : imgTag(still.src, still.alt, '(max-width: 1440px) 100vw, 1440px', { lazy: false, high: true });
  return `<a class="feature-media" href="${href}" tabindex="-1" aria-hidden="true">${media}</a>
        <div class="feature-caption">
          <p class="kicker">Latest work</p>
          <h2 class="feature-title">${esc(project.title)}</h2>
          <p class="feature-line">${esc(lineFor(project))}</p>
          <a class="link" href="${href}">View the case study</a>
        </div>`;
}
// Category chips above the work grid (only when there are two or more categories).
function renderChips(projects) {
  const counts = new Map();
  projects.forEach((p) => counts.set(p.category || 'other', (counts.get(p.category || 'other') || 0) + 1));
  if (counts.size < 2) return '';
  return `<div class="chips"><div class="chips-in" role="group" aria-label="Show projects by type" data-chips><button class="chip" type="button" data-filter="all" aria-pressed="true">All</button>${[...counts].map(([c]) => `<button class="chip" type="button" data-filter="${escapeHTML(c)}" aria-pressed="false">${escapeHTML(categoryLabel(c))}</button>`).join('')}</div></div>`;
}
// The designer card (Airbnb host card): portrait, name, role and three facts from site.json "profile".
function renderHostCard(site, size = 'large') {
  const p = site.profile || {};
  const facts = (Array.isArray(p.facts) ? p.facts : []).filter((f) => f && f.value && f.label).slice(0, 3);
  return `<div class="host-card host-card--${size}">
            <div class="host-id">
              ${p.photo ? `<img class="host-photo" src="${escapeHTML(p.photo)}" width="640" height="640" alt="Kasun Ranawake" loading="lazy" decoding="async">` : ''}
              <p class="host-name">Kasun Ranawake</p>
              <p class="host-role">${escapeHTML(p.role || 'Brand identity designer')}</p>
            </div>
            ${facts.length ? `<dl class="host-facts">${facts.map((f) => `<div><dt>${escapeHTML(f.label)}</dt><dd>${escapeHTML(f.value)}</dd></div>`).join('')}</dl>` : ''}
          </div>`;
}
// Services on the homepage (owner 2026-12-19: the tiles looked generic): a list of rows, each with a project still as
// a thumbnail, the time tag, the name (links to its card on /services/), the summary, "From $…" and a Start button.
// The package marked "featured" in site.json is the dark row with a "Recommended" badge, as on the Services page.
const renderTiles = (data, projects = []) => data.packages.map((p, i) => {
  const still = projects.length ? projectHeroStill(projects[i % projects.length]) : null;
  return `<article class="svc${p.featured ? ' svc--featured' : ''}">
            ${still ? `<img class="svc-thumb" src="${escapeHTML(publicPath(still.src))}" alt="" width="336" height="252" loading="lazy" decoding="async">` : '<span class="svc-thumb" aria-hidden="true"></span>'}
            <div class="svc-main">
              <div class="svc-meta"><span class="tag">${escapeHTML(p.time)}</span>${p.featured ? '<span class="svc-badge">Recommended</span>' : ''}</div>
              <h3 class="svc-name"><a href="/services/#${slugOf(p.name)}">${escapeHTML(p.name)}</a></h3>
              <p class="svc-summary">${escapeHTML(p.summary)}</p>
            </div>
            <div class="svc-side">
              <p class="svc-price"><span>From</span><strong>${escapeHTML(usd(p.price))}</strong></p>
              <a class="btn ${p.featured ? 'svc-btn--light' : 'btn-secondary'}" href="/contact/?package=${encodeURIComponent(p.name)}" aria-label="Start with ${escapeHTML(p.name)}">Start</a>
            </div>
          </article>`;
}).join('\n          ');
// "Meet your designer" (homepage, and Studio with studio:true). Owner 2026-12-19, second pass ("texts sound like
// placeholders", no Ogilvy, smaller photo, a different idea on phones): a brand-guidelines spec sheet. The portrait
// sits small in the middle of a faint grid; the facts are annotation cards joined to the photo by elbow callout lines
// with dots; "What I do" is the dark card; an availability pill sits on the photo. Copy: profile.intro and
// profile.facts ({value, label, icon: years|direct|globe}) in site.json. Phones get a bento grid of colour widgets (CSS).
const MEET_ICON = {
  years: '<svg class="meet-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 16l5-5 4 4 7-7"/><path d="M15 8h5v5"/></svg>',
  globe: '<svg class="meet-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 2.7 3.9 5.7 3.9 9s-1.3 6.3-3.9 9c-2.6-2.7-3.9-5.7-3.9-9S9.4 5.7 12 3z"/></svg>'
};
function renderDesigner(site, opts = {}) {
  const p = site.profile || {};
  const facts = (Array.isArray(p.facts) ? p.facts : []).filter((f) => f && f.value && f.label).slice(0, 3);
  const what = (Array.isArray(site.capabilities) ? site.capabilities : []).map((c) => String(c || '').trim()).filter(Boolean).slice(0, 3);
  const open = (site.experience || []).some((e) => (e.details || []).some((d) => /open for new/i.test(String(d))));
  // Owner 2026-12-19, third pass (widget reference: soft green and blue cards, small round dark icons, no year ticks):
  // each fact is a widget with a small topic tag and, top right, a round dark icon (years, globe) or, for "direct",
  // the designer's photo overlapping a "You" circle.
  const KIND = { years: { tone: 'mint', tag: 'Experience' }, direct: { tone: 'plain', tag: 'Working together' }, globe: { tone: 'sky', tag: 'Clients' } };
  const kindOf = (f) => { const n = parseInt(f.value, 10); return KIND[f.icon] ? f.icon : (Number.isFinite(n) && n > 0 ? 'years' : 'globe'); };
  const corner = (kind) => kind === 'direct'
    ? `<span class="meet-pair" aria-hidden="true">${p.photo ? `<img src="${escapeHTML(p.photo)}" alt="" width="64" height="64" loading="lazy" decoding="async">` : ''}<i>You</i></span>`
    : `<span class="meet-badge" aria-hidden="true">${MEET_ICON[kind]}</span>`;
  const factCards = facts.map((f, i) => { const k = kindOf(f); return `<li class="meet-card meet-card--${i + 1} meet-card--${KIND[k].tone}"><span class="meet-top"><span class="meet-tag">${KIND[k].tag}</span>${corner(k)}</span><strong>${escapeHTML(f.value)}</strong><span class="meet-label">${escapeHTML(f.label)}</span></li>`; }).join('');
  return `<div class="meet">
          <div class="meet-head">
            <p class="pill-label">Meet your designer</p>
            <h2 class="meet-title" id="designer-title">Kasun Ranawake <span class="soft">${escapeHTML(p.role || 'Brand identity designer')}</span></h2>
            ${!opts.studio && p.intro ? `<p class="meet-intro">${escapeHTML(p.intro)}</p>` : ''}
          </div>
          <div class="meet-stage">
            ${p.photo ? `<figure class="meet-photo"><img src="${escapeHTML(p.photo)}" width="640" height="640" alt="Kasun Ranawake" loading="lazy" decoding="async">${open ? '<p class="meet-open"><span aria-hidden="true"></span>Open for new projects</p>' : ''}</figure>` : ''}
            <svg class="meet-lines" viewBox="0 0 1040 480" aria-hidden="true"><path d="M340 106H372V150H412"/><path d="M700 146H668V196H628"/><path d="M690 336H628"/><path d="M370 316H412"/><path class="meet-dot-ring" d="M412 150h0M628 196h0M628 336h0M412 316h0"/><path class="meet-dot" d="M412 150h0M628 196h0M628 336h0M412 316h0"/></svg>
            ${factCards ? `<ul class="meet-facts">${factCards}</ul>` : ''}
            ${what.length ? `<div class="meet-card meet-card--dark"><p class="meet-tag">What I do</p><ul class="meet-skills">${what.map((c) => `<li>${escapeHTML(c)}</li>`).join('')}</ul></div>` : ''}
          </div>
          <div class="actions"><a class="btn btn-primary" href="/contact/">Start a project</a>${opts.studio ? '' : '<a class="btn btn-secondary" href="/about/">More about the studio</a>'}</div>
        </div>`;
}
// Homepage top background (owner 2026-12-19, moving into web design): a faint grid of 120px cells, twinkling plus
// signs, a top row of design things and pixel-art web-design icons (cursor, browser window, code, crop corners, pencil)
// drawn from the maps below. Decorative only (aria-hidden); positions and motion live in site.css (.hb-*).
const PIXEL = {
  cursor: ['X.........', 'XX........', 'XXX.......', 'XXXX......', 'XXXXX.....', 'XXXXXX....', 'XXXXXXX...', 'XXXXXXXX..', 'XXXXXXXXX.', 'XXXXXX....', 'XXX.XXX...', 'XX..XXX...', 'X....XXX..', '.....XXX..', '......XX..'],
  browser: ['XXXXXXXXXXXXXXXX', 'X..............X', 'X.X.X.X........X', 'X..............X', 'XXXXXXXXXXXXXXXX', 'X..............X', 'X.XXXXX........X', 'X..............X', 'X.XXXXXXXXX....X', 'X.XXXXXXX......X', 'X..............X', 'XXXXXXXXXXXXXXXX'],
  code: ['...X......X.X...', '..X......X...X..', '.X.......X....X.', 'X.......X......X', '.X.....X......X.', '..X....X.....X..', '...X..X.....X...'],
  crop: ['XXXX........', 'X...........', 'X...........', 'X...........', '............', '............', '............', '............', '...........X', '...........X', '...........X', '........XXXX'],
  pencil: ['..........XX.', '.........X..X', '........X..X.', '.......X..X..', '......X..X...', '.....X..X....', '....X..X.....', '...X..X......', '..X..X.......', '.X.XX........', '.XX..........', 'X............'],
  plus: ['..X..', '..X..', 'XXXXX', '..X..', '..X..'],
  toggleOn: ['.XXXXXXXXXXXX.', 'X............X', 'X.......XXXX.X', 'X.......XXXX.X', 'X.......XXXX.X', 'X.......XXXX.X', 'X............X', '.XXXXXXXXXXXX.'],
  toggleOff: ['.XXXXXXXXXXXX.', 'X............X', 'X.XXXX.......X', 'X.XXXX.......X', 'X.XXXX.......X', 'X.XXXX.......X', 'X............X', '.XXXXXXXXXXXX.'],
  swatch: ['XXXX.XXXX.XXXX', 'XXXX.X.XX.X..X', 'XXXX.XX.X.X..X', 'XXXX.XXXX.XXXX'],
  bezier: ['........XXXXX........', 'XXX.....X...X.....XXX', 'XXXXXXXXX...XXXXXXXXX', 'XXX.....X...X.....XXX', '........XXXXX........']
};
const pixelSVG = (rows, scale) => {
  const w = rows[0].length, h = rows.length;
  const rects = rows.flatMap((row, y) => [...row.matchAll(/X+/g)].map((m) => `<rect x="${m.index}" y="${y}" width="${m[0].length}" height="1"/>`)).join('');
  return `<svg viewBox="0 0 ${w} ${h}" width="${w * scale}" height="${h * scale}" shape-rendering="crispEdges">${rects}</svg>`;
};
function renderHeroBg() {
  const icon = (name) => `<span class="hb-item hb-icon hb-${name}">${pixelSVG(PIXEL[name], 2.5)}</span>`;
  const plusGroup = (n) => `<span class="hb-item hb-plus hb-plus--${n}">${[0, 1, 2, 3].map(() => pixelSVG(PIXEL.plus, 2.5)).join('')}</span>`;
  // Top-right row (owner 2026-12-19 replaced the year): a type specimen, a toggle switch that flips, colour swatches and
  // a Bezier node.
  const row = `<span class="hb-item hb-type">Aa</span><span class="hb-item hb-toggle">${pixelSVG(PIXEL.toggleOn, 2.5).replace('<svg ', '<svg class="hb-on" ')}${pixelSVG(PIXEL.toggleOff, 2.5).replace('<svg ', '<svg class="hb-off" ')}</span>${icon('swatch')}${icon('bezier')}`;
  return `<div class="hero-bg" aria-hidden="true">${row}${['cursor', 'browser', 'code', 'crop', 'pencil'].map(icon).join('')}${[1, 2, 3].map(plusGroup).join('')}</div>`;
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
// Studio page: experience as rows (company, role and period, one line of detail).
// Older entries that only have "Company, Role" in `role` are still supported.
const renderExperience = (site) => (site.experience || []).map((e) => {
  let company = String(e.company || '').trim();
  let role = String(e.role || '').trim();
  if (!company && role.includes(',')) {
    const parts = role.split(',').map((part) => part.trim());
    company = parts[0];
    role = parts.slice(1).join(', ');
  }
  const details = Array.isArray(e.details) ? e.details.filter(Boolean).join(' ') : String(e.details || '');
  return `<li class="row"><div class="row-main"><h3>${escapeHTML(company.replace(/\.$/, ''))}</h3>${details ? `<p>${escapeHTML(details)}</p>` : ''}</div><div class="row-side">${escapeHTML(role)}${e.period ? `<span>${escapeHTML(e.period)}</span>` : ''}</div></li>`;
}).join('');
const renderCapabilities = (site) => (site.capabilities || []).filter(Boolean).map((c) => '<li>' + escapeHTML(c) + '</li>').join('');

// ---------- Services page (/services/, owner 2026-12-18) ----------
// Packages with "from" prices in US dollars, the process, terms, client words (when there are any) and
// questions. All text comes from data/site.json (editable on the panel's Site text page).
const usd = (n) => `$${Number(n).toLocaleString('en-US')}`;
const cleanList = (list) => (Array.isArray(list) ? list : []).map((s) => String(s || '').trim()).filter(Boolean);
const slugOf = (s) => String(s).toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function servicesData(site) {
  const packages = (Array.isArray(site.packages) ? site.packages : [])
    .filter((p) => p && String(p.name || '').trim() && Number(p.price) > 0)
    .map((p) => ({ name: String(p.name).trim(), price: Math.round(Number(p.price)), time: String(p.time || '').trim(), summary: String(p.summary || '').trim(), includes: cleanList(p.includes), featured: p.featured === true }));
  const faq = (Array.isArray(site.faq) ? site.faq : []).filter((f) => f && String(f.q || '').trim() && String(f.a || '').trim()).map((f) => ({ q: String(f.q).trim(), a: String(f.a).trim() }));
  const testimonials = (Array.isArray(site.testimonials) ? site.testimonials : []).filter((t) => t && String(t.quote || '').trim() && String(t.name || '').trim())
    .map((t) => ({ quote: String(t.quote).trim(), name: String(t.name).trim(), detail: String(t.detail || '').trim(), project: String(t.project || '').trim() }));
  return { packages, faq, testimonials, process: cleanList(site.process), terms: cleanList(site.terms) };
}
// The packages as a short price list (homepage): name, time, "From $…", linking to the Services page.
const renderPriceList = (data) => data.packages.map((p) => `<li><a class="price-row" href="/services/#${slugOf(p.name)}"><span class="price-name">${escapeHTML(p.name)}</span><span class="price-time">${escapeHTML(p.time)}</span><span class="price-from">From ${escapeHTML(usd(p.price))}</span></a></li>`).join('');
// Client words: shown on Services (and the homepage) once there is at least one.
// Owner 2026-12-19: five small stars (all three Upwork reviews are 5.0), the client's initials as a small mark, and the
// first review (panel order) as the large slate lead card when there are three or more.
const STAR = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 1.8l2.4 5 5.4.7-4 3.8 1 5.4L10 14.1l-4.8 2.6 1-5.4-4-3.8 5.4-.7z"/></svg>';
const initialsOf = (name) => { const w = String(name).trim().split(/\s+/); return ((w[0] || '')[0] + (w.length > 1 ? w[w.length - 1][0] : '')).toUpperCase(); };
const renderQuotes = (data) => data.testimonials.map((t, i) => `<figure class="quote${i === 0 && data.testimonials.length >= 3 ? ' quote--lead' : ''}">
            <div class="quote-head"><p class="quote-rating"><span class="quote-stars">${STAR.repeat(5)}</span><span class="visually-hidden">Rated 5 out of 5</span><span aria-hidden="true">5.0</span> on Upwork</p>${t.project ? `<span class="tag">${escapeHTML(t.project)}</span>` : ''}</div>
            <blockquote><p>${escapeHTML(t.quote)}</p></blockquote>
            <figcaption><span class="quote-mark" aria-hidden="true">${escapeHTML(initialsOf(t.name))}</span><span class="quote-who"><strong>${escapeHTML(t.name)}</strong>${t.detail ? `<span>${escapeHTML(t.detail)}</span>` : ''}</span></figcaption>
          </figure>`).join('\n          ');
// Where the reviews come from (the Upwork profile in site.json socials), shown under the section title.
const quotesSource = (site) => { const up = (site.socials || []).find((s) => /upwork/i.test(String(s.label))); return up ? `<p class="section-note">From client reviews on <a href="${escapeHTML(up.url)}" target="_blank" rel="noopener noreferrer">Upwork</a></p>` : ''; };
function buildServicesPage(site, personLD) {
  const esc = escapeHTML;
  const data = servicesData(site);
  if (!data.packages.length) throw new Error('data/site.json: the Services page needs at least one package with a name and a price.');
  const pageURL = `${BASE_URL}/services/`;
  const lowest = Math.min(...data.packages.map((p) => p.price));
  const title = 'Brand Identity & Logo Design Services | Kasun Ranawake';
  const description = `Brand identity and logo design packages for businesses worldwide, from ${usd(lowest)}. Clear scope, two rounds of changes, by ex-Ogilvy Art Director Kasun Ranawake.`;
  // Each package is a card (equal-height flex columns; the summary keeps a minimum height so prices and lists start
  // level). The package marked "featured" in site.json is the dark recommended card. An "Everything in …" line is
  // its own row above the list. The button takes the package name to the Contact page (it fills the email subject).
  const CLOCK = '<svg class="plan-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
  const CHECK = '<svg class="plan-mark" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="9"/><path d="M6.2 10.3l2.5 2.5 5.1-5.3"/></svg>';
  const PLUS = '<svg class="plan-mark plan-mark--square" viewBox="0 0 22 22" aria-hidden="true"><rect x="1" y="1" width="20" height="20" rx="5.5"/><path d="M11 7v8M7 11h8"/></svg>';
  const packagesHTML = data.packages.map((p) => {
    const base = p.includes.find((x) => /^everything in\b/i.test(x));
    const items = p.includes.filter((x) => x !== base);
    return `<article class="plan${p.featured ? ' plan--featured' : ''}" id="${slugOf(p.name)}" aria-labelledby="plan-${slugOf(p.name)}">
            <div class="plan-top">${p.time ? `<p class="plan-time">${CLOCK}${esc(p.time)}</p>` : ''}${p.featured ? '<span class="plan-badge">Recommended</span>' : ''}</div>
            <h2 class="plan-name" id="plan-${slugOf(p.name)}">${esc(p.name)}</h2>
            <p class="plan-summary">${esc(p.summary)}</p>
            <p class="plan-price"><span>From</span><strong>${esc(usd(p.price))}</strong><span>USD</span></p>
            <div class="plan-body">${base ? `<p class="plan-base">${PLUS}<span>${esc(base)}</span></p>` : ''}
            <ul class="plan-list" aria-label="Included">${items.map((x) => `<li>${CHECK}<span>${esc(x)}</span></li>`).join('')}</ul></div>
            <a class="btn plan-btn" href="/contact/?package=${encodeURIComponent(p.name)}">Start with ${esc(p.name)}</a>
          </article>`;
  }).join('\n          ');
  const processHTML = data.process.map((s, i) => `<li><span class="step-num">${i + 1}</span><p>${esc(s)}</p></li>`).join('');
  const termsHTML = data.terms.map((s) => `<li>${esc(s)}</li>`).join('');
  const faqHTML = data.faq.map((f) => `<details class="faq-item"><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join('\n          ');
  const testimonialsHTML = data.testimonials.length ? `<section class="section" aria-labelledby="quotes-title">
        <div class="wrap">
          <div class="section-head section-head--center"><h2 class="section-title" id="quotes-title">Client words</h2>${quotesSource(site)}</div>
          <div class="quotes">${renderQuotes(data)}</div>
        </div>
      </section>` : '';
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
    CONTACT_LEAD: esc(site.servicesCta || 'Tell me about your business and what you need. I\'ll reply with next steps and a quote.'),
    PRICE_LIST: renderPriceList(data),
    PACKAGE_OPTIONS: data.packages.map((p) => `<option>${esc(p.name)}</option>`).join(''),
    HOST_CARD: renderHostCard(site, 'small'),
    SOCIALS_INLINE: (site.socials || []).map((s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.label)}</a>`).join(', ')
  };
  for (const [key, value] of Object.entries(fill)) html = html.replaceAll(`{{${key}}}`, () => value);
  assertNoPlaceholders(html, 'contact');
  write('contact/index.html', html);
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

function main() {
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

  // Homepage (owner 2026-12-18; Apple, Airbnb and Notion direction): centred headline; the newest project large (Apple);
  // the work as swipeable cards with type chips, three to a row, six at a time (Airbnb); the designer card; service tiles;
  // client words (only when there are any); the belief line; the invitation.
  const homeLD = { '@context': 'https://schema.org', '@graph': [personNode(site), websiteNode(),
    { '@type': 'ItemList', '@id': `${BASE_URL}/#work`, name: 'Selected work', itemListElement: orderedProjects.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: `${BASE_URL}/projects/${p.slug}/`, name: p.title })) }] };
  const home = shell(read('index.html'), site)
    .replaceAll('{{HOMEPAGE_DESCRIPTION}}', () => esc(site.metaDescription || 'Selected brand identity, art direction and visual design projects by Kasun Ranawake, an independent designer with over ten years of experience.'))
    .replaceAll('{{HOMEPAGE_IMAGE}}', SHARE_IMAGE)
    .replace('{{PERSON_SCHEMA}}', () => ldJSON(homeLD))
    .replace('{{WORK_COUNT}}', `${orderedProjects.length} project${orderedProjects.length === 1 ? '' : 's'}`)
    .replace('{{PROJECT_GRID}}', () => orderedProjects.map((p, i) => renderProjectCard(p, i, 'h3')).join('\n        '))
    .replace('{{FEATURE}}', () => renderFeature(orderedProjects[0]))
    .replace('{{CHIPS}}', () => renderChips(orderedProjects))
    .replace('{{TILES}}', () => renderTiles(services, orderedProjects))
    .replace('{{DESIGNER}}', () => renderDesigner(site))
    .replace('{{HERO_BG}}', () => renderHeroBg())
    .replace('{{QUOTES}}', () => (services.testimonials.length ? `<section class="section" aria-labelledby="home-quotes"><div class="wrap"><div class="section-head section-head--center"><h2 class="section-title" id="home-quotes">Client words</h2>${quotesSource(site)}</div><div class="quotes">${renderQuotes(services)}</div></div></section>` : ''));
  out('index.html', home);

  const aboutPage = shell(read('about-template.html'), site)
    .replace('{{ABOUT_HEADLINE}}', () => esc(site.aboutHeadline || 'Kasun Ranawake is a brand identity designer and art director.'))
    .replace('{{ABOUT_INTRO}}', () => esc(site.aboutIntro || ''))
    .replace('{{DESIGNER}}', () => renderDesigner(site, { studio: true }))
    .replace('{{ABOUT_APPROACH}}', () => esc(site.aboutApproach || ''))
    .replace('{{CAPABILITIES}}', () => renderCapabilities(site))
    .replace('{{PRINCIPLES_HTML}}', () => {
      const items = (site.principles || []).map((p) => String(p || '').trim()).filter(Boolean);
      return items.length ? `<ol class="principles">${items.map((p, i) => `<li><span class="step-num">${i + 1}</span><p>${escapeHTML(p)}</p></li>`).join('')}</ol>` : '';
    })
    .replace('{{EXPERIENCE_LIST}}', () => renderExperience(site))
    .replaceAll('{{OG_IMAGE}}', SHARE_IMAGE)
    .replace('{{JSON_LD}}', () => ldJSON({ '@context': 'https://schema.org', '@graph': [
      { '@type': 'ProfilePage', '@id': `${BASE_URL}/about/#page`, url: `${BASE_URL}/about/`, name: 'Studio | Kasun Ranawake, Brand Identity & Art Direction',
        isPartOf: { '@id': WEBSITE_ID }, mainEntity: { '@id': PERSON_ID } },
      personNode(site), websiteNode(),
      breadcrumbs([['Home', `${BASE_URL}/`], ['Studio', `${BASE_URL}/about/`]])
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
    .replace('{{MAIN}}', `<section class="page-hero page-hero--center" aria-labelledby="nf-title">
        <div class="wrap">
          <p class="kicker">404</p>
          <h1 id="nf-title">This page doesn't exist.</h1>
          <p class="lead">The address may have changed. These will get you back on track.</p>
          <div class="actions"><a class="btn btn-primary" href="/">Home and work</a><a class="btn btn-secondary" href="/services/">Services</a><a class="btn btn-secondary" href="/contact/">Contact</a></div>
        </div>
      </section>`));

  const projectTemplate = shell(read('project-template.html'), site);
  // Previous/next links follow the Work page order (newest first) and wrap around.
  orderedProjects.forEach((project, index) => buildProjectPage(project, index, orderedProjects, site, projectTemplate));

  // Old addresses from earlier versions of the site, sent somewhere real (the #services section no longer exists).
  // /approach/ was reported as a 404 by Google Search Console (2026-12-15).
  // /projects/ itself has no page (each project lives under it): send it to the Work page (2026-12-18).
  // /services/ is a real page since 2026-12-18 (it used to send people to /about/).
  // /work/ moved onto the homepage (2026-12-18); /contact/ is a real page again (2026-12-18).
  write('_redirects', '/work/ / 301\n/approach/ /about/ 301\n/projects/ / 301\n');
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
  write('_headers', '/*\n  Strict-Transport-Security: max-age=31536000; includeSubDomains\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  X-Frame-Options: SAMEORIGIN\n  Permissions-Policy: camera=(), microphone=(), geolocation=()\n  Content-Security-Policy: ' + csp + '\n\nhttps://:project.pages.dev/*\n  X-Robots-Tag: noindex\n\nhttps://:version.:project.pages.dev/*\n  X-Robots-Tag: noindex\n');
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

main();
