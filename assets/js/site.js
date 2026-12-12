/* Kasun Ranawake — site script. Project filters and clean in-page scrolling. No dependencies. */
(() => {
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

  /* Run the five-step process animation once when it enters view. */
  const process = document.querySelector('[data-process-stepper]');
  if (process) {
    const steps = [...process.querySelectorAll('.process-step')];
    const status = process.querySelector('[data-process-status]');
    const progress = process.querySelector('.process-steps');
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const activateStep = (activeIndex) => {
      steps.forEach((step, index) => {
        const state = index < activeIndex ? 'complete' : index === activeIndex ? 'active' : 'upcoming';
        step.dataset.state = state;
        if (index === activeIndex) step.setAttribute('aria-current', 'step');
        else step.removeAttribute('aria-current');
      });
      progress.style.setProperty('--process-progress', String(activeIndex / (steps.length - 1)));
      const current = steps[activeIndex].querySelector('h3').textContent;
      if (status) status.textContent = String(activeIndex + 1).padStart(2, '0') + ' / ' + String(steps.length).padStart(2, '0') + ' — ' + current;
      const label = process.querySelector('.process-status-label');
      if (label) label.textContent = activeIndex === steps.length - 1 ? 'COMPLETE' : 'IN PROGRESS';
    };
    if (reduceMotion || !('IntersectionObserver' in window)) {
      activateStep(0);
    } else {
      let started = false;
      const observer = new IntersectionObserver((entries) => {
        if (started || !entries.some((entry) => entry.isIntersecting)) return;
        started = true;
        observer.disconnect();
        let activeIndex = 0;
        activateStep(activeIndex);
        const advance = () => {
          activeIndex += 1;
          activateStep(activeIndex);
          if (activeIndex >= steps.length - 1) window.clearInterval(timer);
        };
        const timer = window.setInterval(advance, 1900);
      }, { threshold: 0.35 });
      observer.observe(process);
    }
  }

})();