import UPNG from 'upng-js';

export function encodeApngFrames(frameBuffers, width, height, colorCount = 128, delays = []) {
  if (!Array.isArray(frameBuffers) || frameBuffers.length < 2) throw new Error('An animation needs at least two frames.');
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) throw new RangeError('Frame dimensions must be positive whole numbers.');
  const paddedFrames = frameBuffers.map((buffer) => {
    const source = buffer instanceof ArrayBuffer ? new Uint8Array(buffer) : new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    if (source.byteLength < width * height * 4) throw new Error('A frame does not contain enough RGBA pixel data.');
    // UPNG allocates a fixed 100-byte APNG header allowance; pad tiny animations so tail chunks are not truncated.
    const padded = new Uint8Array(source.byteLength + 512);
    padded.set(source);
    return padded.buffer;
  });
  const safeDelays = frameBuffers.map((_, index) => Math.max(20, Number(delays[index]) || 100));
  return UPNG.encode(paddedFrames, width, height, colorCount, safeDelays);
}
