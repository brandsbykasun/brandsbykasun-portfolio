/* Brand check page only. The steps: name and website, the questions (brand-report.js) while the website is being read by
   brand-read.js, then the report with the visitor's own link, icons, logo and fonts, and its PDF. Text goes in as text,
   never as HTML, and pictures only as <img>, because they come from other people's websites. */
(() => {
  'use strict';
  const form = document.querySelector('[data-check]');
  if (!form) return;
  /* Each card: its checks, its title and what to do when something needs attention. */
  const CARDS = [
    { ids: ['share-image'], title: 'Shared link', fix: 'Set a picture of 1200 by 630 pixels as the share image of your homepage.' },
    { ids: ['share-text'], title: 'Search result', fix: 'Write a title with your name and what you do, then one or two sentences about your business.' },
    { ids: ['logo'], title: 'Logo', fix: 'Use the SVG file of your logo. It stays sharp at any size.' },
    { ids: ['tab'], title: 'Browser tab', fix: 'Add a square icon, at least 48 by 48 pixels, in your website settings.' },
    { ids: ['phone-icon'], title: 'Phone icon', fix: 'Add a square picture, 180 by 180 pixels, as the Apple touch icon.' },
    { ids: ['name'], title: 'Your name', fix: 'Put your business name in the title of every page.' },
    { ids: ['heading'], title: 'Main heading', fix: 'Say what you do, and for whom, in one short line.' },
    { ids: ['fonts'], title: 'Fonts', fix: 'Two or three are usually enough. Some of these may only be used on a few pages.' },
    { ids: ['phone', 'secure', 'social'], title: 'Basics', fix: 'Whoever runs your website can fix this.' }
  ];
  const STATE = { fail: ['To fix', 0], look: ['Have a look', 1], pass: ['Good', 2], skip: ['Not checked', 3] };
  const ICON = {
    pass: ['M20 6 9 17l-5-5'], fail: ['M12 8v4', 'M12 16h.01', 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z'],
    look: ['M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z', 'M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z'], skip: ['M5 12h14'],
    globe: ['M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z', 'M2 12h20', 'M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20Z']
  };
  const PROBLEM = {
    brand: 'Add your brand name.',
    address: 'Check the address. It should look like yourbusiness.com.',
    limit: 'Your internet connection has used its free website checks for today. Please try again tomorrow.',
    busy: 'Too many checks came from your internet connection. Please try again in an hour.',
    refused: 'The check didn\'t start. Reload the page and try again.',
    offline: 'The check didn\'t finish. Check your connection and try again.'
  };
  const CLOSED = {
    closed: 'It didn\'t open for me. Check the spelling. If it opens for you, it may refuse automatic checks, and nothing is wrong with your brand.',
    blocked: 'It opened, but some websites don\'t allow automatic checks. That\'s normal, and nothing is wrong with your brand.',
    parked: 'This address shows a parked page, so there\'s no website to check yet.',
    empty: 'It opened, but there\'s almost nothing on the page I can read. Some websites only appear in a real browser.'
  };
  const $ = (name) => document.querySelector(`[data-${name}]`);
  const status = $('check-status'), choices = $('check-choices');
  const result = $('result'), cards = $('cards'), intro = $('intro'), quiz = $('quiz'), online = $('online'), save = $('save');
  const ask = $('ask'), askStatus = $('ask-status'), askLabel = $('ask-label'), sent = $('ask-sent');
  const packages = JSON.parse(result.dataset.packages || '[]');
  const smooth = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  const opened = Date.now();
  const quote = JSON.parse(result.dataset.quote || 'null');
  let busy = false, note = '', chosen = '', run = 0, seen = {}, report = null, answers = {}, reading = null, site = null, brand = '', typed = '', other = '';

  /* Three finished reports a day for each visitor. Only the date and the number are kept, in the visitor's own browser.
     The function has its own limit for each internet connection, because this one can be cleared. */
  const A_DAY = 3, KEY = 'brand-checks', today = () => new Date().toLocaleDateString('en-CA');
  const used = () => { try { const [day, n] = (localStorage.getItem(KEY) || '').split(' '); return day === today() ? Number(n) || 0 : 0; } catch (err) { return 0; } };
  const count = () => { try { localStorage.setItem(KEY, `${today()} ${used() + 1}`); } catch (err) { /* private windows may refuse */ } };

  const el = (tag, cls, ...inside) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...inside.filter((x) => x !== null && x !== undefined && x !== '')); return e; };
  const icon = (name) => {
    const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'icon'); svg.setAttribute('aria-hidden', 'true');
    ICON[name].forEach((d) => { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); svg.append(p); });
    return svg;
  };
  const say = (box, text, bad) => { box.textContent = text; box.dataset.state = bad ? 'error' : ''; };
  const working = (f, b, on) => { busy = on; f.setAttribute('aria-busy', String(on)); b.setAttribute('aria-disabled', String(on)); };
  const send = async (url, data, ms, read) => {
    const stop = new AbortController(), timer = window.setTimeout(() => stop.abort(), ms);
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data), signal: stop.signal });
      return await read(res);
    } catch (err) { return null; } finally { window.clearTimeout(timer); }
  };
  const post = async (url, data, ms) => (await send(url, data, ms, (res) => res.json())) || { ok: false, reason: 'offline' };

  /* ----- Pictures: fetched through this website, then shown only if they really load ----- */
  const asData = (blob) => new Promise((done) => { const r = new FileReader(); r.onload = () => done(r.result); r.onerror = () => done(''); r.readAsDataURL(blob); });
  const load = (src) => new Promise((done) => { const img = new Image(); img.onload = () => done(img); img.onerror = () => done(null); img.src = src; });
  const picture = async (show) => {
    if (!show) return null;
    if (show.svg) return load(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(show.svg)}`);
    if (!show.src) return null;
    if (show.src.startsWith('data:image/')) return load(show.src);
    const src = await send(form.getAttribute('action'), { get: show.src, as: 'image' }, 20000, async (res) => (/^2/.test(res.headers.get('x-site-status') || '') ? asData(await res.blob()) : ''));
    return src ? load(src) : null;
  };
  /* What the logo file really contains: is it empty, see-through, and which colors fill most of it. */
  const inspect = (img) => {
    const w = 120, h = Math.max(1, Math.min(240, Math.round(w * (img.naturalHeight || img.height || 60) / (img.naturalWidth || img.width || 120))));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const x = c.getContext('2d', { willReadFrequently: true });
    let d;
    try { x.drawImage(img, 0, 0, w, h); d = x.getImageData(0, 0, w, h).data; } catch (err) { return null; }
    const found = [];
    let solid = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 200) continue;
      solid += 1;
      const near = found.find((f) => Math.abs(f.r - d[i]) + Math.abs(f.g - d[i + 1]) + Math.abs(f.b - d[i + 2]) < 60);
      if (near) near.n += 1; else if (found.length < 60) found.push({ r: d[i], g: d[i + 1], b: d[i + 2], n: 1 });
    }
    const clear = solid < w * h * 0.97;
    const colors = found.filter((f) => f.n > solid * 0.08).sort((a, b) => b.n - a.n).slice(0, 4).map((f) => `#${[f.r, f.g, f.b].map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase());
    /* How much of the drawing is too close to the background to see: 0 is nothing, 1 is all of it. */
    const shine = (r, g, b) => [r, g, b].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
    const all = found.reduce((a, f) => a + f.n, 0) || 1;
    const lost = (ground) => found.reduce((a, f) => { const v = shine(f.r, f.g, f.b); return a + ((Math.max(v, ground) + 0.05) / (Math.min(v, ground) + 0.05) < 1.7 ? f.n : 0); }, 0) / all;
    return { empty: !solid, clear, colors, black: lost(shine(29, 29, 31)), white: lost(1) };
  };

  /* ----- The logo in real places: from the website or from a file the visitor adds. Every sentence is measured, not guessed ----- */
  const study = (img, { own = false, mono = false, vector = false } = {}) => {
    const nw = img.naturalWidth || 300, nh = img.naturalHeight || 150, k = vector ? 1200 / Math.max(nw, nh) : Math.min(1, 1200 / Math.max(nw, nh));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(nw * k)); c.height = Math.max(1, Math.round(nh * k));
    const x = c.getContext('2d', { willReadFrequently: true });
    let d;
    try { x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, c.width, c.height); d = x.getImageData(0, 0, c.width, c.height).data; } catch (err) { return null; }
    let l = c.width, r = -1, t = c.height, b = -1;   // the drawing itself, without the empty space around it
    for (let i = 3, n = 0; i < d.length; i += 4, n += 1) if (d[i] > 16) { const px = n % c.width, py = (n - px) / c.width; if (px < l) l = px; if (px > r) r = px; if (py < t) t = py; if (py > b) b = py; }
    if (r < l) return null;
    const art = document.createElement('canvas'); art.width = r - l + 1; art.height = b - t + 1; art.getContext('2d').drawImage(c, -l, -t);
    const look = inspect(art);
    if (!look) return null;
    const wide = Math.round(art.width / k), ratio = art.width / art.height, tiny = Math.round(28 / Math.max(ratio, 1)), dark = look.clear && look.white > 0.5 && !mono;
    const corner = [0, art.width - 1].map((px) => art.getContext('2d').getImageData(px, 0, 1, 1).data[3] > 200).every(Boolean);
    return {
      art, own, mono, dark, vector, tiny, colors: mono ? [] : look.colors, src: art.toDataURL('image/png'),
      says: {
        ground: mono ? 'Your website adds the color, so this only shows the shape.' : !look.clear && corner ? 'The file has its own background, so it shows as a box on other colors. Ask for one with a see-through background.'
          : look.black > 0.5 ? 'Most of it disappears on black, so you need a light version too.' : dark ? 'Most of it disappears on white, so you need a dark version too.'
            : look.black > 0.1 ? 'Part of it is hard to see on black. A light version would fix that.' : look.white > 0.1 ? 'Part of it is hard to see on white. A dark version would fix that.' : 'It shows up well on both.',
        small: tiny < 12 ? `Your logo is wide. In a 40-pixel profile picture it's only ${tiny} pixels high. Use a symbol or one letter there.` : ratio < 0.5 ? 'Your logo is tall and narrow, so it gets thin in a small circle. Use a symbol or one letter there.' : 'It fits a small circle. Check if you still recognize it in the smallest one.',
        file: vector ? 'This file stays sharp at any size, in print too.' : `This file is ${wide} pixels wide. ${wide >= 600 ? 'That\'s enough for a card, but not for a sign.' : 'That gets blurry in print.'} For print, use SVG or PDF.`
      }
    };
  };
  const shot = (alt) => { const i = el('img'); i.src = seen.logo.src; i.alt = alt || ''; return i; };
  const tile = (title, words, ...view) => el('article', 'check-card', el('div', 'check-view', ...view), el('h3', '', title), el('p', '', words));
  const showPlaces = () => {
    const logo = seen.logo, on = logo && logo.dark ? 'is-dark' : '';
    $('cover').hidden = !logo;
    $('cover').className = `check-cover ${on}`;
    $('cover').replaceChildren(...(logo ? [shot('Your logo')] : []));
    $('places').hidden = answers.from === 'none' && !logo;
    $('logo-label').textContent = logo ? 'Use another file' : 'Add your logo';
    $('add-box').classList.toggle('is-empty', !logo);
    if (!logo) { $('place-cards').replaceChildren(); return; }
    const range = el('input'), test = shot(), size = el('p');
    Object.assign(range, { type: 'range', min: 16, max: 220, value: 120 }); range.setAttribute('aria-label', 'Logo width in pixels');
    const drag = () => { test.style.width = `${range.value}px`; size.textContent = `Now ${range.value} pixels wide. Drag until you can't recognize it. Below that size, use a simpler version.`; };
    range.addEventListener('input', drag); drag();
    const slide = el('article', 'check-card', el('div', 'check-view check-size', el('div', on, test), range), el('h3', '', 'How small can it go?'), size);
    $('place-cards').replaceChildren(
      slide,
      tile('Profile picture', logo.says.small, el('div', 'check-circles', ...[0, 1, 2].map(() => el('span', on, shot())))),
      tile('Business card', logo.says.file, el('div', `check-paper ${on}`, shot(), el('span'), el('span'))),
      ...(logo.own ? [
        tile('On white and on black', logo.says.ground, el('div', 'check-logo', el('div', '', shot()), el('div', 'is-dark', shot()))),
        tile('On a phone', 'Phones show it in a small square with your name under it.', el('div', 'check-phone', el('span', `check-app ${on}`, shot()), el('span', '', brand))),
        tile('In a browser tab', 'Tabs are tiny. A symbol or one letter works best.', el('div', 'check-tab', shot(), el('span', '', brand)))
      ] : []));
  };
  /* The file stays in the browser. An SVG without a size gets one, or some browsers draw nothing. */
  const picker = $('logo-file');
  const readLogo = async (file) => {
    let vector = /svg/.test(file.type) || /\.svg$/i.test(file.name);
    if (!vector && !/^image\/(png|jpeg|webp)$/.test(file.type)) return 'Choose an SVG, PNG or JPG file.';
    if (file.size > 8e6) return 'That file is over 8 MB. Choose a smaller one.';
    let img = null;
    if (vector) {
      const svg = new DOMParser().parseFromString(await file.text(), 'image/svg+xml').documentElement, v = (svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
      if (svg.nodeName.toLowerCase() === 'svg' && v.length === 4 && v[2] > 0 && v[3] > 0) { svg.setAttribute('width', v[2]); svg.setAttribute('height', v[3]); }
      if (svg.querySelector('image')) vector = false;   // a photo or PNG saved inside an SVG isn't a drawing
      img = await load(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`);
    } else img = await load(await asData(file));
    const logo = img && study(img, { own: true, vector });
    if (!logo) return 'I couldn\'t open that file. Try another one.';
    seen.logo = logo;
    return '';
  };
  let picked = null;
  const pick = (then) => { picked = then; picker.value = ''; picker.click(); };
  picker.addEventListener('change', async () => { const f = picker.files[0], then = picked; if (f && then) then(await readLogo(f)); });
  $('add-logo').addEventListener('click', () => pick((bad) => { say($('logo-status'), bad, Boolean(bad)); if (!bad) draw(); }));

  /* ----- The view on each card ----- */
  const plainText = (text, cls) => el('p', cls || 'check-words', text);
  const VIEW = {
    'share-image': async (c, out) => {
      const show = c.show || {}, img = await picture(show);
      if (img) {
        seen.share = img; seen.title = show.title || out.site;
        img.alt = 'The picture shown when your link is shared';
        if (img.naturalWidth && img.naturalWidth < 600 && !/svg/.test(img.src.slice(0, 30))) { c.state = 'look'; c.found = `Your share picture is only ${img.naturalWidth} pixels wide, so some apps show it small.`; }
      } else if (c.state === 'pass') { c.state = 'skip'; c.found = 'A share picture is set, but I couldn\'t load it to show it here.'; }
      return el('div', 'check-link', img || el('span', 'check-none', 'No picture'), el('div', '', plainText(show.title || out.site, 'check-strong'), show.text ? plainText(show.text, 'check-soft') : '', plainText(out.site, 'check-soft')));
    },
    'share-text': (c, out) => el('div', 'check-search', plainText(out.site, 'check-soft'), plainText((c.show && c.show.title) || out.site, 'check-result-title'), plainText((c.show && c.show.text) || 'No description', 'check-soft')),
    logo: async (c) => {
      if (c.show && c.show.words) return plainText(c.show.words);
      const img = await picture(c.show), look = img && inspect(img);
      if (!img || (look && look.empty)) return null;
      img.alt = 'Your logo';
      seen.logo = study(img, { mono: Boolean(c.show.mono), vector: Boolean(c.show.svg) || /^data:image\/svg/.test(img.src) });
      if (c.show.mono) { c.found += ' Shown here in black, without the colors of your website.'; return el('div', 'check-logo', el('div', '', img)); }
      const dark = look && look.clear ? el('div', 'is-dark', img.cloneNode()) : '';
      if (dark) dark.firstChild.alt = 'Your logo on black';
      if (look && look.colors.length) c.colors = look.colors;
      if (dark && look.black > 0.5) c.found += ' Most of it disappears on black, so keep a light version too.';
      if (dark && look.white > 0.5) c.found += ' Most of it disappears on white, so keep a dark version too.';
      return el('div', 'check-logo', el('div', '', img), dark);
    },
    tab: async (c, out) => {
      const img = await picture(c.show);
      if (img) { img.alt = ''; seen.icon = seen.icon || img; }
      return el('div', 'check-tab', img || icon('globe'), el('span', '', out.title));
    },
    'phone-icon': async (c, out) => {
      const img = await picture(c.show);
      if (!img) return null;
      img.alt = ''; seen.icon = img;
      return el('div', 'check-phone', img, el('span', '', out.name));
    },
    name: (c) => (c.show ? el('ul', 'check-lines', ...c.show.titles.map((t) => el('li', '', t))) : null),
    heading: (c) => (c.show ? plainText(c.show.words) : null),
    fonts: (c) => (c.show ? el('ul', 'check-fonts', ...c.show.names.map((n) => el('li', '', n)), c.show.more ? el('li', '', `and ${c.show.more} more`) : '') : null),
    phone: (c, out, all) => el('ul', 'check-lines check-lines--icons', ...all.map((x) => el('li', '', icon(x.state), x.found)))
  };
  const worst = (list) => list.map((c) => c.state).filter((x) => x !== 'skip').sort((a, b) => STATE[a][1] - STATE[b][1])[0] || 'skip';
  const makeCard = async (card, out) => {
    const all = card.ids.map((id) => out.checks.find((c) => c.id === id)).filter(Boolean);
    const view = await VIEW[card.ids[0]](all[0], out, all);
    const state = worst(all), many = all.length > 1, bad = all.filter((c) => c.state === state);
    const found = many ? (state === 'pass' ? 'The basics are in place.' : bad.map((c) => c.found).join(' ')) : all[0].found;
    const node = el('article', 'check-card',
      el('div', 'check-view', view || plainText(state === 'skip' ? 'Not checked' : 'Nothing found', 'check-soft')),
      el('p', `check-state check-state--${state}`, icon(state), STATE[state][0]),
      el('h3', '', card.title), el('p', '', found),
      all[0].colors ? el('p', 'check-colors', ...all[0].colors.map((hex) => { const dot = el('span', 'check-dot'); dot.style.backgroundColor = hex; return el('span', '', dot, hex); })) : '',
      state === 'fail' || state === 'look' ? el('p', 'note', card.fix) : '');
    return { node, state, id: card.ids[0], title: card.title, found, show: all[0].show, fix: card.fix };
  };

  /* ----- The website, read while the questions are answered ----- */
  const readSite = async (address) => {
    const out = await window.BrandRead.website(address, brand);
    if (!out.ok) return { out, list: [] };
    const list = (await Promise.all(CARDS.map((card) => makeCard(card, out)))).map((c, i) => ({ ...c, i })).sort((a, b) => STATE[a.state][1] - STATE[b.state][1] || a.i - b.i);
    return { out, list };
  };

  /* ----- The questions, one at a time ----- */
  const go = (box, title) => { title.focus({ preventScroll: true }); box.scrollIntoView({ behavior: smooth, block: 'start' }); };
  let step = 0;
  /* The one question answered in their own words. */
  const writeForm = (q) => {
    const input = el('input'), next = el('button', 'btn btn-primary', 'Next'), f = el('form', 'form', el('label', 'field', el('span', '', q.write), input), next);
    Object.assign(input, { type: 'text', maxLength: 90, placeholder: q.example, value: answers[q.id] || '', autocomplete: 'off' }); next.type = 'submit'; f.noValidate = true;
    input.setAttribute('aria-describedby', 'quiz-title');
    f.addEventListener('submit', (event) => {
      event.preventDefault();
      const words = input.value.trim().replace(/\s+/g, ' ');
      if (words.length < 3) { input.setAttribute('aria-invalid', 'true'); say($('quiz-wait'), `Write a few words, or choose "${q.skip}".`, true); input.focus(); return; }
      answers[q.id] = words; step += 1; askNext();
    });
    return f;
  };
  const askNext = () => {
    const list = window.BrandReport.asked(answers), q = list[step];
    if (!q) { finish(); return; }
    $('quiz-count').textContent = `Question ${step + 1} of ${list.length}`;
    $('quiz-title').textContent = q.ask;
    const option = ([value, words]) => {
      const b = el('button', 'check-option', words);
      b.type = 'button';
      b.setAttribute('aria-pressed', String(answers[q.id] === value));
      b.addEventListener('click', () => { answers[q.id] = value; step += 1; askNext(); });
      return b;
    };
    $('quiz-options').replaceChildren(...(q.write ? [writeForm(q), option(['', q.skip])] : q.options.map(option)));
    $('quiz-back').hidden = false;
    say($('quiz-wait'), '');
    go(quiz, $('quiz-title'));
  };
  $('quiz-back').addEventListener('click', () => { if (step) { step -= 1; askNext(); return; } run += 1; quiz.hidden = true; form.closest('section').hidden = false; intro.hidden = false; form.elements.brand.focus(); });

  /* ----- The report ----- */
  const areaCard = (a) => el('article', 'check-area', el('div', 'check-bars', ...[0, 1, 2].map((i) => el('span', i <= a.level ? 'is-on' : ''))), el('p', 'check-state', report.level(a)), el('h3', '', a.name), el('p', '', a.says),
    el('details', 'check-why', el('summary', '', 'See why'), el('ul', '', ...a.items.map((i) => el('li', '', el('p', 'check-strong', i.found), el('p', 'check-soft', i.why), i.todo ? el('p', '', i.todo) : '')))));
  const whyNot = (out) => (out.reason === 'place' ? `It opens a page on ${out.place}, which isn't a website of your own.` : CLOSED[out.reason] || PROBLEM[out.reason] || CLOSED.blocked);
  /* The last step, only when the website didn't give a logo: without it the report has nothing to show. */
  const askLogo = (got) => new Promise((done) => {
    const add = el('button', 'check-option', 'Add my logo'), skip = el('button', 'check-option', 'Show my report without it');
    [add, skip].forEach((b) => { b.type = 'button'; });
    $('quiz-count').textContent = 'Last step, optional';
    $('quiz-title').textContent = 'Want to see your logo in real places?';
    const why = got && !got.out.ok ? `I couldn't read ${typed}, so I don't have your logo. ` : got ? 'I couldn\'t find your logo on your website. ' : '';
    say($('quiz-wait'), `${why}SVG, PNG or JPG. It stays on your device.`);
    add.addEventListener('click', () => pick((bad) => { if (bad) say($('quiz-wait'), bad, true); else done(); }));
    skip.addEventListener('click', () => done());
    $('quiz-options').replaceChildren(add, skip);
    go(quiz, $('quiz-title'));
  });
  async function finish() {
    const mine = run;
    $('quiz-count').textContent = 'Almost done';
    $('quiz-title').textContent = 'Writing your report';
    $('quiz-options').replaceChildren();
    $('quiz-back').hidden = true;
    $('quiz-wait').textContent = reading ? 'Still reading your website. This can take up to 20 seconds.' : '';
    $('quiz-title').focus({ preventScroll: true });
    const got = reading ? await reading : null;
    if (mine !== run) return;
    if (answers.from !== 'none' && !seen.logo) { await askLogo(got); if (mine !== run) return; }
    if (!got || got.out.ok) count();   // a website that couldn't be read doesn't use up a check
    site = got;
    draw();
    ask.hidden = false; sent.hidden = true;
    say(askStatus, ''); say($('save-status'), ''); say($('logo-status'), '');
    quiz.hidden = true; result.hidden = false;
    go(result, $('result-title'));
  }
  /* Everything on the report. Runs again when the visitor adds another logo file. */
  function draw() {
    const got = site, ok = got && got.out.ok, all = ok ? got.list : [];
    report = window.BrandReport.write({ name: brand, site: ok ? got.out.site : '', answers, cards: all, packages, logo: seen.logo });
    $('result-title').textContent = report.head;
    $('result-site').textContent = report.next || '';
    $('areas').replaceChildren(...report.areas.map(areaCard));
    $('first-title').textContent = report.first.title;
    $('first-self').textContent = report.first.self;
    $('first-hard').textContent = report.first.hard;
    $('week-box').hidden = !report.week.length;
    $('week').replaceChildren(...report.week.map((x, i) => el('li', '', el('span', '', String(i + 1)), el('p', '', x))));
    showPlaces();
    const failed = got && !ok ? `I couldn't read ${typed}. ${whyNot(got.out)} Your report uses your answers${seen.logo ? ' and your logo' : ' only'}.` : '';
    $('places-note').textContent = `${failed ? `${failed} ` : ''}${seen.logo && !seen.logo.own ? 'Made from the logo on your website. If it\'s the wrong one, add the right file.' : seen.logo ? 'Your logo stays on your device.' : 'Add your logo to see it here. It stays on your device.'}`;
    online.hidden = !got || (!ok && !$('places').hidden);
    if (got) {
      const fix = all.filter((c) => c.state === 'fail').length, looks = all.filter((c) => c.state === 'look').length;
      const total = [fix ? `${fix} to fix` : '', looks ? `${looks} to look at` : ''].filter(Boolean).join(', ') || 'Nothing to fix';
      $('online-note').textContent = ok ? `${got.out.site}, ${got.out.pages === 1 ? '1 page' : `${got.out.pages} pages`} read. ${total}.` : failed;
      cards.replaceChildren(...all.map((c) => c.node));
    }
    const o = report.offer;
    $('asks').replaceChildren(...report.asks.map((q, i) => el('li', '', el('span', '', String(i + 1)), el('p', '', q))));
    $('advice').textContent = o ? o.why : report.strong ? 'You don\'t need a new identity right now, and I won\'t try to sell you one.' : 'You don\'t need a new logo for this. Most of it you can fix yourself.';
    const link = $('advice-link');
    link.hidden = !o;
    if (o) { link.href = `/services/#${o.p.id}`; link.textContent = `${o.p.name}, from ${o.p.price}`; }
    chosen = o ? o.p.name : '';
    const said = window.BrandReport.asked(answers).map((q) => `- ${q.ask} ${q.write ? answers[q.id] || q.skip : (q.options.find(([v]) => v === answers[q.id]) || ['', 'No answer'])[1]}`);
    note = `Please look at my brand: ${brand}${typed ? `\nWebsite: ${typed}` : ''}${other ? `\nLink: ${other}` : ''}${report.only ? `\nWhat makes them different: ${report.only}` : ''}\n\n${report.areas.map((a) => `${a.name}: ${report.level(a)}`).join('\n')}\n\n${said.join('\n')}${all.some((c) => c.state === 'fail') ? `\n\nWebsite, to fix:\n${all.filter((c) => c.state === 'fail').map((c) => `- ${c.title}: ${c.found}`).join('\n')}` : ''}`;
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (busy) return;
    const wrong = (name, reason) => { say(status, PROBLEM[reason], true); const f = form.elements[name]; f.setAttribute('aria-invalid', 'true'); f.focus(); };
    [...form.elements].forEach((f) => f.removeAttribute('aria-invalid'));
    brand = form.elements.brand.value.trim().replace(/\s+/g, ' ');
    typed = form.elements.url.value.trim(); other = '';
    if (!brand) { wrong('brand', 'brand'); return; }
    choices.replaceChildren();
    if (used() >= A_DAY) {
      say(status, `You've used your ${A_DAY} free checks for today. Come back tomorrow, or ask me to look at your brand myself.`);
      const a = el('a', 'btn btn-secondary', 'Ask me to look'); a.href = '/contact/'; choices.append(a);
      return;
    }
    const link = typed ? window.BrandRead.linkKind(typed, brand) : {};
    if (link.wrong) { wrong('url', 'address'); return; }
    if (link.place) {
      say(status, link.place === 'profile' ? 'That\'s a profile name. I can only check a website of your own.' : `That's a link to ${link.place}. I can only check a website of your own.`, true);
      const f = form.elements.url; f.setAttribute('aria-invalid', 'true'); f.focus();
      choices.append(choice('Continue without a website', without));
      return;
    }
    if (link.unsure) {
      say(status, `Is ${link.unsure} your own website, or someone else's website with a page about you?`);
      choices.append(choice('It\'s my website', start), choice('Continue without it', without));
      choices.firstChild.focus();
      return;
    }
    start();
  });
  const choice = (words, act) => { const b = el('button', 'btn btn-secondary', words); b.type = 'button'; b.addEventListener('click', act); return b; };
  const without = () => { other = typed; typed = ''; start(); };
  form.elements.url.addEventListener('input', () => { if (choices.childElementCount) { choices.replaceChildren(); say(status, ''); form.elements.url.removeAttribute('aria-invalid'); } });
  function start() {
    choices.replaceChildren(); form.elements.url.removeAttribute('aria-invalid');
    say(status, '');
    run += 1; step = 0; answers = {}; seen = {};
    reading = typed ? readSite(typed) : null;
    result.hidden = true; intro.hidden = true; form.closest('section').hidden = true; quiz.hidden = false;
    askNext();
  }

  save.addEventListener('click', async () => {
    if (busy || !report) return;
    const words = save.querySelector('span');
    busy = true; save.setAttribute('aria-disabled', 'true'); words.textContent = 'Making your PDF';
    try {
      const url = URL.createObjectURL(await window.BrandReport.pdf(report, seen, quote));
      const a = el('a'); a.href = url; a.download = `${brand.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'my'}-brand-report.pdf`;
      document.body.append(a); a.click(); a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      say($('save-status'), 'Your report is in your downloads.');
    } catch (err) { say($('save-status'), 'The PDF couldn\'t be made. Check your connection, or try another browser.', true); }
    busy = false; save.removeAttribute('aria-disabled'); words.textContent = 'Download the report';
  });
  $('again').addEventListener('click', () => { run += 1; result.hidden = true; form.closest('section').hidden = false; intro.hidden = false; form.scrollIntoView({ behavior: smooth, block: 'center' }); form.elements.brand.focus({ preventScroll: true }); });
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
