/* Kasun Ranawake: site script (2026-12-18). No dependencies.
   Theme switch, phone menu, swipeable project cards, type chips on the Work page, the photo viewer,
   the enquiry form, the visit counter, current-page links, year and Colombo clock, calm videos for reduced motion. */
(() => {
  const root = document.documentElement;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* Light/dark switch. The site starts black; only a choice made with the button is remembered (the <head> applies it
     before the first paint). */
  const themeToggle = document.querySelector('.theme-toggle');
  const applyTheme = (theme) => {
    const dark = theme === 'dark';
    root.dataset.theme = dark ? 'dark' : 'light';
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', dark ? '#000000' : '#FFFFFF'));
    if (themeToggle) {
      themeToggle.setAttribute('aria-pressed', String(dark));
      themeToggle.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
    }
  };
  applyTheme(root.dataset.theme);
  themeToggle?.addEventListener('click', () => {
    const change = () => {
      applyTheme(root.dataset.theme === 'dark' ? 'light' : 'dark');
      try { localStorage.setItem('kasun-look', root.dataset.theme); } catch (e) { /* private mode */ }
    };
    if (!document.startViewTransition || reduceMotion) { change(); return; }
    const fade = document.startViewTransition(change);
    [fade.ready, fade.finished].forEach((p) => p.catch(() => { /* a second press skips the first fade */ }));
  });

  /* Content settles into place the first time it is scrolled to (styles: "Motion" in site.css). Only things below the
     first screen wait, each arrives once, and neighbours in a row follow each other. Not inside a frame (site audit). */
  if (!reduceMotion && 'IntersectionObserver' in window && window === window.top) {
    const pieces = '.section-head, .split > *, .designer > *, .work-card, .row, .plan, .quote, .gallery-item, .fact-rows > div, .book, .facts > li, .cta .actions, .plans + .note';
    const waiting = [...document.querySelectorAll(pieces)].filter((el) => !el.parentElement.closest('.is-waiting') && el.getBoundingClientRect().top > window.innerHeight && (el.classList.add('is-waiting'), true));
    const arrive = new IntersectionObserver((entries) => {
      entries.filter((e) => e.isIntersecting || e.boundingClientRect.top < 0).forEach((e, i) => {
        const el = e.target;
        arrive.unobserve(el);
        el.style.setProperty('--i', String(Math.min(i, 4)));
        el.classList.add('is-arriving');
        el.classList.remove('is-waiting');
        el.addEventListener('transitionend', (event) => { if (event.target === el && event.propertyName === 'transform') { el.classList.remove('is-arriving'); el.style.removeProperty('--i'); } });
      });
    }, { rootMargin: '0px 0px -8% 0px' });
    waiting.forEach((el) => arrive.observe(el));

    /* Closing invitation: typed out once, the first time it is in view (owner 2026-12-23). The letters still to come are
       there but see-through, so nothing moves while it types and screen readers get the whole sentence. */
    const say = document.querySelector('.cta h2');
    if (say) {
      const lines = [say.firstChild, say.querySelector('.soft').firstChild].map((node) => {
        const text = node.textContent, typed = document.createElement('span'), rest = document.createElement('span');
        rest.className = 'untyped';
        rest.textContent = text;
        node.replaceWith(typed, rest);
        return { text, typed, rest };
      });
      const pause = (ms) => new Promise((done) => { window.setTimeout(done, ms); });
      const start = new IntersectionObserver(async (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        start.disconnect();
        for (const line of lines) {
          line.typed.classList.add('is-typing');
          await pause(300);
          for (let n = 1; n <= line.text.length; n++) {
            line.typed.textContent = line.text.slice(0, n);
            line.rest.textContent = line.text.slice(n);
            await pause(40);
          }
          if (line === lines[lines.length - 1]) await pause(1600);
          line.typed.classList.remove('is-typing');
        }
      }, { threshold: 0.6 });
      start.observe(say);
    }

    /* Studio, "What you receive": the Logo folder opens once, the first time the tree is in view, then the Primary logo
       folder inside it. The tree keeps its closed height (and room for the button), so nothing below it moves; what no longer fits fades out, and
       "Show all folders" opens the rest. */
    const tree = document.querySelector('.tree');
    const opens = tree ? [...tree.querySelectorAll('[data-opens]')] : [];
    if (opens.length) {
      const all = tree.querySelector('.tree-all');
      const outer = opens.filter((li) => !li.parentElement.closest('[data-opens]'));
      const closed = tree.offsetHeight - outer.reduce((sum, li) => sum + li.querySelector('.tree-sub').offsetHeight, 0);
      tree.style.setProperty('--tree-height', `${closed + 36}px`);
      tree.classList.add('is-cropped');
      opens.forEach((li) => li.classList.add('is-closed'));
      const wait = (ms) => new Promise((done) => { window.setTimeout(done, ms); });
      const showAll = () => {
        all.hidden = true;
        opens.forEach((li) => li.classList.remove('is-closed'));
        tree.style.setProperty('--tree-height', `${tree.scrollHeight}px`);
        tree.classList.remove('is-faded');
        window.setTimeout(() => tree.classList.remove('is-cropped'), 500);
      };
      const seen = new IntersectionObserver(async (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        seen.disconnect();
        await wait(1000);
        tree.classList.add('is-faded');
        for (const li of opens) { li.classList.remove('is-closed'); await wait(900); }
        if (tree.classList.contains('is-cropped')) all.hidden = false;
      }, { threshold: 0.5 });
      seen.observe(tree);
      all.addEventListener('click', showAll);
      /* Another column width changes every row height, so the fixed height no longer fits: show everything. */
      const width = window.innerWidth;
      window.addEventListener('resize', () => { if (window.innerWidth !== width && tree.classList.contains('is-cropped')) showAll(); });
    }
  }

  /* Visit counter for the owner's Studio panel: which page was opened, and clicks on email and profile links.
     No cookies and nothing saved on the visitor's device. The owner's own devices (marked by the panel) are never
     counted, nor are pages inside a frame (the site audit). A page opened in a background tab counts when it is first looked at. */
  const liveSite = /^(brandsbykasun\.com|([a-z0-9-]+\.)?brandsbykasun-portfolio\.pages\.dev)$/.test(window.location.hostname);
  const report = (type) => {
    if (!liveSite || window !== window.top || !navigator.sendBeacon || /(^|;\s*)kr_owner=1/.test(document.cookie)) return;
    navigator.sendBeacon('https://admin.brandsbykasun.com/api/visit', JSON.stringify({ type, path: window.location.pathname, ref: document.referrer, bot: navigator.webdriver ? 1 : 0 }));
  };
  const reportView = () => {
    if (document.visibilityState === 'visible') { report('view'); return; }
    document.addEventListener('visibilitychange', () => report('view'), { once: true });
  };
  reportView();
  window.addEventListener('pageshow', (event) => { if (event.persisted) report('view'); });
  const reportClick = (event) => {
    const link = event.target.closest?.('a[href]');
    if (!link || (event.type === 'auxclick' && event.button !== 1)) return;
    const type = link.protocol === 'mailto:' ? 'email' : (link.hostname.match(/(?:^|\.)(instagram|dribbble|upwork|linkedin)\.com$/) || [])[1];
    if (type) report(type);
  };
  document.addEventListener('click', reportClick);
  document.addEventListener('auxclick', reportClick);

  /* Keep keyboard focus inside an open sheet or viewer. */
  const trapTab = (box, event) => {
    const focusable = [...box.querySelectorAll('a[href],button:not([disabled])')].filter((el) => el.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };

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
    if (event.key === 'Tab') trapTab(siteMenu, event);
  });
  window.matchMedia('(min-width: 821px)').addEventListener?.('change', (event) => { if (event.matches) closeMenu(false); });

  /* Project cards: swipe (touch) or step with the arrows (mouse); the dots follow. */
  document.querySelectorAll('[data-carousel]').forEach((box) => {
    const track = box.querySelector('.card-track');
    const dots = [...box.querySelectorAll('.card-dots span')];
    const prev = box.querySelector('[data-carousel-prev]');
    const next = box.querySelector('[data-carousel-next]');
    const count = track.children.length;
    const at = () => Math.round(track.scrollLeft / Math.max(1, track.clientWidth));
    const paint = () => {
      const i = at();
      dots.forEach((d, k) => d.classList.toggle('is-on', k === i));
      if (prev) prev.disabled = i <= 0;
      if (next) next.disabled = i >= count - 1;
    };
    const go = (i) => track.scrollTo({ left: Math.max(0, Math.min(count - 1, i)) * track.clientWidth, behavior: reduceMotion ? 'auto' : 'smooth' });
    prev?.addEventListener('click', () => go(at() - 1));
    next?.addEventListener('click', () => go(at() + 1));
    let raf = 0;
    track.addEventListener('scroll', () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(paint); }, { passive: true });
    paint();
  });

  /* Work page: the type chips show one kind of project at a time. Every card is in the page without JavaScript. */
  const chips = [...document.querySelectorAll('[data-chips] [data-filter]')];
  const cards = [...document.querySelectorAll('[data-work-grid] .work-card')];
  chips.forEach((chip) => chip.addEventListener('click', () => {
    const type = chip.dataset.filter;
    chips.forEach((c) => c.setAttribute('aria-pressed', String(c === chip)));
    cards.forEach((c) => { c.hidden = type !== 'all' && c.dataset.category !== type; });
  }));

  /* Project page: the full-screen photo viewer, opened from any image (arrows, swipe, Escape). */
  const viewer = document.querySelector('[data-lightbox]');
  const photoBox = document.querySelector('[data-photos]');
  if (viewer && photoBox && typeof viewer.showModal === 'function') {
    let photos = [];
    try { photos = JSON.parse(photoBox.dataset.photos || '[]'); } catch (e) { photos = []; }
    const img = viewer.querySelector('[data-lb-img]');
    const cap = viewer.querySelector('[data-lb-cap]');
    const count = viewer.querySelector('[data-lb-count]');
    let index = 0;
    let opener = null;
    const show = (i) => {
      if (!photos.length) return;
      index = (i + photos.length) % photos.length;
      const p = photos[index];
      img.removeAttribute('srcset');
      img.src = p.src;
      if (p.srcset) { img.srcset = p.srcset; img.sizes = '100vw'; }
      img.alt = p.alt || '';
      cap.textContent = p.alt || '';
      count.textContent = `${index + 1} / ${photos.length}`;
    };
    const close = () => { viewer.close(); };
    viewer.addEventListener('close', () => { document.body.classList.remove('lightbox-open'); opener?.focus(); });
    document.querySelectorAll('[data-open-photo]').forEach((btn) => btn.addEventListener('click', () => {
      opener = btn;
      show(Number(btn.dataset.openPhoto) || 0);
      viewer.showModal();
      document.body.classList.add('lightbox-open');
    }));
    viewer.querySelector('[data-lb-close]')?.addEventListener('click', close);
    viewer.querySelector('[data-lb-prev]')?.addEventListener('click', () => show(index - 1));
    viewer.querySelector('[data-lb-next]')?.addEventListener('click', () => show(index + 1));
    viewer.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowLeft') show(index - 1);
      if (event.key === 'ArrowRight') show(index + 1);
    });
    let startX = null;
    viewer.addEventListener('touchstart', (e) => { startX = e.touches[0].clientX; }, { passive: true });
    viewer.addEventListener('touchend', (e) => {
      if (startX === null) return;
      const dx = e.changedTouches[0].clientX - startX;
      if (Math.abs(dx) > 40) show(index + (dx < 0 ? 1 : -1));
      startX = null;
    });
  }

  /* Contact page: the email link (address joined here), and the enquiry form (package and project carried
     over from the link that brought the visitor, clear errors next to the field, email as the fallback). */
  const mail = document.querySelector('[data-mail]');
  const params = new URLSearchParams(window.location.search);
  const pkg = (params.get('package') || '').slice(0, 60);
  const fromProject = (params.get('project') || '').slice(0, 80);
  const address = mail && mail.dataset.user && mail.dataset.domain ? `${mail.dataset.user}@${mail.dataset.domain}` : '';
  if (mail && address) {
    mail.href = `mailto:${address}?subject=${encodeURIComponent(pkg ? `Project enquiry: ${pkg}` : 'Project enquiry')}`;
    mail.textContent = address;
  }
  const form = document.querySelector('[data-enquiry]');
  if (form) {
    const opened = Date.now();
    const status = form.querySelector('[data-form-status]');
    const button = form.querySelector('button[type="submit"]');
    const note = form.querySelector('[data-package-note]');
    if (pkg) {
      const select = form.elements.package;
      if ([...select.options].some((o) => o.text === pkg)) select.value = pkg;
      if (note) { note.textContent = fromProject ? `About a project like ${fromProject}, ${pkg} package.` : `About the ${pkg} package.`; note.hidden = false; }
    }
    if (fromProject) form.elements.project.value = fromProject;
    const say = (text, state) => { status.textContent = text; status.dataset.state = state || ''; };
    const label = form.querySelector('[data-send-label]');
    const sent = document.querySelector('[data-sent]');
    const around = [form, document.querySelector('[data-form-lead]'), document.querySelector('[data-form-alt]')];
    const pause = (ms) => new Promise((done) => { window.setTimeout(done, ms); });
    let busy = false;
    /* One of the two is on the page: the form, or the panel that says it was sent. */
    const showSent = (yes) => { around.forEach((el) => { el.hidden = yes; }); sent.hidden = !yes; };
    const bringIn = (el) => { el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' }); };
    const setBusy = (yes) => { busy = yes; form.setAttribute('aria-busy', String(yes)); button.setAttribute('aria-disabled', String(yes)); };
    const send = async (data) => {
      const stop = new AbortController(), timer = window.setTimeout(() => stop.abort(), 20000);
      try {
        const res = await fetch(form.action, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...data, elapsed: Date.now() - opened }), signal: stop.signal });
        const out = await res.json().catch(() => ({}));
        if (res.ok && out.ok) return null;
        return { field: out.field, text: out.error || 'Your message didn\'t go out.' };
      } catch (err) {
        return { text: 'Your message didn\'t go out. Check your connection and try again; what you wrote is still here.' };
      } finally { window.clearTimeout(timer); }
    };
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (busy) return;
      form.querySelectorAll('[aria-invalid]').forEach((el) => el.removeAttribute('aria-invalid'));
      const data = Object.fromEntries(new FormData(form).entries());
      const bad = !data.name.trim() ? 'name' : !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(data.email.trim()) ? 'email' : data.message.trim().length < 10 ? 'message' : '';
      if (bad) {
        const el = form.elements[bad];
        el.setAttribute('aria-invalid', 'true');
        el.focus();
        say({ name: 'Add your name.', email: 'Check your email address.', message: 'Add a line or two about your project.' }[bad], 'error');
        return;
      }
      setBusy(true);
      label.textContent = 'Sending';
      say('');
      const slow = window.setTimeout(() => say('Still sending. Please keep this page open.'), 5000);
      /* At least a short moment, so "Sending" can be read. */
      const [problem] = await Promise.all([send(data), pause(700)]);
      window.clearTimeout(slow);
      setBusy(false);
      if (problem) {
        label.textContent = 'Try again';
        const el = problem.field && form.elements[problem.field];
        if (el) { el.setAttribute('aria-invalid', 'true'); el.focus(); }
        say(`${problem.text}${address && !el ? ` You can also email ${address}.` : ''}`, 'error');
        return;
      }
      report('enquiry');
      label.textContent = 'Send';
      say('');
      sent.querySelector('[data-sent-name]').textContent = data.name.trim().split(/\s+/)[0];
      sent.querySelector('[data-sent-email]').textContent = data.email.trim();
      const copy = sent.querySelector('[data-sent-copy]');
      copy.replaceChildren(...[['Package', data.package], ['Budget', data.budget], ['Start', data.timeline], ['Message', data.message.trim()]].filter(([, v]) => v).flatMap(([k, v]) => { const dt = document.createElement('dt'), dd = document.createElement('dd'); dt.textContent = k; dd.textContent = v; return [dt, dd]; }));
      showSent(true);
      bringIn(sent.querySelector('[data-sent-title]'));
    });
    sent.querySelector('[data-sent-fix]').addEventListener('click', () => { showSent(false); form.elements.email.select(); bringIn(form.elements.email); });
    sent.querySelector('[data-sent-again]').addEventListener('click', () => { form.elements.message.value = ''; showSent(false); bringIn(form.elements.message); });
  }

  /* Current page in the menus: Work on project pages, Services, Studio and Contact on their pages. */
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const current = path === '/about' ? 'about' : path === '/services' ? 'services' : path === '/contact' ? 'contact' : path === '/work' || path.startsWith('/projects/') ? 'work' : '';
  if (current) document.querySelectorAll(`[data-nav="${current}"]`).forEach((a) => a.setAttribute('aria-current', 'page'));

  /* Copyright year and the live time in Colombo. */
  document.querySelectorAll('[data-year]').forEach((el) => { el.textContent = String(new Date().getFullYear()); });
  const clocks = [...document.querySelectorAll('[data-local-time]')];
  if (clocks.length && window.Intl) {
    const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Colombo', hour: 'numeric', minute: '2-digit', hour12: true });
    /* Studio: the visitor's time beside Colombo's, as two clock faces and one line of text. Nothing is sent anywhere. */
    const own = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
    const faces = [...document.querySelectorAll('[data-clock]')];
    document.querySelectorAll('[data-fact-times]').forEach((el) => { el.hidden = false; });
    const setFace = (face, text) => {
      const [h, m] = text.match(/\d+/g).map(Number);
      face.querySelector('[data-hand="hour"]').setAttribute('transform', `rotate(${(h % 12) * 30 + m / 2} 48 48)`);
      face.querySelector('[data-hand="minute"]').setAttribute('transform', `rotate(${m * 6} 48 48)`);
    };
    const tick = () => {
      const date = new Date(), now = fmt.format(date), mine = own.format(date);
      clocks.forEach((el) => { el.textContent = now; });
      document.querySelectorAll('[data-your-time]').forEach((el) => { el.textContent = mine; });
      faces.forEach((face) => setFace(face, face.dataset.clock === 'me' ? now : mine));
    };
    tick();
    window.setInterval(tick, 15000);
  }

  /* Reduced motion: films hold still (with controls on project pages). */
  if (reduceMotion) {
    document.querySelectorAll('.gallery-media video[autoplay]').forEach((v) => { v.removeAttribute('autoplay'); v.pause(); v.controls = true; });
    document.querySelectorAll('.card-slide video[autoplay]').forEach((v) => { v.removeAttribute('autoplay'); v.pause(); });
  }
})();
