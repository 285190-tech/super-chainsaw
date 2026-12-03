import gifenc from 'gifenc';

const { GIFEncoder, quantize, applyPalette } = gifenc;

export async function encodeGifFrames(frames, colorCount = 128, onProgress = () => {}) {
  if (!Array.isArray(frames) || frames.length < 2) throw new Error('An animation needs at least two frames.');
  const encoder = GIFEncoder();
  for (let index = 0; index < frames.length; index += 1) {
    const { buffer, width, height, delay = 100 } = frames[index];
    const pixels = new Uint8ClampedArray(buffer);
    const palette = quantize(pixels, colorCount, { format: 'rgba4444', oneBitAlpha: true, clearAlpha: true });
    const indexed = applyPalette(pixels, palette, 'rgba4444');
    const transparentIndex = palette.findIndex((color) => color.length > 3 && color[3] < 128);
    encoder.writeFrame(indexed, width, height, {
      palette,
      transparent: transparentIndex >= 0,
      transparentIndex: Math.max(0, transparentIndex),
      delay: Math.max(20, delay || 100),
      repeat: index === 0 ? 0 : undefined,
      dispose: 1,
    });
    if (index % 4 === 0 || index === frames.length - 1) {
      onProgress(index + 1, frames.length);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  encoder.finish();
  return encoder.bytes();
}
