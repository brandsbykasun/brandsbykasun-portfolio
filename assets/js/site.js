/* Kasun Ranawake: site script. No dependencies. The menu, what comes into view, what moves by itself, the visit
   counter, a project's first picture fetched ahead, the photo viewer, the enquiry form, the time, calm videos for reduced motion. */
(() => {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* The menu is a sheet on phones. */
  const bar = document.querySelector('[data-bar]');
  const menuButton = document.querySelector('[data-menu]');
  if (bar && menuButton) {
    const setMenu = (open) => {
      bar.classList.toggle('is-open', open);
      menuButton.setAttribute('aria-expanded', String(open));
      menuButton.querySelector('[data-menu-word]').textContent = open ? 'Close' : 'Menu';
    };
    menuButton.addEventListener('click', () => setMenu(!bar.classList.contains('is-open')));
    document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && bar.classList.contains('is-open')) { setMenu(false); menuButton.focus(); } });
    document.addEventListener('click', (event) => { if (!bar.contains(event.target)) setMenu(false); });
    bar.addEventListener('focusout', (event) => { if (event.relatedTarget && !bar.contains(event.relatedTarget)) setMenu(false); });
    window.addEventListener('pageshow', (event) => { if (event.persisted) setMenu(false); });
  }

  /* The logo. Its eyes follow the mouse, or a finger on a touch screen, a moment later: in the corner of the window they are all the way
     to that side. When a visitor arrives (also after a reload) it looks at the name, which comes out once. Not between pages of this site. */
  const logo = document.querySelector('.bar-name');
  const eyes = logo?.querySelector('[data-eyes]');
  if (eyes && !reduceMotion && window === window.top) {
    const far = [8, 11];   /* how far the eyes can go in the face, which is 40 wide */
    let at = [0, 0], to = [0, 0], point = null, last = 0, moving = false, greeting = false;
    const go = (now) => {
      const part = 1 - Math.exp(-Math.min(now - last, 100) / 70);   /* the same speed on every screen */
      last = now;
      at = at.map((v, i) => v + (to[i] - v) * part);
      moving = Math.abs(to[0] - at[0]) + Math.abs(to[1] - at[1]) > 0.05;
      eyes.setAttribute('transform', `translate(${at[0].toFixed(2)} ${at[1].toFixed(2)})`);
      if (moving) window.requestAnimationFrame(go);
    };
    const peek = () => {
      if (greeting) to = [far[0], 0];
      else if (!point) to = [0, 0];
      else {
        const face = eyes.ownerSVGElement.getBoundingClientRect();
        to = [[point[0], face.left + face.width / 2, window.innerWidth], [point[1], face.top + face.height / 2, window.innerHeight]].map(([p, middle, end], i) => {
          const way = p - middle, room = way > 0 ? end - middle : middle;
          return Math.sign(way) * Math.min(Math.sqrt(Math.abs(way) / Math.max(room, 1)), 1) * far[i];   /* the root: close by, a small move already shows */
        });
      }
      if (!moving) { moving = true; last = performance.now(); window.requestAnimationFrame(go); }
    };
    const follow = (event) => { point = [event.clientX, event.clientY]; peek(); };
    document.addEventListener('pointermove', follow, { passive: true });
    document.addEventListener('pointerdown', follow, { passive: true });
    document.documentElement.addEventListener('pointerleave', (event) => { if (event.pointerType === 'mouse') { point = null; peek(); } });
    const way = performance.getEntriesByType('navigation')[0]?.type;
    if (way !== 'back_forward' && (way === 'reload' || !document.referrer.startsWith(`${window.location.origin}/`))) {
      const greet = (on) => { greeting = on; logo.classList.toggle('is-hello', on); peek(); };
      const hello = () => { window.setTimeout(() => greet(true), 700); window.setTimeout(() => greet(false), 3200); };
      if (document.hidden) document.addEventListener('visibilitychange', hello, { once: true }); else hello();
    }
  }

  /* What is still under the window moves into place when it comes into view (styles: .is-below). What is on screen stays as it is. */
  if (!reduceMotion && 'IntersectionObserver' in window) {
    const seen = new IntersectionObserver((entries) => entries.forEach((entry) => {
      if (!entry.isIntersecting && entry.boundingClientRect.top > 0) return;
      entry.target.classList.remove('is-below');
      seen.unobserve(entry.target);
    }), { rootMargin: '0px 0px -15% 0px' });
    document.querySelectorAll('.tile').forEach((el) => {
      if (window !== window.top || el.getBoundingClientRect().top < window.innerHeight) return;
      el.classList.add('is-below');
      seen.observe(el);
    });
  }

  /* The homepage's grid: four projects at a time, with Previous and Next under it. A change starts at the top of the grid,
     and the new pictures come in like the ones further down the page (styles: .is-below). */
  const pages = document.querySelector('[data-pages]');
  if (pages) {
    const places = [...pages.children], size = Number(pages.dataset.pages), nav = pages.nextElementSibling;
    const total = pages.querySelectorAll('.tile').length, lastPage = Math.ceil(total / size) - 1;
    let page = Math.min(Number(window.history.state?.projects) || 0, lastPage);   /* the same four after Back: only in this entry of the history */
    const show = () => {
      places.forEach((el, i) => { el.hidden = Math.floor(i / size) !== page; });
      pages.classList.add('is-ready');
      nav.querySelectorAll('[data-go]').forEach((b) => b.setAttribute('aria-disabled', String(b.dataset.go < 0 ? page === 0 : page === lastPage)));
    };
    show();
    nav.addEventListener('click', (event) => {
      const button = event.target.closest('[data-go]');
      if (!button || button.getAttribute('aria-disabled') === 'true') return;
      page += Number(button.dataset.go);
      show();
      window.history.replaceState({ ...window.history.state, projects: page }, '');
      nav.querySelector('[role="status"]').textContent = `Projects ${page * size + 1} to ${Math.min(total, (page + 1) * size)} of ${total}`;
      const fresh = places.filter((el) => !el.hidden && el.firstElementChild).map((el) => el.firstElementChild);
      if (!reduceMotion) { fresh.forEach((el) => el.classList.add('is-below')); window.setTimeout(() => fresh.forEach((el) => el.classList.remove('is-below')), 60); }
      pages.scrollIntoView({ block: 'start', behavior: 'instant' });   /* like turning a page */
    });
  }

  /* A thin ring follows the pointer a moment later. On the wide picture and the project pictures it grows into a dark circle that says
     Open, and the arrow goes. At links and buttons the circle says Click and stands beside the words, never on them. Only with a mouse. */
  if (!reduceMotion && window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
    const ring = document.createElement('div');
    const word = document.createElement('span');
    const half = 32, space = 8;   /* half the circle, and its distance from a link */
    ring.className = 'ring';
    ring.hidden = true;
    ring.setAttribute('aria-hidden', 'true');
    ring.append(word);
    document.body.append(ring);
    document.documentElement.classList.add('has-ring');
    let x = 0, y = 0, toX = 0, toY = 0, mouseX = 0, mouseY = 0, last = 0, moving = false;
    const follow = (now) => {
      const part = 1 - Math.exp(-Math.min(now - last, 100) / 100);   /* the same speed on every screen */
      last = now;
      x += (toX - x) * part; y += (toY - y) * part;
      moving = Math.abs(toX - x) + Math.abs(toY - y) > 0.2;
      ring.style.transform = `translate(${x}px,${y}px)`;
      if (moving) window.requestAnimationFrame(follow);
    };
    const look = (el) => {
      const picture = el && el.closest('.stage,.tile');
      const link = !picture && el && el.closest('a[href],button:not(.gallery-media,:disabled,[aria-disabled="true"])');
      toX = mouseX; toY = mouseY;
      if (link) {
        /* Under the link; beside or above it when another link or the end of the window is in the way. */
        const box = link.getBoundingClientRect(), far = half + space;
        const across = Math.min(Math.max(mouseX, far), document.documentElement.clientWidth - far);
        const spots = [[across, box.bottom + far], [box.right + far, (box.top + box.bottom) / 2], [across, box.top - far], [box.left - far, (box.top + box.bottom) / 2]];
        const inside = ([a, b]) => a >= half && b >= half && a <= document.documentElement.clientWidth - half && b <= window.innerHeight - half;
        const free = ([a, b]) => [-half, 0, half].every((i) => [-half, 0, half].every((k) => { const under = document.elementFromPoint(a + i, b + k); return !under || !under.closest('a[href],button'); }));
        [toX, toY] = spots.find((s) => inside(s) && free(s)) || spots.find(inside) || spots[0];
      }
      if (picture || link) word.textContent = picture ? '(Open)' : '(Click)';
      ring.classList.toggle('is-open', Boolean(picture || link));
      ring.classList.toggle('is-click', Boolean(link));
      if (!moving) { moving = true; last = performance.now(); window.requestAnimationFrame(follow); }
    };
    document.addEventListener('pointermove', (event) => {
      if (event.pointerType !== 'mouse') return;
      mouseX = event.clientX; mouseY = event.clientY;
      if (ring.hidden) { x = mouseX; y = mouseY; ring.hidden = false; }
      look(event.target);
    }, { passive: true });
    window.addEventListener('scroll', () => { if (!ring.hidden) look(document.elementFromPoint(mouseX, mouseY)); }, { passive: true });
    document.documentElement.addEventListener('pointerleave', () => { ring.hidden = true; });
  }
  /* The strip and the reviews move at the same speed whatever its length. */
  document.querySelectorAll('[data-drift]').forEach((el) => {
    const track = el.firstElementChild;
    const pace = () => { track.style.animationDuration = `${Math.round(track.scrollWidth / 2 / Number(el.dataset.drift))}s`; };
    pace();
    document.fonts?.ready.then(pace);
  });

  /* The small drawings beside a section: all of them move one place on, without a fade, as on primary.studio. Each time
     every drawing is yellow or white by chance, and both colours are always there (owner). */
  document.querySelectorAll('.dot-box').forEach((box) => {
    if (reduceMotion || window !== window.top || !('IntersectionObserver' in window)) return;
    const drawings = [...box.children];
    const shapes = drawings.map((el) => [...el.children].map((r) => r.classList.contains('on')));
    let first = 0, inView = false;
    const tint = () => {
      const plain = drawings.map(() => Math.random() < .5);
      if (plain.every((x) => x === plain[0])) plain[Math.floor(Math.random() * plain.length)] = !plain[0];
      drawings.forEach((el, i) => el.classList.toggle('is-plain', plain[i]));
    };
    tint();
    new IntersectionObserver(([e]) => { inView = e.isIntersecting; }).observe(box);
    window.setInterval(() => {
      if (!inView || document.hidden) return;
      first = (first + 1) % shapes.length;
      drawings.forEach((el, i) => { const shape = shapes[(first + i) % shapes.length]; [...el.children].forEach((r, n) => r.classList.toggle('on', shape[n])); });
      tint();
    }, 220);
  });
  /* Homepage: the wide picture goes through all project pictures, one every two seconds, and starts again after the last. It rests while
     out of view, pointed at, or reached by keyboard. */
  const slides = [...document.querySelectorAll('[data-slide]')];
  if (slides.length > 1) {
    const stage = slides[0].closest('.stage');
    let at = 0, inView = true, moving = false, last = 0;
    const ahead = (i) => { const img = slides[i].querySelector('img'); img.decoding = 'sync'; img.loading = 'eager'; return img; };
    const go = async (to) => {
      if (moving || to === at) return;
      moving = true;
      try {
        await ahead(to).decode();
        slides[to].classList.remove('is-past');
        slides[to].getBoundingClientRect();   /* back to its place at the right first, then in */
        slides[at].classList.replace('is-on', 'is-past');
        slides[to].classList.add('is-on');
        at = to;
        last = Date.now();
        if (!reduceMotion) ahead((at + 1) % slides.length);
      } catch (e) { /* a picture that can't be loaded is tried again next time */ } finally { moving = false; }
    };
    if (!reduceMotion && window === window.top) {
      if (document.readyState === 'complete') ahead(1); else window.addEventListener('load', () => ahead(1), { once: true });
      if ('IntersectionObserver' in window) new IntersectionObserver(([e]) => { inView = e.isIntersecting; }).observe(stage);
      window.setInterval(() => { if (inView && !document.hidden && !stage.matches(':hover') && Date.now() - last > 1900 && !stage.querySelector('.stage-picture:focus-visible')) go((at + 1) % slides.length); }, 2000);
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
    const box = link && link.querySelector('[data-opens]');
    if (!box || fetched.has(box)) return;
    fetched.add(box);
    const picture = new Image();
    if (box.dataset.pictures) { picture.sizes = '(max-width: 900px) 100vw, 920px'; picture.srcset = box.dataset.pictures; }
    picture.src = box.dataset.picture;
  };
  document.addEventListener('pointerover', fetchAhead, { passive: true });
  document.addEventListener('touchstart', fetchAhead, { passive: true });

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
  }
  const form = document.querySelector('[data-enquiry]');
  if (form) {
    const opened = Date.now();
    const status = form.querySelector('[data-form-status]');
    const button = form.querySelector('button[type="submit"]');
    const note = form.querySelector('[data-package-note]');
    if (pkg) {
      if ([...form.elements.package.options].some((el) => el.value === pkg)) form.elements.package.value = pkg;
      if (note && fromProject) { note.textContent = `About a project like ${fromProject}.`; note.hidden = false; }
    }
    if (fromProject) form.elements.project.value = fromProject;
    const say = (text, state) => { status.textContent = text; status.dataset.state = state || ''; };
    const label = form.querySelector('[data-send-label]');
    const sent = document.querySelector('[data-sent]');
    const around = [form, document.querySelector('[data-form-lead]')];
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

  // The time in Colombo in the footer, changed on the minute and when the page is shown again. Without JavaScript it says GMT+5:30.
  const clocks = document.querySelectorAll('[data-clock]');
  const showTime = () => { const now = new Date().toLocaleTimeString('en-US', { timeZone: 'Asia/Colombo', hour: 'numeric', minute: '2-digit' }); clocks.forEach((el) => { el.textContent = now; }); };
  const tick = () => { showTime(); window.setTimeout(tick, 60050 - (Date.now() % 60000)); };
  if (clocks.length) { tick(); document.addEventListener('visibilitychange', () => { if (!document.hidden) showTime(); }); }

  /* Reduced motion: films hold still (with controls on project pages). */
  if (reduceMotion) {
    document.querySelectorAll('.gallery-media video[autoplay]').forEach((v) => { v.removeAttribute('autoplay'); v.pause(); v.controls = true; });
  }
})();
