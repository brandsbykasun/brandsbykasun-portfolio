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

const SHARED_CSS = fs.readFileSync(path.join(ROOT, 'shared.css'), 'utf8');
let SITE = {};
const NAV = [['Work', '/work/'], ['About', '/about/'], ['Contact', '/contact/']];
const headerHTML = (current = '') => `<header class="site-header"><a class="header-name" href="/" aria-label="Kasun Ranawake, home">@brandsbykasun</a><nav class="header-nav" aria-label="Main">${NAV.map(([label, href]) => `<a href="${href}"${href === current ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav></header>`;
const footerHTML = (cta = true) => `<footer class="site-footer${cta ? '' : ' no-cta'}" id="contact"><div class="sf-panel">${cta ? `<div class="sf-top"><a class="sf-email" href="mailto:{{EMAIL}}">{{EMAIL}}</a><p class="sf-note">Have a project in mind?<br>Let’s make something meaningful.</p></div>` : ''}<div class="sf-bottom"><nav class="sf-nav" aria-label="Footer"><span class="sf-label">Navigation</span><a href="/">Home</a>${NAV.map(([l, h]) => `<a href="${h}">${l}</a>`).join('')}</nav><nav class="sf-social" aria-label="Social profiles"><span class="sf-label">Social</span>{{SOCIAL_LINKS}}</nav><span class="sf-explore"><span class="sf-label">Explore</span><a href="/services/">Services</a><a href="/work/">Selected work</a></span></div></div></footer>`;
const FILTER_JS = `<script>
    (() => {
      const buttons = Array.from(document.querySelectorAll('.filter'));
      const cards = Array.from(document.querySelectorAll('.card[data-category]'));
      buttons.forEach((button) => button.addEventListener('click', () => {
        buttons.forEach((b) => b.setAttribute('aria-pressed', String(b === button)));
        cards.forEach((card) => { card.hidden = button.dataset.filter !== 'all' && card.dataset.category !== button.dataset.filter; });
      }));
    })();
  </script>`;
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
const shared = (t) => t.replaceAll('{{FOOTER_CSS}}', `<style>${SHARED_CSS}</style>`).replaceAll('{{FOOTER}}', footerHTML(true)).replaceAll('{{HEADER}}', headerHTML()).replaceAll('{{HASH_CLEANER}}', HASH_JS).replaceAll('{{EMAIL}}', escapeHTML(SITE.email || '')).replaceAll('{{SOCIAL_LINKS}}', socialLinks(SITE));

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
  const labelFor = (c) => ({ identity: 'Brand identity', architecture: 'Architecture', hospitality: 'Hospitality', furniture: 'Furniture', other: 'Other' }[c] || (c ? c.charAt(0).toUpperCase() + c.slice(1) : 'Other'));
  const cardHTML = (p, i) => {
    const d = imageSize(p.cover);
    const set = responsiveSrcset(p.cover);
    return `<article class="card" data-category="${esc(p.category || 'other')}"><a href="/projects/${esc(p.slug)}/" aria-label="View ${esc(p.title)}"><div class="card-img"><img src="${esc(publicPath(p.cover))}"${set ? ` srcset="${esc(set)}"` : ''} sizes="(max-width: 700px) 100vw, 50vw" width="${d.w}" height="${d.h}" alt="${esc(p.coverAlt || p.title)}" ${i === 0 ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async"></div><div class="card-meta"><span class="card-title">${esc(p.title)}</span><span class="card-type">${esc(p.discipline || labelFor(p.category))}</span></div></a></article>`;
  };
  const sameAs = (site.socials || []).map((s) => s.url);
  const personLD = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'Person', '@id': `${BASE_URL}/#person`, name: 'Kasun Ranawake', url: `${BASE_URL}/`, jobTitle: 'Independent Brand Identity Designer', sameAs },
    { '@type': 'WebSite', '@id': `${BASE_URL}/#website`, url: `${BASE_URL}/`, name: 'Kasun', publisher: { '@id': `${BASE_URL}/#person` } }] };
  const render = ({ title, description, canonical, main, current = '', cta = true, noindex = false, jsonld }) => {
    let html = layout
      .replaceAll('{{TITLE}}', esc(title)).replaceAll('{{DESCRIPTION}}', esc(description)).replaceAll('{{CANONICAL}}', canonical)
      .replaceAll('{{OG_IMAGE}}', absoluteURL(projects[0].cover))
      .replace('{{ROBOTS}}', noindex ? '<meta name="robots" content="noindex">' : '')
      .replace('{{JSON_LD}}', () => JSON.stringify(jsonld || { '@context': 'https://schema.org', '@type': 'WebPage', name: title, url: canonical }).replace(/</g, '\\u003c'))
      .replace('{{FOOTER_CSS}}', () => `<style>${SHARED_CSS}</style>`)
      .replace('{{HEADER}}', () => headerHTML(current))
      .replace('{{FOOTER}}', () => footerHTML(cta))
      .replace('{{FILTER_JS}}', () => (main.includes('class="filter"') ? FILTER_JS : ''))
      .replace('{{HASH_CLEANER}}', () => HASH_JS)
      .replace('{{MAIN}}', () => main);
    html = html.replaceAll('{{EMAIL}}', esc(site.email || '')).replace('{{SOCIAL_LINKS}}', () => socialLinks(site));
    return html;
  };
  const out = (file, html) => { assertNoPlaceholders(html, file); write(file, html); };
  const rows = [
    ['Brand identity', 'Logo, typography, colour and the rules that hold them together.'],
    ['Art direction', 'Photography, imagery and layout that give the identity its atmosphere.'],
    ['Web design', 'Clear, considered websites that give the identity a consistent place to live.']];
  const categories = [...new Set(projects.map((p) => p.category || 'other'))];
  const filterBar = categories.length > 1
    ? `<div class="filters" role="group" aria-label="Filter projects"><button class="filter" type="button" data-filter="all" aria-pressed="true">All</button>${categories.map((c) => `<button class="filter" type="button" data-filter="${esc(c)}" aria-pressed="false">${esc(labelFor(c))}</button>`).join('')}</div>`
    : '<span></span>';

  // Build the hand-authored homepage template, preserving its current design.
  const homeTemplate = read('index.html');
  const homeProjectHTML = (project, index) => {
    const dimensions = imageSize(project.cover);
    const srcset = responsiveSrcset(project.cover);
    const category = escapeHTML(project.category || 'other');
    const title = escapeHTML(project.title);
    const cover = escapeHTML(publicPath(project.cover));
    const alt = escapeHTML(project.coverAlt || project.title || 'Project image');
    return `<article class="home-project" data-category="${category}">
      <a class="home-project-image" href="/projects/${escapeHTML(project.slug)}/" aria-label="View ${title}">
        <img src="${cover}"${srcset ? ` srcset="${escapeHTML(srcset)}"` : ''} sizes="(max-width: 700px) 100vw, 50vw" width="${dimensions.w}" height="${dimensions.h}" alt="${alt}" ${index === 0 ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">
      </a>
    </article>`;
  };
  const homeProjectsTop = projects.slice(0, 2).map((project, index) => homeProjectHTML(project, index)).join('\\n');
  const homeProjectsBottom = projects.slice(2, 4).map((project, index) => homeProjectHTML(project, index + 2)).join('\\n');
  const homeCategories = [...new Set(projects.slice(0, 4).map((project) => project.category || 'other'))];
  const homeFilters = ['<button class="work-filter" type="button" data-home-filter="all" aria-pressed="true">All</button>',
    ...homeCategories.map((category) => `<button class="work-filter" type="button" data-home-filter="${category}" aria-pressed="false">${categoryLabel(category)}</button>`)].join('\n');
  let home = homeTemplate
    .replaceAll('{{EMAIL}}', escapeHTML(site.email || ''))
    .replace('{{SOCIAL_INLINE}}', socialInlineLinks(site))
    .replace('{{HOME_PROJECTS_TOP}}', homeProjectsTop)
    .replace('{{HOME_PROJECTS_BOTTOM}}', homeProjectsBottom)
    .replace('{{HOME_FILTERS}}', homeFilters)
    .replace('{{HOME_INTRO}}', escapeHTML(site.statement || site.introCopy || 'Independent design shaped by curiosity, care and a clear sense of purpose.'))
    .replaceAll('{{OG_IMAGE}}', absoluteURL(projects[0].cover));
  assertNoPlaceholders(home, 'homepage');
  write('index.html', home);

  out('work/index.html', render({
    title: 'Work | Kasun', description: 'Selected brand identity projects for furniture, hospitality and architecture brands by Kasun.',
    canonical: `${BASE_URL}/work/`, current: '/work/',
    main: `<div class="page-head"><h1 class="page-title">Work</h1><p class="lead">Selected identities for furniture, hospitality and architecture brands.</p></div>
    <section class="block" aria-label="Projects"><div class="row-head"><span class="label">Projects ${String(projects.length).padStart(2, '0')}</span>${filterBar}</div><div class="grid">${projects.map(cardHTML).join('\n')}</div></section>`
  }));

  const svc = [
    ['01', 'Brand identity', 'Logo, typography, colour and the rules that hold them together.', ['5 to 6 logo directions', 'Typography and colour', 'Brand guidelines', 'Organised final files']],
    ['02', 'Art direction', 'Photography, imagery and layout that give the identity its atmosphere.', ['Visual direction', 'Image and photography direction', 'Campaign and social visuals', 'Presentations and decks']],
    ['03', 'Web design', 'Clear, considered websites that give the identity a consistent place to live.', ['Portfolio and studio websites', 'Layout and typography', 'Build and launch', 'Content you can edit yourself']]];
  const steps = [['Day 1', 'A short call', 'What you’re building, who it’s for and your timeline. Then a written scope and fixed price.'], ['Week 1', 'Directions', 'Five to six directions, each with the idea behind it. You pick one.'], ['Week 2', 'Refine', 'We develop the chosen direction. Two rounds of revisions are included.'], ['Weeks 2 to 4', 'Build the system', 'Type, colour, layouts and real examples, plus a simple guide.'], ['Weeks 3 to 5', 'Final files', 'Everything named and organised, in the formats we agreed.']];
  out('services/index.html', render({
    title: 'Services | Kasun', description: 'Brand identity, art direction and web design for hospitality, furniture and architecture brands.',
    canonical: `${BASE_URL}/services/`, current: '/services/',
    main: `<div class="page-head"><h1 class="page-title">Services</h1><p class="lead">Brand identity and art direction for hotels, restaurants, cafes, furniture brands and architecture studios, plus websites that carry the identity forward.</p></div>
    <section class="rows" style="margin-top:0" aria-label="Services">${svc.map(([n, t, d, l]) => `<article class="svc"><div><span class="label">${n}</span><h2>${t}</h2></div><div><p>${d}</p><ul>${l.map((x) => `<li>${x}</li>`).join('')}</ul></div></article>`).join('')}</section>
    <section class="steps" aria-label="How a project works"><span class="label">How a project works</span><ol style="margin-top:16px">${steps.map(([w, t, d]) => `<li><span class="label">${w}</span><h3>${t}</h3><p>${d}</p></li>`).join('')}</ol></section>`
  }));

  const exp = [
    ['Present', 'Freelance', 'Brand identity designer', ['Design logos and brand identity systems for international clients, from initial concepts through to final files.']],
    ['2021–2026', 'Ogilvy', 'Art director', ['Art directed campaign artwork for brands including Nescafé.', 'Developed visual direction for digital campaigns, social creatives and web banners.', 'Worked with copywriters, account teams and clients from brief to approval.', 'Presented concepts, managed revisions and reviewed junior designers’ work.']],
    ['2020–2021', 'Woodalls Lanka (Pvt) Ltd', 'Creative consultant'], ['2019–2020', 'SAS Sport Ltd', 'Senior creative designer'],
    ['2018–2019', 'Codeways Digital Agency', 'Senior creative designer'], ['2017–2018', 'Crystald Digital Agency', 'Creative designer'], ['2016', 'Inmarc Advertising', 'Graphic designer']];
  out('about/index.html', render({
    title: 'About | Kasun', description: 'Kasun is an independent brand identity designer with 12+ years of experience, including five years as an Art Director at Ogilvy.',
    canonical: `${BASE_URL}/about/`, current: '/about/',
    main: `<div class="page-head"><h1 class="page-title">About</h1><p class="lead">${esc(site.about || '').replace(/\n/g, '<br>')}</p></div>
    <section class="exp" aria-label="Experience">${exp.map(([y, c, r, pts]) => `<div class="exp-row"><span class="label">${y}</span>${pts ? `<details><summary><b>${c}</b></summary><ul>${pts.map((x) => `<li>${x}</li>`).join('')}</ul></details>` : `<b>${c}</b>`}<span>${r}</span></div>`).join('')}</section>`
  }));

  out('contact/index.html', render({
    title: 'Contact | Kasun', description: 'Get in touch with Kasun about a brand identity, art direction or web design project.',
    canonical: `${BASE_URL}/contact/`, current: '/contact/', cta: false,
    main: `<div class="page-head"><h1 class="page-title">Contact</h1><p class="lead">${esc(site.availability || '')}</p></div>
    <section class="contact-list" aria-label="Contact details">
      <div class="contact-row"><span class="label">Email</span><span class="v"><a href="mailto:${esc(site.email || '')}">${esc(site.email || '')}</a></span></div>
      <div class="contact-row"><span class="label">Phone</span><span class="v sm"><a href="tel:+94777231379">+94 777 23 13 79</a></span></div>
      <div class="contact-row"><span class="label">Elsewhere</span><span class="v sm">${(site.socials || []).map((s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.label)} ↗</a>`).join(' &nbsp; ')}</span></div>
    </section>`
  }));


  out('404.html', render({
    title: 'Page not found | Kasun', description: 'This page could not be found.', canonical: `${BASE_URL}/`, noindex: true, cta: false,
    main: `<div class="page-head"><h1 class="page-title">Page not found</h1><p class="lead"><a class="underline" style="margin:0" href="/">Back to the homepage</a></p></div>`
  }));

  projects.forEach((project, index) => buildProjectPage(project, index, projects, site, projectTemplate));

  const urls = [`${BASE_URL}/`, `${BASE_URL}/work/`, `${BASE_URL}/services/`, `${BASE_URL}/about/`, `${BASE_URL}/contact/`, ...projects.map((project) => `${BASE_URL}/projects/${project.slug}/`)];
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((url) => `  <url><loc>${url}</loc></url>`).join('\n')}\n</urlset>\n`;
  write('sitemap.xml', sitemap);
  write('robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${BASE_URL}/sitemap.xml\n`);
  console.log(`Built homepage, Work, Services, About, Contact and ${projects.length} project pages into dist/`);
}

main();
