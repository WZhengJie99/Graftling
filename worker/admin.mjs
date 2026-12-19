// The owner's tool for gifts. Run from the worker folder:
//   node admin.mjs token                                   make an admin token (once; see CLAUDE.md, "Gifts")
//   node admin.mjs lookup <player id>                      a player's email and room in their tray
//   node admin.mjs grant <player id> <email> <seed.json>   gives the seed, only if the email matches
// Reads the server address and token from .admin.json here (never commit it): {"api": "https://…", "token": "…"}
import fs from 'node:fs';
import crypto from 'node:crypto';

const [cmd, ...args] = process.argv.slice(2);
const die = (msg) => { console.error(msg); process.exit(1); };

if (cmd === 'token') {
  console.log(crypto.randomBytes(30).toString('base64url'));
  process.exit(0);
}

let cfg;
try { cfg = JSON.parse(fs.readFileSync(new URL('./.admin.json', import.meta.url), 'utf8')); } catch (e) { die('Make worker/.admin.json first: {"api": "<your Worker URL>", "token": "<your admin token>"}'); }

async function call(path, body) {
  const res = await fetch(cfg.api.replace(/\/$/, '') + '/api/admin/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.token }, body: JSON.stringify(body)
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) die('No: ' + (out.error || res.status));
  return out;
}

if (cmd === 'lookup' && args.length === 1) {
  const p = await call('lookup', { playerId: args[0] });
  console.log('Player ' + p.playerId + (p.signedIn ? ' · signed in as ' + p.email : ' · guest (not signed in, no email)'));
  console.log('Seed tray: ' + p.seeds + ' / ' + p.trayMax + ' · last played ' + new Date(p.seenAt).toLocaleString());
} else if (cmd === 'grant' && args.length === 3) {
  let seed;
  try { seed = JSON.parse(fs.readFileSync(args[2], 'utf8')); } catch (e) { die('Couldn\'t read the seed file ' + args[2]); }
  const out = await call('grant', { playerId: args[0], email: args[1], seed });
  console.log('Gave "' + out.gave + '". Their tray now has ' + out.seeds + ' seeds.');
} else {
  die('Usage:\n  node admin.mjs token\n  node admin.mjs lookup <player id>\n  node admin.mjs grant <player id> <email> <seed.json>');
}
