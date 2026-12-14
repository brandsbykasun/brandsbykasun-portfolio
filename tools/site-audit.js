/*
 * brandsbykasun.com: site audit (phones, tablet; light and dark).
 *
 * HOW TO RUN: open any page of the site (live, or a branch preview such as
 * https://<branch>.brandsbykasun-portfolio.pages.dev/work/), open the browser console,
 * paste this whole file, press Enter, then:   await siteAudit()
 * It loads every page type in hidden iframes at 6 sizes x 2 themes and returns a list of problems.
 * An EMPTY list means pass. Run it after any visible change, before publishing.
 *
 * Checks (rules from CLAUDE.md):
 *  - no horizontal overflow, nothing off-screen
 *  - no visible text below 11px on phones/tablet
 *  - wordmark never overlaps the header controls; footer pieces never overlap
 *  - the phone homepage fits one screen (no scroll) when height >= 540
 *  - tap targets at least 24px tall/wide (links/buttons; aria-hidden duplicates excluded)
 *  - one background colour: no visible element with a background different from the page
 *    (exceptions: the phone menu, the contact panel, the footer clock dot)
 * This file lives in /tools (not deployed; build.js only copies /assets).
 */
async function siteAudit(opts = {}) {
  const pages = opts.pages || ['/', '/work/', '/about/', '/projects/gudfellas/', '/projects/formwork/', '/projects/aterra/', '/this-page-does-not-exist/'];
  const sizes = opts.sizes || [[320, 568], [360, 640], [375, 667], [390, 844], [412, 915], [768, 1024]];
  const themes = opts.themes || ['light', 'dark'];
  const issues = [];
  for (const theme of themes) for (const [w, h] of sizes) for (const u of pages) {
    const f = document.createElement('iframe');
    f.style.cssText = `position:fixed;left:-5000px;top:0;width:${w}px;height:${h}px`;
    f.src = u + (u.includes('?') ? '&' : '?') + 'audit=' + Math.random();
    document.body.appendChild(f);
    await new Promise((r) => (f.onload = r));
    const d = f.contentDocument, win = f.contentWindow;
    d.documentElement.classList.remove('intro-pending');
    d.documentElement.dataset.theme = theme;
    await new Promise((r) => setTimeout(r, 450));
    const tag = `${theme} ${w}x${h} ${u}`;
    const vis = (e) => { const cs = win.getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const skip = (e) => e.closest('.site-menu,#contact-panel,[hidden]');

    if (d.documentElement.scrollWidth > w + 1) issues.push(`${tag}: horizontal overflow (${d.documentElement.scrollWidth}px)`);
    const paper = win.getComputedStyle(d.body).backgroundColor;
    for (const e of d.querySelectorAll('body, body *')) {
      if (skip(e) || !vis(e)) continue;
      const tagName = e.tagName.toUpperCase();
      if (!['IMG', 'VIDEO', 'SOURCE', 'SVG', 'PATH', 'PICTURE'].includes(tagName) && !e.classList.contains('footer-clock-dot')) {
        const bg = win.getComputedStyle(e).backgroundColor;
        if (bg !== 'rgba(0, 0, 0, 0)' && bg !== paper) issues.push(`${tag}: off-colour background ${bg} on ${tagName.toLowerCase()}.${String(e.className).split(' ')[0]}`);
      }
      if (e.childElementCount || !e.textContent.trim()) continue;
      const fs = parseFloat(win.getComputedStyle(e).fontSize);
      if (w <= 1024 && fs < 11) issues.push(`${tag}: text ${fs}px "${e.textContent.trim().slice(0, 24)}"`);
      const r = e.getBoundingClientRect();
      if (r.right > w + 1 || r.left < -1) issues.push(`${tag}: off-screen "${e.textContent.trim().slice(0, 24)}"`);
    }
    const wm = d.querySelector('.wordmark').getBoundingClientRect();
    for (const s of ['.menu-toggle', '.theme-toggle', '.header-group-left a', '.header-contact']) {
      const e = d.querySelector(s); if (!e || !vis(e)) continue; const r = e.getBoundingClientRect();
      if (r.right > wm.left - 4 && r.left < wm.right + 4 && r.bottom > wm.top && r.top < wm.bottom) issues.push(`${tag}: header overlap ${s}`);
    }
    const fp = [...d.querySelectorAll('.shared-footer__left,.shared-footer__copyright,.shared-footer__nav,.shared-footer__right')].filter(vis).map((e) => [e.className, e.getBoundingClientRect()]);
    for (let i = 0; i < fp.length; i++) for (let j = i + 1; j < fp.length; j++) { const a = fp[i][1], b = fp[j][1]; if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) issues.push(`${tag}: footer overlap ${fp[i][0]} / ${fp[j][0]}`); }
    if (u === '/' && w <= 760 && h >= 540) { const m = d.querySelector('main'); if (m.scrollHeight > m.clientHeight + 1) issues.push(`${tag}: phone homepage does not fit one screen`); }
    if (w <= 1024) for (const a of d.querySelectorAll('a[href],button')) {
      if (skip(a) || !vis(a) || a.getAttribute('aria-hidden') === 'true') continue;
      const r = a.getBoundingClientRect();
      if (r.height < 24 || r.width < 24) issues.push(`${tag}: small tap target ${Math.round(r.width)}x${Math.round(r.height)} "${(a.textContent.trim() || a.getAttribute('aria-label') || '').slice(0, 20)}"`);
    }
    f.remove();
  }
  console.log(issues.length ? `${issues.length} issue(s)` : 'PASS: no issues');
  return issues;
}
