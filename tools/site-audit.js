/*
 * brandsbykasun.com: site audit (phones, tablet, computers). Updated for the full-width look, 2027-01-01.
 *
 * HOW TO RUN: open any page of the site (live, or a branch preview such as
 * https://<branch>.brandsbykasun-portfolio.pages.dev/), open the browser console,
 * paste this whole file, press Enter, then:   await siteAudit()
 * It loads every page type in hidden iframes at 11 sizes and returns a list of problems.
 * An EMPTY list means pass. Run it after any visible change, before publishing.
 *
 * Checks (rules from CLAUDE.md):
 *  - no horizontal overflow, nothing off-screen
 *  - no visible text below 12px on phones/tablet
 *  - the words of the menu never overlap
 *  - the three footer parts never overlap
 *  - tap targets at least 24px tall/wide (links/buttons; aria-hidden duplicates excluded)
 *  - every section starts on the page's left edge, and no project stands twice in the grid
 *  - backgrounds: no visible element with a background different from the page, except the allowed ones:
 *    the button, the black bar on phones, labels under pictures, image holders and the photo viewer (see allowedBg)
 * This file lives in /tools (not deployed; build.js only copies /assets).
 */
async function siteAudit(opts = {}) {
  const pages = opts.pages || ['/', '/services/', '/about/', '/contact/', '/projects/formwork/', '/projects/aterra/', '/this-page-does-not-exist/'];
  const sizes = opts.sizes || [[320, 568], [360, 640], [375, 667], [390, 844], [412, 915], [768, 1024], [1024, 768], [1280, 800], [1366, 768], [1440, 900], [1920, 1080]];
  const themes = opts.themes || ['light'];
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
    const skip = (e) => e.closest('[hidden]');
    const allowedBg = (e) => e.closest('.btn,.skip-link,.tile,.gallery-media,.lightbox,option,.visually-hidden,.stage,.ring,.review,.review-mark,.strip,.plan');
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
      if (e.closest('.strip,.stage,.reviews-window')) continue;
      const r = e.getBoundingClientRect();
      if ((r.right > w + 1 || r.left < -1)) issues.push(`${tag}: off-screen "${e.textContent.trim().slice(0, 24)}"`);
    }
    // Every part starts on the left edge of the header.
    const edge = (max) => Math.max(w <= 700 ? 20 : 40, (d.documentElement.clientWidth - max) / 2);
    for (const e of d.querySelectorAll('.sheet,.inner,.section,.hero.page-top,.bar-name,.foot-cols,.page-lead,.section-side')) if (vis(e) && ![edge(1400)].some((x) => Math.abs(e.getBoundingClientRect().left - x) <= 1)) issues.push(`${tag}: not on a left edge: ${e.className}`);
    // The text stands on the right of its title, where the second package starts.
    const two = edge(1400) + (Math.min(d.documentElement.clientWidth - 2 * edge(1400), 1400) + 20) / 3;
    for (const e of d.querySelectorAll('.section:not(.section--side) > .section-main')) if (w > 1000 && vis(e) && Math.abs(e.getBoundingClientRect().left - two) > 1) issues.push(`${tag}: text not right of its title: ${e.className || e.parentElement.className}`);
    // The introduction of a page stands beside its title, in the last third, and never drops under it.
    const title = d.querySelector('.page-head .hero'), intro = d.querySelector('.page-head .lead');
    if (w > 1000 && title && intro) { const a = title.getBoundingClientRect(), b = intro.getBoundingClientRect(); if (b.top >= a.bottom || b.left < a.right || Math.abs(b.left - (2 * two - edge(1400))) > 1) issues.push(tag + ': the introduction is not beside the title'); }
    const face = d.querySelector('.who img'); if (face && getComputedStyle(face).objectFit === 'cover') issues.push(tag + ': the photo is cropped');
    const tiles = [...d.querySelectorAll('.tile')].map((t) => t.pathname); if ((u === '/' && !tiles.length) || new Set(tiles).size !== tiles.length || tiles.includes(u)) issues.push(tag + ': a project missing or repeated in the grid');
    const apart = (list, what) => { const all = [...d.querySelectorAll(list)].filter(vis).map((e) => e.getBoundingClientRect()); for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) { const a = all[i], b = all[j]; if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) issues.push(`${tag}: ${what} overlap`); } };
    apart(w <= 700 ? '.bar-name,.bar-menu' : '.bar-name,.site-nav a', 'menu words');
    apart('.site-footer > *', 'footer parts');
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
