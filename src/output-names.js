const EXTENSIONS = Object.freeze({ jpeg: 'jpg', png: 'png', webp: 'webp', avif: 'avif' });
const TOKEN = /\{(name|ext|width|height|quality|index)\}/gi;

export function renderOutputName(fileName, format, details = {}, pattern = '{name}.optimized.{ext}', index = 1) {
  const dot = fileName.lastIndexOf('.');
  const originalExtension = dot > 0 ? fileName.slice(dot + 1).toLowerCase() : 'img';
  const extension = format === 'original' ? originalExtension : EXTENSIONS[format];
  if (!extension) throw new Error('Unsupported output format for filename.');
  const values = {
    name: dot > 0 ? fileName.slice(0, dot) : fileName,
    ext: extension,
    width: details.width || '',
    height: details.height || '',
    quality: Math.round((details.quality ?? 0.82) * 100),
    index: String(index).padStart(3, '0'),
  };
  let name = (pattern.trim() || '{name}.optimized.{ext}')
    .replace(TOKEN, (_match, key) => String(values[key.toLowerCase()]));
  name = name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/g, '').trim();
  if (!name) name = `${values.name}.optimized`;
  const suffix = `.${extension}`;
  if (!name.toLowerCase().endsWith(suffix)) name += suffix;
  return name;
}
