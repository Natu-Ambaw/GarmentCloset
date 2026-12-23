/* Backup files: a plain .zip holding closet.json and a photos folder. */
const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
async function makeZip(files) { // files: [[path, Blob], ...]
  const parts = [], dir = [], enc = new TextEncoder(); let at = 0, dirSize = 0;
  for (const [path, blob] of files) {
    const b = new Uint8Array(await blob.arrayBuffer()), name = enc.encode(path); let c = -1;
    for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8);
    const head = (sig, size, off) => {
      const h = new DataView(new ArrayBuffer(size)); let p = off ? 6 : 4;
      h.setUint32(0, sig, true); if (off) h.setUint16(4, 20, true);
      h.setUint16(p, 20, true); h.setUint16(p + 2, 0x800, true); h.setUint16(p + 8, 0x5c21, true); // UTF-8 names, a fixed valid date
      h.setUint32(p + 10, c >>> 0, true); h.setUint32(p + 14, b.length, true); h.setUint32(p + 18, b.length, true); h.setUint16(p + 22, name.length, true);
      return h;
    };
    const local = head(0x04034b50, 30, false), central = head(0x02014b50, 46, true); central.setUint32(42, at, true);
    parts.push(local, name, blob); dir.push(central, name); at += 30 + name.length + b.length; dirSize += 46 + name.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, dirSize, true); end.setUint32(16, at, true);
  return new Blob([...parts, ...dir, end], { type: 'application/zip' });
}
