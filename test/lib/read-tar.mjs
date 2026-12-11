// Minimal tar.gz reader (ustar + PAX path + GNU long names), independent of
// a tar program: Windows' bsdtar prints and extracts names in the ANSI code
// page, so only a reader of the raw bytes can tell whether an archive holds
// the exact UTF-8 name the build server (Go's archive/tar) will see.
//
// As a module: readTar(gzBuffer) -> Map<name, { type, data }>.
// As a script: node test/lib/read-tar.mjs <file.tar.gz> prints the entry
// names as a JSON array (UTF-8, \u escapes for anything outside ASCII).

import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

export function readTar(gz) {
  const buf = gunzipSync(gz);
  const out = new Map();
  let pax = null;
  for (let off = 0; off + 512 <= buf.length; ) {
    const h = buf.subarray(off, off + 512);
    if (h.every((b) => b === 0)) break;
    const str = (a, n) => h.subarray(a, a + n).toString('utf8').replace(/\0.*$/s, '');
    const size = parseInt(str(124, 12).trim() || '0', 8);
    const type = String.fromCharCode(h[156]);
    const data = buf.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') {
      pax = Object.fromEntries(
        [...data.toString('utf8').matchAll(/\d+ ([^=]+)=([^\n]*)\n/g)].map((m) => [m[1], m[2]]),
      );
      continue;
    }
    if (type === 'g') continue; // global PAX header (bsdtar may write one)
    if (type === 'L') {
      // GNU tar's long name entry (Linux packs with GNU tar).
      pax = { path: data.toString('utf8').replace(/\0.*$/s, '') };
      continue;
    }
    // ustar splits long names into prefix (offset 345) and name.
    const prefix = h.subarray(257, 263).toString('latin1').startsWith('ustar') ? str(345, 155) : '';
    const name = pax?.path ?? (prefix ? `${prefix}/${str(0, 100)}` : str(0, 100));
    pax = null;
    out.set(name, { type, data: data.toString('utf8') });
  }
  return out;
}

if ((process.argv[1] || '').replace(/\\/g, '/').endsWith('/test/lib/read-tar.mjs')) {
  const names = [...readTar(readFileSync(process.argv[2])).keys()];
  // JSON.stringify keeps non-ASCII as is; escape it so a console code page
  // cannot garble the output.
  process.stdout.write(JSON.stringify(names).replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`) + '\n');
}
