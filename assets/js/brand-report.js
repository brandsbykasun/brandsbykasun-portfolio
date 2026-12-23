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
    { id: 'only', ask: 'What do you do that others don\'t?', write: 'In one short sentence', example: 'We repair what others replace', skip: 'I\'m not sure yet' },
    { id: 'shows', ask: 'Does your logo show what makes you different?', needs: 'logo', options: [['yes', 'Yes'], ['no', 'Not really'], ['other', 'It shows something else'], ['unsure', 'I\'m not sure']] },
    { id: 'word', ask: 'Which word should people use about your brand?', options: [['trustworthy', 'Trustworthy'], ['premium', 'Premium'], ['friendly', 'Friendly'], ['bold', 'Bold'], ['simple', 'Simple'], ['creative', 'Creative']] },
    { id: 'next', ask: 'What\'s next for your business?', options: [['launch', 'We\'re launching'], ['grow', 'We want new customers'], ['price', 'We want to charge more'], ['place', 'We\'re opening another location'], ['change', 'We have a new name or idea'], ['tidy', 'We want everything to match']] }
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
    shows: {
      yes: ['know', 2, 'You say your logo shows what makes you different.', 'Then it works for you, even before anyone reads a word.', 'Show only your logo to three people who don\'t know you, and ask what they think you do.'],
      no: ['know', 0, 'Your logo doesn\'t show what makes you different.', 'People see the logo first, so they miss the best thing about you.', 'Write down the one thing a stranger should understand from your logo.'],
      other: ['know', 0, 'Your logo shows something else than what you do.', 'People believe what they see first, and then you have to correct it.', 'Write down the one thing a stranger should understand from your logo.'],
      unsure: ['know', 1, 'You\'re not sure your logo shows what makes you different.', 'You know your business too well to see it like a stranger.', 'Show only your logo to three people who don\'t know you, and ask what they think you do.']
    },
    clear: {
      yes: ['clear', 2, 'New people understand what you do within seconds.', 'They can decide quickly if you\'re right for them.', 'Use the same sentence on your website and in every profile.'],
      some: ['clear', 1, 'New people understand you after some reading.', 'Some won\'t read that far.', 'Start your website and profiles with one line: what you do, and for whom.'],
      no: ['clear', 0, 'New people often ask what you do.', 'Some people won\'t ask. They\'ll just leave.', 'Finish this line and put it first everywhere: we help (who) to (what).']
    }
  };
  /* Nobody can ask "whoever made it" for the files when they made it themselves. */
  const FILES = {
    self: 'Open the tool you made your logo in and export it as SVG or PDF.',
    template: 'Look where you got the template. The SVG or PDF file is often part of the download.'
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
    place: 'You\'re opening another location. Decide what both should share before the new one gets its own look.',
    change: 'You have a new name or idea. Change everything at the same time, or people will see two businesses.',
    price: 'You want to charge more. People see your brand before they see your price, so the two should match.',
    tidy: 'You want everything to match. That takes clear rules more than a new logo.'
  };
  const ASKS = ['Does your logo suit your business and the people you want to reach?', 'Could it be mistaken for someone else\'s?', 'Does your brand look worth what you charge?'];
  const ASKS_NEW = ['What should people remember about you?', 'What do your competitors already look like?', 'What would make the right people trust you at first sight?'];
  const cap = (x) => x.charAt(0).toUpperCase() + x.slice(1);

  /* answers + website cards (may be empty) = the report, as plain data */
  function write({ name, site, answers: given, cards = [], packages, logo = null }) {
    const items = [], only = String(given.only || '').replace(/["\u201c\u201d]/g, '\'').replace(/[.\s]+$/, '');
    /* A file they added counts more than "I'm not sure": the report never sends them looking for what they just gave. */
    const proof = Boolean(logo && logo.own && logo.vector && given.files !== 'vector'), answers = proof ? { ...given, files: 'vector' } : given;
    Object.entries(SAID).forEach(([id, by]) => {
      const x = answers[id] && by[answers[id]];
      if (id === 'files' && proof) { items.push({ id, area: 'ready', points: 2, weight: 2, found: 'You have an SVG file of your logo.', why: 'It stays sharp on a business card and on a building.', todo: 'Keep it in one shared folder, so nobody copies the logo from your website.', by: 'Your file' }); return; }
      if (id === 'small' && logo && logo.tiny < 8 && answers.small === 'yes') { items.push({ id, area: 'know', points: 1, weight: 2, found: 'You said your logo works at a tiny size.', why: `The full version is only ${logo.tiny} pixels high in a small profile picture.`, todo: 'Use a symbol or one letter in small places, if you don\'t already.', by: 'Your logo' }); return; }
      if (x) items.push({ id, area: x[0], points: x[1], weight: 2, found: x[2], why: x[3], todo: (id === 'files' && x[1] < 2 && FILES[answers.from]) || x[4], by: 'You said' });
    });
    /* What makes them different is theirs to say: it's repeated in their words and never scored. Not knowing it counts a little. */
    if (only) items.push({ id: 'only', area: 'clear', points: 2, weight: 0, found: `What makes you different: "${only}".`, why: 'This is what your brand should show first.', todo: '', by: 'You said' });
    else if (given.only === '') items.push({ id: 'only', area: 'clear', points: 1, weight: 1, found: 'You\'re not sure yet what makes you different.', why: 'A logo can\'t show something nobody has named.', todo: 'Ask three regular customers why they chose you. Write down the words they use.', by: 'You said' });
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
    /* The logo comes before the rules: a page of rules doesn't help a logo that says the wrong thing or isn't theirs alone. */
    const miss = !none && (answers.shows === 'no' || answers.shows === 'other'), borrowed = answers.from === 'template' || (answers.from === 'self' && answers.small === 'no');
    if (miss && answers.cover === 'yes') areas.filter((a) => a.id === 'know' && a.level < 2).forEach((a) => { a.says = 'People know your posts. Your logo doesn\'t show what makes you different.'; });
    const weakest = ((miss || borrowed) && areas.find((a) => a.id === 'know' && a.level < 2)) || [...areas].sort((a, b) => a.level - b.level || a.got - b.got)[0];
    const strong = areas.every((a) => a.level === 2);
    const unused = weakest.id === 'ready' && answers.files === 'vector';   // the files are there, the website doesn't use them
    /* Never argue with their own answer: they said it works, so the first step is where it doesn't show yet. */
    const agreed = miss ? { head: answers.shows === 'other' ? `${name} does one thing. Its logo shows another.` : `${name} is different. Its logo doesn't show it yet.`, title: 'Let your logo show what makes you different', self: `${only ? `You told me: "${only}". ` : ''}Write down the one thing a stranger should understand from your logo. Then show the logo to three people who don't know you, and ask what they see.`, hard: 'The hard part is showing it without explaining it: one simple mark that is true to you and hard to mix up with anyone else.' }
      : weakest.id === 'know' && answers.cover === 'yes' ? { head: `${name} is easy to recognize. Not everywhere yet.`, title: 'Look like yourself everywhere', self: 'Check your profiles, your browser tab and your shared links, and use the same simple mark in all of them.', hard: 'If your logo doesn\'t work that small, it needs a simpler version. Drawing one that still looks like you is the hard part.' }
      : weakest.id === 'clear' && answers.clear === 'yes' ? { head: `People understand ${name}. Its website could say it sooner.`, title: 'Put your one line on the website', self: 'You already know how to explain what you do. Use that sentence as the main heading and the description of your homepage.', hard: 'The hard part is a design that says the same thing before anyone reads it.' } : null;
    const first = strong ? { title: 'Keep it the way it is', self: 'Write down why it works and share that page with everyone who makes something for you.', hard: 'What a check can\'t tell you is whether your design still suits where you\'re going. That needs a person.' }
      : none ? { title: 'Decide what to be known for', self: only ? `You told me: "${only}". Start there. Write down who it's for and why they should care. That's the start of every good logo.` : 'Write down who you\'re for and the one thing they should remember. That\'s the start of every good logo.', hard: 'The hard part is turning that one thing into a mark that\'s simple and yours alone.' } : unused ? { title: 'Put the good logo file on your website', self: 'You have the original files. Send the SVG to whoever runs your website and ask them to use it.', hard: 'If it still looks weak at a small size, the drawing is the problem, not the file.' } : agreed || (weakest.id === 'ready' && FILES[answers.from] ? { ...FIRST.ready, self: `${FILES[answers.from]} Keep everything in one shared folder.` } : FIRST[weakest.id]);
    const head = strong ? `${name} is in good shape. Keep it that way.` : none ? `${name} has a name. It needs a face.` : unused ? `The website doesn't use the best logo ${name} has.` : agreed ? agreed.head : FIRST[weakest.id].head(name, weakest.level);
    /* The package that fits, or none. Honest first: no logo project for someone who only needs a file or a sentence. */
    const same = areas.find((a) => a.id === 'same'), know = areas.find((a) => a.id === 'know');
    const newLogo = none || miss || answers.from === 'template' || know.level === 0 || (answers.from === 'self' && (weakest.id === 'know' || answers.files !== 'vector'));
    let offer = null;
    if (!strong && newLogo && (none || (same && same.level < 2))) offer = { p: packages[1], why: none ? 'You\'re starting from the beginning, so it makes sense to do the logo, colors, fonts and rules together, once.' : 'Your logo and your rules both need attention, so it makes sense to do them together.' };
    else if (!strong && newLogo) offer = { p: packages[0], why: 'Your rules are in place. It\'s the logo that needs attention.' };
    else if (!strong && same && same.level === 0) offer = { p: packages[1], why: 'You don\'t only need a file. You need colors, fonts and rules that belong together.' };
    else if (!strong && answers.files === 'unsure') offer = { p: packages[0], why: 'If the original files can\'t be found, this gives you a logo and every file to use it.' };
    if (offer && !offer.p) offer = null;
    const said = items.some((i) => i.id === 'clear' && i.points < 2);
    const todo = items.filter((i) => i.todo && i.points < 2 && !(i.id === (miss ? 'shows' : TWIN[weakest.id]) && !strong && !none) && !(i.id === 'from' && none) && !(i.id === 'heading' && (said || weakest.id === 'clear')) && !(i.id === 'logo' && unused));
    /* Their brand first, the weakest part at the top. The website comes last, but it stays in the plan. */
    const steps = [...todo.filter((i) => !i.web).sort((a, b) => (b.id === 'only') - (a.id === 'only') || a.points - b.points), ...todo.filter((i) => i.web)], week = steps.slice(0, 3).map((i) => i.todo), later = steps.slice(3);
    const month = [...later.filter((i) => !i.web).slice(0, 2), ...later.filter((i) => i.web).slice(0, 2)].map((i) => i.todo);
    if (answers.word && given.only !== '') month.push(`Ask three customers for one word about ${name}. Don't tell them yours is "${answers.word}".`);
    return {
      asks: (([first, ...rest]) => [only && answers.shows !== 'yes' ? `How could your brand show this at first sight: "${only}"?` : first, ...rest])(none ? ASKS_NEW : ASKS), only, name, site, head, areas, weakest, strong, first, offer, week, month, word: answers.word || '', wordText: WORD[answers.word] || '', next: NEXT[answers.next] || '',
      date: new Date().toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }), level: (a) => LEVEL[a.level], cap
    };
  }

  /* ===== PDF =====
     Real text with the site's font (assets/fonts/report-fonts.json), real shapes, and pictures only for the visitor's own
     logo, icon and share image. Never save a page as a picture: PDF viewers shrink pictures and cut through the letters. */
  const W = 595, H = 842, M = 48, IN = W - 2 * M, END = H - 70;
  const INK = '#1D1D1F', SOFT = '#6E6E73', PANEL = '#F5F5F7', LINE = '#D2D2D7', PAPER = '#FFFFFF';
  const VERSION = (document.currentScript && new URL(document.currentScript.src).search) || '';
  let type = null;
  const loadType = async () => {
    if (type) return type;
    const res = await fetch(`/assets/fonts/report-fonts.json${VERSION}`);
    if (!res.ok) throw new Error('font');
    const f = await res.json(), at = new Map([...f.letters].map((c, i) => [c, i + 1]));
    Object.values(f.fonts).forEach((x) => { x.pairs = {}; Object.entries(x.kern).forEach(([a, by]) => { x.pairs[a] = {}; Object.entries(by).forEach(([v, list]) => { [...list].forEach((b) => { x.pairs[a][b] = Number(v); }); }); }); });
    type = { ...f, at };
    return type;
  };
  /* The drawing tools and the finished file. The brand check and the owner's panel (studies and proposals) both use it. */
  async function paper(title, draw) {
    const { fonts, at } = await loadType();
    const n2 = (n) => String(Math.round(n * 100) / 100), rgb = (hex) => [1, 3, 5].map((i) => n2(parseInt(hex.slice(i, i + 2), 16) / 255)).join(' ');
    const pages = [], pictures = [];
    let ops = [], links = [], dry = false, open = false;
    const put = (x) => { if (!dry) ops.push(x); };
    const finish = () => {
      if (!open) return;
      if (pages.length) { text('Kasun Ranawake', M, H - 40, { size: 9, color: SOFT }); link('brandsbykasun.com', 'https://brandsbykasun.com/', M + 90, H - 40, 9, SOFT); text(String(pages.length + 1), W - M - 10, H - 40, { size: 9, color: SOFT }); }
      pages.push({ ops, links }); open = false;
    };
    const page = () => { finish(); ops = []; links = []; open = true; return M; };

    /* ----- Text ----- */
    const face = (size, weight) => (size >= 18 ? 'd' : weight === 500 ? 'm' : 'r');
    const gap = (size) => (size >= 18 ? -0.03 : -0.011) * size;
    const clean = (s) => String(s).normalize('NFC').replace(/[\u2010\u2011]/g, '-').replace(/[\u200B-\u200F\uFE0F]/g, '');
    const known = (s) => [...s].every((c) => at.has(c));
    /* Letters the font doesn't have (Arabic, Chinese and so on) are drawn with the visitor's own fonts. */
    const pen = document.createElement('canvas').getContext('2d'), penFont = (size, weight) => `${weight || 400} ${size}px Inter, Arial, sans-serif`;
    const long = (s, size, weight) => {
      if (!known(s)) { pen.font = penFont(size, weight); return pen.measureText(s).width; }
      const f = fonts[face(size, weight)], list = [...s];
      return list.reduce((sum, c, i) => sum + (f.widths[at.get(c)] + ((f.pairs[c] || {})[list[i + 1]] || 0)) * size / 1000 + gap(size), 0);
    };
    const wrap = (str, width, size, weight) => {
      const lines = [];
      clean(str).split('\n').forEach((part) => {
        let line = '';
        part.split(/\s+/).forEach((w) => {
          let word = w;
          if (line && long(`${line} ${word}`, size, weight) > width) { lines.push(line); line = ''; }
          while (word.length > 1 && long(word, size, weight) > width) { let k = word.length - 1; while (k > 1 && long(word.slice(0, k), size, weight) > width) k -= 1; lines.push(word.slice(0, k)); word = word.slice(k); }
          line = line ? `${line} ${word}` : word;
        });
        lines.push(line);
      });
      return lines;
    };
    const drawLine = (s, left, base, size, weight, color) => {
      if (dry || !s) return;
      if (!known(s)) {
        const k = 4, c = document.createElement('canvas'), w = long(s, size, weight) + 4, h = size * 1.6; c.width = Math.ceil(w * k); c.height = Math.ceil(h * k);
        const x = c.getContext('2d'); x.scale(k, k); x.font = penFont(size, weight); x.fillStyle = color; x.fillText(s, 0, size * 1.15);
        put(`/Span << /ActualText ${hex16(s)} >> BDC`); place(add(c), left, base - size * 1.15, c.width / k, c.height / k); put('EMC');
        return;
      }
      const f = face(size, weight), list = [...s];
      let run = '<';
      list.forEach((c, i) => { run += at.get(c).toString(16).padStart(4, '0'); const v = (fonts[f].pairs[c] || {})[list[i + 1]]; if (v) run += `> ${-v} <`; });
      put(`BT ${rgb(color)} rg /${f} ${n2(size)} Tf ${(gap(size)).toFixed(3)} Tc ${n2(left)} ${n2(H - base)} Td [${run}>] TJ ET`);
    };
    /* y is the top of the text; the return value is the y under it */
    function text(str, left, top, o = {}) {
      const size = o.size || 11, lh = size * (o.lh || (size >= 18 ? 1.15 : 1.5));
      let lines = wrap(str, o.width || IN, size, o.weight);
      if (o.max && lines.length > o.max) { lines = lines.slice(0, o.max); lines[o.max - 1] = `${lines[o.max - 1].replace(/[\s.,]+$/, '')}…`; }
      lines.forEach((l, i) => drawLine(l, left, top + i * lh + (lh - size) / 2 + size * 0.8, size, o.weight, o.color || INK));
      return top + lines.length * lh;
    }
    const measure = (draw) => { dry = true; const y = draw(0); dry = false; return y; };
    function link(label, url, left, top, size, color) { const y = text(label, left, top, { size, color, weight: 500 }), w = long(label, size, 500); if (!dry) { put(`${rgb(color)} rg ${n2(left)} ${n2(H - y)} ${n2(w)} 0.6 re f`); links.push({ url, box: [left, top, left + w, y] }); } return y; }

    /* ----- Shapes and pictures ----- */
    const round = (left, top, w, h, r) => {
      const c = 0.5523 * r, x0 = left, x1 = left + w, y1 = H - top, y0 = y1 - h, p = (...n) => n.map(n2).join(' ');
      return `${p(x0 + r, y0)} m ${p(x1 - r, y0)} l ${p(x1 - r + c, y0, x1, y0 + r - c, x1, y0 + r)} c ${p(x1, y1 - r)} l ${p(x1, y1 - r + c, x1 - r + c, y1, x1 - r, y1)} c ${p(x0 + r, y1)} l ${p(x0 + r - c, y1, x0, y1 - r + c, x0, y1 - r)} c ${p(x0, y0 + r)} l ${p(x0, y0 + r - c, x0 + r - c, y0, x0 + r, y0)} c h`;
    };
    const box = (left, top, w, h, r, fill) => put(`${rgb(fill)} rg ${round(left, top, w, h, r)} f`);
    const bars = (left, top, level) => { [0, 1, 2].forEach((i) => box(left + i * 22, top, 18, 4, 2, i <= level ? INK : LINE)); };
    function add(canvas) { const old = pictures.indexOf(canvas); return old >= 0 ? old : pictures.push(canvas) - 1; }
    function place(i, left, top, w, h) { put(`q ${n2(w)} 0 0 ${n2(h)} ${n2(left)} ${n2(H - top - h)} cm /P${i} Do Q`); }
    /* Whole picture inside the space given. */
    const fit = (canvas, left, top, w, h, side) => { const k = Math.min(w / canvas.width, h / canvas.height), dw = canvas.width * k, dh = canvas.height * k; if (!dry) place(add(canvas), side ? left : left + (w - dw) / 2, top + (h - dh) / 2, dw, dh); };
    const flat = (img, w, h, whole) => {   // a picture that fills the space (or fits in it, whole), at three times its size
      const c = document.createElement('canvas'); c.width = Math.round(w * 3); c.height = Math.round(h * 3);
      const iw = img.naturalWidth || 300, ih = img.naturalHeight || 150, k = Math[whole ? 'min' : 'max'](c.width / iw, c.height / ih), x = c.getContext('2d');
      x.imageSmoothingQuality = 'high'; x.drawImage(img, (c.width - iw * k) / 2, (c.height - ih * k) / 2, iw * k, ih * k);
      return c;
    };
    const cut = (left, top, w, h, r, draw) => { put(`q ${round(left, top, w, h, r)} W n`); draw(); put('Q'); };

    const mark = (url, area) => links.push({ url, box: area });
    draw({ page, text, measure, link, mark, box, bars, fit, flat, cut, place, add, long, wrap, W, H, M, IN, END, INK, SOFT, PANEL, LINE, PAPER });
    finish();
    return build(pages, pictures, title);
  }

  const pdf = (report, seen = {}, quote = null) => paper(`${report.name}: brand identity report`, ({ page, text, measure, link, mark, box, bars, fit, flat, cut, place, add, long, wrap }) => {
    /* 1. Cover */
    const logo = seen.logo, ground = logo && logo.dark ? INK : PANEL;
    let y = page();
    text('Kasun Ranawake', M, M, { size: 12, weight: 500 });
    if (logo) { box(M, 100, IN, 230, 12, ground); fit(logo.art, M + 110, 145, IN - 220, 140); }
    const start = logo ? 372 : 250;
    text('Brand identity report', M, start, { size: 12, color: SOFT });
    /* Even lines: the narrowest width that keeps the same number of lines, so no word is left alone. */
    const big = logo ? 38 : 42; let wide = 470; const rows = wrap(report.head, wide, big, 500).length; while (wide > 200 && wrap(report.head, wide - 6, big, 500).length === rows) wide -= 6;
    y = text(report.head, M, start + 26, { size: big, weight: 500, width: wide, lh: 1.08 });
    if (report.next) text(report.next, M, y + 20, { size: 13, width: 380 });
    text(`${report.name}${report.site ? `, ${report.site}` : ''}\n${report.date}`, M, H - 116, { size: 11 });
    text(`Made automatically from your answers${report.site && logo && logo.own ? ', your logo and your public website' : report.site ? ' and your public website' : logo ? ' and your logo' : ''}.`, M, H - 66, { size: 9, color: SOFT });

    /* 2. Summary */
    y = page();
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
    if (y + tall > END) y = page();
    box(M, y, IN, tall, 10, PANEL); firstBox(y);

    /* 3. The logo in real places */
    if (logo) {
      y = page();
      y = text('Your logo in real places', M, y, { size: 26, weight: 500 }) + 4;
      y = text(logo.own ? 'Made from the logo file you added.' : `Made from the logo on ${report.site}.`, M, y, { size: 11, color: SOFT }) + 20;
      const half = (IN - 16) / 2, right = M + half + 16, paper = logo.dark ? INK : PAPER, says = (title, words, left, top, width) => text(words, left, text(title, left, top, { size: 11, weight: 500, width }) + 1, { size: 10, color: SOFT, width });
      const two = !logo.mono;
      box(M, y, two ? half : IN, 130, 10, PANEL); box(M + 12, y + 12, (two ? half : IN) - 24, 106, 6, PAPER); fit(logo.art, M + 46, y + 36, (two ? half : IN) - 92, 58);
      if (two) { box(right, y, half, 130, 10, INK); fit(logo.art, right + 46, y + 36, half - 92, 58); }
      y = says(two ? 'On white and on black' : 'The shape of your logo', logo.says.ground, M, y + 138, IN);
      if (logo.colors.length) { let c = M; y += 6; logo.colors.forEach((hex) => { box(c, y + 1.5, 12, 12, 6, LINE); box(c + 0.5, y + 2, 11, 11, 5.5, hex); text(hex, c + 18, y, { size: 10 }); c += 84; }); y += 16; }
      y += 22;
      box(M, y, half, 150, 10, PANEL); let c = M + 24; [96, 40, 24].forEach((d) => { const t = y + 123 - d; box(c, t, d, d, d / 2, paper); const k = d * (logo.art.width / logo.art.height > 1.6 ? 0.72 : 0.6); fit(logo.art, c + (d - k) / 2, t + (d - k) / 2, k, k); c += d + 16; });
      box(right, y, half, 150, 10, PANEL); box(right + 32, y + 24, 178, 102, 4, paper); fit(logo.art, right + 48, y + 40, 84, 34, true); [58, 40].forEach((w, i) => box(right + 48, y + 100 + i * 7, w, 2.5, 1.2, logo.dark ? SOFT : LINE));
      y = Math.max(says('Profile picture', logo.says.small, M, y + 158, half - 8), says('Business card', logo.says.file, right, y + 158, half - 8)) + 22;
      if (y + 140 < END) {
        box(M, y, IN, 104, 10, ground); const most = Math.min(180, 62 * logo.art.width / logo.art.height), s = [1, 0.62, 0.36, 0.2, 0.1].map((k) => most * k), total = s.reduce((a, b) => a + b, 0), space = (IN - 48 - total) / (s.length - 1); let l = M + 24;
        s.forEach((w) => { fit(logo.art, l, y + 21, w, 62); l += w + space; });
        says('From large to tiny', 'Look at this page from a normal distance. The first size you can\'t recognize is where you need a simpler version.', M, y + 112, IN);
      }
    }

    /* 4. What people see (only with a website) */
    if (report.site && (seen.share || seen.icon)) {
      const need = 320; if (!logo || y + need > END) y = page();
      y = text('How people see you online', M, y, { size: 26, weight: 500 }) + 4;
      y = text(`Taken from ${report.site}.`, M, y, { size: 11, color: SOFT }) + 20;
      const half = (IN - 16) / 2, top = y;
      if (seen.share) {
        box(M, y, half, 210, 10, PANEL);
        cut(M + 16, y + 16, half - 32, 178, 8, () => { box(M + 16, y + 16, half - 32, 178, 0, PAPER); place(add(flat(seen.share, half - 32, 112)), M + 16, y + 16, half - 32, 112); });
        text(report.site, M + 26, text(seen.title, M + 26, y + 134, { size: 10.5, weight: 500, width: half - 52, max: 2 }) + 2, { size: 9.5, color: SOFT, width: half - 52, max: 1 }); text('Your link when someone shares it', M, y + 218, { size: 10, color: SOFT });
      }
      if (seen.icon) {
        const l = seen.share ? M + half + 16 : M, k = /^data:image\/svg/.test(seen.icon.src) ? 72 : Math.max(24, Math.min(72, seen.icon.naturalWidth || 72));
        box(l, top, half, 210, 10, PANEL); cut(l + (half - k) / 2, top + (210 - k) / 2, k, k, k * 0.2, () => place(add(flat(seen.icon, k, k, true)), l + (half - k) / 2, top + (210 - k) / 2, k, k)); text('Your icon in tabs and on phones', l, top + 218, { size: 10, color: SOFT });
      }
    }

    /* 5. Each area, with the evidence. The pages fill up; nothing starts at the bottom of a page */
    if (!(report.site && (seen.share || seen.icon))) y = page(); else y += 268;
    report.areas.forEach((a) => {
      const title = (top) => { bars(W - M - 62, top + 13, a.level); return text(a.says, M, text(a.name, M, top, { size: 22, weight: 500 }) + 4, { size: 11, color: SOFT, width: 380 }) + 16; };
      const one = (i) => (top) => {
        text(i.by, M, top + 8, { size: 9.5, color: SOFT, width: 110 });
        let z = text(i.found, M + 125, top + 6, { size: 11, weight: 500, width: IN - 125 });
        z = text(i.why, M + 125, z + 2, { size: 11, width: IN - 125, color: SOFT });
        if (i.todo) z = text(i.todo, M + 125, z + 4, { size: 11, width: IN - 125 });
        return z + 10;
      };
      /* A short area stays together. A long one may continue on the next page, never with only its title. */
      const whole = measure(title) + a.items.reduce((sum, i) => sum + measure(one(i)), 0);
      if (y > M && y + (whole < 250 ? whole : measure(title) + a.items.slice(0, 2).reduce((sum, i) => sum + measure(one(i)), 0)) > END) y = page();
      y = title(y);
      a.items.forEach((i) => { if (y + measure(one(i)) > END) y = page(); y = one(i)(y); });
      y += 26;
    });

    /* 6. The plan: on the same page when there's space for the first week */
    const step = (name, note, list) => (top) => {
      text(name, M, top + 14, { size: 13, weight: 500, width: 130 }); text(note, M, top + 34, { size: 9.5, color: SOFT, width: 120 });
      let z = top + 12;
      list.forEach((t, i) => { text(`${i + 1}`, M + 145, z, { size: 11, color: SOFT }); z = text(t, M + 165, z, { size: 11, width: IN - 165 }) + 8; });
      return Math.max(z, top + 54) + 12;
    };
    const word = (top) => text(report.wordText, M + 24, text(`You want to be called ${report.word}`, M + 24, top + 20, { size: 15, weight: 500, width: IN - 48 }) + 6, { size: 11, width: IN - 48 }) + 20;
    const steps = [step('This week', 'Free, and you can do it yourself', [report.first.self, ...report.week]), report.month.length ? step('This month', 'Takes a little more thought', report.month) : null].filter(Boolean);
    y = y + 84 + measure(steps[0]) > END ? page() : y + 24;
    y = text('Your plan', M, y, { size: 26, weight: 500 }) + 24;
    steps.forEach((s) => { if (y + measure(s) > END) y = page(); y = s(y); });
    if (report.wordText) { const h = measure(word); if (y + h + 12 > END) y = page(); box(M, y + 12, IN, h, 10, PANEL); word(y + 12); }

    /* 7. The next step */
    y = page();
    y = text('A report can\'t see your brand.\nI can.', M, y, { size: 30, weight: 500, width: 430, lh: 1.12 }) + 16;
    y = text('This report knows what you told it. Three questions still need a person:', M, y, { size: 12, width: 430 }) + 10;
    report.asks.forEach((q, i) => { text(String(i + 1), M, y, { size: 12, color: SOFT }); y = text(q, M + 20, y, { size: 12, weight: 500, width: 410 }) + 4; });
    y += 10;
    y = text(`Write to me and I'll look at ${report.name} myself. I'll answer these and tell you the first thing I'd change. It's free, and I usually answer within a day.`, M, y, { size: 12, width: 430 }) + 18;
    const to = `https://brandsbykasun.com/contact/${report.offer ? `?package=${encodeURIComponent(report.offer.p.name)}` : ''}`;
    box(M, y, 150, 38, 9, INK); text('Ask me to look', M + (150 - long('Ask me to look', 12, 500)) / 2, y + 10, { size: 12, weight: 500, color: PAPER }); mark(to, [M, y, M + 150, y + 38]);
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
      if (y + measure(q) < END) q(y);
    }
  });

  const hex16 = (s) => `<FEFF${Array.from({ length: String(s).length }, (_, i) => String(s).charCodeAt(i).toString(16).padStart(4, '0')).join('').toUpperCase()}>`;
  const small = async (bytes) => {
    if (typeof CompressionStream === 'undefined') return [bytes, ''];
    return [new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer()), '/Filter /FlateDecode '];
  };
  /* The file itself: pages, the three fonts, and each picture once, however often it's shown. */
  async function build(pages, pictures, title) {
    const enc = new TextEncoder(), parts = [], at = [0];
    let size = 0, count = 0;
    const put = (d) => { const b = typeof d === 'string' ? enc.encode(d) : d; parts.push(b); size += b.length; };
    const id = () => { count += 1; return count; };
    const obj = (n, body) => { at[n] = size; put(`${n} 0 obj\n${body}\nendobj\n`); return n; };
    const stream = async (dict, bytes, n = id()) => { const [d, how] = await small(typeof bytes === 'string' ? enc.encode(bytes) : bytes); at[n] = size; put(`${n} 0 obj\n<< ${dict}${how}/Length ${d.length} >>\nstream\n`); put(d); put('\nendstream\nendobj\n'); return n; };
    put('%PDF-1.5\n'); put(new Uint8Array([37, 226, 227, 207, 211, 10]));
    const root = id(), tree = id(), info = id(), f2 = (n) => n.toFixed(2);
    const letters = [...type.letters], chunks = []; for (let i = 0; i < letters.length; i += 100) chunks.push(letters.slice(i, i + 100).map((c, k) => `<${(i + k + 1).toString(16).padStart(4, '0')}> <${c.charCodeAt(0).toString(16).padStart(4, '0')}>`));
    const map = await stream('', `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${chunks.map((c) => `${c.length} beginbfchar\n${c.join('\n')}\nendbfchar`).join('\n')}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`);
    const names = [];
    for (const [k, base] of [['r', 'KBRAND+Inter-Regular'], ['m', 'KBRAND+Inter-Medium'], ['d', 'KBRAND+InterDisplay-Medium']]) {
      const f = type.fonts[k], raw = Uint8Array.from(atob(f.file), (c) => c.charCodeAt(0));
      const file = await stream(`/Length1 ${raw.length} `, raw);
      const about = obj(id(), `<< /Type /FontDescriptor /FontName /${base} /Flags 32 /FontBBox [${f.box.join(' ')}] /ItalicAngle 0 /Ascent ${type.up} /Descent ${type.down} /CapHeight 727 /StemV ${k === 'r' ? 80 : 100} /FontFile2 ${file} 0 R >>`);
      const cid = obj(id(), `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${base} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${about} 0 R /CIDToGIDMap /Identity /DW 500 /W [0 [${f.widths.join(' ')}]] >>`);
      names.push(`/${k} ${obj(id(), `<< /Type /Font /Subtype /Type0 /BaseFont /${base} /Encoding /Identity-H /DescendantFonts [${cid} 0 R] /ToUnicode ${map} 0 R >>`)} 0 R`);
    }
    const shown = [];
    for (const [i, c] of pictures.entries()) {
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, n = c.width * c.height, color = new Uint8Array(n * 3), clear = new Uint8Array(n);
      let see = false;
      for (let p = 0; p < n; p += 1) { color[p * 3] = d[p * 4]; color[p * 3 + 1] = d[p * 4 + 1]; color[p * 3 + 2] = d[p * 4 + 2]; clear[p] = d[p * 4 + 3]; if (clear[p] < 255) see = true; }
      const dict = `/Type /XObject /Subtype /Image /Width ${c.width} /Height ${c.height} /BitsPerComponent 8 `;
      const mask = see ? await stream(`${dict}/ColorSpace /DeviceGray `, clear) : 0;
      if (!see) { const jpg = new Uint8Array(await (await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.92))).arrayBuffer()), at2 = id(); at[at2] = size; put(`${at2} 0 obj\n<< ${dict}/ColorSpace /DeviceRGB /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`); put(jpg); put('\nendstream\nendobj\n'); shown.push(`/P${i} ${at2} 0 R`); }
      else shown.push(`/P${i} ${await stream(`${dict}/Interpolate true /ColorSpace /DeviceRGB /SMask ${mask} 0 R `, color)} 0 R`);
    }
    const kids = [];
    for (const p of pages) {
      const body = await stream('', p.ops.join('\n'));
      const notes = p.links.map((l) => `<< /Type /Annot /Subtype /Link /Border [0 0 0] /Rect [${f2(l.box[0])} ${f2(H - l.box[3])} ${f2(l.box[2])} ${f2(H - l.box[1])}] /A << /S /URI /URI (${l.url.replace(/[()\\]/g, '\\$&')}) >> >>`).join(' ');
      kids.push(`${obj(id(), `<< /Type /Page /Parent ${tree} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << ${names.join(' ')} >> /XObject << ${shown.join(' ')} >> >> /Contents ${body} 0 R /Annots [${notes}] >>`)} 0 R`);
    }
    obj(root, `<< /Type /Catalog /Pages ${tree} 0 R /Lang (en-US) /ViewerPreferences << /DisplayDocTitle true >> >>`);
    obj(tree, `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] >>`);
    obj(info, `<< /Title ${hex16(title)} /Author ${hex16('Kasun Ranawake')} >>`);
    const start = size;
    put(`xref\n0 ${count + 1}\n0000000000 65535 f \n${Array.from({ length: count }, (_, n) => `${String(at[n + 1]).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${count + 1} /Root ${root} 0 R /Info ${info} 0 R >>\nstartxref\n${start}\n%%EOF`);
    return new Blob(parts, { type: 'application/pdf' });
  }
  window.BrandReport = { asked, write, pdf, paper };
})();
