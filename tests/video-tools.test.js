import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseWebmMimeType, getVideoCropRect, getVideoEffectRect, getVideoKeyframeRect, getVideoOutputDimensions, isWebmFile, resolveVideoTrim } from '../src/video-tools.js';

test('recognizes WebM files by extension or declared MIME type', () => {
  assert.equal(isWebmFile({ name: 'clip.WEBM', type: '' }), true);
  assert.equal(isWebmFile({ name: 'clip.dat', type: 'video/webm' }), true);
  assert.equal(isWebmFile({ name: 'clip.mp4', type: 'video/mp4' }), false);
});

test('bounds video output inside target dimensions while maintaining aspect ratio', () => {
  assert.deepEqual(getVideoOutputDimensions(1920, 1080, 1280, 720, true), { width: 1280, height: 720 });
  assert.deepEqual(getVideoOutputDimensions(1080, 1920, 1280, 720, true), { width: 404, height: 720 });
  assert.deepEqual(getVideoOutputDimensions(1920, 1080, 640, 480, false), { width: 640, height: 480 });
  assert.throws(() => getVideoOutputDimensions(1920, 1080, 4000, 720, true), /3840/);
});

test('computes centered fit and fill crops for requested video frames', () => {
  assert.deepEqual(getVideoCropRect(1920, 1080, 1000, 1000, 'contain'), {
    sx: 0, sy: 0, sw: 1920, sh: 1080, dx: 0, dy: 218.75, dw: 1000, dh: 562.5,
  });
  assert.deepEqual(getVideoCropRect(1920, 1080, 1000, 1000, 'cover'), {
    sx: 420, sy: 0, sw: 1080, sh: 1080, dx: 0, dy: 0, dw: 1000, dh: 1000,
  });
});

test('adds a bouncing picture effect and one-pixel or narrow-band squash effects', () => {
  const base = getVideoCropRect(1280, 720, 1280, 720, 'contain');
  const bounceStart = getVideoEffectRect('bounce', base, 1280, 720, 0, 1);
  const bounceQuarter = getVideoEffectRect('bounce', base, 1280, 720, 0.25, 1);
  assert.equal(bounceStart.dw, 1024);
  assert.ok(bounceQuarter.dy > bounceStart.dy);
  assert.ok(bounceQuarter.dy + bounceQuarter.dh <= 720);
  const stripe = getVideoEffectRect('stripe', base, 1280, 720);
  const band = getVideoEffectRect('band', base, 1280, 720);
  assert.equal(stripe.dh, 1);
  assert.equal(band.dh, 16);
  assert.equal(stripe.dy, 359);
});

test('animates video scale, shape, width, and height over a cycle', () => {
  const base = getVideoCropRect(640, 360, 640, 360, 'contain');
  const pulseSmall = getVideoEffectRect('pulse', base, 640, 360, 0, 1);
  const pulseLarge = getVideoEffectRect('pulse', base, 640, 360, 0.5, 1);
  assert.equal(pulseSmall.dw, 160);
  assert.equal(pulseLarge.dw, 640);
  const stretchStart = getVideoEffectRect('stretch', base, 640, 360, 0, 1);
  const stretchEnd = getVideoEffectRect('stretch', base, 640, 360, 0.5, 1);
  assert.ok(stretchStart.dw < stretchEnd.dw);
  assert.ok(stretchStart.dh <= 360);
  const accordion = getVideoEffectRect('accordion', base, 640, 360, 0, 1);
  assert.equal(accordion.dw, 12.8);
  const collapsed = getVideoEffectRect('collapse-height', base, 640, 360, 0.5, 1);
  assert.equal(collapsed.dh, 1);
  assert.equal(collapsed.dy, 179);
  const verticalAccordion = getVideoEffectRect('accordion-height', base, 640, 360, 0.5, 1);
  assert.equal(verticalAccordion.dh, 1);
  const pinch = getVideoEffectRect('pinch', base, 640, 360, 0.5, 1);
  assert.equal(pinch.dw, 1);
  assert.equal(pinch.dh, 1);
  assert.equal(pinch.dx, 319);
  const wobbleStart = getVideoEffectRect('wobble', base, 640, 360, 0, 1);
  const wobbleHalf = getVideoEffectRect('wobble', base, 640, 360, 0.5, 1);
  assert.ok(wobbleStart.dw < wobbleHalf.dw);
  assert.ok(wobbleStart.dh > wobbleHalf.dh);
  const verticalLine = getVideoEffectRect('vertical-stripe', base, 640, 360);
  assert.equal(verticalLine.dw, 1);
  assert.equal(verticalLine.dh, 360);
  assert.equal(verticalLine.dx, 319);
});

test('validates trim ranges and repeated export duration', () => {
  assert.deepEqual(resolveVideoTrim(20, 2, 5, 3, 12), {
    start: 2, end: 5, repeatCount: 3, segmentDuration: 3, outputDuration: 9,
  });
  assert.equal(resolveVideoTrim(20, 0, null, 1, 20).end, 20);
  assert.throws(() => resolveVideoTrim(20, 5, 4, 1, 10), /Trim end/);
  assert.throws(() => resolveVideoTrim(20, 2, 10, 3, 12), /safety limit/);
});

test('interpolates keyframed scale and position with the selected easing', () => {
  const base = getVideoCropRect(100, 100, 100, 100);
  const atStart = getVideoKeyframeRect(base, 100, 100, 0, { startScale: 50, endScale: 150, startX: -10, endX: 10 });
  const atEnd = getVideoKeyframeRect(base, 100, 100, 1, { startScale: 50, endScale: 150, startX: -10, endX: 10 });
  assert.deepEqual([atStart.dw, atStart.dx], [50, 15]);
  assert.deepEqual([atEnd.dw, atEnd.dx], [150, -15]);
  const eased = getVideoKeyframeRect(base, 100, 100, 0.5, { startScale: 50, endScale: 150, easing: 'ease-in' });
  assert.equal(eased.dw, 75);
});

test('prefers supported VP9, then VP8, then generic WebM recording', () => {
  const supported = new Set(['video/webm;codecs=vp8,opus', 'video/webm']);
  assert.equal(chooseWebmMimeType((type) => supported.has(type)), 'video/webm;codecs=vp8,opus');
  assert.equal(chooseWebmMimeType(() => false), '');
});
