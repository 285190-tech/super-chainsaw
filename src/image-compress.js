import { encodeRaster } from './codecs.js';

const FORMATS = new Map([
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['png', 'image/png'],
  ['webp', 'image/webp'],
]);
const OUTPUT_FORMATS = new Map([
  ['jpeg', { mimeType: 'image/jpeg', extension: '.jpg' }],
  ['png', { mimeType: 'image/png', extension: '.png' }],
  ['webp', { mimeType: 'image/webp', extension: '.webp' }],
  ['avif', { mimeType: 'image/avif', extension: '.avif' }],
]);

export function imageFormat(fileName) {
  const extension = fileName.split('.').pop()?.toLowerCase();
  return FORMATS.get(extension) || null;
}

export function isAnimatedPng(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 8) return false;
  const view = new DataView(buffer);
  let offset = 8;
  while (offset + 8 <= bytes.length) {
    const length = view.getUint32(offset, false);
    const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
    if (type === 'acTL') return true;
    if (type === 'IDAT' || offset + 12 + length > bytes.length) return false;
    offset += 12 + length;
  }
  return false;
}

export function isAnimatedWebp(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes.length < 12) return false;
  const view = new DataView(buffer);
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const type = String.fromCharCode(bytes[offset], bytes[offset + 1], bytes[offset + 2], bytes[offset + 3]);
    const length = view.getUint32(offset + 4, true);
    if (type === 'VP8X' && length > 0 && offset + 8 < bytes.length) return Boolean(bytes[offset + 8] & 0x02);
    if (type === 'ANIM' || type === 'ANMF') return true;
    if (offset + 8 + length > bytes.length) return false;
    offset += 8 + length + (length % 2);
  }
  return false;
}

export function optimizedFileName(fileName, outputFormat = 'original') {
  const dot = fileName.lastIndexOf('.');
  const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
  const extension = outputFormat === 'original'
    ? (dot > 0 ? fileName.slice(dot) : '')
    : OUTPUT_FORMATS.get(outputFormat)?.extension;
  if (outputFormat !== 'original' && !extension) throw new Error('Unsupported output format.');
  return `${stem}.optimized${extension}`;
}

export function chooseSmallerOutput(original, candidate) {
  return candidate.size < original.size ? candidate : original;
}

export async function encodeAtTargetSize(imageData, mimeType, quality, maxOutputBytes, encoder, onProgress = null) {
  const maxQuality = Math.max(0.2, Math.min(1, quality));
  let smallest = null;
  let encodePass = 0;
  const encode = async (candidateQuality) => {
    encodePass += 1;
    await onProgress?.(`Encoding quality pass ${encodePass}…`);
    const blob = new Blob([await encoder(imageData, mimeType, candidateQuality)], { type: mimeType });
    if (!smallest || blob.size < smallest.blob.size) smallest = { blob, quality: candidateQuality };
    return blob;
  };

  const first = await encode(maxQuality);
  if (first.size <= maxOutputBytes) {
    return { blob: first, quality: maxQuality, targetMet: true, attempts: 1 };
  }

  let low = 0.35;
  let high = maxQuality;
  let best = null;
  let attempts = 1;
  const searchIterations = maxQuality > low ? 7 : 0;
  for (let index = 0; index < searchIterations; index += 1) {
    const candidateQuality = (low + high) / 2;
    const candidate = await encode(candidateQuality);
    attempts += 1;
    if (candidate.size <= maxOutputBytes) {
      best = { blob: candidate, quality: candidateQuality };
      low = candidateQuality;
    } else {
      high = candidateQuality;
    }
  }
  if (best) return { ...best, targetMet: true, attempts };
  return { ...smallest, targetMet: false, attempts };
}

async function assertStaticImage(file, mimeType) {
  if (mimeType === 'image/png' || mimeType === 'image/webp') {
    // Animation control chunks appear before image data, so only a small prefix is needed.
    const header = await file.slice(0, 256 * 1024).arrayBuffer();
    const animated = mimeType === 'image/png' ? isAnimatedPng(header) : isAnimatedWebp(header);
    if (animated) {
      throw new Error('Animated images are not changed, to avoid dropping frames. Try a static JPEG, PNG, or WebP image.');
    }
  }
}

export async function compressImage(file, {
  quality = 0.82,
  maxDimension = null,
  outputFormat = 'original',
  jpegBackground = '#ffffff',
  encoder = encodeRaster,
  maxOutputBytes = null,
  onProgress = null,
} = {}) {
  const sourceMimeType = imageFormat(file.name);
  if (!sourceMimeType) throw new Error('Unsupported format. Choose a JPEG, PNG, or WebP image.');
  const targetMimeType = outputFormat === 'original'
    ? sourceMimeType
    : OUTPUT_FORMATS.get(outputFormat)?.mimeType;
  if (!targetMimeType) throw new Error('Choose JPEG, PNG, WebP, AVIF, or keep the original format.');
  if (maxDimension !== null && (!Number.isInteger(maxDimension) || maxDimension < 1)) {
    throw new RangeError('The maximum image dimension must be a positive whole number.');
  }
  if (maxOutputBytes !== null && (!Number.isInteger(maxOutputBytes) || maxOutputBytes < 1)) {
    throw new RangeError('The target file size must be a positive whole number of bytes.');
  }
  if (!/^#[0-9a-f]{6}$/i.test(jpegBackground)) throw new Error('Choose a valid JPEG background color.');
  await onProgress?.('Checking image data…');
  await assertStaticImage(file, sourceMimeType);

  let bitmap;
  let canvas;
  try {
    await onProgress?.('Decoding image…');
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    if (!bitmap.width || !bitmap.height) throw new Error('This image has no readable pixel data.');
    const scale = maxDimension === null
      ? 1
      : Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
    const initialWidth = Math.max(1, Math.round(bitmap.width * scale));
    const initialHeight = Math.max(1, Math.round(bitmap.height * scale));
    let targetWidth = initialWidth;
    let targetHeight = initialHeight;
    canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', {
      alpha: targetMimeType !== 'image/jpeg',
      willReadFrequently: true,
    });
    if (!context) throw new Error('This browser cannot prepare images for compression.');

    const lossyFormat = targetMimeType === 'image/jpeg' || targetMimeType === 'image/webp' || targetMimeType === 'image/avif';
    await onProgress?.(`Preparing ${initialWidth}×${initialHeight} pixels…`);
    let candidate;
    let targetResult = null;
    let resizeRounds = 0;
    const maxResizeRounds = maxOutputBytes === null ? 0 : 10;
    while (true) {
      if (resizeRounds > 0) await onProgress?.(`Resizing to ${targetWidth}×${targetHeight} to approach the size limit…`);
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      if (targetMimeType === 'image/jpeg') {
        context.fillStyle = jpegBackground;
        context.fillRect(0, 0, targetWidth, targetHeight);
      }
      context.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
      const imageData = context.getImageData(0, 0, targetWidth, targetHeight);
      targetResult = maxOutputBytes !== null && lossyFormat
        ? await encodeAtTargetSize(imageData, targetMimeType, quality, maxOutputBytes, encoder, onProgress)
        : null;
      if (!targetResult) await onProgress?.(`Encoding ${targetMimeType.replace('image/', '').toUpperCase()}…`);
      candidate = targetResult?.blob
        || new Blob([await encoder(imageData, targetMimeType, quality)], { type: targetMimeType });

      if (maxOutputBytes === null || candidate.size <= maxOutputBytes || resizeRounds >= maxResizeRounds
        || (targetWidth === 1 && targetHeight === 1)
        || (targetMimeType === sourceMimeType && initialWidth === bitmap.width
          && initialHeight === bitmap.height && file.size <= maxOutputBytes)) break;
      const estimatedScale = Math.sqrt(maxOutputBytes / candidate.size) * 0.97;
      const scaleDown = Math.max(0.2, Math.min(0.97, estimatedScale));
      const nextWidth = Math.max(1, Math.floor(targetWidth * scaleDown));
      const nextHeight = Math.max(1, Math.floor(targetHeight * scaleDown));
      if (nextWidth === targetWidth && nextHeight === targetHeight) break;
      targetWidth = nextWidth;
      targetHeight = nextHeight;
      resizeRounds += 1;
    }

    const converted = targetMimeType !== sourceMimeType;
    const resized = targetWidth !== bitmap.width || targetHeight !== bitmap.height;
    const autoResizedForTarget = targetWidth !== initialWidth || targetHeight !== initialHeight;
    const output = converted || resized ? candidate : chooseSmallerOutput(file, candidate);
    return {
      blob: output,
      mimeType: targetMimeType,
      converted,
      resized,
      targetMet: maxOutputBytes === null ? null : output.size <= maxOutputBytes,
      targetAttempts: targetResult?.attempts || 1,
      autoResizedForTarget,
      width: output === file ? bitmap.width : targetWidth,
      height: output === file ? bitmap.height : targetHeight,
      sourceWidth: bitmap.width,
      sourceHeight: bitmap.height,
      originalBytes: file.size,
      outputBytes: output.size,
      optimized: output !== file,
      quality: targetResult?.quality ?? quality,
    };
  } finally {
    bitmap?.close();
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}
