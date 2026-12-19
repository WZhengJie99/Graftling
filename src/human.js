/* Cloudflare Turnstile: proves a person (not a script) is starting a new garden. Invisible for most players; a
   one-click check appears only when Cloudflare is unsure. <meta name="graftling-turnstile"> holds the site key. */
(function (G) {
  'use strict';

  const SITE_KEY = (document.querySelector('meta[name="graftling-turnstile"]') || {}).content || '';
  const TS_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  let ts = null;
  const FAILED = 'Starting a garden needs a quick check that you\'re a person, and it didn\'t go through. Try again.';

  function loadTs() {
    if (!ts) {
      ts = new Promise((resolve, reject) => {
        if (window.turnstile) return resolve(window.turnstile);
        const s = document.createElement('script');
        s.src = TS_URL; s.async = true;
        s.onload = () => resolve(window.turnstile);
        s.onerror = () => { ts = null; reject(Object.assign(new Error('offline'), { offline: true })); };
        document.head.appendChild(s);
      });
    }
    return ts;
  }

  /* a one-use token for POST /api/gardens, or '' when no site key is set */
  async function token() {
    if (!SITE_KEY) return '';
    const api = await loadTs();
    /* inside an open dialog (signing out), or the check would sit behind it */
    const box = document.createElement('div');
    box.className = 'human-check';
    (document.querySelector('dialog[open]') || document.body).appendChild(box);
    let id = null;
    try {
      return await new Promise((resolve, reject) => {
        id = api.render(box, {
          sitekey: SITE_KEY, action: 'new-garden', appearance: 'interaction-only', theme: 'dark',
          callback: resolve,
          'error-callback': () => { reject(Object.assign(new Error(FAILED), { human: true })); return true; },
          'expired-callback': () => reject(Object.assign(new Error(FAILED), { human: true }))
        });
      });
    } finally {
      try { if (id != null) api.remove(id); } catch (e) { /* already gone */ }
      box.remove();
    }
  }

  G.human = { enabled: !!SITE_KEY, token: token, FAILED: FAILED };
})(globalThis.G = globalThis.G || {});
