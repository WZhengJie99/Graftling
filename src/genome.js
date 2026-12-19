/* Plant genes: their ranges, how they mix when two plants are crossed, and how a plant is named and described.
   What the genes can be (colours, traits, shapes, rarity) lives in catalogue.js. */
(function (G) {
  'use strict';

  const C = G.catalogue;

  /* kind: num (min..max), int (min..max), bool, pick (an id from a catalogue list) */
  const GENES = {
    len:          { kind: 'num',  min: 5,    max: 15 },
    decay:        { kind: 'num',  min: 0.65, max: 0.85 },
    depth:        { kind: 'int',  min: 3,    max: 5 },
    branches:     { kind: 'int',  min: 2,    max: 3 },
    angle:        { kind: 'num',  min: 0.3,  max: 0.9 },
    droop:        { kind: 'num',  min: 0,    max: 1.8 },
    leader:       { kind: 'bool' },
    th:           { kind: 'int',  min: 1,    max: 3 },
    bark:         { kind: 'pick', from: 'bark' },
    leaf:         { kind: 'pick', from: 'leaf' },
    leafCount:    { kind: 'int',  min: 2,    max: 6 },
    leafSpread:   { kind: 'num',  min: 1,    max: 2.5 },
    flower:       { kind: 'pick', from: 'flower' },
    flowerChance: { kind: 'num',  min: 0.1,  max: 0.7 },
    glow:         { kind: 'bool', trait: true }
  };

  const MUTATE = 0.08;      /* chance per number gene to drift */
  const MUTATE_PICK = 0.04; /* chance per pick/bool gene to change */

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  /* a child's genes: each one from either parent, sometimes mutated. Returns {genome, mutations} */
  function cross(a, b, rand) {
    const out = {}, mutations = [];
    for (const k in GENES) {
      const s = GENES[k];
      let v = rand() < 0.5 ? a[k] : b[k];
      if (s.kind === 'num' || s.kind === 'int') {
        if (rand() < 0.35) v = (a[k] + b[k]) / 2 + (rand() - 0.5) * (s.max - s.min) * 0.1;
        if (rand() < MUTATE) { v += (rand() - 0.5) * (s.max - s.min) * 0.3; mutations.push(k); }
        v = clamp(v, s.min, s.max);
        if (s.kind === 'int') v = Math.round(v);
        else v = Math.round(v * 1000) / 1000;
      } else if (s.kind === 'pick') {
        if (rand() < MUTATE_PICK) { const n = C.randomId(s.from, rand); if (n !== v) { v = n; mutations.push(k); } }
      } else if (s.kind === 'bool') {
        const trait = s.trait && C.TRAITS.find((t) => t.gene === k);
        if (rand() < (trait ? trait.chance : MUTATE_PICK)) { v = !v; mutations.push(k); }
      }
      out[k] = v;
    }
    return { genome: out, mutations: mutations };
  }

  function nameOf(g) { return C.speciesOf(g).name; }

  /* rows for the plant panel */
  function describe(g) {
    const shape = C.shapeOf(g).name;
    const traits = C.TRAITS.filter((t) => g[t.gene]).map((t) => t.name);
    return [
      ['Shape', shape.charAt(0).toUpperCase() + shape.slice(1)],
      ['Branching', g.branches + '-way · ' + Math.round(g.angle * 57.3) + '°'],
      ['Flowers', C.get('flower', g.flower).name],
      ['Leaves', C.get('leaf', g.leaf).name],
      ['Trait', traits.length ? traits.join(', ') : 'None yet']
    ];
  }

  /* a genome from outside a cross (a gift): every gene present and in range. Missing genes come from the first starter. */
  function clean(g) {
    const out = {}, base = C.STARTERS[0].genome;
    for (const k in GENES) {
      const s = GENES[k], v = g && g[k] !== undefined ? g[k] : base[k];
      if (s.kind === 'num') out[k] = clamp(Number(v) || s.min, s.min, s.max);
      else if (s.kind === 'int') out[k] = Math.round(clamp(Number(v) || s.min, s.min, s.max));
      else if (s.kind === 'bool') out[k] = v === true;
      else out[k] = String(v).slice(0, 40);
    }
    return out;
  }

  G.genome = { GENES: GENES, STARTERS: C.STARTERS, cross: cross, clean: clean, nameOf: nameOf, describe: describe };
})(globalThis.G = globalThis.G || {});
