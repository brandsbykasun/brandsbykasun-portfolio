# CLAUDE.md

This file is the permanent project memory for Claude on this repository. It holds the decisions, completed work, technical changes and established appearance of the site.

## Rules for Claude Code (owner, 2026-12-14). These come first.

1. **One stylesheet with design variables. No `!important`.**
   - All CSS lives in `assets/css/site.css`. Colours, fonts, type sizes and spacing come from CSS variables in `:root`; never hard-code a value that has a variable.
   - New or changed CSS never uses `!important`. If an existing rule blocks a change, fix that rule where it is (lower its specificity, remove its `!important`); never stack another override on top.
   - **Status (2026-12-14):** 0 `!important` (was 1,068). `build.js` (`assertStylesheetHealthy`) FAILS THE BUILD if `!important` appears.
   - **How `site.css` is organised (grouped 2026-12-14):**
     1. **Design tokens** in the first `:root`: colours `--color-*`, fonts `--font-display` / `--font-text` / `--font-mono`, type scale `--text-1` (10px) … `--text-13` (106px), spacing scale `--space-1` (4px) … `--space-16` (38px), and `--gutter` (the page inset, `clamp(10px,1vw,20px)`). Theme colours stay `--paper`, `--ink`, `--muted` and `--line`.
     2. **One section per component**, headed `/* ===== Name ===== */`: Base, Header, Phone menu, Contact panel, Footer, Homepage, Homepage intro, Homepage slideshow, Work cards, Project page, Project navigation, Studio page, 404 page, Cursor. Then the animations and fonts.
     3. Inside a section, rules sit in `@layer legacy { … }` (the base rules) and `@layer win { … }` (the rules that used to need `!important`). Declared order is `@layer legacy, win;`, so win always beats legacy; inside a layer, normal specificity and order apply.
     4. A few sections are marked "(continued: must come after the rules above)": small sets of rules that must stay after another component's rules to keep the current look. Leave them where they are.
   - **To change something:** find the component's section and edit the rule there (in `win` if it's in `win`). Use the tokens. Never add an overriding rule elsewhere; never use `!important`.
   - **How it was proven:** a computed-style comparison of the old and new file on 7 pages × 7 sizes × light/dark (8.3M values), plus the contact panel and phone menu open (1.3M) and every intro state with animations frozen (1.2M). The only differences were timing noise that also happens with the old file (slideshow, typing line) and the removed unused colour variables.
   - **Removed on purpose (no element on any page):** CSS for old designs: services, process steps, facts, the old hero, the old About and 404 classes, `.cta-line`, `.intro-tagline`/`.intro-hint`, `.nav-label`/`.nav-title`, `.project-navigation`/`.project-next-link`. If an old feature ever returns, write its CSS fresh, in its own component section.
2. **One component for each repeated thing.** Every repeated block is rendered by one function in `build.js`, and pages call it rather than copying markup:
   - header, phone menu and contact panel: `headerHTML`
   - footer: `footerHTML`
   - Work card: `renderProjectCard`
   - project media: `orderedProjectMedia` / `renderProjectMedia`
   - project nav strip: `renderProjectNavigation`
   - experience list: `renderExperience`
   - capabilities: `renderCapabilities`

   A new repeated element gets its own function, and its CSS is one block named after it.
3. **Keep a short log of decisions in this file, always.** Every decision gets one dated line in **Decision log** below, in the same commit as the change. The long Change log keeps the detail.

## Decision log (short; newest last)

- 2026-12-14: Projects are self-initiated concepts; never imply client work.
- 2026-12-14: No phone number or street address on the site. "Sri Lanka" appears only in the footer and in "Ogilvy Sri Lanka".
- 2026-12-14: No client or brand names from past agency work (Nescafé removed).
- 2026-12-14: Site email is hello@brandsbykasun.com (Cloudflare Email Routing → Gmail).
- 2026-12-14: Fonts: Bebas (display), Oswald (paragraphs), IBM Plex Mono (data labels only, never on the homepage).
- 2026-12-14: One background colour (`--paper`). Exceptions: the always-dark phone menu and the inverted contact panel.
- 2026-12-14: Visible changes go to a branch preview first; publish only on "Yes, publish it".
- 2026-12-14: Homepage slideshow is locked: not clickable, 275ms per image, sources and order unchanged.
- 2026-12-14: Homepage intro is automatic (name alone on white, then glides into the header).
- 2026-12-14: Work thumbnail = the project's hero (first numbered file); a film hero plays on the card; monochrome on hover.
- 2026-12-14: Project pages end with a Domino-style prev / index / next strip; no "Start a project" call to action anywhere.
- 2026-12-14: Cursor: solid arrow; over clickables a mirrored solid hand, always the opposite colour of the surface.
- 2026-12-14: Favicon is a single "K" from the real Bebas Neue outline.
- 2026-12-14: Wordmark is the largest text at the top; "Selected work" label is 24px / 20px.
- 2026-12-14: Tap targets at least 24px; text at least 11px up to tablet; `tools/site-audit.js` must pass before publishing.
- 2026-12-14: Code rules adopted: one stylesheet with variables, no `!important`, one component per repeated thing, a short decision log.
- 2026-12-14: Stylesheet rewritten: 0 `!important` via cascade layers, colours and fonts as tokens, build fails on `!important`. Proven visually identical.
- 2026-12-14: Stylesheet grouped by component (one section each), type/spacing/gutter tokens added, CSS for old designs removed. Proven identical.
- 2026-12-15: No blue tap highlight on phones (removed site-wide).
- 2026-12-15: Gmail sends as hello@brandsbykasun.com; SPF now includes Google.
- 2026-12-15: Security gaps closed: HSTS header, DMARC (p=none, monitoring; enforcement needs DKIM-aligned sending), DNSSEC on. Namecheap two-factor turned on the same day; Cloudflare and GitHub two-factor turned on later that day (authenticator app; recovery codes kept by the owner, never in the repo). Google already has 2-Step Verification.
- 2026-12-15: CMS test done on a branch: upload file names must be `projectname-01` style. Keep Pages CMS for now; a custom panel is a possible later project.
- 2026-12-15: Bing Webmaster Tools set up (imported from Search Console, sitemap submitted).
- 2026-12-15: Contact panel top edge has no visible line (border matches the panel).
- 2026-12-15: Google Search Console set up (Domain property, sitemap submitted); old `/approach/` redirects to Studio.
- 2026-12-14: SEO: one Person/WebSite in structured data on every page; Studio ProfilePage; breadcrumbs; project share image = hero; image sitemap. Never "Sri Lanka", address or phone in structured data.
- 2026-12-15: Studio panel: a private dashboard at admin.brandsbykasun.com. It's a Cloudflare Worker built from `panel/`, with Google sign-in for the owner only, live Web Analytics and Prepare images. It costs $0 and needs no card. Never put secrets in `panel/`.
- 2026-12-15: Studio panel v2: dark SaaS design (Apple system font / Inter), built to host other digital products later. The owner's own visits are excluded from Web Analytics (owner cookie + Configuration Rule).
- 2026-12-15: Panel shows only real figures: no sample or placeholder data anywhere. Visitor figures count from a clean start (2026-12-15 15:35 UTC) and exclude the owner's visits and bots.
- 2026-12-15: Drive sync: every project on the Work page is copied into the owner's Google Drive (brandsbykasun.com → Work → project → Website copy), every 15 minutes and on "Sync now". It only adds and updates, never deletes. It uses Google's narrowest permission (drive.file), so the panel only sees its own folders.
- 2026-12-15 (owner): Drive sync runs only when the site is published, not on a schedule. Changed files replace the Drive file, images taken out of a project are taken out of its copy, and each project folder has a dated "Change history.txt". The 15-minute schedule was removed.
- 2026-12-15 (owner): never suggest, name or list projects the owner hasn't put on the site, in the panel or anywhere else, and no made-up example project names. Examples use neutral words such as "Project name" or "new-project". An earlier example name was removed from the panel, this file and the CMS hints.
- 2026-12-15: Panel Health page: real checks across the site, security headers, DNS and email, the domain at Namecheap, GitHub builds, Cloudflare and Drive sync, each with where it comes from and how to fix it. It has a log grid of past checks and runs on open (cached 10 min), on "Check now" and once a day. It only reads.
- 2026-12-15 (owner: "Yes, publish it"): Content-Security-Policy added to `_headers` by build.js, after a preview on `csp-preview` passed the site audit with no blocked items.
- 2026-12-18: Health "All checks" list is now a fixed-height scroll box with status filter buttons, so it no longer makes the page very long.
- 2026-12-18: The "Panel runs without errors" check counts "clientDisconnected" runs (a browser leaving before the reply finished) as fine; it only notes how many.
- 2026-12-18: Panel logs are shown for 7 days only; a daily GitHub workflow saves everything as text to logs/ on the repo's panel-logs branch (main needs pull requests), then the panel deletes saved entries older than 7 days. Applies to every panel log (owner). First save 2026-12-18: 25 entries.
- 2026-12-18: The owner's visits are never counted, with no switch: each sign-in and panel visit renews the kr_owner cookie for 400 days (owner).
- 2026-12-18 (owner): projects are uploaded, edited and trashed in the Studio panel; Prepare images is gone (preparing is part of uploading). PNG only (JPG added the same day); the panel names files for SEO and keeps the order from the file numbers. Keywords (up to 10) are for SEO only, not shown on the page. Trash takes only the panel's Website copy out of Drive. Google indexing runs silently and reports on Health. Pages CMS goes once this works live.
- 2026-12-18 (owner): Pages CMS removed (`.pages.yml` deleted) after the panel gained a Site text page for `data/site.json`. The Pages CMS GitHub App (id 866529) is uninstalled by the owner in GitHub settings.
- 2026-12-18 (owner): the panel's GitHub key was made permanent (no expiration); the old key was deleted.
- 2026-12-18 (owner): Progress page and Today's focus removed; time-of-day greeting; a Trash page (Restore / Delete forever); editor drop area on top with replace-by-number and New/Replaced marks; Save only when something changed; images 4 per row.
- 2026-12-18 (owner): unsaved-changes warning, Google search card on the Dashboard, email alerts for new problems, Drafts list, honest project count, Undo for Trash and Hide, faster uploads, phone layout pass. A private preview before publishing was proposed, not built.
- 2026-12-18 (owner: "Yes, publish it"): calmer sizes: content 1,280 → 1,040px, feature 1,440 → 1,160px, headline 92 → 60px max, page titles 64 → 46px, section titles 44 → 34px, paragraphs 19 → 17px, less section spacing (owner: "everything looks huge"). Upwork link above reviews got a 32px tap area. Previewed on `calmer`, audit clean.
- 2026-12-18 (owner: "Yes, publish it"): **Apple/Airbnb/Notion pass** after the owner said the first redesign missed that feel: featured work, swipeable project cards with type chips, designer card with the owner's portrait, service tiles, grey sections (owner OK'd ending the one-background rule), project pages as Airbnb listings (mosaic, photo viewer, sticky "similar project" card, phone bottom bar), Notion-style story and callouts, an enquiry form emailed through the panel (owner OK'd; spam checks instead of a third-party captcha for now), and the three real Upwork reviews. Previewed on `apple-airbnb` (audit clean, 229 panel tests). Step 2 proposed: one page per service, case-study fields, a Journal.
- 2026-12-18 (owner: "Yes, publish it"): **full redesign** ("as if Apple, Figma, Notion and Airbnb designers built it"): Inter only, Apple neutrals, rounded images, pill buttons, frosted sticky header; work moved to the homepage (three to a row, six at a time, Previous/Next beyond six; the owner removed the slideshow); a Contact page replaces the pop-up panel; Services, Studio, project pages and 404 rebuilt in the same system; `/work/` → `/`. Panel Health and Google checks now look at Services, Studio and Contact. `tools/site-audit.js` updated (new pages, header/footer, allowed backgrounds; the phone-homepage-fits-one-screen check removed). Previewed on `redesign` (audit empty, 218 panel tests pass). Gone: Bebas/Oswald/Plex Mono, bracket labels, the homepage intro animation, the contact panel, the slideshow, the custom cursor.
- 2026-12-18 (owner: "Yes, publish it"): logic and overlap review of site and panel. Pricing became framed tables with a button each; homepage slideshow arrows labelled "Previous/Next image" (they move one image); Services on the 404 page; footer left as it was (audit). Panel: placeholder "Next digital product · Soon" and the empty "Studio" sidebar heading removed (sidebar group renamed "Your site"); Site text warns before saving when the Services text mentions a dollar amount that isn't a package price. Kept the Work page (the only list of projects and how Google reaches them). Noted, not changed: the header's "Switch ◐" label, near-duplicate scope choices in the editor.
- 2026-12-18 (owner): a Services page for clients anywhere (not only Sri Lanka): packages with "from" prices in USD (owner chose $650 / $1,500 / $3,200 after comparing with ChatGPT's suggestion; may raise them later once testimonials and a real client case study are on the site), process, terms (2 rounds of changes, 50% to start), questions, client quotes from Upwork to come. Services added to the menu. Previewed on `services-preview`.
- 2026-12-18 (owner: "Yes, publish it"): SEO pass after an audit: real headings and figure captions on project pages, share image size and alt on every page, `/projects/` → `/work/` 301 (in `_redirects`), duplicate font preconnect removed from the homepage. Previewed on `seo-preview` (site audit empty; changed labels measured identical to live). Not done on purpose: sitemap lastmod (the build can't know real dates), longer image caching (the panel replaces images under the same names), self-hosted fonts (separate change).
- 2026-12-18 (owner): image descriptions written by Cloudflare Workers AI from what's in each image, editable, saved as alt text. Mistral Small 3.1 chosen over Llama 3.2 Vision (no licence to accept, better at reading images, still inside the free allowance).
- 2026-12-18: Search Console check. Not indexed (8): 5 "Page with redirect" are the deliberate redirects (http→https, www→apex, /services/ and /contact/), fine; 3 "Not found (404)": /approach/ (crawled 13 Dec before its 301 to /about/ existed; now 301) and /cdn-cgi/l/email-protection twice (Cloudflare Email Obfuscation links), so `robots.txt` now has `Disallow: /cdn-cgi/`. Video indexing: 3 "Video isn't on a watch page" (project films are not the page's main content; expected, pages themselves are indexed). Breadcrumbs 3 valid, Profile page 1 valid, HTTPS 6 of 6. "Validate fix" for the 404 reason was started the same day (owner asked); Google re-checks over the next days to weeks.
- 2026-12-18 (owner: "Yes, publish it"): site changes for the panel are live: client website link, hidden images left off the site and sitemap, project keywords in the JSON-LD.
- 2026-12-18 (owner): whole projects can be hidden from the site (Hide / Show in the panel); a project folder can be dropped on the Projects page; project details are picked from lists (industry, discipline, scope, year, client, filter) with keyword suggestions. Site part previewed on `hide-project-preview` (site audit 84 loads, no issues), published on "Yes, publish it" (af52f51); the branch was deleted.
- 2026-12-19 (owner: "Yes, publish it"): **reference pass** ("I love this smoothness"): slate tokens, Inter Tight headings (light hero), mono pill label, two-tone headlines, hairline rails, soft grey bordered cards, segmented tabs, tile hover image, review tags and source line, a new "Meet your designer" section. Plus **pricing cards** to the owner's brief: equal-height cards, Brand identity as the dark recommended card via a new `featured` flag in `site.json` (panel checkbox, kept by `cleanSite`, one at most), own `--plan-*` palette with a blue accent, "Everything in …" as its own row; one include shortened ("Three applications: …"). Previewed on `smooth` (audit 0 issues, panel tests pass), branch deleted.
- 2026-12-19 (owner: "Yes, publish it"): Inter instead of Inter Tight everywhere (Inter's optical sizes for headlines); review cards redesigned: lead review as a slate card, five stars + "5.0 on Upwork", initials mark instead of photos; Meet your designer rebuilt as a centred stage with floating cards (smaller photo). Previewed on `reviews`.
- 2026-12-19 (owner: "Yes, publish it"): Meet your designer second pass (spec-sheet layout with callout lines, smaller photo, profile sheet on phones, new copy without Ogilvy: `profile.intro`, facts 10+ / 1:1 / Worldwide with icons), the same section on Studio (replacing the host card there), and homepage services as rows instead of tiles. Previewed on `designer`.
- 2026-12-19 (owner: "Yes, publish it"): Meet your designer facts as colour widgets (green, white, blue, dark; reference: widget UI), no year ticks, a bento grid on phones. Previewed on `widgets`.
- 2026-12-19 (owner: "Yes, publish it"): Meet your designer on phones and tablets made simple and text-based (round photo with a ring, big-type fact rows); desktop unchanged. Previewed on `simple`.
- 2026-12-19 (owner: "Yes, publish it"): soft premium look across the site (Daybreak reference; owner: "not wide", so widths unchanged): page gradient, frosted rimmed cards (the pill header was tried and dropped; the previous header bar stays), pill buttons, no rails, footer sheet. Phone designer section made less cluttered (one fact strip, What I do hidden, one main button). Dark colour is almost black instead of navy-slate (owner; later Apple near-black `#1D1D1F`). Latest work became a fast slideshow (owner). Pricing cards stack below 1040px so prices never spill out. Pricing ticks no longer clipped (the circle's outline ran past the icon box; circle r 10 → 9). Previewed on `soft`.
- 2026-12-19 (owner: "Yes, publish it"): sections in frosted panels with tighter spacing, because without rails the content floated in empty space. Previewed on `panels`. (Superseded the same day: panels removed, see below.)
- 2026-12-19 (owner: "Yes, publish it"): section panels removed (owner: too many panels, then "remove round panel"); replaced by a thin line frame like the Glow-up reference (rails at the content edges, full-width lines between sections), tighter spacing kept. Previewed on `sheet`.
- 2026-12-19 (owner: "Yes, publish it"): Apple pass: Apple neutral palette on white (gradient removed), hairlines instead of shadows, Apple blue as the one accent, segmented work tabs, grouped services list, flat grey footer, Apple dark mode. Inter kept as the font (close to SF), the line frame, layout and the colour widgets kept. Previewed on `apple`.
- 2026-12-19 (owner: "Yes, publish it"): Meet your designer (desktop): grey box removed, the grid fades into the page at the edges. Previewed on `fade`.
- 2026-12-19 (owner: "Yes, publish it"): content width 1040 → 1200px (header, footer, sections; not full width). Previewed on `wider`, together with the homepage top background (grid, year, pixel web-design icons, gentle stepped animation; owner is moving into web design).
- 2026-12-19 (owner: "Yes, publish it"): header background: pencil icon instead of the layout icon, smaller icons and digits, grid lighter (45%) and fading at the sides like the designer grid. Previewed on `pencil`.
- 2026-12-19 (owner: "Yes, publish it"): header background: the year replaced by a type specimen, a flipping toggle, colour swatches and a Bezier node. Previewed on `toprow`; then all header pieces scattered at random but balanced (six a side), three plus groups.
- 2026-12-19 (owner's request): panel gets an **SEO opportunity tracker** (new page "Google search") and a **Visitor quality tracker** (Analytics page). Visits are counted by the site itself (`site.js` to `/api/visit`) without cookies or device storage, grouped by a code that changes daily; the owner's devices are never counted and likely bots are kept apart. D1 was chosen over KV because KV's free plan allows 1,000 writes a day, which a busy day could use up and break the enquiry form. The `site.js` part was previewed on `visits` (audit 176 loads, no issues) and published on "Yes, publish it"; the branch was deleted. Pages inside a frame (the site audit) are never counted.

- 2026-12-19 (owner: "please do"): the panel's daily Google check also covers Studio and Contact (only Home, Services and projects before). Indexing requested in Search Console for `/services/` and `/contact/`: Google last saw them as redirects on 15 and 16 December, before the real pages went live on 18 December.

- 2026-12-19 (owner: "Yes, publish it"): the homepage header's grid and animated icons removed (owner: "no need that part"); `renderHeroBg`, `PIXEL` and the `.hb-*` styles are gone. This replaces the header background entries above. Previewed on `plain-header` (audit 176 loads, no issues).

- 2026-12-19 (owner: "Yes, publish it"): the homepage slideshow joined to the line frame, because a floating rounded image inside the lines "doesnt look like a whole thing" (owner). Caption became a strip; flash between images fixed. Previewed on `feature-frame` (audit 176 loads, no issues).

- 2026-12-19 (owner: "All but new artwork", after a brand consistency audit): **brand pass.** One brand mark (tab icon and share image redrawn in Inter), the owner's own neutrals with bronze as the only accent (Apple's colours, blue, greens and pastels removed), six text sizes and two weights (were 15 and 3), three corner rules (were nine sizes), no shadows, one button and one label for the contact form, plain copy, everything left-aligned with equal section space, a calm designer section, and project pages that show the work first. `site.css` rewritten from tokens. Removed: the mono font, pill labels, colour widgets, belief line, principles, the dark review and pricing cards, service thumbnails, the project mosaic and Contact's designer card and price list. Change 10 (new project artwork) is the owner's. Previewed on `brand` (audit 176 loads, no issues). Published on "Yes, publish it"; the branch was deleted.

- 2026-12-19 (owner: "Yes, publish it"): the previous homepage headline is back and the portrait is 200px instead of 360px (Home and Studio). Previewed on `headline`.

- 2026-12-19 (owner: "Yes, publish it"): the Studio facts became large figures in three cells of the line frame. Previewed on `facts`.

- 2026-12-19 (owner: "Yes, publish it"): every image and box is square, because a square slideshow beside rounded cards looked inconsistent (owner). Previewed on `square`.

- 2026-12-19 (owner: "Yes, publish it"): smooth motion across the site, in the spirit of Apple's but not its look (see Design system, Motion). Previewed on `smooth-motion` (60 frames a second at 1440 and 390, nothing left hidden).

- 2026-12-19: panel wording caught up with the site: Dashboard "Views per project" shows Services and Contact instead of the old Work page, Analytics names them, and "Recommended" says it gets the black button.

- 2026-12-19 (owner: "Yes, publish it"): site motion halved, both distance and time. Previewed on `half-motion`.

- 2026-12-19 (owner's brief): pricing cards redone to the owner's exact spec, and the current page stands out in the navigation. Shown as a local diff first, at the owner's request.
- 2026-12-19 (owner: "Yes, publish it"): pricing cards get square corners like every other box, and the recommended card is black in both light and dark mode. Previewed on `black-card` (audit 176 loads, no issues); the branch was deleted.
- 2026-12-19 (owner: "Yes, publish it"): review cards get bright yellow stars with "5.0" on every card, a thin border, a line above the name and larger words for short reviews. Large drawn quote marks were tried and dropped (owner). Previewed on `review-cards` (audit 176 loads, no issues); the branch was deleted.
- 2026-12-19 (owner: "Yes, publish it"): homepage services are compact versions of the pricing cards instead of rows, so visitors get the price and open the Services page for the list. Previewed on `review-cards` (audit 176 loads, no issues); the branch was deleted.
- 2026-12-19 (owner: services and reviews "looks same"): reviews became open rows with large words and no boxes; boxes are for things you compare and press. Previewed on `open-reviews` (audit 176 loads, no issues). Published on "Yes, publish it"; the branch was deleted.
- 2026-12-19 (owner, with a reference): homepage headline centred and slightly larger with pixel icons (coffee cup, pencil, web browser) between words; the portrait is round and centred inside two thin rings with pixel icons; the closing invitation is centred. Icons are black, not coloured (owner). Aterra moved to the newest place in `projects.json`, so it is the Latest work and leads Selected work (owner). Previewed on `centered-hero` (audit 176 loads, no issues). Published on "Yes, publish it"; the branch was deleted.
- 2026-12-19 (owner): the hand-drawn pixel icons replaced with Pixelarticons (MIT, commit c9ecc2d). Previewed on `pixel-icons` (audit 176 loads, no issues). Published on "Yes, publish it"; the branch was deleted.
- 2026-12-19 (owner): pixel icons removed from the homepage headline; the three round the portrait stay. Previewed on `plain-headline` (audit 176 loads, no issues). Published on "Yes, publish it"; the branch was deleted.
- 2026-12-19 (owner): the icons round the portrait are a pencil, a coffee cup (one size larger, so it looks equal) and a browser window. Previewed on `ring-icons` (audit 176 loads, no issues). Published on "Yes, publish it"; the branch was deleted.
- 2026-12-19 (owner: icon weights differ): the three portrait icons have one size, one line thickness and about the same weight. Previewed on `icon-weight` (audit 176 loads, no issues). Published on "Yes, publish it"; the branch was deleted.
- 2026-12-19 (owner): the lines above the first review and below the last are removed; lines stay between reviews. The photo is removed from Studio: shown once on the whole site, on the homepage.
- 2026-12-19 (owner: the three Studio facts look generic): facts shown by circles that echo the portrait rings, with two live clocks, instead of large figures.
- 2026-12-19 (owner's idea): Studio ends with "What you receive", the project folder as a file tree, written as what the client gets, not how the files are organised.
- 2026-12-19 (owner): review rows reordered for hierarchy: person, words, stars and project; labels were tried and dropped (owner). Studio headline, intro and facts centred. All of this was previewed on `fact-circles` (audit 176 loads, no issues) and published on "Yes, publish it"; the branch was deleted.
- 2026-12-19 (owner): in "What you receive" the Logo folder opens once to show its subfolders. Previewed on `open-folder` (audit 176 loads, no issues). Published on "Yes, publish it"; the branch was deleted.
- 2026-12-19 (owner): **Work is its own page again** (`/work/`). The homepage shows the latest six and links there once there are more; Previous/Next paging is gone. Panel: Health and the daily Google check cover `/work/`, Analytics calls it "Work". Tested locally with eight projects.
- 2026-12-19 (owner): the photo graphic is back at the top of Studio, beside the left-aligned headline, the two centred as a pair (the owner had removed it earlier the same day). This and the Work page were previewed on `work-page` (audit 198 loads, no issues; panel tests 250 of 250) and published on "Yes, publish it"; the branch was deleted.
- 2026-12-19 (owner): in "What you receive" Primary logo opens after Logo and shows its files; the section never grows, the lower folders fade out instead. "Show all folders" was added so the deliverables stay reachable.
- 2026-12-19 (owner): Work page cards show their details above and below the image, smaller than on the homepage. Both previewed on `folder-files` (audit 198 loads, no issues) and published on "Yes, publish it"; the branch was deleted.
- 2026-12-19 (owner): "Self-initiated" is shown inside each project only, no longer on the homepage, the Work page or More work. Previewed on `less-labels` (audit 198 loads, no issues). Published on "Yes, publish it"; the branch was deleted.
- 2026-12-19 (owner): a letter A text box added to the portrait ring, upper left. Previewed on `letter-icon` (audit 198 loads, no issues). Published on "Yes, publish it"; the branch was deleted.
- 2026-12-19 (owner: "every section i can see some misalignment"): titles and the text beside them were 6 to 18px off because they were aligned by box tops; now aligned by baseline. Measured by putting a zero-size inline-block before the first text of each column and comparing the bottoms: every difference must be under 1px. Outer lines removed from Experience and Questions, as in the reviews. The Services title and introduction are centred. Previewed on `level-lines` (audit 198 loads, no issues). Published on "Yes, publish it"; the branch was deleted.
- 2026-12-19 (owner agreed with the recommendation): Work's title is centred like Services; Contact, Studio and project pages stay left.
- 2026-12-19 (owner: check the titles on every page, especially hierarchy): **title levels.** h1 `--size-1`, one per page; h2 section titles `--size-2`; h3 names `--size-3`, now 20px on phones up to 24px (it was 24px beside 28px section titles); cards 17px or 15px medium. Package names on Services are h3 under a hidden `Packages` h2; footer labels are no longer headings; .is-centred centres a page title that stands alone (Services, Work, 404). Checked on `work-title` (audit 198 loads, no issues); published at the owner's request in the same message ("fix any issues ... and publish"); the branch was deleted.
- 2026-12-19 (owner's idea): pixel touches beyond the portrait, in four small working places only: theme button, pricing ticks, sent message, 404. Previewed on `pixel-touches` (audit 198 loads, no issues). Published on "Yes, publish it"; the branch was deleted.
- 2026-12-19 (owner): fourth review added, Ashley Southard (Healer Collective), word for word; the owner confirmed it is 5.0 on Upwork. New reviews go first. Previewed on `review-ashley` (audit 198 loads, no issues); the branch was deleted.
- 2026-12-19 (owner: "add a message page in admin so i dont miss anything"; he answers from Gmail, so no email client): **Messages** in the panel. Every enquiry is saved first (D1 `VISITS`, table `messages`), then emailed; if the email fails the client still sees success, the message waits in the panel and Health shows an error ("Enquiries are saved and emailed to you"). What looks like spam (hidden field `website`/`leave_blank` filled, or sent within 3 seconds) is kept under "Possible spam" and not emailed; it used to be dropped silently. API: `GET /api/messages`, `POST /api/messages` `{id, action}` (read, unread, archive, spam, delete; signed in, `x-panel: 1`). "Reply in Gmail" opens a Gmail draft. Messages stay until the owner deletes them. **Never write messages to the log archive or the repo: the repo is public.** Tests: 272 of 272.
- 2026-12-19 (owner: "make my admin panel as a android app"): the panel can be installed from Chrome (menu, Add to home screen). `/app.webmanifest` and `/app-192.png`, `/app-512.png` are public and hold nothing private; they live in `worker.src.js` (`APP_MANIFEST`, `APP_ICONS`). No service worker, so nothing is kept offline on the phone. The idea field now takes 1,200 characters. Tests: 276 of 276.
- 2026-12-19 (owner: "do all four", after a site audit): **found and trusted.** Audit facts: 8 Google showings and 0 clicks in 28 days, all pages and links fine, main image under 2.5 s on a slow phone. Done: (1) homepage title "Brand Identity & Logo Designer | Kasun Ranawake", new description, Work title "Brand Identity Projects | Kasun Ranawake"; (2) each project has **The idea** (`idea` in `projects.json`, one paragraph per blank line, above its facts; without an idea the heading stays "Details"), written from what its images show, and starts with "A concept brand for ..."; (3) share pictures `assets/og/<slug>.jpg`, 1200x630, used when the file exists (some apps don't show WebP): **make one for every new project**; (4) the form's hidden field is `leave_blank`, so browsers don't fill it, and Contact says "I only use your details to reply to you." Previewed on `found-and-trusted` (audit 198 loads, no issues); the branch was deleted.
- 2026-12-20 (owner: "a proper app with proper mobile only UI not just a copy of desktop admin panel"): **the panel has its own phone layout up to 860px** (`studio-panel.html`: styles under "The phone app", code from "The phone app" comment above `route()`). Title bar with Back and one action; bottom menu Home, Messages, Projects, Stats, More; Home shows new messages, the week, Google and Health; a message opens full screen at `#messages/<id>` (so Android's Back works) with Reply in Gmail at the bottom and the rest in a sheet (`openSheet`); projects are picture cards with a sheet; Save and Publish sit at the bottom in the editor and Site text; Health tables become notes. `.m-only` is phone only. **The desktop layout must stay untouched by phone work**; compare pictures at 1280px before publishing. Touch targets at least 40px, inputs 16px so Android doesn't zoom. Tests: 276 of 276, plus 18 tap checks. **Replaced the same day by the next entry**; only "desktop must stay untouched" and the touch sizes still hold.
- 2026-12-20 (owner: "Imagine apple and Airbnb joined together made a app", then "mobile version doesnt need everything that desktop admin panel can do"): **the phone app is its own small app, up to 860px, with three tabs: Clients, Insights, Site.** Uploading and editing projects, website text, prices, Drive and Trash are desktop only; those addresses lead to Clients on a phone (`phonePage`), except while there are unsaved changes. Don't add editing to the phone unless the owner asks.
  - **Look:** one photo chosen by the owner (`APP_PHOTO` in `worker.src.js`, served at `/app-photo-1.jpg`, public, kept by phones for a year, so a new photo needs a new file name) behind the cards and at the top of a client. No project pictures. Inter (Google Fonts, loaded on phones only), black and white, and the review-star yellow only for "needs you". Glass only on controls (menu, round buttons). Icons: Phosphor (MIT, `panel/phosphor-LICENSE.txt`). Follows the phone's light or dark mode unless one is chosen under Site.
  - **Clients:** `stage` is empty (to reply), `replied`, `quoted`, `won` or `lost`; three days without a change after replied or quoted means "Check in" (`FOLLOW_AFTER`); 14 days after won it suggests asking for a review, unless the name is in the reviews. Longest waiting first. Replies are `mailto:` drafts (`draftMail`; prices come from Site text); the app can't see Gmail, so it asks once "Did you email …?" and then moves the stage. Private note per client. API: `POST /api/messages` actions `stage` and `note`. The desktop Messages page doesn't show stages yet.
  - **Site:** Health, Speed, Google search and File server, one sentence and one simple page each (`SITE_PAGES`).
  - Tests: 287 of 287, plus 42 tap checks; desktop pictures at 1280px compared with the version before.

- 2026-12-20 (owner: "Yes, add them"): **phone notifications for new enquiries** (Web Push, free). `worker.src.js`: "Phone notifications"; app: Site, Notifications, and one offer on Clients. Shows "New enquiry: <package>" only; **never put the client's name, email or words in a notification** (lock screen). Possible spam sends nothing. Emails still go out; a notification problem never stops an enquiry and shows on Health as "New enquiries show on your phone". The signing key is made by the Worker and stored encrypted with a key taken from the Google client secret: if that secret changes, drop `push_keys` and `push_devices` and turn notifications on again. `/sw.js` only shows notifications; it keeps nothing offline. Signing out in the app turns notifications off for that phone; for a lost phone, empty `push_devices`. Tests: 313 of 313, plus 43 and 15 tap checks.

- 2026-12-20 (owner: "show the message sent after it sent, more user experience way"): **Contact form: clear sending, sent and failed steps** (see Contact under Pages). The sent panel replaces the form, so nobody wonders whether a message went out, and shows the reply address so a typo can be corrected. Correcting an address sends a second message; the newer one is right. Tested with 15 checks at 390 and 1280px with sending faked; panel tests 314 of 314.

- 2026-12-20 (owner's PDF "Site copy fixes", "check where you can agree"): **copy pass.** Position: brand identity by one designer, start to finish, with prices you can see. Used: new homepage headline and line, Studio renamed About (the URL was already `/about/`), principles, What I do, Experience, Services notes (ownership after the last payment, timeline starts with the brief and the first 50%; both confirmed by the owner), reply within a day, email first with an optional call, Ashley Southard's review removed (owner), project first lines. **Left out on purpose:** the "Not a fit" list (the site needs enquiries), the PDF's About headline (the owner's full name helps search), a third invitation on project pages, "within an hour". Don't add these again without asking.

- 2026-12-20: **Google Search Console shows "Security issues: Deceptive pages" (no sample URL)**, and the public Safe Browsing report marks brandsbykasun.com as partly unsafe (social engineering), not admin.brandsbykasun.com. Checked: domain registered 2026-12-10 (new), both Search Console owners are the owner's accounts, all indexed pages are ours, only the owner's account commits, no foreign scripts. Nothing hacked was found. Likeliest trigger, not proven: the panel's sign-in page carried Google's logo and "Protected by Google's 2-Step Verification". It is now a plain "Private admin page" (`signInPage`). **Never put Google's logo, "Protected by Google" or a password field on it.** **Review requested 2026-12-20** with the owner's yes (Google answered 200, but Search Console showed no confirmation and still offers "Request review"). Don't send another before 2026-12-27: look at Search Console, Security issues and Messages first. The same day, indexing was requested for `/`, `/work/`, `/services/`, `/about/` and `/contact/`.

- 2026-12-23 (owner: "Remove header slide show and enlarge the current project grid to fit the both side lines and remove the lines and remove 'selected work line'"): **homepage work.** The slideshow is gone; the grid is as wide as the line frame and comes straight after the headline; no visible title (kept for screen readers and search); no lines from the headline to the end of the grid (`.no-lines`). The frame starts again at the designer section. Previewed on `wide-grid` (audit 198 loads, no issues). Published on "just publish it for now"; the branch was deleted.
- 2026-12-23 (owner): **the logo can be uploaded in the panel** (Site text, Logo): an SVG for the header, phone menu and footer, plus an optional dark mode version. Without one the name stays as text. Not included: tab icon and share image.

- 2026-12-23 (owner, with screenshots): **one alignment, no long lines.** Header, projects, price cards, reviews, split sections and footer all start and end where the side rails were (`--page` 1296px); the rails, the full-width lines between sections and the lines at the header and footer are gone, and space separates sections instead. Three-column pages share one second column (`--third`), so review text starts under the second project and the second price card. The line "12 years in design … Prices start at $650." left the homepage. The header's "Start a project" button is gone (phone menu too), with a Contact link in the menu instead; the closing invitation and the price cards keep theirs. On About the words sit on the left edge and the portrait on the right. Previewed on `one-edge` (audit 198 loads, no issues). Published on "Yes, publish it"; the branch was deleted.

- 2026-12-23 (owner: "Make black as the website main color", chose "Black background"): **every visit starts black** (`data-theme="dark"` set in `shell`), with `--paper` #000000 instead of #111111; the sun button switches to white. Only a choice made with the button is saved, under the new key `kasun-look`; the old `kasun-theme` was saved on every visit without a choice, so it is ignored. The closing invitation is as large as the homepage headline (`--size-0`) and types itself out once. Previewed on `black` (audit 198 loads, no issues). Published on "Yes, publish it". The Logo card in the panel shows the dark preview on #000000 too.

- 2026-12-23 (owner, with a picture: "make the header look like this but keep our same current font", "bit more breathing room for the header title", "remove the black and white switch entirely"): **new homepage headline and no light version.** The headline is one colour, up to 92px in three lines, with more space above and below; "See the work" has a small orange dot and "Services and prices" is an underlined link; menu links are white. The weight stays 400. The "12 years" line and the header button were in the picture but stay out: the owner had removed both the same day. The theme button, the light colours and the saved choice are gone. Previewed on `hero` (audit 198 loads, no issues). Published on "Yes, publish it"; the branch was deleted.

- 2026-12-23 (owner, with a color picture: "follow this color pallete, only keep a one gray for the very smaller texts. and no need outlines in every box, also make the boxes corners smooth. also the current middle box of the prices cards is way too dark"): **two dark tones.** Page #161617, boxes #212123 (both sampled from the picture; they replace pure black). One grey, #A1A1A6, on text of 15px and under only; titles, introductions and answers are white. No outlines round boxes, form fields, labels or quiet buttons: the lighter tone shows them. Boxes and images have 16px corners, form fields 12px. The recommended price card has the same tone as the others and stands out by its white pill, white button and 8px lift. Previewed on `two-tones` (audit 198 loads, no issues; the audit now accepts the box tone on form fields and review labels). Published on "Yes, publish it"; the branch was deleted.

- 2026-12-23 (owner, with a picture: "follow this footer", "remove navigation links. keep it minimal and clean"): **one-line footer** on the page tone: "© year Kasun Ranawake, Colombo, GMT+5:30" on the left, LinkedIn, Instagram and Dribbble on the right. Gone from the footer: page links, name or logo, "Brand identity and art direction", the running clock, Upwork (still linked beside Reviews). Previewed on `footer` (audit 198 loads, no issues). Published on "Yes, publish it"; the branch was deleted.

- 2026-12-23 (owner's PDF "New_about": "Follow this about page as it is but keep the header fit with our current website direction", folder "static, no animation", photograph and graphic "as it is just like in the home page"): **new About page.** "Start a project" under the introduction; every list is title, one grey line, and a line under each entry; a line between sections (**on About only**, because the PDF has them; the other pages keep no long lines); "I start with one idea about the business." replaces "Approach"; the page ends with "Have a brand to build?" instead of the typed closing invitation. The three facts with circles and clocks are gone. The file tree stays instead of the PDF's list, fully open, and nothing in it moves. Kept from the site, not the PDF: header with Services, footer, font weight, American spelling, white introduction. Previewed on `about-page` (audit 198 loads, no issues). Published on "Yes, publish it"; the branch was deleted.

- 2026-12-23 (owner, with a picture: "just make the price boxes look like this please in the services page also adjust the home page prices box, basically compact version of these also yes i need long lines gone from the entire site"): **outlined price cards, no long lines anywhere.** The price cards are the only boxes with an outline: thin, white on the recommended one; page tone inside; no pill, no lift, no ticks; one grey text, the price, "From, per project. 3 to 4 weeks. Recommended", a list with thin lines, a white button on each. The homepage has the same cards without the list. Package texts shortened as in the picture. The lines between sections on About and between reviews are gone, so no line runs from edge to edge on any page. Previewed on `price-cards` (audit 198 loads, no issues). Published on "Yes, publish it"; the branch was deleted.

- 2026-12-23 (owner, with a picture: "also make the contact page exactly like this"): **new Contact page.** Left: title, one grey sentence, three steps with thin lines, "Prefer email? Find my address here". Right: the form with thin outlined fields, no fill, no placeholder, "Send", "I only use your details to reply to you." Columns 5 to 7, 80px apart, as in the picture. Gone: the "What happens next" box and its numbers, the location and local time line (so also the clock in `site.js`), the "See prices" link. `replyTime` is now "usually within a day." and joins `servicesCta` in one sentence. Kept: page tone, title weight, corners. Previewed on `contact-page` (audit 198 loads, no issues; form tested with a stand-in for sending). Published on "Yes, publish it"; the branch was deleted.

- 2026-12-23 (owner, with a picture: "in the reviews in home lead with my strongest review, put the other two side by side under it, and show the rating only once"): **new homepage reviews.** Stephanie Peebles leads in large type, Cassandra John and Skyler Meek side by side under it, each below a line as wide as its column; five stars and "5.0 on Upwork" once, beside the title; no circles, no pills. The homepage shows the best sentence of a review, `short` in `testimonials`, copied word for word; the whole reviews stay on Services, which follows the same order. Panel: a "Homepage" field under each client quote; the Worker refuses words that aren't in the quote (347 tests pass). Previewed on `home-reviews` (audit 198 loads, no issues). Published on "Yes, publish it"; the branch was deleted.

## Working agreement (from the owner)

- **Start here.** Treat this file as the main reference. Continue the existing work; don't start over after a context reset.
- **Don't re-investigate.** Don't reread the whole project or reopen issues logged here as resolved, unless there's a real reason. Use what's recorded, then open only the files the current task needs.
- **Keep it current, briefly.** After an important change or decision, add a short entry to **Change log** and **Status**. Skip minor actions, don't duplicate, keep it concise.
- **Improve, but keep the look.** The owner trusts Claude's technical judgment. Keep improving the site, but preserve the established appearance unless the owner asks for a design change. Show visible changes on a branch preview first (see the About redesign entry). Keep scale restrained: the owner rejected an oversized project-page redesign.
- **Log every Cloudflare change (owner's standing request, 2026-12-14).** Any change made in the Cloudflare dashboard or API that affects the site gets a dated entry in **Cloudflare log** below, and the **Cloudflare setup (current)** snapshot is updated in the same commit. That covers DNS records, rules, Email Routing, Pages projects and settings, analytics, SSL and security. Record old values before deleting or replacing anything, so it can be restored.
- **Keep this file complete, ALWAYS (owner's standing order, 2026-12-14: "PERIOD, ALWAYS!").** Every change that settles a design rule, a shared component, a CSS convention or something that must never change goes into **Design system (current truth)** below, in the same commit as the code. If a later decision replaces an earlier one, edit that section to the new truth and mark the old Change log entry as superseded. A session should be able to rebuild the site's look from that section alone.
- **Communicate plainly.** The owner is a designer, not a developer: explain in plain language and do the uploading for them.

## Project

- This is the portfolio site of Kasun Ranawake, an independent brand identity designer and art director. Live at https://brandsbykasun.com/.
- It is a static site built by `node build.js` from `data/*.json` and the HTML templates into `dist/`. There are no dependencies.
- Cloudflare Pages builds and deploys `main` automatically. Only the Pages project `brandsbykasun-portfolio` builds (production plus branch previews). The old `brandsbykasun-preview` project has its builds disabled.
- Content is edited in the Studio panel (admin.brandsbykasun.com): Projects (`data/projects.json` and `assets/`) and Site text (`data/site.json`). Pages CMS (`.pages.yml`) was removed on 2026-12-18 at the owner's request.
- Design reference the owner admires: https://www.dominony.com/ (Domino New York).
- `panel/` is the owner's private **Studio panel**, not part of the public site: `build.js` copies only `assets/` and the pages it renders, so nothing in `panel/` is published at brandsbykasun.com. See **How changes are shipped → Studio panel**.

## Rules (do not break)

1. **Do not change the site's appearance unless the owner explicitly asks.** Visible changes go to a branch preview first and to `main` only after the owner says "Yes, publish it". Run `siteAudit()` (`tools/site-audit.js`) on the preview first; it must return an empty list.
2. **Test on the preview before publishing:** phone (320–412px), tablet (768) and desktop, light and dark, plus the audit.
3. **No `!important`** in `site.css` (the build rejects it). Change a rule at its source; use the tokens.
4. **Header, phone menu, footer and the closing invitation live only in `build.js`** (`headerHTML`, `footerHTML`, `ctaHTML`, the `NAV` list). Never add page-specific copies.
5. **Font: Inter for everything** (see Design system → Type). Don't add fonts.
6. **The website is black only** (owner 2026-12-23): one set of colour tokens in `:root`, no theme switch, no `data-theme`. Use the tokens, never hard-coded colours.
7. **Keep CSS braces balanced** (`assertStylesheetHealthy` fails the build otherwise). Keep `data/*.json` valid JSON.
8. Don't rename or delete media based only on the file name: `data/projects.json` points at the files.

## Design system (current truth)

This section is the authority on how the site looks and is built. Change logs below explain history; this section says what is true NOW. Update it in the same commit whenever any of it changes. **Brand pass 2026-12-19** (owner asked for a brand consistency audit, then approved changes 1 to 9, "All but new artwork"). It replaces the Apple, Airbnb and Daybreak passes; `site.css` was rewritten from the tokens, with nothing layered on top.

### Never change (without the owner explicitly asking)
- **The aim (owner, 2026-12-19):** the work first, restrained, near monochrome, one type family, short plain copy, strict consistency. It must feel like the owner's own brand: **never copy Apple's (or Airbnb's, Figma's) exact colours, blue accent or controls.**
- **What is the owner's own, keep it:** the **one shared left and right edge**, one-colour titles (the second half of a title keeps the class `.soft`, but no grey), the portrait, the bronze accent, first person ("I").
- **A rule for everything, no one-off styles.** If a new part needs a size, colour, space or corner that isn't a token, use the nearest token.
- **Header:** full-width bar, name on the left, no pill around it (owner).
- **Everything is left-aligned except four places (owner, 2026-12-19):** the homepage headline, the homepage designer section, the closing invitation and the top of Services and Work (title and introduction) are centred. Rule: **centre a page title when it stands alone; keep it left when something sits beside it or continues right under it** (Contact, Studio, project pages).
- **Pixel icons** (`PIXELS` and `pixelIcon` in `build.js`): from **Pixelarticons** (MIT, `tools/pixelarticons-LICENSE.txt`; owner: "proper icons", not drawn by Claude). Take any new one from the same set. No colour (owner): always `--ink`, so white on black. All shown at 36px (a multiple of 12, so the pixels stay sharp) so every line is 3px. They must look equally heavy (owner): straight lines one pixel thick, 10 or 11 pixels tall. That is why the cup has steam and the pencil is our own upright drawing (the set's diagonal pencil has thin, dotted lines; joined diagonals look too thick). Pencil, cup, browser and a letter A text box (our own drawing, the set has none) sit on the ring round the portrait (owner). The set's folder icon (24px) is in Studio's "What you receive" tree. **Small working touches (owner, 2026-12-19: "very few places only little bit"), two only (the pricing ticks went with the new cards, 2026-12-23):** an envelope beside the contact form's thank-you (36px), a compass on the 404 page (60px). Nowhere else: not in titles, buttons, reviews or on project images (icons between the headline's words were tried and removed, owner), never animated.
- **Honesty:** the three projects are **self-initiated** ("I made for myself" in the first sentence of each project page since 2026-12-20, "concept" before; "Self-initiated" in each project page's Details; **not on cards or lists**, owner 2026-12-19, so it must stay on the project pages). Never imply client work. Never claim more than the CV supports ("12 years in design", confirmed by the owner 2026-12-20; the Experience list starts at 2017, the earlier roles are still to be added).
- **Privacy:** never publish the phone number or the street address (Padukka). Location is shown as "Colombo, Sri Lanka".
- **"Sri Lanka" appears only in the experience entry "Ogilvy Sri Lanka"** (the Contact page line went on 2026-12-23). Not in headlines, intros, meta/OG descriptions or JSON-LD.
- **No client or brand names from past agency work** (owner, 2026-12-14), anywhere (copy, alt text, meta, JSON-LD, file names).
- **Reviews are real only**, from `site.json` `testimonials`. A shortened one (`short`) is a whole sentence copied word for word, never reworded. Never publish sample or invented reviews.
- **Project images keep their colours on hover** (replaces the monochrome hover of 2026-12-14).

### Colour (5 neutrals, 1 accent)
- `--paper` page, `--panel` boxes, form fields, quiet buttons and labels, `--line` lines inside lists, `--text-2` **the one grey, only for text of 15px and under** (owner), `--photo-dark` the photo viewer, `--ink` text and main button, `--accent` bronze, `--star:#FFCC00` review stars only, `--dot:#F04E23` only the dot in the homepage's main button.
- **Values (from the owner's picture, 2026-12-23):** `--paper:#161617`, `--panel:#212123`, `--line:#343437`, `--text-2:#A1A1A6`, `--ink:#F5F5F7`, `--accent:#C2A878`.
- The accent is only for link hover and keyboard focus. Never a background. `--error` is for form errors only. `--on-photo` / `--photo-dark` are for controls over photos and the photo viewer, the same in both modes.
- `meta theme-color` is `#161617` (`shell` in `build.js`). There is no light version and nothing is saved in the browser. Printing is always black on white.

### Type (1 family, 6 sizes, 2 weights)
- **Inter only** (`Inter:opsz,wght@14..32,400..500`, one Google Fonts request in `headAssets`). No second font.
- `--size-hero` 44 to 92px (homepage headline only), `--size-0` 40 to 76px (closing invitation only), `--size-1` 40 to 64px (page headline, one per page), `--size-2` 28–40px (section titles, price on a pricing box), `--size-3` 20–24px (names, prices), `--size-4` 17px (reading), `--size-5` 15px (buttons, menus, notes), `--size-6` 13px (small labels, the smallest allowed).
- Weights: 400 for text and all large sizes, 500 for buttons, names and labels. Large sizes: line height 1.1, letter spacing -0.03em. Text: 1.5 and -0.01em. No capitals-only text.
- **Tap targets at least 24px**; `tools/site-audit.js` checks it.

### Space, corners, lines
- Space: `--space-1…7` = 4, 8, 16, 24, 40, 64, 96. Every section has `--section` (56–96px) above and below. Content width `--page:1200px` (owner: an ideal width, never full width), side margin `--edge` 20–48px.
- Corners (owner 2026-12-23, "smooth"; square before): `--corner-box` 16px for every box and image, `--corner-small` 12px for form fields, `--corner-button` for every button and label. The portrait is round.
- **No outlines round boxes** (owner 2026-12-23): the lighter tone separates them. Only the price cards, the form fields and the "sent" panel have one (owner's pictures, same day). One line style, `--border` (1px `--line`), only between entries of a list, in the file tree and the portrait rings. **No shadows, no gradients.**
- **One alignment (owner 2026-12-23; replaces the line frame):** the header, every section and the footer share the same two edges: `--page` 1296px, `--edge` at least 20 to 48px beside it. Three columns 24px apart (`--third`): project cards, price cards, reviews (person, words), `.split` (title, content), and project details all use them (Contact has its own 5 to 7 split, owner's picture), so second columns line up down the page. **No rails, no full-width lines,** also not under the header or above the footer. No exceptions (owner 2026-12-23, "from the entire site"; reviews and About sections included). Short lines stay inside lists in one column (About lists, questions, price cards, project facts, the two smaller homepage reviews). `--section` clamp(72px,8vw,120px) once between sections.
- Breakpoints: phone ≤640px, header menu and two-column layouts ≤820px, boxes, forms and project details ≤960px, project grid ≤1024px.

### Feedback
- **Current page** in the navigation: a 2px line under it; every link is `--ink`. Same in the phone menu.
- Hover: links and names turn bronze; the main button gets slightly lighter; quiet buttons get slightly lighter. Press: every button scales to 0.99. Keyboard focus: 2px bronze outline.

### Motion (owner 2026-12-19: "can we try apple's smoothness")
- One curve `--ease` (starts quickly, settles slowly) and three speeds: `--time` 120ms (hover, press), `--open` 200ms (menu, viewer, answers, page changes), `--settle` 450ms (content arriving); all halved on 2026-12-19 (owner: "reduce the current site motion in 50%"), don't raise them again. Quiet and slow-settling; nothing bounces, spins or loops.
- **Arrivals:** `site.js` adds `.is-waiting` to pieces below the first screen; each fades and rises 14px once when scrolled to, neighbours 45ms apart. Never hidden without JavaScript, in print, with reduced motion or inside a frame (the site audit). New components: add their class to the `pieces` list.
- **Pages** fade into each other with the header still (`@view-transition`), `/#work` scrolls smoothly, and questions open evenly (`::details-content`). Browsers without these features simply change at once.
- `prefers-reduced-motion` turns all of it off. Test motion in a visible or headless browser at full speed: a hidden browser pane runs at one frame a second.

### Brand mark
- "Kasun Ranawake" in Inter 500, capital K and R, **or the owner's uploaded SVG** (`logoHTML` in `build.js`; `logo` in `site.json`: `src`, `width`, `height`, `flip`, optional `dark`, `darkWidth`, `darkHeight`; files in `assets/logo/`, named by content). It shows in the header (64px high) and phone menu at its own size, up to 200 × 32px, 160px wide up to 820px. The site is black, so it shows the version for dark backgrounds (`dark`), or, for a one-color dark logo (`flip`), the same file turned light by a filter. `/assets/logo/*` has its own headers (own styles allowed, sandboxed, cached a year). **Tab icon** (`assets/favicon.svg`, `favicon.ico`): the K from the same letters, ink on paper, reversed in dark mode. **Share image** (`assets/og/og-image.png`, 1200×630): the name inside the line frame with "Brand identity and art direction". All three were drawn from Inter Medium's outlines (the Bebas versions are gone).

### Shared components (one source each)
- **Buttons:** `.btn` + `.btn-primary` or `.btn-secondary`, a 44px pill; `.icon-btn` round. **"Start a project" is the only label that opens the contact form**; "Send" sends it; "View project" opens a project. `.link` is a link on its own line with a "›"; `.inline-link` is a link inside a sentence. `.inline-button` is a button that looks like `.inline-link`, for an action inside a sentence.
- **Header** (`headerHTML`): name or logo; Work (`/work/`), Services, About, Contact in `--ink`; no button, no theme switch and no line under it (owner 2026-12-23). ≤820px: name and menu button; the menu sheet lists the same four links.
- **Footer** (`footerHTML`, owner's picture 2026-12-23): one line on the page tone, no box, no line, no page links: "© year Kasun Ranawake, Colombo, GMT+5:30" in `--text-2`, then the `socials` from `site.json` in `--ink`, without Upwork. 15px. When there is no room for one line (phones) the profiles go underneath.
- **Closing invitation** (`ctaHTML`): "Tell me what you need. I'll reply with a price." centred, in `--size-0` (40 to 76px), and one button. On every page except About, Contact and 404. It **types itself out once** when first in view (`.untyped`, `.is-typing` in `site.js`, 40ms a letter, a blinking caret that leaves at the end); the space is kept so nothing moves, and with reduced motion or no script the whole text is simply there.
- **Section head** `.section-head` (title left, note right) and **split** `.split` (title left, content right two thirds).
- **Box** `.box`: the one box, `--panel`, 16px corners, no border. Used for the project price only.
- **Alignment (owner, 2026-12-19):** in `.split` the title and the first line beside it share one baseline (`align-items:baseline`); so do caption rows and, in reviews, the name and the first line of the words. Check with the measuring idea in the Decision log when adding a section.
- **Rows** `.row` (`rowHTML`): a line under every entry, none above the first. All lists on About, nowhere else.
- **Project card** (`renderProjectCard`): up to five images to swipe or step through, dots, arrows on hover; a 00 film plays muted in the first slide. Name, year, line below. **On the Work page only** (`label: true`, owner 2026-12-19) small lines instead: name (15px) and field above the image, what was done and the year (with the client's name, if any) below, 13px.
- **Type filter** (`renderChips`) and **pager**: only with more than six projects.
- **Designer** (`renderDesigner`): a **round** photo, the only round image. It is small: 200px, 160px up to 820px (owner 2026-12-19: 360px was "way too big"). Homepage (`.portrait`): everything centred, the photo inside two thin rings with three pixel icons on the outer one, then name, role, `profile.intro`, "About me". About (`.studio-top`): headline and intro left-aligned, the same photo graphic on the right edge; up to 820px the graphic goes under the words. **The photo appears only in these two places.**
- **Homepage reviews** (`renderPraise`, owner's picture 2026-12-23): five yellow stars and "5.0 on Upwork" once, beside the title; `.praise--lead`, the first review, at `--size-1`; the others in two columns 48px apart, `--size-3`, each with a line above as wide as its column, the people level; name in white, `detail` and `project` in grey 15px; curly quote marks. Shows `short` when it is word for word in `quote`, else the whole quote. One column up to 820px, the lead at `--size-2`.
- **Reviews on Services** (`renderReviews`, `renderQuotes`): "5.0 on Upwork" beside the title (link from socials), then open rows `.quote` with space between them, no lines, **no boxes, so they never look like the pricing cards** (owner): on the left third the person (initials in a 64px white circle `.initials`, name, position, company; `detail` is split at its last comma), on the right the words at 24px, under them five bright yellow stars (`--star`) with "5.0" and the project in a filled pill. **No labels** (owner). Up to 820px stacked: stars and pill, words (17px), person. All reviews are 5.0; a different rating would need a field first.
- **Steps** `.steps` (plain numbers), **check list** `.check-list`, **plain list** `.plain-list`, **questions** `.faq` (`<details>`).

### Pages
- **Home `/`:** "Brand identity and logo design by one designer, start to finish." (owner's copy brief, 2026-12-20; replaces "An independent practice building brands with a point of view."), centred, one colour, `--size-hero`, no icons, the most space above and below of any section; no line under it (owner removed it 2026-12-23); "See the work" (`.btn-dot`, a small orange dot) and "Services and prices" as an underlined link; the projects (`#work`, no visible title; three to a row, **the latest six only**, `HOME_PROJECTS`; with more than six a "See all projects" link to `/work/` appears under them); designer; Services (`renderTiles`: compact pricing cards `.plan--compact` with name, summary, price and time, the recommended one black; the whole card opens its full card on `/services/` through "See what's included"); Reviews; invitation. JSON-LD: Person, WebSite, ItemList.
- **Work `/work/`** (`work-template.html`, `buildWorkPage`; owner 2026-12-19): "Work", one line, every project newest first as the same cards three to a row, invitation. With more than six projects of two or more types, type buttons (All, Brand identity, ...) sit above the grid. No paging. JSON-LD: CollectionPage, ItemList, breadcrumbs. Project pages' breadcrumb and "All work" lead here.
- **Project `/projects/<slug>/`:** breadcrumb, name, one or two sentences (`overview`), then **the work straight away**, each image once, 4:3, any still opens the full-screen viewer (`<dialog data-lightbox>`, photos in `data-photos`). After the images: Details (client, discipline, year, scope as text; `idea` above them if filled in) beside the price box (`packageFor` picks the closest package; `/contact/?package=…&project=…`; a bottom bar ≤960px). More work, invitation.
- **Services `/services/`:** headline, intro; three pricing cards (`.plan`, **owner's picture 2026-12-23**: page tone, 1px `--line` outline, 16px corners, 32px padding, 24px apart; the `featured: true` card has a 2px `--ink` outline, nothing else; name; one grey 15px text, `summary` then "Best for …" from `bestFor`; price; "From, per project. `time`. Recommended"; the list with thin lines between, 15px 500; "Start a project", white on every card). The rows of the three cards share one subgrid, so names, prices, lists and buttons stay level. Stacked up to 980px. The homepage has the same cards compact (`renderTiles`: no "Best for", no list, "See what's included"; the whole card is the link); note; How it works; Good to know; Reviews; Questions; invitation. Data from `site.json`, editable on the panel's Site text page. From $650, $1,500 and $3,200. JSON-LD: WebPage, Service + OfferCatalog (USD), FAQPage, breadcrumbs. The build fails on purpose with no package.
- **About `/about/`** (labelled "Studio" until 2026-12-20; layout from the owner's PDF, 2026-12-23): headline, introduction and "Start a project" beside the photo graphic; then `.split` sections with space between them, no lines: `aboutApproach` as a title beside the `principles` (the first sentence is the title, the rest the grey line), **Who I work with** (`goodFit`), What I do (`capabilities`), Experience (role and details in one grey line, `period` on the right), **What you receive** (`renderHandover`, `handover` in `site.json`: one line with "See the packages", then a file tree of the Brand identity package's deliverables, **always open, no animation** (owner), not even the site's settling motion; only list what the packages on Services promise), "Have a brand to build?" with a button. Every list uses `rowHTML` / `.row`: title 17px, grey line 15px, a line under each entry; final full stops of titles are dropped. JSON-LD: ProfilePage.
- **Contact `/contact/`:** `.contact-grid`, 5 to 7. Left: "Start a project", `servicesCta` joined with `replyTime` ("usually within a day.", lower case, Contact only) in grey 15px, `.next-steps` (three lines, thin lines between), `.form-alt` "Prefer email? Find my address here" (first click shows the address, the next opens an email). Right: the enquiry form, `--line` outlined fields without fill (name, email, package, budget, start, message; `?package=` and `?project=` prefill it), posted by `site.js` to `https://admin.brandsbykasun.com/api/enquiry`; errors next to the field; email link as fallback. Up to 960px the form comes straight after the title, the steps last. JSON-LD: ContactPage. **Sending:** the button says "Sending" with a turning ring and the fields fade; after 5 seconds "Still sending"; a failure keeps every word and the button says "Try again". **Sent:** the form, its lead and the email line give way to `.sent`: pixel envelope, "Your message is sent", the address the reply goes to, "Correct it and send again", a copy of what was sent, "See my work" and "Send another message". Focus moves to its title.
- **404:** "This page doesn't exist." and one button home. `noindex`, no canonical.
- **Redirects** (`_redirects`): `/projects/` → `/work/`, `/approach/` → `/about/`. `/work/` is a real page again since 2026-12-19.

### Project images (the owner makes these; agreed rules for new artwork)
- 4:3 everywhere. Same order for every project: cover, the logo alone, main use, close-up, second use, on screen, colours. Cover: one strong photo to all four edges with the name once and nothing else. Flat panels: the item centred, 60–70% of the height, one panel colour per project. The same palette page for every project. Full colour, soft daylight.
- Still to redo by the owner (audit change 10): the Formwork cover, the palette pages, and the Gudfellas label that says "Netherland" instead of "Netherlands".

### Copy
- Short, flat, plain sentences. Say each thing once, on the page where it matters. No groups of three matching lines, no slogans. First person. American spelling (US dollars). **Don't use** (owner's copy brief, 2026-12-20): point of view, considered, quiet, room to breathe, "independent practice", concept, fictional, packaging, long dashes. Say "12 years". Work is by email, with a call if the client wants one: every page must say the same.

### SEO
- JSON-LD as listed per page; one Person (`/#person`) and WebSite (`/#website`) referenced by `@id`. Never the street address, phone or "Sri Lanka" in structured data.
- `sitemap.xml`: home, services, about, contact and every project, with each project's still images.
- Titles: Home "Kasun Ranawake | Brand Identity & Art Direction"; Services "Brand Identity & Logo Design Services | Kasun Ranawake"; Studio "Studio | Kasun Ranawake, Brand Identity & Art Direction"; Contact "Contact | Kasun Ranawake, Brand Identity Designer"; projects from `seoTitle`. Descriptions at most about 155 characters. Share image size/alt added by `write()` (`SHARE_DETAILS`).
- Bing Webmaster Tools and Google Search Console: as set up on 2026-12-15 (Domain property, sitemap submitted). Claude uses Search Console only when the owner is signed in.

### Security headers (current truth, 2026-12-15)
- Written by `build.js` into `_headers`: HSTS, nosniff, Referrer-Policy, X-Frame-Options SAMEORIGIN, Permissions-Policy and **Content-Security-Policy** (`default-src 'self'`; scripts `'self'` + one `'sha256-…'` per inline script + `https://static.cloudflareinsights.com`; styles `'self' https://fonts.googleapis.com`; fonts `'self' https://fonts.gstatic.com`; images `'self' data:`; media `'self'`; connect `'self' https://cloudflareinsights.com https://admin.brandsbykasun.com` (the enquiry form); frame-ancestors/base-uri/form-action `'self'`; object-src `'none'`; upgrade-insecure-requests).
- `write()` fingerprints every inline `<script>` (JSON-LD excluded), so any inline script is allowed automatically in its exact built form (the theme script is gone since 2026-12-23).
- **Never add** `'unsafe-inline'`/`'unsafe-eval'`, inline `style=""` attributes, `<style>` blocks or `on…=` handlers. (The CSP also blocks `eval`/`new Function` in the page; test scripts locally instead.) A new outside host must be added to the CSP and pass a preview with no console CSP errors plus `siteAudit()`.
- Cloudflare Email Obfuscation and Web Analytics inject allowed scripts. Rocket Loader would need testing.

### CSS conventions
- One stylesheet, `assets/css/site.css`: tokens, then base, then one `/* ===== Name ===== */` section per component in page order. No `@layer`, no `!important`, no page-specific overrides of shared components; a page-only element gets its own class.
- Use the tokens for every colour, size, space and radius.
- `site.js` holds only live behaviour: phone menu, card swiping and paging, the photo viewer, the visit counter, current page, year, Contact email, reduced-motion videos.

### Content and build conventions
- Content comes only from `data/site.json` and `data/projects.json` (edited in the Studio panel). Templates hold structure; `build.js` renders: `index.html` (home), `project-template.html`, `services-template.html`, `about-template.html`, `contact-template.html`, `layout.html` (404).
- Order is newest-first everywhere: the build reverses the data order.
- **File names: `projectname-01.webp`, `-02`…** (a hyphen or underscore before the number); the lowest number is the hero and the card thumbnail; a `00` film can lead (give it a poster).
- Uploads: images about 2000px WebP/JPG under 1 MB; MP4 under 20 MB.
- Voice: American spelling (worldwide clients, USD). An independent *practice*. See Design system → Copy.

## How changes are shipped

On the owner's Windows PC there is no git, no Node.js and no winget. GitHub CLI is unpacked at `%USERPROFILE%\tools\gh\bin\gh.exe` (not on PATH) and signed in as the repo owner. The owner has authorised direct pushes to `main` for requested fixes.

To commit without git, use the GitHub Git Data API via `gh api`:

1. Read `main`'s sha with `gh api repos/brandsbykasun/brandsbykasun-portfolio/git/ref/heads/main`. Confirm it is the sha you based your edits on, and stop if `main` has moved.
2. Create a blob for each changed file (`POST git/blobs`, base64).
3. Create a tree with `base_tree` set to the current commit's tree (`POST git/trees`).
4. Create a commit with `parent` set to the current `main` (`POST git/commits`).
5. Update the ref with `PATCH git/refs/heads/main` and `force:false`.
6. Watch `commits/<sha>/check-runs` until the Cloudflare Pages check (`brandsbykasun-portfolio`) shows `success`, then verify on the live site. Cloudflare can serve the previous build for ~10–20s after success; re-check before concluding something failed.

**Site audit, required before publishing any visible change:** open the branch preview, paste `tools/site-audit.js` into the browser console and run `await siteAudit()`. It must return an empty list. It checks 7 page types × 6 sizes (320×568 … 768×1024) × light/dark for:
- horizontal overflow and off-screen text
- text under 11px (phones and tablet)
- header and footer overlaps
- the phone homepage fitting one screen
- tap targets under 24px
- off-colour backgrounds

It takes about 75s. In the built-in browser, start it with `window.siteAudit().then(r => window.__r = r)` and read `__r` later, because one call times out at 45s. `/tools` is not deployed.

Because there is no local Node.js, `build.js` can't be run locally; the Cloudflare build is the check. If that build fails, Cloudflare keeps serving the previous deployment.

**Testing gotcha:** header links have a 180ms colour transition. In a background browser tab it doesn't advance, so computed colours read stale. Confirm colours with a screenshot.

### Studio panel (`panel/`)
- **Enquiry form endpoint (2026-12-18):** `POST /api/enquiry` is public (before sign-in). CORS allows only `https://brandsbykasun.com` and `*.brandsbykasun-portfolio.pages.dev`. Spam: hidden `website` field and under 3 s on the page are silently dropped; at most 5 an hour per IP and 40 a day (KV `enquiry:ip:*`, `enquiry:day:*`). Valid enquiries are emailed with `ALERT_EMAIL` to `ALLOWED_EMAIL` from panel@brandsbykasun.com with the client as reply-to. Last send in KV `enquiry:last`, failures in `enquiry:error`. Turnstile can be added later if spam gets through (needs a Cloudflare widget and a secret). **Since 2026-12-20** it answers as soon as the message is saved and sends the email and the phone notification right after (`ctx.waitUntil`); only when saving fails does the visitor wait for the email.

- **Visitor quality (2026-12-19):** `site.js` sends `POST /api/visit` (public, sendBeacon, same allowed origins as the enquiry form) for each page view, a click on email, Instagram, Dribbble, Upwork or LinkedIn, and a sent enquiry.
  - **Privacy:** no cookies, nothing stored on the device, no IP address or browser text saved. Events carry a hash of IP + browser + a random daily salt; the salt is deleted the next day, so a person can't be followed across days (a returning visitor counts as a new visit). Kept 90 days. The panel's `/privacy` page describes it.
  - **Own visits:** `site.js` sends nothing when `kr_owner=1`, and the Worker refuses requests carrying it or a panel session.
  - **Bots:** kind `bot` from the user agent, `navigator.webdriver`, Cloudflare's verified bot category, a missing Accept-Language, or a hosting network (some VPN users land here). Crawlers without JavaScript never report. Previews are kind `preview`, never shown, deleted at the first visit a day later.
  - **Limits:** 120 events a day per visitor, 5,000 a day in all. If the database fails, the visitor notices nothing.
  - **Storage:** D1 `studio-panel-visits` (binding `VISITS`): `events` (at, visitor, kind, type, path, country, device, source) and `daily` (salt and counters, today only).
  - **Levels** (`buildVisits`; 30 quiet minutes end a visit): Hot lead = clicked email or sent an enquiry; Strong lead = opened Contact and viewed a project; Interested = opened Contact, viewed two projects, went to a profile, or viewed a project and Services; otherwise Just looking. `GET /api/visitors` (signed-in) returns 30 days.
- **SEO opportunities (2026-12-19):** `seoOpportunities` in the Worker, returned as `seo` in `GET /api/search` (cached 6 hours with it). Compares the last 28 days with the 28 before: searches with average position (Close to page one = position 10 to 20), pages shown 20+ times with under 2% clicks, pages that had 10+ showings and lost 30% or more, and up to 4 suggestions of which project to improve and which words it lacks. The owner's and projects' own names are marked and never become advice; a suggestion needs 3+ showings. Shown on the panel page `#search` ("Google search").

The private dashboard for the owner is at https://admin.brandsbykasun.com.
- **Pages:** Dashboard, Analytics (with Visitor quality), Google search, Projects (with Upload project / Edit project, page `#editor` and `#editor/<slug>`), Trash, Site text, Health, Performance, File server, Drive sync. Progress (and the Dashboard's "Today's focus") were removed on 2026-12-18 (owner). The Dashboard title greets by time of day with a small colourful icon: Good morning (5–12, sunrise), Good afternoon (12–17, sun), Good evening (17–21, sunset), Good night (moon and stars); the icons are the one place the panel uses colour. "Your visits excluded" is no longer shown (it is still true). "Prepare images" was removed on 2026-12-18 (owner): preparing images is part of uploading.
- **Look (v2, 2026-12-15):** dark by default (light via the theme button; choice saved in `localStorage` `panel-theme`), modern SaaS layout after a reference the owner supplied.
  - **Sidebar:** workspace card, search box (`/` to focus), icon nav grouped Portfolio site / Files / Studio, and a `Products` group ready for future digital products.
  - **Rest of the page:** a next-step card and an owner row with sign-out; rounded cards, hatched chart fills.
  - **Font:** `-apple-system` / SF Pro on Apple devices, Inter elsewhere. No Bebas or mono here.
  - **The sign-in page** is always dark.
  - **Colour (owner, 2026-12-15):** keep it monochrome, black and dark grey. Green (`--live`) is a TINY accent only: live/real dots and tags, upward trends, the active menu icon, switches that are on. Amber and red appear only when something needs attention (slow pages, warnings). The figure cards have small grey icons. No colour palette, and no coloured buttons.
  - **Charts (owner, 2026-12-15):** drawn at their real pixel size, so line and label sizes match in every chart (11px labels).
    - The main series is a thin green line (1.75px) with a faint green glow under it.
    - Any comparison series is a thin grey dashed line.
    - Guides are dotted; the latest value gets a pulsing dot; hovering shows a guide line, dots and a tooltip.
    - No hatching. Charts redraw when the window is resized.
  - It is NOT the public site, so the site's "keep the look" rules don't bind it, but keep it calm and consistent.
- **Files:**
  - `worker.src.js`: the Worker. It handles Google sign-in, a signed session cookie (7 days) and `/api/summary`.
  - `studio-panel.html`: the dashboard page. Opened as a local file, it shows a snapshot plus "Sample" figures.
  - `build-worker.ps1`: bundles the two into `worker.js`, the file Cloudflare runs. Run it after every edit and commit `worker.js` too.
  - `wrangler.toml`: name `studio-panel`, custom domain `admin.brandsbykasun.com`, no workers.dev URL, `keep_vars = true` so dashboard settings survive deploys.
  - `SETUP.md`: the owner's setup steps.
- **Live figures:** `/api/summary` reads the Cloudflare Web Analytics GraphQL datasets `rumPageloadEventsAdaptiveGroups` and `rumWebVitalsEventsAdaptiveGroups`, one query per section. It also reads GitHub (`projects.json`, file tree). A section that fails stays "Sample" and is named in the sidebar.
- **Settings:** names only, set in Cloudflare → Workers → studio-panel → Settings.
  - Text: `GOOGLE_CLIENT_ID`, `ALLOWED_EMAIL`, `ACCOUNT_ID`, `SITE_TAG`.
  - Secrets, entered by the owner only: `GOOGLE_CLIENT_SECRET`, `CF_API_TOKEN` (Account Analytics: Read).
- **Google sign-in:** Google Cloud project `studio-panel-517807` (no billing). Its OAuth client "Studio panel" is External and In production (since 2026-12-15; only `ALLOWED_EMAIL` can get into the panel). Its redirect URI is `https://admin.brandsbykasun.com/auth/callback`.
- **Tests:** 34 Worker checks (sign-in, refusals, tampered/expired cookies, sections, sign-in error reasons) passed against mocks on 2026-12-15.
- **Units (checked on live data, 2026-12-15):** Web Analytics returns LCP and INP in microseconds (LCP 704000 = 0.7 s) and CLS as a plain number. Countries come as ISO codes; the page shows full names. The figures are Cloudflare's sampled estimates (round tens) and include the owner's own visits and Claude's tests.
- **No placeholder data (owner, 2026-12-15):** the panel never shows made-up figures. Without real data it shows an empty state ("No visits yet since …", "Not enough visits yet", "Not connected yet"), and chips say "No data" until a section is Live.
- **Clean start:** visitor and speed figures count only from `STATS_FROM_DEFAULT` in `worker.src.js` (2026-12-15T15:35:00Z). Earlier data mixed in the owner's visits and setup tests, and Cloudflare can't delete past visits.
  - To move the start, add a Worker text setting `STATS_FROM` (ISO time).
  - Queries also filter `bot: 0`. If a dataset rejects that filter, the Worker retries without it, and the panel says "Bots included".
- **Own visits excluded (2026-12-15):** signing in sets `kr_owner=1` (`Domain=brandsbykasun.com`, 400 days, no personal data) on that browser, and the Configuration Rule "Don't count the owner's own visits" turns Web Analytics off for requests carrying it.
  - **Always on (owner, 2026-12-18):** there is no switch. Every sign-in and every panel visit sets `kr_owner=1` again for 400 days, so it never runs out on a device that's in use. It also clears any old `kr_owner_off` cookie. The old sidebar switch and `/api/owner-device` were removed. **Limit:** it works per browser, so a browser that has never opened the panel, or whose cookies were cleared, is counted until it opens the panel.
  - Sign in once on each device and browser (phone too).
  - Visits before 2026-12-15 still include the owner's own.
- **Token check:** `/api/check-token` (signed-in only) reports the stored analytics token's shape (length, `cfut_` prefix, stray spaces, last 4 characters as shown in Cloudflare's token list) and Cloudflare's own verify result. It never shows the token.
- **Pasting secrets:** the Cloudflare and Google dashboards can overwrite the clipboard when clicked. Copy a secret by selecting its text, then paste it straight away without clicking anything else. Never click on those pages between the owner's copy and paste.
- **Analytics token:** `Studio panel analytics (read-only)` (Account Analytics: Read, no expiry). To replace it, use Roll in My Profile → API tokens, then rotate `CF_API_TOKEN`.
- **Drive sync (2026-12-15; on publish since the owner asked, same day):** the Worker keeps a copy of the published Work page in the owner's Google Drive.
  - **Folders:** `brandsbykasun.com/Work/<project title>/` with `Website copy`, `PNGs` and `Editable files`; also `brandsbykasun.com/Site backups/`.
    - `Website copy` holds the project's images and films as published, `About this project.txt` and `Change history.txt`.
    - `PNGs` and `Editable files` are the owner's; the panel can't see files the owner adds there.
    - `Site backups` gets a dated `Work page data <date>.json` whenever `data/projects.json` changes.
  - **When (owner, 2026-12-15): only on publish, no schedule.** `.github/workflows/drive-copy.yml` runs on pushes to `main` that touch `data/projects.json` or `assets/**` (plus a manual "Run workflow").
    - It sends the commit sha and every file's GitHub blob id/size to `POST /api/drive/hook`, and repeats rounds until done.
    - The hook takes no shared secret: it verifies GitHub's signed OIDC token (JWKS at token.actions.githubusercontent.com). It requires issuer, audience = the panel's origin, repository = this repo, ref `refs/heads/main`, event push/workflow_dispatch and a commit sha, and the body's sha must equal the token's.
    - Files are read from `raw.githubusercontent.com` at that exact commit, so there is no waiting for the Pages deploy.
    - `wrangler.toml` has `crons = []`, which removed the old 15-minute schedule.
  - **What changes do:** unchanged files cost nothing (same blob id).
    - A changed file replaces the Drive file in place: same file, new content. Drive keeps its own version history of the old one for 30 days.
    - An image taken out of a project goes from its Website copy to Drive's trash.
    - A new image is added. A renamed project keeps its folder, renamed.
    - A project taken off the Work page keeps its Drive copy, and the history notes it once.
    - Each change is a dated line (Sri Lanka time, newest first) in the project's `Change history.txt` and in the panel's "Recent copies". The history is kept in KV `drive:state.history` (up to 300 entries per project) and rewritten to Drive on change.
    - Copies made before blob ids were used (2026-12-15, by size) are adopted by matching size, without uploading again.
  - **Sync now** (panel) reads `main` from the GitHub API (commit plus tree, unauthenticated) and does the same.
  - **Finding its own things:** `appProperties` on every item: `kr_kind` (root, work, backups, project, sub, media, details, history, backup), `kr_slug`, `kr_sub`, `kr_src`, `kr_blob`, `kr_size`, `kr_hash`.
  - **One at a time, and self-repair:** on the first live connect, two syncs overlapped and copied some files twice.
    - `drive:lock` holds a random token: write it, wait 0.7 s, read it back, and only the last writer goes ahead. The GitHub workflow also has a concurrency group.
    - Every run repairs doubles: keep the oldest, move a doubled folder's contents into it, trash the extra. It moved 20 extras on 2026-12-15 16:06 UTC.
  - **Free plan limit:** 50 outside requests per run; a run stops at 42 and the next round carries on.
  - **Storage:** KV namespace `studio-panel-drive` (binding `DRIVE_KV`).
    - `drive:auth`: the refresh token, AES-GCM encrypted with a key derived from `GOOGLE_CLIENT_SECRET`. If that secret changes, connect Drive again.
    - `drive:state`: totals, the last 15 runs and the history.
    - `drive:lock`.
  - **Connect:** `/drive/connect` (signed-in only) asks for `openid email drive.file` with offline access, through `/auth/callback` (a `drive_state` cookie tells it apart from sign-in). It checks the account is `ALLOWED_EMAIL` and that the Drive box was ticked.
  - **Endpoints:**
    - `/api/drive/hook`: GitHub only, as above.
    - Signed-in only: `/api/drive/status` (with `version`), `/api/drive/files` (the panel's own Drive items, for checking), `POST /api/drive/sync`, `POST /api/drive/disconnect`.
  - **Google side:** project `studio-panel-517807`.
    - Drive API enabled; Data access lists `.../auth/drive.file` (non-sensitive).
    - Publishing status "In production" since 2026-12-15, so access doesn't expire after 7 days.
    - Branding: home `https://brandsbykasun.com/`, privacy `https://admin.brandsbykasun.com/privacy`, authorised domain `brandsbykasun.com`.
    - Reading the owner's own PNGs later (stage 4) needs a different approach: drive.file can't see them.
  - **Privacy page:** `https://admin.brandsbykasun.com/privacy` is public. Keep it true if the use of Google data changes.
  - **Tests:** 48 Drive checks against a fake Drive, KV, GitHub and GitHub OIDC passed on 2026-12-15, 89 Worker checks in all. They include forged, wrong-repo, wrong-branch, expired and other-site tokens being refused.
- **Health page (2026-12-15):** `/api/health` (signed-in only) runs real checks and returns each one's group, name, source (where it comes from), status (`ok`, `warn` = needs a look, `error` = problem, `info` = couldn't check), detail and fix. Groups and sources:
  - **Website:** the live site. Homepage (plus speed), Work/Studio/each project page (HEAD), cover images, 404 for a missing page, sitemap lists every project, robots.txt, and www → apex.
  - **Security:** the homepage's headers from `_headers`, written by `build.js`: HSTS, nosniff, frame protection, Referrer-Policy, Permissions-Policy and CSP. Also http → https.
  - **DNS & email:** public DNS over HTTPS (cloudflare-dns.com). Site resolves, DNSSEC validated (AD flag), Cloudflare name servers, MX (Email Routing), one SPF with both includes, DMARC, and the DKIM `cf2024-1`.
  - **Domain (Namecheap):** the registry's RDAP (rdap.verisign.com). Expiry (problem under 14 days, needs a look under 45), transfer lock, DS (DNSSEC) and registry name servers.
  - **GitHub:** public API, unauthenticated. Latest commit on main, the check runs for the Pages build and Workers Builds, and the last `drive-copy.yml` run. Also "Panel logs saved to the repo" (from KV `logs:archive`): fine if saved in the last 50 h, needs a look after that. The hourly limit shows as "couldn't check", not as a problem.
  - **Cloudflare:** the analytics token's verify result, the panel's own errors in the last 24 h (GraphQL `workersInvocationsAdaptive`, script `studio-panel`), and KV bound.
  - **Drive sync:** connected, last copy, every published file present.
  - **Accounts:** two-factor on Google, Cloudflare, GitHub and Namecheap. This can't be checked automatically, so it shows "confirmed 15 Dec 2026" from this file. Update it if that changes.
  - At most 10 projects are checked per run, to stay under 50 requests (about 28 now).
  - **Found on the first run:** no Content-Security-Policy header. It was added the same day (see Security headers), so the Health page shows it as fine.
  - **Runs:** when the panel opens (cached 10 minutes in KV `health:last`), `?fresh=1` (Check now) and a daily cron `30 0 * * *` (06:00 Sri Lanka time). History is in `health:history`: per run, the worst status per group plus the issues. The panel shows 7 days of it (see Panel logs).
  - **Panel:** cards (passing, problems, needs a look, last check), the log grid (rows = groups, columns = the last 30 checks; grey = fine, amber = needs a look, red = problem, outline = couldn't check / no check; hover lists the issues), a "Needs attention" table with fixes, and all checks by group (2026-12-18: in a 440 px scroll box with a sticky header, plus status filter buttons with counts: All, Problem, Needs a look, Couldn't check, Fine; empty ones hide). The sidebar Health tag shows the count of items needing attention.
  - **Tests:** 25 health checks against a mocked site, DNS, RDAP, GitHub and Cloudflare (healthy, broken and rate-limited), plus 15 log checks; 129 Worker checks in all.
- **Panel logs (owner rule, 2026-12-18): the panel shows 7 days of any log; everything older lives in the repo as text.** It applies to every log the panel keeps, now and later:
  - **Logs today:** Health history (log grid) and Drive sync "Recent copies". Each project's `Change history.txt` in Drive is the owner's record of their work, not a panel log, and stays complete.
  - **Saving:** `.github/workflows/log-archive.yml` ("Save panel logs to the repo") runs daily at 01:00 UTC (06:30 Sri Lanka) and on demand. It calls `POST /api/logs/export` with GitHub's OIDC token (events `schedule`/`workflow_dispatch`, and only this workflow file is accepted). It appends the entries to `logs/health/YYYY-MM.txt` and `logs/drive-sync/YYYY-MM.txt` on the **`panel-logs` branch** (oldest first, Sri Lanka time, one line per run plus its issues or changes), skips text already in the file, and commits with a `[CF-Pages-Skip]` message so no Pages preview is built. It's an orphan branch holding only the logs and a README, never merged or published. It relies on Workers Builds "Builds for Preview branches" being **off** for studio-panel (Settings → Builds → Previews Base). Checked 2026-12-18: it was already off, so nothing was changed. If it's ever turned on, each log save would build a failing panel preview. `main` has a ruleset that requires pull requests (the owner bypasses it), so the workflow can't commit there. That rule is kept as it is. After the push it calls `POST /api/logs/saved`, which moves the saved marks in KV `logs:archive` forward only.
  - **Expiry:** the panel API returns only the last 7 days. KV deletes an entry once it is saved and older than 7 days. Unsaved entries wait, hidden, for at most 30 days. The latest Drive run is also kept on its own (`drive:state.lastRun`) as status.
  - **Public repo:** log text never contains an email address (it is replaced with "(email hidden)"). Never write the phone number, address or secrets into a log.
  - `build.js` publishes only the built pages and `assets/`, so `logs/` is never on the site.
  - **Any new log** added to the panel must use `inWeek`/`keepLog` and be added to `logsExport`.
- **Logo (owner, 2026-12-23):** Site text, Logo card. `POST /api/work/logo` (`workLogo`, `cleanLogo`): `{base, main?, dark?, flip?, name?}`; one commit with the SVG and `site.json`, old logo files deleted, `name: true` goes back to text. Only drawing elements pass (`LOGO_TAGS`): scripts, links, outside files, photos and live text are refused with a plain reason; 100 KB at most. The page checks size, empty space and contrast before saving (`readLogo`). `/api/work/site` never touches `logo`.
- **Site text (owner, 2026-12-18):** the panel's Site text page edits `data/site.json`, everything Pages CMS's "Site information" did: homepage Google description (with a character count), contact email, social links (platform dropdown plus web address, reorder, add, remove), and the Studio page: statement, introduction, [Approach], [Principles], [Disciplines] and [Experience] (company, role, period, one paragraph per line; newest first). `POST /api/work/site` checks the file wasn't changed elsewhere (409), keeps any other fields as they are, refuses a phone number (site rule), a bad email and non-https social links, and saves one commit ("Updated site text: …"). The page shows "Live on the site ✓" once the site build is done.
- **Projects: upload, edit and trash from the panel (owner, 2026-12-18).** The panel is where projects are published. Pages CMS was removed the same day.
  - **Flow:** Projects → Upload project → drop the images (PNG or JPG, by file name; JPG allowed since 2026-12-18 at the owner's request), fill in the project name, The idea, Project overview, Discipline / Client (dropdowns of earlier values plus "Add new…"), Scope (chips), Year, Work page filter (category), optional client website, and up to 10 keywords → Publish. The project is live in about a minute; Drive sync and Google indexing follow on their own.
  - **Save draft / Publish (owner, 2026-12-18):** a new project (or one not on the site) has **Save draft** and **Publish**. Save draft commits it with `hidden: true` (so nothing shows on the site) and keeps the editor open: saved images become "Saved" and are never sent again, so saving many times only uploads new or replaced images. Publish removes `hidden`. A live project has one **Save changes** button. Commit messages: "Saved draft: …", "Published project: …", "Updated project: …". The Projects table shows drafts and hidden projects as "Not on the site".
  - **Client website** is optional. With Client = Self-initiated (the default) the box is greyed out and emptied; the project page shows "Self-initiated" with no link. The hero image's caption box is disabled (the site shows no caption on the hero).
  - **Upload list (owner, 2026-12-18):** while publishing, a card lists every new image (original name → new name, number of sizes) with a progress bar and percentage (real upload progress, sent with XMLHttpRequest), a green check at 100%, then a "Publish the project on the site" row. A failed row turns red with the reason; nothing is changed on the site until the final save. The list stays on screen when done. After a publish a third row, "Live on the site", waits for the site: the panel asks `GET /api/work/build?commit=…&slug=…` every 5 seconds (the Cloudflare Pages check run of that commit, then the page itself must answer 200), and only then shows View on the site (owner, 2026-12-18: the link used to give a 404 while the site was still rebuilding). A failed build turns the row red; after 6 minutes the link is offered anyway.
  - **Images (in the browser, silent):** each PNG or JPG becomes WebP at most 2000px and under 1 MB, plus 1920/1440 (`assets/`) and 960/480 (`assets/responsive/`) when the image is wider. Each file carries XMP: title, description, creator and credit "Kasun Ranawake", © year, WebStatement https://brandsbykasun.com/, keywords. Width on page (wide / full / tall) is guessed from the shape and can be changed.
  - **Names:** files are `{slug}-{first keyword, max 4 words}-{NN}.webp` (lowercase, hyphens), numbered by position: the site orders media by the number at the end of the name (lowest = hero and Work thumbnail), so the panel renames on reorder. Renames reuse GitHub's file ids (no new upload). Editing an older project renames its files to this style once.
  - **Order check (uploads):** the order comes from the last number in each file name (01, 1, "Name 3"…); copy marks like "(1)" or "copy 2" are ignored, and camera numbers over 999 (IMG_4821) count as no number. Files with no number, duplicate numbers or camera/screenshot/copy names are flagged, and Publish waits for "The order above is right". Missing numbers are mentioned but don't block.
  - **Google text:** a new project gets `seoTitle` ("{Title} {Keyword} | Kasun Ranawake", up to about 60 characters), `seoDescription` (from the overview, about 155 characters), `summary` (first sentence) and image alt text (caption if typed, else title + a keyword), and is marked `seoAuto: true`, so later edits rewrite them. Projects without `seoAuto` (the hand-written ones) keep their text and alts.
  - **New fields in `data/projects.json`:** `clientUrl` (optional; makes the client name a link, never for Self-initiated), `keywords` (up to 10; used in the names, title, alts and the JSON-LD `keywords`; never shown on the page, owner's choice), `seoAuto`, and per gallery item `hidden: true` (kept in the files and in Drive, left off the site everywhere), and per project `hidden: true`. `build.js` keeps a `withheld` list so the homepage reel (which also scans `assets/`) leaves hidden images out too. `build.js` supports them since 2026-12-18 (previewed on `panel-upload-preview`, site audit 84 loads with no issues, then published on "Yes, publish it"; the branch was deleted). The client link is `.detail-value a` in `site.css`: same colour as the text, 1px underline, inline-block with 2px padding so it is at least 24px tall on phones.
  - **Pick, don't type (owner, 2026-12-18):** Industry and Discipline are two dropdowns (a generic preset list plus every earlier value, and "Add new…"), saved together as discipline "Industry · Discipline" (what the project page shows). Scope is a set of chips (preset list plus earlier values, and "Add to scope"). Year, Client and Work page filter are dropdowns; the filter follows the industry until picked by hand. Keyword suggestions (from industry, discipline, scope and client) are one click to add. Lists use generic words only, never project names.
  - **Drop a whole project folder** in the drop box at the top of the Projects page (owner, 2026-12-18: a visible box, no Upload button; "upload manually" inside it opens the file picker): it opens Upload project with the files (a PNGs folder inside is used, Editable files are skipped) and the folder name as the project name (a leading number is dropped).
  - **Hide / Show a whole project** (Projects table): sets hidden: true on the project. Nothing is deleted; Drive keeps its copy. The site leaves it out everywhere: no project page (404), not on Work or the homepage reel, not in the sitemap or next/previous links. Health and Google indexing skip hidden projects.
  - **UX pass (owner, 2026-12-18):** leaving the editor or Site text with unsaved changes asks first ("Leave without saving?" with Stay / Leave without saving; the browser warns on reload or close). Move to Trash and Hide show a message with **Undo** for 8 seconds. Visible keyboard focus on every button and link; reduced motion is respected. Empty states say what to do next. Uploads send three images at a time. On phones (under 760px) the Projects table shows the project, year and buttons only.
  - **Dashboard (2026-12-18):** a "Google search" card next to Views per project: visits from Google, times shown in results, average position and the top search words for the last 28 days Google has data for (`GET /api/search`, Search Console searchAnalytics, cached 6 hours in KV `index:search`; it runs about 2 days behind; links to the Google search page). The Projects card counts projects on the site, plus how many are drafts or hidden (the old made-up target of 8 is gone). The Projects page lists drafts and hidden projects under "Not on the site" (the empty "Coming next" box is gone).
  - **Image descriptions (owner, 2026-12-18):** every image card in the editor has a description box ("What's in the image (for Google)") with a button that writes it from the picture. New and replaced images are described automatically once prepared (two at a time); "Describe N images" in the Images card fills every image without one. The owner can edit any description; a description typed while one is being written is never overwritten. A description written from the image is saved as alt text `"Project title: description"`; one the owner types is saved exactly as typed. Hand-written projects (not `seoAuto`) show their saved alt text in the box and keep it unless the owner rewrites it, so "Describe N images" only counts images with no description. Images with none keep the old automatic alt (`altFor`). Worker: `POST /api/work/describe` (`x-panel: 1`, a JPEG up to 700 KB, project in `x-context`) runs Workers AI `@cf/mistralai/mistral-small-3.1-24b-instruct` (Apache 2.0, no licence step; Llama 3.2 Vision was skipped because it needs accepting Meta's licence) and returns one tidied sentence; `GET /api/work/image?src=/assets/…` serves a site image from the panel's own address so the editor can make the small JPEG. Free allowance only (10,000 Neurons a day, roughly 150+ images); past it Cloudflare refuses until 00:00 UTC and the editor says so (the Free plan is never charged).
  - **Email alerts (owner, 2026-12-18):** a new **problem** on Health (status error) is emailed once to `ALLOWED_EMAIL` from panel@brandsbykasun.com through Cloudflare Email Routing (`[[send_email]] ALERT_EMAIL` in `wrangler.toml`; on the free plan it can only send to verified destination addresses, which the owner's Gmail is). KV `alert:sent` remembers what was sent: a problem that stays is not sent again; if it clears and returns, it is. A failed send is kept in `alert:error` and shows as the Health check "Problems are emailed to you". `POST /api/alert/test` (signed-in, `x-panel: 1`) sends a test; the first test (2026-12-18 11:25 UTC) arrived in the Gmail inbox (Primary, not spam).
  - **Trash (owner, 2026-12-18):** Trash on the Projects page moves a project to the Trash page (no confirm): it gets `trashed: <ISO date>`, leaves the site like a hidden project (`build.js` treats `trashed` like `hidden`) and keeps its files, Drive copy and details. **Restore** removes `trashed` (a project that was hidden stays hidden). **Delete forever** (confirm dialog) is the old delete: one commit removes the project and all its files, `work:trashed` sends its Drive Website copy to Drive's trash and clears its Drive history, and its Google check entry is dropped from `index:state`. Health and indexing skip trashed projects.
  - **Editor layout (owner, 2026-12-18):** the drop area is its own card at the top, above the upload list. When editing, a dropped file numbered N replaces image N (matched by the number in its name); other files are added at the end. Replaced images get a green check and new ones a NEW mark, in the image grid and in the "Ready to save" list; the marks stay until the page is reloaded. Images are 4 per row (3 below 1200px, 2 below 820px), with the move / hide / replace / delete buttons in a row under each image (32px, spaced). Save changes / Save is greyed out until something actually changes (compared with a snapshot taken on opening and after each save; undoing a change greys it out again); Publish of a draft and a new project's buttons work as before.
  - **Edit:** reorder (drag or arrows), hide/show, replace (PNG), delete, caption, width. **Trash:** confirm dialog, then one commit removes the project and every one of its files; KV `work:trashed` tells the next Drive sync to send its "Website copy" folder to Drive's trash and forget its history. The owner's PNGs and Editable files folders are never touched (owner's choice).
  - **Worker:** `GET /api/work` (projects, the file's blob id, every asset's blob id), `POST /api/work/blob` (one WebP, path must match `assets/(responsive/)?[a-z0-9-]+.webp`, real WebP, under 4 MB), `POST /api/work/commit` (one commit on main: checks the file wasn't changed elsewhere (409), cleans the project list to known fields, refuses images that don't exist, deletes only unused files under `assets/`, then a non-force ref update). POSTs need the `x-panel: 1` header. Each publish sets `index:pending`.
  - **Google indexing (silent):** the Google connection asks for `drive.file` plus `webmasters` (Search Console). The hourly tick tells Search Console the sitemap changed 5+ minutes after a publish; at 01:15 UTC it inspects Home, Services, Studio, Contact and up to 10 project pages (URL Inspection API) and stores the result in KV `index:state`. Health group "Google" shows it: indexed = fine; new and not yet indexed = "couldn't check" for 14 days; still not indexed after that = needs a look; Google can't index it = problem, with the fix. Google's Indexing API is only for job posts and live streams, so it isn't used.
  - **Health also checks** the panel's GitHub key (missing, refused, or ending within 14 days).
  - **Tests:** 175 Worker checks in all, including the publish engine against a fake GitHub, trash in Drive, and indexing against fake Search Console answers.
- **Sign-in errors:** if Google refuses, the sign-in page shows Google's short reason code, such as `invalid_client` (a wrong client secret). Codes only, never keys.

## Cloudflare setup (current)

Keep this snapshot true. Update it whenever anything below changes, and add a line to the Cloudflare log.

- **Account:** the owner's Cloudflare account (signed in with the owner's Gmail). Claude works in the dashboard only after the owner signs in; Claude never enters passwords.
- **Domain:** registered at Namecheap (account `brandsbykasun`; two-factor ON via authenticator app since 2026-12-15; registrar lock ON (`clientTransferProhibited`); auto-renew ON; expires 2027-12-10; Whois privacy ON; Security Alerts ON for account access, contacts and domain/DNS changes, sent to the owner's Gmail). Never publish the Whois contact details. Nameservers are `desiree.ns.cloudflare.com` and `kareem.ns.cloudflare.com`, so Cloudflare runs all DNS. Free plan.
- **DNS records (brandsbykasun.com):**
  - `brandsbykasun.com` CNAME → `brandsbykasun-portfolio.pages.dev` (proxied)
  - `www` CNAME → `brandsbykasun-portfolio.pages.dev` (proxied)
  - MX `route1/2/3.mx.cloudflare.net` (priorities 32/43/63, managed by Email Routing, locked)
  - TXT `cf2024-1._domainkey` (DKIM, Email Routing, locked)
  - TXT SPF `v=spf1 include:_spf.mx.cloudflare.net include:_spf.google.com ~all` (Email Routing plus Gmail sending; changed 2026-12-15)
  - TXT two `google-site-verification=…` records (keep them; Google Search Console / Workspace verification)
  - TXT `_dmarc` `v=DMARC1; p=none; adkim=r; aspf=r` (added 2026-12-15, monitoring only)
- **DNSSEC:** ON since 2026-12-15 (Cloudflare signs; DS key tag 2371 / alg 13 / SHA-256 is at Namecheap and the .com registry). To undo: remove the DS at Namecheap first, wait 24h, then disable in Cloudflare.
- **Rules:** one Single Redirect, "Redirect from WWW to root": `https://www.*` → `https://${1}`, 301, query string kept.
- **Email Routing:** enabled. `hello@brandsbykasun.com` forwards to `brandsbykasun@gmail.com` (verified destination). The catch-all is disabled, so other addresses bounce with `550 5.1.1`. The Activity log has proven unreliable (it stayed empty while mail was delivered); test with a real email and a bounce test instead.
- **Web Analytics:** on for brandsbykasun.com (automatic setup).
- **Pages projects:**
  - `brandsbykasun-portfolio`: production (builds `main`) plus branch previews at `<branch>.brandsbykasun-portfolio.pages.dev`. It's connected to the GitHub repo.
  - `brandsbykasun-preview`: old and unused. Automatic deployments are disabled, so it no longer builds. It can't be deleted from the dashboard ("too many deployments"); full removal needs an API script that deletes its deployments first. Its pages.dev root still serves an old copy.
- **Workers:** `studio-panel` (the private Studio panel; see How changes are shipped → Studio panel).
  - Deployed by Workers Builds from GitHub `main`, path `/panel`. Its build token is named `studio-panel builds`; there are no preview builds.
  - Custom domain `admin.brandsbykasun.com`. Cloudflare manages its DNS record automatically.
  - No workers.dev URL.
  - Text variables: `GOOGLE_CLIENT_ID`, `ALLOWED_EMAIL`, `ACCOUNT_ID`, `SITE_TAG`.
  - Secrets: `GOOGLE_CLIENT_SECRET` and `CF_API_TOKEN`, entered by the owner.
  - KV namespace `studio-panel-drive` (id `66753b5157bf412c81a42dea67ad2971`), bound as `DRIVE_KV` in `panel/wrangler.toml`.
  - D1 database `studio-panel-visits` (id `aae70791-864b-4785-a2b5-123ea3c6395b`), bound as `VISITS` in `panel/wrangler.toml` (visitor quality, 90 days). Table `messages`: every enquiry, with the owner's `stage`, `stage_at` and `note`. Tables `push_keys` and `push_devices`: phone notifications.
  - Cron triggers `30 0 * * *` (daily health check; it only reads) and `15 * * * *` (hourly indexing tick; does nothing unless the site was just published or it is the 01:15 UTC daily page check). Drive sync has no schedule: the GitHub workflow `drive-copy.yml` calls `/api/drive/hook` on publish.
  - Secret `GITHUB_TOKEN` (entered by the owner): fine-grained GitHub token "Studio panel (permanent)", this repository only, Contents: read and write (plus the required Metadata: read), **no expiration** (since 2026-12-18; it replaced a key that ended 2027-12-18). Lets the panel upload, edit, hide and trash projects and save site text. Health checks it daily (it would warn 14 days before an end date, if a future key has one).
- **Configuration Rules:** one, "Don't count the owner's own visits (Web Analytics)": `(http.cookie contains "kr_owner=1")` → Disable Real User Monitoring (RUM). Active.
- **Set by the repo, not the dashboard:** `_headers` (security headers including HSTS `max-age=31536000; includeSubDomains` since 2026-12-15, a Content-Security-Policy since 2026-12-15, plus `X-Robots-Tag: noindex` on `*.pages.dev`) and `_redirects` (`/approach/` → `/about/`, `/contact/` → `/`, `/projects/` → `/work/`; `/services/` is a real page since 2026-12-18), both written by `build.js`.

## Cloudflare log

Newest last. Every dashboard or API change that affects the site, with old values where something was removed.

- **2026-12-14 (06:18 UTC):** Email Routing enabled on the zone; destination `brandsbykasun@gmail.com` added and verified.
- **2026-12-14:** Redirect Rule added: www → apex (301, query string kept). Verified: `www.brandsbykasun.com/work/` → `brandsbykasun.com/work/`.
- **2026-12-14:** Web Analytics checked; it was already on (automatic setup). No change.
- **2026-12-14:** Email Routing rule `hello@brandsbykasun.com` → `brandsbykasun@gmail.com` created.
- **2026-12-14:** DNS deleted, with the owner's approval. These were leftover Namecheap email forwarding records:
  - MX `eforward1.registrar-servers.com` (10)
  - MX `eforward2.registrar-servers.com` (10)
  - MX `eforward3.registrar-servers.com` (10)
  - MX `eforward4.registrar-servers.com` (15)
  - MX `eforward5.registrar-servers.com` (20)
  - TXT `v=spf1 include:spf.efwd.registrar-servers.com ~all`
- **2026-12-14:** DNS added by Email Routing ("Add missing records"): MX `route1/2/3.mx.cloudflare.net` (32/43/63), DKIM TXT `cf2024-1._domainkey`, SPF TXT `v=spf1 include:_spf.mx.cloudflare.net ~all`. Delivery to hello@ was confirmed by a test email that arrived 15:19.
- **2026-12-14:** Pages project `brandsbykasun-preview`: deletion was refused ("too many deployments"). Branch control was changed instead: automatic production deployments OFF, preview branches set to None. The old values were: production branch `portfolio-refresh` with automatic deployments on, previews on all non-production branches.
- **2026-12-15:** SPF TXT on `brandsbykasun.com` changed so Gmail can send as hello@. Old value: `v=spf1 include:_spf.mx.cloudflare.net ~all`. New value: `v=spf1 include:_spf.mx.cloudflare.net include:_spf.google.com ~all`. Confirmed live via 1.1.1.1. (Gmail "Send mail as" hello@brandsbykasun.com was added the same day: smtp.gmail.com:587, TLS, username brandsbykasun@gmail.com with an app password the owner created; 2-Step Verification was turned on by the owner to allow app passwords. If the owner's Google password changes, the app password stops working: create a new one and update it in Gmail → Settings → Accounts → Send mail as → edit info.)
- **2026-12-15:** DMARC added (new record, nothing replaced): TXT `_dmarc` = `v=DMARC1; p=none; adkim=r; aspf=r`. Monitoring mode on purpose: Gmail "Send mail as" hello@ signs mail as gmail.com, so a strict policy (`quarantine`/`reject`) would send the owner's own emails to spam. Enforcement needs sending through a service that signs with brandsbykasun.com DKIM (e.g. Google Workspace) first.
- **2026-12-15:** DNSSEC enabled in Cloudflare (DNS → Settings). DS record for the registrar: key tag `2371`, algorithm `13`, digest type `2`, digest `3771E6991815CC919C25DE420E051201DB0E0DAA1FABB258E61DCF1916D291AA`. Added at Namecheap the same day (Advanced DNS → DNSSEC → key tag 2371, 13 ECDSA/SHA-256, 2 SHA-256, digest as above); confirmed at the .com registry (a.gtld-servers.net). One resolver gave a brief SERVFAIL in the first minute of the switch-over; then 60 of 60 lookups passed on 1.1.1.1, 1.0.0.1, 8.8.8.8, 8.8.4.4 and 9.9.9.9, and MX still resolves. To undo, remove the DS at Namecheap FIRST, wait a day, then disable DNSSEC in Cloudflare (the other order can take the site offline).
- **2026-12-15:** Worker `studio-panel` created (Workers Builds from `brandsbykasun/brandsbykasun-portfolio`, path `/panel`, preview builds off).
  - Cloudflare created its build API token `studio-panel builds`.
  - Custom domain `admin.brandsbykasun.com` added by the deploy, which added its DNS record. Nothing existed there before, so nothing was replaced.
  - Four text variables set: `GOOGLE_CLIENT_ID`, `ALLOWED_EMAIL`, `ACCOUNT_ID`, `SITE_TAG`.
  - Undo: delete the Worker (Settings → Danger zone), which removes the domain too. The public site does not depend on it.
- **2026-12-15:** Configuration Rule added on `brandsbykasun.com`: "Don't count the owner's own visits (Web Analytics)", `(http.cookie contains "kr_owner=1")` → Disable RUM. There were no configuration rules before. Undo: Rules → Configuration Rules → delete it.
- **2026-12-15:** Cloudflare account (user profile, not the zone): two-factor authentication turned on with an authenticator app (TOTP), by the owner. Sign-in is with Google plus the app code. Recovery codes are kept by the owner.
- **2026-12-15:** Google Cloud (not Cloudflare): the old OAuth client secret ****4Gmp of the "Studio panel" client was disabled. ****g8Di is in use.
- **2026-12-15:** KV namespace `studio-panel-drive` created (new; nothing replaced) for Drive sync. The Worker `studio-panel` got a `DRIVE_KV` binding and a cron trigger `*/15 * * * *`, both through `panel/wrangler.toml`. Undo: remove both from `wrangler.toml`, deploy, then delete the namespace (Storage & databases → KV).
- **2026-12-15:** Google Cloud (not Cloudflare), project `studio-panel-517807`: Google Drive API enabled; the scope `https://www.googleapis.com/auth/drive.file` was added to Data access (there were no scopes listed before). Branding: home page, privacy link and authorised domain `brandsbykasun.com` added (all were empty). The owner then published the app: Testing → In production. Undo: Audience → Back to testing (Drive access would then expire after 7 days).
- **Possible later changes:**
  - Tighten DMARC after moving sending to a DKIM-aligned service is suggested by Cloudflare's recommendations panel; not added yet.

- **2026-12-15:** Worker `studio-panel`: cron trigger `*/15 * * * *` removed (`crons = []` in `panel/wrangler.toml`); Drive sync now runs on publish through the GitHub workflow `.github/workflows/drive-copy.yml` (repo file, not Cloudflare). Old value: `*/15 * * * *`.

- **2026-12-15:** Worker `studio-panel`: cron trigger `30 0 * * *` added for the daily health check (read-only). Old value: none (`crons = []`).

- **2026-12-18:** Worker `studio-panel`: cron trigger `15 * * * *` added (hourly indexing tick), through `panel/wrangler.toml`. Old value: `30 0 * * *` only. Undo: remove it from `wrangler.toml` and deploy.
- **2026-12-18:** Worker `studio-panel`: secret `GITHUB_TOKEN` added by the owner (new; nothing replaced). Undo: delete it under Settings → Variables and secrets (uploads then stop; nothing else depends on it).
- **2026-12-18:** Google Cloud (not Cloudflare), project `studio-panel-517807`: Google Search Console API enabled (was off). The owner reconnected Google in the panel and allowed Search Console (scope `webmasters`) next to `drive.file`. Undo: disable the API, or reconnect without the Search Console box.
- **2026-12-18:** Worker `studio-panel`: secret `GITHUB_TOKEN` rotated by the owner (Rotate → Deploy; version "Updated secret: GITHUB_TOKEN" 10:38 UTC) to a never-ending fine-grained key. Old value: the key "Studio panel (brandsbykasun.com)" ending 2027-12-18, now deleted in GitHub.
- **2026-12-18:** Worker `studio-panel`: Email Routing send binding `ALERT_EMAIL` added through `panel/wrangler.toml` (`[[send_email]]`, no address restriction; the free plan only sends to verified destinations). New; nothing replaced. Undo: remove it from `wrangler.toml` and deploy.
- **2026-12-18:** Worker `studio-panel`: Workers AI binding `AI` added through `panel/wrangler.toml` (`[ai]`), for image descriptions. New; nothing replaced. Free daily allowance only (Workers Free plan). Undo: remove the `[ai]` block and deploy.
- **2026-12-19:** D1 database `studio-panel-visits` created (new; nothing replaced) with tables `events` and `daily`, and bound to the Worker `studio-panel` as `VISITS` through `panel/wrangler.toml`. Free plan. Undo: remove the `[[d1_databases]]` block and deploy, then delete the database (Storage & databases → D1).
- **2026-12-19:** D1 database `studio-panel-visits`: table `messages` added (the Worker makes it on first use). New; nothing replaced. Undo: `DROP TABLE messages` (deletes the saved enquiries).
- **2026-12-20:** D1 database `studio-panel-visits`: table `messages` got three columns, `stage` (text, default empty), `stage_at` (integer) and `note` (text). The Worker adds them the first time Messages loads (`messagesReady`). Old value: the table without them; no data changed. Undo: `ALTER TABLE messages DROP COLUMN` for each (loses stages and notes).
- **2026-12-20:** D1 database `studio-panel-visits`: tables `push_keys` (one signing key, encrypted) and `push_devices` (phones with notifications on) added; the Worker makes them on first use. New; nothing replaced. No new secret or setting in Cloudflare. Undo: `DROP TABLE push_devices; DROP TABLE push_keys` (every phone must then turn notifications on again).

## Site map

- `/`: home: headline, Selected work (three to a row, six at a time), Services price list, client quotes (when any), belief line, closing invitation.
- `/services/`: packages and prices, how it works, good to know, questions.
- `/about/` (labelled "Studio"): statement, Disciplines, Approach + principles, Experience.
- `/contact/`: email, what to include, packages, socials and location.
- `/projects/<slug>/`: Aterra, Formwork and Gudfellas.
- `/work/` and `/projects/` redirect to `/`; `/approach/` to `/about/`.
## Change log

- **91df271 (2026-12-14), bug fixes, no design change**
  - Mobile footer overflow: on screens 760px or narrower, `.shared-footer` has `width:100%` and no negative margin.
  - Wordmark: `clamp(64px,21vw,88px)` on screens 420px or narrower, and 56px at 340px or narrower, so it clears About and Contact.
  - Home page phone header: Contact and Switch are 18px, with the Work/About gap matching the other pages.
  - `site.js`: a reopen during the close animation now cancels the pending hide (`contactCloseTimer`).
- **d434128 (2026-12-14), contact panel redesign, requested by the owner**
  - The panel height is auto, so content is no longer clipped.
  - The type is smaller. The intro paragraphs are in Oswald (19px, 15px on phones); titles stay Bebas. The email doesn't wrap on desktop.
- **663bf7f (2026-12-14), site audit fixes, approved by the owner**
  - Dark mode: the header Contact button and the contact panel use theme variables, so they are no longer invisible.
  - Project pages:
    - The header is fixed and `main` has top padding.
    - Text is inset to the header's edge.
    - On desktop, the corner labels are anchored to the footer instead of sitting over the images.
    - On phones, captions are inset.
  - Home reel: a hairline `drop-shadow` frames light (cream) slides.
  - `/work/` has a visually hidden `h1`.
  - Project SEO titles end in "| Kasun Ranawake".
  - Project videos autoplay, muted and looped, without controls. With reduced motion they stay paused and show controls.

- **acb0628 (2026-12-14):** added this CLAUDE.md.
- **884dd81 (2026-12-14), README:** corrected the font notes (Bebas Neue and Oswald from Google Fonts, plus the local SmithSignature wordmark font) and added a pointer to CLAUDE.md.
- **(2026-12-14), stylesheet cleanup, requested by the owner, zero visual change:** `site.css` went from 194,934 to 87,324 bytes and from 1,781 to 815 `!important`. Two mechanical passes:
  1. Removed 538 rules and 333 selectors that name classes or ids appearing nowhere in the templates, `build.js`, `site.js`, the data files or the built pages. Most were left over from old designs, such as `.services-list`, `.process-*`, `.cv-*` and `.main-nav`.
  2. Removed 1,203 declarations, and 267 rules left empty as a result, that a later declaration always overrides. "Always overrides" means the same selector, the same media query context and the same property, with equal or stronger `!important`, and a later value the browser accepts.
  - Nothing was reordered or merged, and no values were changed.
  - Verified: computed styles and positions of every element, including `::before` and `::after`, were identical before and after on all 7 page types. Checked at 19 widths from 320 to 1890px, at heights 900 and 600, in light and dark mode, with the contact panel open and closed: 1,148 checks with 0 differences.
  - If a future change seems to need a class that has no rules, check the git history for this commit before rewriting styles from scratch.
- **290c6f6 (2026-12-14), About page redesign, requested and approved by the owner**
  - The layout follows dominony.com/studio:
    - A huge centred Bebas statement (`aboutHeadline`), with an Oswald intro paragraph (`aboutIntro`) below it.
    - Under a hairline, a three-column index labelled in brackets: [Capabilities] (`capabilities`), [Approach] (`aboutApproach`) and [Experience] (`experience`, numbered [1]…). It drops to 2 columns at 761–1024px and 1 column on phones.
  - Markup is in `about-template.html` (body class `page-about`, `studio-*` classes). The renderers are `renderExperience` and `renderCapabilities` in `build.js`. The CSS is the "About page redesign" block at the end of `site.css`, which also fixes the header (paper background) and anchors the footer corner labels, like project pages.
  - Experience entries have `company`, `role`, `period` and `details`. Old entries with only "Company, Role" in `role` still render. All the fields are editable in Pages CMS.
  - Copy decisions, made with the owner from their CV:
    - "Over ten years": the CV says 10+, starting 2015.
    - Kept "brand identity designer and art director" as the title, with motion listed as a capability.
    - Dropped Printwell, Inmarc, the tools list and the languages.
    - Grouped SAS Sport, Codeways and Crystald into one entry.
    - Never publish the phone number or home address.
  - Follow-up (2026-12-14, the owner's request): the site-wide years claim is now "over ten years" / "10+". That covers the homepage meta description, the `facts`, the `build.js` fallback and the CMS label example. Keep it consistent everywhere.
- **28b8432 (2026-12-14), navigation, approved by the owner**
  - "About" is renamed "Studio" in the header and footer and in the page titles. The URL stays `/about/`, and the `data-nav="about"` key is kept.
  - No Home button: the logo is the home link and fades to .55 opacity on hover.
  - `site.js` sets `aria-current` by path: Work on `/work/` and `/projects/*`, Studio on `/about/`, nothing on Home. The CSS underlines it (1px, offset 5px). The old home scroll-section observer was removed.
  - The logo steps down to 64px at 370px and below, and to 50px at 340px and below, because "Studio" is wider. 375px and up are unchanged.
  - Not doing yet: Archive or Gallery pages (wait for about 8 or more projects).
- **84a0d6c (2026-12-14), new wordmark and phone menu, approved by the owner (after dominony.com on mobile)**
  - The logo is "KASUN RANAWAKE" in Bebas: 32px on desktop, 26px at 760px and below. It is still fixed and centred in the header and links home. It replaces the Smith Signature script, which the owner disliked.
  - Phones (760px and below): the header is MENU · logo · SWITCH. The Work, Studio and Contact header items are hidden.
  - The `.menu-toggle` button opens `#site-menu`, a full-screen overlay that is always dark (#111 with #F2F0EB text, locked with `!important`). It has [Close] and © Kasun Ranawake at the top; [01] Work, [02] Studio and [03] Contact in a numbers column with right-aligned labels; and [Follow] plus the social links from `site.json` at the bottom.
  - The current page is underlined in the menu. Contact closes the menu and opens the contact panel. Escape closes the menu, focus is trapped while it is open, and it closes automatically above 760px.
  - Desktop nav is unchanged. The markup is in `headerHTML` (`build.js`), the behaviour in `site.js` ("Phone menu"), and the CSS in the "Wordmark and phone menu" block.
  - Earlier rules setting the wordmark's size (420px, 370px and 340px steps) are now overridden and could be removed in a future cleanup.
- **6e0efef (2026-12-14), copy strategy and footer, approved by the owner**
  - **Voice (keep it):** an independent *practice*, not a list of services. American voice and spelling (color, catalog). Short declaratives, confident, point of view first. No borrowed Domino lines, and no claims the CV can't support.
  - Key lines:
    - Home hero (`index.html`): "An independent practice / building brands with / a point of view."
    - Home belief: "Curiosity starts the work. Clarity shapes it. Consistency makes it last." (changed 2026-12-14; the owner dislikes "leaving things out / removing" language)
    - Studio headline: "An independent practice for brand identity and art direction. Working worldwide." ("Based in Sri Lanka" removed 2026-12-14)
    - Studio section label: [Disciplines].
    - Contact panel: "founders, studios and teams who want a brand with a point of view…", with the label [New work].
    - 404: "Nothing here. See the work ↗"
  - Also rewritten: the project overviews, every meta description and the schema jobTitle.
  - Footer, after Domino's: left corner "Independent / Design practice", then © 2026 Kasun Ranawake, then Work, Studio, Contact (commas via CSS on desktop only; phones would be too tight). The right corner is "Colombo, Sri Lanka" plus a live Asia/Colombo clock (`[data-local-time]` in `site.js`, `.footer-clock` CSS). The corner-label positions and homepage behaviour are unchanged.
  - Location: the owner lives in Padukka, which is in Colombo District. "Colombo, Sri Lanka" is shown; never publish the street address or phone number.
- **0be552d (2026-12-14), phone improvements, approved by the owner**
  - One-screen phone homepage: at 760px wide or less and 540px tall or more, `main#main.home-main` is a flex column with no scroll. The headline, belief and footer take their natural height, and the reel fills the rest (minimum 150px, images `object-fit:contain`). Sections drop their old `left:50%` and negative-margin centring inside the column. Shorter screens scroll as before.
  - The desktop homepage still scrolls inside `main`; the owner chose to leave it.
  - Phone menu: the [Follow] socials were removed (they live in the contact panel), and the words are `clamp(40px,13.5vw,72px)`, closer to Domino's.
  - The menu open no longer relies on `requestAnimationFrame`; it forces a layout, then adds `.is-open`.
  - Phone readability rule: **no text below 11px.** The footer corners were 8px, the work-card year and discipline 9px, and the project labels 10px.
  - Mobile checks to rerun after changes: no text under 11px, no horizontal overflow, and the home fits one screen at 320×568, 360×640, 375×667, 390×844 and 412×915.
- **7bd9ced (2026-12-14), project pages redesign. REVERTED; see 0d60342.** The owner found it "way too big". Kept for history only:
  - New markup in `project-template.html`, using `pj-*` classes. The old `.project-lead`, `.project-body`, `.project-details` and `.project-navigation` are no longer rendered; their CSS is dead and can be removed in a future cleanup.
  - Top: `[NN] / [NN]`, a big Bebas title, and a hairline `.pj-meta` row of [Discipline] ([Client] if set), [Scope] and [Year] from `renderMetadata`, plus [About] with the overview in Oswald 17–21px.
  - `.pj-bar`, sticky under the fixed header (top 56px, 58px on phones), shows `[NN] Title · scope · year`; phones hide the scope.
  - `.pj-gallery` is full width in a single column, with the cover first.
  - `.pj-next` is a large centred `[Next project]` with room above the footer. The last project links to `/work/` (it used to be `/#work`, which was broken).
  - The phone footer's copyright and nav row is now 16px on all pages, quieter like Domino's. The home page still fits one screen.
- **0d60342 (2026-12-14), project pages restored, with readability only, approved by the owner**
  - `project-template.html`, `build.js` and `site.css` were restored to the pre-redesign layout from 70fe9ea: title and overview on top, sticky details column on the left, gallery on the right, next project at bottom right. The `pj-*` CSS is gone.
  - Re-applied: the last project links to `/work/`, and the 16px phone footer row.
  - Readability block ("Project pages, readability"): the overview is Oswald 16–19px, labels are 13px, detail values 17–20px, and the next-project label/title 13px and 26–36px. The next-project block has bottom padding so it no longer overlaps the footer's right-corner clock.
  - Lesson: the owner prefers restrained scale. Improve legibility with modest increases; don't enlarge layouts or titles unless asked.
- **(2026-12-14), CMS readiness and long-term stability, at the owner's request (they start uploading projects via Pages CMS)**
  - Order: newest first everywhere. The CMS appends to `projects.json`, and the build reverses it, so the Work grid, the homepage reel and the next-project chain all run newest → oldest, with the last project linking to `/work/`.
  - Homepage reel: images of CMS projects (`/assets/uploads/…`, cover and gallery images, newest project first) are prepended to the existing folder-scanned reel, de-duplicated.
  - Resilient build (`main()` in `build.js`): an unfinished entry no longer fails the whole build.
    - A bad or duplicate slug skips the project.
    - A missing or empty gallery file skips that item.
    - A missing poster is dropped.
    - No cover falls back to the first gallery image; with no images at all, the project is skipped.
    - Each case logs a `console.warn` in the Cloudflare build log. The build only fails if zero projects are complete.
  - The footer year is automatic: `© <span data-year>` is filled at build time and updated by `site.js` in the browser.
  - `.pages.yml`: the cover is required, with upload guidance (WebP/JPG about 2000px, under 1 MB; MP4 under 20 MB, because **Cloudflare rejects files over 25 MB, which blocks deploys**) and slug rules.
  - Verified with a throwaway branch (`cms-test`, deleted) containing a fake uploaded project and a broken draft: the build passed, the new project came first everywhere, and the broken one was skipped.
  - Scrolling: pages scroll normally as projects are added (tested with 12 cards). Scrollbars simply don't show while content fits.
- **(2026-12-15), small owner requests**
  - Contact panel intro is uppercase Oswald 500, and the `[New work]` label no longer wraps.
  - "Illustration & characters" was removed from the Studio disciplines; illustration is no longer mentioned anywhere (the experience line is "Identity systems and brand motion for clients worldwide.").
  - The ↗ arrow on Work page project images was removed (`.project-media::after`).
  - **Project page media order:** `renderProjectMedia` in `build.js` shows the cover plus the gallery sorted by the number at the end of each filename, so the lowest (Name-01, or a 00 video) is the hero. Gudfellas now opens with `Stduio-00.mp4`, with `Studio-06` (the Work card cover) in its numbered place. If any file lacks a trailing number, the order falls back to cover first, then the CMS order. The CMS gallery description tells the owner to number files.
- **(2026-12-15), custom cursor, approved by the owner.** The "Custom cursor" block at the end of `site.css` has inline SVG data URIs, used only under `(hover:hover) and (pointer:fine)`:
  - Revised the same day to a minimal version: no outline, a short tail. Default: a bold solid arrow, #111 (hotspot 3 2).
  - Links, buttons, `.project-media` and `.wordmark`: a bold link arrow (hotspot 21 2). Revised: over clickables it is the SAME arrow mirrored, which is what the owner wants, not a different link-arrow icon.
  - Dark mode and the always-dark `.site-menu` use the light (#F2F0EB) versions.
  - To change it, edit the SVG paths. Arrow (24px box): `M3 2L3 18.5L7.6 14.6L9.9 19.6L12.6 18.4L10.4 13.6L16.4 13.6Z`. Link: `M5 19L16.5 7.5M8 5.6H18.4V16`, a 3.8px square-capped stroke.
- **(2026-12-15), 404 page, approved by the owner.** Domino puts designer quotes on its pages. The markup is in `build.js` (`404.html`, `.nf` section); the CSS is the "404 page" block.
  - [404] Page not found label.
  - The Dieter Rams quote "Good design is as little design as possible." in Bebas.
  - The Oswald aside "This page took that literally."
  - Work, Studio and Home links.
  - A giant 7%-opacity "404" anchored to the bottom.
- **(2026-12-15), essentials pass, approved by the owner**
  - **Typefaces** (mono scope SUPERSEDED 2026-12-14; see Design system → Type): Bebas and Oswald, plus IBM Plex Mono (400), at that time kept only for very small labels and meta tags: the Work card [01] number, year and discipline. This is the owner's choice, using the original 10–11px rules. `headAssets` loads one Google Fonts request. Don't add other fonts.
  - **Favicon** (SUPERSEDED 2026-12-14 by the single Bebas "K"): `assets/favicon.svg` was "KR", drawn as paths in #F2F0EB on #111. `assets/favicon.ico` (16/32/48 PNG-in-ICO) is copied to `dist/favicon.ico` by `build.js`.
  - **CMS:** `site.json` was trimmed to used fields only. The phone, services, facts, hero, statement and contactHeading fields were removed; the phone must never return to the repo. The `.pages.yml` site fields are labelled by page.
  - **New fields:** `principles` (Studio [Principles], numbered, under [Approach]) and project `idea` ([The idea] above the overview, Bebas 24–32px; omitted when empty).
  - **Reel:** no shuffle, about 1.1s per image (now 550ms, see the reel entry of 2026-12-14). The order is the project images (cover plus gallery, file-number order), newest project first, then any other folder images. The old random shuffle had made "newest first" untrue.
- **(2026-12-15), homepage scroll intro (desktop), the owner's idea, approved** (SUPERSEDED by the automatic intro v3; the gate and fail-safe still apply)
  - **Gate:** an inline `<head>` script in `index.html` adds `html.intro-pending`. Conditions: at least 1025px wide, hover with a fine pointer, no reduced motion, no URL hash, and `sessionStorage kr-intro-seen` not set, so it plays once per visit. A 2s CSS fail-safe makes the page visible even if JS fails.
  - **`site.js`** ("Homepage scroll intro", in its own `{}` block; don't redeclare names at function scope):
    - The real header elements (wordmark, Work, Studio, Contact, Switch) start centred, with the name scaled up to 3.2×, and move home via individual `translate` and `scale`. This doesn't touch the wordmark's own centring transform; a per-element drift term `kx`/`ky` corrects the centre for scaling.
    - 700px of wheel equals the full move, eased. Main and the corner labels fade in over the last 45%.
    - Scrolling up at the top reverses it. Arrow, Page and Space keys step it; Esc or Enter skips to the end.
    - On finish the inline styles are cleared and `kr-intro-seen` is set.
  - CSS is in the "Homepage scroll intro" block (`.intro-hint`, [Scroll] in mono).
  - Testing note: the hidden browser pane pauses requestAnimationFrame, so screenshots advance the animation. Check JS syntax with `new Function(src)` in the browser before publishing, since there's no local Node.
- **(2026-12-15), pre-SEO hardening**
  - `_headers` adds `X-Robots-Tag: noindex` for `https://:project.pages.dev/*` and `https://:version.:project.pages.dev/*`, so Cloudflare copies are never indexed. **Verify brandsbykasun.com itself never gets this header.**
  - Homepage reel images now carry alt text from the project data (`renderHomeSlides(images, altMap)`).
  - `_redirects`: `/services/` goes to `/about/`, and `/contact/` goes to `/` (both 301).
  - Homepage and Studio meta descriptions are at most 141 characters.
  - The crawl found 129 URLs with 0 broken. Cloudflare's `/cdn-cgi/l/email-protection` is email obfuscation, not a bug.
  - Then open, all RESOLVED on 2026-12-14 (see the Cloudflare log): the www → apex 301, Web Analytics, and the hello@ domain email.
- **(2026-12-15), copy fixes, approved:** removed the repeated "Fewer elements. More conviction." from [Approach] (it is Principle 02); "Agency & in-house" is now "Earlier roles"; a quiet "Start a project ↗" line (`.cta-line`) was added to Studio and project pages (REMOVED from both on 2026-12-14 at the owner's request).
- **(2026-12-15), scroll intro v2, the "poster" version, approved.** It replaces the first version, which looked like "the whole site is a name and four links" and blurred the name.
  - The navigation (Work/Studio, Contact/Switch) and the footer corners (practice label, Colombo clock) are visible and still from the first frame.
  - Only the wordmark moves. It is drawn at its real large size (inline `font-size` with `!important`, about 102px at 1440px wide) and scaled DOWN to 1/big as it travels into the header, with drift correction for its own translate(-50%,-50%). **Never scale text up**, and don't use `will-change` on it: both cause blur.
  - `.intro-tagline` reads "Brand identity & art direction" (Oswald 500), and the [Scroll] cue is in mono.
  - The fade covers `main.home-main > section` plus the footer copyright and nav only, so the corners stay visible.
  - The gate and fail-safe are unchanged (the pending state hides the wordmark, sections, copyright and nav).
  - Fix (same day): the intro measures only after `document.fonts.ready` (max 1.2s), and again on `loadingdone`. On a first visit, measuring before Bebas loaded used fallback-font widths, so the name drifted off-centre until the end. The name stays hidden (intro-pending) until then. The start x is the header centre (not innerWidth/2, which includes the scrollbar), so the path is straight up. Verified: x stays 837–838px along the whole path at 1690px wide.
- **(2026-12-15), honest work labels, approved.** All three projects (Aterra, Formwork, Gudfellas) are **self-initiated concepts**; the owner has had no client brand projects since going freelance. **Never write copy that implies they are client work.**
  - `projects.json`: `client: "Self-initiated"` gives a "Client: Self-initiated" row on project pages, and `renderProjectCard` appends "· Self-initiated" to the card label. Overviews and seoDescriptions say "self-initiated … concept …".
  - The Studio "Independent" line reads "Building a body of self-initiated identity work. Open for new commissions."
  - The CMS client field explains it. Real client projects later: put the client's name in Client.
  - Instagram is @brandsby_kasun (correct).
  - The owner is setting up hello@brandsbykasun.com with Cloudflare Email Routing (free). Once it works, switch `site.json` email to it.
- **(2026-12-15), intro v3, AUTOMATIC, approved. This is the current version; the v1/v2 scroll notes above are history.**
  - The page opens on white with only the name, large and centred. There's no tagline, no buttons and no [Scroll] cue.
  - It holds for `HOLD` = 700ms, then glides for `TRAVEL` = 1300ms (eased, time-based on `performance.now`) straight up into the header. The header nav groups, footer corners, footer copyright and nav, and the main sections fade in over the second half.
  - Any click, wheel, key or touch skips to the end.
  - The name is drawn large and scaled down (sharp), and it is measured after `document.fonts.ready` (max 1.2s).
  - Pending CSS hides the wordmark, header groups, sections and footer parts until it starts. The 2s fail-safe and the gate are unchanged (desktop with a fine pointer, at least 1025px wide, no reduced motion, once per visit).
  - The `.intro-tagline` and `.intro-hint` CSS is now unused.
- **(2026-12-14), home reel: no white flash, 2x speed, approved.** Slides after the first are `loading="lazy"`, so on a first visit the reel switched to images that hadn't downloaded and showed a blank frame. `site.js` now preloads 3 slides ahead (`warm`), and auto-advance (`advance`) waits until the next image is loaded and decoded; broken images are skipped. The timer is 550ms (was 1100). Manual prev/next is unchanged.
- **(2026-12-14), Studio sub-descriptions, approved (6136ef9).** A block at the end of `site.css`: `.studio-text` and `.studio-role` are `clamp(16px,1.2vw,18px)`, and `.studio-detail` is `clamp(15px,1.1vw,17px)` in `var(--ink)` (it was 14px muted).
- **(2026-12-14), project page bottom navigation, approved (Domino spirit).** `renderProjectNavigation` in `build.js` outputs a `.pn` strip under a hairline: `[← Previous]` title · `[NN / NN]` All work (links to /work/) · `[Next →]` title. It wraps around, so the last project's Next is the first. `project-template.html` uses `<nav class="pn">`. CSS is the "Project pages: bottom navigation strip" block: Bebas labels 13px and titles 20–26px; on phones it's prev/next side by side with the index below (labels 12px, titles 18px). It replaces the large "Next project" / "All selected work ↗" block; the old `.project-navigation`, `.project-next-link`, `.nav-label` and `.nav-title` CSS is now unused and can go in a cleanup.
- **(2026-12-14), Studio page: "Start a project ↗" removed (owner request).** It was deleted from `about-template.html`; the page now ends with [Experience].
- **(2026-12-14), project pages: "Start a project ↗" removed too (owner request).** It was deleted from `project-template.html`; the gallery now leads straight into the `.pn` strip. "Start a project" no longer appears anywhere; contact is via the header and footer Contact. The `.cta-line` CSS is now unused.
- **(2026-12-14), mono for metadata and small labels, approved.** This follows Domino, which keeps mono (Helvetica Mono, about 9px caps) for catalogue data only: index numbers, years, scope lists, small tags. Headings and section labels stay in the main face. The rule: **mono = data, not words**.
  - The block is at the end of `site.css`, scoped to `body:not(.home-page)`. It sets IBM Plex Mono at 11px caps on `.project-idea-label`, `.project-overview-label`, `.project-details-heading`, `.detail-label`, gallery `.caption`, `.pn-label`, `.studio-num` (12px) and `.nf-label`.
  - An extra `html body.project-page …` rule beats the older 13px readability rules.
  - **The homepage must have no mono** (owner's rule; verified 0 mono elements).
  - Unchanged: titles, detail values, paragraphs, header, footer, contact panel and the Studio section labels. Rule 5's "mono only on Work cards" is now superseded by this entry.
- **(2026-12-14), favicon: a single "K" in real Bebas Neue, chosen by the owner** over a Bebas "KR". It replaces the hand-drawn "KR" paths.
  - The K outline was taken from the Bebas Neue TTF (Google Fonts, unitsPerEm 1000, cap height 700): `M41 700L151 700L151 405L291 700L401 700L270 443L403 0L288 0L195 312L151 223L151 0L41 0L41 700Z`.
  - `assets/favicon.svg` draws it #F2F0EB on #111, cap height 40px in a 64 box (scale 0.0571, flipped).
  - `assets/favicon.ico` holds 16/32/48 PNGs rendered from that SVG.
  - To redo it for other letters, read the glyph outlines from the font file the same way.
- **(2026-12-14), external review fixes, approved.** These came from a pasted review; each claim was checked first.
  - Home belief line: see the copy voice entry above.
  - **theme-color:** one value, `#FFFFFF`. `layout.html` (Work and 404) had `#FAFAFA`. `applyTheme` in `site.js` now sets every `meta[name=theme-color]` to `#111111` in dark mode and `#FFFFFF` in light. The page background really is #FFFFFF (the review's "#F0F0F0" was wrong).
  - Work `<title>` and CollectionPage name: "Selected Brand Identity Work | Kasun Ranawake".
  - Work cards: the image link has `aria-hidden="true" tabindex="-1"` (no aria-label), so assistive tech gets one link per card, the title. Mouse clicks on the image still work.
  - Project Scope: `.detail-services` has `role="list"` and its spans `role="listitem"`. It looks the same.
  - Already fine, no change: the contact panel shows the email and 4 socials on open, and project pages carry the CreativeWork JSON-LD. The Studio page has no JSON-LD yet (an SEO-phase item).
- **(2026-12-14), SEO pass, approved.** See Design system → SEO. Fixed: no structured data on Studio; Gudfellas shared the old `Studio-06` cover instead of its hero; project data wrongly put "Self-initiated" in `about`; the 404 had an empty `{}` data block and a canonical pointing to the homepage; the sitemap had no images. Added breadcrumbs, the Work item list and a more descriptive Studio title.
- **(2026-12-14), stylesheet rewrite (owner rules), approved.** Step 1: all 1,068 `!important` removed using cascade layers, colours and fonts as tokens, and the build now fails on `!important`. Step 2: rules grouped into one section per component, type/spacing/gutter tokens, CSS for old designs removed (93KB → 81KB). Both steps were proven identical by computed-style comparison (see Rules for Claude Code, rule 1).
- **(2026-12-14), phone audit before wrapping up (owner request).** The live site was audited on 7 pages × 6 sizes × light/dark: no overflow, overlaps, off-colour backgrounds or homepage scroll, the phone menu and contact panel work, and no console errors. Found and fixed, with no visible change:
  - tap targets under 24px (footer nav 19px, Work titles 16px, 404 links 18px)
  - 10px Work card meta at tablet width (768)

  The audit is saved as `tools/site-audit.js`. After the fix it returned PASS with 0 issues.
- **(2026-12-14), Work cards go monochrome on hover (owner request).** It's a block at the end of `site.css`. Verified: only the hovered card's preview is greyscale, and the film keeps playing.
- **(2026-12-14), phone homepage spacing (owner request).** At ≤760px the headline is `clamp(34px,10.4vw,42px)` (was 34px) and sits lower (`.home-statement` margin-top `clamp(0px,(100vh-600px)*.12,14px)`). The belief line is lifted off the footer (`.home-belief` margin-bottom `clamp(0px,(100vh-580px)*.1,36px)`). It scales with screen height so the page still fits one screen; the space comes from the reel box, whose content and behaviour are unchanged.
  - Measured gaps (wordmark→headline / belief→footer): 390×844 59/43px (was 45/17), 412×915 62/51px, 375×667 47/21px, 360×640 43/18px.
  - 320×568 is unchanged at 35/11px, because the reel is already at its 150px minimum there.
- **(2026-12-14), hover cursor is now a mirrored solid hand (owner request).** It replaces the mirrored arrow in all 5 hover-cursor rules (`site.css`), with hotspot 21 2 changed to 14 2. Verified by computed cursor in light/dark × page, contact panel and phone menu. This supersedes the 2026-12-15 cursor entry's "SAME arrow mirrored".
- **(2026-12-14), Work "Selected work" label smaller (owner request).** It was 33px/28px, bigger than the wordmark, so they competed; it is now 24px/20px via a block at the end of `site.css`.
- **(2026-12-14), contact panel inverted (owner request).** Text contrast was checked: main text 16.6:1 (dark panel) and 18.9:1 (light panel); grey labels unchanged at 3.5–5.3:1. Fixed along the way: intro text hard-coded #333, and email/links forced light by the global dark-mode rule.
- **(2026-12-14), one background colour everywhere (owner request).** The audit found: project gallery #F7F7F5 (stayed light even in dark mode), image frames #F4F4F1 (light) and #1B1B19 (dark, from `html[data-theme="dark"] .gallery-media`), Work card wells #F4F4F1/#1B1B19, and the skip link #F1F1F1. All now `--paper`. Already invisible, left alone: the hidden reel controls and the desktop-hidden menu button. Verified on all 7 page types in light/dark × 1440/375.
- **(2026-12-14), Work cards play a film hero (owner request).** `renderProjectCard` outputs a `<video>` when the first ordered item is a video. The CSS block "Work cards: a film hero plays in the card" gives it the same box and crop as images; `site.js` pauses it under reduced motion. Verified: it plays, it matches the other cards' size (454×307 at 1440), and the reel is unchanged.
- **(2026-12-14), Gudfellas hero frame as its film poster (owner request).** The owner showed the frame they consider the hero. It was captured from the 1.3s film at 1.10s (3200×2400 source, exported as a 1200×900 WebP) via a one-shot localhost page, so the bytes went straight from the film to the file. It replaces `Studio-01` as the poster, and so as the Work thumbnail. To change a film thumbnail later: capture the chosen frame and set it as the video's poster.
- **(2026-12-14), Work thumbnails follow each project's hero (owner request).** `build.js`: the ordering is now shared (`orderedProjectMedia`), and `renderProjectCard` uses `projectHeroStill`. Gudfellas changed from `Studio-06` to `Studio-01`; Formwork and Aterra were already `-01`. Verified: the reel is identical to live.
- **(2026-12-14), essentialist review follow-ups, approved.** The slideshow is locked as-is (rule in Never change). More projects later, by the owner (no Archive until about 8). Done: the thin ink keyboard focus marker and the branded share image (see Shared components). Rejected on purpose: generic additions such as scroll animations, hover effects everywhere, testimonials, a blog or popups.
- **(2026-12-14), Studio section labels in mono, approved.** A block at the end of `site.css`: `html body.page-about .about-studio .studio-label` is IBM Plex Mono 11px caps (was Bebas 15px), matching the project-page labels. The role/date lines stay Bebas (the owner wanted them larger and more visible).
- **(2026-12-14), reel 2x faster again (275ms) and "Sri Lanka" limited to the footer plus "Ogilvy Sri Lanka" in [Experience].** Edited: `site.json` aboutHeadline, aboutIntro ("Art Director at Ogilvy") and metaDescription ("five at Ogilvy"); `about-template.html` meta, OG and Twitter descriptions. Verified on all pages.
- **(2026-12-14), Nescafé removed (owner request).** A search of all 142 repo files found it only in `data/site.json`. `aboutIntro` now reads "…Art Director at Ogilvy Sri Lanka, leading campaign work. Today…", and the Ogilvy `details` read "Led art direction across campaign, digital and social work, from first concept through client approval, and reviewed junior designers' work." The rule is in Design system → Never change.
- **(2026-12-14), Cloudflare dashboard work, done with the owner signed in**
  - Redirect Rule: `https://www.*` goes to `https://${1}` (301, query string kept). Verified: www.brandsbykasun.com/work/ gives a 301 to brandsbykasun.com/work/.
  - Web Analytics: already on (automatic setup).
  - Email Routing: the rule sends hello@brandsbykasun.com to brandsbykasun@gmail.com (destination verified). The owner approved deleting the old Namecheap forwarding records: MX `eforward1–5.registrar-servers.com` (prio 10/10/10/15/20) and TXT `v=spf1 include:spf.efwd.registrar-servers.com ~all`. Cloudflare's MX, DKIM and SPF (`v=spf1 include:_spf.mx.cloudflare.net ~all`) were then added. The API status is "ready". **Working:** a test from another Gmail arrived at 15:19, mailed-by brandsbykasun.com. Early tests seemed lost, but Cloudflare's Activity log stayed EMPTY even for delivered mail, so don't trust it; a bounce test to a nonexistent address (Cloudflare replies `550 5.1.1 Address does not exist.`) proves mail reaches Cloudflare. `site.json` email is now hello@brandsbykasun.com. For Gmail "Send mail as", the SPF needs `include:_spf.google.com` too.
  - Pages project `brandsbykasun-preview` couldn't be deleted ("too many deployments"), so its automatic deployments are DISABLED (production and preview). It no longer builds or adds a GitHub check; only `brandsbykasun-portfolio` runs now. Its root (brandsbykasun-preview.pages.dev) still serves an old copy without noindex; canonical tags cover it. Full deletion needs an API script to remove deployments.
  - Preview method: push a non-main branch, and Cloudflare builds it at `https://<branch>.brandsbykasun-portfolio.pages.dev`. That gives a real build without local Node. Use it for any visible change and let the owner approve before going to `main`.

## Status

Studio panel (updated 2026-12-18): live at admin.brandsbykasun.com (Worker `studio-panel`). Drive sync, Health, Google indexing, project upload/edit/hide/trash and Site text are all live; Pages CMS is retired.

**Checklist (owner asked to keep it, 2026-12-18):**
- DONE 2026-12-18: the panel's GitHub key is permanent. Option 1 was used: fine-grained key "Studio panel (permanent)", this repository only, Contents read and write, **no expiration**; the old key "Studio panel (brandsbykasun.com)" (ending 2027-12-18) was deleted after the new one was checked (Health "Working (no end date)", read and write OK). If it is ever deleted or leaked: make a new one the same way, rotate `GITHUB_TOKEN` in Cloudflare, delete the old one.

The owner's requests are shipped and verified live. The site email is hello@brandsbykasun.com: it forwards to Gmail, and Gmail can send as hello@ (set up 2026-12-15). SEO on-site work is done (2026-12-14) and Google Search Console is set up (2026-12-15). Check Search Console in a few weeks for impressions and any new errors.

Known issues, deliberately left alone unless the owner asks:
- RESOLVED 2026-12-14: `site.css` has 0 `!important` and is grouped by component (about 81KB).
- Some CSS comments are stale. For example, one says Bebas Neue is "locally hosted", but it is loaded from Google Fonts.
- The `Stduio-00.mp4` filename typo (see rule 8).
- RESOLVED 2026-12-14: the Studio page has ProfilePage/Person structured data (see Design system → SEO).
- The old Pages project `brandsbykasun-preview` still serves a frozen copy at its pages.dev root (builds are off; deleting it needs an API script).
