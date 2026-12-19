/* Everything a plant can be made of: barks, leaves, flowers, traits, shapes, and the starter seeds.
   Genomes refer to entries by id, so entries can be added in any order. Never change or reuse an id once
   it has shipped: saved plants keep it forever. Special plants (giveaways, events) are NOT listed here:
   the server sends their entries with the plant, and add() registers them (see CLAUDE.md, "Content"). */
(function (G) {
  'use strict';

  /* weight = how often a mutation lands on an entry of this tier */
  const RARITY = {
    common:    { rank: 0, label: 'Common',    weight: 60 },
    uncommon:  { rank: 1, label: 'Uncommon',  weight: 25 },
    rare:      { rank: 2, label: 'Rare',      weight: 10 },
    epic:      { rank: 3, label: 'Epic',      weight: 4 },
    legendary: { rank: 4, label: 'Legendary', weight: 1 }
  };

  /* c = pixel colours (bark: [light, shade]; leaf: [shade, mid, light]; flower: [petal, petal shade]) */
  const BARK = [
    { id: 'oak',     name: 'oak',     rarity: 'common',   c: ['#8a6248', '#5a3d2e'] },
    { id: 'heather', name: 'heather', rarity: 'uncommon', c: ['#7d6a7a', '#4f4152'] },
    { id: 'walnut',  name: 'walnut',  rarity: 'common',   c: ['#6e5a3a', '#4a3b26'] },
    { id: 'ash',     name: 'ash',     rarity: 'uncommon', c: ['#9a9488', '#66615a'] }
  ];
  const LEAF = [
    { id: 'green',   name: 'green',   rarity: 'common',   c: ['#3f7d4a', '#5aa35a', '#86c96f'] },
    { id: 'teal',    name: 'teal',    rarity: 'uncommon', c: ['#2f6b5a', '#3f8a6e', '#62b896'] },
    { id: 'olive',   name: 'olive',   rarity: 'common',   c: ['#4c7a2e', '#6a9e34', '#9ccb4f'] },
    { id: 'silver',  name: 'silver',  rarity: 'rare',     c: ['#5f7270', '#8aa19c', '#c2d6cf'] },
    { id: 'crimson', name: 'crimson', rarity: 'rare',     c: ['#6b2f3a', '#9a3f4e', '#c9667a'] }
  ];
  const FLOWER = [
    { id: 'pink',    name: 'pink',     rarity: 'common',   c: ['#f6a3c6', '#d06f98'] },
    { id: 'sky',     name: 'sky blue', rarity: 'uncommon', c: ['#8fd3ff', '#5aa7e0'] },
    { id: 'gold',    name: 'gold',     rarity: 'common',   c: ['#f2c14b', '#c98f2a'] },
    { id: 'violet',  name: 'violet',   rarity: 'uncommon', c: ['#c9a2ff', '#9a6fe0'] },
    { id: 'white',   name: 'white',    rarity: 'common',   c: ['#f4f1e8', '#c9c3b4'] },
    { id: 'scarlet', name: 'scarlet',  rarity: 'rare',     c: ['#ff6b5e', '#c9473c'] }
  ];
  /* boolean genes that are rare finds; chance = how often a cross switches one on */
  const TRAITS = [
    { id: 'glow', gene: 'glow', name: 'Glowing petals', prefix: 'Glowing', rarity: 'epic', chance: 0.01 }
  ];
  /* first matching rule names the plant's shape */
  const SHAPES = [
    { id: 'weeper', name: 'weeper', test: (g) => g.droop > 1 },
    { id: 'bush',   name: 'bush',   test: (g) => !g.leader && g.angle > 0.7 },
    { id: 'tree',   name: 'tree',   test: (g) => g.leader && g.droop < 0.3 },
    { id: 'shrub',  name: 'shrub',  test: () => true }
  ];
  const STARTERS = [
    { name: 'Blossom', genome: { len: 11, decay: 0.72, depth: 4, branches: 2, angle: 0.6, droop: 0, leader: true, th: 3, bark: 'oak', leaf: 'green', leafCount: 6, leafSpread: 2, flower: 'pink', flowerChance: 0.6, glow: false } },
    { name: 'Weeper', genome: { len: 15, decay: 0.72, depth: 5, branches: 3, angle: 0.75, droop: 1.6, leader: true, th: 3, bark: 'heather', leaf: 'teal', leafCount: 3, leafSpread: 1, flower: 'sky', flowerChance: 0.22, glow: false } },
    { name: 'Golden bush', genome: { len: 5, decay: 0.82, depth: 5, branches: 3, angle: 0.8, droop: 0.1, leader: false, th: 2, bark: 'walnut', leaf: 'olive', leafCount: 5, leafSpread: 1.5, flower: 'gold', flowerChance: 0.35, glow: false } }
  ];

  const LISTS = { bark: BARK, leaf: LEAF, flower: FLOWER };
  const byId = {};
  function index(kind, e) { (byId[kind] = byId[kind] || {})[e.id] = e; }
  Object.keys(LISTS).forEach((k) => LISTS[k].forEach((e) => index(k, e)));

  /* the entry for an id; unknown ids (a special plant whose entry hasn't arrived) draw as the first entry */
  function get(kind, id) { return (byId[kind] && byId[kind][id]) || LISTS[kind][0]; }

  /* registers a special entry the server sent with a plant. Special entries never come up in mutations. */
  function add(kind, e) { if (LISTS[kind] && e && e.id && !(byId[kind] || {})[e.id]) index(kind, Object.assign({ special: true, rarity: 'legendary' }, e)); }

  /* a mutation's pick: weighted by rarity, never a special entry */
  function randomId(kind, rand) {
    const pool = LISTS[kind].filter((e) => !e.special);
    let t = rand() * pool.reduce((s, e) => s + RARITY[e.rarity].weight, 0);
    for (const e of pool) { t -= RARITY[e.rarity].weight; if (t < 0) return e.id; }
    return pool[pool.length - 1].id;
  }

  function shapeOf(g) { return SHAPES.find((s) => s.test(g)); }

  /* a species: what the herbarium collects. Shape + flower + traits; leaves and bark vary within a species. */
  function species(shape, flower, traits) {
    const f = flower.name, prefix = traits.map((t) => t.prefix).join(' ');
    const name = (prefix ? prefix + ' ' + f : f.charAt(0).toUpperCase() + f.slice(1)) + ' ' + shape.name;
    let rarity = flower.rarity;
    traits.forEach((t) => { if (RARITY[t.rarity].rank > RARITY[rarity].rank) rarity = t.rarity; });
    return { key: [shape.id, flower.id].concat(traits.map((t) => t.id)).join('/'), name: name, rarity: rarity, special: !!flower.special };
  }
  function speciesOf(g) { return species(shapeOf(g), get('flower', g.flower), TRAITS.filter((t) => g[t.gene])); }

  /* every species the catalogue can make (no special ones), in herbarium order */
  function allSpecies() {
    const out = [];
    [[]].concat(TRAITS.map((t) => [t])).forEach((traits) => SHAPES.forEach((sh) => FLOWER.filter((f) => !f.special).forEach((f) => out.push(species(sh, f, traits)))));
    return out;
  }

  /* a plant's rarity: its rarest part or trait */
  function rarityOf(g) {
    let best = 'common';
    const bump = (r) => { if (RARITY[r].rank > RARITY[best].rank) best = r; };
    Object.keys(LISTS).forEach((k) => bump(get(k, g[k]).rarity));
    TRAITS.forEach((t) => { if (g[t.gene]) bump(t.rarity); });
    return best;
  }

  /* the order the palettes had when genomes stored list positions (save format v2 and older) */
  const LEGACY = { bark: ['oak', 'heather', 'walnut', 'ash'], leaf: ['green', 'teal', 'olive', 'silver', 'crimson'], flower: ['pink', 'sky', 'gold', 'violet', 'white', 'scarlet'] };
  function upgradeGenome(g) {
    Object.keys(LEGACY).forEach((k) => { if (typeof g[k] === 'number') g[k] = LEGACY[k][g[k]] || LEGACY[k][0]; });
    return g;
  }

  G.catalogue = { RARITY: RARITY, BARK: BARK, LEAF: LEAF, FLOWER: FLOWER, TRAITS: TRAITS, SHAPES: SHAPES, STARTERS: STARTERS, get: get, add: add, randomId: randomId, shapeOf: shapeOf, speciesOf: speciesOf, allSpecies: allSpecies, rarityOf: rarityOf, upgradeGenome: upgradeGenome };
})(globalThis.G = globalThis.G || {});
