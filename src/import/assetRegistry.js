// In-memory registry of parsed imported 3D assets (VRM, GLB, GLTF, OBJ, FBX, STL).
// Keeps store objects & Undo/Redo snapshots lightweight by referencing `assetId`.

const registry = new Map();

export function registerAsset(asset) {
  registry.set(asset.id, asset);
  return asset.id;
}

export function getAsset(assetId) {
  return registry.get(assetId) || null;
}

export function hasAsset(assetId) {
  return registry.has(assetId);
}
