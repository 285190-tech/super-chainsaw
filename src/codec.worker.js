import { encodeRasterDirect } from './codecs.js';

self.addEventListener('message', async ({ data }) => {
  const { id, width, height, pixels, mimeType, quality } = data;
  try {
    const imageData = new ImageData(new Uint8ClampedArray(pixels), width, height);
    const buffer = await encodeRasterDirect(imageData, mimeType, quality);
    self.postMessage({ id, buffer, pixels }, [buffer, pixels]);
  } catch (error) {
    self.postMessage({ id, error: error.message || 'The image encoder failed.', pixels }, [pixels]);
  }
});
