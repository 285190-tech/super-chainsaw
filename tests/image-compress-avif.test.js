import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import test from 'node:test';
import { compressImage } from '../src/image-compress.js';

test('converts to AVIF with the selected quality and correct MIME type', async (t) => {
  const oldCreateImageBitmap = globalThis.createImageBitmap;
  const oldDocument = globalThis.document;
  globalThis.createImageBitmap = async () => ({ width: 16, height: 12, close() {} });
  globalThis.document = {
    createElement() {
      return {
        width: 0,
        height: 0,
        getContext() {
          return { drawImage() {}, getImageData(_x, _y, width, height) { return { width, height, data: new Uint8ClampedArray(width * height * 4) }; } };
        },
      };
    },
  };
  t.after(() => {
    if (oldCreateImageBitmap === undefined) delete globalThis.createImageBitmap;
    else globalThis.createImageBitmap = oldCreateImageBitmap;
    if (oldDocument === undefined) delete globalThis.document;
    else globalThis.document = oldDocument;
  });

  const progress = [];
  const result = await compressImage(new File([new Uint8Array(10)], 'photo.jpg'), {
    outputFormat: 'avif',
    quality: 0.71,
    onProgress: (stage) => progress.push(stage),
    encoder: async (_pixels, mimeType, quality) => {
      assert.equal(mimeType, 'image/avif');
      assert.equal(quality, 0.71);
      return new Uint8Array([0, 1, 2]).buffer;
    },
  });
  assert.equal(result.mimeType, 'image/avif');
  assert.equal(result.converted, true);
  assert.equal(result.blob.type, 'image/avif');
  assert.deepEqual(progress, [
    'Checking image data…',
    'Decoding image…',
    'Preparing 16×12 pixels…',
    'Encoding AVIF…',
  ]);
});
