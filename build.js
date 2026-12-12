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
  const category = escapeHTML(project.category || 'other');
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
    : `<a href="/work/"><div class="nav-label">← Back to projects</div><div class="nav-title">All selected work</div></a>`;
  const right = next
    ? `<a href="/projects/${escapeHTML(next.slug)}/"><div class="nav-label">Next project →</div><div class="nav-title">${escapeHTML(next.title)}</div></a>`
    : `<a href="/work/"><div class="nav-label">More work →</div><div class="nav-title">All selected work</div></a>`;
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

const FOOTER_CSS = `
:root{--paper:#e1dfde;--ink:#111110;--muted:#5b5958;--line:rgba(17,17,16,.28);--white:#fff}
[data-theme="dark"]{--paper:#111110;--ink:#ecebe6;--muted:#9b9b93;--line:rgba(236,235,230,.28);--white:#1a1a18}
body{background:var(--paper);color:var(--ink)}
.top-inner{display:grid;grid-template-columns:1fr auto auto;gap:clamp(18px,2vw,32px);align-items:start;margin-bottom:clamp(28px,3vw,48px)}
.top-inner .brand{display:block;text-align:left;font:400 16px/1.25 "JetBrains Mono",monospace;letter-spacing:0}
.top-nav{display:flex;gap:0;font:400 16px/1.25 "JetBrains Mono",monospace;text-transform:uppercase}
.theme-toggle{width:clamp(24px,2.15vw,40px);height:clamp(24px,2.15vw,40px);background:var(--ink);border:0;padding:0;cursor:pointer;flex:none}
[hidden]{display:none!important}
.gallery-item{margin:0}
.meta-value{font:400 16px/1.25 "JetBrains Mono",monospace!important}
.project-heading h1{font-weight:400!important;letter-spacing:-.035em!important}


/* Shared top navigation and theme switch used across all pages. */
.site-header{
  display:grid!important;
  grid-template-columns:minmax(0,1fr) auto minmax(0,1fr)!important;
  grid-template-areas:"left name right";
  align-items:start!important;
  gap:clamp(12px,2vw,28px)!important;
  width:100%;
  min-height:20px;
}
.header-left-nav{
  grid-area:left;
  display:flex;
  align-items:flex-start;
  justify-content:flex-start;
  flex-wrap:wrap;
  gap:0!important;
  font:400 16px/1.25 "JetBrains Mono",monospace!important;
  letter-spacing:0!important;
  text-transform:uppercase!important;
}
.header-left-nav a+a::before{content:" , ";white-space:pre}
.header-name{
  grid-area:name;
  justify-self:center;
  display:block;
  white-space:nowrap;
  margin:0;
  padding:0;
  font:400 16px/1.25 "JetBrains Mono",monospace!important;
  letter-spacing:0!important;
  text-align:center;
  text-transform:uppercase!important;
}
.header-right{
  grid-area:right;
  display:flex;
  align-items:center;
  justify-content:flex-end;
  gap:0;
  font:400 16px/1.25 "JetBrains Mono",monospace!important;
  letter-spacing:0!important;
  text-transform:uppercase!important;
}
.header-contact{white-space:nowrap}
.header-left-nav a,.header-contact{transition:opacity .15s ease}
.header-left-nav a:hover,.header-contact:hover{opacity:.55}
.theme-toggle{
  appearance:none!important;
  display:inline-block!important;
  width:auto!important;
  height:auto!important;
  min-width:0!important;
  padding:0!important;
  margin:0!important;
  border:0!important;
  border-radius:0!important;
  background:transparent!important;
  color:inherit!important;
  box-shadow:none!important;
  cursor:pointer;
  flex:none;
  font:inherit!important;
  letter-spacing:0!important;
  line-height:1.25!important;
  text-transform:uppercase!important;
  white-space:nowrap;
  opacity:1!important;
  transition:opacity .15s ease!important;
}
.theme-toggle:hover{opacity:.55!important}
.theme-toggle:focus-visible{outline:1px solid currentColor;outline-offset:4px}

@media(max-width:700px){
  .site-header{
    grid-template-columns:minmax(0,1fr) auto!important;
    grid-template-areas:"name name" "left right";
    row-gap:14px!important;
  }
  .header-name{justify-self:center;grid-column:1/-1}
  .header-left-nav,.header-right{font-size:clamp(12px,3.4vw,16px)!important}
  .header-right{gap:0}
  .theme-toggle{width:32px!important;height:18px!important}
}
@media(max-width:380px){
  .header-left-nav,.header-right{font-size:12px!important}
  .header-right{gap:0}
}

/* Shared three-column footer used across every page. */
.global-footer{
  display:grid;
  grid-template-columns:minmax(0,1fr) minmax(0,1.5fr) minmax(0,1fr);
  align-items:end;
  gap:16px;
  width:100%;
  margin-top:clamp(54px,8vw,112px);
  font:400 16px/1.25 "JetBrains Mono",monospace;
  letter-spacing:0;
  text-transform:uppercase;
}
.global-footer .footer-person,.global-footer .footer-credits{
  display:flex;
  flex-direction:column;
  gap:2px;
}
.global-footer .footer-social{
  display:flex;
  justify-content:center;
  align-items:flex-end;
  flex-wrap:wrap;
  gap:0 5px;
  text-align:center;
}
.global-footer .footer-social a:hover{text-decoration:underline;text-underline-offset:2px}
.global-footer .footer-credits{text-align:right}
@media(max-width:700px){
  .global-footer{
    grid-template-columns:minmax(0,1fr) minmax(0,1fr);
    gap:12px;
  }
  .global-footer .footer-person{grid-column:1;grid-row:1}
  .global-footer .footer-credits{grid-column:2;grid-row:1}
  .global-footer .footer-social{
    grid-column:1/-1;
    grid-row:2;
    justify-content:flex-start;
    text-align:left;
  }
}

.shell{padding-bottom:clamp(14px,3.2vw,24px)!important}

@media(max-width:620px){
  .shell{padding-top:16px!important;padding-bottom:14px!important}
  .work-header,.top-inner{grid-template-columns:minmax(0,1fr) auto!important;row-gap:12px!important}
  .work-header .brand,.top-inner .brand{grid-column:1!important;grid-row:1!important}
  .work-nav,.top-nav{
    grid-column:1/-1!important;grid-row:2!important;justify-content:flex-end!important;
    gap:0!important;font-size:16px!important;
  }
  .work-header .theme-toggle,.top-inner .theme-toggle{grid-column:2!important;grid-row:1!important}
  .work-header{padding-bottom:54px!important}
}
/* Comma separators between top-right navigation links on Work and project pages. */
.work-nav a+a::before,.top-nav a+a::before{content:", ";white-space:pre}


/* Same comma separator and spacing for top navigation and footer social links. */
.primary-nav,.site-nav,.work-nav,.top-nav,.global-footer .footer-social{
  gap:0!important;
}
.primary-nav a+a::before,
.site-nav a+a::before,
.work-nav a+a::before,
.top-nav a+a::before,
.global-footer .footer-social a+a::before{
  content:" , ";
  white-space:pre;
}


/* Match comma spacing between every item in the right-side header group. */
.header-right > * + *::before{
  content:" , ";
  white-space:pre;
}


/* Site-wide label system: match the homepage's 16px mono label scale. */
.case-small-label,
.pager-count,
.case-discipline,
.case-year,
.row-label,
.project-details-heading,
.detail-label,
.caption,
.nav-label,
.contact-meta{
  font:400 16px/1.25 "JetBrains Mono",monospace!important;
  text-transform:uppercase!important;
  letter-spacing:0!important;
}

`;
const FOOTER_HTML = `<footer class="global-footer" aria-label="Site footer">
      <div class="footer-person"><span>Kasun Ranawake</span><span>Independent designer</span></div>
      <nav class="footer-social" aria-label="Social links">{{SOCIAL_LINKS}}</nav>
      <div class="footer-credits"><span>Brand identity &amp; visual design</span><span>Independent practice</span></div>
    </footer>`;
const HEADER_HTML = `<header class="site-header">
      <nav class="header-left-nav" aria-label="Main navigation">
        <a href="/">STUDIO</a>
        <a href="/work/">CASES</a>
        <a href="/services/">SERVICES</a>
      </nav>
      <a class="header-name" href="/" aria-label="Kasun Ranawake home">KASUN RANAWAKE</a>
      <div class="header-right">
        <a class="header-about" href="/about/">ABOUT</a>
        <a class="header-contact" href="/contact/">CONTACT</a>
        <button class="theme-toggle" type="button" data-theme-toggle aria-label="Switch to dark mode" aria-pressed="false" title="Switch to dark mode">SWITCH</button>
      </div>
    </header>`;
const HASH_JS = `<script>
    // Keeps URLs clean: scrolls to in-page sections without leaving #hashes in the address bar.
    (() => {
      const go = (id, smooth) => { const t = document.getElementById(id); if (!t) return; t.scrollIntoView({ block: 'start', behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto' }); };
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
  </script>`;
const shared = (t) => t.replaceAll('{{FOOTER_CSS}}', `<style>${FOOTER_CSS}</style>`).replaceAll('{{FOOTER}}', FOOTER_HTML).replaceAll('{{HEADER}}', HEADER_HTML).replaceAll('{{HASH_CLEANER}}', HASH_JS);
const categoryButtons = (projects) => [...new Set(projects.map((p) => p.category || 'other'))].map((c) => `<button class="filter" type="button" data-filter="${escapeHTML(c)}" aria-pressed="false">${escapeHTML(categoryLabel(c))}</button>`).join('\n            ');

function main() {
  const projects = JSON.parse(read('data/projects.json'));
  const site = JSON.parse(read('data/site.json'));
  const homeTemplate = read('index.html');
  const workTemplate = shared(read('work-template.html'));
  const projectTemplate = shared(read('project-template.html'));
  const contactTemplate = read('contact-template.html');
  const servicesTemplate = read('services-template.html');
  const aboutTemplate = shared(read('about-template.html'));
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

  const cards = projects.map((project, index) => renderCard(project, index, projects.length)).join('\n');
  let home = homeTemplate
    .replaceAll('{{EMAIL}}', escapeHTML(site.email || ''))
    .replace('{{EMAIL_DISPLAY}}', emailDisplay(site.email || ''))
    .replace('{{SOCIAL_INLINE}}', socialInlineLinks(site))
    .replaceAll('{{OG_IMAGE}}', absoluteURL(projects[0].cover));
  assertNoPlaceholders(home, 'index.html');
  write('index.html', home);

  let work = workTemplate
    .replace('{{PROJECT_CARDS}}', cards)
    .replace('{{CATEGORY_BUTTONS}}', categoryButtons(projects))
    .replace('{{ABOUT_STATEMENT}}', escapeHTML(site.statement || ''))
    .replace('{{ABOUT_COPY}}', escapeHTML(site.about || '').replace(/\n/g, '<br>'))
    .replace('{{AVAILABILITY}}', escapeHTML(site.availability || ''))
    .replaceAll('{{EMAIL}}', escapeHTML(site.email || ''))
    .replace('{{SOCIAL_LINKS}}', socialLinks(site))
    .replace('{{INTRO_HEADLINE}}', escapeHTML(site.introHeadline || 'Selected work'))
    .replaceAll('{{OG_IMAGE}}', absoluteURL(projects[0].cover));
  assertNoPlaceholders(work, 'work/index.html');
  write('work/index.html', work);

  let contact = contactTemplate
    .replaceAll('{{EMAIL}}', escapeHTML(site.email || ''))
    .replace('{{SOCIAL_CONTACT_LINKS}}', socialContactLinks(site));
  assertNoPlaceholders(contact, 'contact/index.html');
  write('contact/index.html', contact);

  let services = servicesTemplate
    .replaceAll('{{EMAIL}}', escapeHTML(site.email || ''))
    .replace('{{SOCIAL_FOOTER_LINKS}}', socialContactLinks(site));
  assertNoPlaceholders(services, 'services/index.html');
  write('services/index.html', services);

  let about = aboutTemplate
    .replace('{{SOCIAL_LINKS}}', socialLinks(site))
    .replace('<a class="header-about" href="/about/">ABOUT</a>', '<a class="header-about" href="/about/" aria-current="page">ABOUT</a>');
  assertNoPlaceholders(about, 'about/index.html');
  write('about/index.html', about);


  // Standalone 404 page. The Approach page has been removed from the site,
  // so the build must not depend on approach.html for its error page.
  const notFound = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>Page not found | Kasun</title>
  <style>
    *{box-sizing:border-box}
    body{margin:0;padding:24px;background:#fff;color:#171717;font-family:Inter,Arial,sans-serif}
    main{min-height:calc(100vh - 48px);display:flex;flex-direction:column;justify-content:center;align-items:flex-start;max-width:900px;margin:0 auto}
    h1{margin:0;font-size:clamp(48px,10vw,120px);line-height:.92;letter-spacing:-.06em;text-transform:uppercase}
    a{margin-top:28px;color:inherit;text-decoration:none;border-bottom:1px solid currentColor;padding-bottom:4px;font-size:14px}
    .global-footer{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.5fr) minmax(0,1fr);align-items:end;gap:16px;margin-top:clamp(54px,8vw,112px);font:400 16px/1.25 "JetBrains Mono",monospace;text-transform:uppercase}
    .global-footer .footer-person,.global-footer .footer-credits{display:flex;flex-direction:column;gap:2px}
    .global-footer .footer-social{display:flex;justify-content:center;flex-wrap:wrap;gap:0}
    .global-footer .footer-social a+a::before{content:" , ";white-space:pre}
    .global-footer .footer-credits{text-align:right}
    @media(max-width:700px){.global-footer{grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px}.global-footer .footer-person{grid-column:1;grid-row:1}.global-footer .footer-credits{grid-column:2;grid-row:1}.global-footer .footer-social{grid-column:1/-1;grid-row:2;justify-content:flex-start}}
  </style>
</head>
<body>
  <main>
    <h1>Page not found.</h1>
    <a href="/">Back to the homepage ↗</a>
  </main>
  <footer class="global-footer" aria-label="Site footer">
    <div class="footer-person"><span>Kasun Ranawake</span><span>Independent designer</span></div>
    <nav class="footer-social" aria-label="Social links">${socialContactLinks(site)}</nav>
    <div class="footer-credits"><span>Brand identity &amp; visual design</span><span>Independent practice</span></div>
  </footer>
</body>
</html>`;
  write('404.html', notFound);

  projects.forEach((project, index) => buildProjectPage(project, index, projects, site, projectTemplate));

  const urls = [
    `${BASE_URL}/`,
    `${BASE_URL}/work/`,
    `${BASE_URL}/contact/`,
    `${BASE_URL}/services/`,
    `${BASE_URL}/about/`,
    ...projects.map((project) => `${BASE_URL}/projects/${project.slug}/`)
  ];
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((url) => `  <url><loc>${url}</loc></url>`).join('\n')}\n</urlset>\n`;
  write('sitemap.xml', sitemap);
  write('robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${BASE_URL}/sitemap.xml\n`);
  console.log(`Built homepage, Cases page, contact page, services page, About page and ${projects.length} project pages into dist/`);
}

main();
