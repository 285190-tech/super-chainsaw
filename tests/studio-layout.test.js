import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const css = await readFile(new URL('../src/studio.css', import.meta.url), 'utf8');
const main = await readFile(new URL('../src/main.js', import.meta.url), 'utf8');

test('starts in the quiet studio state and progressively reveals the results column', () => {
  assert.match(html, /id="studio-results" hidden/);
  assert.match(html, /id="studio-compare"[^>]*hidden/);
  assert.match(html, /<details class="fine-tune" id="fine-tune">/);
  assert.match(html, /Fine-Tune Settings/);
  assert.match(main, /studioResults\.hidden = selectedFiles\.length === 0/);
  assert.match(main, /studioGrid\.classList\.toggle\('has-files'/);
});

test('uses the two-column studio layout and emphasizes net savings', () => {
  assert.match(css, /grid-template-columns:\s*minmax\(0,\s*1\.88fr\) minmax\(290px,\s*\.98fr\)/);
  assert.match(css, /position:\s*sticky/);
  assert.match(css, /\.size-change-badge\.is-saved/);
  assert.match(css, /\.studio-results \.result-all/);
});
