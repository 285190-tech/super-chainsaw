import './style.css';
import { compressImage, imageFormat, optimizedFileName } from './image-compress.js';
import { IMAGE_PRESETS } from './presets.js';

const $ = (selector) => document.querySelector(selector);
const fileInput = $('#file-input');
const folderInput = $('#folder-input');
const dropZone = $('#drop-zone');
const filePanel = $('#file-panel');
const fileList = $('#file-list');
const compressButton = $('#compress-button');
const compressLabel = $('#compress-label');
const clearButton = $('#clear-files');
const progressCard = $('#progress-card');
const resultCard = $('#result-card');
const resultList = $('#result-list');
const errorMessage = $('#error-message');
const downloadAllButton = $('#download-all');
const bulkDownloadStatus = $('#bulk-download-status');
const previewDialog = $('#preview-dialog');
const qualitySlider = $('#quality-slider');
const qualityValue = $('#quality-value');
const qualityDescription = $('#quality-description');
const resizeMode = $('#resize-mode');
const customMax = $('#custom-max');
const customSizeWrap = $('#custom-size-wrap');
const resizeDescription = $('#resize-description');
const outputFormat = $('#output-format');
const backgroundControl = $('#background-control');
const jpegBackground = $('#jpeg-background');
const formatDescription = $('#format-description');
const presetSelect = $('#preset-select');
const presetDescription = $('#preset-description');
const targetKb = $('#target-kb');
const targetDescription = $('#target-description');

let selectedFiles = [];
let isOptimizing = false;
let resultUrls = [];
let completedResults = [];
let originalPreviewUrl = null;

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = -1;
  do {
    value /= 1024;
    unit += 1;
  } while (value >= 1024 && unit < units.length - 1);
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unit]}`;
}

function releaseOriginalPreview() {
  if (originalPreviewUrl) URL.revokeObjectURL(originalPreviewUrl);
  originalPreviewUrl = null;
}

function clearResults() {
  if (previewDialog.open) previewDialog.close();
  releaseOriginalPreview();
  resultUrls.forEach((url) => URL.revokeObjectURL(url));
  resultUrls = [];
  completedResults = [];
  downloadAllButton.disabled = true;
  bulkDownloadStatus.hidden = true;
  resultList.replaceChildren();
  resultList.hidden = true;
  resultCard.hidden = true;
  progressCard.hidden = true;
  errorMessage.hidden = true;
  errorMessage.textContent = '';
}

function renderFiles() {
  fileList.replaceChildren();
  const bytes = selectedFiles.reduce((sum, file) => sum + file.size, 0);
  $('#file-count').textContent = selectedFiles.length.toLocaleString();
  $('#total-size').textContent = formatBytes(bytes);
  filePanel.hidden = selectedFiles.length === 0;
  compressButton.disabled = selectedFiles.length === 0;
  compressLabel.textContent = selectedFiles.length
    ? `Optimize ${selectedFiles.length} ${selectedFiles.length === 1 ? 'image' : 'images'}`
    : 'Add images to start';

  selectedFiles.forEach((file, index) => {
    const item = document.createElement('li');
    item.className = 'file-item';
    const fileIcon = document.createElement('span');
    fileIcon.className = 'file-type-icon';
    fileIcon.textContent = file.name.split('.').pop().slice(0, 4).toUpperCase();
    const details = document.createElement('span');
    details.className = 'file-details';
    const name = document.createElement('span');
    name.className = 'file-name';
    name.textContent = file.webkitRelativePath || file.name;
    name.title = name.textContent;
    const size = document.createElement('span');
    size.className = 'file-size';
    size.textContent = formatBytes(file.size);
    details.append(name, size);
    const remove = document.createElement('button');
    remove.className = 'remove-file';
    remove.type = 'button';
    remove.setAttribute('aria-label', `Remove ${file.name}`);
    remove.textContent = '×';
    remove.disabled = isOptimizing;
    remove.addEventListener('click', () => {
      selectedFiles = selectedFiles.filter((_, fileIndex) => fileIndex !== index);
      clearResults();
      renderFiles();
      updateQualityHint();
    });
    item.append(fileIcon, details, remove);
    fileList.append(item);
  });
}

function showError(message) {
  errorMessage.textContent = message;
  errorMessage.hidden = false;
  progressCard.hidden = true;
}

function addFiles(fileCollection) {
  if (isOptimizing) return;
  const incoming = Array.from(fileCollection || []);
  if (!incoming.length) return;
  const accepted = incoming.filter((file) => imageFormat(file.name));
  const skipped = incoming.length - accepted.length;
  const keyOf = (file) => `${file.webkitRelativePath || file.name}\u0000${file.size}\u0000${file.lastModified}`;
  const seen = new Set(selectedFiles.map(keyOf));
  for (const file of accepted) {
    const key = keyOf(file);
    if (!seen.has(key)) {
      selectedFiles.push(file);
      seen.add(key);
    }
  }
  clearResults();
  renderFiles();
  updateQualityHint();
  updateTargetHint();
  if (skipped) {
    showError(`${skipped} unsupported file${skipped === 1 ? ' was' : 's were'} skipped. Choose static JPEG, PNG, or WebP images.`);
  }
}

function updateQualityHint() {
  const onlyPng = outputFormat.value === 'original'
    && selectedFiles.length > 0
    && selectedFiles.every((file) => imageFormat(file.name) === 'image/png');
  if (outputFormat.value === 'png' || onlyPng) {
    qualityDescription.textContent = 'OxiPNG re-encodes losslessly; the quality slider does not apply.';
    qualitySlider.disabled = isOptimizing || outputFormat.value === 'png' || onlyPng;
  } else {
    qualityDescription.textContent = 'Quality tunes MozJPEG / WebP. PNG uses lossless OxiPNG.';
    qualitySlider.disabled = isOptimizing;
  }
}

function updateFormatOptions() {
  const format = outputFormat.value;
  backgroundControl.hidden = format !== 'jpeg';
  if (format === 'original') formatDescription.textContent = 'Each image keeps its input format.';
  else if (format === 'jpeg') formatDescription.textContent = 'JPEG has no transparency; transparent areas use this background.';
  else if (format === 'png') formatDescription.textContent = 'Lossless PNG output; transparent pixels are retained.';
  else formatDescription.textContent = 'Converts every image to lossy WebP output.';
  updateQualityHint();
  updateTargetHint();
}

function updateTargetHint() {
  const isPng = outputFormat.value === 'png'
    || (outputFormat.value === 'original' && selectedFiles.length > 0
      && selectedFiles.every((file) => imageFormat(file.name) === 'image/png'));
  targetDescription.textContent = isPng
    ? 'PNG stays lossless; dimensions scale down if needed to reach the target.'
    : 'JPEG/WebP quality is tuned first, then dimensions scale down if needed.';
}

function applyPreset(name) {
  const preset = IMAGE_PRESETS[name];
  if (!preset) return;
  qualitySlider.value = String(preset.quality);
  qualityValue.textContent = String(preset.quality);
  resizeMode.value = preset.maxDimension;
  outputFormat.value = preset.outputFormat;
  targetKb.value = preset.maxOutputKB || '';
  jpegBackground.value = preset.jpegBackground;
  presetDescription.textContent = preset.description;
  updateResizeDescription();
  updateFormatOptions();
}

function markCustomSettings() {
  if (presetSelect.value !== 'custom') {
    presetSelect.value = 'custom';
    presetDescription.textContent = 'Custom settings · adjust quality, size, and output format above.';
  }
}

function updateProgress(done, total, currentName = '') {
  const percent = total ? Math.round((done / total) * 100) : 0;
  $('#progress-title').textContent = done === total ? 'Optimization complete' : 'Optimizing images…';
  $('#progress-percent').textContent = `${percent}%`;
  $('#progress-bar').style.width = `${percent}%`;
  $('#progress-detail').textContent = currentName ? `Working on ${currentName}` : `${done} of ${total} images processed`;
  $('#progress-output').textContent = `${done} of ${total} ready`;
}

function openPreview(record) {
  releaseOriginalPreview();
  originalPreviewUrl = URL.createObjectURL(record.file);
  $('#preview-title').textContent = record.downloadName;
  const sourceDimensions = `${record.outcome.sourceWidth}×${record.outcome.sourceHeight}`;
  const outputDimensions = `${record.outcome.width}×${record.outcome.height}`;
  const dimensionSummary = sourceDimensions === outputDimensions ? outputDimensions : `${sourceDimensions} → ${outputDimensions}`;
  const sourceFormat = imageFormat(record.file.name).replace('image/', '').toUpperCase();
  const outputFormat = record.outcome.mimeType.replace('image/', '').toUpperCase();
  const formatSummary = sourceFormat === outputFormat ? outputFormat : `${sourceFormat} → ${outputFormat}`;
  $('#preview-meta').textContent = `${dimensionSummary} px · ${formatSummary} · ${formatBytes(record.file.size)} original → ${formatBytes(record.outcome.outputBytes)} output`;
  $('#preview-original').src = originalPreviewUrl;
  $('#preview-original').alt = `Original ${record.file.name}`;
  $('#preview-optimized').src = record.url;
  $('#preview-optimized').alt = `Optimized ${record.downloadName}`;
  previewDialog.showModal();
}

function addResultRow(file, outcome, downloadName) {
  const item = document.createElement('li');
  item.className = 'result-item';
  const icon = document.createElement('span');
  icon.className = 'file-type-icon';
  icon.textContent = file.name.split('.').pop().slice(0, 4).toUpperCase();
  const details = document.createElement('span');
  details.className = 'file-details';
  const name = document.createElement('span');
  name.className = 'file-name';
  name.textContent = downloadName || file.name;
  name.title = name.textContent;
  const note = document.createElement('span');
  note.className = outcome.error ? 'file-size result-failed' : 'file-size';
  if (outcome.error) {
    note.textContent = outcome.error;
  } else {
    const saved = outcome.originalBytes - outcome.outputBytes;
    const formatName = outcome.mimeType.replace('image/', '').toUpperCase();
    const dimensions = outcome.width === outcome.sourceWidth && outcome.height === outcome.sourceHeight
      ? `${outcome.width}×${outcome.height}`
      : `${outcome.sourceWidth}×${outcome.sourceHeight} → ${outcome.width}×${outcome.height}`;
    const targetNote = outcome.targetMet === false ? ' · target not met' : outcome.targetMet === true ? ' · target met' : '';
    const resizeNote = outcome.autoResizedForTarget ? ' · scaled to fit' : '';
    if (saved > 0) {
      const percent = outcome.originalBytes ? (saved / outcome.originalBytes) * 100 : 0;
      note.textContent = `${formatBytes(outcome.outputBytes)} · saved ${formatBytes(saved)} (${percent.toFixed(1)}%) · ${formatName} · ${dimensions}${resizeNote}${targetNote}`;
    } else if (outcome.converted) {
      note.textContent = `${formatName} conversion · ${saved < 0 ? `+${formatBytes(-saved)} larger` : 'same size'} · ${dimensions}${resizeNote}${targetNote}`;
    } else {
      note.textContent = `${formatBytes(file.size)} · no size win · original kept · ${dimensions}${resizeNote}${targetNote}`;
    }
  }
  details.append(name, note);
  item.append(icon, details);
  if (!outcome.error) {
    const url = URL.createObjectURL(outcome.blob);
    const record = { file, outcome, downloadName, url };
    completedResults.push(record);
    resultUrls.push(url);

    const preview = document.createElement('button');
    preview.className = 'preview-trigger';
    preview.type = 'button';
    preview.textContent = 'Compare';
    preview.setAttribute('aria-label', `Compare original and optimized ${file.name}`);
    preview.addEventListener('click', () => openPreview(record));
    item.append(preview);

    const link = document.createElement('a');
    link.className = 'result-download';
    link.href = url;
    link.download = downloadName;
    link.setAttribute('aria-label', `Download ${downloadName}`);
    link.textContent = '↓';
    item.append(link);
  }
  resultList.append(item);
}

function uniqueDownloadName(fileName, used, targetFormat) {
  const baseName = optimizedFileName(fileName, targetFormat);
  if (!used.has(baseName)) {
    used.add(baseName);
    return baseName;
  }
  const dot = baseName.lastIndexOf('.');
  const stem = dot > 0 ? baseName.slice(0, dot) : baseName;
  const extension = dot > 0 ? baseName.slice(dot) : '';
  let index = 2;
  let candidate;
  do {
    candidate = `${stem} (${index})${extension}`;
    index += 1;
  } while (used.has(candidate));
  used.add(candidate);
  return candidate;
}

async function optimizeSelection() {
  if (!selectedFiles.length || compressButton.disabled) return;
  if (resizeMode.value === 'custom' && !customMax.reportValidity()) return;
  if (targetKb.value && !targetKb.reportValidity()) return;
  clearResults();
  const files = [...selectedFiles];
  const quality = Number(qualitySlider.value) / 100;
  const maxDimension = resizeMode.value === 'original' ? null
    : resizeMode.value === 'custom' ? Number(customMax.value)
      : Number(resizeMode.value);
  const targetFormat = outputFormat.value;
  const maxOutputBytes = targetKb.value ? Math.round(Number(targetKb.value) * 1024) : null;
  const usedNames = new Set();
  let savedBytes = 0;
  let increasedBytes = 0;
  let convertedCount = 0;
  let failedCount = 0;
  isOptimizing = true;
  dropZone.classList.add('is-disabled');
  fileInput.disabled = true;
  folderInput.disabled = true;
  fileList.querySelectorAll('.remove-file').forEach((button) => { button.disabled = true; });
  compressButton.disabled = true;
  $('#choose-files').disabled = true;
  $('#choose-folder').disabled = true;
  clearButton.disabled = true;
  qualitySlider.disabled = true;
  resizeMode.disabled = true;
  customMax.disabled = true;
  outputFormat.disabled = true;
  targetKb.disabled = true;
  presetSelect.disabled = true;
  jpegBackground.disabled = true;
  compressButton.hidden = true;
  progressCard.hidden = false;
  updateProgress(0, files.length, files[0]?.name || '');

  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    $('#progress-detail').textContent = `Working on ${file.webkitRelativePath || file.name}`;
    try {
      const outcome = await compressImage(file, {
        quality,
        maxDimension,
        outputFormat: targetFormat,
        jpegBackground: jpegBackground.value,
        maxOutputBytes,
      });
      const downloadName = uniqueDownloadName(file.name, usedNames, targetFormat);
      addResultRow(file, outcome, downloadName);
      const sizeDelta = outcome.originalBytes - outcome.outputBytes;
      if (sizeDelta > 0) savedBytes += sizeDelta;
      else increasedBytes += -sizeDelta;
      if (outcome.converted) convertedCount += 1;
    } catch (error) {
      failedCount += 1;
      addResultRow(file, { error: error.message || 'Could not optimize this image.' }, '');
    }
    updateProgress(index + 1, files.length, file.name);
  }

  const completedCount = files.length - failedCount;
  $('#result-title').textContent = failedCount
    ? `${completedCount} output${completedCount === 1 ? '' : 's'} ready · ${failedCount} skipped`
    : `${completedCount} image cop${completedCount === 1 ? 'y' : 'ies'} ready`;
  const sizeSummary = savedBytes && increasedBytes
    ? `Saved ${formatBytes(savedBytes)} and added ${formatBytes(increasedBytes)} across conversions.`
    : savedBytes
      ? `Saved ${formatBytes(savedBytes)} total.`
      : increasedBytes
        ? `Converted output added ${formatBytes(increasedBytes)}; format conversion can increase file size.`
        : 'No smaller encodes found; originals were retained where format was unchanged.';
  $('#result-detail').textContent = `${sizeSummary}${convertedCount ? ` ${convertedCount} format${convertedCount === 1 ? ' was' : 's were'} converted.` : ''}`;
  resultCard.hidden = false;
  resultList.hidden = false;
  downloadAllButton.disabled = completedResults.length === 0;
  downloadAllButton.textContent = `Download all (${completedResults.length}) ↓`;
  $('#progress-detail').textContent = `${completedCount} of ${files.length} images finished`;

  compressButton.hidden = false;
  compressButton.disabled = !selectedFiles.length;
  $('#choose-files').disabled = false;
  $('#choose-folder').disabled = false;
  clearButton.disabled = false;
  qualitySlider.disabled = false;
  resizeMode.disabled = false;
  customMax.disabled = resizeMode.value !== 'custom';
  outputFormat.disabled = false;
  targetKb.disabled = false;
  presetSelect.disabled = false;
  jpegBackground.disabled = false;
  fileInput.disabled = false;
  folderInput.disabled = false;
  fileList.querySelectorAll('.remove-file').forEach((button) => { button.disabled = false; });
  dropZone.classList.remove('is-disabled');
  isOptimizing = false;
  updateQualityHint();
  updateTargetHint();
}


downloadAllButton.addEventListener('click', () => {
  for (const result of completedResults) {
    const link = document.createElement('a');
    link.href = result.url;
    link.download = result.downloadName;
    document.body.append(link);
    link.click();
    link.remove();
  }
  bulkDownloadStatus.textContent = 'Downloads are separate image files, not an archive. Your browser may ask to allow multiple downloads.';
  bulkDownloadStatus.hidden = false;
});

$('#preview-close').addEventListener('click', () => previewDialog.close());
previewDialog.addEventListener('close', releaseOriginalPreview);

$('#choose-files').addEventListener('click', () => fileInput.click());
$('#choose-folder').addEventListener('click', () => folderInput.click());
fileInput.addEventListener('change', (event) => { addFiles(event.target.files); event.target.value = ''; });
folderInput.addEventListener('change', (event) => { addFiles(event.target.files); event.target.value = ''; });
compressButton.addEventListener('click', optimizeSelection);
clearButton.addEventListener('click', () => {
  selectedFiles = [];
  fileInput.value = '';
  folderInput.value = '';
  clearResults();
  renderFiles();
  updateQualityHint();
});

dropZone.addEventListener('click', (event) => {
  if (event.target === dropZone || event.target.closest('.drop-copy, .drop-graphic, .drop-foot')) fileInput.click();
});
for (const eventName of ['dragenter', 'dragover']) {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.add('is-dragging');
  });
}
for (const eventName of ['dragleave', 'drop']) {
  dropZone.addEventListener(eventName, (event) => {
    event.preventDefault();
    dropZone.classList.remove('is-dragging');
  });
}
dropZone.addEventListener('drop', (event) => addFiles(event.dataTransfer.files));
document.addEventListener('dragover', (event) => event.preventDefault());
document.addEventListener('drop', (event) => {
  if (!dropZone.contains(event.target)) event.preventDefault();
});

presetSelect.addEventListener('change', () => {
  if (presetSelect.value === 'custom') {
    presetDescription.textContent = 'Custom settings · adjust quality, size, format, and target below.';
  } else {
    applyPreset(presetSelect.value);
  }
});
outputFormat.addEventListener('change', () => {
  updateFormatOptions();
  markCustomSettings();
});
targetKb.addEventListener('input', markCustomSettings);
jpegBackground.addEventListener('input', markCustomSettings);
qualitySlider.addEventListener('input', () => {
  qualityValue.textContent = qualitySlider.value;
  markCustomSettings();
});

function updateResizeDescription() {
  const mode = resizeMode.value;
  customSizeWrap.hidden = mode !== 'custom';
  customMax.disabled = mode !== 'custom';
  if (mode === 'original') resizeDescription.textContent = 'Original pixel dimensions are preserved.';
  else if (mode === 'custom') resizeDescription.textContent = 'Scales down to your long-edge limit; never upscales.';
  else resizeDescription.textContent = `Scales down to a ${mode} px long edge; smaller images stay as-is.`;
}

resizeMode.addEventListener('change', () => {
  updateResizeDescription();
  markCustomSettings();
});
customMax.addEventListener('input', markCustomSettings);
updateResizeDescription();
applyPreset(presetSelect.value);

renderFiles();
updateQualityHint();
