# Kasun — Personal portfolio

Static portfolio site with content managed through Pages CMS.

## Content editing

- `data/projects.json` contains project cards and case-study galleries.
- `data/site.json` contains homepage, about, contact and social information.
- `.pages.yml` configures Pages CMS project fields, site information and media uploads. New uploads go into `assets/uploads/` and are saved in content as `/assets/uploads/...`.
- New CMS media uploads are stored in `assets/uploads/` and served from `/assets/uploads/`.

The site reads the JSON files during the build. Pages CMS commits edits to the connected GitHub branch; Cloudflare Pages builds and deploys those commits.

## Structure

- `index.html`, `project-template.html` and `layout.html` (404) are templates filled by `build.js`.
- `assets/css/site.css` and `assets/js/site.js` are the only stylesheet and script, used by every page.
- Header and footer are generated once in `build.js`, so every page always matches.
- Homepage text, experience, services, contact details and social links are all editable in Pages CMS (Site information).
- `assets/fonts/` is not published (trial font files).

## Important

Keep `index.html`, `data/` and `assets/` at the repository root. Do not put them inside an extra enclosing folder.

## Adding project media in Pages CMS

- Choose a project cover through the Cover image field.
- Add gallery rows and choose Image or Video as the media type.
- For images, use Gallery image. For videos, use Video file. A poster image is optional.
- New uploads are stored in `assets/uploads/`.
- Existing projects continue to use their current `src` paths; the build supports both the old and new gallery fields.
- Fill in SEO page title and SEO meta description when a project needs custom search-result text. If left blank, the site uses its existing project title and summary fallbacks.
