import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeProfile, parseProfiles, serializeProfiles } from '../src/settings-profiles.js';

const profile = {
  name: 'Web work',
  settings: {
    quality: 82,
    maxDimension: '1920',
    customMax: 1600,
    outputFormat: 'webp',
    maxOutputKB: 250,
    jpegBackground: '#ffffff',
    filenamePattern: '{name}-{width}.{ext}',
  },
};

test('local profile JSON validates and round-trips settings', () => {
  const normalized = normalizeProfile(profile);
  const exported = serializeProfiles([normalized]);
  assert.deepEqual(parseProfiles(JSON.parse(exported)), [normalized]);
});

test('rejects profile files from other tools and unsafe settings', () => {
  assert.throws(() => parseProfiles({ app: 'Other', version: 1, profiles: [] }), /not a supported/i);
  assert.throws(() => normalizeProfile({ ...profile, settings: { ...profile.settings, outputFormat: 'script' } }), /unsupported output/i);
});
