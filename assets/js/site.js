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
        window.setInterval(() => {
          activeIndex = (activeIndex + 1) % steps.length;
          activateStep(activeIndex);
        }, 2700);
      }
    }
  }

})();