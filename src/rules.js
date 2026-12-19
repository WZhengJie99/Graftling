/* The game's rules, shared by the server (the only place a garden changes) and the browser (which runs the
   same maths to show growth and dew between actions). Pure: the clock and the save live elsewhere. */
(function (G) {
  'use strict';

  /* speed: dev only (the server's SPEED var), runs time faster */
  function make(speed) {
    speed = Math.max(1, Number(speed) || 1);
    const MIN = 60 * 1000 / speed;
    const DAY = 1440 * MIN;
    const YEAR = 365 * DAY;
    const STAGE_MS = 20 * MIN;       /* one growth stage while watered: a starter flowers in about 2 h */
    const MOIST_MS = 240 * MIN;      /* how long one watering lasts */
    const DRY_RATE = 0.25;           /* growth speed while dry: slower, never dead */
    const DEW_MS = 5 * MIN;          /* a flowering plant makes 1 dew this often (times its age's dew rate) */
    const POLLEN_MS = 30 * MIN;      /* a plant can be used for pollinating once this often */
    const TRAY_SIZES = [12, 18, 24, 36, 48]; /* the seed tray grows with dew */
    const TRAY_COST = [250, 600, 1200, 2500];  /* dew for the 2nd, 3rd, … size */
    const WATER_DEW = 3;             /* bonus for watering a dry plant */
    const WATER_GAP_MS = 1 * MIN;    /* a plant can't be watered again this soon (each watering is a save) */
    const COMPOST_DEW = 5;
    /* ages after a plant is fully grown: more detail and more dew. The last one is named after its shape ("World tree"). */
    const AGES = [
      { name: 'Mature', at: 0, dew: 1 },
      { name: 'Old', at: 30 * DAY, dew: 1.5 },
      { name: 'Ancient', at: 180 * DAY, dew: 2 },
      { name: 'World', at: YEAR, dew: 3 }
    ];
    const SIZE_MAX = 2.5; /* a grown plant keeps getting bigger, fast at first, up to this × its first size after a year */
    const SPOTS = make.SPOTS;
    const START_SPOTS = 3;
    const UNLOCK_COST = [150, 300, 600, 1000, 1600, 2500]; /* dew for the 4th, 5th, … spot */

    function newPlant(genome, seed, at, gen) {
      return { id: G.randomId(6), gen: gen || G.plant.GEN_VERSION, genome: genome, seed: seed, plantedAt: at, growth: 0.05, updatedAt: at, moistUntil: at + MOIST_MS, dewCarry: 0, pollinatedAt: 0, maturedAt: 0 };
    }

    function newGarden(at) {
      const s = { v: 4, id: G.randomId(8), createdAt: at, dew: 0, plots: SPOTS.map(() => null), open: [0, 1, 2], seeds: [], found: {}, visits: 0, herbarium: {}, tray: 0, featured: null };
      G.genome.STARTERS.forEach((st) => s.seeds.push({ id: G.randomId(6), name: st.name, genome: Object.assign({}, st.genome), from: 'Starter' }));
      s.seeds.forEach((seed) => discover(s, seed.genome, 'Starter', at));
      const first = s.seeds.shift();
      s.plots[1] = newPlant(first.genome, G.randomSeed(), at);
      return s;
    }

    /* records a species in the herbarium the first time the garden has one. Returns its entry when new. */
    function discover(s, genome, how, at) {
      const sp = G.catalogue.speciesOf(genome);
      if (s.herbarium[sp.key]) return null;
      s.herbarium[sp.key] = { at: at, how: how, name: sp.name, genome: Object.assign({}, genome) };
      return s.herbarium[sp.key];
    }

    /* brings a garden saved by an older version up to the current shape */
    function migrate(s) {
      if (!s.v || s.v < 2) {
        s.plots = SPOTS.map((_, i) => s.plots[i] || null);
        s.open = [0, 1, 2];
        s.visits = s.visits || 0;
        s.v = 2;
      }
      if (s.v < 3) {
        s.seeds = s.seeds || [];
        s.plots.forEach((p) => { if (p) G.catalogue.upgradeGenome(p.genome); });
        s.seeds.forEach((seed) => G.catalogue.upgradeGenome(seed.genome));
        s.v = 3;
      }
      if (s.v < 4) {
        s.herbarium = s.herbarium || {};
        s.tray = s.tray || 0;
        s.featured = s.featured || null;
        const at = s.createdAt || 0;
        s.plots.forEach((p) => { if (p) discover(s, p.genome, 'Grown', p.plantedAt || at); });
        s.seeds.forEach((seed) => discover(s, seed.genome, seed.from || 'Seed', at));
        s.v = 4;
      }
      return s;
    }

    /* dew-weighted time a plant spent flowering in [a, b]: younger than its first age counts 1× */
    function dewTime(p, a, b) {
      const m = p.maturedAt || Infinity;
      let total = Math.max(0, Math.min(b, m) - a);
      for (let k = 0; k < AGES.length; k++) {
        const s = Math.max(a, m + AGES[k].at), e = Math.min(b, k + 1 < AGES.length ? m + AGES[k + 1].at : Infinity);
        if (e > s) total += (e - s) * AGES[k].dew;
      }
      return total;
    }

    /* when a plant last updated at t0 will have grown by `need` (in watered ms): watered time first, then dry */
    function reachAt(p, t0, need) {
      const wet = Math.max(0, p.moistUntil - t0);
      return wet >= need ? t0 + need : t0 + wet + (need - wet) / DRY_RATE;
    }

    function advance(s, p, t) {
      if (t <= p.updatedAt) return;
      const t0 = p.updatedAt, max = G.plant.maxGrowth(p.genome), bloom = p.genome.depth + 1.5;
      /* dew counts from the moment it flowered, even when that was in the middle of this stretch */
      const bloomed = p.growth >= bloom ? t0 : reachAt(p, t0, (bloom - p.growth) * STAGE_MS);
      if (p.growth < max) {
        const done = reachAt(p, t0, (max - p.growth) * STAGE_MS);
        if (done <= t) { p.growth = max; p.maturedAt = done; }
        else {
          const wetEnd = Math.max(t0, Math.min(t, p.moistUntil));
          p.growth += ((wetEnd - t0) + (t - wetEnd) * DRY_RATE) / STAGE_MS;
        }
      } else if (!p.maturedAt) p.maturedAt = t0; /* saves from before ageing existed */
      if (bloomed < t) {
        p.dewCarry += dewTime(p, bloomed, t) / DEW_MS;
        const whole = Math.floor(p.dewCarry);
        s.dew += whole;
        p.dewCarry -= whole;
      }
      p.updatedAt = t;
    }

    function advanceState(s, t) { s.plots.forEach((p) => { if (p) advance(s, p, t); }); return s; }

    function ageName(level, g) { return level === AGES.length - 1 ? AGES[level].name + ' ' + G.catalogue.shapeOf(g).name : AGES[level].name; }

    /* {level, name, ms, next, size, grown}: level -1 while still growing. size: how much bigger than when it
       finished growing (1 → SIZE_MAX over a year); grown: 0 → 1 over that year, for trunk thickness */
    function ageOf(p, t) {
      if (!p.maturedAt) return { level: -1, name: G.plant.stageOf(p), ms: 0, next: null, size: 1, grown: 0 };
      const ms = Math.max(0, t - p.maturedAt);
      let level = 0;
      while (level + 1 < AGES.length && ms >= AGES[level + 1].at) level++;
      const nx = AGES[level + 1];
      const grown = Math.sqrt(Math.min(1, ms / YEAR));
      return { level: level, name: ageName(level, p.genome), ms: ms, next: nx ? { name: ageName(level + 1, p.genome), in: nx.at - ms, dew: nx.dew } : null, size: 1 + (SIZE_MAX - 1) * grown, grown: grown };
    }

    const isDry = (p, t) => p.moistUntil <= t;
    const canPollinate = (p, t) => !!p && G.plant.isFlowering(p) && t - p.pollinatedAt >= POLLEN_MS;
    const isOpen = (s, i) => s.open.indexOf(i) >= 0;
    const trayMax = (s) => TRAY_SIZES[s.tray || 0];
    const trayCost = (s) => TRAY_COST[s.tray || 0];
    const unlockCost = (s) => UNLOCK_COST[s.open.length - START_SPOTS];
    const spot = (x) => (Number.isInteger(x) && x >= 0 && x < SPOTS.length ? x : -1);

    /* what each action does to the garden at time t. Returns false when it can't be done (nothing changes). */
    const ACTIONS = {
      plant(s, t, a) {
        const plot = spot(a.plot), seed = Number.isInteger(a.seed) ? s.seeds[a.seed] : null;
        if (!seed || plot < 0 || !isOpen(s, plot) || s.plots[plot]) return false;
        s.seeds.splice(a.seed, 1);
        /* a dug-up seed keeps its plant's seed and generator, so it regrows the same shape */
        s.plots[plot] = newPlant(seed.genome, seed.plantSeed != null ? seed.plantSeed : G.randomSeed(), t, seed.gen);
      },
      water(s, t, a) {
        const p = s.plots[spot(a.plot)];
        if (!p || justWatered(p, t)) return false;
        if (isDry(p, t)) s.dew += WATER_DEW;
        p.moistUntil = t + MOIST_MS;
      },
      pollinate(s, t, a) {
        const pa = s.plots[spot(a.a)], pb = s.plots[spot(a.b)];
        if (a.a === a.b || !canPollinate(pa, t) || !canPollinate(pb, t) || s.seeds.length >= trayMax(s)) return false;
        const child = G.genome.cross(pa.genome, pb.genome, G.rng(G.randomSeed()));
        pa.pollinatedAt = pb.pollinatedAt = t;
        const found = [];
        if (child.genome.glow && !s.found.glow) { s.found.glow = t; found.push('glow'); }
        const from = child.mutations.length ? 'Mutated hybrid' : 'Hybrid';
        s.seeds.push({ id: G.randomId(6), name: G.genome.nameOf(child.genome), genome: child.genome, from: from });
        const fresh = discover(s, child.genome, from, t);
        return { mutations: child.mutations, found: found, species: fresh ? fresh.name : null };
      },
      dig(s, t, a) {
        const plot = spot(a.plot), p = s.plots[plot];
        if (!p || s.seeds.length >= trayMax(s)) return false;
        s.seeds.push({ id: G.randomId(6), name: G.genome.nameOf(p.genome), genome: p.genome, from: 'Dug up', plantSeed: p.seed, gen: p.gen });
        if (s.featured === p.id) s.featured = null;
        s.plots[plot] = null;
      },
      compost(s, t, a) {
        const plot = spot(a.plot), p = s.plots[plot];
        if (!p) return false;
        if (s.featured === p.id) s.featured = null;
        s.plots[plot] = null;
        s.dew += COMPOST_DEW;
      },
      /* waters every dry plant at once */
      waterAll(s, t) {
        const dry = s.plots.filter((p) => p && isDry(p, t));
        if (!dry.length) return false;
        dry.forEach((p) => { p.moistUntil = t + MOIST_MS; });
        s.dew += WATER_DEW * dry.length;
        return dry.length;
      },
      buyTray(s) {
        const cost = trayCost(s);
        if (cost === undefined || s.dew < cost) return false;
        s.dew -= cost;
        s.tray = (s.tray || 0) + 1;
      },
      /* the plant the embed shows (null: the whole garden) */
      feature(s, t, a) {
        const p = a.plot == null ? null : s.plots[spot(a.plot)];
        if (a.plot != null && !p) return false;
        s.featured = p && s.featured !== p.id ? p.id : null;
      },
      unlock(s, t, a) {
        const i = spot(a.spot), cost = unlockCost(s);
        if (i < 0 || isOpen(s, i) || cost === undefined || s.dew < cost) return false;
        s.dew -= cost;
        s.open.push(i);
      }
    };

    /* watered (by anyone) under WATER_GAP_MS ago */
    function justWatered(p, t) { return p.moistUntil - t > MOIST_MS - WATER_GAP_MS; }

    /* a visitor watered the garden through an embed (server only, never a player action) */
    function visit(s, t) {
      advanceState(s, t);
      s.visits = (s.visits || 0) + 1;
      s.plots.forEach((p) => { if (p) p.moistUntil = Math.max(p.moistUntil, t + MOIST_MS); });
    }

    /* the owner gives this garden a seed (server only). Returns the seed's name, or false when the tray is full. */
    function gift(s, t, genome, name) {
      advanceState(s, t);
      if (s.seeds.length >= trayMax(s)) return false;
      const g = G.genome.clean(genome);
      const seed = { id: G.randomId(6), name: String(name || G.genome.nameOf(g)).slice(0, 40), genome: g, from: 'Gift' };
      s.seeds.push(seed);
      discover(s, g, 'Gift', t);
      return seed.name;
    }

    /* applies a player's action at time t: {ok, result} */
    function apply(s, type, args, t) {
      const fn = Object.prototype.hasOwnProperty.call(ACTIONS, type) ? ACTIONS[type] : null;
      if (!fn) return { ok: false };
      advanceState(s, t);
      const r = fn(s, t, args || {});
      return r === false ? { ok: false } : { ok: true, result: r === undefined ? true : r };
    }

    return {
      speed: speed, DAY_MS: DAY, MOIST_MS: MOIST_MS, TRAY_SIZES: TRAY_SIZES, SPOTS: SPOTS, ACTIONS: Object.keys(ACTIONS),
      /* real-time numbers for the help text (not scaled by speed) */
      RULES: {
        moistHours: MOIST_MS * speed / 3600000, waterGapMinutes: WATER_GAP_MS * speed / 60000, dryRate: DRY_RATE, dewMinutes: DEW_MS * speed / 60000, pollenMinutes: POLLEN_MS * speed / 60000,
        waterDew: WATER_DEW, compostDew: COMPOST_DEW, trayStart: TRAY_SIZES[0], trayBiggest: TRAY_SIZES[TRAY_SIZES.length - 1], spots: SPOTS.length, startSpots: START_SPOTS,
        ages: AGES.map((a) => ({ name: a.name, days: a.at * speed / 86400000, dew: a.dew })), sizeMax: SIZE_MAX
      },
      newGarden: newGarden, migrate: migrate, advanceState: advanceState, apply: apply, visit: visit, gift: gift,
      ageOf: ageOf, isDry: isDry, justWatered: justWatered, canPollinate: canPollinate, isOpen: isOpen, trayMax: trayMax, trayCost: trayCost, unlockCost: unlockCost
    };
  }

  /* spots on the island as (u, v) on a 3×3 grid; the first 3 are open from the start */
  make.SPOTS = [[-1, 1], [0, 0], [1, -1], [-1, -1], [1, 1], [0, -1], [-1, 0], [1, 0], [0, 1]];

  G.rules = make;
})(globalThis.G = globalThis.G || {});
