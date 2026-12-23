/* Brand check page only: the questions, what the answers mean, and the PDF. Everything here runs in the visitor's browser;
   nothing is saved or sent. The report only repeats what the visitor said or what the website check found, and says why it
   matters. No score out of 100 and no opinion on a design nobody has looked at. */
(() => {
  'use strict';
  const QUESTIONS = [
    { id: 'from', ask: 'Where did your logo come from?', options: [['designer', 'A designer made it for us'], ['self', 'I made it, or used a logo maker'], ['template', 'It\'s a template or a ready-made design'], ['none', 'We don\'t have a logo yet']] },
    { id: 'files', ask: 'Which logo files do you have?', needs: 'logo', options: [['vector', 'SVG, AI, EPS or PDF'], ['picture', 'Only PNG or JPG'], ['unsure', 'I\'m not sure']] },
    { id: 'small', ask: 'Can you recognize your logo when it\'s tiny, like a profile picture?', needs: 'logo', options: [['yes', 'Yes, right away'], ['no', 'Not really'], ['unsure', 'I never checked']] },
    { id: 'written', ask: 'Are your brand colors and fonts written down?', options: [['yes', 'Yes, the exact colors and fonts'], ['some', 'Some of it'], ['no', 'No, we pick what looks good']] },
    { id: 'cover', ask: 'Cover the logo on your last three posts. Would people still know they\'re yours?', options: [['yes', 'Yes'], ['maybe', 'Maybe'], ['no', 'No'], ['none', 'We don\'t post']] },
    { id: 'clear', ask: 'How fast do new people understand what you do?', options: [['yes', 'Within a few seconds'], ['some', 'After some reading'], ['no', 'They often ask us']] },
    { id: 'word', ask: 'Which word should people use about your brand?', options: [['trustworthy', 'Trustworthy'], ['premium', 'Premium'], ['friendly', 'Friendly'], ['bold', 'Bold'], ['simple', 'Simple'], ['creative', 'Creative']] },
    { id: 'next', ask: 'What\'s next for your business?', options: [['launch', 'We\'re launching'], ['grow', 'We want new customers'], ['price', 'We want to charge more'], ['tidy', 'We want everything to match']] }
  ];
  const asked = (answers) => QUESTIONS.filter((q) => q.needs !== 'logo' || answers.from !== 'none');

  /* area, points (0 to 2), what they told me, why it matters, what to do */
  const SAID = {
    from: {
      designer: ['know', 2, 'A designer made your logo.', 'A logo made for you is easier to own and to protect.', 'Make sure you have it in writing that the logo is yours.'],
      self: ['know', 1, 'You made your logo yourself or with a logo maker.', 'If it came from a logo maker, other businesses can have the same symbol.', 'Search for your logo as a picture with Google Lens and see who else looks like you.'],
      template: ['know', 0, 'Your logo started as a template or a ready-made design.', 'Other businesses can use the same one, so people can\'t link it to you alone.', 'Read the license of your logo, then search for it as a picture with Google Lens to see who else uses it.'],
      none: ['know', 0, 'You don\'t have a logo yet.', 'For now, people only have your name to remember you by.', 'Before anyone draws anything, write down the one thing people should remember about you.']
    },
    files: {
      vector: ['ready', 2, 'You have your original logo files.', 'They stay sharp on a business card and on a building.', 'Keep them in one shared folder, so nobody copies the logo from your website.'],
      picture: ['ready', 1, 'You only have PNG or JPG files of your logo.', 'They get blurry on signs, in print and on large screens.', 'Ask whoever made the logo for the SVG, AI or PDF file.'],
      unsure: ['ready', 0, 'You\'re not sure which logo files you have.', 'Every printer, developer and designer will ask you for them.', 'Look for logo files that end in SVG, AI, EPS or PDF. If there are none, ask whoever made the logo.']
    },
    small: {
      yes: ['know', 2, 'Your logo works at a tiny size.', 'People often see it that small: in tabs, profiles and on phones.', 'Use the same version in every profile.'],
      no: ['know', 0, 'Your logo is hard to recognize at a tiny size.', 'People often see it that small: in tabs, profiles and on phones.', 'Use a simpler version of your logo in small places, like one letter or only the symbol.'],
      unsure: ['know', 1, 'You haven\'t checked your logo at a tiny size.', 'People often see it that small: in tabs, profiles and on phones.', 'Open your own profile on a phone and hold it at arm\'s length. If you can\'t tell what it is, neither can they.']
    },
    written: {
      yes: ['same', 2, 'Your exact colors and fonts are written down.', 'Anyone who designs something for you can get it right the first time.', 'Send that page to everyone who makes something for you.'],
      some: ['same', 1, 'Your colors and fonts are only partly written down.', 'Whatever isn\'t written down gets decided again every time.', 'Put all your brand rules on one page: exact color codes, font names and one example.'],
      no: ['same', 0, 'Your colors and fonts aren\'t written down.', 'Every new design starts from zero, and small differences add up.', 'Choose two or three colors and one or two fonts, and write them on one page.']
    },
    cover: {
      yes: ['know', 2, 'People would know your posts without the logo.', 'That\'s the clearest sign of a strong identity.', 'Write down what makes them yours, so it survives a new designer.'],
      maybe: ['know', 1, 'People might know your posts without the logo.', 'Something is yours already. It isn\'t clear enough yet.', 'Find what your best three posts share, then use it in every post.'],
      no: ['know', 0, 'Without the logo, people wouldn\'t know your posts are yours.', 'Every post then has to introduce you from the beginning.', 'Choose one color and one way to place text, and keep both for your next ten posts.'],
      none: null
    },
    clear: {
      yes: ['clear', 2, 'New people understand what you do within seconds.', 'They can decide quickly if you\'re right for them.', 'Use the same sentence on your website and in every profile.'],
      some: ['clear', 1, 'New people understand you after some reading.', 'Some won\'t read that far.', 'Start your website and profiles with one line: what you do, and for whom.'],
      no: ['clear', 0, 'New people often ask what you do.', 'Some people won\'t ask. They\'ll just leave.', 'Finish this line and put it first everywhere: we help (who) to (what).']
    }
  };
  /* The same for what the website check found. Good results count too. */
  const TODO = { fonts: 'Decide which one or two fonts to keep on your website, and use only those.' };
  const GOOD = { 'share-image': 'Your shared link has its own picture.' };
  /* The answer that says the same as the first step, so the plan doesn't repeat it. */
  const TWIN = { know: 'cover', same: 'written', clear: 'clear', ready: 'files' };
  const SITE = { logo: ['ready', 0], tab: ['know', 1], 'phone-icon': ['know', 1], 'share-image': ['know', 0], name: ['same', 1], fonts: ['same', 1], heading: ['clear', 1], 'share-text': ['clear', 0] };
  const WHY = {
    logo: 'Your website is where people see your logo up close.', tab: 'It\'s your logo among all of someone\'s open tabs.', 'phone-icon': 'It\'s what people see when they save your website to their phone.',
    'share-image': 'It\'s the first picture people see when someone sends your link.', name: 'The same name everywhere makes you easier to remember and to find.', fonts: 'The more fonts you use, the harder it is to recognize you.',
    heading: 'It\'s one of the first things visitors read.', 'share-text': 'They\'re often your first words to someone who doesn\'t know you.'
  };
  const AREAS = [
    { id: 'know', name: 'Recognition', about: 'Do people know it\'s you?', says: ['Without your name on it, your brand could be anyone\'s.', 'Some of it is clearly yours, but people still need the name.', 'People can tell it\'s you, even without the name.'] },
    { id: 'same', name: 'Consistency', about: 'Do you look the same everywhere?', says: ['There are no clear rules yet, so every new design starts from zero.', 'Much of it is settled. A few things can still drift.', 'You have clear rules, so new designs can match.'] },
    { id: 'clear', name: 'Clarity', about: 'Do people understand what you do?', says: ['People may leave before they understand what you do.', 'You\'re mostly clear. Something still gets in the way.', 'People understand what you do right away.'] },
    { id: 'ready', name: 'Ready to use', about: 'Do you have the files you need?', says: ['The next printer or developer will have to guess.', 'You have part of what print, signs and screens need.', 'You have what a printer, developer or designer will ask for.'] }
  ];
  const LEVEL = ['Needs work', 'Halfway', 'Strong'];
  const FIRST = {
    know: { head: (n) => `People can see ${n}. Can they remember it?`, title: 'Give people one thing to remember', self: 'Pick one color and use it every time, starting today. Being the same is what people remember, more than being new.', hard: 'The hard part is the mark itself. It has to be simple, right for your business and yours alone, all at the same time.' },
    same: { head: (n, level) => (level ? `${n} is close. The details need to match.` : `${n} starts from zero with every new design.`), title: 'Write the rules on one page', self: 'One logo, two or three colors, one or two fonts. Write them down and use nothing else for 90 days.', hard: 'If you\'re not sure what to write on that page, that\'s the real finding: the identity isn\'t finished yet.' },
    clear: { head: (n) => `${n} has something to say. It isn\'t said first.`, title: 'Say what you do in one line', self: 'Finish this line: we help (who) to (what). Put it at the top of your website and in every profile.', hard: 'The line is yours to write. The hard part is a design that says the same thing before anyone reads it.' },
    ready: { head: (n) => `${n} has a logo, but not everything needed to use it.`, title: 'Get the original files', self: 'Ask whoever made your logo for the SVG, AI or PDF file, and keep everything in one shared folder.', hard: 'If nobody has the originals, the logo has to be drawn again. That\'s also the best moment to ask if it\'s still right for you.' }
  };
  const WORD = {
    trustworthy: 'Trust comes from being the same every time. A new look every month works against it.',
    premium: 'Premium comes from holding back: fewer colors, better photos and more space.',
    friendly: 'Friendly comes from how you speak first, then from color. Write the way you talk to a regular customer.',
    bold: 'Bold needs one loud thing. If everything is loud, nothing stands out.',
    simple: 'Simple means deciding what matters most and showing that first.',
    creative: 'Creative needs one steady part, like a fixed logo or font, so people can still find you.'
  };
  const NEXT = {
    launch: 'You\'re launching. It\'s cheaper to settle the logo, colors and fonts now than after everything is printed.',
    grow: 'You want new customers. They don\'t know you yet, so they can only go by what they see.',
    price: 'You want to charge more. People see your brand before they see your price, so the two should match.',
    tidy: 'You want everything to match. That takes clear rules more than a new logo.'
  };
  const ASKS = ['Does your logo suit your business and the people you want to reach?', 'Could it be mistaken for someone else\'s?', 'Does your brand look worth what you charge?'];
  const ASKS_NEW = ['What should people remember about you?', 'What do your competitors already look like?', 'What would make the right people trust you at first sight?'];
  const cap = (x) => x.charAt(0).toUpperCase() + x.slice(1);

  /* answers + website cards (may be empty) = the report, as plain data */
  function write({ name, site, answers, cards = [], packages }) {
    const items = [];
    Object.entries(SAID).forEach(([id, by]) => {
      const x = answers[id] && by[answers[id]];
      if (x) items.push({ id, area: x[0], points: x[1], weight: 2, found: x[2], why: x[3], todo: x[4], by: 'You said' });
    });
    cards.forEach((c) => {
      const id = c.id, rule = SITE[id];
      if (!rule || c.state === 'skip' || (id === 'logo' && answers.from === 'none')) return;
      const good = c.state === 'pass';
      items.push({ id, area: rule[0], points: good ? 2 : rule[1], weight: 1, found: id === 'heading' && good && c.show && c.show.words ? `Your main heading is "${c.show.words.replace(/[.\s]+$/, '')}". Does it say what you do?` : (good && GOOD[id]) || c.found, why: WHY[id], todo: good ? '' : TODO[id] || c.fix, by: 'On your website', title: c.title, web: true });
    });
    const areas = AREAS.map((a) => {
      const mine = items.filter((i) => i.area === a.id);
      if (!mine.length) return null;
      const got = mine.reduce((n, i) => n + i.points * i.weight, 0) / mine.reduce((n, i) => n + 2 * i.weight, 0);
      let level = got >= 0.8 ? 2 : got >= 0.45 ? 1 : 0;
      if (level === 2 && mine.some((i) => i.points === 0)) level = 1;
      return { ...a, got, level, says: a.says[level], items: mine.sort((x, y) => x.points - y.points || y.weight - x.weight) };
    }).filter(Boolean);
    const none = answers.from === 'none';
    if (none) areas.filter((a) => a.id === 'know').forEach((a) => { a.level = 0; a.says = AREAS[0].says[0]; });
    if (answers.cover === 'none') areas.filter((a) => a.id === 'know' && a.level === 2).forEach((a) => { a.says = 'Your logo does its job. You don\'t post, so nobody can test the rest yet.'; });
    if (answers.cover === 'yes') areas.filter((a) => a.id === 'know' && a.level < 2).forEach((a) => { a.says = 'People know your posts. Some other places don\'t look like you yet.'; });
    const weakest = [...areas].sort((a, b) => a.level - b.level || a.got - b.got)[0];
    const strong = areas.every((a) => a.level === 2);
    const unused = weakest.id === 'ready' && answers.files === 'vector';   // the files are there, the website doesn't use them
    /* Never argue with their own answer: they said it works, so the first step is where it doesn't show yet. */
    const agreed = weakest.id === 'know' && answers.cover === 'yes' ? { head: `${name} is easy to recognize. Not everywhere yet.`, title: 'Look like yourself everywhere', self: 'Check your profiles, your browser tab and your shared links, and use the same simple mark in all of them.', hard: 'If your logo doesn\'t work that small, it needs a simpler version. Drawing one that still looks like you is the hard part.' }
      : weakest.id === 'clear' && answers.clear === 'yes' ? { head: `People understand ${name}. Its website could say it sooner.`, title: 'Put your one line on the website', self: 'You already know how to explain what you do. Use that sentence as the main heading and the description of your homepage.', hard: 'The hard part is a design that says the same thing before anyone reads it.' } : null;
    const first = strong ? { title: 'Keep it the way it is', self: 'Write down why it works and share that page with everyone who makes something for you.', hard: 'What a check can\'t tell you is whether your design still suits where you\'re going. That needs a person.' }
      : none ? { title: 'Decide what to be known for', self: 'Write down who you\'re for and the one thing they should remember. That\'s the start of every good logo.', hard: 'The hard part is turning that one thing into a mark that\'s simple and yours alone.' } : unused ? { title: 'Put the good logo file on your website', self: 'You have the original files. Send the SVG to whoever runs your website and ask them to use it.', hard: 'If it still looks weak at a small size, the drawing is the problem, not the file.' } : agreed || FIRST[weakest.id];
    const head = strong ? `${name} is in good shape. Keep it that way.` : none ? `${name} has a name. It needs a face.` : unused ? `The website doesn't use the best logo ${name} has.` : agreed ? agreed.head : FIRST[weakest.id].head(name, weakest.level);
    /* The package that fits, or none. Honest first: no logo project for someone who only needs a file or a sentence. */
    const same = areas.find((a) => a.id === 'same'), know = areas.find((a) => a.id === 'know');
    const newLogo = none || answers.from === 'template' || know.level === 0 || (answers.from === 'self' && (weakest.id === 'know' || answers.files !== 'vector'));
    let offer = null;
    if (!strong && newLogo && (none || (same && same.level < 2))) offer = { p: packages[1], why: none ? 'You\'re starting from the beginning, so it makes sense to do the logo, colors, fonts and rules together, once.' : 'Your logo and your rules both need attention, so it makes sense to do them together.' };
    else if (!strong && newLogo) offer = { p: packages[0], why: 'Your rules are in place. It\'s the logo that needs attention.' };
    else if (!strong && same && same.level === 0) offer = { p: packages[1], why: 'You don\'t only need a file. You need colors, fonts and rules that belong together.' };
    else if (!strong && answers.files === 'unsure') offer = { p: packages[0], why: 'If the original files can\'t be found, this gives you a logo and every file to use it.' };
    if (offer && !offer.p) offer = null;
    const said = items.some((i) => i.id === 'clear' && i.points < 2);
    const todo = items.filter((i) => i.todo && i.points < 2 && !(i.id === TWIN[weakest.id] && !strong && !none) && !(i.id === 'from' && none) && !(i.id === 'heading' && (said || weakest.id === 'clear')) && !(i.id === 'logo' && unused));
    const week = [...todo.filter((i) => i.web), ...todo.filter((i) => !i.web)].slice(0, 3).map((i) => i.todo);
    const month = [...todo.map((i) => i.todo).filter((x) => !week.includes(x)).slice(0, 2)];
    if (answers.word) month.push(`Ask three customers for one word about ${name}. Don't tell them yours is "${answers.word}".`);
    return {
      asks: none ? ASKS_NEW : ASKS, name, site, head, areas, weakest, strong, first, offer, week, month, word: answers.word || '', wordText: WORD[answers.word] || '', next: NEXT[answers.next] || '',
      date: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }), level: (a) => LEVEL[a.level], cap
    };
  }

  /* ===== PDF ===== */
  const W = 595, H = 842, M = 48, IN = W - 2 * M, SCALE = 3;
  const INK = '#1D1D1F', SOFT = '#6E6E73', PANEL = '#F5F5F7', LINE = '#D2D2D7';
  async function pdf(report, seen, quote) {
    const canvas = document.createElement('canvas'); canvas.width = W * SCALE; canvas.height = H * SCALE;
    const x = canvas.getContext('2d', { alpha: false });
    x.setTransform(SCALE, 0, 0, SCALE, 0, 0); x.textBaseline = 'alphabetic';
    try { await Promise.all(['400 12px Inter', '500 12px Inter'].map((f) => document.fonts.load(f, 'Brand é'))); } catch (err) { /* the device's own font is used */ }
    const done = [];
    let words = [], links = [], open = false, dry = false;
    const finish = async () => {
      if (!open) return;
      const n = done.length + 1;
      if (n > 1) { text('Kasun Ranawake', M, H - 40, { size: 9, color: SOFT }); link('brandsbykasun.com', 'https://brandsbykasun.com/', M + 90, H - 40, 9, SOFT); text(String(n), W - M - 10, H - 40, { size: 9, color: SOFT }); }
      const blob = await new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', 0.93));
      done.push({ jpg: new Uint8Array(await blob.arrayBuffer()), words, links });
      open = false;
    };
    const page = async () => { await finish(); x.fillStyle = '#FFFFFF'; x.fillRect(0, 0, W, H); words = []; links = []; open = true; return M; };
    const font = (size, weight) => { x.font = `${weight || 400} ${size}px Inter, Arial, sans-serif`; if ('letterSpacing' in x) x.letterSpacing = `${size >= 18 ? -0.03 * size : -0.011 * size}px`; };
    const wrap = (str, width) => {
      const lines = [];
      String(str).split('\n').forEach((part) => {
        let line = '';
        part.split(/\s+/).forEach((w) => {
          let word = w;
          if (line && x.measureText(`${line} ${word}`).width > width) { lines.push(line); line = ''; }
          while (x.measureText(word).width > width && word.length > 1) { let k = word.length - 1; while (k > 1 && x.measureText(word.slice(0, k)).width > width) k -= 1; lines.push(word.slice(0, k)); word = word.slice(k); }
          line = line ? `${line} ${word}` : word;
        });
        lines.push(line);
      });
      return lines;
    };
    /* y is the top of the text; the return value is the y under it */
    function text(str, left, top, o = {}) {
      const size = o.size || 11, lh = size * (o.lh || (size >= 18 ? 1.15 : 1.5));
      font(size, o.weight);
      let lines = wrap(str, o.width || IN);
      if (o.max && lines.length > o.max) { lines = lines.slice(0, o.max); lines[o.max - 1] = `${lines[o.max - 1].replace(/[\s.,]+$/, '')}…`; }
      if (!dry) lines.forEach((l, i) => { const base = top + i * lh + (lh - size) / 2 + size * 0.8; x.fillStyle = o.color || INK; x.fillText(l, left, base); words.push({ l, left, base, size, w: x.measureText(l).width }); });
      return top + lines.length * lh;
    }
    const measure = (draw) => { dry = true; const y = draw(0); dry = false; return y; };
    function link(label, url, left, top, size, color) { const y = text(label, left, top, { size, color: color || INK, weight: 500 }); font(size, 500); const w = x.measureText(label).width; if (!dry) { x.fillStyle = color || INK; x.fillRect(left, y - 1, w, 0.6); links.push({ url, box: [left, top, left + w, y] }); } return y; }
    const box = (left, top, w, h, r, fill) => { if (dry) return; x.fillStyle = fill; x.beginPath(); if (x.roundRect) x.roundRect(left, top, w, h, r); else x.rect(left, top, w, h); x.fill(); };
    const bars = (left, top, level) => { [0, 1, 2].forEach((i) => box(left + i * 22, top, 18, 4, 2, i <= level ? INK : LINE)); };
    const fit = (img, left, top, w, h, cover) => {
      const iw = img.naturalWidth || 300, ih = img.naturalHeight || 150, k = cover ? Math.max(w / iw, h / ih) : Math.min(w / iw, h / ih);
      x.save(); x.beginPath(); x.rect(left, top, w, h); x.clip(); x.drawImage(img, left + (w - iw * k) / 2, top + (h - ih * k) / 2, iw * k, ih * k); x.restore();
    };

    /* 1. Cover */
    let y = await page();
    text('Kasun Ranawake', M, M, { size: 12, weight: 500 });
    text('Brand identity report', M, 250, { size: 12, color: SOFT });
    /* Even lines: the narrowest width that keeps the same number of lines, so no word is left alone. */
    font(42, 500); let wide = 470; const rows = wrap(report.head, wide).length; while (wide > 200 && wrap(report.head, wide - 6).length === rows) wide -= 6;
    y = text(report.head, M, 276, { size: 42, weight: 500, width: wide, lh: 1.08 });
    if (report.next) text(report.next, M, y + 24, { size: 13, width: 380 });
    text(`${report.name}${report.site ? `, ${report.site}` : ''}\n${report.date}`, M, H - 116, { size: 11 });
    text(report.site ? 'Made automatically from your answers and your public website.' : 'Made automatically from your answers.', M, H - 66, { size: 9, color: SOFT });

    /* 2. Summary */
    y = await page();
    y = text('Your brand in four areas', M, y, { size: 26, weight: 500 }) + 28;
    report.areas.forEach((a) => {
      y += 14;
      text(a.name, M, y, { size: 15, weight: 500 }); text(a.about, M, y + 24, { size: 9.5, color: SOFT, width: 160 });
      bars(M + 185, y + 9, a.level); text(report.level(a), M + 260, y + 2, { size: 11, weight: 500 });
      y = Math.max(text(a.says, M + 185, y + 24, { size: 11, width: IN - 185 }), y + 42) + 16;
    });
    const firstBox = (top) => {
      let z = text('Fix this first', M + 24, top + 22, { size: 10, color: SOFT });
      z = text(report.first.title, M + 24, z + 2, { size: 20, weight: 500, width: IN - 48 });
      z = text(report.first.self, M + 24, z + 10, { size: 11, width: IN - 48 });
      return text(report.first.hard, M + 24, z + 8, { size: 11, width: IN - 48, color: SOFT }) + 22;
    };
    y += 12;
    const tall = measure(firstBox);
    if (y + tall > H - 70) y = await page();
    box(M, y, IN, tall, 10, PANEL); firstBox(y);

    /* 3. Each area, with the evidence */
    y = await page();
    for (const a of report.areas) {
      const title = (top) => { bars(W - M - 62, top + 13, a.level); return text(a.says, M, text(a.name, M, top, { size: 22, weight: 500 }) + 4, { size: 11, color: SOFT, width: 380 }) + 16; };
      const one = (i) => (top) => {
        text(i.by, M, top + 8, { size: 9.5, color: SOFT, width: 110 });
        let z = text(i.found, M + 125, top + 6, { size: 11, weight: 500, width: IN - 125 });
        z = text(i.why, M + 125, z + 2, { size: 11, width: IN - 125, color: SOFT });
        if (i.todo) z = text(i.todo, M + 125, z + 4, { size: 11, width: IN - 125 });
        return z + 10;
      };
      /* An area that fits on one page stays together. */
      const whole = measure(title) + a.items.reduce((sum, i) => sum + measure(one(i)), 0);
      if (y > M && y + (whole < H - 70 - M ? whole : measure(title) + measure(one(a.items[0]))) > H - 70) y = await page();
      y = title(y);
      for (const i of a.items) { if (y + measure(one(i)) > H - 70) y = await page(); y = one(i)(y); }
      y += 26;
    }

    /* 4. What people see (only with a website) */
    if (seen && (seen.logo || seen.share || seen.icon)) {
      y = await page();
      y = text('How people see you online', M, y, { size: 26, weight: 500 }) + 4;
      y = text(`Taken from ${report.site}.`, M, y, { size: 11, color: SOFT }) + 24;
      const half = (IN - 16) / 2;
      if (seen.logo) {
        const h = 130, two = seen.clear && !seen.mono;
        box(M, y, two ? half : IN, h, 10, PANEL); fit(seen.logo, M + 40, y + 30, (two ? half : IN) - 80, h - 60);
        if (two) { box(M + half + 16, y, half, h, 10, INK); fit(seen.logo, M + half + 56, y + 30, half - 80, h - 60); }
        y += h + 8;
        y = text(two ? 'Your logo on a light and on a dark background' : seen.mono ? 'The shape of your logo, without its colors' : 'Your logo', M, y, { size: 10, color: SOFT }) + 4;
        if (seen.colors && seen.colors.length) { let c = M; seen.colors.forEach((hex) => { box(c, y + 2, 12, 12, 6, hex); text(hex, c + 18, y, { size: 10 }); c += 84; }); y += 20; }
        y += 18;
      }
      const top = y;
      if (seen.share) { box(M, y, half, 210, 10, PANEL); box(M + 16, y + 16, half - 32, 178, 8, '#FFFFFF'); fit(seen.share, M + 16, y + 16, half - 32, 112, true); text(report.site, M + 26, text(seen.title, M + 26, y + 134, { size: 10.5, weight: 500, width: half - 52, max: 2 }) + 2, { size: 9.5, color: SOFT, width: half - 52, max: 1 }); text('Your link when someone shares it', M, y + 218, { size: 10, color: SOFT }); }
      if (seen.icon) { const l = seen.share ? M + half + 16 : M; box(l, top, half, 210, 10, PANEL); const k = /^data:image\/svg/.test(seen.icon.src) ? 72 : Math.max(24, Math.min(72, seen.icon.naturalWidth || 72)); fit(seen.icon, l + (half - k) / 2, top + (210 - k) / 2, k, k); text('Your icon in tabs and on phones', l, top + 218, { size: 10, color: SOFT }); }
    }

    /* 5. The plan */
    y = await page();
    y = text('Your plan', M, y, { size: 26, weight: 500 }) + 24;
    const step = (name, note, list) => (top) => {
      text(name, M, top + 14, { size: 13, weight: 500, width: 130 }); text(note, M, top + 34, { size: 9.5, color: SOFT, width: 120 });
      let z = top + 12;
      list.forEach((t, i) => { text(`${i + 1}`, M + 145, z, { size: 11, color: SOFT }); z = text(t, M + 165, z, { size: 11, width: IN - 165 }) + 8; });
      return Math.max(z, top + 54) + 12;
    };
    for (const s of [step('This week', 'Free, and you can do it yourself', [report.first.self, ...report.week]), report.month.length ? step('This month', 'Takes a little more thought', report.month) : null].filter(Boolean)) { if (y + measure(s) > H - 70) y = await page(); y = s(y); }
    if (report.wordText) {
      const w = (top) => text(report.wordText, M + 24, text(`You want to be called ${report.word}`, M + 24, top + 20, { size: 15, weight: 500, width: IN - 48 }) + 6, { size: 11, width: IN - 48 }) + 20;
      const h = measure(w); if (y + h + 12 > H - 70) y = await page();
      box(M, y + 12, IN, h, 10, PANEL); w(y + 12);
    }

    /* 6. The next step */
    y = await page();
    y = text('A report can\'t see your brand.\nI can.', M, y, { size: 30, weight: 500, width: 430, lh: 1.12 }) + 16;
    y = text('This report knows what you told it. Three questions still need a person:', M, y, { size: 12, width: 430 }) + 10;
    report.asks.forEach((q, i) => { text(String(i + 1), M, y, { size: 12, color: SOFT }); y = text(q, M + 20, y, { size: 12, weight: 500, width: 410 }) + 4; });
    y += 10;
    y = text(`Write to me and I'll look at ${report.name} myself. I'll answer these and tell you the first thing I'd change. It's free, and I usually answer within a day.`, M, y, { size: 12, width: 430 }) + 18;
    const to = `https://brandsbykasun.com/contact/${report.offer ? `?package=${encodeURIComponent(report.offer.p.name)}` : ''}`;
    box(M, y, 150, 38, 9, INK); text('Ask me to look', M + 33, y + 10, { size: 12, weight: 500, color: '#FFFFFF' }); links.push({ url: to, box: [M, y, M + 150, y + 38] });
    y += 70;
    if (report.offer) {
      const p = report.offer.p;
      const o = (top) => {
        let z = text('What I\'d suggest', M + 24, top + 22, { size: 10, color: SOFT });
        z = text(p.name, M + 24, z + 2, { size: 20, weight: 500 });
        z = text(report.offer.why, M + 24, z + 6, { size: 11, width: IN - 48 }) + 12;
        p.includes.forEach((i) => { z = text(i, M + 24, z, { size: 11, width: IN - 48 }) + 3; });
        return text(`From ${p.price}, per project. ${p.time}`, M + 24, z + 10, { size: 12, weight: 500 }) + 22;
      };
      const h = measure(o); box(M, y, IN, h, 10, PANEL); o(y); y += h + 28;
    } else { y = text(report.strong ? 'You don\'t need a new identity right now, and I won\'t try to sell you one.' : 'You don\'t need a new logo for this. Most of it you can fix yourself.', M, y, { size: 13, weight: 500, width: 430 }) + 28; }
    if (quote) {
      const q = (top) => text(`${quote.name}, ${quote.detail}`, M, text(`“${quote.short || quote.quote}”`, M, top, { size: 13, width: 430 }) + 6, { size: 10, color: SOFT });
      if (y + measure(q) < H - 70) q(y);
    }
    await finish();
    return build(done, `${report.name}: brand identity report`);
  }

  /* A small PDF file: each page is one sharp picture with invisible text over it, so words can be searched and copied. */
  function build(pages, title) {
    const enc = new TextEncoder(), parts = [], at = [];
    let size = 0;
    const put = (d) => { const b = typeof d === 'string' ? enc.encode(d) : d; parts.push(b); size += b.length; };
    const hex16 = (s) => `<FEFF${[...String(s)].flatMap((c) => c.split('')).map((c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('').toUpperCase()}>`;
    const obj = (n, body, stream) => { at[n] = size; put(`${n} 0 obj\n${body}\n`); if (stream) { put('stream\n'); put(stream); put('\nendstream\n'); } put('endobj\n'); };
    /* Letters the simple built-in font knows; others become a question mark in the invisible text only. */
    const safe = (s) => [...s.replace(/[’‘]/g, '\'').replace(/[“”]/g, '"').replace(/…/g, '...').replace(/[–—]/g, '-')].map((c) => { const k = c.charCodeAt(0); return k > 255 || c.length > 1 ? '?' : /[()\\]/.test(c) ? `\\${c}` : k > 126 ? `\\${k.toString(8).padStart(3, '0')}` : c; }).join('');
    put('%PDF-1.4\n'); put(new Uint8Array([37, 226, 227, 207, 211, 10]));
    const f = (n) => n.toFixed(2), first = 5, id = (i, k) => first + i * 3 + k;
    obj(1, '<< /Type /Catalog /Pages 2 0 R /Lang (en-US) /ViewerPreferences << /DisplayDocTitle true >> >>');
    obj(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((p, i) => `${id(i, 0)} 0 R`).join(' ')}] >>`);
    obj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    obj(4, `<< /Title ${hex16(title)} /Author ${hex16('Kasun Ranawake')} >>`);
    pages.forEach((p, i) => {
      const notes = p.links.map((l) => `<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect [${f(l.box[0])} ${f(H - l.box[3])} ${f(l.box[2])} ${f(H - l.box[1])}] /A << /S /URI /URI (${safe(l.url)}) >> >>`).join(' ');
      obj(id(i, 0), `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /P ${id(i, 1)} 0 R >> /Font << /F 3 0 R >> >> /Contents ${id(i, 2)} 0 R /Annots [${notes}] >>`);
      obj(id(i, 1), `<< /Type /XObject /Subtype /Image /Width ${W * SCALE} /Height ${H * SCALE} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpg.length} >>`, p.jpg);
      const over = enc.encode(`q ${W} 0 0 ${H} 0 0 cm /P Do Q\nBT 3 Tr\n${p.words.map((w) => `/F ${f(w.size)} Tf 1 0 0 1 ${f(w.left)} ${f(H - w.base)} Tm (${safe(w.l)} ) Tj`).join('\n')}\nET`);
      obj(id(i, 2), `<< /Length ${over.length} >>`, over);
    });
    const count = first + pages.length * 3, start = size;
    put(`xref\n0 ${count}\n0000000000 65535 f \n${Array.from({ length: count - 1 }, (_, n) => `${String(at[n + 1]).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${count} /Root 1 0 R /Info 4 0 R >>\nstartxref\n${start}\n%%EOF`);
    return new Blob(parts, { type: 'application/pdf' });
  }

  window.BrandReport = { asked, write, pdf };
})();
