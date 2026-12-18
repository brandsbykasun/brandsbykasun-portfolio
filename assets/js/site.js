/* Kasun Ranawake: site script (redesign 2026-12-18). No dependencies.
   Theme switch, phone menu, homepage work pages (six at a time), the typing belief line, current-page links,
   live Colombo clock, the Contact page email (package in the subject, copy button), calm videos for reduced motion. */
(() => {
  const root = document.documentElement;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* Light/dark switch (the choice is remembered; the <head> applies it before the first paint). */
  const themeToggle = document.querySelector('.theme-toggle');
  const applyTheme = (theme) => {
    const dark = theme === 'dark';
    root.dataset.theme = dark ? 'dark' : 'light';
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', dark ? '#000000' : '#FFFFFF'));
    if (themeToggle) {
      themeToggle.setAttribute('aria-pressed', String(dark));
      themeToggle.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
    }
    try { localStorage.setItem('kasun-theme', dark ? 'dark' : 'light'); } catch (e) { /* private mode */ }
  };
  let saved = 'light';
  try { saved = localStorage.getItem('kasun-theme') || 'light'; } catch (e) { /* private mode */ }
  applyTheme(saved);
  themeToggle?.addEventListener('click', () => applyTheme(root.dataset.theme === 'dark' ? 'light' : 'dark'));

  /* Phone menu: a full-screen sheet opened by the menu button. */
  const siteMenu = document.getElementById('site-menu');
  const menuToggle = document.querySelector('.menu-toggle');
  const menuClose = siteMenu?.querySelector('[data-menu-close]');
  const closeMenu = (restoreFocus = true) => {
    if (!siteMenu || siteMenu.hidden) return;
    siteMenu.hidden = true;
    document.body.classList.remove('site-menu-active');
    menuToggle?.setAttribute('aria-expanded', 'false');
    if (restoreFocus) menuToggle?.focus();
  };
  menuToggle?.addEventListener('click', () => {
    if (!siteMenu) return;
    siteMenu.hidden = false;
    document.body.classList.add('site-menu-active');
    menuToggle.setAttribute('aria-expanded', 'true');
    menuClose?.focus();
  });
  menuClose?.addEventListener('click', () => closeMenu());
  siteMenu?.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => closeMenu(false)));
  document.addEventListener('keydown', (event) => {
    if (!siteMenu || siteMenu.hidden) return;
    if (event.key === 'Escape') closeMenu();
    if (event.key === 'Tab') {
      const focusable = [...siteMenu.querySelectorAll('a[href],button:not([disabled])')];
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  });
  window.matchMedia('(min-width: 821px)').addEventListener?.('change', (event) => { if (event.matches) closeMenu(false); });

  /* Homepage work: six projects at a time, Next/Previous for the rest. Every card is in the page (for Google and
     without JavaScript); this only hides the ones on other pages. The pager stays hidden with six or fewer. */
  const grid = document.querySelector('[data-work-grid]');
  const pager = document.querySelector('[data-pager]');
  if (grid && pager) {
    const cards = [...grid.querySelectorAll('.work-card')];
    const per = Number(grid.dataset.perPage) || 6;
    const pages = Math.ceil(cards.length / per);
    if (pages > 1) {
      const prev = pager.querySelector('[data-pager-prev]');
      const next = pager.querySelector('[data-pager-next]');
      const label = pager.querySelector('[data-pager-count]');
      let page = 0;
      const show = (n, scroll) => {
        page = Math.max(0, Math.min(pages - 1, n));
        cards.forEach((card, i) => { card.hidden = Math.floor(i / per) !== page; });
        prev.disabled = page === 0;
        next.disabled = page === pages - 1;
        label.textContent = `${page + 1} / ${pages}`;
        if (scroll) document.getElementById('work')?.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'auto' : 'smooth' });
      };
      prev.addEventListener('click', () => show(page - 1, true));
      next.addEventListener('click', () => show(page + 1, true));
      pager.hidden = false;
      show(0, false);
    }
  }
  /* The belief line types itself once, in its final position (no reflow). */
  const typing = document.querySelector('[data-typing-once]');
  if (typing && !reduceMotion) {
    const text = typing.textContent.trim();
    const reserve = document.createElement('span');
    reserve.className = 'typing-reserve';
    reserve.setAttribute('aria-hidden', 'true');
    reserve.textContent = text;
    const live = document.createElement('span');
    live.className = 'typing-live';
    live.setAttribute('aria-label', text);
    const chars = Array.from(text).map((ch) => { const s = document.createElement('span'); s.className = 'typing-character'; s.setAttribute('aria-hidden', 'true'); s.textContent = ch; live.appendChild(s); return s; });
    const cursor = document.createElement('span');
    cursor.className = 'typing-cursor';
    cursor.setAttribute('aria-hidden', 'true');
    live.insertBefore(cursor, chars[0] || null);
    typing.replaceChildren(reserve, live);
    let i = 0;
    const type = () => {
      const ch = text[i];
      chars[i].classList.add('is-visible');
      i += 1;
      live.insertBefore(cursor, chars[i] || null);
      if (i >= chars.length) return;
      let delay = 38 + ((i * 7) % 5) * 7;
      if (ch === ' ') delay = 105;
      if (/[,:;]/.test(ch)) delay = 220;
      if (/[.!?]/.test(ch)) delay = 390;
      window.setTimeout(type, delay);
    };
    // Start when the line comes into view.
    const begin = () => window.setTimeout(type, 260);
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) { io.disconnect(); begin(); } }, { threshold: 0.4 });
      io.observe(typing);
    } else begin();
  }

  /* Current page in the menus: Work on project pages, Services, Studio and Contact on their pages. */
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const current = path === '/about' ? 'about' : path === '/services' ? 'services' : path === '/contact' ? 'contact' : path.startsWith('/projects/') ? 'work' : '';
  if (current) document.querySelectorAll(`[data-nav="${current}"]`).forEach((a) => a.setAttribute('aria-current', 'page'));

  /* Copyright year and the live time in Colombo. */
  document.querySelectorAll('[data-year]').forEach((el) => { el.textContent = String(new Date().getFullYear()); });
  const clocks = [...document.querySelectorAll('[data-local-time]')];
  if (clocks.length && window.Intl) {
    const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Colombo', hour: 'numeric', minute: '2-digit', hour12: true });
    const tick = () => { const now = fmt.format(new Date()); clocks.forEach((el) => { el.textContent = now; }); };
    tick();
    window.setInterval(tick, 15000);
  }

  /* Contact page: the email address (joined here), the chosen package in the subject, and a copy button. */
  const mail = document.querySelector('[data-mail]');
  if (mail && mail.dataset.user && mail.dataset.domain) {
    const address = `${mail.dataset.user}@${mail.dataset.domain}`;
    const pkg = new URLSearchParams(window.location.search).get('package');
    const subject = pkg ? `Project enquiry: ${pkg.slice(0, 60)}` : 'Project enquiry';
    mail.href = `mailto:${address}?subject=${encodeURIComponent(subject)}`;
    mail.textContent = address;
    const note = document.querySelector('[data-package-note]');
    if (pkg && note) { note.textContent = `You're asking about: ${pkg.slice(0, 60)}. The email subject is filled in for you.`; note.hidden = false; }
  }
  document.querySelectorAll('[data-copy-email]').forEach((button) => {
    button.addEventListener('click', async () => {
      const address = `${button.dataset.copyEmail}@${button.dataset.copyDomain}`;
      try {
        await navigator.clipboard.writeText(address);
        button.textContent = 'Copied';
        window.setTimeout(() => { button.textContent = 'Copy'; }, 1800);
      } catch (e) {
        button.textContent = 'Select the address to copy';
      }
    });
  });

  /* Reduced motion: project films hold still (with controls on project pages). */
  if (reduceMotion) {
    document.querySelectorAll('.gallery-media video[autoplay]').forEach((v) => { v.removeAttribute('autoplay'); v.pause(); v.controls = true; });
    document.querySelectorAll('.work-media video[autoplay]').forEach((v) => { v.removeAttribute('autoplay'); v.pause(); });
  }
})();
