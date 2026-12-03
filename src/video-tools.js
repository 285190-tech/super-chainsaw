export function isWebmFile(file) {
  return Boolean(file && (/\.webm$/i.test(file.name) || file.type === 'video/webm'));
}

export function getVideoOutputDimensions(sourceWidth, sourceHeight, targetWidth, targetHeight, keepAspect = true) {
  for (const [name, value] of Object.entries({ sourceWidth, sourceHeight, targetWidth, targetHeight })) {
    if (!Number.isInteger(value) || value < 1) throw new RangeError(`${name} must be a positive whole number.`);
  }
  if (targetWidth < 16 || targetHeight < 16 || targetWidth > 3840 || targetHeight > 2160) throw new RangeError('Output dimensions must be at least 16 px and no larger than 3840 × 2160 px.');
  const even = (value) => Math.max(2, Math.floor(value / 2) * 2);
  if (!keepAspect) return { width: even(targetWidth), height: even(targetHeight) };
  const scale = Math.min(targetWidth / sourceWidth, targetHeight / sourceHeight);
  return { width: even(sourceWidth * scale), height: even(sourceHeight * scale) };
}

export function getVideoCropRect(sourceWidth, sourceHeight, targetWidth, targetHeight, fit = 'contain') {
  const clean = (value) => {
    const rounded = Math.round(value * 1e6) / 1e6;
    return Object.is(rounded, -0) ? 0 : rounded;
  };
  const sourceRatio = sourceWidth / sourceHeight;
  const targetRatio = targetWidth / targetHeight;
  if (fit === 'cover') {
    if (sourceRatio > targetRatio) {
      const width = sourceHeight * targetRatio;
      return { sx: clean((sourceWidth - width) / 2), sy: 0, sw: clean(width), sh: sourceHeight, dx: 0, dy: 0, dw: targetWidth, dh: targetHeight };
    }
    const height = sourceWidth / targetRatio;
    return { sx: 0, sy: clean((sourceHeight - height) / 2), sw: sourceWidth, sh: clean(height), dx: 0, dy: 0, dw: targetWidth, dh: targetHeight };
  }
  const scale = Math.min(targetWidth / sourceWidth, targetHeight / sourceHeight);
  const width = sourceWidth * scale;
  const height = sourceHeight * scale;
  return { sx: 0, sy: 0, sw: sourceWidth, sh: sourceHeight, dx: clean((targetWidth - width) / 2), dy: clean((targetHeight - height) / 2), dw: clean(width), dh: clean(height) };
}

export function getVideoEffectRect(effect, baseRect, frameWidth, frameHeight, timeSeconds = 0, motionSpeed = 1) {
  if (effect === 'stripe' || effect === 'band') {
    const stripHeight = effect === 'stripe' ? 1 : Math.min(16, frameHeight);
    return {
      sx: baseRect.sx, sy: baseRect.sy, sw: baseRect.sw, sh: baseRect.sh,
      dx: 0, dy: Math.floor((frameHeight - stripHeight) / 2), dw: frameWidth, dh: stripHeight,
    };
  }
  if (effect === 'vertical-stripe') {
    return {
      sx: baseRect.sx, sy: baseRect.sy, sw: baseRect.sw, sh: baseRect.sh,
      dx: Math.floor((frameWidth - 1) / 2), dy: 0, dw: 1, dh: frameHeight,
    };
  }
  if (!['bounce', 'pulse', 'stretch', 'accordion', 'accordion-height', 'pinch', 'wobble', 'collapse-height'].includes(effect)) return { ...baseRect };
  const speed = Math.max(0, motionSpeed);
  const cycle = (1 - Math.cos(2 * Math.PI * speed * Math.max(0, timeSeconds))) / 2;
  let scaleX = 1;
  let scaleY = 1;
  let bounceOffset = 0;
  if (effect === 'bounce') {
    scaleX = 0.8;
    scaleY = 0.8;
    const travel = Math.max(0, (frameHeight - baseRect.dh * scaleY) / 2);
    bounceOffset = Math.sin(2 * Math.PI * speed * Math.max(0, timeSeconds)) * travel;
  } else if (effect === 'pulse') {
    scaleX = 0.25 + 0.75 * cycle;
    scaleY = scaleX;
  } else if (effect === 'stretch') {
    scaleX = 0.3 + 0.7 * cycle;
    scaleY = 1.25 - 0.25 * cycle;
  } else if (effect === 'accordion') {
    scaleX = 0.02 + 0.98 * cycle;
  } else if (effect === 'accordion-height' || effect === 'collapse-height') {
    scaleY = 1 - 0.999 * cycle;
  } else if (effect === 'pinch') {
    scaleX = 1 - 0.999 * cycle;
    scaleY = scaleX;
  } else if (effect === 'wobble') {
    scaleX = 0.55 + 0.45 * cycle;
    scaleY = 1 - 0.45 * cycle;
  }
  const fitScale = effect === 'stretch'
    ? Math.min(1, frameWidth / (baseRect.dw * scaleX), frameHeight / (baseRect.dh * scaleY))
    : 1;
  const pixelPinch = effect === 'pinch';
  const onePixelHeight = effect === 'collapse-height' || effect === 'accordion-height' || pixelPinch;
  const dw = pixelPinch ? Math.max(1, Math.round(baseRect.dw * scaleX)) : baseRect.dw * scaleX * fitScale;
  const dh = onePixelHeight ? Math.max(1, Math.round(baseRect.dh * scaleY)) : baseRect.dh * scaleY * fitScale;
  const dx = pixelPinch && dw === 1 ? Math.floor((frameWidth - dw) / 2) : (frameWidth - dw) / 2;
  const dy = onePixelHeight && dh === 1 ? Math.floor((frameHeight - dh) / 2) : (frameHeight - dh) / 2 + bounceOffset;
  return {
    ...baseRect,
    dx,
    dy,
    dw,
    dh,
  };
}

export function chooseWebmMimeType(isTypeSupported = () => false) {
  return ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
    .find((mimeType) => isTypeSupported(mimeType)) || '';
}
