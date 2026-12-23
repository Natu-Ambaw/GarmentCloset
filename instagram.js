/* Reads an Instagram "Export your information" download (JSON format) on the viewer's own device.
   Accepts the .zip files as they are, or the files of an unzipped folder. */
async function zipEntries(file) {
  const view = async (a, b) => new DataView(await file.slice(a, b).arrayBuffer());
  const from = Math.max(0, file.size - 66000), tail = await view(from, file.size);
  let e = tail.byteLength - 22;
  while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip');
  const big = (v, o) => Number(v.getBigUint64(o, true));
  let count = tail.getUint16(e + 10, true), size = tail.getUint32(e + 12, true), at = tail.getUint32(e + 16, true);
  if ((at === 0xffffffff || count === 0xffff || size === 0xffffffff) && e >= 20 && tail.getUint32(e - 20, true) === 0x07064b50) {
    const p = big(tail, e - 12), z = await view(p, p + 56);
    count = big(z, 32); size = big(z, 40); at = big(z, 48);
  }
  const d = await view(at, at + size), out = [], text = new TextDecoder();
  for (let p = 0, i = 0; i < count && p + 46 <= d.byteLength; i++) {
    const method = d.getUint16(p + 10, true), nl = d.getUint16(p + 28, true), xl = d.getUint16(p + 30, true), cl = d.getUint16(p + 32, true);
    let packed = d.getUint32(p + 20, true), full = d.getUint32(p + 24, true), off = d.getUint32(p + 42, true);
    const path = text.decode(new Uint8Array(d.buffer, d.byteOffset + p + 46, nl));
    for (let x = p + 46 + nl, end = x + xl; x + 4 <= end; x += 4 + d.getUint16(x + 2, true)) {
      if (d.getUint16(x, true) !== 1) continue;
      let q = x + 4;
      if (full === 0xffffffff) { full = big(d, q); q += 8; }
      if (packed === 0xffffffff) { packed = big(d, q); q += 8; }
      if (off === 0xffffffff) off = big(d, q);
    }
    if (!path.endsWith('/')) out.push([path, async () => {
      const h = await view(off, off + 30), start = off + 30 + h.getUint16(26, true) + h.getUint16(28, true), raw = file.slice(start, start + packed);
      return method === 0 ? raw : new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
    }]);
    p += 46 + nl + xl + cl;
  }
  return out;
}

/* Resolves {photos, reason}. A photo is {id, at, slide, slides, caption, blob()}; at is in milliseconds. */
async function readInstagram(files) {
  const all = [];
  for (const f of files) {
    if (/\.zip$/i.test(f.name) || /zip/.test(f.type)) all.push(...await zipEntries(f));
    else all.push([f.webkitRelativePath || f.name, async () => f]);
  }
  const short = p => p.split('/').slice(-2).join('/'), media = new Map(all.map(([p, get]) => [short(p), get]));
  const lists = all.filter(([p]) => /(^|\/)posts?(_\d+)?\.json$/i.test(p));
  if (!lists.length) return { photos: [], reason: all.some(([p]) => /(^|\/)posts?(_\d+)?\.html$/i.test(p)) ? 'html' : 'none' };
  // Instagram writes text as UTF-8 bytes in Latin-1 characters
  const fix = s => { s = String(s || ''); try { return /[^\x00-\xff]/.test(s) ? s : new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(s, c => c.charCodeAt(0))); } catch { return s; } };
  const posts = [];
  const walk = o => {
    if (Array.isArray(o)) return o.forEach(walk);
    if (!o || typeof o !== 'object') return;
    const m = Array.isArray(o.media) ? o.media.filter(x => x?.uri) : [];
    if (m.length) posts.push({ at: o.creation_timestamp || o.timestamp || m[0].creation_timestamp, text: o.title || m[0].title || o.label_values?.find(l => l.label === 'Caption')?.value, media: m });
    else if (typeof o.uri === 'string' && o.creation_timestamp) posts.push({ at: o.creation_timestamp, text: o.title, media: [o] });
    else Object.values(o).forEach(walk);
  };
  for (const [, get] of lists) walk(JSON.parse(await (await get()).text()));
  const photos = [], seen = new Set(); let missing = 0;
  for (const p of posts) p.media.forEach((m, i) => {
    if (/\.(mp4|mov|webm)$/i.test(m.uri) || !Number(p.at)) return;
    const get = media.get(short(m.uri)); if (!get) { missing++; return; }
    let id = `ig-${Number(p.at)}-${i + 1}`; if (seen.has(id)) id += '-' + m.uri.split('/').pop().replace(/[^\w-]/g, '').slice(0, 60);
    if (seen.has(id)) return; seen.add(id);
    photos.push({ id, at: Number(p.at) * 1000, slide: i + 1, slides: p.media.length, caption: fix(p.text).slice(0, 2200), blob: get });
  });
  photos.sort((a, b) => b.at - a.at || a.slide - b.slide);
  return { photos, missing, reason: photos.length ? '' : missing ? 'missing' : 'none' };
}
