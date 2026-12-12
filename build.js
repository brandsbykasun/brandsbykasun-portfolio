const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const OUT = path.join(ROOT, 'dist');
const BASE_URL = 'https://brandsbykasun.com';
const PAGE_SIZE = 4;

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const write = (file, content) => {
  const target = path.join(OUT, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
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

const socialContactLinks = (site) => (site.socials || []).map((item) =>
  `<a href="${escapeHTML(item.url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(item.label)}</a>`
).join('');
const socialInlineLinks = (site) => (site.socials || []).map((item) =>
  `<a href="${escapeHTML(item.url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(item.label)}</a>`
).join('');
const emailDisplay = (email = '') => {
  const parts = String(email).split('@');
  return parts.length === 2
    ? `${escapeHTML(parts[0].toUpperCase())}@<br>${escapeHTML(parts[1].toUpperCase())}`
    : escapeHTML(String(email).toUpperCase());
};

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

function renderCard(project, index, total) {
  const cover = publicPath(project.cover);
  const discipline = project.discipline || categoryLabel(project.category);
  const year = project.year || '';
  const title = escapeHTML(project.title);
  const slug = escapeHTML(project.slug);
  const categories = ['brand-identity'];
    if (/art direction/i.test(project.scope || '') || /art direction/i.test(project.discipline || '')) categories.push('art-direction');
    if (/digital applications|web design|website/i.test(project.scope || '') || /web design|website/i.test(project.discipline || '')) categories.push('web-design');
    const category = categories.join(' ');
  if (index === 0) {
    const summary = escapeHTML(project.summary || project.overview || '');
    const alt = escapeHTML(project.coverAlt || project.title || 'Project cover');
    return `
    <article class="project case-feature" data-category="${category}">
      <div class="case-feature-copy">
        <span class="case-feature-index">${String(index + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}</span>
        <a class="case-title-link case-feature-title" href="/projects/${slug}/" data-preview-src="${escapeHTML(cover)}" aria-label="View ${title} project">
          <span>${title}</span>
        </a>
        <p class="case-feature-summary">${summary}</p>
        <div class="case-feature-meta">
          <span class="case-discipline">${escapeHTML(discipline)}</span>
          <span class="case-year">${escapeHTML(year)}</span>
        </div>
      </div>
      <a class="case-feature-image" href="/projects/${slug}/" aria-label="View ${title} project">
        <img src="${escapeHTML(cover)}" alt="${alt}" loading="lazy">
      </a>
    </article>`;
  }
  return `
    <article class="project case-row" data-category="${category}">
      <a class="case-title-link" href="/projects/${slug}/" data-preview-src="${escapeHTML(cover)}" aria-label="View ${title} project">
        <span class="case-title">${title}</span>
      </a>
      <span class="case-discipline">${escapeHTML(discipline)}</span>
      <span class="case-year">${escapeHTML(year)}</span>
    </article>`;
}

function renderMetadata(project) {
  const category = project.discipline || project.category || '';
  const services = String(project.scope || '').split(/\s*[·•]\s*/).map((item) => item.trim()).filter(Boolean);
  const rows = [];
  if (category) rows.push('<div class="detail-row"><span class="detail-label">Category</span><span class="detail-value">' + escapeHTML(category) + '</span></div>');
  if (services.length) {
    const serviceItems = services.map((item) => '<span>' + escapeHTML(item) + '</span>').join('');
    rows.push('<div class="detail-row"><span class="detail-label">Services</span><span class="detail-value detail-services">' + serviceItems + '</span></div>');
  }
  if (project.year) rows.push('<div class="detail-row"><span class="detail-label">Year</span><span class="detail-value">' + escapeHTML(project.year) + '</span></div>');
  if (project.client && String(project.client).trim()) rows.push('<div class="detail-row"><span class="detail-label">Client</span><span class="detail-value">' + escapeHTML(project.client) + '</span></div>');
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
  const caption = item.caption ? `<div class="caption">${escapeHTML(item.caption)}</div>` : '';
  if (item.type === 'video') {
    const poster = item.poster ? ` poster="${escapeHTML(publicPath(item.poster))}"` : '';
    return `<figure class="gallery-item ${layout}"><div class="gallery-media"><video src="${escapeHTML(src)}"${poster} controls playsinline preload="metadata" aria-label="${escapeHTML(item.alt || project.title)}"></video></div>${caption}</figure>`;
  }
  const srcset = responsiveSrcset(source);
  const imageSrcset = srcset ? ` srcset="${escapeHTML(srcset)}"` : '';
  const sizes = layout === 'full' ? '100vw' : '(max-width: 760px) 100vw, 74vw';
  return `<figure class="gallery-item ${layout}"><div class="gallery-media"><img src="${escapeHTML(src)}"${imageSrcset} sizes="${sizes}" alt="${escapeHTML(item.alt || project.title)}" loading="lazy" decoding="async"></div>${caption}</figure>`;
}

function renderProjectNavigation(projects, index) {
  const previous = index > 0 ? projects[index - 1] : null;
  const next = index < projects.length - 1 ? projects[index + 1] : null;
  const left = previous
    ? `<a href="/projects/${escapeHTML(previous.slug)}/"><div class="nav-label">← Previous project</div><div class="nav-title">${escapeHTML(previous.title)}</div></a>`
    : `<a href="/#work"><div class="nav-label">← Back to projects</div><div class="nav-title">All selected work</div></a>`;
  const right = next
    ? `<a href="/projects/${escapeHTML(next.slug)}/"><div class="nav-label">Next project →</div><div class="nav-title">${escapeHTML(next.title)}</div></a>`
    : `<a href="/#work"><div class="nav-label">More work →</div><div class="nav-title">All selected work</div></a>`;
  return left + right;
}

function buildProjectPage(project, index, projects, site, template) {
  const title = project.seoTitle || `${project.title} | Brand Identity Project by Kasun`;
  const description = project.seoDescription || project.summary || `${project.title} project by Kasun, independent brand identity and visual designer.`;
  const overview = project.overview || project.summary || '';
  const jsonLD = {
    '@context': 'https://schema.org',
    '@type': 'CreativeWork',
    name: project.title,
    description,
    url: `${BASE_URL}/projects/${project.slug}/`,
    image: absoluteURL(project.cover),
    creator: { '@type': 'Person', name: 'Kasun', url: `${BASE_URL}/` },
    ...(project.client ? { about: project.client } : {}),
    ...(project.year ? { dateCreated: String(project.year) } : {})
  };
  let html = template;
  const replacements = {
    SEO_TITLE: escapeHTML(title),
    SEO_DESCRIPTION: escapeHTML(description),
    CANONICAL: `${BASE_URL}/projects/${project.slug}/`,
    ABSOLUTE_COVER: absoluteURL(project.cover),
    JSON_LD: JSON.stringify(jsonLD).replace(/</g, '\\u003c'),
    COVER: publicPath(project.cover),
    COVER_SRCSET: escapeHTML(responsiveSrcset(project.cover)),
    COVER_ALT: escapeHTML(project.coverAlt || project.title),
    PROJECT_NUMBER: String(index + 1).padStart(2, '0'),
    PROJECT_TITLE: escapeHTML(project.title),
    OVERVIEW: escapeHTML(overview).replace(/\n/g, '<br>'),
    METADATA: renderMetadata(project),
    GALLERY: (project.gallery || []).map((item, i) => renderGalleryItem(item, i, project)).join('\n'),
    PROJECT_NAVIGATION: renderProjectNavigation(projects, index),
    AVAILABILITY: escapeHTML(site.availability || ''),
    EMAIL: escapeHTML(site.email || ''),
    SOCIAL_LINKS: socialLinks(site)
  };
  for (const [key, value] of Object.entries(replacements)) html = html.replaceAll(`{{${key}}}`, value);
  assertNoPlaceholders(html, `projects/${project.slug}`);
  write(`projects/${project.slug}/index.html`, html);
}

function assertNoPlaceholders(html, page) {
  const left = html.match(/\{\{[A-Z0-9_]+\}\}/g);
  if (left) throw new Error(`Unresolved placeholder(s) in ${page}: ${[...new Set(left)].join(', ')}`);
}

const SHARED_CSS = fs.readFileSync(path.join(ROOT, 'shared.css'), 'utf8');
let SITE = {};
const SERVICES = [
  ['brand-identity', 'Brand identity', 'Logo, typography, colour and the rules that hold them together. I usually show 5 to 6 logo directions, each with the idea behind it, then refine one with you.', ['Logo directions', 'Typography and colour', 'Brand guidelines', 'Organised final files']],
  ['art-direction', 'Art direction', 'Photography, imagery and layout that give the identity its atmosphere.', ['Visual direction', 'Image and photography direction', 'Campaign and social visuals', 'Presentations and decks']],
  ['web-design', 'Web design', 'Clear, considered websites that give the identity a consistent place to live.', ['Portfolio and studio websites', 'Layout and typography', 'Build and launch', 'Content you can edit yourself']]];
const JOURNEY = [
  ['Freelance, brand identity designer', 'Present'],
  ['Ogilvy Sri Lanka, art director', '2021 to 2026'],
  ['Woodalls Lanka, creative consultant', '2020 to 2021'],
  ['SAS Sport, senior creative designer', '2019 to 2020'],
  ['Codeways Digital Agency, senior creative designer', '2018 to 2019'],
  ['Crystald Digital Agency, creative designer', '2017 to 2018'],
  ['Inmarc Advertising, graphic designer', '2016']];
const headerHTML = () => `<header class="site-header"><a class="header-name" href="/" aria-label="Kasun Ranawake, home">Kasun Ranawake</a><nav class="header-nav" aria-label="Main"><div class="menu"><button class="menu-btn" type="button" aria-expanded="false" aria-controls="svc-menu">Services</button><ul class="menu-list" id="svc-menu" hidden>${SERVICES.map(([id, t]) => `<li><a href="/#services-${id}">${t}</a></li>`).join('')}</ul></div><a href="/#contact">Contact</a></nav></header>`;
const phoneTel = (p = '') => 'tel:' + String(p).replace(/[^+\d]/g, '');
const footerHTML = () => `<footer class="site-footer" id="contact"><div class="sf-row sf-big"><a href="mailto:{{EMAIL}}">{{EMAIL}}</a><a href="{{PHONE_TEL}}">{{PHONE}}</a></div><div class="sf-row sf-small"><span>Brand identity and art direction</span><span>Open to new projects</span><a href="mailto:{{EMAIL}}">Say hello</a></div><div class="sf-row sf-small"><span>© ${new Date().getFullYear()} Kasun Ranawake</span><nav class="sf-social" aria-label="Social profiles">{{SOCIAL_LINKS}}</nav></div></footer>`;
const HASH_JS = `<script>
    // Keeps URLs clean: scrolls to in-page sections without leaving #hashes in the address bar.
    (() => {
      const go = (id, smooth) => { const t = document.getElementById(id); if (!t) return; if (t.tagName === 'DETAILS') t.open = true; t.scrollIntoView({ block: 'start', behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto' }); };
      document.addEventListener('click', (e) => {
        const a = e.target.closest && e.target.closest('a[href*="#"]');
        if (!a) return;
        const u = new URL(a.href, location.href);
        if (u.origin !== location.origin || u.pathname !== location.pathname || !u.hash) return;
        e.preventDefault();
        go(decodeURIComponent(u.hash.slice(1)), true);
      });
      if (location.hash) {
        const id = decodeURIComponent(location.hash.slice(1));
        window.addEventListener('load', () => { go(id); history.replaceState(null, '', location.pathname + location.search); });
      }
    })();
    (() => {
      const btn = document.querySelector('.menu-btn'), list = document.getElementById('svc-menu');
      if (!btn || !list) return;
      const close = () => { list.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
      btn.addEventListener('click', (e) => { e.stopPropagation(); const open = list.hidden; list.hidden = !open; btn.setAttribute('aria-expanded', String(open)); });
      document.addEventListener('click', (e) => { if (!e.target.closest('.menu')) close(); });
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
      list.addEventListener('click', close);
    })();
  </script>`;
const fillShared = (html, site) => html
  .replaceAll('{{EMAIL}}', escapeHTML(site.email || '')).replaceAll('{{PHONE}}', escapeHTML(site.phone || '')).replaceAll('{{PHONE_TEL}}', phoneTel(site.phone))
  .replaceAll('{{SOCIAL_LINKS}}', socialLinks(site));
const shared = (t) => fillShared(t.replaceAll('{{FOOTER_CSS}}', `<style>${SHARED_CSS}</style>`).replaceAll('{{FOOTER}}', footerHTML()).replaceAll('{{HEADER}}', headerHTML()).replaceAll('{{HASH_CLEANER}}', HASH_JS), SITE);

function main() {
  const projects = JSON.parse(read('data/projects.json'));
  const site = JSON.parse(read('data/site.json'));
  SITE = site;
  const projectTemplate = shared(read('project-template.html'));
  if (!Array.isArray(projects) || projects.length === 0) throw new Error('data/projects.json must contain at least one project.');
  const slugs = new Set();
  projects.forEach((project) => {
    if (!project.slug || !/^[a-z0-9-]+$/.test(project.slug)) throw new Error(`Invalid project slug: ${project.slug}`);
    if (slugs.has(project.slug)) throw new Error(`Duplicate project slug: ${project.slug}`);
    slugs.add(project.slug);
    assertAssetExists(project.cover, `${project.title} cover`);
    (project.gallery || []).forEach((item) => {
      const mediaSource = gallerySource(item);
      if (!mediaSource) throw new Error(`Missing gallery ${item.type || 'image'} source for ${project.title}.`);
      assertAssetExists(mediaSource, `${project.title} gallery`);
      if (item.poster) assertAssetExists(item.poster, `${project.title} video poster`);
    });
  });
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  fs.cpSync(path.join(ROOT, 'assets'), path.join(OUT, 'assets'), { recursive: true });

  const esc = escapeHTML;
  const layout = read('layout.html');
  const cardHTML = (p, i) => {
    const d = imageSize(p.cover);
    const set = responsiveSrcset(p.cover);
    return `<article class="card"><a href="/projects/${esc(p.slug)}/" aria-label="View ${esc(p.title)}"><div class="card-img"><img src="${esc(publicPath(p.cover))}"${set ? ` srcset="${esc(set)}"` : ''} sizes="(max-width: 640px) 100vw, 50vw" width="${d.w}" height="${d.h}" alt="${esc(p.coverAlt || p.title)}" ${i === 0 ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async"></div><div class="card-meta"><span class="card-title">${esc(p.title)}</span><span class="card-type">${esc(p.discipline || '')}</span></div></a></article>`;
  };
  const personLD = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'Person', '@id': `${BASE_URL}/#person`, name: 'Kasun Ranawake', url: `${BASE_URL}/`, jobTitle: 'Independent Brand Identity Designer', sameAs: (site.socials || []).map((s) => s.url) },
    { '@type': 'WebSite', '@id': `${BASE_URL}/#website`, url: `${BASE_URL}/`, name: 'Kasun', publisher: { '@id': `${BASE_URL}/#person` } }] };
  const render = ({ title, description, canonical, main, noindex = false, jsonld }) => fillShared(layout
    .replaceAll('{{TITLE}}', esc(title)).replaceAll('{{DESCRIPTION}}', esc(description)).replaceAll('{{CANONICAL}}', canonical)
    .replaceAll('{{OG_IMAGE}}', absoluteURL(projects[0].cover))
    .replace('{{ROBOTS}}', noindex ? '<meta name="robots" content="noindex">' : '')
    .replace('{{JSON_LD}}', () => JSON.stringify(jsonld || { '@context': 'https://schema.org', '@type': 'WebPage', name: title, url: canonical }).replace(/</g, '\\u003c'))
    .replace('{{FOOTER_CSS}}', () => `<style>${SHARED_CSS}</style>`)
    .replace('{{HEADER}}', () => headerHTML())
    .replace('{{FOOTER}}', () => footerHTML())
    .replace('{{HASH_CLEANER}}', () => HASH_JS)
    .replace('{{MAIN}}', () => main), site);
  const out = (file, html) => { assertNoPlaceholders(html, file); write(file, html); };
  const homeTemplate = read('index.html');
  const homeProjectMarkup = (project, index, featured = false) => {
    const dimensions = imageSize(project.cover);
    const srcset = responsiveSrcset(project.cover);
    const cover = publicPath(project.cover);
    const title = esc(project.title);
    const discipline = esc(project.discipline || categoryLabel(project.category));
    const year = esc(project.year || '');
    const summary = esc(project.summary || project.overview || '');
    const alt = esc(project.coverAlt || project.title);
    const number = String(index + 1).padStart(2, '0');
    const image = `<a class="project-media" href="/projects/${esc(project.slug)}/" aria-label="View ${title}">
      <img src="${esc(cover)}"${srcset ? ` srcset="${esc(srcset)}"` : ''} sizes="${featured ? '(max-width: 760px) 100vw, 68vw' : '(max-width: 520px) 100vw, 50vw'}" width="${dimensions.w}" height="${dimensions.h}" alt="${alt}" ${index === 0 ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">
    </a>`;
    if (featured) {
      return `<article class="project-feature">
        ${image}
        <div class="feature-copy">
          <span class="project-index">${number} / ${String(projects.length).padStart(2, '0')}</span>
          <a class="project-title" href="/projects/${esc(project.slug)}/">${title}</a>
          <p class="project-summary">${summary}</p>
          <div class="project-meta"><span class="project-discipline">${discipline}</span><span class="project-year">${year}</span></div>
        </div>
      </article>`;
    }
    return `<article class="project-card">
      ${image}
      <div class="project-card-copy">
        <div class="project-card-top">
          <span class="project-index">${number} / ${String(projects.length).padStart(2, '0')}</span>
          <a class="project-title" href="/projects/${esc(project.slug)}/">${title}</a>
        </div>
        <div class="project-meta"><span class="project-discipline">${discipline}</span><span class="project-year">${year}</span></div>
        <p class="project-summary">${summary}</p>
      </div>
    </article>`;
  };
  const socialFooter = socialLinks(site);
  const home = homeTemplate
    .replace('{{HOMEPAGE_DESCRIPTION}}', esc('Selected brand identity, art direction and visual design projects by Kasun Ranawake, an independent designer with 12+ years of experience.'))
    .replace('{{HOMEPAGE_IMAGE}}', absoluteURL(projects[0].cover))
    .replace('{{PERSON_SCHEMA}}', JSON.stringify(personLD).replace(/</g, '\\u003c'))
    .replace('{{INTRO_HEADLINE}}', esc(site.introHeadline || 'Independent design across brand identity, art direction and visual storytelling.'))
    .replace('{{PROJECT_COUNT}}', String(projects.length).padStart(2, '0'))
    .replace('{{FEATURED_PROJECT}}', homeProjectMarkup(projects[0], 0, true))
    .replace('{{OTHER_PROJECTS}}', projects.slice(1).map((project, i) => homeProjectMarkup(project, i + 1)).join('\\n'))
    .replace('{{ABOUT_STATEMENT}}', esc(site.statement || 'Thoughtful identities, built with clarity and character.'))
    .replace('{{ABOUT_DETAIL}}', esc(site.about || '').replace(/\\n/g, '<br><br>'))
    .replace('{{SERVICES_LIST}}', SERVICES.map(([id, title, description, items], i) => `<article class="service-row" id="services-${id}">
      <div class="service-heading"><span class="service-index">${String(i + 1).padStart(2, '0')}</span><h3>${esc(title)}</h3></div>
      <div class="service-description"><p>${esc(description)}</p><ul>${items.map((item) => `<li>${esc(item)}</li>`).join('')}</ul></div>
    </article>`).join('\\n'))
    .replace('{{EMAIL}}', esc(site.email || ''))
    .replace('{{PHONE}}', esc(site.phone || ''))
    .replace('{{PHONE_TEL}}', phoneTel(site.phone))
    .replace('{{SOCIAL_LINKS}}', socialFooter)
    .replace('{{YEAR}}', String(new Date().getFullYear()))
    .replace('{{LAST_UPDATED}}', new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }));
  out('index.html', home);

  out('404.html', render({
    title: 'Page not found | Kasun', description: 'This page could not be found.', canonical: `${BASE_URL}/`, noindex: true,
    main: `<section class="intro"><h1>Page not found.</h1><p class="status"><a href="/">Back to the homepage ↗</a></p></section>`
  }));
  projects.forEach((project, index) => buildProjectPage(project, index, projects, site, projectTemplate));
  write('_redirects', '/work/ /#work 301\n/services/ /#services 301\n/about/ /#about 301\n/contact/ /#contact 301\n');
  const urls = [`${BASE_URL}/`, ...projects.map((project) => `${BASE_URL}/projects/${project.slug}/`)];
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((url) => `  <url><loc>${url}</loc></url>`).join('\n')}\n</urlset>\n`;
  write('sitemap.xml', sitemap);
  write('robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${BASE_URL}/sitemap.xml\n`);
  console.log(`Built homepage and ${projects.length} project pages into dist/`);
}

main();
