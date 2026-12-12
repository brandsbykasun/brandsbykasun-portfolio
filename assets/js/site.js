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
})();

/* Fade images in as they enter view. Images already on screen are left alone. */
(() => {
  if (!('IntersectionObserver' in window)) return;
  const seen = new IntersectionObserver((entries) => entries.forEach((entry) => {
    if (!entry.isIntersecting) return;
    entry.target.classList.remove('wait');
    seen.unobserve(entry.target);
  }));
  document.querySelectorAll('.project-media, .gallery-media').forEach((el) => {
    if (el.getBoundingClientRect().top < innerHeight) return;
    el.classList.add('reveal', 'wait');
    seen.observe(el);
  });
})();
