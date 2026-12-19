/* Graftling game server (Cloudflare Worker + D1). The server owns every garden: it creates them, applies
   every action with its own clock and randomness, and saves the result. See CLAUDE.md, "Backend". */
import '../../src/rng.js';
import '../../src/catalogue.js';
import '../../src/genome.js';
import '../../src/plant.js';
import '../../src/rules.js';

const G = globalThis.G;
const MAX_BODY = 8 * 1024;
const ID_RE = /^[a-z0-9]{12}$/;
const DAY_MS = 24 * 3600 * 1000;
const VISIT_COOLDOWN_MS = 10 * 60 * 1000; /* visitors can water a garden once per this, across all visitors */
const RETRIES = 4;                        /* tries when two requests change the same garden at once */
const GOOGLE_JWKS = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];
const TURNSTILE_VERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400'
};

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...CORS, ...extra } });
}

function randomString(bytes, alphabet) {
  const a = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(a, (b) => alphabet[b % alphabet.length]).join('');
}
const newSecret = () => randomString(32, 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789');
const newPublicId = () => randomString(12, 'abcdefghijklmnopqrstuvwxyz0123456789');

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

function bearer(request) {
  const auth = request.headers.get('Authorization') || '';
  const secret = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  return secret.length >= 32 ? secret : '';
}

async function readJson(request) {
  const text = await request.text();
  if (text.length > MAX_BODY) return { error: json({ error: 'too large' }, 413) };
  try { return { body: JSON.parse(text || '{}') || {} }; } catch (e) { return { error: json({ error: 'bad json' }, 400) }; }
}

/* per-IP rate limits (wrangler.toml [[ratelimits]]). Missing binding (e.g. a local test) → no limit. */
async function tooFast(limiter, request) {
  if (!limiter) return false;
  const { success } = await limiter.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' });  return !success;
}
const slowDown = () => json({ error: 'too many requests' }, 429, { 'Retry-After': '10' });

/* the rules at this server's speed (SPEED is for local testing only) */
let rulesCache = null;
function rulesFor(env) {
  const speed = Math.max(1, Number(env.SPEED) || 1);
  if (!rulesCache || rulesCache.speed !== speed) rulesCache = G.rules(speed);
  return rulesCache;
}

const keepDays = (env) => Math.max(1, Number(env.GUEST_DAYS) || 7);

/* what a client gets: the garden moved on to now, the server's clock, and whether it's a guest garden */
function view(env, row, s, t) {
  return { publicId: row.public_id, state: s, now: t, speed: rulesFor(env).speed, guest: !row.google_sub, keepDays: keepDays(env) };
}

function loadState(env, row, t) {
  const R = rulesFor(env);
  return R.advanceState(R.migrate(JSON.parse(row.state)), t);
}

/* the garden for a device key, or null */
async function authorised(env, secret) {
  if (!secret) return null;
  return env.DB.prepare('SELECT g.* FROM keys k JOIN gardens g ON g.public_id = k.public_id WHERE k.key_hash = ?').bind(await sha256(secret)).first();
}

/* ---------- gardens ---------- */

/* Turnstile: true when the browser's token is genuine (or the check isn't switched on: no TURNSTILE_SECRET) */
async function isHuman(env, request, token) {
  if (!env.TURNSTILE_SECRET) return true;
  if (!token || typeof token !== 'string' || token.length > 2048) return false;
  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET);
  form.append('response', token);
  const ip = request.headers.get('CF-Connecting-IP');
  if (ip) form.append('remoteip', ip);
  try {
    const res = await fetch(TURNSTILE_VERIFY, { method: 'POST', body: form });
    const out = await res.json();
    return !!out.success && (!out.action || out.action === 'new-garden');
  } catch (e) { return false; }
}

/* a new guest garden and its first key. Body: {turnstile} */
async function create(env, request) {
  const { body, error } = await readJson(request);
  if (error) return error;
  if (!(await isHuman(env, request, body.turnstile))) return json({ error: 'human check failed' }, 403);
  const t = Date.now(), publicId = newPublicId(), secret = newSecret();
  const s = rulesFor(env).newGarden(t);
  await env.DB.batch([
    env.DB.prepare('INSERT INTO gardens (public_id, rev, state, created_at, updated_at, seen_at) VALUES (?, 1, ?, ?, ?, ?)').bind(publicId, JSON.stringify(s), t, t, t),
    env.DB.prepare('INSERT INTO keys (key_hash, public_id, created_at) VALUES (?, ?, ?)').bind(await sha256(secret), publicId, t)
  ]);
  return json({ ...view(env, { public_id: publicId, google_sub: null }, s, t), secret });
}

/* the player's own garden. Marks it as visited (at most one write a day), which keeps a guest garden alive. */
async function me(env, request) {
  const row = await authorised(env, bearer(request));
  if (!row) return json({ error: 'unauthorised' }, 401);
  const t = Date.now();
  if (t - row.seen_at > DAY_MS) await env.DB.prepare('UPDATE gardens SET seen_at = ? WHERE public_id = ?').bind(t, row.public_id).run();
  return json(view(env, row, loadState(env, row, t), t));
}

/* one player action. aid makes a retried request (its reply was lost) return the first result instead of acting twice. */
async function act(env, request) {
  const secret = bearer(request);
  const { body, error } = await readJson(request);
  if (error) return error;
  const R = rulesFor(env);
  const type = String(body.type || ''), aid = String(body.aid || '').slice(0, 32);
  const args = body.args && typeof body.args === 'object' && !Array.isArray(body.args) ? body.args : {};
  if (!R.ACTIONS.includes(type)) return json({ error: 'bad action' }, 400);
  let row = await authorised(env, secret);
  for (let i = 0; i < RETRIES && row; i++) {
    const t = Date.now();
    if (aid && row.last_aid === aid) return json({ ...view(env, row, loadState(env, row, t), t), ok: true, result: JSON.parse(row.last_result) });
    const s = R.migrate(JSON.parse(row.state));
    const r = R.apply(s, type, args, t);
    if (!r.ok) return json({ ...view(env, row, s, t), ok: false });
    const res = await env.DB.prepare('UPDATE gardens SET state = ?, rev = rev + 1, updated_at = ?, seen_at = ?, last_aid = ?, last_result = ? WHERE public_id = ? AND rev = ?')
      .bind(JSON.stringify(s), t, t, aid, JSON.stringify(r.result), row.public_id, row.rev).run();
    if (res.meta.changes) return json({ ...view(env, row, s, t), ok: true, result: r.result });
    row = await authorised(env, secret); /* someone else changed it first: try again on the new version */
  }
  return row ? json({ error: 'busy' }, 503) : json({ error: 'unauthorised' }, 401);
}

/* someone's garden for an embed: public and read-only */
async function publicGarden(env, id) {
  const row = await env.DB.prepare('SELECT * FROM gardens WHERE public_id = ?').bind(id).first();
  if (!row) return json({ error: 'not found' }, 404);
  const t = Date.now();
  const out = view(env, row, loadState(env, row, t), t);
  return json({ state: out.state, now: t, speed: out.speed }, 200, { 'Cache-Control': 'public, max-age=60' });
}

/* a visitor waters the garden from an embed. At most once per cooldown, whoever asks. */
async function water(env, id) {
  const R = rulesFor(env);
  for (let i = 0; i < RETRIES; i++) {
    const row = await env.DB.prepare('SELECT * FROM gardens WHERE public_id = ?').bind(id).first();
    if (!row) return json({ error: 'not found' }, 404);
    const t = Date.now(), s = R.migrate(JSON.parse(row.state));
    if (t - row.visit_at < VISIT_COOLDOWN_MS) return json({ watered: false, state: R.advanceState(s, t), now: t, speed: R.speed });
    R.visit(s, t);
    const res = await env.DB.prepare('UPDATE gardens SET state = ?, rev = rev + 1, updated_at = ?, visit_at = ? WHERE public_id = ? AND rev = ?')
      .bind(JSON.stringify(s), t, t, id, row.rev).run();
    if (res.meta.changes) return json({ watered: true, state: s, now: t, speed: R.speed });
  }
  return json({ error: 'busy' }, 503);
}

/* signing out on a device: its key stops working */
async function revoke(env, request) {
  const secret = bearer(request);
  if (!secret) return json({ error: 'unauthorised' }, 401);
  await env.DB.prepare('DELETE FROM keys WHERE key_hash = ?').bind(await sha256(secret)).run();
  return json({ ok: true });
}

/* the player deletes their garden: the garden, every device's key, and its link to a Google account */
async function remove(env, request) {
  const row = await authorised(env, bearer(request));
  if (!row) return json({ error: 'unauthorised' }, 401);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM keys WHERE public_id = ?').bind(row.public_id),
    env.DB.prepare('DELETE FROM gardens WHERE public_id = ?').bind(row.public_id)
  ]);
  return json({ ok: true });
}

/* guest gardens nobody has opened for GUEST_DAYS are deleted. Only once sign-in exists, so a guest can keep theirs. */
async function cleanGuests(env) {
  if (!env.GOOGLE_CLIENT_ID) return 0;
  const cutoff = Date.now() - keepDays(env) * DAY_MS;
  const out = await env.DB.batch([
    env.DB.prepare('DELETE FROM keys WHERE public_id IN (SELECT public_id FROM gardens WHERE google_sub IS NULL AND seen_at < ?)').bind(cutoff),
    env.DB.prepare('DELETE FROM gardens WHERE google_sub IS NULL AND seen_at < ?').bind(cutoff)
  ]);
  return out[1].meta.changes;
}

/* ---------- Google sign-in ---------- */

let jwksCache = { at: 0, keys: [] };

function b64url(s) {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

/* checks a Google ID token (RS256) and returns its claims, or null */
async function verifyGoogle(env, token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3 || !env.GOOGLE_CLIENT_ID) return null;
  let header, claims;
  try { header = JSON.parse(new TextDecoder().decode(b64url(parts[0]))); claims = JSON.parse(new TextDecoder().decode(b64url(parts[1]))); } catch (e) { return null; }
  if (header.alg !== 'RS256') return null;
  if (Date.now() - jwksCache.at > 3600 * 1000 || !jwksCache.keys.some((k) => k.kid === header.kid)) {
    const res = await fetch(env.GOOGLE_JWKS_URL || GOOGLE_JWKS);
    if (!res.ok) return null;
    jwksCache = { at: Date.now(), keys: (await res.json()).keys || [] };
  }
  const jwk = jwksCache.keys.find((k) => k.kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64url(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  const issuers = env.GOOGLE_ISSUER ? [env.GOOGLE_ISSUER] : GOOGLE_ISSUERS;
  if (!ok || claims.aud !== env.GOOGLE_CLIENT_ID || !issuers.includes(claims.iss) || !claims.sub || claims.exp * 1000 < Date.now()) return null;
  return claims;
}

/* signs a device in with Google. Body: {credential}; bearer: this device's key.
   Account already has a garden → a new key for it (the device switches to it).
   Otherwise → this device's garden is linked to the account. Stores Google's account id (sub) and the verified
   email, which the owner checks against the Player ID before giving a gift. */
async function google(env, request) {
  const { body, error } = await readJson(request);
  if (error) return error;
  const claims = await verifyGoogle(env, body.credential);
  if (!claims) return json({ error: 'bad credential' }, 401);
  const sub = String(claims.sub), t = Date.now();
  const email = claims.email && (claims.email_verified === true || claims.email_verified === 'true') ? String(claims.email).slice(0, 254).toLowerCase() : null;
  const mine = await authorised(env, bearer(request));
  const linked = await env.DB.prepare('SELECT * FROM gardens WHERE google_sub = ?').bind(sub).first();
  if (linked) {
    const touch = env.DB.prepare('UPDATE gardens SET seen_at = ?, email = COALESCE(?, email) WHERE public_id = ?').bind(t, email, linked.public_id);
    if (mine && mine.public_id === linked.public_id) { await touch.run(); return json({ publicId: linked.public_id, same: true }); }
    const secret = newSecret();
    await env.DB.batch([
      env.DB.prepare('INSERT INTO keys (key_hash, public_id, created_at) VALUES (?, ?, ?)').bind(await sha256(secret), linked.public_id, t),
      touch
    ]);
    return json({ ...view(env, linked, loadState(env, linked, t), t), secret });
  }
  if (!mine) return json({ error: 'no garden' }, 404);
  const res = await env.DB.prepare('UPDATE gardens SET google_sub = ?, email = ?, seen_at = ? WHERE public_id = ? AND google_sub IS NULL').bind(sub, email, t, mine.public_id).run();
  if (!res.meta.changes) return json({ error: 'garden already linked to another account' }, 409);
  return json({ publicId: mine.public_id, same: true });
}

/* ---------- the owner's tools (worker/admin.mjs), behind ADMIN_TOKEN ---------- */

const playerId = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');

async function isAdmin(env, request) {
  const token = bearer(request);
  return !!(env.ADMIN_TOKEN && env.ADMIN_TOKEN.length >= 32 && token && await sha256(token) === await sha256(env.ADMIN_TOKEN));
}

/* a player by Player ID: whether they're signed in, their email, and room in their tray */
async function lookup(env, body) {
  const row = await env.DB.prepare('SELECT * FROM gardens WHERE public_id = ?').bind(playerId(body.playerId)).first();
  if (!row) return json({ error: 'no such player' }, 404);
  const R = rulesFor(env), s = R.migrate(JSON.parse(row.state));
  return json({ playerId: row.public_id, signedIn: !!row.google_sub, email: row.email, seeds: s.seeds.length, trayMax: R.trayMax(s), createdAt: row.created_at, seenAt: row.seen_at });
}

/* gives a player a seed, only if the email matches the one their Google account signed in with */
async function grant(env, body) {
  const id = playerId(body.playerId), email = String(body.email || '').trim().toLowerCase();
  if (!body.seed || typeof body.seed !== 'object' || !body.seed.genome) return json({ error: 'seed needs a genome' }, 400);
  const R = rulesFor(env);
  for (let i = 0; i < RETRIES; i++) {
    const row = await env.DB.prepare('SELECT * FROM gardens WHERE public_id = ?').bind(id).first();
    if (!row) return json({ error: 'no such player' }, 404);
    if (!row.email || row.email !== email) return json({ error: 'email does not match this player' }, 403);
    const t = Date.now(), s = R.migrate(JSON.parse(row.state));
    const name = R.gift(s, t, body.seed.genome, body.seed.name);
    if (name === false) return json({ error: 'their seed tray is full' }, 409);
    const res = await env.DB.prepare('UPDATE gardens SET state = ?, rev = rev + 1, updated_at = ? WHERE public_id = ? AND rev = ?').bind(JSON.stringify(s), t, id, row.rev).run();
    if (res.meta.changes) return json({ ok: true, gave: name, seeds: s.seeds.length });
  }
  return json({ error: 'busy' }, 503);
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const parts = new URL(request.url).pathname.split('/').filter(Boolean);
    const route = request.method + ' /' + parts.slice(0, 2).join('/');
    try {
      if (parts[0] !== 'api') return json({ error: 'not found' }, 404);
      if (route === 'POST /api/gardens' && parts.length === 2) {
        if (await tooFast(env.NEW_GARDEN_LIMIT, request)) return slowDown();
      } else if (request.method === 'POST' && parts[1] !== 'admin') {
        if (await tooFast(env.WRITE_LIMIT, request)) return slowDown();
      }
      if (parts.length === 2) {
        if (route === 'POST /api/gardens') return await create(env, request);
        if (route === 'GET /api/me') return await me(env, request);
        if (route === 'POST /api/act') return await act(env, request);
        if (route === 'POST /api/revoke') return await revoke(env, request);
        if (route === 'POST /api/delete') return await remove(env, request);
      }
      if (parts.length === 3 && route === 'POST /api/auth' && parts[2] === 'google') return await google(env, request);
      if (parts.length === 3 && route === 'POST /api/admin') {
        if (!(await isAdmin(env, request))) return json({ error: 'unauthorised' }, 401);
        const { body, error } = await readJson(request);
        if (error) return error;
        if (parts[2] === 'lookup') return await lookup(env, body);
        if (parts[2] === 'grant') return await grant(env, body);
      }
      if (parts[1] === 'gardens' && ID_RE.test(parts[2] || '')) {
        if (parts.length === 3 && request.method === 'GET') return await publicGarden(env, parts[2]);
        if (parts.length === 4 && request.method === 'POST' && parts[3] === 'water') return await water(env, parts[2]);
      }
      return json({ error: 'not found' }, 404);
    } catch (e) {
      return json({ error: 'server error' }, 500);
    }
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(cleanGuests(env));
  }
};
