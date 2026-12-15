import * as THREE from 'three';
import { GLTFLoader } from '../../vendor/three/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from '../../vendor/three/jsm/loaders/OBJLoader.js';
import { FBXLoader } from '../../vendor/three/jsm/loaders/FBXLoader.js';
import { STLLoader } from '../../vendor/three/jsm/loaders/STLLoader.js';
import { normalizeGeometry, mergeParts } from '../geometry/modifiers.js';
import { ensureCleanUVs } from '../geometry/uvAtlas.js';
import { registerAsset } from './assetRegistry.js';

function textureImageToDataUrl(image) {
  if (!image) return null;
  try {
    const w = image.width || image.naturalWidth || image.videoWidth || 0;
    const h = image.height || image.naturalHeight || image.videoHeight || 0;
    if (!w || !h) return null;

    const maxDim = 1024;
    const scale = Math.min(1, maxDim / Math.max(w, h));
    const cw = Math.max(1, Math.round(w * scale));
    const ch = Math.max(1, Math.round(h * scale));

    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0, cw, ch);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

function extractMaterialInfo(mat) {
  const m = Array.isArray(mat) ? mat[0] : mat;
  if (!m) return { color: '#d9dde6', mapDataUrl: null };
  let color = '#d9dde6';
  if (m.color && typeof m.color.getHexString === 'function') {
    color = '#' + m.color.getHexString();
  }
  const mapDataUrl = m.map?.image ? textureImageToDataUrl(m.map.image) : null;
  return { color, mapDataUrl };
}

function parseGltfOrVrm(buffer, isTextJson = false) {
  return new Promise((resolve, reject) => {
    const loader = new GLTFLoader();
    const input = isTextJson ? new TextDecoder().decode(buffer) : buffer;
    loader.parse(
      input,
      '',
      (gltf) => resolve(gltf.scene || gltf.scenes?.[0]),
      (err) => reject(err instanceof Error ? err : new Error(String(err)))
    );
  });
}

export async function importModelFile(file) {
  if (!file) throw new Error('Keine Datei ausgewählt.');
  const fileName = file.name || 'Modell';
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  const buffer = await file.arrayBuffer();

  let rootObj = null;

  if (ext === 'vrm' || ext === 'glb') {
    rootObj = await parseGltfOrVrm(buffer, false);
  } else if (ext === 'gltf') {
    rootObj = await parseGltfOrVrm(buffer, true);
  } else if (ext === 'obj') {
    const text = new TextDecoder().decode(buffer);
    rootObj = new OBJLoader().parse(text);
  } else if (ext === 'fbx') {
    rootObj = new FBXLoader().parse(buffer, '');
  } else if (ext === 'stl') {
    const geo = new STLLoader().parse(buffer);
    rootObj = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: '#c8d0dc' }));
  } else {
    throw new Error(`Format .${ext} wird nicht unterstützt. Erlaubt: .vrm, .glb, .gltf, .obj, .fbx, .stl`);
  }

  if (!rootObj) {
    throw new Error('Das importierte Modell enthält keine gültige 3D-Szene.');
  }

  rootObj.updateMatrixWorld(true);

  const rawParts = [];
  let anyOriginalUv = false;

  rootObj.traverse((child) => {
    if (!child.isMesh || !child.geometry?.attributes?.position) return;
    if (child.geometry.attributes.position.count === 0) return;

    const cloned = child.geometry.clone();
    cloned.applyMatrix4(child.matrixWorld);

    const hasUv = Boolean(cloned.attributes.uv && cloned.attributes.uv.count === cloned.attributes.position.count);
    if (hasUv) anyOriginalUv = true;

    const norm = normalizeGeometry(cloned);
    cloned.dispose();
    if (!norm || norm.attributes.position.count === 0) return;

    const { color, mapDataUrl } = extractMaterialInfo(child.material);
    rawParts.push({
      name: child.name || `Teil_${rawParts.length + 1}`,
      geo: norm,
      color,
      mapDataUrl,
      hasOriginalUv: hasUv
    });
  });

  if (rawParts.length === 0) {
    throw new Error('Keine Geometrie-Meshes in dieser Datei gefunden.');
  }

  // Compute global bounding box across all parts
  const fullBox = new THREE.Box3();
  for (const p of rawParts) {
    p.geo.computeBoundingBox();
    fullBox.union(p.geo.boundingBox);
  }

  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  fullBox.getSize(size);
  fullBox.getCenter(center);

  const maxDim = Math.max(size.x, size.y, size.z, 1e-4);
  // Keep meter-scale assets (such as VRM characters ~1.5-2m) at 1:1; normalize tiny/giant cm/mm assets
  let scaleFactor = 1;
  if (maxDim > 14 || maxDim < 0.15) {
    scaleFactor = 2.4 / maxDim;
  }

  const xform = new THREE.Matrix4();
  const transToGround = new THREE.Matrix4().makeTranslation(-center.x, -fullBox.min.y, -center.z);
  const scaleMat = new THREE.Matrix4().makeScale(scaleFactor, scaleFactor, scaleFactor);
  xform.multiplyMatrices(scaleMat, transToGround);

  let totalTris = 0;
  for (const p of rawParts) {
    p.geo.applyMatrix4(xform);
    p.geo.computeVertexNormals();
    if (!p.hasOriginalUv) {
      ensureCleanUVs(p.geo, true);
    }
    totalTris += Math.floor(p.geo.attributes.position.count / 3);
  }

  const combinedGeo = mergeParts(rawParts.map((p) => p.geo));
  if (!anyOriginalUv && combinedGeo) {
    ensureCleanUVs(combinedGeo, true);
  }

  const assetId = `asset_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const cleanName = fileName.replace(/\.[^.]+$/, '') || 'Importiertes Modell';

  registerAsset({
    id: assetId,
    fileName,
    format: ext.toUpperCase(),
    parts: rawParts,
    combinedGeo,
    hasOriginalUv: anyOriginalUv,
    triCount: totalTris
  });

  return {
    assetId,
    name: cleanName,
    fileName,
    format: ext.toUpperCase(),
    triCount: totalTris,
    partCount: rawParts.length
  };
}
