import assert from 'node:assert/strict';
import test from 'node:test';
import { unzipSync } from 'fflate';
import { archiveEntryPath, createImageArchive } from '../src/archive.js';

test('keeps selected-folder paths in a safe ZIP entry path', () => {
  const record = {
    file: { name: 'photo.jpg', webkitRelativePath: 'shoot/day one/photo.jpg' },
    downloadName: 'photo.optimized.webp',
  };
  assert.equal(archiveEntryPath(record), 'shoot/day one/photo.optimized.webp');
  assert.equal(archiveEntryPath({ file: { name: 'x.jpg', webkitRelativePath: '../x.jpg' }, downloadName: 'x.png' }), 'x.png');
});

test('streams image blobs into a valid ZIP archive and reports progress', async () => {
  const records = [
    {
      file: { name: 'first.png', webkitRelativePath: 'batch/first.png' },
      downloadName: 'first.optimized.png',
      outcome: { blob: new Blob([new TextEncoder().encode('first image data')]) },
    },
    {
      file: { name: 'second.webp', webkitRelativePath: 'batch/nested/second.webp' },
      downloadName: 'second.optimized.webp',
      outcome: { blob: new Blob([new TextEncoder().encode('second image data')]) },
    },
  ];
  const events = [];
  const archive = await createImageArchive(records, (event) => events.push(event));
  const files = unzipSync(new Uint8Array(await archive.arrayBuffer()));
  assert.equal(new TextDecoder().decode(files['batch/first.optimized.png']), 'first image data');
  assert.equal(new TextDecoder().decode(files['batch/nested/second.optimized.webp']), 'second image data');
  assert.ok(events.some((event) => event.phase === 'reading'));
  assert.ok(events.some((event) => event.phase === 'packing'));
});
