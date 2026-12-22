/* Optional account and cloud copy (Firebase, called directly over https).
   The device copy is always the one in use. Syncing merges it with the cloud copy
   card by card, newest change first, so offline edits on two devices both survive. */
const cloud = (() => {
  const on = !!(FIREBASE.apiKey && FIREBASE.projectId);
  const AUTH = 'https://identitytoolkit.googleapis.com/v1/accounts:', KEY = '?key=' + encodeURIComponent(FIREBASE.apiKey);
  const DB = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(FIREBASE.projectId)}/databases/(default)/documents/users/`;
  let user = null, seen = null, dirty = true, running = null, timer = 0, status = '';
  const subs = new Set(), say = s => { status = s; subs.forEach(f => f()); };
  const WORDS = {
    EMAIL_EXISTS: 'That email already has an account. Sign in instead.', INVALID_LOGIN_CREDENTIALS: 'The email or password is not right.',
    EMAIL_NOT_FOUND: 'The email or password is not right.', INVALID_PASSWORD: 'The email or password is not right.', INVALID_EMAIL: 'That email address is not valid.',
    MISSING_PASSWORD: 'Enter a password.', WEAK_PASSWORD: 'Use a password with at least 6 characters.', TOO_MANY_ATTEMPTS_TRY_LATER: 'Too many attempts. Wait a few minutes.',
    OPERATION_NOT_ALLOWED: 'Email sign-in is not switched on in Firebase yet.', CONFIGURATION_NOT_FOUND: 'Authentication is not set up in Firebase yet.', ADMIN_ONLY_OPERATION: 'New accounts are switched off.', USER_DISABLED: 'This account is disabled.'
  };
  async function call(url, opt = {}) {
    let r; try { r = await fetch(url, opt); } catch { throw Object.assign(new Error('No connection'), { offline: true }); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const raw = String(j.error?.message || r.status), code = raw.split(/[ :]/)[0]; throw Object.assign(new Error(WORDS[code] || (r.status === 403 ? 'The cloud database refused access. Check its rules.' : 'The cloud service answered: ' + raw.slice(0, 120))), { code, status: r.status, state: j.error?.status }); }
    return j;
  }
  const post = (url, body) => call(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  async function enter(kind, email, password) {
    const j = await post(AUTH + kind + KEY, { email, password, returnSecureToken: true });
    // cards left behind by another account belong to that account, so they are set aside, not merged into this one
    if (mine.uid && mine.uid !== j.localId) { await store.set('mine-' + mine.uid, JSON.parse(JSON.stringify(mine))); mine = await store.get('mine-' + j.localId) || blank(); }
    mine.uid = j.localId; tidy(); await store.set('mine', JSON.parse(JSON.stringify(mine)));
    user = { uid: j.localId, email: j.email, id: j.idToken, refresh: j.refreshToken, exp: Date.now() + j.expiresIn * 1000 };
    await store.set('session', user); seen = null; dirty = true; await sync(); arm();
  }
  async function token() {
    if (user.exp - Date.now() > 60000) return user.id;
    const who = user;
    try {
      const j = await call('https://securetoken.googleapis.com/v1/token' + KEY, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: who.refresh }) });
      Object.assign(who, { id: j.id_token, refresh: j.refresh_token, exp: Date.now() + j.expires_in * 1000 });
      if (user === who) await store.set('session', who);
      return who.id;
    } catch (e) {
      if (/TOKEN_EXPIRED|INVALID_REFRESH_TOKEN|USER_NOT_FOUND|USER_DISABLED/.test(e.code) && user === who) { user = null; await store.set('session', null); throw new Error('Please sign in again.'); }
      throw e;
    }
  }
  async function pass() {
    const me = user, url = DB + me.uid, auth = async () => ({ authorization: 'Bearer ' + await token() });
    for (let tries = 0; tries < 5; tries++) {
      const get = async q => { try { return await call(url + q, { headers: await auth() }); } catch (e) { if (e.status === 404) return null; throw e; } };
      const head = await get('?mask.fieldPaths=at');
      if (user !== me) return;
      if (!dirty && head && head.updateTime === seen) return;
      const doc = head && await get('');
      if (user !== me) return;
      const there = doc ? unpack(doc.fields.data.stringValue) : { lists: [], dead: {} };
      dirty = false;
      const changed = mergeInto(mine, there), push = mergeInto(there, mine) || !doc;
      if (changed) { await keep(); onRemoteChange(); }
      if (!push) { seen = doc.updateTime; return; }
      const text = pack(there); if (text.length > 1e6) throw new Error('This collection is too large for the cloud copy');
      try {
        const w = await call(`${url}?${doc ? 'currentDocument.updateTime=' + encodeURIComponent(doc.updateTime) : 'currentDocument.exists=false'}`, { method: 'PATCH', headers: { ...await auth(), 'content-type': 'application/json' }, body: JSON.stringify({ fields: { data: { stringValue: text }, at: { integerValue: String(Date.now()) } } }) });
        seen = w.updateTime; return;
      } catch (e) { // another device wrote in between: read again and merge again
        dirty = true; if (!/FAILED_PRECONDITION|ALREADY_EXISTS|ABORTED/.test(e.state)) throw e;
      }
    }
    throw new Error('Another device is saving. It will be tried again.');
  }
  function sync() {
    if (!user) return Promise.resolve();
    return running ||= (async () => {
      say('Syncing…');
      try { await pass(); if (user) say('Synced at ' + new Date().toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' })); }
      catch (e) { dirty = true; say(e.offline ? 'Offline. Changes are saved here and will sync later.' : e.message); }
      finally { running = null; if (dirty && user && navigator.onLine && !timer) soon(20000); }
    })();
  }
  const soon = ms => { clearTimeout(timer); timer = setTimeout(() => { timer = 0; (running || Promise.resolve()).then(sync); }, ms); };
  let poll; const arm = () => { clearInterval(poll); poll = setInterval(() => { if (!document.hidden && user) sync(); }, 45000); };
  addEventListener('online', () => sync());
  document.addEventListener('visibilitychange', () => { if (user) document.hidden && !dirty ? 0 : sync(); });
  return {
    on, subs, sync, get user() { return user; }, get status() { return status; },
    changed() { dirty = true; if (user) soon(1200); },
    async start() { if (!on) return; user = await store.get('session').catch(() => null) || null; if (user) { arm(); sync(); } },
    signIn: (e, p) => enter('signInWithPassword', e, p), signUp: (e, p) => enter('signUp', e, p),
    reset: email => post(AUTH + 'sendOobCode' + KEY, { requestType: 'PASSWORD_RESET', email }),
    async signOut() { await sync(); const safe = !dirty; user = null; clearInterval(poll); clearTimeout(timer); timer = 0; await store.set('session', null); say(''); return safe; }
  };
})();
