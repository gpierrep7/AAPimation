import * as THREE from 'three';
import { mergeParts, normalizeGeometry } from './../geometry/modifiers.js';
import { ensureCleanUVs } from './../geometry/uvAtlas.js';

// In-memory registry of parsed imported 3D assets (VRM, GLB, GLTF, OBJ, FBX, STL)
// and procedurally created custom meshes (sliced / fused objects).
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

/**
 * Updates the texture dataUrl for a specific sub-part of a registered multi-part asset
 * (e.g. painting a VRM character's hair or outfit without overwriting the face texture).
 */
export function updateAssetPartTexture(assetId, partIndex, dataUrl) {
  const asset = registry.get(assetId);
  if (!asset || !Array.isArray(asset.parts) || !asset.parts[partIndex]) return false;
  asset.parts[partIndex].mapDataUrl = dataUrl || null;
  asset.textureRevision = (asset.textureRevision || 0) + 1;
  return true;
}

function roundArray(typedArr, decimals = 5) {
  const factor = Math.pow(10, decimals);
  const out = new Array(typedArr.length);
  for (let i = 0; i < typedArr.length; i++) {
    out[i] = Math.round(typedArr[i] * factor) / factor;
  }
  return out;
}

/**
 * Serializes any referenced custom/imported mesh assets for project JSON saving.
 */
export function serializeAssetsForObjects(objects) {
  const serialized = {};
  const seen = new Set();

  for (const obj of objects || []) {
    const assetId = obj?.params?.assetId;
    if (!assetId || seen.has(assetId)) continue;
    seen.add(assetId);

    const asset = registry.get(assetId);
    if (!asset) continue;

    const parts = [];
    const sourceParts =
      asset.parts && asset.parts.length > 0
        ? asset.parts
        : asset.combinedGeo
        ? [{ geo: asset.combinedGeo, color: '#ffffff', mapDataUrl: null }]
        : [];

    for (const p of sourceParts) {
      if (!p.geo || !p.geo.attributes?.position) continue;
      const norm = normalizeGeometry(p.geo);
      if (!norm || norm.attributes.position.count === 0) continue;
      parts.push({
        name: p.name || '',
        color: p.color || '#ffffff',
        mapDataUrl: p.mapDataUrl || null,
        transparent: Boolean(p.transparent),
        opacity: p.opacity ?? 1,
        alphaTest: p.alphaTest ?? 0,
        doubleSide: Boolean(p.doubleSide),
        emissive: p.emissive || null,
        tintWithColor: Boolean(p.tintWithColor),
        isOverlay: Boolean(p.isOverlay),
        position: roundArray(norm.attributes.position.array, 4),
        normal: roundArray(norm.attributes.normal.array, 4),
        uv: roundArray(norm.attributes.uv.array, 4)
      });
      norm.dispose();
    }

    if (parts.length > 0) {
      serialized[assetId] = {
        id: assetId,
        hasOriginalUv: Boolean(asset.hasOriginalUv),
        parts
      };
    }
  }

  return serialized;
}

/**
 * Restores serialized custom/imported assets into the in-memory registry on JSON project load.
 */
export function deserializeAssets(serializedMap) {
  if (!serializedMap || typeof serializedMap !== 'object') return;

  for (const [assetId, entry] of Object.entries(serializedMap)) {
    if (!entry || !Array.isArray(entry.parts) || entry.parts.length === 0) continue;

    const parts = [];
    const geos = [];

    for (let i = 0; i < entry.parts.length; i++) {
      const sp = entry.parts[i];
      if (!Array.isArray(sp.position) || sp.position.length < 9) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(sp.position), 3));
      if (Array.isArray(sp.normal) && sp.normal.length === sp.position.length) {
        geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(sp.normal), 3));
      } else {
        geo.computeVertexNormals();
      }
      if (Array.isArray(sp.uv) && sp.uv.length === (sp.position.length / 3) * 2) {
        geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(sp.uv), 2));
      } else {
        ensureCleanUVs(geo, true);
      }
      geo.computeBoundingBox();
      geo.computeBoundingSphere();

      parts.push({
        name: sp.name || `Teil_${i + 1}`,
        geo,
        color: sp.color || '#ffffff',
        mapDataUrl: sp.mapDataUrl || null,
        transparent: Boolean(sp.transparent),
        opacity: sp.opacity ?? 1,
        alphaTest: sp.alphaTest ?? 0,
        doubleSide: Boolean(sp.doubleSide),
        emissive: sp.emissive || null,
        tintWithColor: Boolean(sp.tintWithColor),
        isOverlay: Boolean(sp.isOverlay)
      });
      geos.push(geo);
    }

    if (geos.length === 0) continue;
    const combinedGeo = mergeParts(geos);
    if (combinedGeo && !entry.hasOriginalUv) {
      ensureCleanUVs(combinedGeo, true);
    }

    registerAsset({
      id: assetId,
      parts,
      combinedGeo,
      hasOriginalUv: Boolean(entry.hasOriginalUv)
    });
  }
}
