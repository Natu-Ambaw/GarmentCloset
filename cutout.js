/* Runs the U²-Netp salient-object model (Qin et al., Apache-2.0) with TensorFlow.js.
   cutout-model.json holds the graph (g) and its half-precision weights (w, base64). */
function halfToFloat(b64) {
  const s = atob(b64), n = s.length / 2, out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const h = s.charCodeAt(i * 2) | (s.charCodeAt(i * 2 + 1) << 8);
    const e = (h >> 10) & 31, f = h & 1023, sg = h >> 15 ? -1 : 1;
    out[i] = e ? sg * Math.pow(2, e - 15) * (1 + f / 1024) : sg * Math.pow(2, -14) * (f / 1024);
  }
  return out;
}
function buildNet(tf, model) {
  const w = halfToFloat(model.w);
  const last = {};
  model.g.forEach((n, i) => n[1].forEach(j => { last[j] = i; }));
  const layers = model.g.map(n => {
    if (n[0] !== 'c') return n;
    const [, , sh, wo, bo] = n, size = sh.reduce((a, b) => a * b, 1);
    return { k: tf.tensor4d(w.subarray(wo, wo + size), sh), b: tf.tensor1d(w.subarray(bo, bo + sh[3])), p: n[5], d: n[6], s: n[7], in: n[1] };
  });
  return { layers, last };
}
async function runNet(tf, net, x) {
  // Each layer's output is freed after its last use, which keeps phones within memory.
  const v = [x];
  net.layers.forEach((n, i) => {
    const ins = Array.isArray(n) ? n[1] : n.in;
    v.push(tf.tidy(() => {
      if (!Array.isArray(n)) return tf.add(tf.conv2d(v[n.in[0]], n.k, n.s, n.p, 'NHWC', n.d), n.b);
      const a = ins.map(j => v[j]);
      return n[0] === 'm' ? tf.maxPool(a[0], 2, 2, 'same')
        : n[0] === 'r' ? tf.image.resizeBilinear(a[0], n[2], false, true)
        : n[0] === 'k' ? tf.concat(a, 3)
        : n[0] === 'l' ? tf.relu(a[0])
        : n[0] === 's' ? tf.sigmoid(a[0])
        : tf.add(a[0], a[1]);
    }));
    new Set(ins).forEach(j => { if (net.last[j] === i) { v[j].dispose(); v[j] = null; } });
  });
  const y = v[v.length - 1], d = await y.data();
  y.dispose();
  return d;
}

/* Loads the library and the model once. onProgress(bytesReceived) reports the download. */
let netReady = null;
function loadNet(onProgress) {
  return netReady ||= (async () => {
    const lib = new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js';
      s.onload = ok; s.onerror = () => no(new Error('library'));
      document.head.append(s);
    });
    const res = await fetch('cutout-model.json');
    if (!res.ok) throw new Error('model');
    const rd = res.body.getReader(), parts = [];
    for (let n = 0, r; !(r = await rd.read()).done;) { parts.push(r.value); n += r.value.length; onProgress?.(n); }
    const model = JSON.parse(await new Blob(parts).text());
    await lib;
    await tf.ready();
    if (tf.getBackend() !== 'webgl') throw new Error('no graphics support');
    return buildNet(tf, model);
  })().catch(e => { netReady = null; throw e; });
}

/* Returns a 320 x 320 array (0..1) saying how likely each point of the canvas is the garment. */
async function segment(canvas, onProgress) {
  const net = await loadNet(onProgress), N = 320;
  const c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(canvas, 0, 0, N, N);
  const px = g.getImageData(0, 0, N, N).data, f = new Float32Array(N * N * 3);
  let max = 1;
  for (let i = 0; i < px.length; i++) if (i % 4 < 3 && px[i] > max) max = px[i];
  for (let i = 0; i < N * N; i++) {
    f[i * 3] = (px[i * 4] / max - 0.485) / 0.229;
    f[i * 3 + 1] = (px[i * 4 + 1] / max - 0.456) / 0.224;
    f[i * 3 + 2] = (px[i * 4 + 2] / max - 0.406) / 0.225;
  }
  const m = await runNet(tf, net, tf.tensor4d(f, [1, N, N, 3]));
  let lo = 1, hi = 0;
  for (const p of m) { if (p < lo) lo = p; if (p > hi) hi = p; }
  return m.map(p => (p - lo) / (hi - lo || 1));
}

/* Snaps a soft mask to the edges in the photo (a guided filter, He et al.). */
function refine(mask, px, w, h, r = 7, eps = 6e-4) {
  const n = w * h, I = new Float32Array(n);
  for (let i = 0; i < n; i++) I[i] = (px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114) / 255;
  const box = a => {
    const t = new Float32Array(n), o = new Float32Array(n);
    for (let y = 0; y < h; y++) {
      let s = 0, c = 0; const b = y * w;
      for (let x = 0; x < Math.min(r, w); x++) { s += a[b + x]; c++; }
      for (let x = 0; x < w; x++) {
        if (x + r < w) { s += a[b + x + r]; c++; }
        if (x - r - 1 >= 0) { s -= a[b + x - r - 1]; c--; }
        t[b + x] = s / c;
      }
    }
    for (let x = 0; x < w; x++) {
      let s = 0, c = 0;
      for (let y = 0; y < Math.min(r, h); y++) { s += t[y * w + x]; c++; }
      for (let y = 0; y < h; y++) {
        if (y + r < h) { s += t[(y + r) * w + x]; c++; }
        if (y - r - 1 >= 0) { s -= t[(y - r - 1) * w + x]; c--; }
        o[y * w + x] = s / c;
      }
    }
    return o;
  };
  const mul = (a, b) => a.map((v, i) => v * b[i]);
  const mI = box(I), mP = box(mask), cIp = box(mul(I, mask)), cII = box(mul(I, I));
  const A = new Float32Array(n), B = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    A[i] = (cIp[i] - mI[i] * mP[i]) / (cII[i] - mI[i] * mI[i] + eps);
    B[i] = mP[i] - A[i] * mI[i];
  }
  const mA = box(A), mB = box(B), out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = Math.min(1, Math.max(0, (mA[i] * I[i] + mB[i] - 0.3) / 0.4));
    out[i] = t * t * (3 - 2 * t);
  }
  return out;
}

/* Spreads from the seed points across touching pixels of a similar colour. Returns a 0/1 map. */
function spread(px, w, h, seeds, tol, ok) {
  const hit = new Uint8Array(w * h), st = [];
  const T = tol * tol, L = (tol * 0.35 + 4) ** 2;
  const d = (i, r, g, b) => (px[i * 4] - r) ** 2 + (px[i * 4 + 1] - g) ** 2 + (px[i * 4 + 2] - b) ** 2;
  for (const s of seeds) if (!hit[s]) { hit[s] = 1; st.push(s, s); }
  while (st.length) {
    const from = st.pop(), i = st.pop(), x = i % w;
    const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w];
    for (const j of nb) {
      if (j < 0 || j >= w * h || hit[j] || (ok && !ok(j))) continue;
      if (d(j, px[from * 4], px[from * 4 + 1], px[from * 4 + 2]) < T && d(j, px[i * 4], px[i * 4 + 1], px[i * 4 + 2]) < L) { hit[j] = 1; st.push(j, from); }
    }
  }
  return hit;
}

/* Reads where and when a photo was taken from its EXIF block (JPEG, HEIC, PNG, WebP). */
async function photoMeta(file) {
  const out = { geo: null, date: null };
  try {
    const b = new Uint8Array(await file.slice(0, 1 << 20).arrayBuffer());
    let p = -1;
    for (let i = 0; i < b.length - 14; i++) {
      // "Exif\0\0" then a TIFF header
      if (b[i] === 69 && b[i + 1] === 120 && b[i + 2] === 105 && b[i + 3] === 102 && b[i + 4] === 0 && b[i + 5] === 0
        && ((b[i + 6] === 73 && b[i + 7] === 73) || (b[i + 6] === 77 && b[i + 7] === 77))) { p = i + 6; break; }
    }
    if (p < 0) return out;
    const v = new DataView(b.buffer, p), le = b[p] === 73;
    const u16 = o => v.getUint16(o, le), u32 = o => v.getUint32(o, le);
    const dir = o => { const t = {}; for (let i = 0, n = u16(o); i < n; i++) t[u16(o + 2 + i * 12)] = o + 2 + i * 12; return t; };
    const text = e => { const n = u32(e + 4), at = n > 4 ? u32(e + 8) : e + 8; let s = ''; for (let i = 0; i < n; i++) { const c = v.getUint8(at + i); if (!c) break; s += String.fromCharCode(c); } return s; };
    const top = dir(u32(4));
    if (top[0x8769]) { const ex = dir(u32(top[0x8769] + 8)); if (ex[0x9003]) out.date = text(ex[0x9003]).slice(0, 10).replace(/:/g, '-'); }
    if (top[0x8825]) {
      const g = dir(u32(top[0x8825] + 8));
      const deg = e => { const at = u32(e + 8); let s = 0; for (let i = 0; i < 3; i++) s += u32(at + i * 8) / (u32(at + i * 8 + 4) || 1) / 60 ** i; return s; };
      if (g[1] && g[2] && g[3] && g[4]) {
        const lat = deg(g[2]) * (text(g[1])[0] === 'S' ? -1 : 1), lng = deg(g[4]) * (text(g[3])[0] === 'W' ? -1 : 1);
        if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat || lng)) out.geo = { lat: +lat.toFixed(5), lng: +lng.toFixed(5) };
      }
    }
  } catch { /* no usable metadata */ }
  return out;
}
