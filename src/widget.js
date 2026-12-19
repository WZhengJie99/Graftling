/* The embeddable widget. With ?garden=<publicId> it shows that player's featured plant (or whole garden), which
   visitors can water; without it, your own featured (or most-grown) plant. */
(function (G) {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const publicId = new URLSearchParams(location.search).get('garden');

  function best(plots) {
    return plots.reduce((b, p, i) => (p && (b < 0 || p.growth > plots[b].growth) ? i : b), -1);
  }

  /* the plant the player chose to show, if it's still there */
  function featured(state) { return state.featured ? state.plots.find((p) => p && p.id === state.featured) || null : null; }

  function unavailable(text) {
    $('w-name').textContent = text;
    $('w-stage').textContent = '';
    $('w-water').hidden = true;
  }

  function showOwn() {
    G.game.advanceAll();
    const state = G.game.state, i = best(state.plots), p = featured(state) || (i >= 0 ? state.plots[i] : null);
    $('w-name').textContent = p ? G.genome.nameOf(p.genome) : 'An empty garden';
    $('w-stage').textContent = p ? G.game.ageOf(p).name + (G.game.isDry(p) ? ' · dry' : ' · watered') : 'Nothing planted yet';
    $('w-dew').textContent = 'Dew ' + state.dew.toLocaleString();
    $('w-water').disabled = !p || G.game.justWatered(p);
    G.render.single($('w-canvas'), p);
  }

  /* your own garden, when this browser has one (not on other sites: their iframes get separate storage) */
  async function own() {
    if (!G.api.enabled) return unavailable('Not set up yet');
    if (!(await G.store.get('remote'))) { unavailable('No garden here yet'); $('w-open').textContent = 'Start one ↗'; return; }
    try { await G.game.load(); } catch (e) { return unavailable('Can\'t reach the garden'); }
    const R = G.game.RULES;
    $('w-water').title = 'Keeps your plant watered for ' + R.moistHours + ' hours. Dry plants grow at ' + Math.round(R.dryRate * 100) + '% speed, and never die.';
    G.game.onChange((type) => { if (type === 'error') $('w-sync').textContent = 'Couldn\'t reach the garden'; else showOwn(); });
    G.game.onStatus((s) => { $('w-sync').textContent = s === 'saving' ? 'Saving…' : ''; });
    $('w-water').addEventListener('click', () => {
      const s = G.game.state, f = featured(s), i = f ? s.plots.indexOf(f) : best(s.plots);
      if (i >= 0) G.game.actions.water(i);
    });
    G.game.start();
    showOwn();
    setInterval(() => { if (!document.hidden) showOwn(); }, 5000);
  }

  /* someone else's garden, as the server sends it; watering goes to the server */
  async function visit() {
    let wateredByMe = false;
    document.body.classList.add('visiting');
    $('w-water').textContent = 'Water this garden';
    $('w-open').textContent = 'Play ↗';
    $('w-open').title = 'Grow a garden of your own';
    const draw = () => {
      G.game.advanceAll();
      const s = G.game.state, plants = s.plots.filter(Boolean);
      const dry = plants.filter((p) => G.game.isDry(p)).length;
      const f = featured(s);
      $('w-name').textContent = f ? G.genome.nameOf(f.genome) : 'A Graftling garden';
      $('w-stage').textContent = f ? G.game.ageOf(f).name + ' · ' + G.catalogue.RARITY[G.catalogue.rarityOf(f.genome)].label + (G.game.isDry(f) ? ' · thirsty' : ' · watered') :
        plants.length ? plants.length + (plants.length === 1 ? ' plant' : ' plants') + (dry ? ' · ' + dry + ' thirsty' : ' · all watered') : 'Nothing planted yet';
      $('w-dew').textContent = s.visits ? 'Watered by visitors ' + s.visits + (s.visits === 1 ? ' time' : ' times') : 'Be the first to water it';
      if (!wateredByMe) $('w-water').disabled = !plants.length;
      if (f) G.render.single($('w-canvas'), f); else G.render.garden($('w-canvas'), s, -1);
    };
    if (!G.api.enabled) return unavailable('Garden not available');
    try {
      G.game.show(await G.api.call('GET', '/api/gardens/' + encodeURIComponent(publicId)));
    } catch (e) {
      return unavailable('Garden not available');
    }
    $('w-water').addEventListener('click', async () => {
      $('w-water').disabled = true;
      try {
        const out = await G.api.call('POST', '/api/gardens/' + encodeURIComponent(publicId) + '/water', {});
        G.game.show(out);
        wateredByMe = true;
        $('w-water').textContent = out.watered ? 'Watered. Thank you!' : 'Someone just watered it';
        draw();
      } catch (e) {
        $('w-water').disabled = false;
        $('w-water').textContent = G.api.tooFast(e) ? 'Too many tries. Wait a moment' : 'Couldn\'t water. Try again';
      }
    });
    draw();
    setInterval(() => { if (!document.hidden) draw(); }, 30000);
  }

  if (publicId) visit(); else own();
})(globalThis.G = globalThis.G || {});
