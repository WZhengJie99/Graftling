/* A plant's shape from its genes + seed, and how much of it shows at a given growth.
   Each branch gets its own random stream, seeded from its path ("r.0.2"), so growing only adds
   branches and never reshuffles the ones already there. */
(function (G) {
  'use strict';

  const GEN_VERSION = 1; /* bump only with a new build function; old plants keep the version they were planted with */
  const TAU = Math.PI * 2;
  const cache = new Map();

  function norm(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function rotate(d, tilt, az) {
    const u = norm(cross(d, Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
    const v = cross(d, u);
    const ct = Math.cos(tilt), st = Math.sin(tilt), ca = Math.cos(az), sa = Math.sin(az);
    return norm([0, 1, 2].map((i) => d[i] * ct + (u[i] * ca + v[i] * sa) * st));
  }

  function buildV1(g, seed) {
    const segs = [];
    function branch(p, d, len, th, depth, path) {
      const r = G.rng(G.hash(seed, path));
      const e = [p[0] + d[0] * len, p[1] + d[1] * len, p[2] + d[2] * len];
      segs.push({ a: p, b: e, th: th, depth: depth, tip: depth >= g.depth, deco: G.hash(seed, path + '/d') });
      if (depth >= g.depth) return;
      const base = r() * TAU;
      for (let i = 0; i < g.branches; i++) {
        let nd = rotate(d, g.angle * (0.8 + 0.4 * r()), base + i * TAU / g.branches + (r() - 0.5) * 0.6);
        nd[1] -= g.droop * (depth + 1) / g.depth;
        branch(e, norm(nd), len * g.decay, Math.max(1, th - 1), depth + 1, path + '.' + i);
      }
      if (g.leader && depth < g.depth - 1) {
        branch(e, norm([d[0] + (r() - 0.5) * 0.3, d[1] + 0.4, d[2] + (r() - 0.5) * 0.3]), len * g.decay, th, depth + 1, path + '.L');
      }
    }
    branch([0, 0, 0], [0, 1, 0], g.len, g.th, 0, 'r');
    return segs;
  }

  const BUILDERS = { 1: buildV1 };

  function structure(plant) {
    const key = plant.id + ':' + plant.gen;
    if (!cache.has(key)) cache.set(key, (BUILDERS[plant.gen] || buildV1)(plant.genome, plant.seed));
    return cache.get(key);
  }

  function maxGrowth(g) { return g.depth + 2; }

  function stageOf(plant) {
    const g = plant.genome, x = plant.growth;
    if (x < 1) return 'Sprout';
    if (x < g.depth + 1) return 'Growing';
    if (x < g.depth + 1.5) return 'Budding';
    return 'Flowering';
  }

  function isFlowering(plant) { return plant.growth >= plant.genome.depth + 1.5; }

  G.plant = { GEN_VERSION: GEN_VERSION, structure: structure, maxGrowth: maxGrowth, stageOf: stageOf, isFlowering: isFlowering };
})(globalThis.G = globalThis.G || {});
