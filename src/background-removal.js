import { imageFormat, isAnimatedPng, isAnimatedWebp } from './image-compress.js';

const MODEL_URL = 'https://huggingface.co/djwild/remove-bg/resolve/main/u2netp.onnx';
const MODEL_CACHE = 'super-chainsaw-models-v1';
const MODEL_SIZE = 320;
const mean = [0.485, 0.456, 0.406];
const std = [0.229, 0.224, 0.225];
let sessionPromise;
let sessionRetryAfter = 0;
let lastSessionError;

async function readModel(onProgress) {
  if ('caches' in globalThis) {
    try {
      const cached = await (await caches.open(MODEL_CACHE)).match(MODEL_URL);
      if (cached) {
        onProgress?.('Segmentation model ready · loaded from this device');
        return cached.arrayBuffer();
      }
    } catch {
      // Cache Storage can be disabled in private browsing; a regular fetch still works.
    }
  }

  onProgress?.('Downloading the segmentation model…');
  let response;
  try {
    response = await fetch(MODEL_URL);
  } catch {
    throw new Error('Could not reach the model host. Connect to the internet for the first use, then try again.');
  }
  if (!response.ok) throw new Error(`Could not download the background-removal model (${response.status}).`);
  const total = Number(response.headers.get('content-length')) || 0;
  if (!response.body) return response.arrayBuffer();

  const reader = response.body.getReader();
  const chunks = [];
  let loaded = 0;
  let lastProgressAt = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    const now = Date.now();
    if (now - lastProgressAt > 350) {
      lastProgressAt = now;
      onProgress?.(total
        ? `Downloading model · ${(loaded / 1048576).toFixed(1)} / ${(total / 1048576).toFixed(1)} MB`
        : `Downloading model · ${(loaded / 1048576).toFixed(1)} MB`);
    }
  }
  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  chunks.length = 0;
  if ('caches' in globalThis) {
    try {
      const cache = await caches.open(MODEL_CACHE);
      await cache.put(MODEL_URL, new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream' } }));
    } catch {
      // Keep working even when persistent browser storage is unavailable.
    }
  }
  return bytes.buffer;
}

async function getSession(onProgress) {
  if (!sessionPromise && Date.now() < sessionRetryAfter) throw lastSessionError;
  if (!sessionPromise) {
    sessionPromise = (async () => {
      onProgress?.('Loading the on-device inference engine…');
      const ort = await import('onnxruntime-web/wasm');
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = true;
      const model = await readModel(onProgress);
      onProgress?.('Preparing the background-removal model…');
      const session = await ort.InferenceSession.create(model, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      });
      return { ort, session };
    })().catch((error) => {
      sessionPromise = undefined;
      lastSessionError = error;
      sessionRetryAfter = Date.now() + 5000;
      throw error;
    });
  }
  return sessionPromise;
}

async function rejectAnimated(file, mimeType) {
  if (mimeType === 'image/png' || mimeType === 'image/webp') {
    const header = await file.slice(0, 256 * 1024).arrayBuffer();
    const animated = mimeType === 'image/png' ? isAnimatedPng(header) : isAnimatedWebp(header);
    if (animated) throw new Error('Animated images are not supported for background removal; no frames were changed.');
  }
}

function makeInputTensor(ort, bitmap) {
  const canvas = document.createElement('canvas');
  canvas.width = MODEL_SIZE;
  canvas.height = MODEL_SIZE;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('This browser could not prepare the image for background removal.');
  const scale = Math.min(MODEL_SIZE / bitmap.width, MODEL_SIZE / bitmap.height);
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const x = Math.floor((MODEL_SIZE - width) / 2);
  const y = Math.floor((MODEL_SIZE - height) / 2);
  context.fillStyle = `rgb(${Math.round(mean[0] * 255)}, ${Math.round(mean[1] * 255)}, ${Math.round(mean[2] * 255)})`;
  context.fillRect(0, 0, MODEL_SIZE, MODEL_SIZE);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, x, y, width, height);
  const pixels = context.getImageData(0, 0, MODEL_SIZE, MODEL_SIZE).data;
  canvas.width = 0;
  canvas.height = 0;
  const planeSize = MODEL_SIZE * MODEL_SIZE;
  const input = new Float32Array(planeSize * 3);
  for (let pixel = 0; pixel < planeSize; pixel += 1) {
    input[pixel] = (pixels[pixel * 4] / 255 - mean[0]) / std[0];
    input[planeSize + pixel] = (pixels[pixel * 4 + 1] / 255 - mean[1]) / std[1];
    input[planeSize * 2 + pixel] = (pixels[pixel * 4 + 2] / 255 - mean[2]) / std[2];
  }
  return {
    tensor: new ort.Tensor('float32', input, [1, 3, MODEL_SIZE, MODEL_SIZE]),
    contentRect: { x, y, width, height },
  };
}

function encodeTransparentPng(bitmap, maskData, threshold, contentRect) {
  const sourceCanvas = document.createElement('canvas');
  sourceCanvas.width = bitmap.width;
  sourceCanvas.height = bitmap.height;
  const sourceContext = sourceCanvas.getContext('2d');
  if (!sourceContext) throw new Error('This browser could not create a transparent output image.');
  sourceContext.drawImage(bitmap, 0, 0);

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = MODEL_SIZE;
  maskCanvas.height = MODEL_SIZE;
  const maskContext = maskCanvas.getContext('2d');
  if (!maskContext) throw new Error('This browser could not create the segmentation mask.');
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < maskData.length; i += 1) {
    min = Math.min(min, maskData[i]);
    max = Math.max(max, maskData[i]);
  }
  const range = max - min || 1;
  const maskPixels = new Uint8ClampedArray(MODEL_SIZE * MODEL_SIZE * 4);
  for (let i = 0; i < maskData.length; i += 1) {
    const confidence = Math.max(0, Math.min(1, (maskData[i] - min) / range));
    const edge = Math.max(0, Math.min(1, (confidence - threshold) / (1 - threshold)));
    const softened = edge * edge * (3 - 2 * edge);
    const alpha = Math.round(softened * 255);
    const pixel = i * 4;
    maskPixels[pixel] = 255;
    maskPixels[pixel + 1] = 255;
    maskPixels[pixel + 2] = 255;
    maskPixels[pixel + 3] = alpha;
  }
  maskContext.putImageData(new ImageData(maskPixels, MODEL_SIZE, MODEL_SIZE), 0, 0);

  sourceContext.imageSmoothingEnabled = true;
  sourceContext.imageSmoothingQuality = 'high';
  sourceContext.globalCompositeOperation = 'destination-in';
  sourceContext.drawImage(
    maskCanvas,
    contentRect.x,
    contentRect.y,
    contentRect.width,
    contentRect.height,
    0,
    0,
    bitmap.width,
    bitmap.height,
  );
  maskCanvas.width = 0;
  maskCanvas.height = 0;
  return new Promise((resolve, reject) => {
    sourceCanvas.toBlob((blob) => {
      sourceCanvas.width = 0;
      sourceCanvas.height = 0;
      if (blob) resolve(blob);
      else reject(new Error('Could not encode the transparent PNG.'));
    }, 'image/png');
  });
}

export async function removeBackground(file, { threshold = 0.08, onProgress } = {}) {
  const mimeType = imageFormat(file.name);
  if (!mimeType) throw new Error('Choose a JPEG, PNG, or WebP image.');
  if (!Number.isFinite(threshold) || threshold < 0 || threshold > 0.35) throw new RangeError('Edge cleanup must be between 0% and 35%.');
  onProgress?.('Checking image data…');
  await rejectAnimated(file, mimeType);
  const { ort, session } = await getSession(onProgress);
  let bitmap;
  try {
    await onProgress?.('Decoding image…');
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    if (!bitmap.width || !bitmap.height) throw new Error('This image has no readable pixel data.');
    await onProgress?.('Preparing a 320 px subject mask…');
    const { tensor, contentRect } = makeInputTensor(ort, bitmap);
    const feeds = { [session.inputNames[0]]: tensor };
    await onProgress?.('Running the local subject model…');
    const output = await session.run(feeds);
    const mask = output[session.outputNames[0]]?.data;
    if (!(mask instanceof Float32Array)) throw new Error('The background-removal model returned an unexpected mask.');
    await onProgress?.('Applying the mask to full-resolution pixels…');
    const blob = await encodeTransparentPng(bitmap, mask, threshold, contentRect);
    return {
      blob,
      width: bitmap.width,
      height: bitmap.height,
      sourceWidth: bitmap.width,
      sourceHeight: bitmap.height,
      originalBytes: file.size,
      outputBytes: blob.size,
      mimeType: 'image/png',
      converted: true,
    };
  } catch (error) {
    if (error instanceof Error && /memory|allocate|out of/i.test(error.message)) {
      throw new Error('This image is too large for available browser memory. Try a smaller image.');
    }
    throw error;
  } finally {
    bitmap?.close();
  }
}
