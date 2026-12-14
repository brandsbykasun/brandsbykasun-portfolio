/* Kasun Ranawake — site script. Project filters and clean in-page scrolling. No dependencies. */
(() => {

  /* Reveal the personal statement in its final positions, without text reflow. */
  const typingStatement = document.querySelector('[data-typing-once]');
  if (typingStatement) {
    const statementText = typingStatement.textContent.trim();
    const reduceTypingMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reduceTypingMotion) {
      typingStatement.textContent = statementText;
    } else {
      const reserve = document.createElement('span');
      reserve.className = 'typing-reserve';
      reserve.setAttribute('aria-hidden', 'true');
      reserve.textContent = statementText;

      const liveText = document.createElement('span');
      liveText.className = 'typing-live';
      liveText.setAttribute('aria-live', 'polite');
      liveText.setAttribute('aria-atomic', 'true');
      liveText.setAttribute('aria-label', statementText);

      const characters = Array.from(statementText).map((character) => {
        const span = document.createElement('span');
        span.className = 'typing-character';
        span.setAttribute('aria-hidden', 'true');
        span.textContent = character;
        liveText.appendChild(span);
        return span;
      });

      const cursor = document.createElement('span');
      cursor.className = 'typing-cursor';
      cursor.setAttribute('aria-hidden', 'true');
      liveText.insertBefore(cursor, characters[0] || null);

      typingStatement.replaceChildren(reserve, liveText);
      let characterIndex = 0;

      const typeNextCharacter = () => {
        const character = statementText[characterIndex];
        characters[characterIndex].classList.add('is-visible');
        characterIndex += 1;
        liveText.insertBefore(cursor, characters[characterIndex] || null);

        if (characterIndex >= characters.length) return;

        const nextCharacter = statementText[characterIndex];
        const rhythm = ((characterIndex * 7) % 5) * 7;
        let delay = 38 + rhythm;
        if (character === ' ') delay = 105;
        if (/[,:;]/.test(character)) delay = 220;
        if (/[.!?]/.test(character)) delay = 390;
        if (nextCharacter === ' ') delay += 18;

        window.setTimeout(typeNextCharacter, delay);
      };

      window.setTimeout(typeNextCharacter, 260);
    }
  }

  /* Persistent light/dark theme switch. */
  const themeToggle = document.querySelector('.theme-toggle');
  const root = document.documentElement;
  let savedTheme = 'light';
  try { savedTheme = localStorage.getItem('kasun-theme') || 'light'; } catch {}
  const applyTheme = (theme) => {
    const dark = theme === 'dark';
    root.dataset.theme = dark ? 'dark' : 'light';
    if (themeToggle) {
      themeToggle.setAttribute('aria-pressed', String(dark));
      themeToggle.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
      themeToggle.innerHTML = dark ? 'Switch <span class="theme-toggle-mark" aria-hidden="true">☼</span>' : 'Switch <span class="theme-toggle-mark" aria-hidden="true">◐</span>';
    }
    try { localStorage.setItem('kasun-theme', dark ? 'dark' : 'light'); } catch {}
  };
  applyTheme(savedTheme);
  themeToggle?.addEventListener('click', () => {
    applyTheme(root.dataset.theme === 'dark' ? 'light' : 'dark');
  });

  /* Homepage project reel: autoplay with manual controls and reduced-motion support. */
  const homeReel = document.querySelector('[data-home-reel]');
  if (homeReel) {
    // Fixed order from the build: the newest CMS project's images first, then the rest by project.
    const slides = [...homeReel.querySelectorAll('[data-reel-slide]')];
    const count = homeReel.querySelector('[data-reel-count]');
    const previous = homeReel.querySelector('[data-reel-prev]');
    const next = homeReel.querySelector('[data-reel-next]');
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let active = 0;
    let timer = null;
    const showSlide = (index) => {
      active = (index + slides.length) % slides.length;
      slides.forEach((slide, i) => {
        const current = i === active;
        slide.classList.toggle('is-active', current);
        slide.setAttribute('aria-hidden', String(!current));
        const link = slide.querySelector('.home-reel-image');
        if (link) link.tabIndex = current ? 0 : -1;
      });
      if (count) count.textContent = String(active + 1).padStart(2, '0') + ' / ' + String(slides.length).padStart(2, '0');
    };
    const stop = () => { if (timer) window.clearInterval(timer); timer = null; };
    const start = () => {
      stop();
      if (!reduceMotion && slides.length > 1 && !document.hidden) {
        // About a second per image: calm enough to see each piece of work (was 0.2s).
        timer = window.setInterval(() => showSlide(active + 1), 1100);
      }
    };
    previous?.addEventListener('click', () => { showSlide(active - 1); start(); });
    next?.addEventListener('click', () => { showSlide(active + 1); start(); });
    document.addEventListener('visibilitychange', () => document.hidden ? stop() : start());
    showSlide(0);
    start();
  }

  /* Project filters (homepage) */
  const buttons = [...document.querySelectorAll('[data-filter]')];
  const cards = [...document.querySelectorAll('.project-card[data-category]')];
  buttons.forEach((button) => button.addEventListener('click', () => {
    const filter = button.dataset.filter;
    buttons.forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
    cards.forEach((card) => { card.hidden = filter !== 'all' && card.dataset.category !== filter; });
  }));

  /* In-page links scroll smoothly without leaving #hashes in the address bar */
  const go = (id, smooth) => {
    const target = document.getElementById(id);
    if (!target) return false;
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ block: 'start', behavior: smooth && !reduce ? 'smooth' : 'auto' });
    return true;
  };
  document.addEventListener('click', (event) => {
    const link = event.target.closest && event.target.closest('a[href*="#"]');
    if (!link) return;
    const url = new URL(link.href, location.href);
    if (url.origin !== location.origin || url.pathname !== location.pathname || !url.hash) return;
    if (go(decodeURIComponent(url.hash.slice(1)), true)) event.preventDefault();
  });
  if (location.hash) {
    const id = decodeURIComponent(location.hash.slice(1));
    window.addEventListener('load', () => {
      if (go(id, false)) history.replaceState(null, '', location.pathname + location.search);
    });
  }

  /* Mobile service accordion. Desktop panels remain open through CSS. */
  const serviceRows = [...document.querySelectorAll('.service-row')];
  const mobileServices = window.matchMedia('(max-width: 600px)');
  const setServiceState = (row, expanded) => {
    const button = row.querySelector('.service-toggle');
    const panel = row.querySelector('.service-description');
    if (!button || !panel) return;
    button.setAttribute('aria-expanded', String(expanded));
    panel.hidden = !expanded;
  };
  const syncServicePanels = () => {
    serviceRows.forEach((row, index) => {
      setServiceState(row, !mobileServices.matches || index === 0);
    });
  };
  serviceRows.forEach((row) => {
    const button = row.querySelector('.service-toggle');
    if (button) button.addEventListener('click', () => {
      if (!mobileServices.matches) return;
      const isExpanded = button.getAttribute('aria-expanded') === 'true';
      serviceRows.forEach((item) => setServiceState(item, false));
      setServiceState(row, !isExpanded);
    });
  });
  if (mobileServices.addEventListener) mobileServices.addEventListener('change', syncServicePanels);
  else mobileServices.addListener(syncServicePanels);
  syncServicePanels();

  /* Thin reading-progress line. */
  const progressBar = document.querySelector('.scroll-progress span');
  if (progressBar) {
    let ticking = false;
    const updateProgress = () => {
      const scrollable = document.documentElement.scrollHeight - window.innerHeight;
      const progress = scrollable > 0 ? Math.min(1, Math.max(0, window.scrollY / scrollable)) : 0;
      progressBar.style.transform = `scaleX(${progress})`;
      ticking = false;
    };
    const requestProgress = () => {
      if (!ticking) {
        ticking = true;
        window.requestAnimationFrame(updateProgress);
      }
    };
    window.addEventListener('scroll', requestProgress, { passive: true });
    window.addEventListener('resize', requestProgress);
    updateProgress();
  }

  /* Active navigation state for the current page and homepage sections. */
  const navLinks = [...document.querySelectorAll('[data-nav]')];
  const setCurrentNav = (key) => {
    navLinks.forEach((link) => {
      if (link.dataset.nav === key) link.setAttribute('aria-current', key === 'contact' ? 'location' : 'page');
      else link.removeAttribute('aria-current');
    });
  };
  // Work is current on /work/ and every project page; Studio on /about/; nothing on Home.
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/about') setCurrentNav('about');
  else if (path === '/work' || path.startsWith('/projects/')) setCurrentNav('work');

  /* Copy email without replacing the normal mailto link. */
  document.querySelectorAll('[data-copy-email]').forEach((button) => {
    button.addEventListener('click', async () => {
      const email = button.dataset.copyEmail;
      if (!email) return;
      try {
        await navigator.clipboard.writeText(email);
        button.textContent = 'Copied';
        button.dataset.copied = 'true';
        button.setAttribute('aria-label', 'Email address copied');
        window.setTimeout(() => {
          button.textContent = 'Copy';
          button.dataset.copied = 'false';
          button.setAttribute('aria-label', 'Copy email address');
        }, 1800);
      } catch {
        button.textContent = 'Select email';
        button.setAttribute('aria-label', 'Select the email address to copy it');
      }
    });
  });


  /* Automatic, non-interactive process timeline. */
  const processTrack = document.querySelector('.process-steps');
  const processButtons = [...document.querySelectorAll('[data-process-step]')];
  const processDetailCopy = document.querySelector('.process-detail-copy');
  if (processTrack && processButtons.length) {
    const processSection = document.querySelector('.process-section');
    let processIntroStarted = false;
    const activateProcessStep = (index) => {
      const safeIndex = Math.max(0, Math.min(index, processButtons.length - 1));
      processButtons.forEach((item, itemIndex) => {
        item.closest('.process-step')?.classList.toggle('is-active', itemIndex === safeIndex);
      });
      processTrack.style.setProperty('--process-progress', String(safeIndex / (processButtons.length - 1)));
      if (processDetailCopy) {
        processDetailCopy.classList.remove('is-changing');
        processDetailCopy.textContent = processButtons[safeIndex].dataset.description || '';
        processDetailCopy.classList.add('is-changing');
      }
    };
    activateProcessStep(0);

    const startProcessSequence = () => {
      if (processIntroStarted) return;
      processIntroStarted = true;
      processSection?.classList.add('is-visible', 'is-intro-animating');
      const stepDelay = 1350;
      processButtons.forEach((_, index) => {
        window.setTimeout(() => {
          activateProcessStep(index);
          if (index === processButtons.length - 1) {
            processSection?.classList.remove('is-intro-animating');
            processSection?.classList.add('is-intro-done');
          }
        }, 700 + index * stepDelay);
      });
    };

    if (processSection && 'IntersectionObserver' in window) {
      const processObserver = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          startProcessSequence();
          processObserver.disconnect();
        }
      }, { threshold: 0.2 });
      processObserver.observe(processSection);
    } else {
      startProcessSequence();
    }
  }


  /* Soft flashlight spotlight follows the pointer across the hero headline. */
  const heroHeading = document.querySelector('.hero h1');
  if (heroHeading && window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
    let targetX = 50;
    let targetY = 50;
    let currentX = 50;
    let currentY = 50;
    let spotlightFrame = 0;

    const moveSpotlight = () => {
      currentX += (targetX - currentX) * 0.16;
      currentY += (targetY - currentY) * 0.16;
      heroHeading.style.setProperty('--spot-x', `${currentX}%`);
      heroHeading.style.setProperty('--spot-y', `${currentY}%`);
      if (Math.abs(targetX - currentX) > 0.15 || Math.abs(targetY - currentY) > 0.15) {
        spotlightFrame = window.requestAnimationFrame(moveSpotlight);
      } else {
        spotlightFrame = 0;
      }
    };

    heroHeading.addEventListener('pointerenter', () => {
      heroHeading.classList.add('spotlight-active');
    });
    heroHeading.addEventListener('pointermove', (event) => {
      const rect = heroHeading.getBoundingClientRect();
      targetX = ((event.clientX - rect.left) / rect.width) * 100;
      targetY = ((event.clientY - rect.top) / rect.height) * 100;
      if (!spotlightFrame) spotlightFrame = window.requestAnimationFrame(moveSpotlight);
    });
    heroHeading.addEventListener('pointerleave', () => {
      heroHeading.classList.remove('spotlight-active');
    });
  }


  /* Full-screen contact panel, inspired by the supplied Domino reference. */
  const contactPanel = document.getElementById('contact-panel');
  const contactOpeners = [...document.querySelectorAll('[data-contact-open]')];
  const contactCloser = contactPanel?.querySelector('[data-contact-close]');
  let previousFocus = null;
  let contactCloseTimer = 0;

  const closeContactPanel = () => {
    if (!contactPanel || contactPanel.hidden) return;
    contactPanel.classList.remove('is-open');
    document.body.classList.remove('contact-panel-active');
    window.clearTimeout(contactCloseTimer);
    contactCloseTimer = window.setTimeout(() => {
      contactCloseTimer = 0;
      contactPanel.hidden = true;
      previousFocus?.focus?.();
    }, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 420);
  };

  const openContactPanel = (event) => {
    if (!contactPanel) return;
    event?.preventDefault?.();
    // Reopening during the close animation must cancel the pending hide.
    window.clearTimeout(contactCloseTimer);
    contactCloseTimer = 0;
    previousFocus = event?.currentTarget || document.activeElement;
    contactPanel.hidden = false;
    document.body.classList.add('contact-panel-active');
    requestAnimationFrame(() => {
      contactPanel.classList.add('is-open');
      contactCloser?.focus();
    });
  };

  contactOpeners.forEach((trigger) => trigger.addEventListener('click', openContactPanel));
  contactCloser?.addEventListener('click', closeContactPanel);

  document.addEventListener('keydown', (event) => {
    if (!contactPanel || contactPanel.hidden) return;
    if (event.key === 'Escape') closeContactPanel();
    if (event.key === 'Tab') {
      const focusable = [...contactPanel.querySelectorAll('a[href],button:not([disabled])')];
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  /* Copyright year stays current even if the site isn't rebuilt in a new year. */
  document.querySelectorAll('[data-year]').forEach((el) => { el.textContent = String(new Date().getFullYear()); });

  /* Footer clock: live local time in Sri Lanka, like the Domino footer. */
  const clocks = [...document.querySelectorAll('[data-local-time]')];
  if (clocks.length && window.Intl) {
    const clockFormat = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Colombo', hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true });
    const tick = () => { const now = clockFormat.format(new Date()); clocks.forEach((el) => { el.textContent = now; }); };
    tick();
    window.setInterval(tick, 1000);
  }

  /* Phone menu: a full-screen overlay opened by the header MENU button (phones only). */
  const siteMenu = document.getElementById('site-menu');
  const menuToggle = document.querySelector('.menu-toggle');
  const menuClose = siteMenu?.querySelector('[data-menu-close]');
  const closeMenu = (restoreFocus = true) => {
    if (!siteMenu || siteMenu.hidden) return;
    siteMenu.classList.remove('is-open');
    siteMenu.hidden = true;
    document.body.classList.remove('site-menu-active');
    menuToggle?.setAttribute('aria-expanded', 'false');
    if (restoreFocus) menuToggle?.focus();
  };
  const openMenu = () => {
    if (!siteMenu) return;
    siteMenu.hidden = false;
    document.body.classList.add('site-menu-active');
    menuToggle?.setAttribute('aria-expanded', 'true');
    // Force a layout so the fade-in runs, without depending on requestAnimationFrame.
    void siteMenu.offsetWidth;
    siteMenu.classList.add('is-open');
    menuClose?.focus();
  };
  menuToggle?.addEventListener('click', openMenu);
  menuClose?.addEventListener('click', () => closeMenu());
  // Contact inside the menu: close the menu, let the contact panel open, and return focus to MENU afterwards.
  siteMenu?.querySelector('[data-menu-contact]')?.addEventListener('click', () => {
    closeMenu(false);
    previousFocus = menuToggle;
  });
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
  // If the screen grows past phone width while the menu is open, close it.
  window.matchMedia('(min-width: 761px)').addEventListener?.('change', (event) => { if (event.matches) closeMenu(false); });

  /* Project videos play muted in a loop. Visitors who ask for reduced
     motion get a paused video with controls instead. */
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    document.querySelectorAll('.gallery-media video[autoplay]').forEach((video) => {
      video.removeAttribute('autoplay');
      video.pause();
      video.controls = true;
    });
  }

  /* Homepage scroll intro (desktop only, once per visit; revised 2026-12-15 to the "poster" version).
     It opens like a poster: the navigation and the footer corners are already in their places, and the
     name sits large in the centre with a one-line descriptor and a [Scroll] cue. Scrolling moves ONLY the
     name up into the header while the page fades in. For sharpness the name is drawn at its full large
     size (inline font-size) and scaled DOWN as it travels; it is never scaled up, which caused blur.
     Scrolling back up at the top reverses it. Esc or Enter skips to the end; everything stays clickable.
     Skipped for reduced motion, touch, narrow screens and repeat visits (gate in index.html). */
  { // own block scope so the intro's names never clash with the rest of this file
  const root = document.documentElement;
  const introMain = document.querySelector('main.home-main');
  const name = document.querySelector('.site-header .wordmark');
  if (root.classList.contains('intro-pending') && introMain && name) {
    const tagline = document.createElement('p');
    tagline.className = 'intro-tagline';
    tagline.setAttribute('aria-hidden', 'true');
    tagline.textContent = 'Brand identity & art direction';
    const hint = document.createElement('p');
    hint.className = 'intro-hint';
    hint.setAttribute('aria-hidden', 'true');
    hint.textContent = '[Scroll]';
    document.body.append(tagline, hint);
    // Fade the homepage content in, but leave the footer corners (practice label and Colombo clock) visible throughout.
    const fade = [...introMain.querySelectorAll(':scope > section, .shared-footer__copyright, .shared-footer__nav')];
    const setFade = (value) => fade.forEach((el) => { el.style.opacity = value; });

    const DISTANCE = 700; // wheel distance for the full move
    let target = 0;
    let current = 0;
    let frame = 0;
    let L = null;
    const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const clamp = (v) => Math.min(1, Math.max(0, v));
    const centre = (r) => [r.left + r.width / 2, r.top + r.height / 2];
    const reset = () => { name.style.removeProperty('font-size'); name.style.translate = ''; name.style.scale = ''; };

    const measure = () => {
      reset();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const base = name.getBoundingClientRect();
      const baseFont = parseFloat(window.getComputedStyle(name).fontSize);
      const big = Math.min(3.2, (vw * 0.62) / base.width);
      name.style.setProperty('font-size', (baseFont * big).toFixed(2) + 'px', 'important');
      const bigRect = name.getBoundingClientRect();
      const end = 1 / big;
      // Scaling also scales the wordmark's own translate(-50%,-50%) centring; measure that drift and cancel it.
      name.style.scale = String(end);
      const scaled = name.getBoundingClientRect();
      name.style.scale = '';
      const [bx, by] = centre(bigRect);
      const [sx, sy] = centre(scaled);
      const nameCy = vh * 0.44;
      // Start directly below the name's final spot (the header centre), so it travels straight up;
      // the viewport centre can differ by the scrollbar width and made the path drift sideways.
      const finalCentre = centre(base);
      L = { start: [finalCentre[0], nameCy], final: finalCentre, end, bx, by, kx: (sx - bx) / (end - 1), ky: (sy - by) / (end - 1) };
      tagline.style.top = (nameCy + bigRect.height / 2 + 18) + 'px';
    };

    const paint = () => {
      const t = ease(current);
      const s = 1 + (L.end - 1) * t;
      const dx = L.start[0] + (L.final[0] - L.start[0]) * t;
      const dy = L.start[1] + (L.final[1] - L.start[1]) * t;
      const cx = L.bx + (s - 1) * L.kx;
      const cy = L.by + (s - 1) * L.ky;
      name.style.translate = `${(dx - cx).toFixed(2)}px ${(dy - cy).toFixed(2)}px`;
      name.style.scale = String(s);
      setFade(String(clamp((current - 0.55) / 0.45)));
      tagline.style.opacity = String(clamp(1 - current * 2.5));
      hint.style.opacity = String(clamp(1 - current * 4));
    };

    const finish = () => {
      reset();
      setFade('');
      tagline.style.opacity = '0';
      hint.style.opacity = '0';
      root.classList.remove('intro-active');
      try { sessionStorage.setItem('kr-intro-seen', '1'); } catch (e) { /* private mode */ }
    };

    const tick = () => {
      frame = 0;
      current += (target - current) * 0.16;
      if (Math.abs(target - current) < 0.001) current = target;
      paint();
      if (current >= 1 && target >= 1) { finish(); return; }
      if (current !== target) frame = requestAnimationFrame(tick);
    };
    const go = (value) => {
      target = clamp(value);
      if (!root.classList.contains('intro-active')) { root.classList.add('intro-active'); measure(); }
      if (!frame) frame = requestAnimationFrame(tick);
    };

    root.classList.add('intro-active');
    measure();
    paint();
    // On a first visit the web fonts may still be downloading, so the first measurement uses a
    // fallback font of a different width and every later position is off. Keep the name hidden
    // (intro-pending) until the fonts are ready, then measure again; never wait more than 1.2s.
    let revealed = false;
    const reveal = () => {
      if (revealed) return;
      revealed = true;
      if (root.classList.contains('intro-active')) { measure(); paint(); }
      root.classList.remove('intro-pending');
    };
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(reveal, reveal);
    window.setTimeout(reveal, 1200);
    // If a font finishes loading later anyway, re-measure so the path stays exact.
    document.fonts?.addEventListener?.('loadingdone', () => { if (root.classList.contains('intro-active')) { measure(); paint(); } });

    window.addEventListener('wheel', (event) => {
      if (root.classList.contains('intro-active')) {
        event.preventDefault();
        go(target + event.deltaY / DISTANCE);
      } else if (event.deltaY < 0 && introMain.scrollTop <= 0) {
        // Back at the top and scrolling up: run the intro in reverse.
        event.preventDefault();
        current = 1;
        go(1 + event.deltaY / DISTANCE);
      }
    }, { passive: false });
    window.addEventListener('keydown', (event) => {
      if (!root.classList.contains('intro-active')) return;
      if (['ArrowDown', 'PageDown', ' '].includes(event.key)) { event.preventDefault(); go(target + 0.25); }
      if (['ArrowUp', 'PageUp'].includes(event.key)) { event.preventDefault(); go(target - 0.25); }
      if (event.key === 'Escape' || event.key === 'Enter') go(1);
    });
    window.addEventListener('resize', () => { if (root.classList.contains('intro-active')) { measure(); paint(); } });
  }
  }

})();