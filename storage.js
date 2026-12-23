/* Storage for the standalone site.
   Everything is saved on the device first (IndexedDB), so the closet works offline.
   With iCloud set up in config.js, changes are also copied to the signed-in person's private iCloud database.
   Each person has a database of their own on the device, so two people sharing a computer stay separate.
   If the same item is changed on two devices, the change that syncs last wins. */
{
const CFG = window.CLOSET_CONFIG || {}, cloudOn = !!(CFG.container && CFG.token), ZONE = 'Closet';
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
  async blob(id) { await ready; const b = photos.get(id)?.blob; if (!b) throw new Error('This photo hasn’t arrived from iCloud yet'); return b; },
};
window.claude = { use: async name => ({ db: { collection }, user: { id: async () => 'me' }, assets, downloads })[name] ?? null };

/* ---------- iCloud ---------- */
const $ = id => document.getElementById(id);
let box = null, state = cloudOn ? (user ? 'connecting' : 'signedout') : 'device', timer = 0, busy = false, again = false, lastError = '';
const waiting = () => [...docs.values(), ...photos.values()].filter(x => x.dirty).length;
function status(s) {
  if (s) state = s;
  const n = waiting();
  const t = { device: ['On this device', 'Your closet is saved in this browser only. iCloud isn’t set up for this site yet, so make a backup now and then. On an iPhone, saving it to Files lets you keep it in iCloud Drive.'],
    connecting: ['Connecting', 'Connecting to iCloud…'], signedout: ['Sign in', 'Sign in with your Apple Account to keep your closet in your own iCloud and see it on your other devices.'],
    expired: ['Sign in again', `Apple signed you out. Your closet still works here${n ? `, and ${n} changes are waiting to sync` : ''}. Sign in again to sync.`],
    syncing: ['Syncing', 'Syncing with iCloud…'], synced: ['iCloud', 'Everything is saved in your iCloud.'],
    offline: ['Offline', `You’re offline. ${n ? n + ' changes are' : 'New changes are'} kept here and sync when you’re back.`],
    full: ['iCloud full', 'Your iCloud storage is full, so new changes are only on this device. Free up space in iCloud, then press Sync now.'],
    error: ['Not synced', `iCloud isn’t responding, so changes are only on this device for now.${lastError ? ` (${lastError})` : ''}`] }[state];
  $('account').textContent = t[0]; $('account-text').textContent = t[1];
  $('sync-now').hidden = !user || !['synced', 'error', 'offline', 'full'].includes(state);
}
const codeOf = e => e?.ckErrorCode || e?.serverErrorCode || e?._ckErrorCode || e?._serverErrorCode || '';
function trouble(e) {
  const c = codeOf(e); lastError = c || e?.message || ''; console.warn('iCloud:', e);
  status(!navigator.onLine ? 'offline' : /AUTH|SIGN_IN|ACCESS_DENIED/.test(c) ? 'expired' : c === 'QUOTA_EXCEEDED' ? 'full' : 'error');
}
const check = r => { if (r?.hasErrors) throw r.errors[0]; return r; };
const soon = () => { if (!box) return; clearTimeout(timer); timer = setTimeout(sync, 1500); };
const part = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

async function sync() {
  if (!box) return; if (busy) { again = true; return; }
  busy = true; status('syncing');
  try {
    if (!await meta('zone')) {
      let r = await box.saveRecordZones([ZONE]).catch(e => ({ hasErrors: true, errors: [e] }));
      if (r.hasErrors) r = check(await box.saveRecordZones([{ zoneName: ZONE }]));
      await put('meta', 1, 'zone');
    }
    await pull(); await push(); await fill(); status('synced');
  } catch (e) { trouble(e); }
  busy = false; if (again) { again = false; soon(); }
}
async function pull() {
  let token = await meta('token'), more = true;
  while (more) {
    let r;
    try { r = check(await box.fetchRecordZoneChanges([{ zoneID: { zoneName: ZONE }, ...(token ? { syncToken: token } : {}) }])); }
    catch (e) { if (token && /BAD_REQUEST|TOKEN|INVALID/.test(codeOf(e))) { token = null; continue; } throw e; } // an old bookmark: start over
    const z = r.zones[0]; if (z.errors?.length) throw z.errors[0];
    for (const rec of z.records || []) {
      const name = rec.recordName, id = name.slice(name.lastIndexOf('.') + 1);
      if (name.startsWith('photo.')) {
        const have = photos.get(id); if (have?.dirty) continue;
        if (rec.deleted) { if (have) { photos.delete(id); urls.delete(id); await drop('photos', id); } }
        else if (!have?.blob) { const p = { id, blob: null, want: 1 }; photos.set(id, p); await put('photos', p); }
      } else {
        const col = name.slice(0, name.indexOf('.')), key = col + '.' + id; if (docs.get(key)?.dirty) continue;
        if (rec.deleted) { docs.delete(key); await drop('docs', key); }
        else { let data; try { data = JSON.parse(rec.fields.data.value); } catch { continue; } const d = { key, col, id, data }; docs.set(key, d); await put('docs', d); }
      }
    }
    token = z.syncToken; more = z.moreComing; await put('meta', token, 'token');
    if (z.records?.length) fireAll();
  }
}
async function commit(items, store, map, name, type, fields) {
  const batch = box.newRecordsBatch({ zoneID: { zoneName: ZONE } }), live = items.filter(x => !x.gone), dead = items.filter(x => x.gone);
  if (live.length) batch.forceReplace(live.map(x => ({ recordName: name(x), recordType: type, fields: fields(x) })));
  if (dead.length) batch.forceDelete(dead.map(x => ({ recordName: name(x) })));
  const r = await batch.commit(), bad = new Map((r.errors || []).map(e => [e.recordName, e]));
  if (r.hasErrors && [...bad.keys()].some(k => !k)) throw r.errors[0];
  let first = null;
  for (const x of items) {
    const e = bad.get(name(x)), key = x.key || x.id;
    if (e && !(x.gone && /NOT_FOUND/.test(codeOf(e)))) { first ||= e; continue; }
    if (map.get(key) !== x) continue; // changed again while this was being sent
    if (x.gone) { map.delete(key); await drop(store, key); } else { const { dirty, ...clean } = x; map.set(key, clean); await put(store, clean); }
  }
  if (first) throw first;
}
async function push() {
  // Photos go first, so no piece ever points at a photo that isn't there yet
  for (const b of part([...photos.values()].filter(p => p.dirty), 5)) await commit(b, 'photos', photos, p => 'photo.' + p.id, 'Photo', p => ({ file: { value: new File([p.blob], p.id, { type: p.blob.type }) } }));
  for (const b of part([...docs.values()].filter(d => d.dirty), 100)) await commit(b, 'docs', docs, d => d.key, 'Doc', d => ({ data: { value: JSON.stringify(d.data) } }));
}
async function fill() {
  const want = [...photos.values()].filter(p => p.want);
  for (const b of part(want, 20)) {
    const r = await box.fetchRecords(b.map(p => 'photo.' + p.id), { zoneID: { zoneName: ZONE } });
    await Promise.all((r.records || []).map(async rec => {
      const id = rec.recordName.slice(6), link = rec.fields?.file?.value?.downloadURL?.replace('${f}', 'photo'); if (!link || photos.get(id)?.blob) return;
      try { const f = await fetch(link); if (!f.ok) throw 0; const p = { id, blob: await f.blob() }; photos.set(id, p); await put('photos', p); urls.set(id, URL.createObjectURL(p.blob)); }
      catch { urls.set(id, link); } // still shown while online, and tried again at the next sync
    }));
    fireAll();
  }
}

async function signedIn(u) {
  const id = u.userRecordName;
  if (user === id) { box = CloudKit.getDefaultContainer().privateCloudDatabase; if (!$('sync-ask').hidden) $('sync-ask').hidden = true; return sync(); }
  const go = async bring => {
    if (bring) {
      const to = await openDb(id), t = to.transaction(['docs', 'photos'], 'readwrite');
      for (const d of docs.values()) if (!d.gone) t.objectStore('docs').put({ ...d, dirty: 1 });
      for (const p of photos.values()) if (p.blob) t.objectStore('photos').put({ id: p.id, blob: p.blob, dirty: 1 });
      await new Promise((ok, no) => { t.oncomplete = ok; t.onerror = () => no(t.error); }); to.close();
      idb.close(); indexedDB.deleteDatabase('closet-local');
    }
    setWho(id); location.reload();
  };
  if (user || !docs.size) return go(false);
  $('account-text').textContent = 'You’re signed in. This device already has a closet that isn’t in iCloud. Add it to yours?'; $('sync-ask').hidden = false; if (!$('account-d').open) $('account-d').showModal();
  $('sync-yes').onclick = () => go(true).catch(trouble); $('sync-no').onclick = () => go(false);
}
async function connectCloud() {
  await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'https://cdn.apple-cloudkit.com/ck/2/cloudkit.js'; s.onload = ok; s.onerror = () => no(new Error('Apple’s iCloud script didn’t load')); document.head.append(s); });
  CloudKit.configure({ containers: [{ containerIdentifier: CFG.container, environment: CFG.environment || 'development',
    apiTokenAuth: { apiToken: CFG.token, persist: true, signInButton: { id: 'apple-sign-in-button', theme: 'black' }, signOutButton: { id: 'apple-sign-out-button', theme: 'white-with-outline' } } }] });
  const c = CloudKit.getDefaultContainer();
  const listenIn = () => c.whenUserSignsIn().then(u => { listenOut(); return signedIn(u); }).catch(e => { trouble(e); listenIn(); });
  const listenOut = () => c.whenUserSignsOut().then(async () => {
    box = null; setWho(null); idb.close(); // nothing personal stays behind, unless changes haven't reached iCloud yet
    if (user && !waiting()) indexedDB.deleteDatabase('closet-' + user);
    location.reload();
  });
  const u = await c.setUpAuth();
  if (u) { listenOut(); await signedIn(u); } else { status(user ? 'expired' : 'signedout'); listenIn(); }
}
$('account').onclick = () => { status(); $('account-d').showModal(); };
$('sync-now').onclick = sync;
status();
ready.then(async () => {
  if (!cloudOn) return;
  const go = () => connectCloud().catch(trouble);
  if (navigator.onLine) go(); else { status('offline'); addEventListener('online', go, { once: true }); }
  addEventListener('online', () => box && sync()); addEventListener('offline', () => user && status('offline'));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) soon(); });
  setInterval(() => { if (!document.hidden && navigator.onLine) soon(); }, 60000);
}).catch(() => { $('count').textContent = 'This browser is blocking storage, so the closet can’t open. Turn off private browsing and reload.'; });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
}
