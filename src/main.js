import './style.css';
import './polish.css';
import './background-removal.css';
import './tool-tabs.css';
import './results.css';
import './power-tools.css';
import './pwa.css';
import './studio.css';
import { compressImage, imageFormat } from './image-compress.js';
import { renderOutputName } from './output-names.js';
import { normalizeProfile, parseProfiles, serializeProfiles } from './settings-profiles.js';
import { IMAGE_PRESETS } from './presets.js';
import { createImageArchive } from './archive.js';
import { removeBackground } from './background-removal.js';

const $ = (selector) => document.querySelector(selector);
const installAppButton = $('#install-app');
const networkStatus = $('#network-status');
let installPromptEvent = null;

function updateNetworkStatus() {
  const offline = !navigator.onLine;
  networkStatus.textContent = offline ? 'OFFLINE' : 'ONLINE';
  networkStatus.classList.toggle('is-offline', offline);
  networkStatus.title = offline
    ? 'Image compression stays on this device. Background removal needs its model downloaded once.'
    : 'No image data is uploaded.';
}

updateNetworkStatus();
window.addEventListener('online', updateNetworkStatus);
window.addEventListener('offline', updateNetworkStatus);
window.addEventListener('beforeinstallprompt', (event) => {
  if (window.matchMedia('(display-mode: standalone)').matches) return;
  event.preventDefault();
  installPromptEvent = event;
  installAppButton.hidden = false;
});
window.addEventListener('appinstalled', () => {
  installPromptEvent = null;
  installAppButton.hidden = true;
  networkStatus.title = 'Installed. Your local image tools are ready from your home screen.';
});
installAppButton.addEventListener('click', async () => {
  if (!installPromptEvent) return;
  const prompt = installPromptEvent;
  installPromptEvent = null;
  installAppButton.disabled = true;
  try {
    await prompt.prompt();
    const choice = await prompt.userChoice;
    installAppButton.hidden = choice.outcome === 'accepted';
  } catch {
    installAppButton.hidden = true;
  } finally {
    installAppButton.disabled = false;
  }
});

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' })
      .then(() => navigator.serviceWorker.addEventListener('controllerchange', updateNetworkStatus))
      .catch(() => { networkStatus.title = 'Offline caching is unavailable; the tools still work online.'; });
  }, { once: true });
}

const fileInput = $('#file-input');
const folderInput = $('#folder-input');
const dropZone = $('#drop-zone');
const studioGrid = $('#studio-grid');
const studioResults = $('#studio-results');
const dropTitle = $('#drop-title');
const dropDescription = $('#drop-description');
const studioCompare = $('#studio-compare');
const studioCompareView = $('#studio-compare-view');
const filePanel = $('#file-panel');
const fileList = $('#file-list');
const fileSort = $('#file-sort');
const compressButton = $('#compress-button');
const removeBackgroundButton = $('#remove-background-button');
const compressLabel = $('#compress-label');
const clearButton = $('#clear-files');
const progressCard = $('#progress-card');
const batchProgress = $('#batch-progress');
const resultCard = $('#result-card');
const resultList = $('#result-list');
const resultStats = $('#result-stats');
const resultSavedSize = $('#result-saved-size');
const studioPreviewOriginal = $('#studio-preview-original');
const studioPreviewOutput = $('#studio-preview-output');
const studioCompareSlider = $('#studio-compare-slider');
const studioCompareMeta = $('#studio-compare-meta');
const studioCompareTitle = $('#studio-compare-title');
const fineTuneSummary = $('#fine-tune-summary');
const compareSlider = $('#compare-slider');
const compareView = $('#compare-view');
const errorMessage = $('#error-message');
const downloadAllButton = $('#download-all');
const useResultsButton = $('#use-results');
const resultControls = $('#result-controls');
const resultSearch = $('#result-search');
const retryFailedButton = $('#retry-failed');
const removeFailedButton = $('#remove-failed');
const resultFilterButtons = [...document.querySelectorAll('[data-result-filter]')];
const bulkDownloadStatus = $('#bulk-download-status');
const zipProgressWrap = $('#zip-progress-wrap');
const zipProgress = $('#zip-progress');
const zipProgressLabel = $('#zip-progress-label');
const previewDialog = $('#preview-dialog');
const qualitySlider = $('#quality-slider');
const qualityValue = $('#quality-value');
const qualityDescription = $('#quality-description');
const filenamePattern = $('#filename-pattern');
const profileNameInput = $('#profile-name');
const profileSelect = $('#profile-select');
const profileCount = $('#profile-count');
const profileStatus = $('#profile-status');
const importProfilesInput = $('#import-profiles');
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
const maskThreshold = $('#mask-threshold');
const maskThresholdValue = $('#mask-threshold-value');
const toolTabs = [...document.querySelectorAll('[role="tab"]')];
const toolPanels = new Map(toolTabs.map((tab) => [tab.id, document.getElementById(tab.getAttribute('aria-controls'))]));

let selectedFiles = [];
let selectedPreviewUrls = [];
let isOptimizing = false;
let cancelRequested = false;
let resultUrls = [];
let completedResults = [];
let failedResults = [];
let activeResultFilter = 'all';
let activeResultMode = 'compress';
let runStartedAt = 0;
let originalPreviewUrl = null;
let studioOriginalUrl = null;
const PROFILE_STORAGE_KEY = 'super-chainsaw-cut-profiles-v1';
let savedProfiles = [];
try {
  savedProfiles = parseProfiles(JSON.parse(localStorage.getItem(PROFILE_STORAGE_KEY) || '[]'));
} catch {
  savedProfiles = [];
}

function persistProfiles() {
  try {
    localStorage.setItem(PROFILE_STORAGE_KEY, serializeProfiles(savedProfiles));
    return true;
  } catch {
    profileStatus.textContent = 'Browser storage is full or unavailable; profiles were not saved.';
    return false;
  }
}

function renderSavedProfiles() {
  profileSelect.replaceChildren(new Option('Choose profile', ''));
  savedProfiles.forEach(({ name }) => profileSelect.add(new Option(name, name)));
  profileCount.textContent = String(savedProfiles.length);
  $('#load-profile').disabled = savedProfiles.length === 0;
  $('#delete-profile').disabled = savedProfiles.length === 0;
  $('#export-profiles').disabled = savedProfiles.length === 0;
}

function setPowerToolsDisabled(disabled) {
  filenamePattern.disabled = disabled;
  [profileNameInput, profileSelect, $('#save-profile'), $('#load-profile'), $('#delete-profile'), $('#export-profiles'), importProfilesInput]
    .forEach((control) => { control.disabled = disabled; });
}

function currentProfileSettings() {
  return {
    quality: Number(qualitySlider.value),
    maxDimension: resizeMode.value,
    customMax: Number(customMax.value),
    outputFormat: outputFormat.value,
    maxOutputKB: targetKb.value ? Number(targetKb.value) : '',
    jpegBackground: jpegBackground.value,
    filenamePattern: filenamePattern.value,
  };
}

function applyProfileSettings(settings) {
  qualitySlider.value = String(settings.quality);
  qualityValue.textContent = String(settings.quality);
  resizeMode.value = settings.maxDimension;
  customMax.value = String(settings.customMax);
  outputFormat.value = settings.outputFormat;
  targetKb.value = settings.maxOutputKB === '' ? '' : String(settings.maxOutputKB);
  jpegBackground.value = settings.jpegBackground;
  filenamePattern.value = settings.filenamePattern;
  presetSelect.value = 'custom';
  presetDescription.textContent = 'Saved local profile loaded · all settings are ready.';
  updateResizeDescription();
  updateFormatOptions();
}

function activateTool(tab, focus = false) {
  for (const currentTab of toolTabs) {
    const active = currentTab === tab;
    currentTab.classList.toggle('is-active', active);
    currentTab.setAttribute('aria-selected', String(active));
    currentTab.tabIndex = active ? 0 : -1;
    toolPanels.get(currentTab.id).hidden = !active;
  }
  if (focus) tab.focus();
}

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

function formatDuration(milliseconds) {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}

function releaseOriginalPreview() {
  if (originalPreviewUrl) URL.revokeObjectURL(originalPreviewUrl);
  originalPreviewUrl = null;
}

function clearResults() {
  if (previewDialog.open) previewDialog.close();
  releaseOriginalPreview();
  if (studioOriginalUrl) URL.revokeObjectURL(studioOriginalUrl);
  studioOriginalUrl = null;
  studioPreviewOriginal.removeAttribute('src');
  studioPreviewOutput.removeAttribute('src');
  studioCompare.hidden = true;
  studioCompareTitle.textContent = 'Original / optimized';
  studioCompareMeta.textContent = '';
  studioCompareView.style.setProperty('--split', '50%');
  studioCompareSlider.value = '50';
  resultSavedSize.classList.remove('is-saved', 'is-increase');
  resultUrls.forEach((url) => URL.revokeObjectURL(url));
  resultUrls = [];
  completedResults = [];
  failedResults = [];
  activeResultFilter = 'all';
  resultSearch.value = '';
  resultFilterButtons.forEach((button) => {
    button.classList.toggle('is-active', button.dataset.resultFilter === 'all');
    button.setAttribute('aria-pressed', String(button.dataset.resultFilter === 'all'));
  });
  resultControls.hidden = true;
  retryFailedButton.disabled = true;
  removeFailedButton.disabled = true;
  downloadAllButton.disabled = true;
  useResultsButton.hidden = true;
  bulkDownloadStatus.hidden = true;
  zipProgressWrap.hidden = true;
  zipProgress.value = 0;
  resultList.replaceChildren();
  resultList.hidden = true;
  resultCard.hidden = true;
  resultStats.hidden = true;
  progressCard.hidden = true;
  errorMessage.hidden = true;
  errorMessage.textContent = '';
}

function applyResultFilter() {
  const query = resultSearch.value.trim().toLocaleLowerCase();
  for (const row of resultList.querySelectorAll('.result-item')) {
    const matchesStatus = activeResultFilter === 'all' || row.dataset.resultStatus === activeResultFilter;
    const matchesSearch = !query || row.dataset.searchText.includes(query);
    row.hidden = !matchesStatus || !matchesSearch;
  }
}

function updateResultControls() {
  const rows = [...resultList.querySelectorAll('.result-item')];
  const counts = rows.reduce((totals, row) => {
    totals.all += 1;
    totals[row.dataset.resultStatus] += 1;
    return totals;
  }, { all: 0, smaller: 0, 'not-smaller': 0, failed: 0 });
  resultControls.hidden = rows.length === 0;
  for (const button of resultFilterButtons) {
    const filter = button.dataset.resultFilter;
    button.querySelector('span').textContent = counts[filter];
    const active = activeResultFilter === filter;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  }
  retryFailedButton.disabled = failedResults.length === 0 || isOptimizing;
  removeFailedButton.disabled = failedResults.length === 0 || isOptimizing;
  applyResultFilter();
}

function removeFailureForFile(file) {
  const index = failedResults.findIndex((result) => result.file === file);
  if (index < 0) return;
  failedResults[index].row.remove();
  failedResults.splice(index, 1);
  updateResultControls();
}

function retryFailedFiles() {
  if (!failedResults.length || isOptimizing) return;
  const filesToRetry = failedResults.map((result) => result.file);
  if (activeResultMode === 'background') removeBackgroundsFromSelection({ files: filesToRetry, preserveExisting: true });
  else optimizeSelection({ files: filesToRetry, preserveExisting: true });
}

function removeFailedFiles() {
  if (!failedResults.length || isOptimizing) return;
  const failedFiles = new Set(failedResults.map((result) => result.file));
  failedResults.forEach((result) => result.row.remove());
  failedResults = [];
  selectedFiles = selectedFiles.filter((file) => !failedFiles.has(file));
  activeResultFilter = 'all';
  resultFilterButtons.forEach((button) => {
    const active = button.dataset.resultFilter === 'all';
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  renderFiles();
  updateQualityHint();
  updateTargetHint();
  $('#result-title').textContent = `${completedResults.length} output${completedResults.length === 1 ? '' : 's'} ready`;
  $('#result-detail').textContent = 'Failed files were removed from the queue. Successful outputs are still available.';
  $('#result-ready-count').textContent = `${completedResults.length} / ${selectedFiles.length}`;
  resultStats.hidden = completedResults.length === 0;
  resultCard.hidden = completedResults.length === 0;
  resultList.hidden = completedResults.length === 0;
  downloadAllButton.disabled = completedResults.length === 0;
  updateResultControls();
}

function renderFiles() {
  selectedPreviewUrls.forEach((url) => URL.revokeObjectURL(url));
  selectedPreviewUrls = [];
  fileList.replaceChildren();
  const bytes = selectedFiles.reduce((sum, file) => sum + file.size, 0);
  fileSort.disabled = selectedFiles.length < 2 || isOptimizing;
  $('#file-count').textContent = selectedFiles.length.toLocaleString();
  $('#total-size').textContent = formatBytes(bytes);
  studioGrid.classList.toggle('has-files', selectedFiles.length > 0);
  studioResults.hidden = selectedFiles.length === 0;
  dropZone.classList.toggle('has-files', selectedFiles.length > 0);
  dropTitle.textContent = selectedFiles.length ? 'Drop more images to add to this cut' : 'Drop images to get started';
  dropDescription.textContent = selectedFiles.length
    ? 'JPEG, PNG, or WebP · Continue building the batch'
    : 'JPEG, PNG, or WebP · You can also paste an image';
  filePanel.hidden = selectedFiles.length === 0;
  compressButton.disabled = selectedFiles.length === 0;
  removeBackgroundButton.disabled = selectedFiles.length === 0;
  compressLabel.textContent = selectedFiles.length
    ? `Run Cut · ${selectedFiles.length} ${selectedFiles.length === 1 ? 'image' : 'images'}`
    : 'Run Cut';

  selectedFiles.forEach((file, index) => {
    const item = document.createElement('li');
    item.className = 'file-item';
    const fileIcon = document.createElement('img');
    fileIcon.className = 'file-thumb';
    fileIcon.alt = '';
    const previewUrl = URL.createObjectURL(file);
    selectedPreviewUrls.push(previewUrl);
    fileIcon.src = previewUrl;
    fileIcon.addEventListener('error', () => { fileIcon.hidden = true; }, { once: true });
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

function sortSelectedFiles() {
  const compareName = (left, right) => (left.webkitRelativePath || left.name)
    .localeCompare(right.webkitRelativePath || right.name, undefined, { numeric: true, sensitivity: 'base' });
  if (fileSort.value === 'name') selectedFiles.sort(compareName);
  else if (fileSort.value === 'smallest') selectedFiles.sort((left, right) => left.size - right.size || compareName(left, right));
  else selectedFiles.sort((left, right) => right.size - left.size || compareName(left, right));
}

function showError(message) {
  errorMessage.textContent = message;
  errorMessage.hidden = false;
  progressCard.hidden = true;
}

function clipboardImageFiles(clipboardData) {
  if (!clipboardData?.items) return [];
  const files = [];
  let pastedIndex = 0;
  for (const item of clipboardData.items) {
    if (!item.type.startsWith('image/')) continue;
    const blob = item.getAsFile();
    if (!blob) continue;
    pastedIndex += 1;
    const mimeType = item.type.toLowerCase();
    const extension = mimeType === 'image/jpeg' ? 'jpg' : mimeType.split('/')[1]?.replace(/[^a-z0-9].*$/i, '') || 'img';
    const name = imageFormat(blob.name) ? blob.name : `pasted-image-${pastedIndex}.${extension}`;
    files.push(new File([blob], name, { type: mimeType, lastModified: Date.now() }));
  }
  return files;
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
  sortSelectedFiles();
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
    qualityDescription.textContent = 'Quality tunes JPEG, WebP, and AVIF. PNG uses lossless OxiPNG.';
    qualitySlider.disabled = isOptimizing;
  }
}

function updateFormatOptions() {
  const format = outputFormat.value;
  backgroundControl.hidden = format !== 'jpeg';
  if (format === 'original') formatDescription.textContent = 'Each image keeps its input format.';
  else if (format === 'jpeg') formatDescription.textContent = 'JPEG has no transparency; transparent areas use this background.';
  else if (format === 'png') formatDescription.textContent = 'Lossless PNG output; transparent pixels are retained.';
  else if (format === 'avif') formatDescription.textContent = 'Compact AVIF output with transparency; support varies in older apps.';
  else if (format === 'webp') formatDescription.textContent = 'Converts every image to lossy WebP output.';
  updateQualityHint();
  updateTargetHint();
  updateFineTuneSummary();
}

function updateFineTuneSummary() {
  const format = outputFormat.value === 'original' ? 'Original' : outputFormat.value.toUpperCase();
  const dimensions = resizeMode.value === 'original' ? 'Original size'
    : resizeMode.value === 'custom' ? `${customMax.value || 'Custom'} px`
      : `${resizeMode.value} px`;
  fineTuneSummary.textContent = `${qualitySlider.value}% · ${format} · ${dimensions}`;
}

function updateTargetHint() {
  const isPng = outputFormat.value === 'png'
    || (outputFormat.value === 'original' && selectedFiles.length > 0
      && selectedFiles.every((file) => imageFormat(file.name) === 'image/png'));
  targetDescription.textContent = isPng
    ? 'PNG stays lossless; dimensions scale down if needed to reach the target.'
    : 'JPEG/WebP/AVIF quality is tuned first, then dimensions scale down if needed.';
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
  updateFineTuneSummary();
}

function updateProgress(done, total, currentName = '', action = 'Optimizing') {
  const percent = total ? Math.round((done / total) * 100) : 0;
  const elapsed = runStartedAt ? Date.now() - runStartedAt : 0;
  const remaining = done > 0 ? elapsed / done * Math.max(0, total - done) : null;
  $('#progress-title').textContent = done === total && done > 0 ? `${action} complete` : `${action}…`;
  $('#progress-percent').textContent = `${percent}%`;
  batchProgress.setAttribute('aria-valuenow', String(percent));
  $('#progress-bar').style.width = `${percent}%`;
  $('#progress-detail').textContent = currentName ? `Working on ${currentName}` : `${done} of ${total} images processed`;
  $('#progress-output').textContent = `${done} / ${total} processed · ${completedResults.length} ready`;
  $('#progress-eta').textContent = done >= total && done > 0
    ? `Finished in ${formatDuration(elapsed)}`
    : remaining === null ? 'Estimating after the first image…' : `About ${formatDuration(remaining)} left`;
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
  compareSlider.value = '50';
  compareView.style.setProperty('--split', '50%');
  previewDialog.showModal();
}

function showStudioPreview(record) {
  if (!studioCompare.hidden || record.outcome.error) return;
  studioOriginalUrl = URL.createObjectURL(record.file);
  studioPreviewOriginal.src = studioOriginalUrl;
  studioPreviewOriginal.alt = `Original ${record.file.name}`;
  studioPreviewOutput.src = record.url;
  studioPreviewOutput.alt = `Optimized ${record.downloadName}`;
  studioCompareTitle.textContent = record.downloadName;
  const inputFormat = imageFormat(record.file.name).replace('image/', '').toUpperCase();
  const outputFormat = record.outcome.mimeType.replace('image/', '').toUpperCase();
  const dimensions = `${record.outcome.sourceWidth}×${record.outcome.sourceHeight} → ${record.outcome.width}×${record.outcome.height}`;
  studioCompareMeta.textContent = `${dimensions} px · ${inputFormat} → ${outputFormat} · ${formatBytes(record.file.size)} → ${formatBytes(record.outcome.outputBytes)}`;
  studioCompareSlider.value = '50';
  studioCompareView.style.setProperty('--split', '50%');
  studioCompare.hidden = false;
}

function updateNetSizeBadge(inputBytes, outputBytes) {
  const delta = inputBytes - outputBytes;
  const percent = inputBytes ? Math.round(Math.abs(delta) / inputBytes * 100) : 0;
  resultSavedSize.classList.toggle('is-saved', delta > 0);
  resultSavedSize.classList.toggle('is-increase', delta < 0);
  resultSavedSize.textContent = delta > 0
    ? `−${percent}% · Saved ${formatBytes(delta)}`
    : delta < 0
      ? `+${percent}% · Added ${formatBytes(-delta)}`
      : '0% · No net change';
}

function addResultRow(file, outcome, downloadName) {
  const item = document.createElement('li');
  item.className = 'result-item';
  item.dataset.resultStatus = outcome.error ? 'failed' : outcome.outputBytes < outcome.originalBytes ? 'smaller' : 'not-smaller';
  item.dataset.searchText = `${file.webkitRelativePath || file.name} ${downloadName || ''}`.toLocaleLowerCase();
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
      const badge = document.createElement('span');
      badge.className = 'reduction-badge';
      badge.textContent = `−${percent.toFixed(0)}%`;
      note.append(badge, document.createTextNode(` ${formatBytes(outcome.outputBytes)} · saved ${formatBytes(saved)} · ${formatName} · ${dimensions}${resizeNote}${targetNote}`));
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
    const thumb = document.createElement('img');
    thumb.className = 'result-thumb';
    thumb.alt = '';
    thumb.src = url;
    thumb.addEventListener('error', () => { thumb.hidden = true; }, { once: true });
    item.replaceChild(thumb, icon);
    const record = { file, outcome, downloadName, url };
    completedResults.push(record);
    resultUrls.push(url);
    showStudioPreview(record);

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
  if (outcome.error) failedResults.push({ file, error: outcome.error, row: item });
  updateResultControls();
}

function uniqueDownloadName(fileName, used, targetFormat, outcome = {}, index = 1) {
  const baseName = renderOutputName(fileName, targetFormat, outcome, filenamePattern.value, index);
  if (!used.has(baseName.toLowerCase())) {
    used.add(baseName.toLowerCase());
    return baseName;
  }
  const dot = baseName.lastIndexOf('.');
  const stem = dot > 0 ? baseName.slice(0, dot) : baseName;
  const extension = dot > 0 ? baseName.slice(dot) : '';
  let suffix = 2;
  let candidate;
  do {
    candidate = `${stem} (${suffix})${extension}`;
    suffix += 1;
  } while (used.has(candidate.toLowerCase()));
  used.add(candidate.toLowerCase());
  return candidate;
}

async function optimizeSelection({ files: requestedFiles = null, preserveExisting = false } = {}) {
  if (isOptimizing || (!requestedFiles && !selectedFiles.length)) return;
  if (resizeMode.value === 'custom' && !customMax.reportValidity()) return;
  if (targetKb.value && !targetKb.reportValidity()) return;
  if (!preserveExisting) clearResults();
  const files = requestedFiles ? [...requestedFiles] : [...selectedFiles];
  activeResultMode = 'compress';
  const quality = Number(qualitySlider.value) / 100;
  const maxDimension = resizeMode.value === 'original' ? null
    : resizeMode.value === 'custom' ? Number(customMax.value)
      : Number(resizeMode.value);
  const targetFormat = outputFormat.value;
  const maxOutputBytes = targetKb.value ? Math.round(Number(targetKb.value) * 1024) : null;
  const usedNames = new Set(completedResults.map((result) => result.downloadName));
  let processedCount = 0;
  cancelRequested = false;
  runStartedAt = Date.now();
  isOptimizing = true;
  toolTabs.forEach((tab) => { tab.disabled = true; });
  dropZone.classList.add('is-disabled');
  fileInput.disabled = true;
  folderInput.disabled = true;
  fileList.querySelectorAll('.remove-file').forEach((button) => { button.disabled = true; });
  compressButton.disabled = true;
  removeBackgroundButton.disabled = true;
  $('#choose-files').disabled = true;
  $('#choose-folder').disabled = true;
  clearButton.disabled = true;
  fileSort.disabled = true;
  qualitySlider.disabled = true;
  maskThreshold.disabled = true;
  resizeMode.disabled = true;
  customMax.disabled = true;
  outputFormat.disabled = true;
  targetKb.disabled = true;
  presetSelect.disabled = true;
  setPowerToolsDisabled(true);
  jpegBackground.disabled = true;
  compressButton.hidden = true;
  removeBackgroundButton.hidden = true;
  progressCard.hidden = false;
  $('#cancel-optimization').hidden = false;
  $('#cancel-optimization').disabled = false;
  $('#cancel-optimization').textContent = 'Finish this image, then stop';
  updateProgress(0, files.length, files[0]?.webkitRelativePath || files[0]?.name || '');

  for (let index = 0; index < files.length; index += 1) {
    if (cancelRequested) break;
    const file = files[index];
    if (preserveExisting) removeFailureForFile(file);
    $('#progress-detail').textContent = `Working on ${file.webkitRelativePath || file.name}`;
    try {
      const outcome = await compressImage(file, {
        quality,
        maxDimension,
        outputFormat: targetFormat,
        jpegBackground: jpegBackground.value,
        maxOutputBytes,
        onProgress: async (stage) => {
          $('#progress-detail').textContent = `${file.webkitRelativePath || file.name} · ${stage}`;
          await new Promise((resolve) => setTimeout(resolve, 0));
        },
      });
      const downloadName = uniqueDownloadName(file.name, usedNames, targetFormat, outcome, index + 1);
      addResultRow(file, outcome, downloadName);
    } catch (error) {
      addResultRow(file, { error: error.message || 'Could not optimize this image.' }, '');
    }
    processedCount = index + 1;
    updateProgress(processedCount, files.length);
  }

  const wasCancelled = cancelRequested && processedCount < files.length;
  const completedCount = completedResults.length;
  const failedTotal = failedResults.length;
  const savedTotal = completedResults.reduce((sum, result) => sum + Math.max(0, result.outcome.originalBytes - result.outcome.outputBytes), 0);
  const increasedTotal = completedResults.reduce((sum, result) => sum + Math.max(0, result.outcome.outputBytes - result.outcome.originalBytes), 0);
  const convertedTotal = completedResults.filter((result) => result.outcome.converted).length;
  const readyLabel = `${completedCount} output${completedCount === 1 ? '' : 's'} ready`;
  $('#result-title').textContent = `${readyLabel}${failedTotal ? ` · ${failedTotal} failed` : ''}${wasCancelled ? ' · stopped' : ''}`;
  const sizeSummary = savedTotal && increasedTotal
    ? `Saved ${formatBytes(savedTotal)} and added ${formatBytes(increasedTotal)} across conversions.`
    : savedTotal
      ? `Saved ${formatBytes(savedTotal)} total.`
      : increasedTotal
        ? `Converted output added ${formatBytes(increasedTotal)}; format conversion can increase file size.`
        : 'No smaller encodes found; originals were retained where format was unchanged.';
  const unprocessed = wasCancelled ? files.length - processedCount : 0;
  $('#result-detail').textContent = `${wasCancelled ? `Stopped after the current image; ${unprocessed} queued image${unprocessed === 1 ? '' : 's'} not started. ` : ''}${sizeSummary}${convertedTotal ? ` ${convertedTotal} format${convertedTotal === 1 ? ' was' : 's were'} converted.` : ''}`;
  const outputBytesTotal = completedResults.reduce((sum, result) => sum + result.outcome.outputBytes, 0);
  const inputBytesTotal = completedResults.reduce((sum, result) => sum + result.outcome.originalBytes, 0);
  $('#result-output-size').textContent = formatBytes(outputBytesTotal);
  updateNetSizeBadge(inputBytesTotal, outputBytesTotal);
  $('#result-ready-count').textContent = `${completedCount} / ${selectedFiles.length}`;
  resultStats.hidden = completedResults.length === 0;
  resultCard.hidden = false;
  resultList.hidden = false;
  downloadAllButton.disabled = completedResults.length === 0;
  downloadAllButton.textContent = `Download ZIP (${completedResults.length}) ↓`;
  updateResultControls();
  $('#progress-title').textContent = wasCancelled ? 'Stopped after current image' : 'Optimization complete';
  $('#progress-detail').textContent = wasCancelled
    ? `${unprocessed} queued image${unprocessed === 1 ? '' : 's'} not started`
    : `${processedCount} of ${files.length} processed`;
  $('#progress-output').textContent = `${completedCount} ready · ${failedTotal} failed`;
  $('#progress-eta').textContent = wasCancelled ? 'Batch stopped' : `Finished in ${formatDuration(Date.now() - runStartedAt)}`;
  $('#cancel-optimization').hidden = true;

  compressButton.hidden = false;
  removeBackgroundButton.hidden = false;
  compressButton.disabled = !selectedFiles.length;
  removeBackgroundButton.disabled = !selectedFiles.length;
  $('#choose-files').disabled = false;
  $('#choose-folder').disabled = false;
  clearButton.disabled = false;
  fileSort.disabled = selectedFiles.length < 2;
  qualitySlider.disabled = false;
  maskThreshold.disabled = false;
  resizeMode.disabled = false;
  customMax.disabled = resizeMode.value !== 'custom';
  outputFormat.disabled = false;
  targetKb.disabled = false;
  presetSelect.disabled = false;
  setPowerToolsDisabled(false);
  jpegBackground.disabled = false;
  fileInput.disabled = false;
  folderInput.disabled = false;
  fileList.querySelectorAll('.remove-file').forEach((button) => { button.disabled = false; });
  dropZone.classList.remove('is-disabled');
  toolTabs.forEach((tab) => { tab.disabled = false; });
  isOptimizing = false;
  updateResultControls();
  updateQualityHint();
  updateTargetHint();
}


async function removeBackgroundsFromSelection({ files: requestedFiles = null, preserveExisting = false } = {}) {
  if (isOptimizing || (!requestedFiles && !selectedFiles.length)) return;
  if (!preserveExisting) clearResults();
  const files = requestedFiles ? [...requestedFiles] : [...selectedFiles];
  const usedNames = new Set(completedResults.map((result) => result.downloadName));
  let processedCount = 0;
  cancelRequested = false;
  runStartedAt = Date.now();
  activeResultMode = 'background';
  isOptimizing = true;
  toolTabs.forEach((tab) => { tab.disabled = true; });

  dropZone.classList.add('is-disabled');
  fileInput.disabled = true;
  folderInput.disabled = true;
  compressButton.disabled = true;
  removeBackgroundButton.disabled = true;
  $('#choose-files').disabled = true;
  $('#choose-folder').disabled = true;
  clearButton.disabled = true;
  fileSort.disabled = true;
  fileList.querySelectorAll('.remove-file').forEach((button) => { button.disabled = true; });
  qualitySlider.disabled = true;
  maskThreshold.disabled = true;
  resizeMode.disabled = true;
  customMax.disabled = true;
  outputFormat.disabled = true;
  targetKb.disabled = true;
  presetSelect.disabled = true;
  setPowerToolsDisabled(true);
  jpegBackground.disabled = true;
  compressButton.hidden = true;
  removeBackgroundButton.hidden = true;
  progressCard.hidden = false;
  $('#cancel-optimization').hidden = false;
  $('#cancel-optimization').disabled = false;
  $('#cancel-optimization').textContent = 'Finish this image, then stop';
  updateProgress(0, files.length, files[0]?.webkitRelativePath || files[0]?.name || '', 'Removing backgrounds');

  for (let index = 0; index < files.length; index += 1) {
    if (cancelRequested) break;
    const file = files[index];
    if (preserveExisting) removeFailureForFile(file);
    $('#progress-detail').textContent = `Preparing ${file.webkitRelativePath || file.name}`;
    try {
      const outcome = await removeBackground(file, {
        threshold: Number(maskThreshold.value) / 100,
        onProgress: async (status) => {
          if (!cancelRequested) $('#progress-title').textContent = status.includes('Downloading') ? 'Downloading model…' : 'Removing backgrounds…';
          $('#progress-detail').textContent = status;
          await new Promise((resolve) => setTimeout(resolve, 0));
        },
      });
      const downloadName = uniqueDownloadName(file.name, usedNames, 'png', outcome, index + 1);
      addResultRow(file, outcome, downloadName);
    } catch (error) {
      addResultRow(file, { error: error.message || 'Could not remove this background.' }, '');
    }
    processedCount = index + 1;
    updateProgress(processedCount, files.length, '', 'Removing backgrounds');
  }

  const wasCancelled = cancelRequested && processedCount < files.length;
  const outputBytes = completedResults.reduce((sum, result) => sum + result.outcome.outputBytes, 0);
  const inputBytes = completedResults.reduce((sum, result) => sum + result.outcome.originalBytes, 0);
  const pending = wasCancelled ? files.length - processedCount : 0;
  $('#result-title').textContent = `${completedResults.length} transparent PNG${completedResults.length === 1 ? '' : 's'} ready${failedResults.length ? ` · ${failedResults.length} failed` : ''}${wasCancelled ? ' · stopped' : ''}`;
  $('#result-detail').textContent = `${wasCancelled ? `Stopped after the current image; ${pending} queued image${pending === 1 ? '' : 's'} not started. ` : ''}Transparent PNG copies are ready. Your originals are unchanged.`;
  $('#result-output-size').textContent = formatBytes(outputBytes);
  updateNetSizeBadge(inputBytes, outputBytes);
  $('#result-ready-count').textContent = `${completedResults.length} / ${selectedFiles.length}`;
  resultStats.hidden = completedResults.length === 0;
  resultCard.hidden = false;
  resultList.hidden = false;
  downloadAllButton.disabled = completedResults.length === 0;
  downloadAllButton.textContent = `Download ZIP (${completedResults.length}) ↓`;
  useResultsButton.hidden = completedResults.length === 0;
  updateResultControls();
  $('#progress-title').textContent = wasCancelled ? 'Stopped after current image' : 'Background removal complete';
  $('#progress-detail').textContent = wasCancelled ? `${pending} queued image${pending === 1 ? '' : 's'} not started` : `${processedCount} of ${files.length} processed`;
  $('#progress-output').textContent = `${completedResults.length} ready · ${failedResults.length} failed`;
  $('#progress-eta').textContent = wasCancelled ? 'Batch stopped' : `Finished in ${formatDuration(Date.now() - runStartedAt)}`;
  $('#cancel-optimization').hidden = true;

  compressButton.hidden = false;
  removeBackgroundButton.hidden = false;
  compressButton.disabled = !selectedFiles.length;
  removeBackgroundButton.disabled = !selectedFiles.length;
  $('#choose-files').disabled = false;
  $('#choose-folder').disabled = false;
  clearButton.disabled = false;
  fileSort.disabled = selectedFiles.length < 2;
  qualitySlider.disabled = false;
  maskThreshold.disabled = false;
  resizeMode.disabled = false;
  customMax.disabled = resizeMode.value !== 'custom';
  outputFormat.disabled = false;
  targetKb.disabled = false;
  presetSelect.disabled = false;
  setPowerToolsDisabled(false);
  jpegBackground.disabled = false;
  fileInput.disabled = false;
  folderInput.disabled = false;
  fileList.querySelectorAll('.remove-file').forEach((button) => { button.disabled = false; });
  dropZone.classList.remove('is-disabled');
  toolTabs.forEach((tab) => { tab.disabled = false; });
  isOptimizing = false;
  updateResultControls();
}

useResultsButton.addEventListener('click', () => {
  if (!completedResults.length) return;
  const usedNames = new Set();
  selectedFiles = completedResults.map((result) => {
    const dot = result.file.name.lastIndexOf('.');
    const stem = dot > 0 ? result.file.name.slice(0, dot) : result.file.name;
    let name = `${stem}.png`;
    let suffix = 2;
    while (usedNames.has(name.toLowerCase())) {
      name = `${stem} (${suffix}).png`;
      suffix += 1;
    }
    usedNames.add(name.toLowerCase());
    return new File([result.outcome.blob], name, { type: 'image/png', lastModified: result.file.lastModified });
  });
  sortSelectedFiles();
  clearResults();
  renderFiles();
  updateQualityHint();
  updateTargetHint();
  activateTool($('#compress-tab'), true);
});

renderSavedProfiles();

$('#save-profile').addEventListener('click', () => {
  if (resizeMode.value === 'custom' && !customMax.reportValidity()) return;
  if (targetKb.value && !targetKb.reportValidity()) return;
  const name = profileNameInput.value.trim();
  if (!name) {
    profileStatus.textContent = 'Give this cut profile a name first.';
    profileNameInput.focus();
    return;
  }
  try {
    const profile = normalizeProfile({ name, settings: currentProfileSettings() });
    const existing = savedProfiles.findIndex((item) => item.name.toLowerCase() === profile.name.toLowerCase());
    if (existing >= 0) savedProfiles[existing] = profile;
    else if (savedProfiles.length >= 100) throw new Error('Keep up to 100 profiles in this browser.');
    else savedProfiles.push(profile);
    if (persistProfiles()) {
      renderSavedProfiles();
      profileSelect.value = profile.name;
      profileStatus.textContent = `“${profile.name}” saved on this device. Image data is never stored.`;
    }
  } catch (error) {
    profileStatus.textContent = error.message || 'Could not save that profile.';
  }
});
$('#load-profile').addEventListener('click', () => {
  const profile = savedProfiles.find((item) => item.name === profileSelect.value);
  if (!profile) return;
  applyProfileSettings(profile.settings);
  profileStatus.textContent = `Loaded “${profile.name}”.`;
});
$('#delete-profile').addEventListener('click', () => {
  const profile = savedProfiles.find((item) => item.name === profileSelect.value);
  if (!profile) return;
  savedProfiles = savedProfiles.filter((item) => item !== profile);
  if (persistProfiles()) {
    renderSavedProfiles();
    profileStatus.textContent = `Deleted “${profile.name}”.`;
  }
});
$('#export-profiles').addEventListener('click', () => {
  if (!savedProfiles.length) return;
  const url = URL.createObjectURL(new Blob([serializeProfiles(savedProfiles)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'super-chainsaw-profiles.json';
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
  profileStatus.textContent = `Exported ${savedProfiles.length} local profile${savedProfiles.length === 1 ? '' : 's'}.`;
});
importProfilesInput.addEventListener('change', async () => {
  const file = importProfilesInput.files?.[0];
  importProfilesInput.value = '';
  if (!file) return;
  if (file.size > 256 * 1024) {
    profileStatus.textContent = 'Profile exports must be smaller than 256 KB.';
    return;
  }
  try {
    const incoming = parseProfiles(JSON.parse(await file.text()));
    const merged = new Map(savedProfiles.map((profile) => [profile.name.toLowerCase(), profile]));
    incoming.forEach((profile) => merged.set(profile.name.toLowerCase(), profile));
    if (merged.size > 100) throw new Error('Keep up to 100 profiles in this browser.');
    savedProfiles = [...merged.values()];
    if (persistProfiles()) {
      renderSavedProfiles();
      profileStatus.textContent = `Imported ${incoming.length} profile${incoming.length === 1 ? '' : 's'} locally.`;
    }
  } catch (error) {
    profileStatus.textContent = error.message || 'Could not read that profile file.';
  }
});

resultFilterButtons.forEach((button) => {
  button.addEventListener('click', () => {
    activeResultFilter = button.dataset.resultFilter;
    updateResultControls();
  });
});
resultSearch.addEventListener('input', applyResultFilter);
retryFailedButton.addEventListener('click', retryFailedFiles);
removeFailedButton.addEventListener('click', removeFailedFiles);

downloadAllButton.addEventListener('click', async () => {
  if (!completedResults.length || downloadAllButton.disabled) return;
  const records = [...completedResults];
  const totalInputBytes = records.reduce((sum, record) => sum + record.outcome.blob.size, 0);
  let lastIndex = 1;
  let completedInputBytes = 0;
  let lastUiUpdate = 0;
  downloadAllButton.disabled = true;
  bulkDownloadStatus.hidden = false;
  zipProgressWrap.hidden = false;
  zipProgress.value = 0;
  zipProgressLabel.textContent = `0 / ${records.length} files`;
  try {
    const archive = await createImageArchive(records, (progress) => {
      const now = Date.now();
      if (now - lastUiUpdate < 400) return;
      lastUiUpdate = now;
      if (progress.phase === 'reading') {
        if (progress.index > lastIndex) {
          completedInputBytes += records[lastIndex - 1].outcome.blob.size;
          lastIndex = progress.index;
        }
        const readBytes = Math.min(totalInputBytes, completedInputBytes + progress.loadedBytes);
        const percent = totalInputBytes ? Math.floor(readBytes / totalInputBytes * 95) : 0;
        zipProgress.value = percent;
        zipProgressLabel.textContent = `${progress.index} / ${records.length} files · ${formatBytes(readBytes)} / ${formatBytes(totalInputBytes)}`;
        bulkDownloadStatus.textContent = `Reading ${progress.index} of ${records.length} · ZIP ${formatBytes(progress.archiveBytes)} so far`;
      } else {
        zipProgress.value = 98;
        zipProgressLabel.textContent = `${records.length} / ${records.length} files · ${formatBytes(progress.archiveBytes)} packed`;
        bulkDownloadStatus.textContent = `Packing archive · ${formatBytes(progress.archiveBytes)} assembled`;
      }
    });
    zipProgress.value = 100;
    zipProgressLabel.textContent = `${records.length} / ${records.length} files · ${formatBytes(archive.size)}`;
    const archiveUrl = URL.createObjectURL(archive);
    const link = document.createElement('a');
    link.href = archiveUrl;
    link.download = 'super-chainsaw-optimized.zip';
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(archiveUrl), 60_000);
    bulkDownloadStatus.textContent = `ZIP ready · ${records.length} images · ${formatBytes(archive.size)} · downloaded together.`;
  } catch (error) {
    bulkDownloadStatus.textContent = `Could not create the ZIP archive: ${error.message || 'Please try again or download images individually.'}`;
  } finally {
    downloadAllButton.disabled = completedResults.length === 0;
  }
});

toolTabs.forEach((tab, index) => {
  tab.addEventListener('click', () => activateTool(tab));
  tab.addEventListener('keydown', (event) => {
    let nextIndex;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIndex = (index + 1) % toolTabs.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = (index - 1 + toolTabs.length) % toolTabs.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = toolTabs.length - 1;
    else return;
    event.preventDefault();
    activateTool(toolTabs[nextIndex], true);
  });
});

$('#preview-close').addEventListener('click', () => previewDialog.close());
compareSlider.addEventListener('input', () => {
  compareView.style.setProperty('--split', `${compareSlider.value}%`);
});
studioCompareSlider.addEventListener('input', () => {
  studioCompareView.style.setProperty('--split', `${studioCompareSlider.value}%`);
});
previewDialog.addEventListener('close', releaseOriginalPreview);

document.addEventListener('keydown', (event) => {
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
  const target = event.target;
  const typing = target instanceof HTMLElement
    && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
  if (typing) return;
  if (event.key === 'Enter') {
    event.preventDefault();
    if (!isOptimizing) optimizeSelection();
  } else if (event.key.toLowerCase() === 'o') {
    event.preventDefault();
    if (!isOptimizing) fileInput.click();
  }
});

$('#choose-files').addEventListener('click', () => fileInput.click());
$('#choose-folder').addEventListener('click', () => folderInput.click());
fileInput.addEventListener('change', (event) => { addFiles(event.target.files); event.target.value = ''; });
folderInput.addEventListener('change', (event) => { addFiles(event.target.files); event.target.value = ''; });
document.addEventListener('paste', (event) => {
  const images = clipboardImageFiles(event.clipboardData);
  if (!images.length) return;
  event.preventDefault();
  addFiles(images);
});
compressButton.addEventListener('click', () => optimizeSelection());
removeBackgroundButton.addEventListener('click', () => removeBackgroundsFromSelection());
maskThreshold.addEventListener('input', () => {
  maskThresholdValue.textContent = `${maskThreshold.value}%`;
});
$('#cancel-optimization').addEventListener('click', (event) => {
  if (!isOptimizing) return;
  cancelRequested = true;
  event.currentTarget.disabled = true;
  event.currentTarget.textContent = 'Stopping…';
  $('#progress-title').textContent = 'Stop queued · finishing this image';
});
fileSort.addEventListener('change', () => {
  sortSelectedFiles();
  clearResults();
  renderFiles();
});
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
filenamePattern.addEventListener('input', markCustomSettings);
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
