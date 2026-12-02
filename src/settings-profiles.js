const FORMATS = new Set(['original', 'jpeg', 'png', 'webp', 'avif']);
const DIMENSIONS = new Set(['original', '2560', '1920', '1280', '1080', '800', 'custom']);

export function normalizeProfile(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('A profile must be an object.');
  const name = typeof value.name === 'string' ? value.name.trim().slice(0, 40) : '';
  const settings = value.settings;
  if (!name || !settings || typeof settings !== 'object') throw new Error('Each profile needs a name and settings.');
  const quality = Number(settings.quality);
  const customMax = Number(settings.customMax);
  const maxOutputKB = settings.maxOutputKB === '' || settings.maxOutputKB == null ? '' : Number(settings.maxOutputKB);
  if (!Number.isInteger(quality) || quality < 35 || quality > 95) throw new Error(`“${name}” has an invalid quality.`);
  if (!DIMENSIONS.has(String(settings.maxDimension))) throw new Error(`“${name}” has an invalid dimension preset.`);
  if (!Number.isInteger(customMax) || customMax < 64 || customMax > 12000) throw new Error(`“${name}” has an invalid custom dimension.`);
  if (!FORMATS.has(String(settings.outputFormat))) throw new Error(`“${name}” has an unsupported output format.`);
  if (maxOutputKB !== '' && (!Number.isInteger(maxOutputKB) || maxOutputKB < 1 || maxOutputKB > 500000)) throw new Error(`“${name}” has an invalid size limit.`);
  if (!/^#[\da-f]{6}$/i.test(String(settings.jpegBackground))) throw new Error(`“${name}” has an invalid JPEG background.`);
  const filenamePattern = typeof settings.filenamePattern === 'string' ? settings.filenamePattern.slice(0, 160) : '{name}.optimized.{ext}';
  return {
    name,
    settings: {
      quality,
      maxDimension: String(settings.maxDimension),
      customMax,
      outputFormat: String(settings.outputFormat),
      maxOutputKB,
      jpegBackground: String(settings.jpegBackground),
      filenamePattern,
    },
  };
}

export function parseProfiles(value) {
  if (Array.isArray(value)) return value.map(normalizeProfile);
  if (!value || value.app !== 'Super Chainsaw' || value.version !== 1 || !Array.isArray(value.profiles)) {
    throw new Error('That file is not a supported Super Chainsaw profile export.');
  }
  return value.profiles.map(normalizeProfile);
}

export function serializeProfiles(profiles) {
  return JSON.stringify({ app: 'Super Chainsaw', version: 1, profiles: profiles.map(normalizeProfile) }, null, 2);
}
