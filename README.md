# Kasun Ranawake — Portfolio

A static portfolio website built with Node.js and managed through Pages CMS. Cloudflare Pages builds the site from the repository's `main` branch.

## How the site is built

- `build.js` reads the content in `data/`, fills the HTML templates and writes the finished site to `dist/`.
- `index.html`, `about-template.html`, `project-template.html` and `layout.html` are source templates. They are not standalone published pages.
- `assets/css/site.css` and `assets/js/site.js` are shared by every generated page.
- The header and footer are generated centrally in `build.js`, so shared navigation and contact details stay consistent across the site.
- `data/site.json` stores site-wide copy, services, experience, contact details and social links.
- `data/projects.json` stores project cards, case-study content and media references.
- `.pages.yml` defines the Pages CMS editing interface. New CMS uploads are stored under `assets/uploads/`.

## Repository structure

```
.
├── assets/
│   ├── css/site.css
│   ├── js/site.js
│   ├── responsive/
│   └── project media and uploads
├── data/
│   ├── projects.json
│   └── site.json
├── about-template.html
├── index.html
├── layout.html
├── project-template.html
├── build.js
├── package.json
└── .pages.yml
```

Keep the templates, `data/` and `assets/` at the repository root. The build and Pages CMS configuration rely on these paths, so do not move them into a nested source folder without updating both systems.

## Local build

Requires Node.js 20 or newer. There are no third-party runtime dependencies.

```bash
npm run build
```

The generated website is written to `dist/`. Cloudflare Pages publishes that output directory.

## Editing content

Use Pages CMS for normal content changes:

- Site information: homepage copy, About statement, services, experience, contact email and social links.
- Projects: project titles, summaries, covers, gallery images, videos and SEO fields.
- Media uploads: stored in `assets/uploads/` and referenced from the JSON content.

Do not delete project media based only on its filename. The JSON content and responsive image generator can reference several size variants of the same image.

## Maintenance notes

- Fonts: Bebas Neue (titles, labels and navigation) and Oswald (description text in the contact panel) load from Google Fonts in `build.js`. The signature wordmark uses the local font `assets/fonts/SmithSignature.ttf`, which is required. Do not delete it.
- `assets/responsive/` contains generated image sizes used by responsive `srcset` output.
- `dist/`, `node_modules/`, local environment files and operating-system metadata are excluded from Git.
- Shared visual changes should be made in the common stylesheet or shared header/footer generator, rather than duplicated page by page.
- See `CLAUDE.md` for working rules, the deploy method and the change log.
