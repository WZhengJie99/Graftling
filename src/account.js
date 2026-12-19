/* Signing in with Google. A guest garden lives on the server too, but is deleted after a while without a visit;
   signing in keeps it for good and opens it on any device (always the same garden, never a copy). */
(function (G) {
  'use strict';

  const CLIENT_ID = (document.querySelector('meta[name="graftling-google-client"]') || {}).content || '';
  const GIS_URL = 'https://accounts.google.com/gsi/client';
  let gis = null;

  const googleEnabled = () => !!CLIENT_ID;

  function loadGis() {
    if (!gis) {
      gis = new Promise((resolve, reject) => {
        if (window.google && google.accounts) return resolve(google.accounts.id);
        const s = document.createElement('script');
        s.src = GIS_URL; s.async = true;
        s.onload = () => resolve(google.accounts.id);
        s.onerror = () => { gis = null; reject(new Error('Google sign-in couldn\'t load. Check your connection.')); };
        document.head.appendChild(s);
      });
    }
    return gis;
  }

  /* the "Sign in with Google" button; onCredential gets Google's ID token */
  async function googleButton(el, onCredential) {
    const id = await loadGis();
    id.initialize({ client_id: CLIENT_ID, callback: (r) => onCredential(r.credential) });
    el.innerHTML = '';
    id.renderButton(el, { theme: 'filled_black', size: 'large', shape: 'pill', text: 'signin_with' });
  }

  /* name and email from the token, kept in this browser only, to say who's signed in */
  function claims(token) {
    try {
      const b = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const c = JSON.parse(decodeURIComponent(escape(atob(b))));
      return { name: c.name || '', email: c.email || '' };
    } catch (e) { return { name: '', email: '' }; }
  }

  /* signs in. Resolves {done: true}, or {switchTo: {plants, apply}} when the account already has a different
     garden: call switchTo.apply() once the player agrees to leave this one. */
  async function signIn(credential) {
    let out;
    try {
      out = await G.api.call('POST', '/api/auth/google', { credential: credential }, G.game.key && G.game.key.secret);
    } catch (e) {
      if (e.status === 409) throw new Error('This garden is already linked to a different Google account.');
      if (G.api.tooFast(e)) throw new Error(G.api.TOO_FAST);
      throw new Error(e.offline ? 'Couldn\'t reach your garden. Check your connection and try again.' : 'Google sign-in didn\'t work. Try again.');
    }
    const who = Object.assign({ provider: 'google' }, claims(credential));
    if (out.same) {
      await G.store.put('account', who);
      await G.game.refresh();
      return { done: true };
    }
    const plants = (out.state.plots || []).filter(Boolean).length;
    return { switchTo: { plants: plants, apply: async () => { await G.game.adopt({ publicId: out.publicId, secret: out.secret }, out); await G.store.put('account', who); } } };
  }

  /* signs this browser out: its key stops working and it starts a new guest garden. The garden stays in the account. */
  async function signOut() {
    const key = G.game.key;
    if (key) {
      try { await G.api.call('POST', '/api/revoke', {}, key.secret); } catch (e) { /* offline: the key just stays valid */ }
    }
    await G.store.put('account', null);
    await G.game.startOver();
  }

  /* deletes this garden and everything about it from the server, then starts a new guest garden */
  async function deleteGarden() {
    try {
      await G.api.call('POST', '/api/delete', {}, G.game.key.secret);
    } catch (e) {
      throw new Error(G.api.tooFast(e) ? G.api.TOO_FAST : e.offline ? 'Couldn\'t reach your garden. Check your connection and try again.' : 'Deleting didn\'t work. Try again in a moment.');
    }
    await G.store.put('account', null);
    await G.game.startOver();
  }

  async function account() { return (await G.store.get('account')) || null; }

  /* a guest who could sign in: the account button gets a dot */
  async function due() { return googleEnabled() && G.game.guest; }

  G.account = { googleEnabled: googleEnabled, googleButton: googleButton, signIn: signIn, signOut: signOut, deleteGarden: deleteGarden, account: account, due: due };
})(globalThis.G = globalThis.G || {});
