import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import test from 'node:test';
import {
  chooseSmallerOutput,
  encodeAtTargetSize,
  compressImage,
  imageFormat,
  isAnimatedPng,
  isAnimatedWebp,
  optimizedFileName,
} from '../src/image-compress.js';

function animatedPngHeader() {
  return Uint8Array.from([
    137, 80, 78, 71, 13, 10, 26, 10,
    0, 0, 0, 8, 97, 99, 84, 76, 0, 0, 0, 1, 0, 0, 0, 2,
  ]).buffer;
}

function animatedWebpHeader() {
  return Uint8Array.from([
    82, 73, 70, 70, 30, 0, 0, 0, 87, 69, 66, 80,
    86, 80, 56, 88, 10, 0, 0, 0, 2,
  ]).buffer;
}

test('recognizes supported formats and preserves extensions in output names', () => {
  assert.equal(imageFormat('picture.JPG'), 'image/jpeg');
  assert.equal(imageFormat('picture.jpeg'), 'image/jpeg');
  assert.equal(imageFormat('picture.png'), 'image/png');
  assert.equal(imageFormat('picture.webp'), 'image/webp');
  assert.equal(imageFormat('animation.gif'), null);
  assert.equal(optimizedFileName('landscape.jpeg'), 'landscape.optimized.jpeg');
  assert.equal(optimizedFileName('landscape.jpeg', 'webp'), 'landscape.optimized.webp');
  assert.equal(optimizedFileName('portrait.png', 'jpeg'), 'portrait.optimized.jpg');
  assert.equal(optimizedFileName('portrait'), 'portrait.optimized');
});

test('detects animated PNG and WebP headers', () => {
  assert.equal(isAnimatedPng(animatedPngHeader()), true);
  assert.equal(isAnimatedWebp(animatedWebpHeader()), true);
  assert.equal(isAnimatedPng(new ArrayBuffer(32)), false);
  assert.equal(isAnimatedWebp(new ArrayBuffer(32)), false);
});

test('uses smaller encoded output and retains original when encoding grows', () => {
  const original = new Blob([new Uint8Array(10)]);
  const smaller = new Blob([new Uint8Array(4)]);
  const larger = new Blob([new Uint8Array(20)]);
  assert.equal(chooseSmallerOutput(original, smaller), smaller);
  assert.equal(chooseSmallerOutput(original, larger), original);
});

test('searches quality to fit a target size while keeping the best tested quality', async () => {
  const qualities = [];
  const result = await encodeAtTargetSize(
    { width: 1, height: 1 },
    'image/webp',
    0.9,
    500,
    async (_imageData, _mimeType, quality) => {
      qualities.push(quality);
      return new Uint8Array(Math.round(quality * 1000)).buffer;
    },
  );
  assert.equal(result.targetMet, true);
  assert.equal(result.attempts, 8);
  assert.ok(result.blob.size <= 500);
  assert.ok(result.quality > 0.45 && result.quality <= 0.51);
  assert.equal(qualities.length, 8);
});

test('reports an unattainable size target without inventing smaller output', async () => {
  const result = await encodeAtTargetSize(
    { width: 1, height: 1 },
    'image/jpeg',
    0.8,
    100,
    async () => new Uint8Array(200).buffer,
  );
  assert.equal(result.targetMet, false);
  assert.equal(result.blob.size, 200);
});

test('encodes a JPEG copy at the selected quality without changing dimensions', async (t) => {
  const oldCreateImageBitmap = globalThis.createImageBitmap;
  const oldDocument = globalThis.document;
  let receivedQuality;
  let wasClosed = false;
  globalThis.createImageBitmap = async () => ({
    width: 120,
    height: 80,
    close() { wasClosed = true; },
  });
  globalThis.document = {
    createElement(name) {
      assert.equal(name, 'canvas');
      return {
        width: 0,
        height: 0,
        getContext() { return { fillRect() {}, drawImage() {}, getImageData(_x, _y, width, height) { return { width, height, data: new Uint8ClampedArray(width * height * 4) }; } }; },
      };
    },
  };
  t.after(() => {
    if (oldCreateImageBitmap === undefined) delete globalThis.createImageBitmap;
    else globalThis.createImageBitmap = oldCreateImageBitmap;
    if (oldDocument === undefined) delete globalThis.document;
    else globalThis.document = oldDocument;
  });

  const result = await compressImage(new File([new Uint8Array(32)], 'photo.jpg'), {
    quality: 0.73,
    encoder: async (imageData, mimeType, quality) => {
      receivedQuality = quality;
      assert.equal(mimeType, 'image/jpeg');
      assert.equal(imageData.width, 120);
      return new Uint8Array(4).buffer;
    },
  });
  assert.equal(receivedQuality, 0.73);
  assert.equal(result.mimeType, 'image/jpeg');
  assert.equal(result.width, 120);
  assert.equal(result.height, 80);
  assert.equal(result.outputBytes, 4);
  assert.equal(result.optimized, true);
  assert.equal(wasClosed, true);
});

test('resizes down to the selected long edge and reports new dimensions', async (t) => {
  const oldCreateImageBitmap = globalThis.createImageBitmap;
  const oldDocument = globalThis.document;
  let canvas;
  let drawnDimensions;
  globalThis.createImageBitmap = async () => ({ width: 120, height: 80, close() {} });
  globalThis.document = {
    createElement() {
      canvas = {
        width: 0,
        height: 0,
        getContext() { return { fillRect() {}, drawImage(...args) { drawnDimensions = args.slice(-2); }, getImageData(_x, _y, width, height) { return { width, height, data: new Uint8ClampedArray(width * height * 4) }; } }; },
      };
      return canvas;
    },
  };
  t.after(() => {
    if (oldCreateImageBitmap === undefined) delete globalThis.createImageBitmap;
    else globalThis.createImageBitmap = oldCreateImageBitmap;
    if (oldDocument === undefined) delete globalThis.document;
    else globalThis.document = oldDocument;
  });

  const result = await compressImage(new File([new Uint8Array(32)], 'photo.jpg'), {
    quality: 0.8,
    maxDimension: 60,
    encoder: async (imageData) => {
      assert.equal(imageData.width, 60);
      assert.equal(imageData.height, 40);
      return new Uint8Array(4).buffer;
    },
  });
  assert.deepEqual(drawnDimensions, [60, 40]);
  assert.equal(result.sourceWidth, 120);
  assert.equal(result.sourceHeight, 80);
  assert.equal(result.width, 60);
  assert.equal(result.height, 40);
});

test('keeps explicitly resized output even when its encoded bytes grow', async (t) => {
  const oldCreateImageBitmap = globalThis.createImageBitmap;
  const oldDocument = globalThis.document;
  globalThis.createImageBitmap = async () => ({ width: 120, height: 80, close() {} });
  globalThis.document = {
    createElement() {
      return {
        width: 0,
        height: 0,
        getContext() { return { fillRect() {}, drawImage() {}, getImageData(_x, _y, width, height) { return { width, height, data: new Uint8ClampedArray(width * height * 4) }; } }; },
      };
    },
  };
  t.after(() => {
    if (oldCreateImageBitmap === undefined) delete globalThis.createImageBitmap;
    else globalThis.createImageBitmap = oldCreateImageBitmap;
    if (oldDocument === undefined) delete globalThis.document;
    else globalThis.document = oldDocument;
  });

  const source = new File([new Uint8Array(32)], 'photo.jpg');
  const result = await compressImage(source, {
    maxDimension: 60,
    encoder: async () => new Uint8Array(64).buffer,
  });
  assert.equal(result.resized, true);
  assert.equal(result.width, 60);
  assert.equal(result.height, 40);
  assert.equal(result.outputBytes, 64);
  assert.notEqual(result.blob, source);
});

test('automatically scales down when lossy quality alone cannot meet the size cap', async (t) => {
  const oldCreateImageBitmap = globalThis.createImageBitmap;
  const oldDocument = globalThis.document;
  globalThis.createImageBitmap = async () => ({ width: 120, height: 80, close() {} });
  globalThis.document = {
    createElement() {
      return {
        width: 0,
        height: 0,
        getContext() {
          return {
            fillRect() {},
            drawImage() {},
            getImageData(_x, _y, width, height) {
              return { width, height, data: new Uint8ClampedArray(width * height * 4) };
            },
          };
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

  let encodeAttempts = 0;
  const result = await compressImage(new File([new Uint8Array(32)], 'large.jpg'), {
    quality: 0.82,
    outputFormat: 'webp',
    maxOutputBytes: 25,
    encoder: async (imageData, _mimeType, quality) => {
      encodeAttempts += 1;
      return new Uint8Array(Math.ceil(imageData.width * imageData.height * quality / 100)).buffer;
    },
  });
  assert.equal(result.targetMet, true);
  assert.ok(encodeAttempts <= 16, `expected adaptive resizing to avoid excessive encodes, got ${encodeAttempts}`);
  assert.equal(result.autoResizedForTarget, true);
  assert.ok(result.outputBytes <= 25);
  assert.ok(result.width < result.sourceWidth);
  assert.ok(result.height < result.sourceHeight);
});

test('converts to JPEG with the chosen matte, even when conversion grows the file', async (t) => {
  const oldCreateImageBitmap = globalThis.createImageBitmap;
  const oldDocument = globalThis.document;
  let fillStyle;
  let filled = false;
  let requestedType;
  globalThis.createImageBitmap = async () => ({ width: 20, height: 10, close() {} });
  globalThis.document = {
    createElement() {
      return {
        width: 0,
        height: 0,
        getContext() {
          return {
            set fillStyle(value) { fillStyle = value; },
            fillRect() { filled = true; },
            drawImage() {},
            getImageData(_x, _y, width, height) { return { width, height, data: new Uint8ClampedArray(width * height * 4) }; },
          };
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

  const source = new File([new Uint8Array(32)], 'alpha.png');
  const result = await compressImage(source, {
    quality: 0.8,
    outputFormat: 'jpeg',
    jpegBackground: '#ff0000',
    encoder: async (_pixels, mimeType) => {
      requestedType = mimeType;
      return new Uint8Array(64).buffer;
    },
  });
  assert.equal(requestedType, 'image/jpeg');
  assert.equal(fillStyle, '#ff0000');
  assert.equal(filled, true);
  assert.equal(result.mimeType, 'image/jpeg');
  assert.equal(result.converted, true);
  assert.equal(result.outputBytes, 64);
  assert.notEqual(result.blob, source);
});

test('rejects animated images instead of silently dropping frames', async () => {
  const file = new File([animatedPngHeader()], 'motion.png', { type: 'image/png' });
  await assert.rejects(compressImage(file), /Animated images are not changed/);
});
