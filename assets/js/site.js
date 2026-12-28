/* Kasun Ranawake: site script (2026-12-18). No dependencies.
   Phone menu, the project strip on the homepage, the photo viewer,
   the enquiry form, the visit counter, project colours, year, calm videos for reduced motion. */
(() => {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* The designer's words and the reviews settle into place the first time they are scrolled to (styles: "Motion" in
     site.css); everything else is simply there (owner 2026-12-23: ready when you arrive). Only things below the
     first screen wait, each arrives once, and neighbours in a row follow each other. Not inside a frame (site audit). */
  if (!reduceMotion && 'IntersectionObserver' in window && window === window.top) {
    const pieces = '.designer, .praise';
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

  /* A project's first picture is fetched as soon as someone points at or touches its card, so it is there when the page opens. */
  const fetched = new Set();
  const fetchAhead = (event) => {
    const link = event.target.closest?.('a[href*="/projects/"]');
    const box = link && (link.closest('[data-opens]') || link.closest('.work-card, section')?.querySelector('[data-opens]'));
    if (!box || fetched.has(box)) return;
    fetched.add(box);
    const picture = new Image();
    if (box.dataset.pictures) { picture.sizes = '(max-width: 1680px) 100vw, 1536px'; picture.srcset = box.dataset.pictures; }
    picture.src = box.dataset.picture;
  };
  document.addEventListener('pointerover', fetchAhead, { passive: true });
  document.addEventListener('touchstart', fetchAhead, { passive: true });

  /* Project page: its pale colour fades back to white where the images end, and returns on the way up. */
  const pastWork = document.querySelector('.has-tint [data-past-work]');
  if (pastWork && 'IntersectionObserver' in window) {
    const bar = document.querySelector('meta[name="theme-color"]');
    const tint = bar.content;
    new IntersectionObserver(([e]) => {
      const past = e.isIntersecting || e.boundingClientRect.top < 0;
      document.body.classList.toggle('is-past-work', past);
      bar.content = past ? '#FFFFFF' : tint;
    }, { rootMargin: '0px 0px -35% 0px' }).observe(pastWork);
  }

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

  /* Homepage, The Letter: a word in the first sentence chooses the pictures under it. Press it, or point at it with a mouse. */
  const words = [...document.querySelectorAll('[data-show]')];
  const pictures = [...document.querySelectorAll('[data-word]')];
  const choose = (word) => {
    words.forEach((el) => el.setAttribute('aria-pressed', String(el === word)));
    pictures.forEach((el) => el.classList.toggle('is-on', el.dataset.word === word.dataset.show));
  };
  words.forEach((word) => {
    word.addEventListener('click', () => choose(word));
    word.addEventListener('pointerenter', (event) => { if (event.pointerType === 'mouse') choose(word); });
  });

  /* Homepage: the project strip. It scrolls by itself (finger, trackpad); this adds the buttons, dragging with a mouse
     and the fade at a side that has more. The next pictures are fetched before they are needed. */
  const strip = document.querySelector('[data-work-strip]');
  const stripNav = document.querySelector('[data-work-nav]');
  if (strip && stripNav) {
    const all = [...strip.children];
    const back = stripNav.querySelector('[data-work-prev]');
    const on = stripNav.querySelector('[data-work-next]');
    const end = () => strip.scrollWidth - strip.clientWidth;
    const step = () => all[1].offsetLeft - all[0].offsetLeft;
    let lead = 0;   /* how much of a neighbour shows beside the ones in view */
    let goal = null;   /* the card the buttons are moving to, so quick clicks add up */
    let rest;
    const at = () => Math.round((strip.scrollLeft + lead) / step());
    const go = (i) => {
      goal = Math.max(0, Math.min(i, Math.round((end() + lead) / step())));
      strip.scrollTo({ left: aim(), behavior: reduceMotion ? 'auto' : 'smooth' });
    };
    const draw = () => {
      const x = strip.scrollLeft;
      const more = end() - x;
      const fade = all[0].offsetLeft - strip.offsetLeft + lead - (step() - all[0].offsetWidth);
      strip.style.setProperty('--from', `${Math.max(0, Math.min(x, fade))}px`);
      strip.style.setProperty('--to', `${Math.max(0, Math.min(more, fade))}px`);
      const focused = document.activeElement;
      back.disabled = x < 2;
      on.disabled = more < 2;
      if (on.disabled && focused === on) back.focus({ preventScroll: true });
      if (back.disabled && focused === back) on.focus({ preventScroll: true });
    };
    const measure = () => {
      stripNav.hidden = end() < 2;
      const room = strip.clientWidth - 2 * parseFloat(getComputedStyle(strip).paddingLeft) + step() - all[0].offsetWidth;
      lead = Math.max(0, (room - Math.floor(room / step() + 0.01) * step()) / 2);
      draw();
    };
    const aim = () => Math.max(0, Math.min(goal * step() - lead, end()));
    const settled = () => { if (goal !== null && Math.abs(strip.scrollLeft - aim()) < 3) goal = null; strip.classList.remove('is-held'); };
    ['wheel', 'touchstart', 'pointerdown', 'focusin'].forEach((type) => strip.addEventListener(type, () => { goal = null; }, { passive: true }));
    strip.addEventListener('scroll', () => { draw(); clearTimeout(rest); if (!hand) rest = setTimeout(settled, 160); }, { passive: true });
    back.addEventListener('click', () => go((goal ?? at()) - 1));
    on.addEventListener('click', () => go((goal ?? at()) + 1));
    let hand = null;
    strip.addEventListener('dragstart', (e) => e.preventDefault());
    strip.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button === 0 && end() > 1) hand = { x: e.clientX, from: strip.scrollLeft, card: at(), moved: false };
    });
    window.addEventListener('pointermove', (e) => {
      if (!hand) return;
      const by = hand.x - e.clientX;
      if (!hand.moved && Math.abs(by) < 6) return;
      hand.moved = true;
      strip.classList.add('is-held');
      strip.scrollLeft = hand.from + by;
    });
    const letGo = (e) => {
      if (!hand) return;
      const { x, card, moved } = hand;
      hand = null;
      if (!moved) return;
      const by = x - e.clientX;
      const near = at();
      go(near === card && Math.abs(by) > 56 ? card + Math.sign(by) : near);
      clearTimeout(rest);
      rest = setTimeout(settled, 700);
      window.addEventListener('click', (c) => { c.preventDefault(); c.stopPropagation(); }, { capture: true, once: true, signal: AbortSignal.timeout(100) });
    };
    window.addEventListener('pointerup', letGo);
    window.addEventListener('pointercancel', letGo);
    window.addEventListener('resize', measure);
    measure();
    if ('IntersectionObserver' in window) {
      const eye = new IntersectionObserver((seen) => seen.forEach((e) => {
        if (!e.isIntersecting) return;
        eye.unobserve(e.target);
        const img = (all[all.indexOf(e.target) + 1] || e.target).querySelector('img');
        if (img) img.loading = 'eager';
      }));
      all.forEach((card) => eye.observe(card));
    }
  }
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
  /* Homepage "Latest work": a fast slideshow of the project's images (owner 2026-12-19, back on 2026-12-23). It pauses
     while the tab is hidden; with reduced motion it stays on the first image. */
  document.querySelectorAll('[data-slides]').forEach((box) => {
    const slides = [...box.querySelectorAll('img')];
    if (slides.length < 2 || reduceMotion) return;
    let at = 0;
    setInterval(() => {
      if (document.hidden) return;
      slides[at].classList.remove('is-on');
      at = (at + 1) % slides.length;
      slides[at].classList.add('is-on');
    }, 1400);
  });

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
    document.querySelectorAll('.card-media video[autoplay], .feature-media video[autoplay]').forEach((v) => { v.removeAttribute('autoplay'); v.pause(); });
  }
})();
