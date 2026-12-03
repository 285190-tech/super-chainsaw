import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { encodeGifFrames } from '../src/animated-gif.js';
import { encodeApngFrames } from '../src/animated-apng.js';
import { parseGIF, decompressFrames } from 'gifuct-js';
import UPNG from 'upng-js';

const rgbaFrame = (color, transparent = false) => {
  const pixels = new Uint8Array(4 * 4 * 4);
  for (let i = 0; i < 16; i += 1) {
    pixels.set([...color, transparent && i === 0 ? 0 : 255], i * 4);
  }
  return pixels.buffer;
};

test('Discord GIF optimization keeps multiple frames and their timing', async () => {
  const bytes = await encodeGifFrames([
    { buffer: rgbaFrame([240, 45, 50], true), width: 4, height: 4, delay: 80 },
    { buffer: rgbaFrame([30, 180, 95]), width: 4, height: 4, delay: 120 },
  ], 64);
  const parsed = parseGIF(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const frames = decompressFrames(parsed, true);
  assert.equal(frames.length, 2);
  assert.equal(frames[0].delay, 80);
  assert.equal(frames[1].delay, 120);
  assert.equal(parsed.lsd.width, 4);
  assert.equal(parsed.lsd.height, 4);
});

test('Discord APNG optimization keeps two frames, delays, and tiny-file chunks intact', () => {
  const encoded = encodeApngFrames([
    rgbaFrame([240, 45, 50], true),
    rgbaFrame([30, 180, 95]),
  ], 4, 4, 64, [80, 120]);
  const decoded = UPNG.decode(encoded);
  assert.equal(decoded.frames.length, 2);
  assert.deepEqual(decoded.frames.map((frame) => frame.delay), [80, 120]);
  assert.equal(decoded.width, 4);
  assert.equal(decoded.height, 4);
});

test('Discord workbench exposes all ten tools and stays a separate local route', async () => {
  const [page, mainPage, config, script, styles, homeStyles] = await Promise.all([
    readFile(new URL('../discord/index.html', import.meta.url), 'utf8'),
    readFile(new URL('../index.html', import.meta.url), 'utf8'),
    readFile(new URL('../vite.config.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/discord.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/discord.css', import.meta.url), 'utf8'),
    readFile(new URL('../src/polish.css', import.meta.url), 'utf8'),
  ]);
  for (const id of ['upload', 'avatar', 'emoji', 'banner', 'sticker', 'animation', 'sheet', 'video', 'animation-export', 'image-decor']) {
    assert.match(page, new RegExp(`id="tool-${id}"`));
    assert.match(page, new RegExp(`id="panel-${id}"`));
  }
  assert.match(mainPage, /<header[\s\S]*?class="discord-nav-link" href="\.\/discord\/"[\s\S]*?<\/header>/);
  assert.match(homeStyles, /\.discord-nav-link\s*\{[^}]*background:/);
  assert.match(config, /discord\/index\.html/);
  assert.match(page, /your images never leave your device/i);
  assert.match(script, /encodeGifFrames/);
  assert.match(script, /encodeApngFrames/);
  assert.match(page, /video-width/);
  assert.match(page, /Squash to a 1 px line/);
  assert.match(page, /Bounce in frame/);
  assert.match(page, /Pulse · grow and shrink/);
  assert.match(page, /Squash \+ stretch/);
  assert.match(page, /Accordion · squeeze width/);
  assert.match(page, /Collapse height · down to 1 px/);
  assert.match(page, /Vertical accordion · flatten/);
  assert.match(page, /Pinch to a 1 px dot/);
  assert.match(page, /Wobble the aspect ratio/);
  assert.match(page, /Squash to a 1 px vertical line/);
  assert.match(page, /Trim start \(seconds\)/);
  assert.match(page, /Repeat trimmed segment/);
  assert.match(page, /Caption overlay/);
  assert.match(page, /Sticker \/ watermark image/);
  assert.match(page, /Two-keyframe animator/);
  assert.match(page, /Audio fade-in/);
  assert.match(page, /Preserve transparent WebM pixels/);
  assert.match(script, /runAnimatedEmoji/);
  assert.match(script, /waitForVideoSegment/);
  assert.match(page, /LIVE WEBM PREVIEW/);
  assert.match(page, /Batch trim overrides/);
  assert.match(page, /Border width \(px\)/);
  assert.match(page, /Text overlay/);
  assert.match(page, /Local profiles/);
  assert.match(page, /Batch routing/);
  assert.match(page, /Horizontal framing/);
  assert.match(page, /Automatic leveler/);
  assert.match(page, /Source audio preview/);
  assert.match(script, /updateVideoPreviewSource/);
  assert.match(script, /runImageDecor/);
  assert.match(script, /videoOverrides/);
  assert.match(script, /new MediaRecorder/);
  assert.match(script, /getVideoOutputDimensions/);
  assert.doesNotMatch(`${page}\n${script}\n${styles}`, /https?:\/\//);
});
