// I9 (Phase 114 review): inline `files` names that Windows cannot write.
// Run with: npm run build && node --test test/inline-paths-windows.test.mjs
//
// On Windows the local MCP server writes inline files to disk before packing
// them: "a:b" would write the alternate data stream "b" of the file "a",
// CON/NUL/COM1... open a device, and a trailing dot or space is dropped.
// The hosted server runs on Linux, where these are ordinary names.

import test from 'node:test';
import assert from 'node:assert/strict';

const { sanitiseInlinePath, archiveFromFiles, ArchiveBuilderError } = await import('../dist/lib/archive-builder.js');

const BAD_ON_WINDOWS = [
  'index.js:secret',
  'C:\\Windows\\win.ini',
  'src/a:b.js',
  'CON',
  'con.txt',
  'Nul.js',
  'aux.tar.gz',
  'public/PRN',
  'COM1',
  'com9.log',
  'LPT1.txt',
  'lpt3',
  'COM¹.txt',
  'CONIN$',
  'nul .txt',
  'dir./a.js',
  'a.js ',
  'what?.html',
  'a<b>.txt',
  'a|b',
  'a"b',
  'a*b',
  'tab\there',
];

const GOOD_ON_WINDOWS = [
  'index.js',
  'src/console.js',
  'CONFIG.json',
  'com10.txt',
  'lpt.txt',
  'public/con-tact.html',
  'nul_.js',
  'über-uns.html',
  'a b/c.d.e',
];

test('sanitiseInlinePath refuses Windows-only bad names on Windows', () => {
  for (const p of BAD_ON_WINDOWS) {
    assert.throws(
      () => sanitiseInlinePath(p, 'win32'),
      (err) => err instanceof ArchiveBuilderError && err.code === 'bad_path',
      `win32 accepted ${JSON.stringify(p)}`,
    );
  }
  for (const p of GOOD_ON_WINDOWS) {
    assert.doesNotThrow(() => sanitiseInlinePath(p, 'win32'), `win32 refused ${JSON.stringify(p)}`);
  }
});

test('sanitiseInlinePath keeps those names on Linux (the hosted server)', () => {
  for (const p of ['index.js:secret', 'con.txt', 'aux/index.js', 'a.js ', 'what?.html']) {
    assert.doesNotThrow(() => sanitiseInlinePath(p, 'linux'), `linux refused ${JSON.stringify(p)}`);
  }
});

test('the message names the segment and the reason', () => {
  assert.throws(() => sanitiseInlinePath('public/aux.html', 'win32'), /"aux\.html" is a reserved device name on Windows/);
  assert.throws(() => sanitiseInlinePath('a.js:x', 'win32'), /character Windows does not allow/);
});

test('archiveFromFiles on this OS refuses a device name only on Windows', () => {
  const files = { 'package.json': '{}', 'aux.js': 'x', 'src/index.js:stream': 'y' };
  if (process.platform === 'win32') {
    assert.throws(() => archiveFromFiles(files), (err) => err.code === 'bad_path');
  } else {
    assert.ok(archiveFromFiles(files).length > 0);
  }
});
