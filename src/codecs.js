let codecWorker;
let workerDisabled = false;
let requestId = 0;
const pendingRequests = new Map();

function failPendingRequests(error) {
  for (const { reject } of pendingRequests.values()) reject(error);
  pendingRequests.clear();
}

function getCodecWorker() {
  if (workerDisabled || typeof Worker === 'undefined') return null;
  if (codecWorker) return codecWorker;
  try {
    codecWorker = new Worker(new URL('./codec.worker.js', import.meta.url), { type: 'module' });
    codecWorker.onmessage = ({ data }) => {
      const pending = pendingRequests.get(data.id);
      if (!pending) return;
      pendingRequests.delete(data.id);
      if (data.error) pending.reject(new Error(data.error));
      else pending.resolve(data.buffer);
    };
    codecWorker.onerror = (event) => {
      event.preventDefault();
      const error = new Error(event.message || 'The image encoder worker stopped unexpectedly.');
      failPendingRequests(error);
      codecWorker?.terminate();
      codecWorker = null;
      workerDisabled = true;
    };
    return codecWorker;
  } catch {
    workerDisabled = true;
    return null;
  }
}

export async function encodeRasterDirect(imageData, mimeType, quality) {
  const qualityPercent = Math.round(Math.max(0.1, Math.min(1, quality)) * 100);
  if (mimeType === 'image/jpeg') {
    const { default: encode } = await import('@jsquash/jpeg/encode.js');
    return encode(imageData, {
      quality: qualityPercent,
      progressive: true,
      optimize_coding: true,
      trellis_multipass: true,
      trellis_opt_zero: true,
      trellis_opt_table: true,
      trellis_loops: 2,
      auto_subsample: true,
    });
  }
  if (mimeType === 'image/webp') {
    const { default: encode } = await import('@jsquash/webp/encode.js');
    return encode(imageData, {
      quality: qualityPercent,
      method: 6,
      exact: 1,
      alpha_quality: 100,
    });
  }
  if (mimeType === 'image/png') {
    const { default: optimise } = await import('@jsquash/oxipng/optimise.js');
    return optimise(imageData, {
      level: 4,
      interlace: false,
      optimiseAlpha: false,
    });
  }
  throw new Error('No encoder is available for this image format.');
}

export async function encodeRaster(imageData, mimeType, quality) {
  const worker = getCodecWorker();
  if (!worker) return encodeRasterDirect(imageData, mimeType, quality);

  const id = ++requestId;
  const pixels = imageData.data.slice().buffer;
  try {
    return await new Promise((resolve, reject) => {
      pendingRequests.set(id, { resolve, reject });
      try {
        worker.postMessage({
          id,
          width: imageData.width,
          height: imageData.height,
          pixels,
          mimeType,
          quality,
        }, [pixels]);
      } catch (error) {
        pendingRequests.delete(id);
        reject(error);
      }
    });
  } catch {
    return encodeRasterDirect(imageData, mimeType, quality);
  }
}
