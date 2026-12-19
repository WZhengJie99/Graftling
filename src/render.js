/* Pixel rendering: everything is drawn into a pixel buffer (garden 400×250), then scaled up by CSS (image-rendering: pixelated). */
(function (G) {
  'use strict';

  const SKY = ['#151a33', '#221f45', '#3a2c5a', '#5b3a68', '#82506f'];
  const SOIL = ['#4a2f22', '#3b2419', '#5e4a3e'];
  const GRASS = ['#4f9a4c', '#5fae5a', '#5a3826', '#7a4e33', '#7fc46a'];
  const colourCache = new Map();

  function rgba(hex) {
    let v = colourCache.get(hex);
    if (v === undefined) {
      const n = parseInt(hex.slice(1), 16);
      v = (255 << 24 | (n & 255) << 16 | ((n >> 8) & 255) << 8 | (n >> 16)) >>> 0;
      colourCache.set(hex, v);
    }
    return v;
  }

  function Buffer(ctx, W, H) {
    this.ctx = ctx; this.W = W; this.H = H;
    this.img = ctx.createImageData(W, H);
    this.px = new Uint32Array(this.img.data.buffer);
    this.box = null; /* bounding box of what's drawn while tracking */
  }
  Buffer.prototype.set = function (x, y, hex) {
    x = Math.round(x); y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.W || y >= this.H) return;
    this.px[y * this.W + x] = rgba(hex);
    if (this.box) {
      const b = this.box;
      if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x; if (y < b.y0) b.y0 = y; if (y > b.y1) b.y1 = y;
    }
  };
  Buffer.prototype.flush = function () { this.ctx.putImageData(this.img, 0, 0); };

  function sky(B, seed) {
    for (let y = 0; y < B.H; y++) {
      const t = Math.floor(y / B.H * 10) / 9 * (SKY.length - 1);
      const i = Math.min(SKY.length - 2, Math.floor(t)), f = t - i;
      const band = f > 0.42 && f < 0.58;
      for (let x = 0; x < B.W; x++) B.set(x, y, band ? ((x + y) % 2 ? SKY[i + 1] : SKY[i]) : (f >= 0.58 ? SKY[i + 1] : SKY[i]));
    }
    const r = G.rng(seed);
    for (let k = 0; k < B.W * B.H / 900; k++) B.set(r() * B.W, r() * B.H * 0.45, r() < 0.3 ? '#fff4c8' : '#c9c3e8');
  }

  /* an isometric block: top diamond of half-width s, sides `depth` px tall. c = [top, top2, left, right, rim] */
  function block(B, ox, oy, s, depth, c, rim) {
    for (let x = -s; x <= s; x++) {
      const hy = (s - Math.abs(x)) / 2;
      for (let d = 0; d < depth; d++) B.set(ox + x, oy + hy + d + 1, d === 2 && depth > 6 ? '#8c6a4a' : (x < 0 ? c[2] : c[3]));
      for (let y = -hy; y <= hy; y++) {
        const edge = Math.abs(y) > hy - 1;
        const dither = ((Math.round(ox + x) % 4) + (Math.round(oy + y) % 4) * 4) % 3 === 0;
        B.set(ox + x, oy + y, edge ? (rim || c[4]) : (dither ? c[1] : c[0]));
      }
    }
  }

  function line(B, x0, y0, x1, y1, th, c, c2) {
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let e = dx + dy;
    for (;;) {
      for (let i = 0; i < th; i++) for (let j = 0; j < th; j++) B.set(x0 + i - (th >> 1), y0 + j - (th >> 1), th > 1 && i === th - 1 ? c2 : c);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * e;
      if (e2 >= dy) { e += dy; x0 += sx; }
      if (e2 <= dx) { e += dx; y0 += sy; }
    }
  }

  const BASE_SCALE = 1.2; /* a plant's size when it finishes growing; age then grows it up to RULES.sizeMax × this */
  const FIREFLY = '#fff6a8';
  const MARK = ['#fff4c8', '#c99a3a'];
  const rises = new WeakMap();

  /* how far a plant reaches up and sideways from its root, in genome units (for keeping it inside the picture) */
  function reach(p) {
    const segs = G.plant.structure(p);
    let r = rises.get(segs);
    if (!r) {
      r = { up: 1, side: 1 };
      segs.forEach((s) => { r.up = Math.max(r.up, s.b[1] - (s.b[0] + s.b[2]) / 2); r.side = Math.max(r.side, Math.abs(s.b[0] - s.b[2])); });
      r.up += p.genome.leafSpread; r.side += p.genome.leafSpread * 2;
      rises.set(segs, r);
    }
    return r;
  }

  /* the plant's drawing scale, which grows with age. fit: keep it inside a small picture (widget, herbarium);
     in the garden big trees may grow out of the frame */
  function scaleFor(p, ox, oy, W, base, fit) {
    const want = base * G.game.ageOf(p).size;
    if (!fit) return want;
    const r = reach(p);
    return Math.max(0.3, Math.min(want, (oy - 3) / r.up, Math.min(ox, W - ox) * 2 / r.side));
  }

  /* a small marker floating above the selected spot or plant */
  function marker(B, x, top) {
    const y = Math.max(3, top - 6);
    [[0, 3], [-1, 2], [0, 2], [1, 2], [-2, 1], [-1, 1], [0, 1], [1, 1], [2, 1], [-3, 0], [-2, 0], [-1, 0], [0, 0], [1, 0], [2, 0], [3, 0]]
      .forEach((o) => B.set(x + o[0], y + o[1], o[1] === 0 || Math.abs(o[0]) === 3 - o[1] ? MARK[1] : MARK[0]));
  }

  /* adds a plant's draw calls to `ground` (under every plant) and `items` (branches, depth-sorted across
     all plants so neighbouring canopies weave together). Age details use their own random streams,
     so ageing adds to a plant's look and never reshuffles it. */
  function plantOps(ground, items, ox, oy, p, S, owner) {
    const g = p.genome, x = p.growth, A = G.game.ageOf(p), age = Math.max(0, A.level);
    const bark = G.catalogue.get('bark', g.bark).c, leaf = G.catalogue.get('leaf', g.leaf).c, flower = G.catalogue.get('flower', g.flower).c;
    const top = Math.min(g.depth, Math.floor(x));
    const leafy = Math.min(1, x / (g.depth + 1));
    const flowering = G.plant.isFlowering(p);
    const P = (q) => [ox + (q[0] - q[2]) * S, oy + (q[0] + q[2]) * 0.5 * S - q[1] * S];
    if (age >= 2) ground.push({ k: oy - 1, owner: -1, draw: (B) => roots(B, ox, oy, bark, S, G.rng(G.hash(p.seed, 'roots'))) });
    if (age >= 1) ground.push({ k: oy - 1, owner: -1, draw: (B) => petals(B, ox, oy, flower, S, age, G.rng(G.hash(p.seed, 'petals'))) });
    G.plant.structure(p).forEach((s) => {
      if (s.depth >= x) return;
      const f = Math.min(1, x - s.depth);
      const b = f < 1 ? [s.a[0] + (s.b[0] - s.a[0]) * f, s.a[1] + (s.b[1] - s.a[1]) * f, s.a[2] + (s.b[2] - s.a[2]) * f] : s.b;
      items.push({ k: oy + (s.a[0] + s.a[2] + b[0] + b[2]) / 4 * S, owner: owner, draw: (B) => {
        const a = P(s.a), e = P(b);
        const grown = Math.max(1, Math.min(s.th, Math.ceil(x - s.depth)));
        const th = Math.max(1, Math.floor(grown * S)) + (s.depth === 0 ? Math.round(A.grown * 3) : s.depth === 1 ? Math.round(A.grown * 1.5) : 0);
        line(B, a[0], a[1], e[0], e[1], th, bark[0], bark[1]);
        if (age >= 2 && s.depth <= 1) moss(B, a, e, th, G.rng(s.deco ^ 0x5eed));
        if (x < 1 || s.depth < top - 1) return;
        const r = G.rng(s.deco);
        const spread = g.leafSpread * S;
        const n = Math.max(1, Math.round(g.leafCount * leafy * f * S * S));
        for (let k = 0; k < n; k++) {
          const lx = Math.round((r() - 0.5) * spread * 2), ly = Math.round((r() - 0.5) * spread);
          B.set(e[0] + lx, e[1] + ly, leaf[ly < 0 ? 2 : (lx > 0 ? 0 : 1)]);
        }
        if (flowering && s.tip && r() < g.flowerChance) blossom(B, e[0], e[1], flower, g.glow, S);
        if (age > 0) {
          const ra = G.rng(s.deco ^ 0xa9e);
          for (let k = 0; k < Math.round(n * 0.5 * age); k++) {
            const lx = Math.round((ra() - 0.5) * spread * 2.6), ly = Math.round((ra() - 0.5) * spread * 1.3);
            B.set(e[0] + lx, e[1] + ly, leaf[ly < 0 ? 2 : (lx > 0 ? 0 : 1)]);
          }
          if (flowering && ra() < Math.min(0.9, g.flowerChance + 0.2 * age)) blossom(B, e[0] + Math.round((ra() - 0.5) * spread * 2), e[1] + Math.round((ra() - 0.5) * spread), flower, g.glow, S);
          if (age >= 3 && s.tip && ra() < 0.35) B.set(e[0] + (ra() - 0.5) * spread * 3, e[1] - ra() * spread * 2, FIREFLY);
        }
      } });
    });
  }

  function blossom(B, x, y, flower, glow, S) {
    if (glow) [[-2, 0], [2, 0], [0, -2], [0, 2]].forEach((o) => B.set(x + o[0], y + o[1], '#4b6fae'));
    if (S >= 2.4) [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach((o) => B.set(x + o[0], y + o[1], flower[1]));
    B.set(x, y, glow ? '#ffffff' : '#fff2b0');
    B.set(x - 1, y, flower[0]); B.set(x + 1, y, flower[0]);
    B.set(x, y - 1, flower[0]); B.set(x, y + 1, flower[1]);
  }

  /* Old and older: fallen petals on the grass around the plant */
  function petals(B, ox, oy, flower, S, age, r) {
    for (let k = 0; k < 4 + 5 * age; k++) B.set(ox + (r() - 0.5) * 30 * S, oy + (r() - 0.4) * 10 * S, flower[r() < 0.6 ? 0 : 1]);
  }

  /* Ancient and older: roots spreading over the ground */
  function roots(B, ox, oy, bark, S, r) {
    const n = 3 + Math.floor(r() * 3);
    for (let k = 0; k < n; k++) {
      const a = r() * Math.PI * 2, l = (4 + r() * 5) * S;
      line(B, ox, oy, ox + Math.cos(a) * l, oy + Math.sin(a) * l * 0.5, Math.max(1, Math.round(S / 2)), bark[1], bark[1]);
    }
  }

  /* Ancient and older: moss on the trunk's shaded side */
  function moss(B, a, b, th, r) {
    for (let k = 0; k < 6 + th; k++) {
      const t = r();
      B.set(a[0] + (b[0] - a[0]) * t - (th >> 1) - 1, a[1] + (b[1] - a[1]) * t, r() < 0.5 ? '#5e8a3c' : '#7aa64a');
    }
  }

  /* an iso ellipse on the ground: filled with earth (a bare patch), or a dotted ring (locked or selected) */
  function patch(B, ox, oy, rx, seed) {
    const r = G.rng(seed), ry = rx / 2;
    for (let y = -ry; y <= ry; y++) {
      for (let x = -rx; x <= rx; x++) {
        const d = (x * x) / (rx * rx) + (y * y) / (ry * ry) + (r() - 0.5) * 0.35;
        if (d < 1) B.set(ox + x, oy + y, d > 0.75 ? SOIL[2] : (r() < 0.3 ? SOIL[1] : SOIL[0]));
      }
    }
  }
  function ring(B, ox, oy, rx, c, step) {
    const n = Math.round(rx * 3);
    for (let k = 0; k < n; k += step) {
      const a = k / n * Math.PI * 2;
      B.set(ox + Math.cos(a) * rx, oy + Math.sin(a) * rx / 2, c);
    }
  }

  const GW = 400, GH = 250, ISLAND = { x: 200, y: 146, s: 164, depth: 16 }, CELL = 56, SPOT = 16;
  /* small fixed offsets so the spots don't sit on a perfect grid */
  const JITTER = [[-6, 4], [3, -3], [7, 5], [-4, -5], [5, 3], [-7, 2], [4, -4], [-3, 6], [6, -2]];

  function spotXY(i) {
    const uv = G.game.SPOTS[i], j = JITTER[i] || [0, 0];
    return [ISLAND.x + (uv[0] - uv[1]) * CELL + j[0], ISLAND.y + (uv[0] + uv[1]) * CELL / 2 + j[1]];
  }

  /* runs draw calls in depth order; each plant's calls grow its hit box */
  function run(B, ops, boxes) {
    ops.sort((m, n) => m.k - n.k).forEach((op) => { B.box = op.owner >= 0 ? boxes[op.owner] : null; op.draw(B); });
    B.box = null;
  }

  /* the garden island. Returns hit areas for each spot: {i, box} */
  function garden(canvas, state, selected) {
    canvas.width = GW; canvas.height = GH;
    const B = new Buffer(canvas.getContext('2d'), GW, GH);
    sky(B, 7);
    block(B, ISLAND.x, ISLAND.y, ISLAND.s, ISLAND.depth, GRASS);
    const tuft = G.rng(19);
    for (let k = 0; k < 160; k++) {
      const tx = ISLAND.x + (tuft() - 0.5) * ISLAND.s * 2, ty = ISLAND.y + (tuft() - 0.5) * ISLAND.s;
      if (Math.abs(tx - ISLAND.x) / ISLAND.s + Math.abs(ty - ISLAND.y) / (ISLAND.s / 2) < 0.92) B.set(tx, ty, '#86cf6e');
    }
    const ground = [], items = [], boxes = [];
    G.game.SPOTS.forEach((_, i) => {
      const pos = spotXY(i), open = state.open.indexOf(i) >= 0, p = open && state.plots[i];
      boxes[i] = { x0: pos[0] - SPOT, x1: pos[0] + SPOT, y0: pos[1] - SPOT / 2 - 2, y1: pos[1] + SPOT / 2 + 2 };
      ground.push({ k: pos[1] - 2, owner: -1, draw: (b) => {
        if (!open) ring(b, pos[0], pos[1], 11, '#3d7a3a', 2);
        else patch(b, pos[0], pos[1], p ? 6 : 11, 77 + i);
      } });
      if (p) plantOps(ground, items, pos[0], pos[1], p, scaleFor(p, pos[0], pos[1], GW, BASE_SCALE, false), i);
    });
    run(B, ground, boxes);
    run(B, items, boxes);
    if (selected >= 0 && selected < boxes.length) marker(B, spotXY(selected)[0], boxes[selected].y0);
    B.flush();
    /* base: the spot on the ground; box: base plus everything its plant drew. Front-most last. */
    return G.game.SPOTS.map((_, i) => {
      const pos = spotXY(i);
      return { i: i, base: { x0: pos[0] - SPOT, x1: pos[0] + SPOT, y0: pos[1] - SPOT / 2 - 2, y1: pos[1] + SPOT / 2 + 2 }, box: boxes[i] };
    }).sort((a, b) => spotXY(a.i)[1] - spotXY(b.i)[1]);
  }

  /* one plant on a small island, for the widget */
  function single(canvas, p) {
    const W = 120, H = 120;
    canvas.width = W; canvas.height = H;
    const B = new Buffer(canvas.getContext('2d'), W, H);
    sky(B, 3);
    block(B, 60, 88, 46, 12, GRASS);
    if (p) {
      const ground = [], items = [];
      ground.push({ k: 0, owner: -1, draw: (b) => patch(b, 60, 88, 7, 5) });
      plantOps(ground, items, 60, 88, p, scaleFor(p, 60, 88, W, 1.6, true), -1);
      run(B, ground, []);
      run(B, items, []);
    } else {
      patch(B, 60, 88, 12, 5);
    }
    B.flush();
  }

  /* a herbarium portrait: a grown specimen of a species on a scrap of ground */
  function portrait(canvas, genome, seed) {
    const W = 48, H = 48;
    canvas.width = W; canvas.height = H;
    const B = new Buffer(canvas.getContext('2d'), W, H);
    for (let i = 0; i < B.px.length; i++) B.px[i] = rgba(SKY[1]);
    const p = { id: 'herb:' + seed, gen: 1, genome: genome, seed: seed, growth: genome.depth + 2, maturedAt: Date.now() };
    const ground = [{ k: 0, owner: -1, draw: (b) => patch(b, 24, 42, 9, seed) }], items = [];
    plantOps(ground, items, 24, 42, p, scaleFor(p, 24, 42, W, 1, true), -1);
    run(B, ground, []);
    run(B, items, []);
    B.flush();
  }

  G.render = { garden: garden, single: single, portrait: portrait };
})(globalThis.G = globalThis.G || {});
