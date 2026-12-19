/* Seeded randomness. Every random choice in a plant comes from a seed, so a plant draws the same everywhere. */
(function (G) {
  'use strict';

  function mulberry32(seed) {
    return function () {
      seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* FNV-1a with a final mix: turns (seed, "r.0.2") into a 32-bit seed for that branch */
  function hash(seed, path) {
    const s = seed + ':' + path;
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b);
    h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35);
    h ^= h >>> 16;
    return h >>> 0;
  }

  function randomSeed() {
    return crypto.getRandomValues(new Uint32Array(1))[0];
  }

  function randomId(bytes) {
    const a = crypto.getRandomValues(new Uint8Array(bytes || 8));
    return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  G.rng = mulberry32;
  G.hash = hash;
  G.randomSeed = randomSeed;
  G.randomId = randomId;
})(globalThis.G = globalThis.G || {});
