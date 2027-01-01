/* Kasun Ranawake: site script (2026-12-18). No dependencies.
   Phone menu, the steps on the homepage picture, what drifts, the photo viewer,
   the enquiry form, the visit counter, project colours, year, calm videos for reduced motion. */
(() => {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* Things below the first screen wait, and move once when scrolled to (styles: "Motion" in site.css), at the same moments as on
     primary.studio: a picture when two fifths of it show, a line and the time steps a little way up the screen, and the steps
     on the wide picture one by one, each as its place comes into view. Not inside a frame (site audit). */
  if (!reduceMotion && 'IntersectionObserver' in window && window === window.top) {
    const reveal = (selector, ratio, rootMargin) => {
      const watch = new IntersectionObserver((entries) => entries.forEach((e) => {
        if (e.intersectionRatio < ratio && e.boundingClientRect.top > 0) return;
        watch.unobserve(e.target);
        e.target.classList.remove('is-waiting');
      }), { threshold: ratio, rootMargin });
      document.querySelectorAll(selector).forEach((el) => {
        if (el.getBoundingClientRect().top < window.innerHeight) return;
        el.classList.add('is-waiting');
        watch.observe(el);
      });
    };
    reveal('.shot', 0.4, '0px');
    reveal('.reach', 0.01, '0px 0px -10% 0px');
    reveal('.stairs', 0.01, '0px 0px -20% 0px');
    document.querySelectorAll('.notches:not(.notches--still)').forEach((box) => {
      const steps = [...box.children];
      steps.forEach((el) => el.classList.add('is-waiting'));
      const watch = new IntersectionObserver(([e]) => {
        const past = e.boundingClientRect.top < 0;
        steps.forEach((el, i) => { if (past || e.intersectionRatio >= (i + 0.9) / steps.length) el.classList.remove('is-waiting'); });
        if (!steps.some((el) => el.classList.contains('is-waiting'))) watch.disconnect();
      }, { threshold: steps.flatMap((el, i) => [(i + 0.9) / steps.length, (i + 0.95) / steps.length]) });
      watch.observe(box);
    });
  }
  /* The yellow block in the menu (styles: .site-nav::before): on the current page, and on the word pointed at or reached by keyboard. */
  const nav = document.querySelector('.site-nav');
  if (nav) {
    const room = 8; // on each side of the word
    const home = nav.querySelector('[aria-current="page"]');
    let on = null;
    const place = (link, still) => {
      if (still || (!on && link)) nav.classList.add('is-placing');
      if (link) {
        nav.style.setProperty('--at', `${link.offsetLeft - room}px`);
        if (still) nav.style.setProperty('--wide', `${link.offsetWidth + 2 * room}px`);
      } else if (on) nav.style.setProperty('--at', `${on.offsetLeft + on.offsetWidth + room}px`);
      nav.getBoundingClientRect();
      window.getComputedStyle(nav, '::before').width;
      nav.classList.remove('is-placing');
      nav.style.setProperty('--wide', link ? `${link.offsetWidth + 2 * room}px` : '0px');
      on = link;
    };
    const settle = () => place(on || home, true);
    nav.classList.add('is-live');
    settle();
    document.fonts?.ready.then(settle);
    window.addEventListener('resize', settle);
    window.addEventListener('pageshow', (event) => { if (event.persisted) place(home, true); });
    nav.querySelectorAll('a').forEach((link) => {
      link.addEventListener('pointerenter', () => place(link));
      link.addEventListener('focus', () => { if (link.matches(':focus-visible')) place(link); });
    });
    nav.addEventListener('pointerleave', () => place(home));
    nav.addEventListener('focusout', (event) => { if (!nav.contains(event.relatedTarget) && !nav.matches(':hover')) place(home); });
  }
  /* Reviews and the strip drift at their own speed whatever their length, and any "Pause motion" button stops them all. */
  document.querySelectorAll('[data-drift]').forEach((el) => {
    const track = el.firstElementChild;
    const pace = () => { track.style.animationDuration = `${Math.round(track.scrollWidth / 2 / Number(el.dataset.drift))}s`; };
    pace();
    document.fonts?.ready.then(pace);
  });
  const pauses = [...document.querySelectorAll('[data-pause]')];
  pauses.forEach((button) => button.addEventListener('click', () => {
    const still = document.body.classList.toggle('is-paused');
    pauses.forEach((el) => { el.textContent = still ? 'Play motion' : 'Pause motion'; });
  }));

  /* Pixel icons: 20px, 5 by 5 squares, drawn for this site. Used by the small stack and by the field in the footer. */
  const pixels = ['#..../##.../.##../..##./...##', '##.##/#...#/...../#...#/##.##', '..#../.#.#./#...#/.#.#./..#..', '....#/..#.#/..#.#/#.#.#/#.#.#', '.#.../..#../...#./..#../.#...', '##.../##.../...../...##/...##']
    .map((s) => s.split('/').flatMap((row, y) => [...row].flatMap((c, x) => (c === '#' ? [[x * 4, y * 4]] : []))));
  const inks = getComputedStyle(document.documentElement), black = inks.getPropertyValue('--ink').trim(), yellow = inks.getPropertyValue('--accent').trim(), white = inks.getPropertyValue('--paper').trim();
  const pixel = (pen, n, left, top, color) => { pen.fillStyle = color; pixels[n % pixels.length].forEach(([x, y]) => pen.fillRect(left + x, top + y, 4, 4)); };
  /* A canvas as sharp as the screen. */
  const sharpen = (canvas, pen, width, height) => {
    const dots = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dots);
    canvas.height = Math.round(height * dots);
    pen.setTransform(dots, 0, 0, dots, 0, 0);
  };
  /* The stack beside "Sound familiar?": five times a second every icon moves one place on, and one place, picked at random,
     turns from black to yellow or back. Never more than three yellow. It rests out of view and with "Pause motion". */
  document.querySelectorAll('[data-stack]').forEach((canvas) => {
    const pen = canvas.getContext('2d');
    if (!pen) return;
    const lit = [false, true, false, false, false, false];
    let turn = 0, inView = true;
    sharpen(canvas, pen, 100, 60);
    const draw = () => {
      pen.clearRect(0, 0, 100, 60);
      lit.forEach((on, i) => pixel(pen, i + turn, (i % 3) * 40, Math.floor(i / 3) * 40, on ? yellow : black));
    };
    draw();
    if (reduceMotion) return;
    if ('IntersectionObserver' in window) new IntersectionObserver(([e]) => { inView = e.isIntersecting; }).observe(canvas);
    window.setInterval(() => {
      if (!inView || document.hidden || document.body.classList.contains('is-paused')) return;
      turn += 1;
      const i = Math.floor(Math.random() * lit.length);
      lit[i] = !lit[i] && lit.filter(Boolean).length < 3;
      draw();
    }, 200);
  });
  /* The field of pixel icons behind the large button in the footer. It lights up while the button is pointed at or reached by
     keyboard; on touch screens while it is in view. A few icons are white or yellow and keep changing, the rest are faint and still. */
  document.querySelectorAll('[data-field]').forEach((field) => {
    const canvas = field.querySelector('canvas'), button = field.querySelector('a'), pen = canvas.getContext('2d');
    if (!pen) return;
    const across = 82, down = 75, size = 20; // about as far apart as on primary.studio
    let cells = [], lit = [], timer = 0, turn = 0;
    const any = () => Math.floor(Math.random() * cells.length);
    const lay = () => {
      const box = field.getBoundingClientRect(), b = button.getBoundingClientRect(), high = b.top - box.top, low = b.bottom - box.top;
      sharpen(canvas, pen, box.width, box.height);
      const many = Math.round((b.width - size) / across) + 1, wide = (b.width - size) / (many - 1), left = b.left - box.left, rows = [];
      /* The first and last icon stand on the edges of the button; whole rows above and below it. */
      for (let d = ((high - size) % down) / 2; d + size <= high; d += down) rows.push(d, low + d);
      cells = rows.flatMap((y, r) => Array.from({ length: many }, (_, c) => ({ x: Math.round(left + c * wide), y: Math.round(y), shape: c + r * 2 })));
      lit = reduceMotion ? [] : Array.from({ length: Math.ceil(cells.length / 9) }, any);
    };
    const draw = () => {
      pen.clearRect(0, 0, canvas.width, canvas.height);
      cells.forEach((cell, i) => {
        const at = lit.indexOf(i);
        pixel(pen, cell.shape + (at < 0 ? 0 : turn), cell.x, cell.y, at < 0 ? 'rgba(255,255,255,.12)' : at % 2 ? yellow : white);
      });
    };
    const tick = () => {
      if (document.hidden || document.body.classList.contains('is-paused')) return;
      turn += 1;
      if (cells.length) lit[turn % lit.length] = any();
      draw();
    };
    const light = (on) => {
      if (on === field.classList.contains('is-lit')) return;
      field.classList.toggle('is-lit', on);
      window.clearInterval(timer);
      if (!on) return;
      lay();
      draw();
      if (!reduceMotion) timer = window.setInterval(tick, 150);
    };
    if (window.matchMedia('(hover: none)').matches && 'IntersectionObserver' in window) {
      new IntersectionObserver(([e]) => light(e.isIntersecting), { threshold: 0.3 }).observe(field);
    } else {
      button.addEventListener('pointerenter', () => light(true));
      button.addEventListener('pointerleave', () => light(button.matches(':focus-visible')));
      button.addEventListener('focus', () => light(button.matches(':focus-visible')));
      button.addEventListener('blur', () => light(button.matches(':hover')));
    }
    window.addEventListener('resize', () => { if (field.classList.contains('is-lit')) { lay(); draw(); } });
  });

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

  /* A project's first picture is fetched as soon as someone points at or touches its card, so it is there when the page opens. */
  const fetched = new Set();
  const fetchAhead = (event) => {
    const link = event.target.closest?.('a[href*="/projects/"]');
    const box = link && (link.closest('[data-opens]') || link.closest('.work-card, section')?.querySelector('[data-opens]'));
    if (!box || fetched.has(box)) return;
    fetched.add(box);
    const picture = new Image();
    if (box.dataset.pictures) { picture.sizes = '(max-width: 960px) 100vw, 66vw'; picture.srcset = box.dataset.pictures; }
    picture.src = box.dataset.picture;
  };
  document.addEventListener('pointerover', fetchAhead, { passive: true });
  document.addEventListener('touchstart', fetchAhead, { passive: true });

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

  /* Homepage: the wide picture goes through all project pictures, one every two seconds, and starts again after the last. It
     rests while out of view, paused ("Pause motion") or with reduced motion. */
  const slides = [...document.querySelectorAll('[data-slide]')];
  if (slides.length > 1 && !reduceMotion && window === window.top) {
    const stage = slides[0].closest('.stage');
    let at = 0, inView = true, moving = false;
    const nextImage = () => slides[(at + 1) % slides.length].querySelector('img');
    /* Only the next picture is fetched ahead, so a long list of projects doesn't slow the page. */
    const fetchNext = () => { const img = nextImage(); img.decoding = 'sync'; img.loading = 'eager'; };
    if (document.readyState === 'complete') fetchNext(); else window.addEventListener('load', fetchNext, { once: true });
    const move = () => {
      const now = slides[at];
      at = (at + 1) % slides.length;
      slides[at].classList.remove('is-past');
      slides[at].getBoundingClientRect();   /* back to its place at the right first, then in */
      now.classList.replace('is-on', 'is-past');
      slides[at].classList.add('is-on');
      fetchNext();
    };
    if ('IntersectionObserver' in window) new IntersectionObserver(([e]) => { inView = e.isIntersecting; }).observe(stage);
    window.setInterval(() => {
      if (moving || !inView || document.hidden || document.body.classList.contains('is-paused') || stage.querySelector('.stage-picture:focus-visible')) return;
      const img = nextImage();
      /* Only once it is ready to be drawn, so no empty strip slides in. */
      if (!img.complete || !img.naturalWidth) return;
      moving = true;
      img.decode().then(move, () => {}).finally(() => { moving = false; });
    }, 2000);
  }

  /* The footer lies under the page on computers: reaching it with the keyboard brings it into view. */
  const footer = document.getElementById('site-footer');
  footer?.addEventListener('focusin', (event) => {
    if (event.target.matches(':focus-visible') && getComputedStyle(footer).position === 'sticky') window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
  });
  /* Project page: the full-screen photo viewer. A photo opens from its place on the page and closes back into it; arrows,
     swipe, and on a touch screen drag down to close. Without view transitions or with reduced motion it opens at once. */
  const viewer = document.querySelector('[data-lightbox]');
  const photoBox = document.querySelector('[data-photos]');
  if (viewer && photoBox && typeof viewer.showModal === 'function') {
    let photos = [];
    try { photos = JSON.parse(photoBox.dataset.photos || '[]'); } catch (e) { photos = []; }
    const img = viewer.querySelector('[data-lb-img]');
    const cap = viewer.querySelector('[data-lb-cap]');
    const count = viewer.querySelector('[data-lb-count]');
    const wait = (ms) => new Promise((done) => { window.setTimeout(done, ms); });
    const placeOf = (i) => document.querySelector(`[data-open-photo="${i}"]`);
    let index = 0;
    let opener = null;
    let turn = 0;
    const fill = (el, p) => { el.sizes = '100vw'; if (p.srcset) el.srcset = p.srcset; else el.removeAttribute('srcset'); el.src = p.src; };
    const load = (p) => { const el = new Image(); fill(el, p); return el.decode().catch(() => {}); };
    const name = (i) => {
      index = (i + photos.length) % photos.length;
      img.alt = photos[index].alt || '';
      cap.textContent = photos[index].alt || '';
      count.textContent = `${index + 1} / ${photos.length}`;
      return photos[index];
    };
    const unmark = () => document.querySelectorAll('.is-photo').forEach((el) => el.classList.remove('is-photo'));
    const letGo = () => { img.style.transform = ''; viewer.style.removeProperty('--clear'); viewer.classList.remove('is-dragged'); };
    /* Runs a change so that the marked photo moves from its old place to its new one. */
    const morph = (from, change) => {
      const mine = ++turn;
      unmark();
      if (!document.startViewTransition || reduceMotion) { change(); unmark(); return; }
      from?.classList.add('is-photo');
      document.documentElement.classList.add('is-viewing');
      document.startViewTransition(change).finished.catch(() => {}).then(() => { if (mine === turn) { unmark(); document.documentElement.classList.remove('is-viewing'); } });
    };
    const open = (btn) => {
      const n = Number(btn.dataset.openPhoto) || 0;
      if (!photos[n] || viewer.open) return;
      const small = btn.querySelector('img')?.currentSrc;
      opener = btn;
      morph(btn, async () => {
        unmark();
        const p = name(n);
        /* The picture already on the page first, the sharp one as soon as it is here. */
        if (small) { img.sizes = '100vw'; img.srcset = `${small} 1000w`; img.src = small; load(p).then(() => { if (index === n) fill(img, p); }); } else fill(img, p);
        letGo();
        viewer.showModal();
        document.body.classList.add('lightbox-open');
        img.classList.add('is-photo');
        await Promise.race([img.decode().catch(() => {}), wait(200)]);
      });
    };
    const close = () => {
      if (!viewer.open) return;
      const place = placeOf(index);
      morph(img, () => {
        unmark();
        viewer.close();
        document.body.classList.remove('lightbox-open');
        letGo();
        if (!place) return;
        opener = place;
        const r = place.getBoundingClientRect();
        if (r.bottom < 80 || r.top > window.innerHeight - 40) place.scrollIntoView({ block: 'center', behavior: 'instant' });
        place.classList.add('is-photo');
      });
    };
    const step = async (dir) => {
      if (photos.length < 2) { letGo(); return; }
      const p = name(index + dir), n = index;
      await Promise.race([load(p), wait(400)]);
      if (index !== n || !viewer.open) return;
      fill(img, p);
      letGo();
      if (!reduceMotion) img.animate([{ transform: `translateX(${dir * 48}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 320, easing: getComputedStyle(viewer).getPropertyValue('--glide').trim() || 'ease-out' });
      load(photos[(n + dir + photos.length) % photos.length]);
    };
    viewer.addEventListener('close', () => { document.body.classList.remove('lightbox-open'); opener?.focus({ preventScroll: true }); });
    viewer.addEventListener('cancel', (event) => { event.preventDefault(); close(); });
    document.querySelectorAll('[data-open-photo]').forEach((btn) => btn.addEventListener('click', () => open(btn)));
    viewer.querySelector('[data-lb-close]')?.addEventListener('click', close);
    viewer.querySelector('[data-lb-prev]')?.addEventListener('click', () => step(-1));
    viewer.querySelector('[data-lb-next]')?.addEventListener('click', () => step(1));
    viewer.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowLeft') step(-1);
      if (event.key === 'ArrowRight') step(1);
    });

    /* The photo follows the finger: sideways for the next one, down to close. Zoomed in, the browser moves the photo. */
    let hold = null;
    const zoomed = () => (window.visualViewport?.scale || 1) > 1.01;
    window.visualViewport?.addEventListener('resize', () => viewer.classList.toggle('is-zoomed', zoomed()));
    viewer.addEventListener('touchstart', (e) => {
      if (hold) { hold = null; img.classList.remove('is-held'); letGo(); }
      if (e.touches.length !== 1 || zoomed() || e.target.closest('button')) return;
      hold = { x: e.touches[0].clientX, y: e.touches[0].clientY, at: e.timeStamp, axis: '', dx: 0, dy: 0 };
    }, { passive: true });
    viewer.addEventListener('touchmove', (e) => {
      if (!hold) return;
      hold.dx = e.touches[0].clientX - hold.x;
      hold.dy = e.touches[0].clientY - hold.y;
      if (!hold.axis) {
        if (Math.hypot(hold.dx, hold.dy) < 8) return;
        hold.axis = Math.abs(hold.dy) > Math.abs(hold.dx) ? 'y' : 'x';
        img.classList.add('is-held');
      }
      if (hold.axis === 'x') { img.style.transform = `translateX(${hold.dx}px)`; return; }
      const down = Math.max(0, hold.dy);
      img.style.transform = `translate(${hold.dx}px,${down || hold.dy / 4}px) scale(${1 - Math.min(down / 1600, 0.25)})`;
      viewer.classList.toggle('is-dragged', down > 0);
      viewer.style.setProperty('--clear', `${Math.min(down / 5, 80)}%`);
    }, { passive: true });
    const release = (e) => {
      if (!hold) return;
      const { axis, dx, dy, at } = hold;
      const speed = dy / Math.max(1, e.timeStamp - at);
      hold = null;
      img.classList.remove('is-held');
      if (e.type === 'touchend' && axis === 'y' && (dy > 110 || (dy > 30 && speed > 0.5))) close();
      else if (e.type === 'touchend' && axis === 'x' && Math.abs(dx) > 40) step(dx < 0 ? 1 : -1);
      else letGo();
    };
    viewer.addEventListener('touchend', release);
    viewer.addEventListener('touchcancel', release);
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
    /* The first click shows the address, the next one opens an email to it. */
    mail.addEventListener('click', (event) => { if (mail.textContent === address) return; event.preventDefault(); mail.textContent = address; });
  }
  const form = document.querySelector('[data-enquiry]');
  if (form) {
    const opened = Date.now();
    const status = form.querySelector('[data-form-status]');
    const button = form.querySelector('button[type="submit"]');
    const note = form.querySelector('[data-package-note]');
    if (pkg) {
      const pick = [...form.elements.package].find((el) => el.value === pkg);
      if (pick) pick.checked = true;
      if (note && fromProject) { note.textContent = `About a project like ${fromProject}.`; note.hidden = false; }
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
      const bad = data.message.trim().length < 10 ? 'message' : !data.name.trim() ? 'name' : !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(data.email.trim()) ? 'email' : '';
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

  /* Copyright year. */
  document.querySelectorAll('[data-year]').forEach((el) => { el.textContent = String(new Date().getFullYear()); });
  // The time in Colombo in the footer, changed on the minute and when the page is shown again. Without JavaScript it says GMT+5:30.
  const clocks = document.querySelectorAll('[data-clock]');
  const showTime = () => { const now = new Date().toLocaleTimeString('en-US', { timeZone: 'Asia/Colombo', hour: 'numeric', minute: '2-digit' }); clocks.forEach((el) => { el.textContent = now; }); };
  const tick = () => { showTime(); window.setTimeout(tick, 60050 - (Date.now() % 60000)); };
  if (clocks.length) { tick(); document.addEventListener('visibilitychange', () => { if (!document.hidden) showTime(); }); }

  /* Reduced motion: films hold still (with controls on project pages). */
  if (reduceMotion) {
    document.querySelectorAll('.gallery-media video[autoplay]').forEach((v) => { v.removeAttribute('autoplay'); v.pause(); v.controls = true; });
    document.querySelectorAll('.card-media video[autoplay]').forEach((v) => { v.removeAttribute('autoplay'); v.pause(); });
  }
})();
