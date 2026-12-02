import assert from 'node:assert/strict';
import test from 'node:test';
import { IMAGE_PRESETS } from '../src/presets.js';

test('quick presets expose valid output, quality, and downscale settings', () => {
  assert.deepEqual(Object.keys(IMAGE_PRESETS), ['balanced', 'web', 'email', 'discord', 'thumbnail', 'social', 'photo', 'messenger']);
  for (const preset of Object.values(IMAGE_PRESETS)) {
    assert.ok(preset.quality >= 35 && preset.quality <= 95);
    assert.ok(['original', 'webp', 'jpeg', 'avif'].includes(preset.outputFormat));
    assert.ok(preset.maxDimension === 'original' || Number(preset.maxDimension) > 0);
  }
  assert.equal(IMAGE_PRESETS.balanced.outputFormat, 'original');
  assert.equal(IMAGE_PRESETS.email.outputFormat, 'jpeg');
  assert.equal(IMAGE_PRESETS.thumbnail.maxDimension, '800');
  assert.equal(IMAGE_PRESETS.discord.outputFormat, 'webp');
  assert.equal(Number(IMAGE_PRESETS.discord.maxOutputKB) * 1024, 19 * 1024 * 1024);
});
