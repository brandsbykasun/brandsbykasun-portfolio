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
  identity: 'Brand identity', architecture: 'Architecture', other: 'Other'
}[category] || 'Visual design');
const socialLinks = (site) => (site.socials || []).map((item) =>
  `<a href="${escapeHTML(item.url)}" target="_blank" rel="noopener noreferrer">${escapeHTML(item.label)} ↗</a>`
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

function renderCard(project, index, total) {
  const cover = publicPath(project.cover);
  const srcset = responsiveSrcset(project.cover);
  const imageSrcset = srcset ? ` srcset=\"${escapeHTML(srcset)}\"` : '';
  const number = String(index + 1).padStart(2, '0');
  const count = String(total).padStart(2, '0');
  const year = project.year ? `<div class="project-year">${escapeHTML(project.year)}</div>` : '';
  const discipline = project.discipline || categoryLabel(project.category);
  return `
    <article class="project" data-category="${escapeHTML(project.category || 'other')}">
      <a class="project-link" href="/projects/${escapeHTML(project.slug)}/" aria-label="View ${escapeHTML(project.title)} project">
        <div class="project-indexline"><span>${number} / ${count}</span><span>Selected work</span></div>
        <div class="project-image"><img src="${escapeHTML(cover)}"${imageSrcset} sizes="(max-width: 390px) 100vw, 50vw" alt="${escapeHTML(project.coverAlt || project.title)}" width="${imageSize(project.cover).w}" height="${imageSize(project.cover).h}" ${index === 0 ? 'fetchpriority="high" loading="eager"' : 'loading="lazy"'} decoding="async"></div>
        <div class="project-meta"><div><div class="project-title">${escapeHTML(project.title)}</div><div class="project-type">${escapeHTML(categoryLabel(project.category))}</div></div>${year}</div>
      </a>
    </article>`;
}

function renderMetadata(project) {
  const fields = [
    ['Client', project.client],
    ['Year', project.year],
    ['Discipline', project.discipline],
    ['Scope', project.scope]
  ].filter(([, value]) => value && String(value).trim());
  return fields.map(([label, value]) => `
    <div class="meta-item"><div class="meta-label">${escapeHTML(label)}</div><div class="meta-value">${escapeHTML(value)}</div></div>`).join('');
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
  const sizes = layout === 'full' ? '100vw' : '(max-width: 760px) 100vw, 50vw';
  return `<figure class="gallery-item ${layout}"><div class="gallery-media"><img src="${escapeHTML(src)}"${imageSrcset} sizes="${sizes}" alt="${escapeHTML(item.alt || project.title)}" loading="lazy" decoding="async"></div>${caption}</figure>`;
}

function renderProjectNavigation(projects, index) {
  const previous = index > 0 ? projects[index - 1] : null;
  const next = index < projects.length - 1 ? projects[index + 1] : null;
  const left = previous
    ? `<a href="/projects/${escapeHTML(previous.slug)}/"><div class="nav-label">← Previous project</div><div class="nav-title">${escapeHTML(previous.title)}</div></a>`
    : `<a href="/"><div class="nav-label">← Back to projects</div><div class="nav-title">All selected work</div></a>`;
  const right = next
    ? `<a href="/projects/${escapeHTML(next.slug)}/"><div class="nav-label">Next project →</div><div class="nav-title">${escapeHTML(next.title)}</div></a>`
    : `<a href="/"><div class="nav-label">More work →</div><div class="nav-title">All selected work</div></a>`;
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

function main() {
  const projects = JSON.parse(read('data/projects.json'));
  const site = JSON.parse(read('data/site.json'));
  const homeTemplate = read('index.html');
  const projectTemplate = read('project-template.html');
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
    .replaceAll('{{PROJECT_COUNT}}', String(projects.length).padStart(2, '0'))
    .replace('{{PROJECT_CARDS}}', cards)
    .replace('{{ABOUT_STATEMENT}}', escapeHTML(site.statement || ''))
    .replace('{{ABOUT_COPY}}', escapeHTML(site.about || '').replace(/\n/g, '<br>'))
    .replace('{{AVAILABILITY}}', escapeHTML(site.availability || ''))
    .replaceAll('{{EMAIL}}', escapeHTML(site.email || ''))
    .replace('{{SOCIAL_LINKS}}', socialLinks(site))
    .replace('{{INTRO_HEADLINE}}', escapeHTML(site.introHeadline || 'Clarity comes from knowing what matters, and what can be left out.'))
    .replaceAll('{{OG_IMAGE}}', absoluteURL(projects[0].cover));
  assertNoPlaceholders(home, 'index.html');
  write('index.html', home);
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
    body{margin:0;padding:24px;background:#fff;color:#171717;font-family:Arial,Helvetica,sans-serif}
    main{min-height:calc(100vh - 48px);display:flex;flex-direction:column;justify-content:center;align-items:flex-start;max-width:900px;margin:0 auto}
    h1{margin:0;font-size:clamp(48px,10vw,120px);line-height:.92;letter-spacing:-.06em;text-transform:uppercase}
    a{margin-top:28px;color:inherit;text-decoration:none;border-bottom:1px solid currentColor;padding-bottom:4px;font-size:14px}
  </style>
</head>
<body>
  <main>
    <h1>Page not found.</h1>
    <a href="/">Back to the homepage ↗</a>
  </main>
</body>
</html>`;
  write('404.html', notFound);

  projects.forEach((project, index) => buildProjectPage(project, index, projects, site, projectTemplate));

  const urls = [
    `${BASE_URL}/`,
    ...projects.map((project) => `${BASE_URL}/projects/${project.slug}/`)
  ];
  const sitemap = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((url) => `  <url><loc>${url}</loc></url>`).join('\n')}\n</urlset>\n`;
  write('sitemap.xml', sitemap);
  write('robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${BASE_URL}/sitemap.xml\n`);
  console.log(`Built homepage and ${projects.length} project pages into dist/`);
}

main();
