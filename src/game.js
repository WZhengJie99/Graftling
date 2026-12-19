/* The garden as this page sees it. The server owns the garden: every action is sent there and the reply
   replaces the local copy. Between actions, the shared rules move growth and dew on so the picture stays live. */
(function (G) {
  'use strict';

  const REFRESH_MS = 5 * 60 * 1000;
  let rules = G.rules(1), state = null, offset = 0, key = null, info = { guest: true, keepDays: 7 }, seenVisits = null, seenGifts = null;
  let queue = Promise.resolve(), status = 'loading';
  const listeners = [], statusListeners = [];

  /* the server's clock, so growth matches what the server will compute */
  function now() { return Date.now() + offset; }

  function emit(type, result) { listeners.forEach((fn) => fn(type, result)); }
  function setStatus(s) { status = s; statusListeners.forEach((fn) => fn(s)); }

  /* takes a garden from the server: {state, now, speed, guest?, keepDays?} */
  function receive(out) {
    if (rules.speed !== (out.speed || 1)) rules = G.rules(out.speed);
    state = rules.migrate(out.state);
    offset = out.now - Date.now();
    if (out.guest !== undefined) info = { guest: !!out.guest, keepDays: out.keepDays };
    if (key && seenVisits !== null && state.visits > seenVisits) emit('visit', state.visits - seenVisits);
    if (key && seenVisits !== state.visits) { seenVisits = state.visits; G.store.put('visitsSeen', { id: key.publicId, n: seenVisits }); }
    if (listeners.length) checkGifts();
  }

  /* announces gift seeds not seen before (the page calls it once it's listening, for gifts that came while away) */
  function checkGifts() {
    if (!key || !seenGifts) return;
    const gifts = state.seeds.filter((x) => x.from === 'Gift' && seenGifts.indexOf(x.id) < 0);
    if (!gifts.length) return;
    seenGifts = seenGifts.concat(gifts.map((x) => x.id)).slice(-200);
    G.store.put('giftsSeen', seenGifts);
    emit('gift', gifts.map((x) => x.name));
  }

  /* this browser's garden: its key's garden, or a new guest garden. Resolves {lost} when an old key stopped
     working (a guest garden left for too long). Throws {offline} when the server can't be reached. */
  async function load() {
    key = (await G.store.get('remote')) || null;
    seenGifts = (await G.store.get('giftsSeen')) || [];
    let lost = false;
    if (key) {
      try {
        const seen = await G.store.get('visitsSeen');
        seenVisits = seen && seen.id === key.publicId ? seen.n : null;
        receive(await G.api.call('GET', '/api/me', undefined, key.secret));
        setStatus('saved');
        return { lost: false };
      } catch (e) {
        if (e.status !== 401) throw e;
        lost = true;
      }
    }
    let out;
    try {
      out = await G.api.call('POST', '/api/gardens', { turnstile: G.human ? await G.human.token() : '' });
    } catch (e) {
      if (e.status === 403 && G.human) throw Object.assign(new Error(G.human.FAILED), { human: true, status: 403 });
      throw e;
    }
    key = { publicId: out.publicId, secret: out.secret };
    seenVisits = null;
    await G.store.put('remote', key);
    receive(out);
    setStatus('saved');
    return { lost: lost };
  }

  /* fetches the latest garden (another device's actions, visitors' watering) */
  async function refresh() {
    if (!key) return;
    try { receive(await G.api.call('GET', '/api/me', undefined, key.secret)); setStatus('saved'); emit('refresh'); } catch (e) { if (e.offline) setStatus('offline'); }
  }

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  /* sends one action. Actions run one at a time; a lost reply is retried with the same id, which the server
     recognises, so nothing happens twice. Resolves the action's result, or false. */
  function act(type, args) {
    const run = async () => {
      const aid = G.randomId(8);
      setStatus('saving');
      for (let tries = 0; ; tries++) {
        try {
          const out = await G.api.call('POST', '/api/act', { type: type, args: args || {}, aid: aid }, key.secret);
          receive(out);
          setStatus('saved');
          emit(type, out.result);
          return out.ok ? out.result : false;
        } catch (e) {
          if (e.offline && tries < 2) { await wait(800 * (tries + 1)); continue; }
          setStatus(e.offline ? 'offline' : 'error');
          emit('error', e);
          return false;
        }
      }
    };
    queue = queue.then(run, run);
    return queue;
  }

  const actions = {
    plant: (plot, seed) => act('plant', { plot: plot, seed: seed }),
    water: (plot) => act('water', { plot: plot }),
    pollinate: (a, b) => act('pollinate', { a: a, b: b }),
    dig: (plot) => act('dig', { plot: plot }),
    compost: (plot) => act('compost', { plot: plot }),
    waterAll: () => act('waterAll'),
    buyTray: () => act('buyTray'),
    feature: (plot) => act('feature', { plot: plot }),
    unlock: (spot) => act('unlock', { spot: spot })
  };

  /* someone else's garden (the widget): shown, never changed from here */
  function show(out) { key = null; receive(out); }

  /* switches this browser to another garden (signing in to an account that already has one) */
  async function adopt(newKey, out) {
    key = newKey;
    seenVisits = null;
    await G.store.put('remote', key);
    receive(out);
    emit('replace');
  }

  /* forgets this browser's garden and starts a new guest garden (signing out) */
  async function startOver() {
    await G.store.put('remote', null);
    await load();
    emit('replace');
  }

  function start() {
    setInterval(() => { if (!document.hidden) refresh(); }, REFRESH_MS);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
    window.addEventListener('online', refresh);
  }

  G.game = {
    SPOTS: G.rules.SPOTS,
    get TRAY_SIZES() { return rules.TRAY_SIZES; },
    get MOIST_MS() { return rules.MOIST_MS; },
    get DAY_MS() { return rules.DAY_MS; },
    get RULES() { return rules.RULES; },
    get state() { return state; },
    get key() { return key; },
    get guest() { return info.guest; },
    get keepDays() { return info.keepDays; },
    get status() { return status; },
    now: now, load: load, checkGifts: checkGifts, refresh: refresh, start: start, show: show, adopt: adopt, startOver: startOver, actions: actions,
    advanceAll() { if (state) rules.advanceState(state, now()); },
    ageOf: (p) => rules.ageOf(p, now()),
    isDry: (p) => rules.isDry(p, now()),
    justWatered: (p) => rules.justWatered(p, now()),
    canPollinate: (p) => rules.canPollinate(p, now()),
    isOpen: (i) => rules.isOpen(state, i),
    trayMax: () => rules.trayMax(state),
    trayCost: () => rules.trayCost(state),
    unlockCost: () => rules.unlockCost(state),
    onChange(fn) { listeners.push(fn); },
    onStatus(fn) { statusListeners.push(fn); }
  };
})(globalThis.G = globalThis.G || {});
