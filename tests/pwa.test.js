import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
import test from 'node:test';

const manifest = JSON.parse(await readFile(new URL('../public/manifest.webmanifest', import.meta.url), 'utf8'));

test('PWA manifest has installable icons and stays scoped to the app', async () => {
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.display, 'standalone');
  for (const icon of manifest.icons.filter((item) => item.type === 'image/png')) {
    await access(new URL(`../public/${icon.src.replace(/^\.\//, '')}`, import.meta.url));
  }
});

test('offline worker limits runtime caching to same-origin GET assets', async () => {
  const worker = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');
  assert.match(worker, /request\.method !== 'GET'/);
  assert.match(worker, /url\.origin !== self\.location\.origin/);
  assert.match(worker, /MAX_CACHED_RESPONSE_BYTES/);
  assert.match(worker, /cache\.put\(url\.href, response\)/);
});
