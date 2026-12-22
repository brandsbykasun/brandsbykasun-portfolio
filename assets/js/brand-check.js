/* Brand check page only. Sends the address to /api/brand-check and lists what came back. All text goes in as text, never
   as HTML, because parts of it come from other people's websites. */
(() => {
  'use strict';
  const form = document.querySelector('[data-check]');
  if (!form) return;
  const TEXT = {
    logo: ['Sharp logo', 'A small logo file looks blurry on phones and new screens.'],
    tab: ['Tab icon', 'It helps people find you among their open tabs, and Google shows it next to your name.'],
    'phone-icon': ['Phone icon', 'It\'s what people see when they save your site to their phone.'],
    'share-image': ['Share image', 'It\'s the picture people see when your link is sent on WhatsApp, Facebook or LinkedIn.'],
    'share-text': ['Title and description', 'They\'re the first words people read on Google and in shared links.'],
    fonts: ['Fonts', 'Two or three fonts are enough. More make a brand harder to recognize.'],
    name: ['One name everywhere', 'The same name on every page makes you easier to remember and to find.'],
    heading: ['Main heading', 'It tells people, and Google, what you do.'],
    phone: ['Fits phones', 'Without this, text looks tiny on a phone.'],
    social: ['Social links', 'A link that goes nowhere looks unfinished.'],
    secure: ['Secure address', 'Without it, browsers tell visitors your site isn\'t secure.']
  };
  const PROBLEM = {
    address: 'Check the address. It should look like yourbusiness.com.',
    busy: 'You\'ve reached the limit for this hour. Please try again later.',
    refused: 'The check didn\'t start. Reload the page and try again.',
    offline: 'The check didn\'t finish. Check your connection and try again.'
  };
  const $ = (name) => document.querySelector(`[data-${name}]`);
  const status = $('check-status'), label = $('check-label'), button = form.querySelector('button');
  const result = $('result'), ask = $('ask'), askStatus = $('ask-status'), askLabel = $('ask-label'), sent = $('ask-sent');
  const packages = JSON.parse(result.dataset.packages || '[]');
  const smooth = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  const opened = Date.now();
  let busy = false, note = '', chosen = '';

  const el = (tag, text, cls) => { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; };
  const say = (box, text, bad) => { box.textContent = text; box.dataset.state = bad ? 'error' : ''; };
  const working = (f, b, on) => { busy = on; f.setAttribute('aria-busy', String(on)); b.setAttribute('aria-disabled', String(on)); };
  const post = async (url, data, ms) => {
    const stop = new AbortController(), timer = window.setTimeout(() => stop.abort(), ms);
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data), signal: stop.signal });
      return await res.json();
    } catch (err) { return { ok: false, reason: 'offline' }; } finally { window.clearTimeout(timer); }
  };
  const fill = (name, checks, why) => {
    const box = $(name);
    box.hidden = !checks.length;
    box.querySelector('ul').replaceChildren(...checks.map((c) => {
      const li = el('li');
      li.append(el('h3', TEXT[c.id][0]), el('p', c.found));
      if (why) li.append(el('p', TEXT[c.id][1], 'note'));
      return li;
    }));
  };
  /* What to suggest. Honest first: small technical fixes don't need a designer. */
  const suggest = (failed) => {
    const has = (...ids) => failed.some((c) => ids.includes(c.id));
    /* The bigger package only for a real sign of missing brand rules, never for one page title. */
    if (has('fonts') || failed.some((c) => c.id === 'name' && c.found.startsWith('Two names'))) return { p: packages[1], text: 'Too many fonts or more than one name usually means there are no clear brand rules yet. A brand identity sets them.' };
    if (has('logo', 'tab', 'phone-icon', 'share-image')) return { p: packages[0], text: 'If you have your original logo files, whoever runs your website can fix this. If you don\'t, start with a logo and the files to use it.' };
    if (failed.length) return { text: 'Whoever runs your website can fix this. You don\'t need a new design for it.' };
    return { text: 'Your basics are in good shape. What a check can\'t tell you is whether your logo suits your business. I can.' };
  };

  const show = (out) => {
    const failed = out.checks.filter((c) => c.state === 'fail'), passed = out.checks.filter((c) => c.state === 'pass');
    const counted = failed.length + passed.length;
    $('result-title').textContent = `${passed.length} of ${counted} checks passed`;
    $('result-site').textContent = `${out.site}, ${out.pages === 1 ? '1 page' : `${out.pages} pages`} read. This is an automatic check, not an opinion on your design.`;
    fill('fix', failed, true);
    fill('good', passed);
    fill('skipped', out.checks.filter((c) => c.state === 'skip'));
    const s = suggest(failed);
    $('advice').textContent = s.text;
    const link = $('advice-link');
    link.hidden = !s.p;
    if (s.p) { link.href = `/services/#${s.p.id}`; link.textContent = `${s.p.name}, from ${s.p.price}`; }
    chosen = s.p ? s.p.name : '';
    note = `Please look at my website: ${out.site}\n\nBrand check: ${passed.length} of ${counted} passed.${failed.length ? `\nTo fix:\n${failed.map((c) => `- ${TEXT[c.id][0]}: ${c.found}`).join('\n')}` : ''}`;
  };
  const showClosed = (typed, blocked) => {
    $('result-title').textContent = 'I couldn\'t check this website';
    $('result-site').textContent = blocked ? 'It opened, but some websites don\'t allow automatic checks. That\'s normal, and nothing is wrong with your brand.' : 'It didn\'t open. Check the spelling, or try again in a few minutes.';
    ['fix', 'good', 'skipped'].forEach((n) => { $(n).hidden = true; });
    $('advice').textContent = 'I can still look at it myself.';
    $('advice-link').hidden = true;
    chosen = '';
    note = `Please look at my website: ${typed}\n\nThe brand check couldn't open it.`;
  };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    const field = form.elements.url, typed = field.value.trim();
    field.removeAttribute('aria-invalid');
    const wrong = (reason) => { say(status, PROBLEM[reason], true); if (reason === 'address') { field.setAttribute('aria-invalid', 'true'); field.focus(); } };
    if (!/^\S+\.\S{2,}$/.test(typed)) { wrong('address'); return; }
    working(form, button, true);
    label.textContent = 'Checking';
    say(status, 'Reading your pages. This can take up to 20 seconds.');
    const out = await post(form.getAttribute('action'), { url: typed }, 45000);
    working(form, button, false);
    label.textContent = 'Check my brand';
    say(status, '');
    if (!out.ok && PROBLEM[out.reason]) { result.hidden = true; wrong(out.reason); return; }
    if (out.ok) show(out); else showClosed(typed, out.reason === 'blocked');
    ask.hidden = false;
    sent.hidden = true;
    say(askStatus, '');
    result.hidden = false;
    const title = $('result-title');
    title.focus({ preventScroll: true });
    result.scrollIntoView({ behavior: smooth, block: 'start' });
  });

  /* "Want me to look at it myself?" goes to the same place as the Contact page. */
  ask.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    const data = Object.fromEntries(new FormData(ask).entries());
    ask.querySelectorAll('[aria-invalid]').forEach((x) => x.removeAttribute('aria-invalid'));
    const bad = !data.name.trim() ? 'name' : !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(data.email.trim()) ? 'email' : '';
    const wrong = (name, text) => { const f = ask.elements[name]; if (f) { f.setAttribute('aria-invalid', 'true'); f.focus(); } say(askStatus, text, true); };
    if (bad) { wrong(bad, bad === 'name' ? 'Add your name.' : 'Check your email address.'); return; }
    working(ask, ask.querySelector('button'), true);
    askLabel.textContent = 'Sending';
    say(askStatus, '');
    const out = await post(ask.action, { ...data, message: note.slice(0, 3000), package: chosen, project: 'Brand check', elapsed: Date.now() - opened }, 20000);
    working(ask, ask.querySelector('button'), false);
    askLabel.textContent = 'Ask me to look';
    if (!out.ok) { wrong(out.field, out.error || 'Your message didn\'t go out. Please try again.'); return; }
    sent.querySelector('strong').textContent = data.email.trim();
    ask.hidden = true;
    sent.hidden = false;
    sent.focus();
  });
})();
