/* Talking to the game server. <meta name="graftling-api"> holds its URL; on localhost it defaults to `wrangler dev`. */
(function (G) {
  'use strict';

  const META = (document.querySelector('meta[name="graftling-api"]') || {}).content || '';
  const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
  const API = META || (LOCAL ? 'http://localhost:8787' : '');

  /* fetch with JSON in and out. Throws {offline: true} when the server can't be reached. */
  async function call(method, path, body, secret) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (secret) headers.Authorization = 'Bearer ' + secret;
    let res;
    try {
      res = await fetch(API + path, { method: method, headers: headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) {
      throw Object.assign(new Error('offline'), { offline: true });
    }
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) throw Object.assign(new Error(res.status === 429 ? TOO_FAST : (data && data.error) || 'error ' + res.status), { status: res.status, data: data });
    return data;
  }

  /* the server's per-IP rate limit (429) */
  const tooFast = (e) => !!e && e.status === 429;
  const TOO_FAST = 'That\'s a lot of requests at once. Wait a few seconds and try again.';

  G.api = { URL: API, enabled: !!API, call: call, tooFast: tooFast, TOO_FAST: TOO_FAST };
})(globalThis.G = globalThis.G || {});
