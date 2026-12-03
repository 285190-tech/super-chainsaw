import './discord.css';
import { compressImage, imageFormat, isAnimatedPng, isAnimatedWebp } from './image-compress.js';
import { createImageArchive } from './archive.js';
import { parseGIF, decompressFrames } from 'gifuct-js';
import UPNG from 'upng-js';
import { encodeGifFrames } from './animated-gif.js';
import { encodeApngFrames } from './animated-apng.js';
import { chooseWebmMimeType, getVideoCropRect, getVideoEffectRect, getVideoKeyframeRect, getVideoOutputDimensions, isWebmFile, resolveVideoTrim } from './video-tools.js';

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
let videoPreviewUrl = null;
let videoPreviewRaf = 0;
let videoPreviewSticker = null;
let videoPreviewPixelCanvas = null;
let decorPreviewGeneration = 0;
let decorPreviewBitmap = null;
let decorPreviewFile = null;
const videoOverrides = new Map();
const batchFileOptions = new Map();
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
  const hasQueuedFiles = queuedFiles.length > 0;
  const eligibleFiles = queuedFiles.filter((file) => batchFileOptions.get(fileIdentity(file))?.include !== false);
  const hasFiles = eligibleFiles.length > 0;
  for (const button of runButtons) {
    const requiresVideo = ['video', 'animated-emoji'].includes(button.dataset.run);
    const requiresImage = button.dataset.run === 'image-decor';
    button.disabled = !hasFiles || busy || (requiresVideo && !eligibleFiles.some(isWebm))
      || (requiresImage && !eligibleFiles.some((file) => imageFormat(file.name) && !isGif(file) && !isWebm(file)));
  }
  clearQueue.disabled = !hasQueuedFiles || busy;
  filesInput.disabled = busy;
  $$('.dc-file-remove').forEach((button) => { button.disabled = busy; });
  downloadZipButton.disabled = !outputRecords.length || busy;
  $$('.dc-tool-panel input, .dc-tool-panel select, .dc-tool-panel textarea').forEach((control) => { control.disabled = busy; });
  $$('#profile-name, #profile-select, #profile-save, #profile-load, #profile-delete, #profile-export, #profile-import-button, #profile-import-file').forEach((control) => { control.disabled = busy; });
  $$('#dc-file-batch-options input, #dc-file-batch-options select, #video-batch-overrides input').forEach((control) => { control.disabled = busy || control.dataset.batchDisabled === 'true'; });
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
    row.addEventListener('click', () => { activeFileIndex = index; renderQueue(); updateAvatarPreview(); updateBannerPreview(); updateVideoPreviewSource(); updateDecorPreview(); });
    row.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activeFileIndex = index; renderQueue(); updateAvatarPreview(); updateBannerPreview(); updateVideoPreviewSource(); updateDecorPreview(); }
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
      const [removedFile] = queuedFiles.splice(index, 1);
      batchFileOptions.delete(fileIdentity(removedFile)); videoOverrides.delete(fileIdentity(removedFile));
      activeFileIndex = Math.max(0, Math.min(activeFileIndex, queuedFiles.length - 1));
      renderQueue(); updateAvatarPreview(); updateBannerPreview(); updateVideoPreviewSource(); updateDecorPreview(); updateButtons(); resetOutputs();
    });
    row.append(thumb, copy, remove); fileList.append(row);
  });
  updateButtons();
  renderVideoBatchOverrides();
  renderBatchFileOptions();
}

function fileIdentity(file) { return `${file.name}:${file.size}:${file.lastModified}`; }
function renderVideoBatchOverrides() {
  const container = $('#video-batch-overrides');
  if (!container) return;
  const videos = queuedFiles.filter(isWebm);
  container.replaceChildren();
  if (!videos.length) {
    const note = document.createElement('p'); note.className = 'dc-copy'; note.textContent = 'Add WebM files to see per-file trim fields.'; container.append(note); return;
  }
  for (const file of videos) {
    const key = fileIdentity(file);
    const values = videoOverrides.get(key) || { enabled: false, start: '', end: '' };
    const row = document.createElement('div'); row.className = 'dc-batch-row';
    const title = document.createElement('strong'); title.textContent = file.name;
    const label = document.createElement('label'); label.className = 'dc-check';
    const enabled = document.createElement('input'); enabled.type = 'checkbox'; enabled.checked = values.enabled;
    label.append(enabled, document.createTextNode('Override default trim'));
    const startLabel = document.createElement('label'); startLabel.textContent = 'Start (sec)';
    const start = document.createElement('input'); start.type = 'number'; start.min = '0'; start.step = '0.01'; start.placeholder = 'Use default'; start.value = values.start; start.disabled = !values.enabled; start.dataset.batchDisabled = String(!values.enabled);
    startLabel.append(start);
    const endLabel = document.createElement('label'); endLabel.textContent = 'End (sec)';
    const end = document.createElement('input'); end.type = 'number'; end.min = '0'; end.step = '0.01'; end.placeholder = 'Use default'; end.value = values.end; end.disabled = !values.enabled; end.dataset.batchDisabled = String(!values.enabled);
    endLabel.append(end);
    const save = () => videoOverrides.set(key, { enabled: enabled.checked, start: start.value, end: end.value });
    enabled.addEventListener('change', () => { start.disabled = end.disabled = !enabled.checked; start.dataset.batchDisabled = end.dataset.batchDisabled = String(!enabled.checked); save(); });
    start.addEventListener('input', save); end.addEventListener('input', save);
    row.append(title, label, startLabel, endLabel); container.append(row);
  }
}

function renderBatchFileOptions() {
  const container = $('#dc-file-batch-options');
  if (!container) return;
  container.replaceChildren();
  if (!queuedFiles.length) { const note = document.createElement('p'); note.className = 'dc-copy'; note.textContent = 'Add files to set batch options.'; container.append(note); return; }
  for (const file of queuedFiles) {
    const key = fileIdentity(file);
    const values = batchFileOptions.get(key) || { include: true, format: 'batch', targetMiB: '' };
    const row = document.createElement('div'); row.className = 'dc-batch-row dc-file-batch-row';
    const title = document.createElement('strong'); title.textContent = file.name;
    const includeLabel = document.createElement('label'); includeLabel.className = 'dc-check';
    const include = document.createElement('input'); include.type = 'checkbox'; include.checked = values.include !== false;
    includeLabel.append(include, document.createTextNode('Include in batches'));
    const formatLabel = document.createElement('label'); formatLabel.textContent = 'Upload format';
    const format = document.createElement('select');
    for (const [value, text] of [['batch', 'Use batch default'], ['webp', 'WebP'], ['jpeg', 'JPEG'], ['avif', 'AVIF'], ['original', 'Keep original']]) {
      const option = document.createElement('option'); option.value = value; option.textContent = text; format.append(option);
    }
    format.value = values.format || 'batch'; formatLabel.append(format);
    formatLabel.hidden = !imageFormat(file.name) || isGif(file) || isWebm(file);
    const targetLabel = document.createElement('label'); targetLabel.textContent = 'Upload cap (MiB)';
    targetLabel.hidden = formatLabel.hidden;
    const target = document.createElement('input'); target.type = 'number'; target.min = '0.1'; target.max = '500'; target.step = '0.1'; target.placeholder = 'Use batch default'; target.value = values.targetMiB || ''; targetLabel.append(target);
    const save = () => batchFileOptions.set(key, { include: include.checked, format: format.value, targetMiB: target.value });
    include.addEventListener('change', () => { save(); updateButtons(); });
    format.addEventListener('change', save); target.addEventListener('input', save);
    row.append(title, includeLabel, formatLabel, targetLabel); container.append(row);
  }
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
  resetOutputs(); renderQueue(); updateAvatarPreview(); updateBannerPreview(); updateVideoPreviewSource(); updateDecorPreview();
  if (incoming.length) setStatus(`${queuedFiles.length} file${queuedFiles.length === 1 ? '' : 's'} ready · images remain on this device.`);
}

filesInput.addEventListener('change', () => { addFiles(filesInput.files); filesInput.value = ''; });
clearQueue.addEventListener('click', () => { queuedFiles = []; videoOverrides.clear(); batchFileOptions.clear(); activeFileIndex = 0; resetOutputs(); renderQueue(); updateAvatarPreview(); updateBannerPreview(); updateVideoPreviewSource(); updateDecorPreview(); setStatus('Queue cleared. Nothing was uploaded.'); });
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
for (const axis of ['x', 'y']) {
  $(`#avatar-pan-${axis}`).addEventListener('input', (event) => { $(`#avatar-pan-${axis}-value`).value = `${event.target.value}%`; updateAvatarPreview(); });
  $(`#banner-pan-${axis}`).addEventListener('input', (event) => { $(`#banner-pan-${axis}-value`).value = `${event.target.value}%`; updateBannerPreview(); });
  $(`#decor-pan-${axis}`).addEventListener('input', (event) => { $(`#decor-pan-${axis}-value`).value = `${event.target.value}%`; updateDecorPreview(); });
}
$('#decor-zoom').addEventListener('input', (event) => { $('#decor-zoom-value').value = `${Number(event.target.value).toFixed(2)}×`; updateDecorPreview(); });
$('#avatar-jpeg').addEventListener('change', (event) => { $('#avatar-bg-wrap').hidden = !event.target.checked; });
$('#banner-preset').addEventListener('change', (event) => {
  const custom = event.target.value === 'custom';
  $('#banner-width-wrap').hidden = !custom;
  $('#banner-height-wrap').hidden = !custom;
});
$('#banner-quality').addEventListener('input', (event) => { $('#banner-quality-value').value = `${event.target.value}%`; });
$('#video-effect').addEventListener('change', (event) => { $('#video-motion-speed-wrap').hidden = !['bounce', 'pulse', 'stretch', 'accordion', 'accordion-height', 'pinch', 'wobble', 'collapse-height'].includes(event.target.value); });
$('#video-volume').addEventListener('input', (event) => { $('#video-volume-value').value = `${event.target.value}%`; });
$('#panel-video').addEventListener('input', () => drawVideoPreview());
$('#panel-video').addEventListener('change', async (event) => {
  if (event.target.id === 'video-overlay-image') {
    videoPreviewSticker?.close(); videoPreviewSticker = null;
    const file = event.target.files[0];
    if (file) { try { videoPreviewSticker = await createImageBitmap(file); } catch { setStatus('Could not preview that sticker image.', true); } }
  }
  drawVideoPreview();
});
$('#video-preview-toggle').addEventListener('click', async () => {
  const video = $('#video-preview-source');
  try {
    const { start, end } = getPreviewTrim(video.duration);
    if (video.currentTime < start || video.currentTime >= end) {
      const seeked = waitForMediaEvent(video, 'seeked', 'Could not seek to the preview start.'); video.currentTime = start; await seeked;
    }
    if (video.paused) { await video.play(); $('#video-preview-toggle').textContent = 'Pause preview'; drawVideoPreview(); }
    else { video.pause(); $('#video-preview-toggle').textContent = 'Play preview'; drawVideoPreview(); }
  } catch (error) { $('#video-preview-note').textContent = error.message; }
});
$('#video-preview-source').addEventListener('ended', () => { $('#video-preview-toggle').textContent = 'Play preview'; drawVideoPreview(); });
$('#panel-image-decor').addEventListener('input', updateDecorPreview);
$('#panel-image-decor').addEventListener('change', updateDecorPreview);
const decorCanvas = $('#decor-preview-canvas');
let cropDrag = null;
decorCanvas.addEventListener('pointerdown', (event) => {
  if (!queuedFiles[activeFileIndex] || isWebm(queuedFiles[activeFileIndex])) return;
  cropDrag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, panX: Number($('#decor-pan-x').value), panY: Number($('#decor-pan-y').value) };
  decorCanvas.setPointerCapture(event.pointerId); decorCanvas.classList.add('is-dragging'); event.preventDefault();
});
decorCanvas.addEventListener('pointermove', (event) => {
  if (!cropDrag || cropDrag.pointerId !== event.pointerId) return;
  const rect = decorCanvas.getBoundingClientRect();
  $('#decor-pan-x').value = String(Math.max(-100, Math.min(100, cropDrag.panX + (event.clientX - cropDrag.x) / rect.width * 200)));
  $('#decor-pan-y').value = String(Math.max(-100, Math.min(100, cropDrag.panY + (event.clientY - cropDrag.y) / rect.height * 200)));
  $('#decor-pan-x').dispatchEvent(new Event('input', { bubbles: true }));
  $('#decor-pan-y').dispatchEvent(new Event('input', { bubbles: true }));
});
const endDecorDrag = (event) => { if (cropDrag?.pointerId === event.pointerId) { cropDrag = null; decorCanvas.classList.remove('is-dragging'); } };
decorCanvas.addEventListener('pointerup', endDecorDrag);
decorCanvas.addEventListener('pointercancel', endDecorDrag);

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
  image.style.objectPosition = `${50 + Number($('#avatar-pan-x').value) / 2}% ${50 + Number($('#avatar-pan-y').value) / 2}%`;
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
  image.style.objectPosition = `${50 + Number($('#banner-pan-x').value) / 2}% ${50 + Number($('#banner-pan-y').value) / 2}%`;
}

function updateDecorPreview() {
  const canvas = $('#decor-preview-canvas');
  if (!canvas) return;
  const file = queuedFiles[activeFileIndex];
  const note = $('#decor-preview-note');
  const supported = file && imageFormat(file.name) && !isGif(file) && !isWebm(file);
  if (file !== decorPreviewFile) {
    decorPreviewGeneration += 1;
    decorPreviewBitmap?.close(); decorPreviewBitmap = null; decorPreviewFile = file || null;
    if (!supported) {
      const ctx = canvas.getContext('2d'); ctx.clearRect(0, 0, canvas.width, canvas.height);
      note.textContent = 'Select a static PNG, JPEG, or WebP image in the queue to see a preview.'; return;
    }
    const generation = decorPreviewGeneration;
    note.textContent = `Loading ${file.name} preview…`;
    loadBitmap(file).then((bitmap) => {
      if (generation !== decorPreviewGeneration) { bitmap.close(); return; }
      decorPreviewBitmap = bitmap;
      try { drawDecoratedImage(canvas, bitmap, getDecorSettings()); note.textContent = `Previewing ${file.name} · drag to reframe.`; }
      catch (error) { note.textContent = error.message; }
    }).catch(() => { note.textContent = 'Could not preview this image.'; });
    return;
  }
  if (!supported || !decorPreviewBitmap) return;
  try { drawDecoratedImage(canvas, decorPreviewBitmap, getDecorSettings()); note.textContent = `Previewing ${file.name} · drag to reframe.`; }
  catch (error) { note.textContent = error.message; }
}

function stopVideoPreview() {
  const video = $('#video-preview-source');
  video.pause();
  cancelAnimationFrame(videoPreviewRaf); videoPreviewRaf = 0;
  $('#video-preview-toggle').textContent = 'Play preview';
}
function updateVideoPreviewSource() {
  const video = $('#video-preview-source');
  const button = $('#video-preview-toggle');
  const note = $('#video-preview-note');
  const audioPreview = $('#video-audio-preview');
  stopVideoPreview(); audioPreview.pause();
  if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
  videoPreviewUrl = null;
  const file = queuedFiles[activeFileIndex];
  if (!file || !isWebm(file)) {
    video.removeAttribute('src'); video.load(); audioPreview.pause(); audioPreview.removeAttribute('src'); audioPreview.load(); button.disabled = true;
    const context = $('#video-preview-canvas').getContext('2d'); context.clearRect(0, 0, 480, 270);
    note.textContent = 'Select a queued WebM to preview your crop, effects, caption, and sticker. This preview is local and does not export.'; return;
  }
  videoPreviewUrl = URL.createObjectURL(file);
  video.src = videoPreviewUrl; video.load(); audioPreview.src = videoPreviewUrl; audioPreview.load(); button.disabled = false;
  note.textContent = `Previewing ${file.name} · click play to review the current settings.`;
  video.addEventListener('loadedmetadata', () => {
    try { video.currentTime = Math.min(getPreviewTrim(video.duration).start, Math.max(0, video.duration - 0.01)); } catch { /* Metadata may not be seekable yet. */ }
    drawVideoPreview();
  }, { once: true });
}
function getPreviewTrim(duration) {
  const file = queuedFiles[activeFileIndex];
  const override = file ? videoOverrides.get(fileIdentity(file)) : null;
  const enabled = override?.enabled;
  const start = Number(enabled && override.start !== '' ? override.start : $('#video-trim-start').value) || 0;
  const endValue = enabled && override.end !== '' ? override.end : $('#video-trim-end').value;
  const end = Number(endValue) || duration;
  return { start, end };
}
function drawVideoPreview() {
  const video = $('#video-preview-source');
  const canvas = $('#video-preview-canvas');
  const context = canvas.getContext('2d');
  if (!context || !video.videoWidth || !video.videoHeight) return;
  const requestedWidth = Number($('#video-width').value) || 480;
  const requestedHeight = Number($('#video-height').value) || 270;
  const dimensions = getVideoOutputDimensions(video.videoWidth, video.videoHeight, requestedWidth, requestedHeight, $('#video-keep-aspect').checked);
  const scale = Math.min(1, 480 / dimensions.width, 320 / dimensions.height);
  const targetWidth = Math.max(1, Math.round(dimensions.width * scale));
  const targetHeight = Math.max(1, Math.round(dimensions.height * scale));
  if (canvas.width !== targetWidth || canvas.height !== targetHeight) { canvas.width = targetWidth; canvas.height = targetHeight; }
  const width = canvas.width; const height = canvas.height;
  const { start, end: trimEnd } = getPreviewTrim(video.duration);
  const total = Math.max(0.1, trimEnd - start);
  const elapsed = Math.max(0, video.currentTime - start);
  const crop = getVideoCropRect(video.videoWidth, video.videoHeight, width, height, $('#video-fit').value);
  const effect = $('#video-effect').value;
  const speed = Number($('#video-motion-speed').value);
  let frame = getVideoEffectRect(effect, crop, width, height, elapsed, speed);
  if ($('#keyframes-enabled').checked) {
    frame = getVideoKeyframeRect(frame, width, height, elapsed / total, {
      startScale: Number($('#keyframe-start-scale').value), endScale: Number($('#keyframe-end-scale').value),
      startX: Number($('#keyframe-start-x').value), endX: Number($('#keyframe-end-x').value),
      startY: Number($('#keyframe-start-y').value), endY: Number($('#keyframe-end-y').value), easing: $('#keyframe-easing').value,
    });
  }
  context.fillStyle = $('#video-background').value; context.fillRect(0, 0, width, height);
  context.save(); context.filter = ({ grayscale: 'grayscale(1)', sepia: 'sepia(1)', invert: 'invert(1)', blur: 'blur(2px)', none: 'none' })[$('#video-filter').value] || 'none';
  if ($('#video-mirror').checked) { context.translate(width, 0); context.scale(-1, 1); }
  context.drawImage(video, frame.sx, frame.sy, frame.sw, frame.sh, frame.dx, frame.dy, frame.dw, frame.dh); context.restore(); context.filter = 'none';
  if ($('#video-pixelate').checked) {
    if (!videoPreviewPixelCanvas) videoPreviewPixelCanvas = document.createElement('canvas');
    const pixel = videoPreviewPixelCanvas;
    pixel.width = Math.max(12, Math.round(width / 28)); pixel.height = Math.max(12, Math.round(height / 28));
    const pixelContext = pixel.getContext('2d'); pixelContext.drawImage(canvas, 0, 0, pixel.width, pixel.height);
    context.save(); context.clearRect(0, 0, width, height); context.imageSmoothingEnabled = false; context.drawImage(pixel, 0, 0, width, height); context.restore();
  }
  const overlaySettings = {
    caption: $('#video-caption').value, captionStart: Number($('#video-caption-start').value) || 0,
    captionEnd: $('#video-caption-end').value ? Number($('#video-caption-end').value) : null,
    captionSize: Number($('#video-caption-size').value) || 28, captionPosition: $('#video-caption-position').value,
    captionColor: $('#video-caption-color').value, stickerSize: Number($('#video-overlay-size').value) || 22,
    stickerPosition: $('#video-overlay-position').value,
  };
  drawVideoOverlays(context, width, height, elapsed, total, overlaySettings, videoPreviewSticker);
  if (!video.paused && video.currentTime >= trimEnd) {
    video.pause(); $('#video-preview-toggle').textContent = 'Play preview';
  } else if (!video.paused && !video.ended) videoPreviewRaf = requestAnimationFrame(drawVideoPreview);
}

function outputName(file, suffix, extension) { return `${cleanStem(file?.name || suffix)}-${suffix}.${extension}`; }
function loadBitmap(file) {
  return createImageBitmap(file, { imageOrientation: 'from-image' });
}
function canvasBlob(canvas, type = 'image/png', quality = 0.9) {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Your browser could not encode this image.')), type, quality));
}
function drawIntoSquare(context, bitmap, size, fit = 'contain', background = null, crop = {}) {
  if (background) { context.fillStyle = background; context.fillRect(0, 0, size, size); }
  const zoom = Number(crop.zoom) || 1;
  const scale = (fit === 'cover' ? Math.max(size / bitmap.width, size / bitmap.height) : Math.min(size / bitmap.width, size / bitmap.height)) * zoom;
  const width = bitmap.width * scale; const height = bitmap.height * scale;
  const dx = (size - width) / 2 + (Number(crop.panX) || 0) / 100 * size / 2;
  const dy = (size - height) / 2 + (Number(crop.panY) || 0) / 100 * size / 2;
  context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, dx, dy, width, height);
}
function getDecorSettings() {
  const size = Number($('#decor-size').value);
  const borderWidth = Number($('#decor-border-width').value);
  const textSize = Number($('#decor-text-size').value);
  if (![128, 256, 512].includes(size)) throw new Error('Choose a supported square canvas size.');
  if (!Number.isFinite(borderWidth) || borderWidth < 0 || borderWidth > 24) throw new Error('Border width must be between 0 and 24 pixels.');
  if (!Number.isFinite(textSize) || textSize < 6 || textSize > 30) throw new Error('Text size must be between 6% and 30%.');
  return {
    size, fit: $('#decor-fit').value,
    zoom: Number($('#decor-zoom').value), panX: Number($('#decor-pan-x').value), panY: Number($('#decor-pan-y').value),
    background: $('#decor-background-mode').value === 'solid' ? $('#decor-background').value : null,
    borderWidth, borderColor: $('#decor-border-color').value,
    text: $('#decor-text').value.trim(), textPosition: $('#decor-text-position').value,
    textColor: $('#decor-text-color').value, textSize: size * textSize / 100,
  };
}
function drawDecoratedImage(canvas, bitmap, settings) {
  canvas.width = settings.size; canvas.height = settings.size;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is unavailable for image decoration.');
  context.clearRect(0, 0, settings.size, settings.size);
  drawIntoSquare(context, bitmap, settings.size, settings.fit, settings.background, settings);
  if (settings.borderWidth > 0) {
    context.save(); context.strokeStyle = settings.borderColor; context.lineWidth = settings.borderWidth;
    context.strokeRect(settings.borderWidth / 2, settings.borderWidth / 2, settings.size - settings.borderWidth, settings.size - settings.borderWidth); context.restore();
  }
  if (settings.text) {
    const bandHeight = Math.ceil(settings.textSize * 1.65);
    let centerY = settings.size - bandHeight / 2;
    if (settings.textPosition === 'top') centerY = bandHeight / 2;
    if (settings.textPosition === 'center') centerY = settings.size / 2;
    context.save();
    context.fillStyle = 'rgba(0,0,0,.42)'; context.fillRect(0, centerY - bandHeight / 2, settings.size, bandHeight);
    context.font = `800 ${settings.textSize}px system-ui, sans-serif`; context.textAlign = 'center'; context.textBaseline = 'middle';
    context.lineJoin = 'round'; context.lineWidth = Math.max(2, settings.textSize * .12); context.strokeStyle = 'rgba(0,0,0,.8)'; context.fillStyle = settings.textColor;
    context.strokeText(settings.text, settings.size / 2, centerY, settings.size * .9); context.fillText(settings.text, settings.size / 2, centerY, settings.size * .9);
    context.restore();
  }
  return context;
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
    const perFile = batchFileOptions.get(fileIdentity(file));
    const fileFormat = perFile?.format && perFile.format !== 'batch' ? perFile.format : outputFormat;
    let fileTargetKb = kb;
    if (perFile?.targetMiB) {
      const targetMiB = Number(perFile.targetMiB);
      if (!Number.isFinite(targetMiB) || targetMiB < 0.1 || targetMiB > 500) throw new Error(`${file.name}: upload cap must be between 0.1 and 500 MiB.`);
      fileTargetKb = targetMiB * 1024;
    }
    const outcome = await compressImage(file, { quality, maxDimension, outputFormat: fileFormat, jpegBackground: $('#upload-jpeg-background').value, maxOutputBytes: Math.round(fileTargetKb * 1024), onProgress: (step) => setStatus(`${files[i].name} · ${step}`) });
    const ext = fileFormat === 'original' ? extOf(file.name) : fileFormat === 'jpeg' ? 'jpg' : fileFormat;
    output.push({ file, blob: outcome.blob, name: outputName(file, 'discord', ext), detail: `${sizeText(file.size)} → ${sizeText(outcome.blob.size)} · ${outcome.targetMet ? 'target met' : 'best effort; target not reached'} · ${outcome.width} × ${outcome.height}` });
  }
  return output;
}
async function runAvatar(files) {
  const selectedFile = queuedFiles[activeFileIndex];
  const file = files.find((candidate) => candidate === selectedFile) || files[0];
  if (!file) throw new Error('Select an image in the queue first.');
  const size = Number($('#avatar-size').value);
  const jpeg = $('#avatar-jpeg').checked;
  const bitmap = await loadBitmap(file);
  try {
    await staticFileCheck(file);
    const side = Math.min(bitmap.width, bitmap.height) / Number($('#avatar-zoom').value);
    const availableX = bitmap.width - side; const availableY = bitmap.height - side;
    const sx = availableX / 2 + Number($('#avatar-pan-x').value) / 100 * availableX / 2;
    const sy = availableY / 2 + Number($('#avatar-pan-y').value) / 100 * availableY / 2;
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
async function runImageDecor(files) {
  const images = files.filter((file) => imageFormat(file.name) && !isGif(file));
  if (!images.length) throw new Error('Add a static PNG, JPEG, or WebP image to decorate.');
  const settings = getDecorSettings();
  const outputs = [];
  for (let index = 0; index < images.length; index += 1) {
    const file = images[index];
    setStatus(`Decorating image ${index + 1} of ${images.length} · ${file.name}…`);
    await staticFileCheck(file);
    const bitmap = await loadBitmap(file);
    try {
      const canvas = document.createElement('canvas');
      drawDecoratedImage(canvas, bitmap, settings);
      const blob = await canvasBlob(canvas, 'image/png');
      outputs.push({ file, blob, name: outputName(file, 'discord-decor', 'png'), detail: `${bitmap.width} × ${bitmap.height} → ${settings.size} × ${settings.size} px · ${settings.fit} · ${settings.background ? 'solid background' : 'transparent'} · ${sizeText(blob.size)}` });
    } finally { bitmap.close(); }
  }
  return outputs;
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
      const availableX = bitmap.width - sw; const availableY = bitmap.height - sh;
      const sx = availableX / 2 + Number($('#banner-pan-x').value) / 100 * availableX / 2;
      const sy = availableY / 2 + Number($('#banner-pan-y').value) / 100 * availableY / 2;
      context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, sx, sy, sw, sh, 0, 0, width, height);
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

function drawVideoOverlays(context, width, height, elapsed, totalDuration, settings, overlayBitmap) {
  if (overlayBitmap) {
    const targetWidth = Math.min(width * 0.7, width * settings.stickerSize / 100);
    const scale = Math.min(targetWidth / overlayBitmap.width, height * 0.45 / overlayBitmap.height);
    const drawWidth = overlayBitmap.width * scale;
    const drawHeight = overlayBitmap.height * scale;
    const margin = Math.max(12, Math.round(width * 0.025));
    let x = margin; let y = height - drawHeight - margin;
    if (settings.stickerPosition.includes('right')) x = width - drawWidth - margin;
    if (settings.stickerPosition.includes('top')) y = margin;
    if (settings.stickerPosition === 'center') { x = (width - drawWidth) / 2; y = (height - drawHeight) / 2; }
    context.drawImage(overlayBitmap, x, y, drawWidth, drawHeight);
  }

  const caption = settings.caption.trim();
  const captionEnd = settings.captionEnd === null ? totalDuration : settings.captionEnd;
  if (!caption || elapsed < settings.captionStart || elapsed > captionEnd) return;
  const fontSize = settings.captionSize;
  const lines = caption.split(/\r?\n/).slice(0, 3);
  const lineHeight = fontSize * 1.2;
  const blockHeight = lines.length * lineHeight;
  const margin = Math.max(14, Math.round(width * 0.035));
  let centerY = height - margin - blockHeight / 2;
  if (settings.captionPosition === 'top') centerY = margin + blockHeight / 2;
  if (settings.captionPosition === 'center') centerY = height / 2;
  context.save();
  context.font = `700 ${fontSize}px system-ui, sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.lineJoin = 'round';
  context.lineWidth = Math.max(2, fontSize * 0.14);
  context.strokeStyle = 'rgba(0,0,0,.82)';
  context.fillStyle = settings.captionColor;
  context.shadowColor = 'rgba(0,0,0,.45)';
  context.shadowBlur = Math.max(2, fontSize * 0.12);
  lines.forEach((line, index) => {
    const y = centerY + (index - (lines.length - 1) / 2) * lineHeight;
    context.strokeText(line, width / 2, y, width - margin * 2);
    context.fillText(line, width / 2, y, width - margin * 2);
  });
  context.restore();
}

function waitForVideoSegment(video, endSeconds) {
  return new Promise((resolve, reject) => {
    let frameId = 0;
    const cleanup = () => {
      cancelAnimationFrame(frameId);
      video.removeEventListener('error', onError);
    };
    const onError = () => { cleanup(); reject(new Error('Playback failed while trimming this WebM.')); };
    const check = () => {
      if (video.currentTime >= endSeconds || video.ended) {
        cleanup(); video.pause(); resolve();
      } else frameId = requestAnimationFrame(check);
    };
    video.addEventListener('error', onError, { once: true });
    check();
  });
}

async function reencodeWebm(file, trimOverride = null) {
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
  let overlayBitmap;
  let pixelCanvas;
  let audioGainNode;
  let audioAnalyser;
  let audioSamples;
  let audioMode = 'normal';
  let autoLevelGain = 1;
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
    const useOverride = trimOverride?.enabled;
    const trimStart = useOverride && trimOverride.start !== '' ? trimOverride.start : $('#video-trim-start').value;
    const trimEnd = useOverride && trimOverride.end !== '' ? trimOverride.end : ($('#video-trim-end').value || null);
    const trim = resolveVideoTrim(video.duration, trimStart, trimEnd, Number($('#video-repeat').value), durationLimit);
    const keepAspect = $('#video-keep-aspect').checked;
    const { width, height } = getVideoOutputDimensions(video.videoWidth, video.videoHeight, Number($('#video-width').value), Number($('#video-height').value), keepAspect);
    const fit = $('#video-fit').value;
    const effect = $('#video-effect').value;
    const motionSpeed = Number($('#video-motion-speed').value);
    const background = $('#video-background').value;
    const frameRate = Number($('#video-fps').value);
    const bitRate = Number($('#video-bitrate').value);
    const keyframesEnabled = $('#keyframes-enabled').checked;
    const keyframes = keyframesEnabled ? {
      startScale: Number($('#keyframe-start-scale').value), endScale: Number($('#keyframe-end-scale').value),
      startX: Number($('#keyframe-start-x').value), endX: Number($('#keyframe-end-x').value),
      startY: Number($('#keyframe-start-y').value), endY: Number($('#keyframe-end-y').value),
      easing: $('#keyframe-easing').value,
    } : null;
    if (keyframes && (!Object.values(keyframes).slice(0, 6).every(Number.isFinite)
      || keyframes.startScale < 5 || keyframes.startScale > 300 || keyframes.endScale < 5 || keyframes.endScale > 300
      || [keyframes.startX, keyframes.endX, keyframes.startY, keyframes.endY].some((value) => value < -100 || value > 100))) {
      throw new Error('Keyframe scale must be 5–300%, and X/Y offsets must be between −100% and 100%.');
    }
    const visualFilter = ({ grayscale: 'grayscale(1)', sepia: 'sepia(1)', invert: 'invert(1)', blur: 'blur(2px)', none: 'none' })[$('#video-filter').value] || 'none';
    const overlayFile = $('#video-overlay-image').files[0];
    if (overlayFile) overlayBitmap = await createImageBitmap(overlayFile);
    const captionStart = Number($('#video-caption-start').value || 0);
    const captionEnd = $('#video-caption-end').value ? Number($('#video-caption-end').value) : null;
    if (!Number.isFinite(captionStart) || captionStart < 0 || captionStart > trim.outputDuration
      || (captionEnd !== null && (!Number.isFinite(captionEnd) || captionEnd <= captionStart || captionEnd > trim.outputDuration))) {
      throw new Error('Caption timing must fit inside the trimmed and repeated output duration.');
    }
    const fadeIn = Math.max(0, Number($('#video-fade-in').value) || 0);
    const fadeOut = Math.max(0, Number($('#video-fade-out').value) || 0);
    audioMode = $('#video-audio-mode').value;
    const stickerSize = Number($('#video-overlay-size').value);
    if (!Number.isFinite(stickerSize) || stickerSize < 5 || stickerSize > 70) throw new Error('Sticker size must be between 5% and 70% of the frame width.');
    const overlaySettings = {
      caption: $('#video-caption').value,
      captionStart,
      captionEnd,
      captionSize: Math.max(12, Math.min(96, Number($('#video-caption-size').value) || 28)),
      captionPosition: $('#video-caption-position').value,
      captionColor: $('#video-caption-color').value,
      stickerSize,
      stickerPosition: $('#video-overlay-position').value,
    };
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
        audioGainNode = audioContext.createGain();
        if (audioMode === 'level') {
          audioAnalyser = audioContext.createAnalyser(); audioAnalyser.fftSize = 1024; audioSamples = new Float32Array(audioAnalyser.fftSize);
          source.connect(audioAnalyser);
          const compressor = audioContext.createDynamicsCompressor();
          compressor.threshold.value = -18; compressor.knee.value = 16; compressor.ratio.value = 4;
          compressor.attack.value = 0.012; compressor.release.value = 0.24;
          source.connect(compressor); compressor.connect(audioGainNode);
        } else source.connect(audioGainNode);
        audioGainNode.connect(destination);
        const silentMonitor = audioContext.createGain(); silentMonitor.gain.value = 0;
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
    if ($('#video-pixelate').checked) {
      pixelCanvas = document.createElement('canvas');
      pixelCanvas.width = Math.max(12, Math.round(width / 28));
      pixelCanvas.height = Math.max(12, Math.round(height / 28));
    }
    const pixelContext = pixelCanvas?.getContext('2d');
    const mirror = $('#video-mirror').checked;
    const totalDuration = trim.outputDuration;
    let currentPass = 0;
    let exportElapsed = 0;
    const draw = () => {
      context.filter = 'none';
      context.fillStyle = background;
      context.fillRect(0, 0, width, height);
      let frame = getVideoEffectRect(effect, crop, width, height, exportElapsed, motionSpeed);
      if (keyframes) frame = getVideoKeyframeRect(frame, width, height, exportElapsed / totalDuration, keyframes);
      context.imageSmoothingEnabled = !['stripe', 'vertical-stripe', 'pinch', 'collapse-height', 'accordion-height'].includes(effect);
      context.save();
      context.filter = visualFilter;
      if (mirror) { context.translate(width, 0); context.scale(-1, 1); }
      context.drawImage(video, frame.sx, frame.sy, frame.sw, frame.sh, frame.dx, frame.dy, frame.dw, frame.dh);
      context.restore();
      context.filter = 'none';
      if (pixelContext) {
        pixelContext.clearRect(0, 0, pixelCanvas.width, pixelCanvas.height);
        pixelContext.drawImage(canvas, 0, 0, pixelCanvas.width, pixelCanvas.height);
        context.save(); context.clearRect(0, 0, width, height); context.imageSmoothingEnabled = false;
        context.drawImage(pixelCanvas, 0, 0, width, height); context.restore();
      }
      drawVideoOverlays(context, width, height, exportElapsed, totalDuration, overlaySettings, overlayBitmap);
    };
    draw();
    const paint = () => {
      const segmentProgress = video.paused ? 0 : Math.max(0, Math.min(trim.segmentDuration, video.currentTime - trim.start));
      exportElapsed = Math.min(totalDuration, currentPass * trim.segmentDuration + segmentProgress);
      if (audioGainNode && audioAvailable) {
        const volume = $('#video-mute').checked ? 0 : Number($('#video-volume').value) / 100 * (audioMode === 'duck' ? 0.35 : 1);
        const fadeInGain = fadeIn ? Math.min(1, exportElapsed / fadeIn) : 1;
        const fadeOutGain = fadeOut ? Math.min(1, (totalDuration - exportElapsed) / fadeOut) : 1;
        if (audioMode === 'level' && audioAnalyser && audioSamples) {
          audioAnalyser.getFloatTimeDomainData(audioSamples);
          let sumSquares = 0; for (const sample of audioSamples) sumSquares += sample * sample;
          const rms = Math.sqrt(sumSquares / audioSamples.length);
          const desired = rms > 0.008 ? Math.max(0.65, Math.min(2.5, 0.14 / rms)) : 1;
          autoLevelGain += (desired - autoLevelGain) * 0.08;
        }
        const gainCeiling = audioMode === 'level' ? 2.5 : 1;
        audioGainNode.gain.value = Math.max(0, Math.min(gainCeiling, volume * fadeInGain * fadeOutGain * autoLevelGain));
      }
      draw();
      setStatus(`Re-encoding segment ${currentPass + 1}/${trim.repeatCount} · ${exportElapsed.toFixed(1)} / ${totalDuration.toFixed(1)} sec · ${width} × ${height} · ${audioAvailable ? 'audio enabled' : 'video only'}`);
      if (!shouldStop) rafId = requestAnimationFrame(paint);
    };
    if (Math.abs(video.currentTime - trim.start) > 0.015) {
      const initialSeek = waitForMediaEvent(video, 'seeked', 'Could not seek to the selected trim start.');
      video.currentTime = trim.start;
      await initialSeek;
    }
    draw();
    recorder.start(500);
    paint();
    for (let pass = 0; pass < trim.repeatCount; pass += 1) {
      currentPass = pass;
      if (Math.abs(video.currentTime - trim.start) > 0.015) {
        const seeked = waitForMediaEvent(video, 'seeked', 'Could not seek to the trim start.');
        video.currentTime = trim.start;
        await seeked;
      }
      await video.play();
      await waitForVideoSegment(video, trim.end);
      video.pause();
    }
    currentPass = trim.repeatCount - 1;
    exportElapsed = totalDuration;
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
      detail: `${video.videoWidth} × ${video.videoHeight} → ${width} × ${height} px · ${effectText} · ${trim.outputDuration.toFixed(1)} sec · ${trim.repeatCount} play${trim.repeatCount === 1 ? '' : 's'} · ${audioAvailable && !$('#video-mute').checked ? (audioMode === 'level' ? 'leveled audio' : audioMode === 'duck' ? 'reduced audio' : 'audio mixed') : 'muted'} · ${sizeText(blob.size)}`,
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
    overlayBitmap?.close();
    if (pixelCanvas) { pixelCanvas.width = 0; pixelCanvas.height = 0; }
    video.pause(); video.removeAttribute('src'); video.load();
    URL.revokeObjectURL(fileUrl);
  }
}

async function runAnimatedEmoji(files) {
  const file = files.find(isWebm);
  if (!file) throw new Error('Add a WebM video to the queue to make an animated emoji.');
  const video = document.createElement('video');
  const fileUrl = URL.createObjectURL(file);
  video.preload = 'auto'; video.muted = true; video.playsInline = true; video.src = fileUrl; video.load();
  try {
    await waitForMediaEvent(video, 'loadedmetadata', 'Could not read this WebM video.');
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) await waitForMediaEvent(video, 'loadeddata', 'Could not decode a frame from this video.');
    const start = Number($('#emoji-animation-start').value);
    const length = Number($('#emoji-animation-length').value);
    const fps = Number($('#emoji-animation-fps').value);
    const size = Number($('#emoji-animation-size').value);
    if (!Number.isFinite(start) || start < 0 || start >= video.duration) throw new Error('Clip start must be inside the WebM.');
    if (!Number.isFinite(length) || length < 0.1 || length > 6 || start + length > video.duration) throw new Error('Choose a clip length from 0.1 to 6 seconds that fits inside the video.');
    const frameCount = Math.max(2, Math.ceil(length * fps));
    if (frameCount > 90) throw new Error('The animated emoji export is limited to 90 frames.');
    const canvas = document.createElement('canvas'); canvas.width = size; canvas.height = size;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Canvas is unavailable for animated export.');
    const crop = getVideoCropRect(video.videoWidth, video.videoHeight, size, size, $('#emoji-animation-fit').value);
    const frames = [];
    for (let index = 0; index < frameCount; index += 1) {
      const time = Math.min(start + length, start + index / fps);
      if (Math.abs(video.currentTime - time) > 0.01) {
        const seeked = waitForMediaEvent(video, 'seeked', 'Could not seek to a frame in this WebM.');
        video.currentTime = time;
        await seeked;
      }
      const keepTransparency = $('#emoji-animation-format').value === 'apng' && $('#emoji-animation-transparent').checked;
      if (keepTransparency) context.clearRect(0, 0, size, size);
      else { context.fillStyle = $('#emoji-animation-background').value; context.fillRect(0, 0, size, size); }
      context.imageSmoothingEnabled = true; context.imageSmoothingQuality = 'high';
      context.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, crop.dx, crop.dy, crop.dw, crop.dh);
      frames.push(context.getImageData(0, 0, size, size).data.buffer);
      setStatus(`Sampling animated emoji · frame ${index + 1} of ${frameCount}…`);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const format = $('#emoji-animation-format').value;
    const colors = Number($('#emoji-animation-colors').value);
    const delay = Math.round(1000 / fps);
    let blob; let extension;
    if (format === 'gif') {
      const encoded = await encodeGifFrames(frames.map((buffer) => ({ buffer, width: size, height: size, delay })), colors,
        (complete, total) => setStatus(`Encoding animated emoji · frame ${complete} of ${total}…`));
      blob = new Blob([encoded], { type: 'image/gif' }); extension = 'gif';
    } else {
      blob = new Blob([encodeApngFrames(frames, size, size, colors, frames.map(() => delay))], { type: 'image/png' });
      extension = 'png';
    }
    return [{ file, blob, name: outputName(file, 'animated-emoji', extension), detail: `${size} × ${size} px · ${frameCount} frames at ${fps} fps · ${length.toFixed(1)} sec · silent · ${sizeText(blob.size)}` }];
  } finally {
    video.pause(); video.removeAttribute('src'); video.load(); URL.revokeObjectURL(fileUrl);
  }
}

async function runVideo(files) {
  const videos = files.filter(isWebm);
  if (!videos.length) throw new Error('Add a .webm video to the queue first.');
  const outputs = [];
  for (let index = 0; index < videos.length; index += 1) {
    setStatus(`Opening WebM ${index + 1} of ${videos.length} · ${videos[index].name}…`);
    const override = videoOverrides.get(fileIdentity(videos[index]));
    outputs.push(await reencodeWebm(videos[index], override));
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
    const files = queuedFiles.filter((file) => batchFileOptions.get(fileIdentity(file))?.include !== false);
    if (!files.length) throw new Error('All queued files are skipped. Include at least one file in Batch routing.');
    let output;
    if (name === 'upload') output = await runUpload(files);
    else if (name === 'avatar') output = await runAvatar(files);
    else if (name === 'emoji') output = await runEmoji(files);
    else if (name === 'banner') output = await runBanner(files);
    else if (name === 'sticker') output = await runSticker(files);
    else if (name === 'animation') output = await runAnimation(files);
    else if (name === 'sheet') output = await runSheet(files);
    else if (name === 'video') output = await runVideo(files);
    else if (name === 'image-decor') output = await runImageDecor(files);
    else if (name === 'animated-emoji') output = await runAnimatedEmoji(files);
    addOutputRecords(output);
    const outputBytes = output.reduce((total, item) => total + item.blob.size, 0);
    const warnings = output.filter((item) => item.warning).map((item) => `${item.name}: ${item.warning}`).join(' ');
    setStatus(`${output.length} local output${output.length === 1 ? '' : 's'} ready · ${sizeText(outputBytes)} total. Originals remain unchanged.${warnings ? ` ${warnings}` : ''}`);
  } catch (error) {
    setStatus(error?.message || 'Could not prepare these images.', true);
  } finally {
    busy = false;
    for (const button of runButtons) button.innerHTML = `${button.dataset.run === 'upload' ? 'PREP UPLOAD' : button.dataset.run === 'avatar' ? 'MAKE ICON' : button.dataset.run === 'emoji' ? 'MAKE EMOJI' : button.dataset.run === 'banner' ? 'PREP BANNER' : button.dataset.run === 'sticker' ? 'BUILD STICKERS' : button.dataset.run === 'animation' ? 'TRIM ANIMATION' : button.dataset.run === 'video' ? 'RESIZE VIDEO' : button.dataset.run === 'animated-emoji' ? 'EXPORT ANIMATED EMOJI' : button.dataset.run === 'image-decor' ? 'DECORATE IMAGES' : 'MAKE CONTACT SHEET'} <b>↗</b>`;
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

const PROFILE_STORAGE_KEY = 'super-chainsaw.discord.profiles.v1';
function readLocalProfiles() {
  try {
    const value = JSON.parse(localStorage.getItem(PROFILE_STORAGE_KEY) || '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}
function refreshProfileList(selected = '') {
  const select = $('#profile-select');
  select.replaceChildren(new Option('Choose a profile', ''));
  for (const name of Object.keys(readLocalProfiles()).sort((a, b) => a.localeCompare(b))) select.add(new Option(name, name));
  select.value = selected;
}
function captureProfileSettings() {
  const settings = {};
  document.querySelectorAll('.dc-tool-panel input, .dc-tool-panel select, .dc-tool-panel textarea').forEach((control) => {
    if (!control.id || control.type === 'file' || control.type === 'button') return;
    settings[control.id] = control.type === 'checkbox' ? control.checked : control.value;
  });
  return settings;
}
function applyProfileSettings(settings) {
  for (const [id, value] of Object.entries(settings)) {
    const control = document.getElementById(id);
    if (!control || !control.closest('.dc-tool-panel') || control.type === 'file' || control.type === 'button') continue;
    if (control.type === 'checkbox') {
      if (typeof value !== 'boolean') continue;
      control.checked = value;
    } else if (control.tagName === 'SELECT') {
      const stringValue = String(value);
      if (![...control.options].some((option) => option.value === stringValue)) continue;
      control.value = stringValue;
    } else {
      const stringValue = String(value);
      if (control.type === 'number' || control.type === 'range') {
        const numeric = Number(stringValue);
        if (!Number.isFinite(numeric) || (control.min !== '' && numeric < Number(control.min)) || (control.max !== '' && numeric > Number(control.max))) continue;
      }
      if (control.type === 'color' && !/^#[0-9a-f]{6}$/i.test(stringValue)) continue;
      if (control.maxLength >= 0 && stringValue.length > control.maxLength) continue;
      control.value = stringValue;
    }
    control.dispatchEvent(new Event('input', { bubbles: true }));
    control.dispatchEvent(new Event('change', { bubbles: true }));
  }
}
function saveProfile(name, settings) {
  if (['__proto__', 'prototype', 'constructor'].includes(name.toLowerCase())) throw new Error('Profile name is reserved; choose another name.');
  const profiles = readLocalProfiles(); profiles[name] = { version: 1, settings };
  try { localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profiles)); }
  catch { throw new Error('Could not store profiles in this browser. Check local storage availability.'); }
  refreshProfileList(name);
}
$('#profile-select').addEventListener('change', () => { $('#profile-name').value = $('#profile-select').value; });
$('#profile-save').addEventListener('click', () => {
  const name = $('#profile-name').value.trim().slice(0, 48);
  if (!name || ['__proto__', 'prototype', 'constructor'].includes(name.toLowerCase())) { setStatus('Enter a usable name for this local profile.', true); return; }
  try { saveProfile(name, captureProfileSettings()); setStatus(`Saved “${name}” to this browser only.`); }
  catch (error) { setStatus(error.message, true); }
});
$('#profile-load').addEventListener('click', () => {
  const name = $('#profile-select').value; const profile = readLocalProfiles()[name];
  if (!profile?.settings) { setStatus('Choose a saved local profile to load.', true); return; }
  applyProfileSettings(profile.settings); $('#profile-name').value = name; setStatus(`Loaded “${name}”. Source files and overlays must be selected again.`);
});
$('#profile-delete').addEventListener('click', () => {
  const name = $('#profile-select').value; if (!name) { setStatus('Choose a saved profile to delete.', true); return; }
  const profiles = readLocalProfiles(); delete profiles[name];
  try { localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profiles)); refreshProfileList(); $('#profile-name').value = ''; setStatus(`Deleted “${name}” from this browser.`); }
  catch { setStatus('Could not update local browser storage.', true); }
});
$('#profile-export').addEventListener('click', () => {
  const name = $('#profile-select').value; const profile = readLocalProfiles()[name];
  if (!profile) { setStatus('Choose a saved profile to export.', true); return; }
  const blob = new Blob([JSON.stringify({ schema: 'super-chainsaw.discord-profile', version: 1, name, settings: profile.settings }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `${cleanStem(name)}-discord-profile.json`; document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
});
$('#profile-import-button').addEventListener('click', () => $('#profile-import-file').click());
$('#profile-import-file').addEventListener('change', async (event) => {
  const file = event.target.files[0]; event.target.value = ''; if (!file) return;
  try {
    if (file.size > 200_000) throw new Error('Profile JSON must be smaller than 200 KB.');
    const imported = JSON.parse(await file.text());
    if (imported?.schema !== 'super-chainsaw.discord-profile' || imported.version !== 1 || !imported.settings || typeof imported.settings !== 'object' || Array.isArray(imported.settings)) throw new Error('This is not a supported Discord profile file.');
    const name = String(imported.name || file.name.replace(/\.json$/i, '')).trim().slice(0, 48) || 'Imported profile';
    saveProfile(name, imported.settings); setStatus(`Imported “${name}” into local browser profiles.`);
  } catch (error) { setStatus(error?.message || 'Could not import this profile.', true); }
});
refreshProfileList();

$('#video-audio-preview').addEventListener('play', () => {
  const audio = $('#video-audio-preview'); const video = $('#video-preview-source');
  const { start, end } = getPreviewTrim(video.duration);
  if (audio.currentTime < start || audio.currentTime >= end) { try { audio.currentTime = start; } catch { /* Let the media element settle. */ } }
});
$('#video-audio-preview').addEventListener('timeupdate', () => {
  const audio = $('#video-audio-preview'); const { end } = getPreviewTrim($('#video-preview-source').duration);
  if (Number.isFinite(end) && audio.currentTime >= end) audio.pause();
});

renderQueue();
updateAvatarPreview();
updateBannerPreview();
updateVideoPreviewSource();
updateDecorPreview();
