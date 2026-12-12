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

  /* Keep the five-step process animation looping continuously. */
  const process = document.querySelector('[data-process-stepper]');
  if (process) {
    const steps = [...process.querySelectorAll('.process-step')];
    const progress = process.querySelector('.process-steps');
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (steps.length && progress) {
      const activateStep = (activeIndex) => {
        steps.forEach((step, index) => {
          const state = index < activeIndex ? 'complete' : index === activeIndex ? 'active' : 'upcoming';
          step.dataset.state = state;
          if (index === activeIndex) step.setAttribute('aria-current', 'step');
          else step.removeAttribute('aria-current');
        });
        progress.style.setProperty('--process-progress', String(activeIndex / Math.max(1, steps.length - 1)));
      };
      let activeIndex = 0;
      activateStep(activeIndex);
      if (!reduceMotion && steps.length > 1) {
        const stepTimer = window.setInterval(() => {
          if (activeIndex >= steps.length - 1) {
            window.clearInterval(stepTimer);
            return;
          }
          activeIndex += 1;
          activateStep(activeIndex);
          if (activeIndex === steps.length - 1) {
            window.clearInterval(stepTimer);
          }
        }, 2700);
      }
    }
  }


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


})();