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

function renderMetadata(project) {
  const category = project.discipline || project.category || '';
  const services = String(project.scope || '').split(/\s*[·•]\s*/).map((item) => item.trim()).filter(Boolean);
  const rows = [];
  if (category) rows.push('<div class="detail-row"><span class="detail-label">Discipline</span><span class="detail-value">' + escapeHTML(category) + '</span></div>');
  if (services.length) {
    // Read as a list by screen readers and plain-text tools; looks the same (one item per line).
    const serviceItems = services.map((item) => '<span role="listitem">' + escapeHTML(item) + '</span>').join('');
    rows.push('<div class="detail-row"><span class="detail-label">Scope</span><span class="detail-value detail-services" role="list">' + serviceItems + '</span></div>');
  }
  if (project.year) rows.push('<div class="detail-row"><span class="detail-label">Year</span><span class="detail-value">' + escapeHTML(project.year) + '</span></div>');
  if (project.client && String(project.client).trim()) {
    // A client website (optional, set in the Studio panel) makes the name a link to their site.
    const url = clientURL(project);
    const name = escapeHTML(project.client);
    rows.push('<div class="detail-row"><span class="detail-label">Client</span><span class="detail-value">' + (url ? `<a href="${escapeHTML(url)}" target="_blank" rel="noopener noreferrer">${name}</a>` : name) + '</span></div>');
  }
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
  const sizes = layout === 'full' ? '100vw' : '(max-width: 760px) 100vw, 74vw';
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
      return `<figure class="gallery-item"><div class="gallery-media"><img src="${escapeHTML(publicPath(project.cover))}"${srcset ? ` srcset="${escapeHTML(srcset)}"` : ''} sizes="(max-width: 960px) 100vw, 70vw" width="${dims.w}" height="${dims.h}" alt="${escapeHTML(item.alt)}" ${hero ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async"></div></figure>`;
    }
    const html = renderGalleryItem(item, i, project);
    return hero ? html.replace('loading="lazy"', 'fetchpriority="high"') : html;
  }).join('\n');
}

// Bottom strip on project pages: [← Previous] · [NN / NN] All work · [Next →].
// Wraps around (the last project's Next is the first), so every page has both sides.
function renderProjectNavigation(projects, index) {
  const total = projects.length;
  const pad = (n) => String(n).padStart(2, '0');
  const link = (p, cls, label, rel) => `<a class="pn-item ${cls}" href="/projects/${escapeHTML(p.slug)}/" rel="${rel}"><span class="pn-label">${label}</span><span class="pn-title">${escapeHTML(p.title)}</span></a>`;
  const all = `<a class="pn-item pn-all" href="/work/"><span class="pn-label">[${pad(index + 1)} / ${pad(total)}]</span><span class="pn-title">All work</span></a>`;
  if (total < 2) return all;
  const prev = projects[(index - 1 + total) % total];
  const next = projects[(index + 1) % total];
  return link(prev, 'pn-prev', '[<span aria-hidden="true">← </span>Previous]', 'prev') + all + link(next, 'pn-next', '[Next<span aria-hidden="true"> →</span>]', 'next');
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
    breadcrumbs([['Home', `${BASE_URL}/`], ['Work', `${BASE_URL}/work/`], [project.title, pageURL]])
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
    IDEA_HTML: project.idea && String(project.idea).trim() ? `<h2 class="project-idea-label">[The idea]</h2><p class="project-idea">${escapeHTML(String(project.idea).trim())}</p>` : '',
    METADATA: renderMetadata(project),
    GALLERY: renderProjectMedia(project),
    PROJECT_NAVIGATION: renderProjectNavigation(projects, index),
    AVAILABILITY: escapeHTML(site.availability || ''),
    EMAIL: escapeHTML(site.email || ''),
    SOCIAL_LINKS: socialLinks(site)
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
const phoneTel = (p = '') => 'tel:' + String(p).replace(/[^+\d]/g, '');
const headAssets = () => `<link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=IBM+Plex+Mono&family=Oswald:wght@400;500&display=swap" rel="stylesheet">
  <link rel="icon" href="/favicon.ico" sizes="32x32">
  <link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/assets/css/site.css?v=${ASSET_VERSION}">`;
const headerHTML = (site) => {
  const socialLinks = (site.socials || []).map((item) =>
    `<a href="${escapeHTML(item.url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(item.label)}</a>`
  ).join('');
  return `<a class="skip-link" href="#main">Skip to content</a>
    <div class="scroll-progress" aria-hidden="true"><span></span></div>
    <header class="site-header">
      <nav class="header-group header-group-left" aria-label="Main navigation"><button class="menu-toggle" type="button" aria-expanded="false" aria-controls="site-menu">Menu</button><a href="/work/" data-nav="work">Work</a><a href="/services/" data-nav="services">Services</a><a href="/about/" data-nav="about">Studio</a></nav>
      <a class="wordmark" href="/" aria-label="Kasun Ranawake, home">Kasun Ranawake</a>
      <div class="header-group header-group-right"><button class="header-contact" type="button" data-contact-open aria-haspopup="dialog" aria-controls="contact-panel">Contact</button><button class="theme-toggle" type="button" aria-label="Switch to dark mode" aria-pressed="false">Switch <span class="theme-toggle-mark" aria-hidden="true">◐</span></button></div>
    </header>
    <div class="site-menu" id="site-menu" role="dialog" aria-modal="true" aria-label="Menu" hidden>
      <div class="site-menu-top">
        <button type="button" class="site-menu-close" data-menu-close aria-label="Close menu">[Close]</button>
        <span>© Kasun Ranawake</span>
      </div>
      <nav class="site-menu-nav" aria-label="Menu links">
        <a href="/work/" data-nav="work"><span class="site-menu-num">[01]</span><span class="site-menu-label">Work</span></a>
        <a href="/services/" data-nav="services"><span class="site-menu-num">[02]</span><span class="site-menu-label">Services</span></a>
        <a href="/about/" data-nav="about"><span class="site-menu-num">[03]</span><span class="site-menu-label">Studio</span></a>
        <a href="#contact-panel" class="site-menu-offset" data-contact-open data-menu-contact><span class="site-menu-num">[04]</span><span class="site-menu-label">Contact</span></a>
      </nav>
    </div>
    <section class="contact-panel" id="contact-panel" role="dialog" aria-modal="true" aria-label="Contact Kasun" hidden>
      <div class="contact-panel-top">
        <span>© KASUN RANAWAKE</span>
        <button type="button" class="contact-panel-close" data-contact-close aria-label="Close contact panel">[CLOSE]</button>
      </div>
      <div class="contact-panel-content">
        <div class="contact-panel-intro">
          <p>I work with founders, studios and teams who want a brand with a point of view, and the discipline to keep it.</p>
          <p>Starting something new, or ready to rethink what you have? Tell me about it.</p>
        </div>
        <div class="contact-panel-details">
          <div class="contact-panel-row">
            <span>[New work]</span>
            <a href="mailto:${escapeHTML(site.email || '')}">${escapeHTML(site.email || '')}</a>
          </div>
          <div class="contact-panel-follow">
            <span>FOLLOW</span>
            <nav aria-label="Social links">${socialLinks}</nav>
          </div>
        </div>
      </div>
      <p class="contact-panel-statement" aria-hidden="true">HAVE A PROJECT IN MIND?</p>
    </section>`;
};
// SITE-WIDE FOOTER RULE: this is the only footer markup for the entire site.
// Every page template must pass through shell() and use {{FOOTER}}. Keep the four
// items and their shared alignment here. Do not create page-specific footer markup
// or spacing overrides. The shared-footer--home modifier changes only the corner
// labels' viewport anchoring; it must not change their size, baseline, or offsets.
const footerHTML = (modifier = '') => `<footer class="shared-footer${modifier}" id="contact" aria-label="Practice information">
      <span class="shared-footer__left">INDEPENDENT<br>DESIGN PRACTICE</span>
      <span class="shared-footer__copyright">© <span data-year>${new Date().getFullYear()}</span> KASUN RANAWAKE</span>
      <nav class="shared-footer__nav" aria-label="Footer navigation"><a href="/work/">WORK</a><a href="/about/">STUDIO</a><a href="#contact-panel" data-contact-open>CONTACT</a></nav>
      <span class="shared-footer__right">COLOMBO, SRI LANKA<br><span class="footer-clock"><span class="footer-clock-dot" aria-hidden="true"></span><time data-local-time>GMT+5:30</time></span></span>
    </footer>`;
const shell = (html, site, compactFooter = false) => html
  .replaceAll('{{HEAD_ASSETS}}', () => headAssets())
  .replaceAll('{{HEADER}}', () => headerHTML(site))
  .replaceAll('{{FOOTER}}', () => footerHTML(' shared-footer--home'))
  .replaceAll('{{ASSET_VERSION}}', ASSET_VERSION);

function renderFilters(projects) {
  const categories = [...new Set(projects.map((p) => p.category || 'other'))];
  if (categories.length < 2) return '';
  const buttons = categories.map((c) => `<button type="button" data-filter="${escapeHTML(c)}" aria-pressed="false">${escapeHTML(categoryLabel(c))}</button>`).join('');
  return `<nav class="work-filters" aria-label="Filter projects"><button type="button" data-filter="all" aria-pressed="true">All</button>${buttons}</nav>`;
}
function getHomeReelImages() {
  return fs.readdirSync(path.join(ROOT, 'assets'))
    .filter((name) => /\.(avif|webp|png|jpe?g)$/i.test(name) && !/-(1440|1920)\.(avif|webp|png|jpe?g)$/i.test(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .map((name) => `/assets/${name}`);
}
// Branded share image (1200x630, KASUN RANAWAKE in Bebas) for home, Work, Studio and 404. Project pages keep their own cover.
// It lives in assets/og/ ON PURPOSE: the homepage reel scans top-level assets/ images, and the reel is locked.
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
  ...(site.aboutHeadline ? { description: String(site.aboutHeadline) } : {}),
  ...((site.capabilities || []).filter(Boolean).length ? { knowsAbout: site.capabilities.filter(Boolean).map(String) } : {}),
  sameAs: (site.socials || []).map((s) => s.url).filter(Boolean)
});
const websiteNode = () => ({ '@type': 'WebSite', '@id': WEBSITE_ID, url: `${BASE_URL}/`, name: 'Kasun Ranawake', publisher: { '@id': PERSON_ID } });
const breadcrumbs = (items) => ({ '@type': 'BreadcrumbList', itemListElement: items.map(([name, url], i) => ({ '@type': 'ListItem', position: i + 1, name, item: url })) });

// altMap: image path -> description written in the project data (cover alt or gallery alt), for SEO and screen readers.
function renderHomeSlides(images, altMap = {}) {
  return images.map((src, index) => {
    const esc = escapeHTML;
    const dims = imageSize(src);
    const srcset = responsiveSrcset(src);
    const alt = altMap[publicPath(src)] || '';
    return `<div class="home-reel-slide${index === 0 ? ' is-active' : ''}" data-reel-slide aria-hidden="${index === 0 ? 'false' : 'true'}">
      <div class="home-reel-image">
        <img src="${esc(publicPath(src))}"${srcset ? ` srcset="${esc(srcset)}"` : ''} sizes="(max-width: 700px) 92vw, 82vw" width="${dims.w}" height="${dims.h}" alt="${esc(alt)}" ${index === 0 ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">
      </div>
    </div>`;
  }).join('');
}
function renderProjectCard(project, index) {
  const esc = escapeHTML;
  const thumb = projectHeroStill(project); // the project's hero (first image), not necessarily `cover`
  const heroItem = orderedProjectMedia(project)[0];
  const dims = imageSize(thumb.src);
  const srcset = responsiveSrcset(thumb.src);
  const title = esc(project.title);
  const href = `/projects/${esc(project.slug)}/`;
  // If the project's hero is a film (e.g. Name-00.mp4), the Work card plays that film (muted loop), with the
  // still as its poster; otherwise the card shows the hero image (owner rule 2026-12-14).
  const media = heroItem && heroItem.type === 'video'
    ? `<video src="${esc(publicPath(gallerySource(heroItem)))}" poster="${esc(publicPath(thumb.src))}" autoplay muted loop playsinline preload="metadata" aria-hidden="true"></video>`
    : `<img src="${esc(publicPath(thumb.src))}"${srcset ? ` srcset="${esc(srcset)}"` : ''} sizes="(max-width: 760px) 50vw, 33vw" width="${dims.w}" height="${dims.h}" alt="${esc(thumb.alt)}" ${index === 0 ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">`;
  return `<article class="project-card" data-category="${esc(project.category || 'other')}">
      <p class="project-number" aria-hidden="true">[${String(index + 1).padStart(2, '0')}]</p>
      <a class="project-media" href="${href}" aria-hidden="true" tabindex="-1">
        ${media}
      </a>
      <div class="project-card-copy">
        <div class="project-card-top"><a class="project-title" href="${href}">${title}</a><span class="project-year">${esc(project.year || '')}</span></div>
        <span class="project-discipline">${esc([project.discipline || categoryLabel(project.category), /^self[- ]initiated$/i.test(String(project.client || '').trim()) ? 'Self-initiated' : ''].filter(Boolean).join(' · '))}</span>
      </div>
    </article>`;
}
const renderServices = (site) => (site.services || []).map((s, i) => {
  const panelId = `service-panel-${i + 1}`;
  return `<article class="service-row">
      <h3 class="service-heading"><button class="service-toggle" type="button" aria-expanded="true" aria-controls="${panelId}"><span>${escapeHTML(s.title)}</span><span class="service-number" aria-hidden="true">0${i + 1}</span><span class="service-toggle-icon" aria-hidden="true"></span></button></h3>
      <div class="service-description" id="${panelId}"><p>${escapeHTML(s.description)}</p>${(s.items || []).length ? `<ul class="service-items">${s.items.map((item) => `<li>${escapeHTML(item)}</li>`).join('')}</ul>` : ''}</div>
    </article>`;
}).join('\n');
const renderFacts = (site) => (site.facts || []).map((f) => `<div class="fact"><span class="fact-value">${escapeHTML(f.value)}</span><span class="fact-label">${escapeHTML(f.label)}</span></div>`).join('\n');
// About page index: numbered experience entries, [1] Company. / Role · Period / detail.
// Older entries that only have "Company, Role" in `role` are still supported.
const renderExperience = (site) => (site.experience || []).map((e, i) => {
  let company = String(e.company || '').trim();
  let role = String(e.role || '').trim();
  if (!company && role.includes(',')) {
    const parts = role.split(',').map((part) => part.trim());
    company = parts[0];
    role = parts.slice(1).join(', ');
  }
  const details = Array.isArray(e.details) ? e.details.filter(Boolean).join(' ') : String(e.details || '');
  const meta = [role, e.period].filter(Boolean).map((part) => escapeHTML(part)).join(' · ');
  return '<li><span class="studio-num">[' + (i + 1) + ']</span><div>' +
    '<p class="studio-company">' + escapeHTML(company.replace(/\.$/, '')) + '.</p>' +
    (meta ? '<p class="studio-role">' + meta + '</p>' : '') +
    (details ? '<p class="studio-detail">' + escapeHTML(details) + '</p>' : '') +
  '</div></li>';
}).join('');
const renderCapabilities = (site) => (site.capabilities || []).filter(Boolean).map((c) => '<li>' + escapeHTML(c) + '</li>').join('');

// ---------- Services page (/services/, owner 2026-12-18) ----------
// Packages with "from" prices in US dollars, the process, terms, client words (when there are any) and
// questions. All text comes from data/site.json (editable on the panel's Site text page). It reuses the
// Studio page's components (studio-hero, studio-index, studio-label, studio-principles); only the parts
// the Studio page has no equivalent for have their own classes (services-*), in the Studio page CSS section.
const usd = (n) => `$${Number(n).toLocaleString('en-US')}`;
const cleanList = (list) => (Array.isArray(list) ? list : []).map((s) => String(s || '').trim()).filter(Boolean);
function servicesData(site) {
  const packages = (Array.isArray(site.packages) ? site.packages : [])
    .filter((p) => p && String(p.name || '').trim() && Number(p.price) > 0)
    .map((p) => ({ name: String(p.name).trim(), price: Math.round(Number(p.price)), time: String(p.time || '').trim(), summary: String(p.summary || '').trim(), includes: cleanList(p.includes) }));
  const faq = (Array.isArray(site.faq) ? site.faq : []).filter((f) => f && String(f.q || '').trim() && String(f.a || '').trim()).map((f) => ({ q: String(f.q).trim(), a: String(f.a).trim() }));
  const testimonials = (Array.isArray(site.testimonials) ? site.testimonials : []).filter((t) => t && String(t.quote || '').trim() && String(t.name || '').trim())
    .map((t) => ({ quote: String(t.quote).trim(), name: String(t.name).trim(), detail: String(t.detail || '').trim() }));
  return { packages, faq, testimonials, process: cleanList(site.process), terms: cleanList(site.terms) };
}
function buildServicesPage(site, personLD) {
  const esc = escapeHTML;
  const data = servicesData(site);
  if (!data.packages.length) throw new Error('data/site.json: the Services page needs at least one package with a name and a price.');
  const pageURL = `${BASE_URL}/services/`;
  const lowest = Math.min(...data.packages.map((p) => p.price));
  const title = 'Brand Identity & Logo Design Services | Kasun Ranawake';
  const description = `Brand identity and logo design packages for businesses worldwide, from ${usd(lowest)}. Clear scope, two rounds of changes, by ex-Ogilvy Art Director Kasun Ranawake.`;
  // Each package is a framed table: number and time on top, name, one line, the price, what's included, a button.
  const packagesHTML = data.packages.map((p, i) => `<article class="services-package" aria-labelledby="package-${i + 1}">
          <div class="services-package-top"><span>[${String(i + 1).padStart(2, '0')}]</span>${p.time ? `<span>${esc(p.time)}</span>` : ''}</div>
          <h2 class="services-name" id="package-${i + 1}">${esc(p.name)}</h2>
          <p class="services-summary">${esc(p.summary)}</p>
          <p class="services-price"><span class="services-from">From</span><span class="services-amount">${esc(usd(p.price))}</span></p>
          <ul class="services-list" aria-label="Included">${p.includes.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
          <button class="services-cta" type="button" data-contact-open aria-haspopup="dialog" aria-controls="contact-panel">Start a project</button>
        </article>`).join('\n        ');
  const processHTML = data.process.map((s, i) => `<li><span class="studio-num">${String(i + 1).padStart(2, '0')}</span><span>${esc(s)}</span></li>`).join('');
  const termsHTML = data.terms.map((s) => `<li>${esc(s)}</li>`).join('');
  const faqHTML = data.faq.map((f) => `<div class="services-qa-item"><dt>${esc(f.q)}</dt><dd>${esc(f.a)}</dd></div>`).join('');
  const testimonialsHTML = data.testimonials.length ? `      <section class="studio-index services-quotes" aria-labelledby="quotes-title">
        <h2 id="quotes-title" class="studio-label">[Client words]</h2>
        ${data.testimonials.map((t) => `<figure class="services-quote"><blockquote><p>${esc(t.quote)}</p></blockquote><figcaption>${esc(t.name)}${t.detail ? `, ${esc(t.detail)}` : ''}</figcaption></figure>`).join('\n        ')}
      </section>` : '';
  const jsonLD = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'WebPage', '@id': `${pageURL}#page`, url: pageURL, name: title, isPartOf: { '@id': WEBSITE_ID }, about: { '@id': `${pageURL}#service` } },
    { '@type': 'Service', '@id': `${pageURL}#service`, name: 'Brand identity and logo design', serviceType: 'Brand identity design',
      provider: { '@id': PERSON_ID }, areaServed: 'Worldwide', url: pageURL,
      hasOfferCatalog: { '@type': 'OfferCatalog', name: 'Packages', itemListElement: data.packages.map((p) => ({
        '@type': 'Offer', name: p.name, ...(p.summary ? { description: p.summary } : {}), url: pageURL,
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
    PROCESS: processHTML, TERMS: termsHTML, CTA_TEXT: esc(site.servicesCta || ''),
    TESTIMONIALS: testimonialsHTML, FAQ: faqHTML
  };
  for (const [key, value] of Object.entries(fill)) html = html.replaceAll(`{{${key}}}`, () => value);
  assertNoPlaceholders(html, 'services');
  write('services/index.html', html);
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

  // Projects added through the CMS keep their images in assets/uploads, which the reel folder scan
  // doesn't see. Put their cover and gallery images first (newest project first), then the existing reel.
  // Reel order follows the Work page: each project's images (cover and gallery, in file-number
  // order), newest project first; any other reel images in the assets folder come after.
  const projectReel = orderedProjects.flatMap((project) => {
    const imgs = [project.cover, ...project.gallery.filter((item) => item.type !== 'video').map(gallerySource)]
      .filter((src) => /\.(avif|webp|png|jpe?g)$/i.test(String(src)) && !/-(1440|1920)\./i.test(String(src)));
    const numbered = imgs.every((src) => mediaNumber(src) !== null);
    return (numbered ? imgs.slice().sort((a, b) => mediaNumber(a) - mediaNumber(b)) : imgs).map((src) => publicPath(src));
  });
  const homeReelImages = [...new Set([...projectReel, ...getHomeReelImages().filter((src) => !withheld.has(src))])];
  const home = shell(read('index.html'), site)
    
    .replaceAll('{{HOMEPAGE_DESCRIPTION}}', () => esc(site.metaDescription || 'Selected brand identity, art direction and visual design projects by Kasun Ranawake, an independent designer with over ten years of experience.'))
    .replaceAll('{{HOMEPAGE_IMAGE}}', SHARE_IMAGE)
    .replace('{{PERSON_SCHEMA}}', () => ldJSON(personLD))
    .replace('{{HERO_EYEBROW}}', () => esc(site.heroEyebrow || 'Brand identity & visual design'))
    .replace('{{HERO_TITLE}}', () => esc(site.heroTitle || 'I build brand identities.').replace('art direction', '<em class="hero-italic">art direction</em>').replace('furniture', '<em class="hero-italic">furniture</em>'))
    .replace('{{INTRO_HEADLINE}}', () => esc(site.introHeadline || ''))
    .replaceAll('{{PROJECT_COUNT}}', String(homeReelImages.length).padStart(2, '0'))
    .replace('{{HOME_SLIDES}}', () => {
      const altMap = {};
      orderedProjects.forEach((project) => {
        altMap[publicPath(project.cover)] = project.coverAlt || project.title;
        project.gallery.forEach((item) => { if (item.type !== 'video') altMap[publicPath(gallerySource(item))] = item.alt || project.title; });
      });
      return renderHomeSlides(homeReelImages, altMap);
    })
    .replace('{{FILTERS}}', renderFilters(projects.slice(0, 4)))
    .replace('{{PROJECT_GRID}}', () => orderedProjects.slice(0, 4).map(renderProjectCard).join('\n'))
    .replaceAll('{{ABOUT_STATEMENT}}', () => esc(site.statement || ''))
    .replace('{{FACTS}}', () => renderFacts(site))
    .replace('{{SERVICES_LIST}}', () => renderServices(site));
  out('index.html', home);

  const workPage = shell(read('layout.html'), site)
    .replaceAll('{{TITLE}}', 'Selected Brand Identity Work | Kasun Ranawake')
    .replaceAll('{{DESCRIPTION}}', 'Selected brand identity and art direction from the independent practice of Kasun Ranawake.')
    .replaceAll('{{CANONICAL}}', `${BASE_URL}/work/`)
    .replaceAll('{{OG_IMAGE}}', SHARE_IMAGE)
    .replace('{{ROBOTS}}', '')
    .replace('{{JSON_LD}}', () => ldJSON({ '@context': 'https://schema.org', '@graph': [
      { '@type': 'CollectionPage', '@id': `${BASE_URL}/work/#page`, name: 'Selected Brand Identity Work', url: `${BASE_URL}/work/`,
        isPartOf: { '@id': WEBSITE_ID }, about: { '@id': PERSON_ID },
        mainEntity: { '@type': 'ItemList', itemListElement: orderedProjects.map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: `${BASE_URL}/projects/${p.slug}/`, name: p.title })) } },
      breadcrumbs([['Home', `${BASE_URL}/`], ['Work', `${BASE_URL}/work/`]])
    ] }))
    .replace('{{MAIN}}', `<section class="work-archive" aria-label="Selected work">
      <h1 class="visually-hidden">All projects by Kasun Ranawake</h1>
      <div class="work-page-heading"><p class="work-page-label">Selected work</p></div>
      <div class="project-grid">${orderedProjects.map(renderProjectCard).join('\n')}</div>
    </section>`);
  out('work/index.html', workPage);

  const aboutPage = shell(read('about-template.html'), site)
    .replace('{{ABOUT_HEADLINE}}', () => esc(site.aboutHeadline || 'Kasun Ranawake is a brand identity designer and art director.'))
    .replace('{{ABOUT_INTRO}}', () => esc(site.aboutIntro || ''))
    .replace('{{ABOUT_APPROACH}}', () => esc(site.aboutApproach || ''))
    .replace('{{CAPABILITIES}}', () => renderCapabilities(site))
    .replace('{{PRINCIPLES_HTML}}', () => {
      const items = (site.principles || []).map((p) => String(p || '').trim()).filter(Boolean);
      return items.length ? '<h2 class="studio-label studio-label--principles">[Principles]</h2><ol class="studio-principles">' +
        items.map((p, i) => '<li><span class="studio-num">' + String(i + 1).padStart(2, '0') + '</span><span>' + escapeHTML(p) + '</span></li>').join('') + '</ol>' : '';
    })
    .replace('{{FACTS}}', () => renderFacts(site))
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

  const layout = shell(read('layout.html'), site);
  out('404.html', layout
    .replaceAll('{{TITLE}}', 'Page not found | Kasun Ranawake').replaceAll('{{DESCRIPTION}}', 'This page could not be found.')
    .replaceAll('{{CANONICAL}}', `${BASE_URL}/`).replaceAll('{{OG_IMAGE}}', SHARE_IMAGE)
    .replace('{{ROBOTS}}', '<meta name="robots" content="noindex">')
    // A missing page has no canonical address and no structured data.
    .replace(/\n\s*<link rel="canonical"[^>]*>/, '')
    .replace(/\n\s*<script type="application\/ld\+json">\{\{JSON_LD\}\}<\/script>/, '')
    .replace('{{MAIN}}', '<section class="nf" aria-labelledby="nf-title"><h1 id="nf-title" class="nf-label">[404] Page not found</h1><figure class="nf-quote"><blockquote><p>“Good design is as little design as possible.”</p></blockquote><figcaption>Dieter Rams</figcaption></figure><p class="nf-aside">This page took that literally.</p><nav class="nf-links" aria-label="Where to next"><a href="/work/">Work</a><a href="/services/">Services</a><a href="/about/">Studio</a><a href="/">Home</a></nav><p class="nf-giant" aria-hidden="true">404</p></section>'));

  const projectTemplate = shell(read('project-template.html'), site, true);
  // Previous/next links follow the Work page order (newest first) and wrap around.
  orderedProjects.forEach((project, index) => buildProjectPage(project, index, orderedProjects, site, projectTemplate));

  // Old addresses from earlier versions of the site, sent somewhere real (the #services section no longer exists).
  // /approach/ was reported as a 404 by Google Search Console (2026-12-15).
  // /projects/ itself has no page (each project lives under it): send it to the Work page (2026-12-18).
  // /services/ is a real page since 2026-12-18 (it used to send people to /about/).
  write('_redirects', '/approach/ /about/ 301\n/contact/ / 301\n/projects/ /work/ 301\n');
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
    "connect-src 'self' https://cloudflareinsights.com",
    "frame-ancestors 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    'upgrade-insecure-requests',
  ].join('; ');
  write('_headers', '/*\n  Strict-Transport-Security: max-age=31536000; includeSubDomains\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  X-Frame-Options: SAMEORIGIN\n  Permissions-Policy: camera=(), microphone=(), geolocation=()\n  Content-Security-Policy: ' + csp + '\n\nhttps://:project.pages.dev/*\n  X-Robots-Tag: noindex\n\nhttps://:version.:project.pages.dev/*\n  X-Robots-Tag: noindex\n');
  const urls = [`${BASE_URL}/`, `${BASE_URL}/services/`, `${BASE_URL}/about/`, `${BASE_URL}/work/`, ...projects.map((project) => `${BASE_URL}/projects/${project.slug}/`)];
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
