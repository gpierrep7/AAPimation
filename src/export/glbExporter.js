import { exportSceneObjects } from './modelExporter.js';

/**
 * Backwards-compatible wrapper for exporting objects as .glb (or configured format).
 */
export async function exportToGLB(objectsToExport, filename = null, fileSettings = {}) {
  return exportSceneObjects(objectsToExport, filename, fileSettings, 'glb');
}
