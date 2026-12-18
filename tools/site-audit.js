/*
 * brandsbykasun.com: site audit (phones, tablet; light and dark). Updated for the 2026-12-18 redesign.
 *
 * HOW TO RUN: open any page of the site (live, or a branch preview such as
 * https://<branch>.brandsbykasun-portfolio.pages.dev/), open the browser console,
 * paste this whole file, press Enter, then:   await siteAudit()
 * It loads every page type in hidden iframes at 6 sizes x 2 themes and returns a list of problems.
 * An EMPTY list means pass. Run it after any visible change, before publishing.
 *
 * Checks (rules from CLAUDE.md):
 *  - no horizontal overflow, nothing off-screen
 *  - no visible text below 12px on phones/tablet
 *  - the logo never overlaps the header buttons
 *  - footer columns never overlap
 *  - tap targets at least 24px tall/wide (links/buttons; aria-hidden duplicates excluded)
 *  - backgrounds: no visible element with a background different from the page, except the allowed ones:
 *    filled buttons and chips, the frosted header and phone booking bar, light-grey sections/callouts/footer,
 *    controls over photos, the photo viewer and the clock dot (see allowedBg)
 * This file lives in /tools (not deployed; build.js only copies /assets).
 */
async function siteAudit(opts = {}) {
  const pages = opts.pages || ['/', '/services/', '/about/', '/contact/', '/projects/gudfellas/', '/projects/formwork/', '/projects/aterra/', '/this-page-does-not-exist/'];
  const sizes = opts.sizes || [[320, 568], [360, 640], [375, 667], [390, 844], [412, 915], [768, 1024], [1024, 768], [1280, 800], [1366, 768], [1440, 900], [1920, 1080]];
  const themes = opts.themes || ['light', 'dark'];
  const issues = [];
  for (const theme of themes) for (const [w, h] of sizes) for (const u of pages) {
    const f = document.createElement('iframe');
    f.style.cssText = `position:fixed;left:-5000px;top:0;width:${w}px;height:${h}px`;
    f.src = u + (u.includes('?') ? '&' : '?') + 'audit=' + Math.random();
    document.body.appendChild(f);
    await new Promise((r) => (f.onload = r));
    const d = f.contentDocument, win = f.contentWindow;
    d.documentElement.dataset.theme = theme;
    await new Promise((r) => setTimeout(r, 450));
    const tag = `${theme} ${w}x${h} ${u}`;
    const vis = (e) => { const cs = win.getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const skip = (e) => e.closest('.site-menu,[hidden],.hero-bg'); // .hero-bg: decorative, clipped by the hero on purpose
    const allowedBg = (e) => e.closest('.btn,.site-header,.footer-clock-dot,.skip-link,.surface,.site-footer,.callout,.form-note,.chip,.card-dots,.card-arrow,.mosaic-all,.book-bar,.lightbox,.fact-list,.svc,.quote,.plan,.book-card,.host-card,.tag,.chips-in,.plans-section,.meet-stage,.meet-card,.meet-open');
    if (d.documentElement.scrollWidth > w + 1) issues.push(`${tag}: horizontal overflow (${d.documentElement.scrollWidth}px)`);
    const paper = win.getComputedStyle(d.body).backgroundColor;
    for (const e of d.querySelectorAll('body, body *')) {
      if (skip(e) || !vis(e)) continue;
      const tagName = e.tagName.toUpperCase();
      if (!['IMG', 'VIDEO', 'SOURCE', 'SVG', 'PATH', 'PICTURE', 'CIRCLE', 'RECT'].includes(tagName) && !allowedBg(e)) {
        const bg = win.getComputedStyle(e).backgroundColor;
        if (bg !== 'rgba(0, 0, 0, 0)' && bg !== paper) issues.push(`${tag}: off-colour background ${bg} on ${tagName.toLowerCase()}.${String(e.className).split(' ')[0]}`);
      }
      if (e.childElementCount || !e.textContent.trim()) continue;
      const fs = parseFloat(win.getComputedStyle(e).fontSize);
      if (w <= 1024 && fs < 12) issues.push(`${tag}: text ${fs}px "${e.textContent.trim().slice(0, 24)}"`);
      const r = e.getBoundingClientRect();
      if (r.right > w + 1 || r.left < -1) issues.push(`${tag}: off-screen "${e.textContent.trim().slice(0, 24)}"`);
    }
    // Pricing cards: the price must stay inside its card (it spilled out at laptop-window widths once).
    for (const p of d.querySelectorAll('.plan')) { const pr = p.getBoundingClientRect(); for (const x of p.querySelectorAll('.plan-price span, .plan-price strong')) { if (x.getBoundingClientRect().right > pr.right + 1) issues.push(`${tag}: price spills out of its card`); } }
    const logo = d.querySelector('.site-header .site-logo');
    if (logo) {
      const lr = logo.getBoundingClientRect();
      for (const e of d.querySelectorAll('.site-header .site-nav a, .site-header .header-actions > *')) {
        if (!vis(e)) continue; const r = e.getBoundingClientRect();
        if (r.left < lr.right + 8 && r.right > lr.left && r.top < lr.bottom && r.bottom > lr.top) issues.push(`${tag}: header overlap ${e.className || e.textContent.trim()}`);
      }
    }
    const cols = [...d.querySelectorAll('.footer-grid > *')].filter(vis).map((e) => e.getBoundingClientRect());
    for (let i = 0; i < cols.length; i++) for (let j = i + 1; j < cols.length; j++) { const a = cols[i], b = cols[j]; if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) issues.push(`${tag}: footer columns overlap`); }
    if (w <= 1024) for (const a of d.querySelectorAll('a[href],button,summary')) {
      if (skip(a) || !vis(a) || a.getAttribute('aria-hidden') === 'true' || a.classList.contains('skip-link')) continue;
      const r = a.getBoundingClientRect();
      if (r.height < 24 || r.width < 24) issues.push(`${tag}: small tap target ${Math.round(r.width)}x${Math.round(r.height)} "${(a.textContent.trim() || a.getAttribute('aria-label') || '').slice(0, 20)}"`);
    }
    f.remove();
  }
  console.log(issues.length ? `${issues.length} issue(s)` : 'PASS: no issues');
  return issues;
}
