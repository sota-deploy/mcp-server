// Directory deploys on every OS (Phase 114).
// Run with: npm run build && node --test test/archive-directory.test.mjs
//
// CI runs this file on ubuntu-latest (with the whole suite) and on
// windows-latest, where the local MCP server (`npx -y @sota-io/mcp`) packs a
// folder whose paths come with "\". On Windows the archive is written in
// process (tarGzInProcess); on Linux and macOS by the system tar. The
// in-process writer is also tested here on Linux, against GNU tar.

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { readTar } from './lib/read-tar.mjs';

const { archiveDirectoryWithReport, archiveFromDirectory, collectEntries, tarGzInProcess } = await import(
  '../dist/lib/archive-builder.js'
);

const isWindows = process.platform === 'win32';
// Reads archives. Windows: its own bsdtar, not the GNU tar of Git for
// Windows that can come first on PATH (it reads C:\... as a remote host).
const TAR = isWindows ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

/** Write `rel` (with "/") below root, using the OS's own separators. */
function write(root, rel, content = 'x') {
  const abs = join(root, ...rel.split('/'));
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content);
}

function withTmp(prefix, fn) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Entry names (ASCII names only: tar prints others in the console code page). */
function listing(buf) {
  return withTmp('sota-list-', (tmp) => {
    const arch = join(tmp, 'out.tar.gz');
    writeFileSync(arch, buf);
    return execFileSync(TAR, ['-tzf', arch])
      .toString('utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .map((n) => n.replace(/\/$/, ''))
      .sort();
  });
}

/** Extract a tar.gz buffer with the system tar into a fresh directory and call fn(dir). */
function extracted(buf, fn) {
  return withTmp('sota-extract-', (tmp) => {
    const arch = join(tmp, 'out.tar.gz');
    const out = join(tmp, 'out');
    mkdirSync(out);
    writeFileSync(arch, buf);
    execFileSync(TAR, ['-xzf', arch, '-C', out]);
    return fn(out);
  });
}

function sampleApp(root) {
  write(root, 'package.json', '{"name":"app","scripts":{"start":"node src/server.js"}}');
  write(root, 'src/server.js', "require('./lib/util')\n");
  write(root, 'src/lib/util.js', 'module.exports = 42\n');
  write(root, 'public/img/logo.svg', '<svg/>');
  write(root, 'node_modules/dep/index.js', 'excluded');
  write(root, 'packages/web/node_modules/dep/index.js', 'excluded');
  write(root, '.git/config', 'excluded');
  write(root, '.env', 'SECRET=excluded');
  write(root, 'dist/bundle.js', 'ignored by .gitignore');
  // Saved by a Windows editor: CRLF line endings.
  write(root, '.gitignore', '# build output\r\ndist/\r\n');
}

const SAMPLE_ENTRIES = [
  './.gitignore',
  './package.json',
  './packages',
  './packages/web',
  './public',
  './public/img',
  './public/img/logo.svg',
  './src',
  './src/lib',
  './src/lib/util.js',
  './src/server.js',
];

test('directory with a nested folder: entry names use "/", node_modules and .git left out', () => {
  withTmp('sota-dir-', (root) => {
    sampleApp(root);
    const packed = archiveDirectoryWithReport(root);
    const names = listing(packed.archive);
    assert.deepEqual(names, SAMPLE_ENTRIES);
    for (const n of names) assert.ok(!n.includes('\\'), `backslash in entry ${n}`);
    assert.equal(packed.files, 5);
    assert.equal(packed.ignoreFile, '.gitignore');
  });
});

test('the directory argument works with "\\" and with "/" separators', () => {
  withTmp('sota-sep-', (root) => {
    sampleApp(root);
    const variants = [root, `${root}${sep}src${sep}..`];
    if (isWindows) {
      variants.push(root.replace(/\//g, '\\'), root.replace(/\\/g, '/'));
    }
    for (const v of variants) {
      assert.deepEqual(listing(archiveFromDirectory(v)), SAMPLE_ENTRIES, `directory ${v}`);
    }
  });
});

test('round trip: extracted files keep their folders and bytes', () => {
  withTmp('sota-rt-', (root) => {
    sampleApp(root);
    write(root, 'data/with space/report 2026.csv', 'a,b\r\n1,2\r\n');
    extracted(archiveFromDirectory(root), (out) => {
      assert.equal(readFileSync(join(out, 'src', 'lib', 'util.js'), 'utf8'), 'module.exports = 42\n');
      // CRLF content is uploaded unchanged (no line-ending conversion).
      assert.equal(readFileSync(join(out, 'data', 'with space', 'report 2026.csv'), 'utf8'), 'a,b\r\n1,2\r\n');
      assert.ok(!existsSync(join(out, 'node_modules')));
    });
  });
});

// readTar: a reader of the raw bytes (test/lib/read-tar.mjs), independent of
// a tar program: Windows' bsdtar turns UTF-8 names into the ANSI code page and
// skips what does not fit ("unreadable filename"), although the archive is
// fine (the build server reads it with Go's archive/tar).

test('file names outside ASCII and longer than 100 bytes survive', () => {
  withTmp('sota-utf8-', (root) => {
    const long = `${'verzeichnis-'.repeat(6)}/${'datei-mit-langem-namen-'.repeat(4)}.txt`;
    write(root, 'package.json', '{}');
    write(root, 'public/über-uns.html', '<p>ü</p>');
    write(root, 'public/日本語.txt', 'ja');
    write(root, long, 'long');
    // What this OS uses, and the in-process writer (Windows' path) everywhere.
    for (const buf of [archiveFromDirectory(root), tarGzInProcess(root, collectEntries(root).entries)]) {
      const entries = readTar(buf);
      assert.equal(entries.get('./public/über-uns.html')?.data, '<p>ü</p>', [...entries.keys()].join(', '));
      assert.equal(entries.get('./public/日本語.txt')?.data, 'ja');
      assert.equal(entries.get(`./${long}`)?.data, 'long');
      if (!isWindows) {
        // And an independent reader: the system tar (GNU tar in CI).
        extracted(buf, (out) => {
          assert.equal(readFileSync(join(out, 'public', 'über-uns.html'), 'utf8'), '<p>ü</p>');
          assert.equal(readFileSync(join(out, 'public', '日本語.txt'), 'utf8'), 'ja');
          assert.equal(readFileSync(join(out, ...long.split('/')), 'utf8'), 'long');
        });
      }
    }
  });
});

// The writer Windows uses, checked on every OS against the system tar.
test('tarGzInProcess: same entries as collectEntries, modes 0755/0644, readable by the system tar', () => {
  withTmp('sota-inproc-', (root) => {
    sampleApp(root);
    write(root, 'scripts/start.sh', '#!/bin/sh\nexec node src/server.js\n');
    const { entries } = collectEntries(root);
    const buf = tarGzInProcess(root, entries);
    assert.equal(buf[0], 0x1f);
    assert.equal(buf[1], 0x8b);
    assert.deepEqual(listing(buf), entries.slice().sort());
    extracted(buf, (out) => {
      assert.equal(readFileSync(join(out, 'src', 'lib', 'util.js'), 'utf8'), 'module.exports = 42\n');
      assert.equal(readFileSync(join(out, 'scripts', 'start.sh'), 'utf8'), '#!/bin/sh\nexec node src/server.js\n');
      if (!isWindows) {
        assert.equal(statSync(join(out, 'scripts', 'start.sh')).mode & 0o777, 0o755);
        assert.equal(statSync(join(out, 'package.json')).mode & 0o777, 0o644);
      }
    });
  });
});

test('tarGzInProcess: an empty file and a file of exactly one block', () => {
  withTmp('sota-blocks-', (root) => {
    write(root, 'empty.txt', '');
    write(root, 'block.bin', 'b'.repeat(512));
    const buf = tarGzInProcess(root, collectEntries(root).entries);
    extracted(buf, (out) => {
      assert.equal(readFileSync(join(out, 'empty.txt'), 'utf8'), '');
      assert.equal(readFileSync(join(out, 'block.bin'), 'utf8'), 'b'.repeat(512));
    });
  });
});
