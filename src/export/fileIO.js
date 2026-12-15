// Unified project save & GLB export handler with configurable paths,
// optional File System Access API folder handles, and Save-As dialog fallback.

const HANDLE_DB_NAME = 'aapimation_fs_handles_v1';
const HANDLE_STORE = 'handles';

const memoryHandles = {
  save: null,
  export: null,
  photo: null
};

function openHandleDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB nicht verfügbar'));
      return;
    }
    const req = indexedDB.open(HANDLE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(HANDLE_STORE)) {
        req.result.createObjectStore(HANDLE_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function persistHandle(kind, handle) {
  memoryHandles[kind] = handle || null;
  try {
    const db = await openHandleDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE, 'readwrite');
      const os = tx.objectStore(HANDLE_STORE);
      if (handle) os.put(handle, kind);
      else os.delete(kind);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore IndexedDB errors in restricted environments
  }
}

async function loadHandle(kind) {
  if (memoryHandles[kind]) return memoryHandles[kind];
  try {
    const db = await openHandleDb();
    const handle = await new Promise((resolve, reject) => {
      const tx = db.transaction(HANDLE_STORE, 'readonly');
      const req = tx.objectStore(HANDLE_STORE).get(kind);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    memoryHandles[kind] = handle;
    return handle;
  } catch {
    return null;
  }
}

export function isDirectoryPickerSupported() {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
}

export async function pickTargetDirectory(kind) {
  if (!isDirectoryPickerSupported()) {
    return { ok: false, unsupported: true };
  }
  try {
    const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
    await persistHandle(kind, handle);
    return { ok: true, name: handle.name };
  } catch (err) {
    if (err?.name === 'AbortError') {
      return { ok: false, cancelled: true };
    }
    return { ok: false, unsupported: true, error: err?.message || String(err) };
  }
}

export async function clearTargetDirectory(kind) {
  await persistHandle(kind, null);
}

export async function restoreSavedDirectoryNames() {
  const res = { saveDirName: '', exportDirName: '', photoDirName: '' };
  const sh = await loadHandle('save');
  const eh = await loadHandle('export');
  const ph = await loadHandle('photo');
  if (sh?.name) res.saveDirName = sh.name;
  if (eh?.name) res.exportDirName = eh.name;
  if (ph?.name) res.photoDirName = ph.name;
  return res;
}

function sanitizeFileName(name, fallback) {
  const cleaned = String(name || '')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
  return cleaned || fallback;
}

function ensureExtension(fileName, ext) {
  const lower = fileName.toLowerCase();
  const targetLower = ext.toLowerCase();
  if (lower.endsWith(targetLower)) return fileName;
  // Replace an existing known 3D or image extension cleanly when format changed
  if (['.glb', '.gltf', '.obj', '.stl', '.ply', '.zip'].includes(targetLower)) {
    const stripped = fileName.replace(/\.(glb|gltf|obj|stl|ply|zip)$/i, '');
    return `${stripped}${ext}`;
  }
  if (['.png', '.jpg', '.jpeg', '.webp'].includes(targetLower)) {
    const stripped = fileName.replace(/\.(png|jpg|jpeg|webp)$/i, '');
    return `${stripped}${ext}`;
  }
  return `${fileName}${ext}`;
}

function parseSubfolders(pathStr) {
  return String(pathStr || '')
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s && s !== '.' && s !== '..' && !/^[a-zA-Z]:$/.test(s));
}

function buildFallbackDownloadName(pathStr, fileName) {
  // Browser <a download> only accepts a filename (no slashes),
  // so if the user typed a relative folder hint like "Exporte", prefix cleanly when helpful.
  const segments = parseSubfolders(pathStr);
  if (segments.length === 0) return fileName;
  const lastFolder = sanitizeFileName(segments[segments.length - 1], '');
  if (!lastFolder) return fileName;
  if (fileName.toLowerCase().startsWith(`${lastFolder.toLowerCase()}_`)) return fileName;
  return `${lastFolder}_${fileName}`;
}

function triggerBrowserDownload(blob, downloadName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = downloadName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function writeToDirectoryHandle(dirHandle, subPath, fileName, blob) {
  if (typeof dirHandle.queryPermission === 'function') {
    let perm = await dirHandle.queryPermission({ mode: 'readwrite' });
    if (perm !== 'granted' && typeof dirHandle.requestPermission === 'function') {
      perm = await dirHandle.requestPermission({ mode: 'readwrite' });
    }
    if (perm !== 'granted') {
      throw new Error('Keine Schreibberechtigung für den gewählten Ordner');
    }
  }

  let currentDir = dirHandle;
  const parts = parseSubfolders(subPath);
  // Skip leading segment if it already equals dirHandle.name
  const startIdx = parts.length > 0 && parts[0].toLowerCase() === dirHandle.name.toLowerCase() ? 1 : 0;
  for (let i = startIdx; i < parts.length; i++) {
    const safePart = sanitizeFileName(parts[i], '');
    if (safePart) {
      currentDir = await currentDir.getDirectoryHandle(safePart, { create: true });
    }
  }

  const fileHandle = await currentDir.getFileHandle(fileName, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(blob);
  await writable.close();

  const relPath = [dirHandle.name, ...parts.slice(startIdx), fileName].join('/');
  return relPath;
}

/**
 * Saves a Blob honoring user-configured paths, optional native folder handle,
 * or "Speichern unter" dialog, falling back cleanly to browser download.
 */
export async function saveBlobWithSettings(blob, options) {
  const {
    kind = 'export', // 'save' | 'export' | 'photo'
    fileSettings = {},
    overrideFileName = null,
    extension = '.glb',
    mimeType = 'model/gltf-binary',
    description = '3D-Export (.glb)'
  } = options || {};

  const isSave = kind === 'save';
  const isPhoto = kind === 'photo';
  const configuredPath = isSave
    ? fileSettings.savePath || ''
    : isPhoto
      ? fileSettings.photoPath || ''
      : fileSettings.exportPath || '';
  const configuredDefaultName = isSave
    ? fileSettings.saveFileName || 'AAPimation_Projekt.aap.json'
    : isPhoto
      ? fileSettings.photoFileName || 'AAPimation_Foto.png'
      : fileSettings.exportFileName || 'AAPimation_Szene.glb';
  const askLocation = isSave
    ? Boolean(fileSettings.askOnSave)
    : isPhoto
      ? Boolean(fileSettings.askOnPhoto)
      : Boolean(fileSettings.askOnExport);

  const rawName = overrideFileName || configuredDefaultName;
  const finalName = ensureExtension(sanitizeFileName(rawName, configuredDefaultName), extension);

  // 1. Optional Save-As Picker ("Immer nach Speicherort fragen")
  if (askLocation && typeof window !== 'undefined' && typeof window.showSaveFilePicker === 'function') {
    try {
      const pickerHandle = await window.showSaveFilePicker({
        suggestedName: finalName,
        types: [
          {
            description,
            accept: { [mimeType]: [extension] }
          }
        ]
      });
      const writable = await pickerHandle.createWritable();
      await writable.write(blob);
      await writable.close();
      return {
        cancelled: false,
        method: 'picker',
        filename: pickerHandle.name || finalName,
        location: pickerHandle.name || finalName
      };
    } catch (err) {
      if (err?.name === 'AbortError') {
        return { cancelled: true, filename: finalName, location: '' };
      }
      // Fall through if blocked inside sandboxed iframe
    }
  }

  // 2. Previously selected native directory handle
  const dirHandle = await loadHandle(kind);
  if (dirHandle) {
    try {
      const relPath = await writeToDirectoryHandle(dirHandle, configuredPath, finalName, blob);
      return {
        cancelled: false,
        method: 'directory',
        filename: finalName,
        location: relPath
      };
    } catch {
      // Fall through cleanly to browser download if folder handle became inaccessible
    }
  }

  // 3. Universal browser download fallback
  const dlName = buildFallbackDownloadName(configuredPath, finalName);
  triggerBrowserDownload(blob, dlName);
  const displayLoc = configuredPath.trim() ? `${configuredPath.replace(/[\\/]+$/, '')}/${finalName}` : dlName;
  return {
    cancelled: false,
    method: 'download',
    filename: dlName,
    location: displayLoc
  };
}
