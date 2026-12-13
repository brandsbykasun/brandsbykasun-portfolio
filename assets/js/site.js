/* Kasun Ranawake — site script. Project filters and clean in-page scrolling. No dependencies. */
(() => {

  /* Type the homepage About statement once with a more natural rhythm. */
  const typingStatement = document.querySelector('[data-typing-once]');
  if (typingStatement) {
    const statementText = typingStatement.textContent.trim();
    const reduceTypingMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reduceTypingMotion) {
      typingStatement.textContent = statementText;
    } else {
      typingStatement.textContent = '';
      let characterIndex = 0;

      const typeNextCharacter = () => {
        const character = statementText[characterIndex];
        characterIndex += 1;
        typingStatement.textContent = statementText.slice(0, characterIndex);

        if (characterIndex >= statementText.length) return;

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
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/about') setCurrentNav('about');
  else if (path === '/') {
    const sections = [
      ['work', document.getElementById('work')],
      ['services', document.getElementById('services')],
      ['contact', document.getElementById('contact')]
    ].filter(([, element]) => element);
    if (sections.length && 'IntersectionObserver' in window) {
      const observer = new IntersectionObserver((entries) => {
        const visible = entries.filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (visible) setCurrentNav(visible.target.id);
      }, { rootMargin: '-18% 0px -62% 0px', threshold: [0, .15, .35, .6] });
      sections.forEach(([, element]) => observer.observe(element));
    } else {
      setCurrentNav('work');
    }
  }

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


  /* Accessible interactive project process. The active stage drives the track and detail panel. */
  const processTrack = document.querySelector('.process-steps');
  const processButtons = [...document.querySelectorAll('[data-process-step]')];
  const processDetailTitle = document.querySelector('.process-detail-title');
  const processDetailCopy = document.querySelector('.process-detail-copy');
  const processDetailKicker = document.querySelector('.process-detail-kicker');
  if (processTrack && processButtons.length) {
    let processIntroTimers = [];
    let processIntroStarted = false;
    const stopProcessIntro = () => {
      processIntroTimers.forEach((timer) => clearTimeout(timer));
      processIntroTimers = [];
      const section = document.querySelector('.process-section');
      section?.classList.remove('is-intro-animating');
      section?.classList.add('is-intro-done');
    };
    const activateProcessStep = (index, moveFocus = false) => {
      const safeIndex = Math.max(0, Math.min(index, processButtons.length - 1));
      processButtons.forEach((button, buttonIndex) => {
        const active = buttonIndex === safeIndex;
        button.setAttribute('aria-pressed', String(active));
        button.closest('.process-step')?.classList.toggle('is-active', active);
      });
      processTrack.style.setProperty('--process-progress', String(safeIndex / (processButtons.length - 1)));
      const selected = processButtons[safeIndex];
      const processDetail = document.querySelector('.process-detail');
      if (processDetail) {
        processDetail.classList.remove('is-changing');
        void processDetail.offsetWidth;
        if (processDetailTitle) processDetailTitle.textContent = selected.dataset.title || '';
        if (processDetailCopy) processDetailCopy.textContent = selected.dataset.description || '';
        processDetail.classList.add('is-changing');
      } else {
        if (processDetailTitle) processDetailTitle.textContent = selected.dataset.title || '';
        if (processDetailCopy) processDetailCopy.textContent = selected.dataset.description || '';
      }
      if (processDetailKicker) processDetailKicker.textContent = `STAGE ${String(safeIndex + 1).padStart(2, '0')} / ${String(processButtons.length).padStart(2, '0')}`;
      if (moveFocus) selected.focus();
    };
    processButtons.forEach((button, index) => {
      button.addEventListener('click', () => {
        stopProcessIntro();
        activateProcessStep(index);
      });
      button.addEventListener('keydown', (event) => {
        let nextIndex = index;
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIndex = (index + 1) % processButtons.length;
        else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = (index - 1 + processButtons.length) % processButtons.length;
        else if (event.key === 'Home') nextIndex = 0;
        else if (event.key === 'End') nextIndex = processButtons.length - 1;
        else return;
        event.preventDefault();
        stopProcessIntro();
        activateProcessStep(nextIndex, true);
      });
    });
    activateProcessStep(0);

    const processSection = document.querySelector('.process-section');
    if (processSection && 'IntersectionObserver' in window) {
      const processObserver = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          processSection.classList.add('is-visible');
          processObserver.disconnect();
          if (!processIntroStarted) {
            processIntroStarted = true;
            processSection.classList.add('is-intro-animating');
            processButtons.forEach((_, index) => {
              processIntroTimers.push(setTimeout(() => {
                activateProcessStep(index);
                if (index === processButtons.length - 1) {
                  processSection.classList.remove('is-intro-animating');
                  processSection.classList.add('is-intro-done');
                  processIntroTimers = [];
                }
              }, 450 * index + 180));
            });
          }
        });
      }, { threshold: 0.28 });
      processObserver.observe(processSection);
    } else if (processSection) {
      processSection.classList.add('is-visible');
    }
  }


})();