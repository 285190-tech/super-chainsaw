import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeRaster } from '../src/codecs.js';

test('recycles transferred pixel memory across repeated quality encodes', async (t) => {
  const previousWorker = globalThis.Worker;
  const postedPixels = [];
  class FakeWorker {
    postMessage(message) {
      postedPixels.push(message.pixels);
      queueMicrotask(() => this.onmessage({ data: {
        id: message.id,
        buffer: new Uint8Array([message.quality * 100]).buffer,
        pixels: message.pixels,
      } }));
    }
    terminate() {}
  }
  globalThis.Worker = FakeWorker;
  t.after(() => {
    if (previousWorker === undefined) delete globalThis.Worker;
    else globalThis.Worker = previousWorker;
  });

  const imageData = { width: 2, height: 2, data: new Uint8ClampedArray(16) };
  const first = await encodeRaster(imageData, 'image/webp', 0.8);
  const second = await encodeRaster(imageData, 'image/webp', 0.7);
  assert.equal(new Uint8Array(first)[0], 80);
  assert.equal(new Uint8Array(second)[0], 70);
  assert.equal(postedPixels.length, 2);
  assert.equal(postedPixels[0], postedPixels[1], 'the worker-returned buffer is reused, not recopied');
});
