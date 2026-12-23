/* Storage for the standalone site.
   Everything is saved on the device first (IndexedDB), so the closet works offline.
   With a Supabase project set up in config.js, people can sign in, and their changes are copied to their account.
   Each person has a database of their own on the device, so two people sharing a computer stay separate.
   If the same item is changed on two devices, the change that syncs last wins. */
{
const CFG = window.CLOSET_CONFIG || {}, cloudOn = !!(CFG.url && CFG.key);
const who = () => { try { return localStorage.getItem('closet-user'); } catch { return null; } };
const setWho = u => u ? localStorage.setItem('closet-user', u) : localStorage.removeItem('closet-user');
const wrap = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const openDb = user => { const r = indexedDB.open('closet-' + (user || 'local'), 1); r.onupgradeneeded = () => { r.result.createObjectStore('docs', { keyPath: 'key' }); r.result.createObjectStore('photos', { keyPath: 'id' }); r.result.createObjectStore('meta'); }; return wrap(r); };
const user = cloudOn ? who() : null;
let idb; const docs = new Map(), photos = new Map(), urls = new Map(), subs = {};
const full = e => { throw { code: e?.name === 'QuotaExceededError' ? 'quota_exceeded' : 'unavailable', message: String(e) }; };
const put = (s, v, k) => new Promise((ok, no) => { const t = idb.transaction(s, 'readwrite'); t.oncomplete = () => ok(); t.onerror = t.onabort = () => no(t.error); k === undefined ? t.objectStore(s).put(v) : t.objectStore(s).put(v, k); });
const drop = (s, k) => new Promise((ok, no) => { const t = idb.transaction(s, 'readwrite'); t.oncomplete = () => ok(); t.onerror = () => no(t.error); t.objectStore(s).delete(k); });
const meta = k => wrap(idb.transaction('meta').objectStore('meta').get(k));

const ready = (async () => {
  idb = await openDb(user);
  for (const d of await wrap(idb.transaction('docs').objectStore('docs').getAll())) docs.set(d.key, d);
  for (const p of await wrap(idb.transaction('photos').objectStore('photos').getAll())) { photos.set(p.id, p); if (p.blob) urls.set(p.id, URL.createObjectURL(p.blob)); }
})();

/* ---------- What the app talks to: the same calls it uses inside Claude ---------- */
const short = path => path.endsWith('/me') ? 'garments' : path.split('/').pop();
const snap = col => { const d = [...docs.values()].filter(d => d.col === col && !d.gone).map(d => ({ id: d.id, exists: true, data: () => d.data })); return { docs: d, size: d.length, empty: !d.length, metadata: { fromCache: false, hasPendingWrites: false } }; };
const fire = col => (subs[col] || []).forEach(f => f(snap(col)));
const fireAll = () => Object.keys(subs).forEach(fire);
let revs = 0;
async function save(d) { d.rev = ++revs; await put('docs', d).catch(full); docs.set(d.key, d); fire(d.col); soon(); }
const collection = path => {
  const col = short(path);
  return {
    onSnapshot(next) { (subs[col] ||= []).push(next); ready.then(() => next(snap(col))); return () => { subs[col] = subs[col].filter(f => f !== next); }; },
    doc(id = crypto.randomUUID().replace(/-/g, '').slice(0, 20)) {
      const key = col + '.' + id;
      return {
        id,
        async set(data) { await ready; await save({ key, col, id, data: structuredClone(data), dirty: 1 }); },
        async update(data) { await ready; const d = docs.get(key); if (!d || d.gone) throw { code: 'invalid_argument', message: 'missing' }; await save({ key, col, id, data: { ...d.data, ...structuredClone(data) }, dirty: 1 }); },
        async delete() { await ready; if (user) return save({ key, col, id, data: null, gone: 1, dirty: 1 }); await drop('docs', key); docs.delete(key); fire(col); },
      };
    },
  };
};
const assets = {
  async upload(blob) {
    await ready; navigator.storage?.persist?.();
    const p = { id: crypto.randomUUID().replace(/-/g, ''), blob, dirty: 1 };
    await put('photos', p).catch(full); photos.set(p.id, p); urls.set(p.id, URL.createObjectURL(blob)); soon(); return { id: p.id };
  },
  async delete(id) {
    const p = photos.get(id); if (!p) return; const u = urls.get(id); if (u?.startsWith('blob:')) URL.revokeObjectURL(u); urls.delete(id);
    if (user) { const g = { id, blob: null, gone: 1, dirty: 1 }; await put('photos', g); photos.set(id, g); soon(); } else { await drop('photos', id); photos.delete(id); }
  },
};
const downloads = {
  async save({ filename, data }) {
    const file = new File([data], filename, { type: 'application/zip' });
    if (matchMedia('(pointer:coarse)').matches && navigator.canShare?.({ files: [file] })) {
      try { return await navigator.share({ files: [file] }); } catch (e) { if (e.name === 'AbortError') throw { code: 'declined' }; }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = filename; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  },
};
window.closetSite = {
  url: id => urls.get(id) || 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==',
  async blob(id) { await ready; const b = photos.get(id)?.blob; if (!b) throw new Error('This photo hasn’t arrived on this device yet'); return b; },
};
window.claude = { use: async name => ({ db: { collection }, user: { id: async () => 'me' }, assets, downloads })[name] ?? null };

/* ---------- Account and syncing ---------- */
const $ = id => document.getElementById(id);
let sb = null, live = false, state = cloudOn ? (user ? 'connecting' : 'signedout') : 'device', mode = 'in', email = '', timer = 0, busy = false, again = false, lastError = '', leaving = false;
const waiting = () => [...docs.values(), ...photos.values()].filter(x => x.dirty).length;
const changes = n => `${n} ${n === 1 ? 'change is' : 'changes are'}`;
function status(s) {
  if (s) state = s;
  const n = waiting(), as = email ? `Signed in as ${email}. ` : '';
  const t = { device: ['On this device', 'Your closet is saved in this browser only. Login isn’t set up for this site yet, so make a backup now and then.'],
    connecting: ['Connecting', 'Connecting to your account…'], signedout: ['Sign in', 'Sign in to keep your closet in your account and see it on your other devices.'],
    expired: ['Sign in again', `You’ve been signed out. Your closet still works here${n ? `, and ${changes(n)} waiting to sync` : ''}. Sign in again to sync.`],
    syncing: ['Syncing', as + 'Syncing…'], synced: ['Synced', as + 'Everything is saved to your account.'],
    offline: ['Offline', as + (n ? `You’re offline. ${changes(n)} kept here and will sync when you’re back.` : 'You’re offline. New changes are kept here and will sync when you’re back.')],
    full: ['Storage full', as + 'The storage for this site is full, so new changes are only on this device.'],
    error: ['Not synced', as + `Your account can’t be reached, so new changes are only on this device for now.${lastError ? ` (${lastError})` : ''}`],
    recovery: ['New password', 'Choose a new password for your account.'] }[state];
  $('account').textContent = t[0]; $('account-text').textContent = t[1];
  const signed = ['syncing', 'synced', 'offline', 'full', 'error', 'connecting'].includes(state) && !!user;
  $('login').hidden = !['signedout', 'expired', 'recovery'].includes(state); $('sync-now').hidden = !signed || ['syncing', 'connecting'].includes(state); $('sign-out').hidden = !signed;
  drawLogin();
}
function drawLogin() {
  const m = state === 'recovery' ? 'new' : mode, pw = $('login-pass');
  $('login-mail').parentElement.hidden = m === 'new'; pw.parentElement.hidden = m === 'reset'; pw.autocomplete = m === 'in' ? 'current-password' : 'new-password'; $('pass-hint').hidden = !['up', 'new'].includes(m);
  $('login-go').textContent = { in: 'Sign in', up: 'Create account', reset: 'Email me a reset link', new: 'Save password' }[m];
  $('login-swap').hidden = $('login-reset').hidden = m === 'new'; $('login-swap').textContent = m === 'in' ? 'Create an account' : 'I have an account'; $('login-reset').hidden ||= m === 'reset';
}
const setMode = m => { mode = m; say(''); drawLogin(); };
const say = t => { $('login-msg').textContent = t; $('login-msg').hidden = !t; };
$('login-swap').onclick = () => setMode(mode === 'in' ? 'up' : 'in'); $('login-reset').onclick = () => setMode('reset');
const human = e => ({ invalid_credentials: 'That email and password don’t match an account.', email_not_confirmed: 'Open the confirmation link in your email first, then sign in.', user_already_exists: 'There’s already an account with that email. Sign in instead.',
  weak_password: 'Choose a longer or less common password.', signup_disabled: 'New accounts are turned off for this site.', email_address_not_authorized: 'This site can’t send email yet. Ask the person who runs it to reset your password.', email_address_invalid: 'That email address doesn’t look right.',
  over_email_send_rate_limit: 'Too many emails were sent. Try again in an hour.', over_request_rate_limit: 'Too many tries. Wait a few minutes and try again.', same_password: 'That’s already your password. Choose a different one.' })[e?.code] || (navigator.onLine ? e?.name === 'AuthRetryableFetchError' ? 'Your account can’t be reached right now. Try again in a minute.' : e?.message || 'That didn’t work. Try again.' : 'You’re offline. Connect to the internet first.');
$('login').onsubmit = async ev => {
  ev.preventDefault(); if (!sb) return say('Still connecting. Try again in a moment.');
  const m = state === 'recovery' ? 'new' : mode, mail = $('login-mail').value.trim(), pass = $('login-pass').value;
  if (m !== 'new' && !/.+@.+/.test(mail)) return say('Enter your email address.');
  if (m !== 'reset' && !pass) return say('Enter your password.');
  if (['up', 'new'].includes(m) && pass.length < 8) return say('Use at least 8 characters.');
  $('login-go').disabled = true; say('');
  const home = location.origin + location.pathname;
  try {
    const { data, error } = await (m === 'in' ? sb.auth.signInWithPassword({ email: mail, password: pass }) : m === 'up' ? sb.auth.signUp({ email: mail, password: pass, options: { emailRedirectTo: home } })
      : m === 'reset' ? sb.auth.resetPasswordForEmail(mail, { redirectTo: home }) : sb.auth.updateUser({ password: pass }));
    if (error) throw error;
    $('login-pass').value = '';
    if (m === 'reset') say('If that email has an account, a reset link is on its way.');
    else if (m === 'up' && !data.session) { setMode('in'); say('Almost done. Open the link in the email we sent you, then sign in here.'); }
    else { if (m === 'new') history.replaceState(null, '', home); await signedIn(m === 'new' ? data.user : data.session.user); }
  } catch (e) { say(human(e)); } finally { $('login-go').disabled = false; }
};

function trouble(e) {
  lastError = e?.message || String(e); if (/fetch|network|load failed/i.test(lastError)) lastError = ''; console.warn('Sync:', e);
  const code = String(e?.statusCode || e?.status || e?.code || '');
  status(!navigator.onLine ? 'offline' : /^401$|PGRST30\d/.test(code) || /jwt/i.test(lastError) ? 'expired' : /^(413|507)$|53100/.test(code) || /quota|storage.*(full|exceed)/i.test(lastError) ? 'full' : 'error');
}
const check = r => { if (r.error) throw r.error; return r.data; };
const soon = () => { if (!live) return; clearTimeout(timer); timer = setTimeout(sync, 1500); };
const part = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const pathOf = id => `${user}/${id}`, box = () => sb.storage.from('photos'), pics = d => [d?.img, d?.orig].filter(x => typeof x === 'string' && x);

async function sync() {
  if (!live) return; if (busy) { again = true; return; }
  busy = true; if (state !== 'synced' || waiting()) status('syncing');
  try { await pull(); await push(); await fill(); status('synced'); } catch (e) { if (live) trouble(e); }
  busy = false; if (again) { again = false; soon(); }
}
const forget = async id => { const p = photos.get(id); if (!p || p.dirty) return; photos.delete(id); urls.delete(id); await drop('photos', id); };
async function pull() {
  let at = await meta('seq') || 0, first = true;
  for (let more = true; more;) {
    // The first page overlaps a little, in case two changes were saved at the same moment
    const rows = check(await sb.from('items').select('key,data,deleted,seq').gt('seq', first ? Math.max(0, at - 20) : at).order('seq').limit(500)); first = false; more = rows.length === 500;
    const cols = new Set();
    for (const r of rows) {
      at = Math.max(at, r.seq); const d = docs.get(r.key), dot = r.key.indexOf('.'), col = r.key.slice(0, dot);
      if (d?.dirty || d?.seq === r.seq || (r.deleted && !d)) continue;
      const kept = r.deleted ? [] : pics(r.data); for (const id of pics(d?.data)) if (!kept.includes(id)) await forget(id);
      if (r.deleted) { docs.delete(r.key); await drop('docs', r.key); } else { const n = { key: r.key, col, id: r.key.slice(dot + 1), data: r.data, seq: r.seq }; docs.set(r.key, n); await put('docs', n); }
      cols.add(col);
    }
    await put('meta', at, 'seq'); cols.forEach(fire);
  }
}
async function push() {
  // Photos go first, so no piece ever points at a photo that isn't there yet
  for (const p of [...photos.values()].filter(p => p.dirty)) {
    if (p.gone) check(await box().remove([pathOf(p.id)])); else check(await box().upload(pathOf(p.id), p.blob, { contentType: p.blob.type, upsert: true, cacheControl: '31536000' }));
    if (photos.get(p.id) !== p) continue; // changed again while this was being sent
    if (p.gone) { photos.delete(p.id); await drop('photos', p.id); } else { const n = { id: p.id, blob: p.blob }; photos.set(p.id, n); await put('photos', n); }
  }
  for (const b of part([...docs.values()].filter(d => d.dirty), 100)) {
    const back = new Map(check(await sb.from('items').upsert(b.map(d => ({ user_id: user, key: d.key, data: d.gone ? null : d.data, deleted: !!d.gone })), { onConflict: 'user_id,key' }).select('key,seq')).map(r => [r.key, r.seq]));
    for (const d of b) {
      if (docs.get(d.key) !== d || !back.has(d.key)) continue;
      if (d.gone) { docs.delete(d.key); await drop('docs', d.key); } else { const n = { key: d.key, col: d.col, id: d.id, data: d.data, seq: back.get(d.key) }; docs.set(d.key, n); await put('docs', n); }
    }
  }
}
async function fill() {
  const need = [...new Set([...docs.values()].filter(d => !d.gone).flatMap(d => pics(d.data)))].filter(id => !photos.has(id)); let failed = 0;
  for (const b of part(need, 6)) {
    await Promise.all(b.map(async id => {
      const { data, error } = await box().download(pathOf(id)); if (error || !data) { failed++; return; }
      const p = { id, blob: data }; photos.set(id, p); await put('photos', p); urls.set(id, URL.createObjectURL(data));
    }));
    fireAll();
  }
  if (failed && failed === need.length && !navigator.onLine) throw new Error('offline');
}

async function signedIn(u) {
  if (user === u.id) { email = u.email || ''; live = true; return sync(); }
  const go = async bring => {
    if (bring) {
      const to = await openDb(u.id), t = to.transaction(['docs', 'photos'], 'readwrite'), done = new Promise((ok, no) => { t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error); });
      for (const d of docs.values()) if (!d.gone) t.objectStore('docs').put({ key: d.key, col: d.col, id: d.id, data: d.data, dirty: 1 });
      for (const p of photos.values()) if (p.blob) t.objectStore('photos').put({ id: p.id, blob: p.blob, dirty: 1 });
      await done; to.close(); idb.close(); indexedDB.deleteDatabase('closet-local');
    }
    setWho(u.id); location.reload();
  };
  if (user || !docs.size) return go(false);
  $('login').hidden = true; $('account-text').textContent = 'You’re signed in. This device already has a closet that isn’t in your account. Add it?'; $('sync-ask').hidden = false; if (!$('account-d').open) $('account-d').showModal();
  $('sync-yes').onclick = () => go(true).catch(trouble); $('sync-no').onclick = () => go(false);
}
$('sign-out').onclick = async () => {
  const b = $('sign-out'), n = waiting();
  if (n && b.textContent === 'Sign out') { b.textContent = 'Sign out anyway'; $('account-text').textContent = `${changes(n)} not synced yet. If you sign out, they stay on this device and sync the next time you sign in here.`; return; }
  leaving = true; live = false; await sb?.auth.signOut({ scope: 'local' }).catch(() => { });
  setWho(null); idb.close(); if (!n) indexedDB.deleteDatabase('closet-' + user); // nothing personal stays behind on a shared computer
  location.reload();
};
async function connect() {
  const link = new URLSearchParams(location.hash.slice(1)); // set when someone arrives from a reset or confirmation email
  sb = supabase.createClient(CFG.url.trim().replace(/\/+$/, ''), CFG.key.trim());
  // Supabase asks that its own calls not be made inside this callback, hence the setTimeout
  sb.auth.onAuthStateChange((event, session) => setTimeout(() => {
    if (event === 'SIGNED_OUT' && !leaving) { live = false; status(user ? 'expired' : 'signedout'); }
    else if (event === 'TOKEN_REFRESHED' && session && user === session.user.id && state !== 'recovery' && !live) signedIn(session.user);
  }));
  const { data: { session }, error } = await sb.auth.getSession();
  const newPassword = () => { live = false; status('recovery'); if (!$('account-d').open) $('account-d').showModal(); };
  if (link.get('type') === 'recovery' && session) return newPassword();
  if (session) return signedIn(session.user);
  if (!navigator.onLine && user) return status('offline');
  if (error?.name === 'AuthRetryableFetchError' && user) return trouble(error);
  status(user ? 'expired' : 'signedout');
  if (link.get('error')) { history.replaceState(null, '', location.pathname); $('account-d').showModal(); say('That email link has expired or was already used. Ask for a new one.'); }
}
$('account').onclick = () => { if ($('sync-ask').hidden) status(); $('sign-out').textContent = 'Sign out'; $('account-d').showModal(); };
$('sync-now').onclick = () => live ? sync() : connect().catch(trouble);
status();
ready.then(() => {
  if (!cloudOn) return;
  connect().catch(trouble);
  addEventListener('online', () => live ? sync() : user && connect().catch(trouble)); addEventListener('offline', () => user && status('offline'));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) soon(); });
  setInterval(() => { if (!document.hidden && navigator.onLine) soon(); }, 60000);
}).catch(() => { $('count').textContent = 'This browser is blocking storage, so the closet can’t open. Turn off private browsing and reload.'; });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
}
