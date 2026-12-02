import { Zip, ZipPassThrough } from 'fflate';

function safePathPart(part) {
  return part.replace(/[\\/]/g, '_').replace(/\0/g, '').trim();
}

export function archiveEntryPath(record) {
  const relativePath = record.file.webkitRelativePath || '';
  const folders = relativePath.split('/').filter((part) => part && part !== '.' && part !== '..').slice(0, -1).map(safePathPart);
  const filename = safePathPart(record.downloadName || record.file.name || 'image');
  return [...folders, filename].filter(Boolean).join('/');
}

export async function createImageArchive(records, onProgress = () => {}) {
  if (!records.length) throw new Error('There are no completed images to archive.');
  const chunks = [];
  let archiveBytes = 0;
  const totalInputBytes = records.reduce((sum, record) => sum + record.outcome.blob.size, 0);
  let resolveArchive;
  let rejectArchive;
  const archiveReady = new Promise((resolve, reject) => {
    resolveArchive = resolve;
    rejectArchive = reject;
  });
  void archiveReady.catch(() => {});

  const writer = new Zip((error, chunk, final) => {
    if (error) {
      rejectArchive(error);
      return;
    }
    chunks.push(chunk);
    archiveBytes += chunk.byteLength;
    onProgress({ phase: 'packing', archiveBytes, totalInputBytes });
    if (final) resolveArchive(new Blob(chunks, { type: 'application/zip' }));
  });

  try {
    for (let index = 0; index < records.length; index += 1) {
      const record = records[index];
      const zipFile = new ZipPassThrough(archiveEntryPath(record));
      writer.add(zipFile);
      let loadedBytes = 0;
      onProgress({ phase: 'reading', index: index + 1, count: records.length, loadedBytes, totalInputBytes, archiveBytes });
      const stream = record.outcome.blob.stream?.();
      if (stream) {
        const reader = stream.getReader();
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            loadedBytes += value.byteLength;
            zipFile.push(value);
            onProgress({ phase: 'reading', index: index + 1, count: records.length, loadedBytes, totalInputBytes, archiveBytes });
          }
        } finally {
          reader.releaseLock();
        }
      } else {
        const bytes = new Uint8Array(await record.outcome.blob.arrayBuffer());
        loadedBytes = bytes.byteLength;
        zipFile.push(bytes);
      }
      zipFile.push(new Uint8Array(0), true);
      onProgress({ phase: 'reading', index: index + 1, count: records.length, loadedBytes, totalInputBytes, archiveBytes });
    }
    writer.end();
    return await archiveReady;
  } catch (error) {
    writer.terminate();
    throw error;
  }
}
