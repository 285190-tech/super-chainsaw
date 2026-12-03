import './discord.css';
import { compressImage, imageFormat, isAnimatedPng, isAnimatedWebp } from './image-compress.js';
import { createImageArchive } from './archive.js';
import { parseGIF, decompressFrames } from 'gifuct-js';
import UPNG from 'upng-js';
import { encodeGifFrames } from './animated-gif.js';
import { encodeApngFrames } from './animated-apng.js';
import { chooseWebmMimeType, getVideoCropRect, getVideoEffectRect, getVideoOutputDimensions, isWebmFile } from './video-tools.js';

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const filesInput = $('#dc-files');
const fileList = $('#dc-file-list');
const queueCount = $('#queue-count');
const clearQueue = $('#clear-queue');
const drop = $('#dc-drop');
const status = $('#dc-status');
const resultsSection = $('#dc-results');
const resultsList = $('#dc-result-list');
const downloadZipButton = $('#dc-download-zip');
const toolTabs = $$('.dc-tool-tab');
const panels = new Map(toolTabs.map((tab) => [tab.id, document.getElementById(tab.getAttribute('aria-controls'))]));
const runButtons = $$('[data-run]');

let queuedFiles = [];
let activeFileIndex = 0;
let outputRecords = [];
let previewUrl = null;
let bannerPreviewUrl = null;
let zipUrl = null;
let busy = false;

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('../sw.js', { scope: '../' }).catch(() => {});
  }, { once: true });
}

const MiB = 1024 * 1024;
const sizeText = (bytes) => bytes < 1024 ? `${bytes} B` : bytes < MiB ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / MiB).toFixed(2)} MiB`;
const cleanStem = (name) => name.replace(/\.[^.]+$/, '').replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 72) || 'discord-image';
const extOf = (name) => name.split('.').pop()?.toLowerCase() || '';
const isGif = (file) => extOf(file.name) === 'gif';
const isWebm = (file) => isWebmFile(file);
const isAnimatedWebpFile = async (file) => extOf(file.name) === 'webp' && isAnimatedWebp(await file.slice(0, 256 * 1024).arrayBuffer());

function setStatus(message, error = false) {
  status.textContent = message;
  status.classList.toggle('error', error);
}

function resetOutputs() {
  for (const record of outputRecords) URL.revokeObjectURL(record.url);
  outputRecords = [];
  resultsList.replaceChildren();
  resultsSection.hidden = true;
  downloadZipButton.disabled = true;
  if (zipUrl) URL.revokeObjectURL(zipUrl);
  zipUrl = null;
}

function revokePreview() {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
}

function updateButtons() {
  const hasFiles = queuedFiles.length > 0;
  for (const button of runButtons) {
    const requiresVideo = button.dataset.run === 'video';
    button.disabled = !hasFiles || busy || (requiresVideo && !queuedFiles.some(isWebm));
  }
  clearQueue.disabled = !hasFiles || busy;
  filesInput.disabled = busy;
  $$('.dc-file-remove').forEach((button) => { button.disabled = busy; });
  downloadZipButton.disabled = !outputRecords.length || busy;
  $$('.dc-tool-panel input, .dc-tool-panel select').forEach((control) => { control.disabled = busy; });
}

function renderQueue() {
  queueCount.textContent = `${queuedFiles.length} file${queuedFiles.length === 1 ? '' : 's'}`;
  fileList.replaceChildren();
  if (!queuedFiles.length) {
    const empty = document.createElement('li');
    empty.className = 'dc-empty';
    empty.textContent = 'Your files appear here. Static and animated assets stay local.';
    fileList.append(empty);
  }
  queuedFiles.forEach((file, index) => {
    const row = document.createElement('li');
    row.className = `dc-file${index === activeFileIndex ? ' selected' : ''}`;
    row.tabIndex = 0;
    row.setAttribute('aria-current', String(index === activeFileIndex));
    row.addEventListener('click', () => { activeFileIndex = index; renderQueue(); updateAvatarPreview(); updateBannerPreview(); });
    row.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activeFileIndex = index; renderQueue(); updateAvatarPreview(); updateBannerPreview(); }
    });
    const thumb = document.createElement('span');
    thumb.className = 'dc-file-thumb';
    thumb.textContent = extOf(file.name).toUpperCase().slice(0, 5);
    if (!isGif(file) && imageFormat(file.name)) {
      const image = document.createElement('img');
      image.alt = '';
      image.src = URL.createObjectURL(file);
      image.addEventListener('load', () => URL.revokeObjectURL(image.src), { once: true });
      image.addEventListener('error', () => URL.revokeObjectURL(image.src), { once: true });
      thumb.replaceChildren(image);
    }
    const copy = document.createElement('span');
    copy.className = 'dc-file-copy';
    const name = document.createElement('strong'); name.textContent = file.name;
    const meta = document.createElement('small'); meta.textContent = `${sizeText(file.size)} · ${extOf(file.name).toUpperCase()}`;
    copy.append(name, meta);
    const remove = document.createElement('button');
    remove.className = 'dc-file-remove'; remove.type = 'button'; remove.textContent = '×'; remove.setAttribute('aria-label', `Remove ${file.name}`);
    remove.addEventListener('click', (event) => {
      event.stopPropagation();
      queuedFiles.splice(index, 1);
      activeFileIndex = Math.max(0, Math.min(activeFileIndex, queuedFiles.length - 1));
      renderQueue(); updateAvatarPreview(); updateBannerPreview(); updateButtons(); resetOutputs();
    });
    row.append(thumb, copy, remove); fileList.append(row);
  });
  updateButtons();
}

function addFiles(fileListLike) {
  if (busy) { setStatus('Wait for the current local export to finish before changing the queue.', true); return; }
  const incoming = [...fileListLike].filter((file) => /\.(jpe?g|png|webp|gif|webm)$/i.test(file.name) || file.type === 'video/webm');
  const known = new Set(queuedFiles.map((file) => `${file.name}:${file.size}:${file.lastModified}`));
  for (const file of incoming) {
    const key = `${file.name}:${file.size}:${file.lastModified}`;
    if (!known.has(key)) { queuedFiles.push(file); known.add(key); }
  }
  if (incoming.length && !queuedFiles.length) setStatus('Choose JPEG, PNG, WebP, GIF, or WebM files.', true);
  activeFileIndex = Math.max(0, queuedFiles.length - 1);
  resetOutputs(); renderQueue(); updateAvatarPreview(); updateBannerPreview();
  if (incoming.length) setStatus(`${queuedFiles.length} file${queuedFiles.length === 1 ? '' : 's'} ready · images remain on this device.`);
}

filesInput.addEventListener('change', () => { addFiles(filesInput.files); filesInput.value = ''; });
clearQueue.addEventListener('click', () => { queuedFiles = []; activeFileIndex = 0; resetOutputs(); renderQueue(); updateAvatarPreview(); updateBannerPreview(); setStatus('Queue cleared. Nothing was uploaded.'); });
for (const eventName of ['dragenter', 'dragover']) drop.addEventListener(eventName, (event) => { event.preventDefault(); drop.classList.add('is-over'); });
for (const eventName of ['dragleave', 'drop']) drop.addEventListener(eventName, (event) => { event.preventDefault(); drop.classList.remove('is-over'); });
drop.addEventListener('drop', (event) => addFiles(event.dataTransfer.files));

function activateTool(tab, focus = false) {
  for (const current of toolTabs) {
    const active = current === tab;
    current.classList.toggle('active', active);
    current.setAttribute('aria-selected', String(active));
    current.tabIndex = active ? 0 : -1;
    panels.get(current.id).hidden = !active;
  }
  if (focus) tab.focus();
}
toolTabs.forEach((tab, index) => {
  tab.addEventListener('click', () => activateTool(tab));
  tab.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? toolTabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + toolTabs.length) % toolTabs.length;
    activateTool(toolTabs[next], true);
  });
});

$('#upload-target').addEventListener('change', (event) => { $('#custom-target-wrap').hidden = event.target.value !== 'custom'; });
$('#upload-format').addEventListener('change', (event) => { $('#upload-jpeg-wrap').hidden = event.target.value !== 'jpeg'; });
$('#upload-quality').addEventListener('input', (event) => { $('#upload-quality-value').value = `${event.target.value}%`; });
$('#avatar-zoom').addEventListener('input', (event) => { $('#avatar-zoom-value').value = `${Number(event.target.value).toFixed(1)}×`; updateAvatarPreview(); });
$('#avatar-jpeg').addEventListener('change', (event) => { $('#avatar-bg-wrap').hidden = !event.target.checked; });
$('#banner-preset').addEventListener('change', (event) => {
  const custom = event.target.value === 'custom';
  $('#banner-width-wrap').hidden = !custom;
  $('#banner-height-wrap').hidden = !custom;
});
$('#banner-quality').addEventListener('input', (event) => { $('#banner-quality-value').value = `${event.target.value}%`; });
$('#video-effect').addEventListener('change', (event) => { $('#video-motion-speed-wrap').hidden = !['bounce', 'pulse', 'stretch', 'accordion', 'accordion-height', 'pinch', 'wobble', 'collapse-height'].includes(event.target.value); });

function updateAvatarPreview() {
  const image = $('#avatar-image');
  const file = queuedFiles[activeFileIndex];
  revokePreview();
  if (!file || !imageFormat(file.name) || isGif(file)) {
    image.hidden = true; image.removeAttribute('src');
    return;
  }
  previewUrl = URL.createObjectURL(file);
  image.src = previewUrl;
  image.hidden = false;
  const zoom = Number($('#avatar-zoom').value);
  image.style.objectFit = 'cover';
  image.style.transform = `scale(${zoom})`;
}
function updateBannerPreview() {
  const image = $('#banner-preview-image');
  if (bannerPreviewUrl) URL.revokeObjectURL(bannerPreviewUrl);
  const file = queuedFiles[activeFileIndex];
  if (!file || !imageFormat(file.name) || isGif(file)) {
    image.hidden = true; image.removeAttribute('src');
    return;
  }
  bannerPreviewUrl = URL.createObjectURL(file);
  image.src = bannerPreviewUrl; image.hidden = false;
}

function outputName(file, suffix, extension) { return `${cleanStem(file?.name || suffix)}-${suffix}.${extension}`; }
function loadBitmap(file) {
  return createImageBitmap(file, { imageOrientation: 'from-image' });
}
function canvasBlob(canvas, type = 'image/png', quality = 0.9) {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Your browser could not encode this image.')), type, quality));
}
function drawIntoSquare(context, bitmap, size, fit = 'contain', background = null) {
  if (background) { context.fillStyle = background; context.fillRect(0, 0, size, size); }
  const scale = fit === 'cover' ? Math.max(size / bitmap.width, size / bitmap.height) : Math.min(size / bitmap.width, size / bitmap.height);
  const width = bitmap.width * scale; const height = bitmap.height * scale;
  context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, (size - width) / 2, (size - height) / 2, width, height);
}
async function staticFileCheck(file) {
  if (isWebm(file)) throw new Error(`${file.name} is a video. Use the WebM video tool to resize it.`);
  const type = imageFormat(file.name);
  if (!type) throw new Error(`${file.name}: unsupported. Choose JPEG, PNG, or WebP.`);
  if (type === 'image/png' && isAnimatedPng(await file.slice(0, 256 * 1024).arrayBuffer())) throw new Error(`${file.name} is animated APNG. Use the GIF / APNG tool so its frames stay intact.`);
  if (type === 'image/webp' && await isAnimatedWebpFile(file)) throw new Error(`${file.name} is animated WebP. It is left untouched because this page does not re-encode animated WebP.`);
}
async function makeSquarePng(file, size, fit, colors = 0, background = null) {
  await staticFileCheck(file);
  const bitmap = await loadBitmap(file);
  try {
    const canvas = document.createElement('canvas'); canvas.width = size; canvas.height = size;
    const context = canvas.getContext('2d', { willReadFrequently: colors > 0 });
    if (!context) throw new Error('Canvas is unavailable in this browser.');
    drawIntoSquare(context, bitmap, size, fit, background);
    if (colors > 0) {
      const rgba = context.getImageData(0, 0, size, size).data;
      return new Blob([UPNG.encode([rgba.buffer], size, size, colors)], { type: 'image/png' });
    }
    return await canvasBlob(canvas, 'image/png');
  } finally { bitmap.close(); }
}

function budgetNumber(id, fallback) {
  const value = Number($(id).value);
  if (!Number.isFinite(value) || value < 1) throw new Error('Enter a valid positive size limit.');
  return Math.round(value);
}
async function runUpload(files) {
  let kb = Number($('#upload-target').value);
  if ($('#upload-target').value === 'custom') {
    const mib = Number($('#custom-target').value);
    if (!Number.isFinite(mib) || mib <= 0 || mib > 500) throw new Error('Enter a custom target between 0.1 and 500 MiB.');
    kb = mib * 1024;
  }
  const outputFormat = $('#upload-format').value;
  const quality = Number($('#upload-quality').value) / 100;
  const dimValue = $('#upload-dimension').value;
  const maxDimension = dimValue === 'original' ? null : Number(dimValue);
  const output = [];
  for (let i = 0; i < files.length; i += 1) {
    setStatus(`Preparing ${files[i].name} · ${i + 1} of ${files.length}…`);
    const file = files[i]; await staticFileCheck(file);
    const outcome = await compressImage(file, { quality, maxDimension, outputFormat, jpegBackground: $('#upload-jpeg-background').value, maxOutputBytes: Math.round(kb * 1024), onProgress: (step) => setStatus(`${files[i].name} · ${step}`) });
    const ext = outputFormat === 'original' ? extOf(file.name) : outputFormat === 'jpeg' ? 'jpg' : outputFormat;
    output.push({ file, blob: outcome.blob, name: outputName(file, 'discord', ext), detail: `${sizeText(file.size)} → ${sizeText(outcome.blob.size)} · ${outcome.targetMet ? 'target met' : 'best effort; target not reached'} · ${outcome.width} × ${outcome.height}` });
  }
  return output;
}
async function runAvatar(files) {
  const file = files[activeFileIndex] || files[0];
  if (!file) throw new Error('Select an image in the queue first.');
  const size = Number($('#avatar-size').value);
  const jpeg = $('#avatar-jpeg').checked;
  const bitmap = await loadBitmap(file);
  try {
    await staticFileCheck(file);
    const side = Math.min(bitmap.width, bitmap.height) / Number($('#avatar-zoom').value);
    const sx = (bitmap.width - side) / 2; const sy = (bitmap.height - side) / 2;
    const canvas = document.createElement('canvas'); canvas.width = size; canvas.height = size;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas is unavailable in this browser.');
    if (jpeg) { context.fillStyle = $('#avatar-bg').value; context.fillRect(0, 0, size, size); }
    context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, sx, sy, side, side, 0, 0, size, size);
    const blob = await canvasBlob(canvas, jpeg ? 'image/jpeg' : 'image/png', 0.92);
    return [{ file, blob, name: outputName(file, 'discord-avatar', jpeg ? 'jpg' : 'png'), detail: `${size} × ${size} px · square image with circular preview · ${sizeText(blob.size)}` }];
  } finally { bitmap.close(); }
}
async function runEmoji(files) {
  const size = Number($('#emoji-size').value); const fit = $('#emoji-fit').value; const maxBytes = budgetNumber('#emoji-budget', 256) * 1024;
  const output = [];
  for (let i = 0; i < files.length; i += 1) {
    setStatus(`Building emoji ${i + 1} of ${files.length} · ${files[i].name}…`);
    let blob = await makeSquarePng(files[i], size, fit);
    if (blob.size > maxBytes) blob = await makeSquarePng(files[i], size, fit, 128);
    const file = files[i];
    output.push({ file, blob, name: outputName(file, 'emoji', 'png'), detail: `${size} × ${size} px · transparent canvas · ${sizeText(blob.size)}${blob.size > maxBytes ? ' · over selected budget' : ''}` });
  }
  return output;
}
async function runSticker(files) {
  const size = Number($('#sticker-size').value); const maxBytes = budgetNumber('#sticker-budget', 500) * 1024; const colors = Number($('#sticker-colors').value);
  const output = [];
  for (let i = 0; i < files.length; i += 1) {
    setStatus(`Preparing sticker ${i + 1} of ${files.length} · ${files[i].name}…`);
    let blob = await makeSquarePng(files[i], size, 'contain', colors);
    let activeColors = colors;
    for (const candidate of [128, 64, 32]) {
      if (blob.size <= maxBytes || candidate >= activeColors) continue;
      activeColors = candidate;
      blob = await makeSquarePng(files[i], size, 'contain', candidate);
    }
    const file = files[i];
    output.push({ file, blob, name: outputName(file, 'sticker', 'png'), detail: `${size} × ${size} px · ${activeColors}-color PNG · ${sizeText(blob.size)}${blob.size > maxBytes ? ' · over selected budget; review manually' : ''}` });
  }
  return output;
}
function getBannerDimensions() {
  if ($('#banner-preset').value === 'custom') {
    const width = Number($('#banner-width').value); const height = Number($('#banner-height').value);
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 128 || height < 128 || width > 4096 || height > 4096) throw new Error('Custom banner width and height must be whole numbers from 128 to 4096.');
    return { width, height };
  }
  const [width, height] = $('#banner-preset').value.split('x').map(Number);
  return { width, height };
}
async function runBanner(files) {
  const { width, height } = getBannerDimensions(); const quality = Number($('#banner-quality').value) / 100; const output = [];
  for (let i = 0; i < files.length; i += 1) {
    setStatus(`Cropping banner ${i + 1} of ${files.length} · ${files[i].name}…`);
    await staticFileCheck(files[i]); const bitmap = await loadBitmap(files[i]);
    try {
      const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
      const context = canvas.getContext('2d'); if (!context) throw new Error('Canvas is unavailable in this browser.');
      const scale = Math.max(width / bitmap.width, height / bitmap.height);
      const sw = width / scale; const sh = height / scale;
      context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, (bitmap.width - sw) / 2, (bitmap.height - sh) / 2, sw, sh, 0, 0, width, height);
      const blob = await canvasBlob(canvas, 'image/webp', quality); const file = files[i];
      output.push({ file, blob, name: outputName(file, 'banner', 'webp'), detail: `${width} × ${height} px · centered crop · ${sizeText(blob.size)}` });
    } finally { bitmap.close(); }
  }
  return output;
}
async function runSheet(files) {
  const staticFiles = [];
  for (const file of files) { await staticFileCheck(file); staticFiles.push(file); }
  if (!staticFiles.length) throw new Error('Add at least one static image first.');
  const columns = Number($('#sheet-columns').value); const tile = Number($('#sheet-tile').value); const cell = tile + 30;
  const rows = Math.ceil(staticFiles.length / columns); const canvas = document.createElement('canvas');
  canvas.width = columns * cell + 24; canvas.height = rows * cell + 24;
  if (canvas.height > 8192) throw new Error('That queue would make an oversized contact sheet. Use fewer images or smaller tiles.');
  const context = canvas.getContext('2d'); if (!context) throw new Error('Canvas is unavailable in this browser.');
  context.fillStyle = $('#sheet-bg').value; context.fillRect(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < staticFiles.length; i += 1) {
    setStatus(`Placing image ${i + 1} of ${staticFiles.length} on the contact sheet…`);
    const bitmap = await loadBitmap(staticFiles[i]);
    try {
      const x = 12 + (i % columns) * cell; const y = 12 + Math.floor(i / columns) * cell;
      const scale = Math.min(tile / bitmap.width, tile / bitmap.height); const w = bitmap.width * scale; const h = bitmap.height * scale;
      context.drawImage(bitmap, x + (tile - w) / 2, y + (tile - h) / 2, w, h);
      context.fillStyle = '#f3f5ed'; context.font = '11px ui-monospace,monospace'; context.textAlign = 'center';
      const label = cleanStem(staticFiles[i].name).slice(0, 22);
      context.fillText(label, x + tile / 2, y + tile + 19, tile);
    } finally { bitmap.close(); }
  }
  const blob = await canvasBlob(canvas, 'image/png');
  return [{ file: null, blob, name: 'discord-emoji-contact-sheet.png', detail: `${staticFiles.length} tiles · ${columns} columns · ${canvas.width} × ${canvas.height} px · review sheet only` }];
}

function scaleRgba(buffer, width, height, maxDimension) {
  const scale = maxDimension ? Math.min(1, maxDimension / Math.max(width, height)) : 1;
  const outWidth = Math.max(1, Math.round(width * scale)); const outHeight = Math.max(1, Math.round(height * scale));
  if (outWidth === width && outHeight === height) return { buffer, width, height };
  const source = document.createElement('canvas'); source.width = width; source.height = height;
  const sourceContext = source.getContext('2d', { willReadFrequently: true });
  sourceContext.putImageData(new ImageData(new Uint8ClampedArray(buffer), width, height), 0, 0);
  const target = document.createElement('canvas'); target.width = outWidth; target.height = outHeight;
  const targetContext = target.getContext('2d', { willReadFrequently: true });
  targetContext.imageSmoothingEnabled = true; targetContext.imageSmoothingQuality = 'high'; targetContext.drawImage(source, 0, 0, outWidth, outHeight);
  const pixels = targetContext.getImageData(0, 0, outWidth, outHeight).data;
  source.width = 0; target.width = 0;
  return { buffer: pixels.buffer, width: outWidth, height: outHeight };
}
async function gifFramesToFull(gif, frames, frameCap, maxDimension) {
  const width = gif.lsd.width; const height = gif.lsd.height;
  if (!width || !height) throw new Error('The GIF has invalid dimensions.');
  if (frames.length > frameCap) throw new Error(`This animation has ${frames.length} frames, above your ${frameCap}-frame cap. Raise the cap or use another file.`);
  if (frames.length * width * height > 30_000_000) throw new Error('This animation is too large to process safely in this browser tab. Try a smaller source or fewer frames.');
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true }); if (!context) throw new Error('Canvas is unavailable.');
  const output = []; let previous = null; let restoreBeforePrevious = null;
  for (let i = 0; i < frames.length; i += 1) {
    const frame = frames[i];
    if (previous?.disposalType === 2) context.clearRect(previous.dims.left, previous.dims.top, previous.dims.width, previous.dims.height);
    else if (previous?.disposalType === 3 && restoreBeforePrevious) context.putImageData(restoreBeforePrevious, 0, 0);
    const beforeCurrent = frame.disposalType === 3 ? context.getImageData(0, 0, width, height) : null;
    context.putImageData(new ImageData(new Uint8ClampedArray(frame.patch), frame.dims.width, frame.dims.height), frame.dims.left, frame.dims.top);
    const rgba = context.getImageData(0, 0, width, height).data;
    output.push({ ...scaleRgba(rgba.buffer, width, height, maxDimension), delay: Math.max(20, frame.delay || 100) });
    restoreBeforePrevious = beforeCurrent; previous = frame;
    if (i % 8 === 0) {
      setStatus(`Decoding GIF frames · ${i + 1} of ${frames.length}…`);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  canvas.width = 0;
  return output;
}
async function encodeGifAnimation(file, colorCount, frameCap, maxDimension) {
  const gif = parseGIF(await file.arrayBuffer());
  const frameCount = gif.frames.filter((frame) => frame.image).length;
  if (frameCount < 2) throw new Error(`${file.name} does not contain multiple animation frames.`);
  if (frameCount > frameCap) throw new Error(`This animation has ${frameCount} frames, above your ${frameCap}-frame cap. Raise the cap or use another file.`);
  if (frameCount * gif.lsd.width * gif.lsd.height > 30_000_000) throw new Error('This animation is too large to process safely in this browser tab. Try a smaller source or fewer frames.');
  const frames = decompressFrames(gif, true);
  const decoded = await gifFramesToFull(gif, frames, frameCap, maxDimension);
  const encoded = await encodeGifFrames(decoded, colorCount, (complete, total) => setStatus(`Encoding GIF frames · ${complete} of ${total}…`));
  return new Blob([encoded], { type: 'image/gif' });
}
async function encodeApngAnimation(file, colorCount, frameCap, maxDimension) {
  const image = UPNG.decode(await file.arrayBuffer());
  const frameCount = image.frames.length;
  if (frameCount < 2) throw new Error(`${file.name} does not contain multiple APNG frames.`);
  if (frameCount > frameCap) throw new Error(`This animation has ${frameCount} frames, above your ${frameCap}-frame cap. Raise the cap or use another file.`);
  if (frameCount * image.width * image.height > 30_000_000) throw new Error('This animation is too large to process safely in this browser tab. Try a smaller source or fewer frames.');
  const frames = UPNG.toRGBA8(image);
  const scaled = [];
  for (let index = 0; index < frames.length; index += 1) {
    if (index % 8 === 0) {
      setStatus(`Preparing APNG frames · ${index + 1} of ${frames.length}…`);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    scaled.push(scaleRgba(frames[index], image.width, image.height, maxDimension).buffer);
  }
  const delays = image.frames.map((frame) => Math.max(20, frame.delay || 100));
  const scale = Math.min(1, (maxDimension || Math.max(image.width, image.height)) / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const encoded = encodeApngFrames(scaled, width, height, colorCount, delays);
  return new Blob([encoded], { type: 'image/png' });
}
function waitForMediaEvent(media, successEvent, errorMessage) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      media.removeEventListener(successEvent, onSuccess);
      media.removeEventListener('error', onError);
    };
    const onSuccess = () => { cleanup(); resolve(); };
    const onError = () => { cleanup(); reject(new Error(errorMessage)); };
    media.addEventListener(successEvent, onSuccess, { once: true });
    media.addEventListener('error', onError, { once: true });
  });
}

async function reencodeWebm(file) {
  if (!isWebm(file)) throw new Error(`${file.name} is not a WebM video.`);
  if (!('MediaRecorder' in window) || !HTMLCanvasElement.prototype.captureStream) {
    throw new Error('This browser cannot record a resized WebM. Try a current Chromium-based browser, or turn to the main image tools for still images.');
  }
  const mimeType = chooseWebmMimeType((type) => MediaRecorder.isTypeSupported(type));
  if (!mimeType) throw new Error('This browser cannot encode WebM video. Try a browser with VP8 or VP9 MediaRecorder support.');

  const video = document.createElement('video');
  const fileUrl = URL.createObjectURL(file);
  let audioContext;
  let recorder;
  let recordingStream;
  let canvasStream;
  let rafId = 0;
  let shouldStop = false;
  const chunks = [];
  video.preload = 'auto';
  video.playsInline = true;
  video.muted = true;
  video.src = fileUrl;
  video.load();
  try {
    await waitForMediaEvent(video, 'loadedmetadata', 'Could not read this WebM. It may use an unsupported codec or be damaged.');
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) await waitForMediaEvent(video, 'loadeddata', 'Could not decode a video frame from this WebM.');
    if (!Number.isFinite(video.duration) || !video.videoWidth || !video.videoHeight) throw new Error('This WebM has no readable video track.');
    const durationLimit = Number($('#video-duration-limit').value);
    if (!Number.isFinite(durationLimit) || durationLimit < 1 || durationLimit > 600) throw new Error('Choose a duration safety limit between 1 and 600 seconds.');
    if (video.duration > durationLimit) throw new Error(`This video is ${Math.ceil(video.duration)} seconds long, above your ${durationLimit}-second safety limit.`);
    const keepAspect = $('#video-keep-aspect').checked;
    const { width, height } = getVideoOutputDimensions(video.videoWidth, video.videoHeight, Number($('#video-width').value), Number($('#video-height').value), keepAspect);
    const fit = $('#video-fit').value;
    const effect = $('#video-effect').value;
    const motionSpeed = Number($('#video-motion-speed').value);
    const background = $('#video-background').value;
    const frameRate = Number($('#video-fps').value);
    const bitRate = Number($('#video-bitrate').value);
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas is unavailable for video resizing.');
    canvasStream = canvas.captureStream(frameRate);
    const tracks = [...canvasStream.getVideoTracks()];
    let audioAvailable = false;
    if ($('#video-audio').checked && window.AudioContext) {
      try {
        audioContext = new AudioContext();
        const source = audioContext.createMediaElementSource(video);
        const destination = audioContext.createMediaStreamDestination();
        const silentMonitor = audioContext.createGain(); silentMonitor.gain.value = 0;
        source.connect(destination);
        source.connect(silentMonitor); silentMonitor.connect(audioContext.destination);
        await audioContext.resume();
        tracks.push(...destination.stream.getAudioTracks());
        audioAvailable = destination.stream.getAudioTracks().length > 0;
      } catch {
        await audioContext?.close().catch(() => {});
        audioContext = null;
      }
    }
    video.muted = !audioAvailable;
    recordingStream = new MediaStream(tracks);
    recorder = new MediaRecorder(recordingStream, { mimeType, videoBitsPerSecond: bitRate, ...(audioAvailable ? { audioBitsPerSecond: 128000 } : {}) });
    const recordingStopped = new Promise((resolve, reject) => {
      recorder.addEventListener('dataavailable', (event) => { if (event.data?.size) chunks.push(event.data); });
      recorder.addEventListener('error', () => reject(new Error('The browser stopped recording this video. Try a shorter clip or lower dimensions.')), { once: true });
      recorder.addEventListener('stop', resolve, { once: true });
    });
    void recordingStopped.catch(() => {});
    const crop = getVideoCropRect(video.videoWidth, video.videoHeight, width, height, fit);
    context.fillStyle = background;
    const draw = () => {
      context.fillRect(0, 0, width, height);
      const frame = getVideoEffectRect(effect, crop, width, height, video.currentTime, motionSpeed);
      context.imageSmoothingEnabled = !['stripe', 'vertical-stripe', 'pinch', 'collapse-height', 'accordion-height'].includes(effect);
      context.drawImage(video, frame.sx, frame.sy, frame.sw, frame.sh, frame.dx, frame.dy, frame.dw, frame.dh);
    };
    draw();
    const paint = () => {
      draw();
      const elapsed = Math.min(video.duration, video.currentTime);
      setStatus(`Re-encoding WebM in real time · ${elapsed.toFixed(1)} / ${video.duration.toFixed(1)} sec · ${width} × ${height} · ${audioAvailable ? 'audio included' : 'video only'}`);
      if (!video.ended && !shouldStop) rafId = requestAnimationFrame(paint);
    };
    const playbackEnded = new Promise((resolve, reject) => {
      video.addEventListener('ended', resolve, { once: true });
      video.addEventListener('error', () => reject(new Error('Playback failed while resizing the WebM.')), { once: true });
    });
    recorder.start(500);
    await video.play();
    paint();
    await playbackEnded;
    shouldStop = true;
    cancelAnimationFrame(rafId);
    draw();
    if (recorder.state !== 'inactive') recorder.stop();
    await recordingStopped;
    if (!chunks.length) throw new Error('The browser recorded an empty video. Try a shorter clip or a different codec.');
    const blob = new Blob(chunks, { type: recorder.mimeType || mimeType });
    const ext = 'webm';
    const effectText = ({ bounce: 'bouncing picture', pulse: 'pulsing size', stretch: 'squash and stretch', accordion: 'accordion width', 'accordion-height': 'accordion height', pinch: 'pinch to a 1 px dot', wobble: 'wobbling aspect ratio', 'collapse-height': 'animated collapse to 1 px', stripe: '1 px horizontal line', 'vertical-stripe': '1 px vertical line', band: '16 px horizontal band', none: 'clean resize' })[effect] || 'clean resize';
    const effectSuffix = effect === 'none' ? '' : `-${effect}`;
    return {
      file,
      blob,
      name: outputName(file, `resized${effectSuffix}-${width}x${height}`, ext),
      detail: `${video.videoWidth} × ${video.videoHeight} → ${width} × ${height} px · ${effectText} · ${video.duration.toFixed(1)} sec · ${audioAvailable ? 'audio kept' : 'video only'} · ${sizeText(blob.size)}`,
      warning: !audioAvailable && $('#video-audio').checked ? 'Audio capture unavailable; output is video-only.' : '',
    };
  } finally {
    shouldStop = true;
    cancelAnimationFrame(rafId);
    if (recorder && recorder.state !== 'inactive') {
      try { recorder.stop(); } catch { /* Recording may have already stopped. */ }
    }
    recordingStream?.getTracks().forEach((track) => track.stop());
    canvasStream?.getTracks().forEach((track) => track.stop());
    await audioContext?.close().catch(() => {});
    video.pause(); video.removeAttribute('src'); video.load();
    URL.revokeObjectURL(fileUrl);
  }
}

async function runVideo(files) {
  const videos = files.filter(isWebm);
  if (!videos.length) throw new Error('Add a .webm video to the queue first.');
  const outputs = [];
  for (let index = 0; index < videos.length; index += 1) {
    setStatus(`Opening WebM ${index + 1} of ${videos.length} · ${videos[index].name}…`);
    outputs.push(await reencodeWebm(videos[index]));
  }
  return outputs;
}

async function runAnimation(files) {
  const colors = Number($('#animation-colors').value); const frameCap = Number($('#animation-frames').value);
  if (!Number.isInteger(frameCap) || frameCap < 2 || frameCap > 200) throw new Error('Choose a frame cap from 2 to 200.');
  const dimensionValue = $('#animation-size').value; const maxDimension = dimensionValue === 'original' ? null : Number(dimensionValue);
  const output = [];
  for (let i = 0; i < files.length; i += 1) {
    const file = files[i]; setStatus(`Reading animation ${i + 1} of ${files.length} · ${file.name}…`);
    let blob; let extension;
    if (isGif(file)) { blob = await encodeGifAnimation(file, colors, frameCap, maxDimension); extension = 'gif'; }
    else if (extOf(file.name) === 'png' && isAnimatedPng(await file.slice(0, 256 * 1024).arrayBuffer())) { blob = await encodeApngAnimation(file, colors, frameCap, maxDimension); extension = 'png'; }
    else if (await isAnimatedWebpFile(file)) throw new Error(`${file.name} is animated WebP. It was not changed; GIF and APNG are supported here.`);
    else throw new Error(`${file.name} is not an animated GIF or APNG. This tool preserves frames; it does not make a still image move.`);
    output.push({ file, blob, name: outputName(file, 'trimmed', extension), detail: `${sizeText(file.size)} → ${sizeText(blob.size)} · frames preserved · ${maxDimension ? `${maxDimension} px max edge` : 'original edge'}` });
  }
  return output;
}

function addOutputRecords(outputs) {
  for (const item of outputs) {
    const url = URL.createObjectURL(item.blob);
    const record = { ...item, url, outcome: { blob: item.blob } };
    outputRecords.push(record);
    const row = document.createElement('article'); row.className = 'dc-result';
    const thumb = document.createElement('span'); thumb.className = 'dc-result-thumb';
    if (item.name.endsWith('.webm')) {
      const preview = document.createElement('video'); preview.src = url; preview.muted = true; preview.playsInline = true; preview.preload = 'metadata'; preview.controls = true; preview.setAttribute('aria-label', `Preview ${item.name}`); thumb.append(preview);
    } else {
      const image = document.createElement('img'); image.alt = ''; image.src = url; thumb.append(image);
    }
    const copy = document.createElement('span'); copy.className = 'dc-result-copy';
    const name = document.createElement('strong'); name.textContent = item.name;
    const detail = document.createElement('small'); detail.textContent = item.detail;
    copy.append(name, detail);
    const link = document.createElement('a'); link.href = url; link.download = item.name; link.textContent = 'DOWNLOAD ↓';
    row.append(thumb, copy, link); resultsList.append(row);
  }
  resultsSection.hidden = outputRecords.length === 0;
  $('#dc-results-title').textContent = `${outputRecords.length} output${outputRecords.length === 1 ? '' : 's'} ready.`;
  downloadZipButton.disabled = outputRecords.length === 0;
}

async function runTool(name) {
  if (busy) return;
  if (!queuedFiles.length) { setStatus('Add at least one image or WebM video to the queue.', true); return; }
  busy = true; updateButtons(); resetOutputs();
  for (const button of runButtons) if (button.dataset.run === name) button.textContent = 'WORKING…';
  try {
    const files = [...queuedFiles];
    let output;
    if (name === 'upload') output = await runUpload(files);
    else if (name === 'avatar') output = await runAvatar(files);
    else if (name === 'emoji') output = await runEmoji(files);
    else if (name === 'banner') output = await runBanner(files);
    else if (name === 'sticker') output = await runSticker(files);
    else if (name === 'animation') output = await runAnimation(files);
    else if (name === 'sheet') output = await runSheet(files);
    else output = await runVideo(files);
    addOutputRecords(output);
    const outputBytes = output.reduce((total, item) => total + item.blob.size, 0);
    const warnings = output.filter((item) => item.warning).map((item) => `${item.name}: ${item.warning}`).join(' ');
    setStatus(`${output.length} local output${output.length === 1 ? '' : 's'} ready · ${sizeText(outputBytes)} total. Originals remain unchanged.${warnings ? ` ${warnings}` : ''}`);
  } catch (error) {
    setStatus(error?.message || 'Could not prepare these images.', true);
  } finally {
    busy = false;
    for (const button of runButtons) button.innerHTML = `${button.dataset.run === 'upload' ? 'PREP UPLOAD' : button.dataset.run === 'avatar' ? 'MAKE ICON' : button.dataset.run === 'emoji' ? 'MAKE EMOJI' : button.dataset.run === 'banner' ? 'PREP BANNER' : button.dataset.run === 'sticker' ? 'BUILD STICKERS' : button.dataset.run === 'animation' ? 'TRIM ANIMATION' : button.dataset.run === 'video' ? 'RESIZE VIDEO' : 'MAKE CONTACT SHEET'} <b>↗</b>`;
    updateButtons();
  }
}
runButtons.forEach((button) => button.addEventListener('click', () => runTool(button.dataset.run)));

downloadZipButton.addEventListener('click', async () => {
  if (!outputRecords.length || busy) return;
  busy = true; updateButtons(); downloadZipButton.textContent = 'PACKING…';
  try {
    const records = outputRecords.map((item) => ({ file: item.file || { name: item.name }, downloadName: item.name, outcome: item.outcome }));
    const blob = await createImageArchive(records);
    if (zipUrl) URL.revokeObjectURL(zipUrl);
    zipUrl = URL.createObjectURL(blob);
    const link = document.createElement('a'); link.href = zipUrl; link.download = 'discord-ready-pack.zip'; document.body.append(link); link.click(); link.remove();
    setStatus(`ZIP packed locally · ${sizeText(blob.size)} · ${outputRecords.length} file${outputRecords.length === 1 ? '' : 's'}.`);
  } catch (error) { setStatus(error?.message || 'Could not create the ZIP archive.', true); }
  finally { busy = false; downloadZipButton.textContent = 'DOWNLOAD PACK .ZIP ↓'; updateButtons(); }
});

renderQueue();
updateAvatarPreview();
updateBannerPreview();
