import assert from 'node:assert/strict';
import test from 'node:test';
import { renderOutputName } from '../src/output-names.js';

test('renders output tokens with the actual format extension', () => {
  assert.equal(
    renderOutputName('portrait.png', 'avif', { width: 800, height: 600, quality: 0.76 }, '{name}-{width}x{height}-q{quality}.{ext}', 4),
    'portrait-800x600-q76.avif',
  );
});

test('sanitizes paths and resolves missing or duplicate extensions safely', () => {
  assert.equal(renderOutputName('../summer/photo.jpg', 'jpeg', {}, '{name}-{index}.png', 2), '.._summer_photo-002.png.jpg');
  assert.equal(renderOutputName('image', 'webp'), 'image.optimized.webp');
});
