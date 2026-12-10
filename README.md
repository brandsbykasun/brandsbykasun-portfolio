# Kasun — Personal portfolio

Static portfolio site with content managed through Pages CMS.

## Content editing

- `data/projects.json` contains project cards and case-study galleries.
- `data/site.json` contains homepage, about, contact and social information.
- `.pages.yml` configures Pages CMS forms and image uploads.
- New CMS media uploads are stored in `assets/uploads/` and served from `/assets/uploads/`.

The site reads the JSON files at runtime. Cloudflare Pages deploys the committed changes from GitHub.

## Important

Keep `index.html`, `data/` and `assets/` at the repository root. Do not put them inside an extra enclosing folder.
