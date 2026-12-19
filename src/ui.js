/* The full game page: canvas, plant panel, seed tray, and the help, herbarium, embed and account dialogs. */
(function (G) {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
  let selected = 1, seedPick = -1, pollenFrom = -1, removing = false, hits = [], panelSig = '', trayPage = 0, herbPage = 0;
  const ages = new Map(); /* plant id → last age level seen, for "now Old" messages */
  const C = G.catalogue;
  let R, ACT_HELP, HELP; /* built once the server has said how fast its clock runs */
  const canHover = matchMedia('(hover: hover)').matches;
  const pct = (x) => Math.round(x * 100);
  const hrs = (h) => (h === 1 ? '1 hour' : h + ' hours');
  const days = (d) => (d >= 365 && d % 365 === 0 ? (d === 365 ? 'a year' : d / 365 + ' years') : d + ' days');
  const TRAY_PAGE = 12;

  function buildTexts() {
  R = G.game.RULES;
  /* what each button does, shown under the buttons on hover/focus */
  ACT_HELP = {
    water: 'Keeps it watered for ' + hrs(R.moistHours) + '. Dry plants grow at ' + pct(R.dryRate) + '% speed. Watering a dry plant gives +' + R.waterDew + ' dew. You can water it again after ' + R.waterGapMinutes + ' min.',
    pollinate: 'Cross it with another flowering plant to get a hybrid seed. Both plants then rest ' + R.pollenMinutes + ' min.',
    remove: 'Dig it up as a seed, or compost it for dew.',
    dig: 'Back into your tray as a seed. It regrows exactly the same, but its age starts over.',
    compost: 'Gone for good, for +' + R.compostDew + ' dew.',
    cancel: 'Keep it where it is.',
    plant: 'Plants the picked seed here. It grows on its own, even while you\'re away.',
    unlock: 'Opens this spot for another plant. Each new spot costs more.',
    feature: 'Shows this plant in your website embed instead of the whole garden.',
    waterAll: 'Waters every dry plant at once, with the usual dew bonus for each.'
  };

  HELP = [
    ['Grow', 'Tap a spot to select it, or the grass to step back. Plants grow even while the game is closed, and they never die.'],
    ['Water', 'Keeps a plant watered for ' + hrs(R.moistHours) + '. Dry plants grow at ' + pct(R.dryRate) + '% speed.'],
    ['Flower', 'Grown plants flower. Only flowering plants make dew and can be crossed.'],
    ['Pollinate', 'Select a flowering plant, press Pollinate, then tap another. You get a seed that mixes their traits, sometimes with a mutation.'],
    ['Age', 'Grown plants keep getting bigger and older: ' + R.ages.slice(1).map((a, k) => (k === R.ages.length - 2 ? 'a ' + a.name + ' tree' : a.name) + ' after ' + days(a.days)).join(', ') + '. Each age looks grander and makes more dew.'],
    ['Seeds', 'Pick a seed, then an empty spot. The tray starts at ' + R.trayStart + ' and grows to ' + R.trayBiggest + ' with dew. A white corner marks a mutation.'],
    ['Herbarium', 'Every kind of plant you find is recorded there for good, even after its seeds are planted or gone.'],
    ['Remove', 'Dig up turns a plant back into a seed that regrows the same. Compost removes it for +' + R.compostDew + ' dew.'],
    ['Dew', 'Each flowering plant makes 1 every ' + R.dewMinutes + ' min (' + Math.round(60 / R.dewMinutes) + ' an hour), watered or not, so more flowering plants make more. Older plants make more. Watering a dry plant gives +' + R.waterDew + '. Spend dew on new spots and a bigger seed tray.'],
    ['Account', 'Your garden is kept safe on the Graftling server, never in this browser. Playing as a guest? Guest gardens are deleted after ' + G.game.keepDays + ' days without a visit. Sign in with Google (person button) to keep yours for good and play it on any device.']
  ];
  }

  function fmtLeft(ms) {
    const m = Math.max(1, Math.round(ms / 60000));
    return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + (m % 60) + ' m';
  }

  /* an age in game days (so ?speed affects it too) */
  function fmtAge(ms) {
    const d = Math.floor(ms / G.game.DAY_MS);
    if (d >= 1) return d === 1 ? '1 day' : d + ' days';
    const h = Math.floor(ms / G.game.DAY_MS * 24);
    return h < 1 ? 'new' : h + ' h';
  }

  const chip = (rarity) => '<span class="chip tier-' + rarity + '">' + C.RARITY[rarity].label + '</span>';

  function toast(text) {
    const t = $('toast');
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { t.hidden = true; }, 4000);
  }

  /* ---------- help ---------- */

  function openHelp(topic) {
    const d = $('help');
    $('help-body').innerHTML = '<dl class="help-list">' + HELP.map((h) => '<div data-topic="' + h[0].toLowerCase() + '"><dt>' + h[0] + '</dt><dd>' + esc(h[1]) + '</dd></div>').join('') + '</dl>';
    d.showModal();
    const el = d.querySelector('[data-topic="' + topic + '"]');
    if (el) { el.classList.add('flash'); el.scrollIntoView({ block: 'nearest' }); }
  }

  /* ---------- herbarium ---------- */

  /* every species the game has, plus special ones this garden owns; paged to fit the dialog without scrolling */
  function herbList() {
    const h = G.game.state.herbarium || {};
    const all = C.allSpecies();
    Object.keys(h).forEach((k) => { if (!all.some((s) => s.key === k)) all.push(Object.assign(C.speciesOf(h[k].genome), { key: k })); });
    return all;
  }

  function herbPerPage() {
    const body = $('herb-grid');
    const w = body.clientWidth || 300, h = Math.max(160, window.innerHeight - 220);
    return Math.max(4, Math.floor((w + 8) / 112) * Math.floor((h + 8) / 112));
  }

  function renderHerbarium() {
    const h = G.game.state.herbarium || {}, list = herbList();
    const found = list.filter((s) => h[s.key]).length;
    $('herb-count').textContent = found + ' of ' + list.length + ' found';
    const per = herbPerPage(), pages = Math.max(1, Math.ceil(list.length / per));
    herbPage = Math.min(herbPage, pages - 1);
    const page = list.slice(herbPage * per, herbPage * per + per);
    $('herb-grid').innerHTML = page.map((s, k) => {
      const e = h[s.key];
      return e ? '<div class="herb found"><canvas data-k="' + k + '" width="48" height="48" aria-hidden="true"></canvas><b>' + esc(s.name) + '</b>' + chip(s.rarity) +
        '<span class="dim">' + esc(e.how) + ' · ' + new Date(e.at).toLocaleDateString() + '</span></div>' :
        '<div class="herb"><span class="unknown" aria-hidden="true">?</span><b>Not found yet</b><span class="dim">' + C.RARITY[s.rarity].label + '</span></div>';
    }).join('');
    page.forEach((s, k) => {
      const e = h[s.key], c = $('herb-grid').querySelector('canvas[data-k="' + k + '"]');
      if (e && c) G.render.portrait(c, e.genome, G.hash(1, s.key));
    });
    $('herb-page').textContent = pages > 1 ? 'Page ' + (herbPage + 1) + ' of ' + pages : '';
    $('herb-prev').disabled = herbPage === 0;
    $('herb-next').disabled = herbPage >= pages - 1;
    $('herb-nav').hidden = pages < 2;
  }

  /* ---------- embed ---------- */

  const EMBED_SIZE = { w: 280, h: 300 };

  function fitCode(el) {
    el.style.height = 'auto';
    el.style.height = (el.value ? el.scrollHeight + 2 : 0) + 'px';
  }

  function renderFeature() {
    const s = G.game.state;
    const opts = ['<option value="">The whole garden</option>'].concat(s.plots.map((p, i) => p ? '<option value="' + i + '"' + (s.featured === p.id ? ' selected' : '') + '>' + esc(G.genome.nameOf(p.genome)) + ' (' + esc(G.game.ageOf(p).name) + ')</option>' : '').filter(Boolean));
    $('embed-show').innerHTML = opts.join('');
  }

  async function renderEmbed() {
    renderFeature();
    const url = new URL('widget.html', location.href);
    url.search = url.hash = '';
    const local = location.protocol === 'file:' || /^(localhost|127\.|\[::1\])/.test(location.hostname);
    const code = $('embed-code'), note = $('embed-note'), copy = $('embed-copy');
    const show = (text, msg) => { code.value = text; code.disabled = copy.disabled = !text; note.textContent = msg; fitCode(code); };
    url.searchParams.set('garden', G.game.key.publicId);
    const visits = G.game.state.visits || 0;
    show('<iframe src="' + url.href + '" title="Graftling garden" width="' + EMBED_SIZE.w + '" height="' + EMBED_SIZE.h + '" style="border:0;border-radius:12px"></iframe>',
      local ? 'This copy of the game is on your computer, so the code only works here. Copy it from the game\'s website instead.' :
        G.game.guest && G.account.googleEnabled() ? 'Guest gardens are deleted after ' + G.game.keepDays + ' days without a visit, and the embed with them. Sign in to keep it.' :
        visits ? 'Visitors have watered your garden ' + visits + (visits === 1 ? ' time.' : ' times.') : 'Paste it into your site\'s HTML. What it shows updates by itself.');
  }

  async function copyText(el, note, done) {
    try { await navigator.clipboard.writeText(el.value); } catch (e) { el.select(); document.execCommand('copy'); }
    note.textContent = done;
  }

  /* ---------- account ---------- */

  let pending = null; /* {label, run} waiting for the confirm button */

  function acctNote(text) { $('acct-note').textContent = text; }

  /* shows or hides the confirm buttons; while they show, the rest of the dialog steps aside */
  function confirming(on) {
    $('acct-confirm').hidden = !on;
    $('acct').classList.toggle('asking', on);
  }

  function ask(label, yes, run, danger) {
    pending = run;
    $('acct-yes').textContent = yes;
    $('acct-yes').className = danger ? 'danger solid' : 'primary';
    confirming(true);
    acctNote(label);
  }

  async function confirmPending() {
    const run = pending;
    pending = null;
    confirming(false);
    if (!run) return;
    acctNote('One moment…');
    try { await run(); } catch (e) { acctNote(e.message); }
  }

  function freshStart() { selected = 1; seedPick = pollenFrom = -1; removing = false; ages.clear(); trayPage = 0; }

  async function renderAccount() {
    const google = G.account.googleEnabled(), guest = G.game.guest, who = guest ? null : await G.account.account();
    $('acct-status').textContent = !guest ? 'Signed in' + (who && who.email ? ' as ' + who.email : '') + '. Your garden is kept for good, and opens on any device you sign in on.' :
      google ? 'You\'re playing as a guest. Guest gardens are deleted after ' + G.game.keepDays + ' days without a visit. Sign in to keep yours for good and play it on any device.' :
        'You\'re playing as a guest. Signing in isn\'t switched on yet; until it is, guest gardens are kept.';
    $('acct-signout').hidden = guest;
    $('acct-player').hidden = guest;
    $('acct-pid').textContent = G.game.key.publicId.match(/.{1,4}/g).join('-');
    $('acct-google').hidden = !guest || !google;
    if (guest && google) {
      G.account.googleButton($('acct-google'), onCredential).catch((e) => acctNote(e.message));
    }
  }

  async function onCredential(credential) {
    acctNote('Signing in…');
    try {
      const r = await G.account.signIn(credential);
      if (r.done) { acctNote('Signed in. Your garden is now saved to your account.'); renderAccount(); renderKeepDot(); return; }
      const apply = async () => { await r.switchTo.apply(); freshStart(); $('acct').close(); toast('Signed in. Here\'s your garden.'); renderKeepDot(); };
      ask('Your account already has a garden (' + r.switchTo.plants + (r.switchTo.plants === 1 ? ' plant' : ' plants') + '). Switch to it? This guest garden will be left behind and deleted after ' + G.game.keepDays + ' days.', 'Use my account\'s garden', apply);
    } catch (e) { acctNote(e.message); }
  }

  async function renderKeepDot() {
    $('keep-dot').hidden = !(await G.account.due());
  }

  /* ---------- garden and panels ---------- */

  function drawGarden() {
    G.game.advanceAll();
    hits = G.render.garden($('garden'), G.game.state, selected);
  }

  function waterText(p) {
    return G.game.isDry(p) ? 'Dry · ' + pct(R.dryRate) + '% speed' : 'Watered · ' + fmtLeft(p.moistUntil - G.game.now());
  }

  /* the hint line's resting text: what to do next with this plant */
  function plantTip(p, i, age) {
    if (pollenFrom === i) return 'Now tap another flowering plant to cross it with.';
    if (removing) return G.game.state.seeds.length >= G.game.trayMax() ? 'Your seed tray is full, so there\'s no room to dig it up.' : 'Dig up keeps it as a seed. Compost is for good.';
    if (!G.plant.isFlowering(p)) return 'Once it flowers it makes dew and can be crossed.';
    if (!G.game.canPollinate(p)) return 'Resting after its last cross.';
    if (age.level < 0) return canHover ? 'Flowering: ready to cross. Hover a button to see what it does.' : 'Flowering: ready to cross. Tap ? for what each button does.';
    if (age.next) return age.next.name + ' in ' + fmtAge(age.next.in) + ': bigger, grander, and ' + age.next.dew + '× dew.';
    return 'A ' + age.name + ': as grand as it gets.';
  }

  const hintLine = (tip) => '<p class="hint" id="act-hint" data-rest="' + esc(tip) + '">' + esc(tip) + '</p>';

  function plantPanel(p, i) {
    const g = p.genome, age = G.game.ageOf(p);
    const growing = age.level < 0;
    const done = growing ? pct(Math.min(1, p.growth / G.plant.maxGrowth(g))) : age.next ? pct(age.ms / (age.ms + age.next.in)) : 100;
    const rows = G.genome.describe(g).map((r) => '<div class="gene"><span>' + esc(r[0]) + '</span><span>' + esc(r[1]) + '</span></div>').join('');
    const btn = (act, label, extra) => '<button data-act="' + act + '" aria-describedby="act-hint"' + (extra || '') + '>' + label + '</button>';
    const buttons = removing ?
      btn('dig', 'Dig up', G.game.state.seeds.length >= G.game.trayMax() ? ' disabled' : '') + btn('compost', 'Compost') + btn('cancel', 'Cancel') :
      (G.game.justWatered(p) ? btn('water', 'Just watered', ' class="primary" disabled') : btn('water', 'Water', ' class="primary"')) + btn('pollinate', pollenFrom === i ? 'Cancel' : 'Pollinate', G.game.canPollinate(p) ? '' : ' disabled') + btn('remove', 'Remove…');
    const featured = G.game.state.featured === p.id;
    return '<div class="panel-head"><h2>' + esc(G.genome.nameOf(g)) + '</h2><span class="head-tools">' + chip(C.rarityOf(g)) +
      '<button class="star' + (featured ? ' on' : '') + '" data-act="feature" aria-describedby="act-hint" aria-pressed="' + featured + '" aria-label="Show in your embed" title="' + (featured ? 'Shown in your embed' : 'Show in your embed') + '">' + (featured ? '★' : '☆') + '</button></span></div>' +
      '<div class="panel-row dim stage-line"><span>' + (growing ? age.name + ' · ' + done + '%' : age.name + ' · ' + fmtAge(age.ms)) + '</span><span>' + waterText(p) + '</span></div>' +
      '<div class="bar' + (growing ? '' : ' age') + '"><div style="width:' + done + '%"></div></div>' +
      '<div class="genes">' + rows + '</div>' +
      '<div class="buttons">' + buttons + '</div>' + hintLine(plantTip(p, i, age));
  }

  function emptyPanel() {
    const seed = G.game.state.seeds[seedPick];
    const tip = seed ? ACT_HELP.plant : G.game.state.seeds.length ? 'Pick a seed from the tray to plant here.' : 'No seeds yet: cross two flowering plants, or dig one up.';
    return '<div class="panel-head"><h2>Empty spot</h2></div>' +
      '<p class="dim">' + (seed ? 'Plant ' + esc(seed.name) + ' here?' : 'Nothing growing here.') + '</p>' +
      '<div class="buttons one"><button class="primary" data-act="plant"' + (seed ? '' : ' disabled') + '>Plant seed</button></div>' + hintLine(tip);
  }

  function lockedPanel() {
    const cost = G.game.unlockCost(), dew = G.game.state.dew;
    const tip = dew >= cost ? ACT_HELP.unlock : 'You need ' + (cost - dew).toLocaleString() + ' more dew. Flowering plants make it, older ones faster.';
    return '<div class="panel-head"><h2>Locked spot</h2><span class="dim">' + G.game.state.open.length + ' / ' + R.spots + ' open</span></div>' +
      '<p class="dim">Open it to grow another plant.</p>' +
      '<div class="buttons one"><button class="primary" data-act="unlock" aria-describedby="act-hint"' + (dew >= cost ? '' : ' disabled') + '>Unlock · ' + cost.toLocaleString() + ' dew</button></div>' + hintLine(tip);
  }

  /* nothing selected: the garden at a glance */
  function overviewPanel() {
    const plants = G.game.state.plots.filter(Boolean);
    const dry = plants.filter((p) => G.game.isDry(p)).length, flowering = plants.filter((p) => G.plant.isFlowering(p)).length;
    const tip = 'Tap a plant or an empty spot to see it.';
    return '<div class="panel-head"><h2>Your garden</h2><span class="dim">' + G.game.state.open.length + ' / ' + R.spots + ' spots</span></div>' +
      '<p class="dim">' + plants.length + (plants.length === 1 ? ' plant' : ' plants') + ' · ' + flowering + ' flowering · ' + (dry ? dry + ' thirsty' : 'all watered') + '</p>' +
      '<div class="buttons one"><button class="primary" data-act="waterAll" aria-describedby="act-hint"' + (dry ? '' : ' disabled') + '>' + (dry ? 'Water all ' + dry : 'All watered') + '</button></div>' + hintLine(tip);
  }

  function renderPanel(force) {
    const s = G.game.state, p = s.plots[selected], open = selected >= 0 && G.game.isOpen(selected);
    const age = p && G.game.ageOf(p);
    const dry = selected < 0 ? s.plots.filter((q) => q && G.game.isDry(q)).length : 0;
    const sig = [selected, open, seedPick, pollenFrom, removing, s.seeds.length, s.featured, dry, p && p.id, age && age.name, p && Math.round(p.growth * 20), age && fmtAge(age.ms), p && waterText(p), p && G.game.justWatered(p), p && G.game.canPollinate(p), !open && s.dew >= G.game.unlockCost(), !open && s.dew].join('|');
    if (!force && sig === panelSig) return;
    panelSig = sig;
    $('plant-panel').innerHTML = selected < 0 ? overviewPanel() : !open ? lockedPanel() : p ? plantPanel(p, selected) : emptyPanel();
  }

  /* swaps the hint text only: re-rendering the buttons here would swallow clicks */
  function onHint(e) {
    const hint = $('act-hint');
    if (!hint) return;
    const b = e.type === 'focusout' || e.type === 'mouseout' ? null : e.target.closest('button[data-act]');
    hint.textContent = b && ACT_HELP[b.dataset.act] ? ACT_HELP[b.dataset.act] : hint.dataset.rest;
  }

  function renderTray() {
    const s = G.game.state, max = G.game.trayMax(), pages = Math.max(1, Math.ceil(s.seeds.length / TRAY_PAGE));
    trayPage = Math.min(trayPage, pages - 1);
    $('tray-count').textContent = s.seeds.length + ' / ' + max;
    $('tray').innerHTML = s.seeds.slice(trayPage * TRAY_PAGE, trayPage * TRAY_PAGE + TRAY_PAGE).map((seed, k) => {
      const i = trayPage * TRAY_PAGE + k;
      const f = C.get('flower', seed.genome.flower).c[0], l = C.get('leaf', seed.genome.leaf).c[1];
      const label = esc(seed.name + ' (' + seed.from + ')');
      return '<button class="packet' + (i === seedPick ? ' picked' : '') + '" data-seed="' + i + '" title="' + label + '" aria-label="' + label + '" aria-pressed="' + (i === seedPick) + '">' +
        '<i style="background:' + f + '"></i><i style="background:' + l + '"></i>' + (seed.from === 'Mutated hybrid' ? '<span class="mut"></span>' : '') + '</button>';
    }).join('');
    $('tray-pages').hidden = pages < 2;
    $('tray-prev').disabled = trayPage === 0;
    $('tray-next').disabled = trayPage >= pages - 1;
    $('tray-page').textContent = (trayPage + 1) + '/' + pages;
    const cost = G.game.trayCost();
    $('tray-buy').hidden = cost === undefined;
    if (cost !== undefined) {
      $('tray-buy').textContent = '+' + (G.game.TRAY_SIZES[(s.tray || 0) + 1] - max) + ' · ' + cost.toLocaleString() + ' dew';
      $('tray-buy').disabled = s.dew < cost;
      $('tray-buy').title = s.dew < cost ? 'A bigger seed tray. You need ' + (cost - s.dew).toLocaleString() + ' more dew.' : 'Buy a bigger seed tray';
    }
    const herb = s.herbarium || {};
    $('herb-btn').textContent = 'Herbarium ' + Object.keys(herb).length;
    const picked = s.seeds[seedPick];
    $('tray-note').textContent = picked ? picked.name + ' · ' + picked.from + '. Now pick an empty spot.' :
      s.seeds.length ? 'Pick a seed to plant it.' : 'Empty. Cross two flowering plants to make seeds.';
  }

  /* runs every tick: only text and disabled states, never rebuilt buttons (that would swallow clicks) */
  function renderStats() {
    const s = G.game.state, cost = G.game.trayCost();
    $('dew').textContent = s.dew.toLocaleString();
    if (cost !== undefined) $('tray-buy').disabled = s.dew < cost;
  }

  /* "now Old" messages; the first look at a plant only records its age */
  function checkAges() {
    G.game.state.plots.forEach((p) => {
      if (!p) return;
      const level = G.game.ageOf(p).level, was = ages.get(p.id);
      ages.set(p.id, level);
      if (was !== undefined && level > was && level > 0) toast('Your ' + G.genome.nameOf(p.genome) + ' is now ' + (level === R.ages.length - 1 ? 'a ' : '') + G.game.ageOf(p).name + ': grander, and ' + R.ages[level].dew + '× dew.');
    });
  }

  function renderAll() {
    drawGarden(); checkAges(); renderPanel(true); renderTray(); renderStats();
  }

  async function onPanel(e) {
    const b = e.target.closest('button[data-act]');
    if (!b || b.disabled) return;
    const act = b.dataset.act, a = G.game.actions;
    if (act === 'water') await a.water(selected);
    else if (act === 'plant') { if (await a.plant(selected, seedPick)) seedPick = -1; }
    else if (act === 'pollinate') { pollenFrom = pollenFrom === selected ? -1 : selected; renderPanel(true); }
    else if (act === 'remove' || act === 'cancel') { removing = act === 'remove'; renderPanel(true); }
    else if (act === 'dig') { removing = false; if (await a.dig(selected)) toast('Dug up: it\'s a seed in your tray again.'); else if (!failed()) toast('The seed tray is full.'); }
    else if (act === 'compost') { removing = false; await a.compost(selected); }
    else if (act === 'unlock') { if (await a.unlock(selected)) toast('A new spot is open. Plant something in it!'); }
    else if (act === 'feature') { await a.feature(selected); toast(G.game.state.featured ? 'Your embed now shows this plant.' : 'Your embed shows the whole garden again.'); }
    else if (act === 'waterAll') { const n = await a.waterAll(); if (n) toast('Watered ' + n + (n === 1 ? ' plant.' : ' plants.')); }
  }

  async function choosePlot(i) {
    removing = false;
    if (pollenFrom >= 0 && i !== pollenFrom) {
      const from = pollenFrom;
      pollenFrom = -1;
      const target = i >= 0 && G.game.state.plots[i];
      if (!target) { selected = i; renderAll(); return; }
      if (!G.game.canPollinate(target)) { toast('That plant needs to be flowering, and rested since its last cross.'); renderPanel(true); return; }
      const r = await G.game.actions.pollinate(from, i);
      if (!r) { if (!failed()) toast('The seed tray is full.'); }
      else toast(r.found.length ? 'New trait discovered: glowing petals!' : r.species ? 'New in your herbarium: ' + r.species + '!' : r.mutations.length ? 'A mutated hybrid seed! It\'s in your tray.' : 'A hybrid seed is in your tray.');
    }
    selected = i;
    renderAll();
  }

  function onCanvas(e) {
    const c = $('garden'), r = c.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width * c.width, y = (e.clientY - r.top) / r.height * c.height;
    const inside = (b) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;
    /* spots on the ground win over canopies, so a plant behind a big tree can still be picked */
    for (const key of ['base', 'box']) {
      for (let k = hits.length - 1; k >= 0; k--) if (inside(hits[k][key])) { choosePlot(hits[k].i); return; }
    }
    choosePlot(-1); /* the grass or the sky: step back to the whole garden */
  }

  const failed = () => G.game.status === 'offline' || G.game.status === 'error';
  const statusText = (s) => ({ loading: 'Loading…', saving: 'Saving…', offline: 'Offline', error: 'Something went wrong' })[s] || (G.game.guest ? 'Guest garden' : 'Saved');

  /* covers the game when there's no garden to show (server not set up, or unreachable) */
  function block(title, text, retry) {
    $('blocker-title').textContent = title;
    $('blocker-text').textContent = text;
    $('blocker-retry').hidden = !retry;
    $('blocker').hidden = false;
  }

  /* loads the garden from the server; true once there's one to show */
  async function loadGarden() {
    if (!G.api.enabled) { block('Not set up yet', 'This copy of Graftling has no game server, so there\'s no garden to show.', false); return false; }
    try {
      const r = await G.game.load();
      $('blocker').hidden = true;
      if (r.lost) toast('Your guest garden was removed after ' + G.game.keepDays + ' days away, so here\'s a new one.');
      return true;
    } catch (e) {
      block('Can\'t reach your garden', G.api.tooFast(e) ? 'Too many new gardens were started from your network just now. Wait a minute, then try again.' : e.human ? e.message : e.offline ? 'Check your connection, then try again. Your garden is safe on the server.' : 'The garden server had a problem. Try again in a moment.', true);
      return false;
    }
  }

  function closeOnBackdrop(d) {
    d.addEventListener('click', (e) => {
      /* only the backdrop itself: a button can resize the dialog before this runs */
      const r = d.getBoundingClientRect(), outside = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      if ((outside && e.detail && e.target === d) || e.target.closest('[data-close]')) d.close();
    });
  }

  async function start() {
    $('blocker-retry').addEventListener('click', async () => { $('blocker-retry').disabled = true; if (await loadGarden()) begin(); $('blocker-retry').disabled = false; });
    if (await loadGarden()) begin();
  }

  function begin() {
    buildTexts();
    G.game.onChange((type, n) => {
      if (type === 'error') { toast(G.api.tooFast(n) ? G.api.TOO_FAST : failed() && G.game.status === 'offline' ? 'Couldn\'t reach your garden. Check your connection and try again.' : 'That didn\'t work. Try again in a moment.'); return; }
      if (type === 'replace') freshStart();
      if (type === 'gift') { toast('A gift! ' + n.join(', ') + (n.length === 1 ? ' is' : ' are') + ' in your seed tray.'); return; }
      renderAll();
      renderKeepDot();
      if (type === 'visit') toast(n > 1 ? 'Visitors watered your garden ' + n + ' times.' : 'A visitor watered your garden.');
    });
    G.game.checkGifts();
    $('garden').addEventListener('click', onCanvas);
    $('plant-panel').addEventListener('click', onPanel);
    ['mouseover', 'mouseout', 'focusin', 'focusout'].forEach((t) => $('plant-panel').addEventListener(t, onHint));
    document.querySelectorAll('[data-help]').forEach((b) => b.addEventListener('click', () => openHelp(b.dataset.help)));
    document.querySelectorAll('dialog').forEach(closeOnBackdrop);
    /* herbarium */
    $('herb-btn').addEventListener('click', () => { herbPage = 0; $('herbarium').showModal(); renderHerbarium(); });
    $('herb-prev').addEventListener('click', () => { herbPage--; renderHerbarium(); });
    $('herb-next').addEventListener('click', () => { herbPage++; renderHerbarium(); });
    /* tray */
    $('tray-prev').addEventListener('click', () => { trayPage--; renderTray(); });
    $('tray-next').addEventListener('click', () => { trayPage++; renderTray(); });
    $('tray-buy').addEventListener('click', async () => { if (await G.game.actions.buyTray()) toast('Your seed tray now holds ' + G.game.trayMax() + '.'); });
    $('tray').addEventListener('click', (e) => {
      const b = e.target.closest('[data-seed]');
      if (!b) return;
      const i = Number(b.dataset.seed);
      seedPick = seedPick === i ? -1 : i;
      const s = G.game.state;
      if (seedPick >= 0 && (selected < 0 || s.plots[selected] || !G.game.isOpen(selected))) {
        const free = s.open.find((k) => !s.plots[k]);
        if (free !== undefined) selected = free;
      }
      renderAll();
    });
    /* embed */
    $('embed-btn').addEventListener('click', () => { $('embed').showModal(); renderEmbed(); });
    $('embed-show').addEventListener('change', async (e) => {
      const v = e.target.value;
      await G.game.actions.feature(v === '' ? null : Number(v));
      $('embed-note').textContent = G.game.state.featured ? 'Your embed now shows this plant. The code stays the same.' : 'Your embed shows the whole garden. The code stays the same.';
    });
    $('embed-copy').addEventListener('click', () => copyText($('embed-code'), $('embed-note'), 'Copied. Paste it into your site\'s HTML.'));
    $('embed-code').addEventListener('focus', (e) => e.target.select());
    /* account */
    $('keep-btn').addEventListener('click', () => { pending = null; confirming(false); acctNote(''); $('acct').showModal(); renderAccount(); });
    $('acct-signout').addEventListener('click', () => ask('Sign out on this device? Your garden stays in your account; this device starts a new guest garden.', 'Sign out', async () => {
      await G.account.signOut();
      freshStart(); $('acct').close(); toast('Signed out.');
    }));
    $('acct-delete').addEventListener('click', () => ask('Delete this garden for good? Every plant, seed and herbarium entry will be gone' + (G.game.guest ? '' : ', on every device signed in to your account') + '. This can\'t be undone.', 'Delete for good', async () => {
      await G.account.deleteGarden();
      freshStart(); $('acct').close(); toast('Your garden was deleted. Here\'s a fresh one.');
    }, true));
    $('acct-pid-copy').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText($('acct-pid').textContent); acctNote('Player ID copied.'); } catch (e) { acctNote('Select the Player ID to copy it.'); }
    });
    $('acct-yes').addEventListener('click', confirmPending);
    $('acct-no').addEventListener('click', () => { pending = null; confirming(false); acctNote(''); });
    window.addEventListener('resize', () => {
      fitCode($('embed-code'));
      if ($('herbarium').open) renderHerbarium();
    });
    G.game.onStatus((s) => { $('sync').textContent = statusText(s); });
    $('sync').textContent = statusText(G.game.status);
    G.game.start();
    renderAll();
    renderKeepDot();
    setInterval(() => { if (!document.hidden) { drawGarden(); checkAges(); renderPanel(false); renderStats(); } }, 2000);
  }

  start();
})(globalThis.G = globalThis.G || {});
