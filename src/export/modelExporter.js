import * as THREE from 'three';
import { GLTFExporter } from '../../vendor/three/GLTFExporter.js';
import { mergeGeometries } from '../../vendor/three/jsm/utils/BufferGeometryUtils.js';
import { zipSync, strToU8 } from '../../vendor/three/jsm/libs/fflate.module.js';
import { buildObjectGeometries } from '../geometry/templates.js';
import { createInvertedHullGeometry } from '../geometry/outlineGeometry.js';
import { mergeParts, normalizeGeometry } from '../geometry/modifiers.js';
import { saveBlobWithSettings } from './fileIO.js';

export const EXPORT_FORMATS = [
  {
    id: 'glb',
    name: 'GLB (Standard)',
    label: 'GLB — Standard (Binär, mit eingebetteten Texturen)',
    shortLabel: '.glb',
    extension: '.glb',
    mimeType: 'model/gltf-binary',
    description: '3D-Modell (.glb)',
    includesTextures: true
  },
  {
    id: 'gltf',
    name: 'GLTF (JSON)',
    label: 'GLTF — JSON (mit eingebetteten Texturen)',
    shortLabel: '.gltf',
    extension: '.gltf',
    mimeType: 'model/gltf+json',
    description: '3D-Modell (.gltf)',
    includesTextures: true
  },
  {
    id: 'obj',
    name: 'OBJ + MTL + Texturen',
    label: 'OBJ + MTL + PNG-Texturen (.zip Paket)',
    shortLabel: '.obj',
    extension: '.zip',
    mimeType: 'application/zip',
    description: 'OBJ + MTL + Texturen (.zip)',
    includesTextures: true
  },
  {
    id: 'stl',
    name: 'STL (3D-Druck / CAD)',
    label: 'STL — Binär für 3D-Druck & CAD (nur Geometrie)',
    shortLabel: '.stl',
    extension: '.stl',
    mimeType: 'model/stl',
    description: '3D-Modell (.stl)',
    includesTextures: false
  },
  {
    id: 'ply',
    name: 'PLY (Vertex-Farben)',
    label: 'PLY — Polygon-Mesh mit eingebrannten Vertex-Farben',
    shortLabel: '.ply',
    extension: '.ply',
    mimeType: 'application/octet-stream',
    description: '3D-Modell (.ply)',
    includesTextures: true
  }
];

export function getExportFormatInfo(formatId) {
  return EXPORT_FORMATS.find((f) => f.id === formatId) || EXPORT_FORMATS[0];
}

export function replaceFileExtension(fileName, newExtension) {
  const clean = String(fileName || 'AAPimation_Szene').trim() || 'AAPimation_Szene';
  const stripped = clean.replace(/\.(glb|gltf|obj|stl|ply|zip)$/i, '');
  return `${stripped}${newExtension}`;
}

function loadImageAsync(dataUrl) {
  return new Promise((resolve) => {
    if (!dataUrl) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

async function loadImageTextureAsync(dataUrl) {
  const img = await loadImageAsync(dataUrl);
  if (!img) return null;
  const tex = new THREE.Texture(img);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.flipY = true;
  tex.needsUpdate = true;
  return tex;
}

function dataUrlToUint8Array(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  const meta = dataUrl.slice(0, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  if (meta.includes(';base64')) {
    const binStr = atob(body);
    const len = binStr.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
    return bytes;
  }
  return strToU8(decodeURIComponent(body));
}

async function ensurePngBytesFromDataUrl(dataUrl) {
  if (!dataUrl) return null;
  if (dataUrl.startsWith('data:image/png;base64,')) {
    return dataUrlToUint8Array(dataUrl);
  }
  const img = await loadImageAsync(dataUrl);
  if (!img) return null;
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || img.width || 512;
  canvas.height = img.naturalHeight || img.height || 512;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return dataUrlToUint8Array(canvas.toDataURL('image/png'));
}

async function createPixelSampler(dataUrl) {
  const img = await loadImageAsync(dataUrl);
  if (!img) return null;
  const w = Math.min(512, img.naturalWidth || img.width || 256);
  const h = Math.min(512, img.naturalHeight || img.height || 256);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;
  return {
    sample(u, v) {
      const uu = ((u % 1) + 1) % 1;
      const vv = ((v % 1) + 1) % 1;
      const px = Math.min(w - 1, Math.max(0, Math.floor(uu * w)));
      const py = Math.min(h - 1, Math.max(0, Math.floor((1 - vv) * h)));
      const idx = (py * w + px) * 4;
      return [data[idx], data[idx + 1], data[idx + 2]];
    }
  };
}

function sanitizeIdentifier(str, fallback = 'Objekt') {
  const clean = String(str || fallback)
    .replace(/[^\w\-äöüÄÖÜß]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  return clean || fallback;
}

/**
 * Prepares Three.js scene + structured export entries preserving all painted textures,
 * imported VRM/GLB multi-part textures, transparency, double-sidedness, and outlines.
 */
async function buildExportBundle(visibleObjs, needTextures = true) {
  const exportScene = new THREE.Scene();
  exportScene.name = 'AAPimation_Export';

  const entries = [];
  const tempGeos = [];
  const tempMats = [];
  const tempTexs = [];

  for (let oi = 0; oi < visibleObjs.length; oi++) {
    const obj = visibleObjs[oi];
    const safeName = sanitizeIdentifier(obj.name, `Objekt_${oi + 1}`);
    const built = buildObjectGeometries(obj);
    const { primaryGeo, accentGeo, importedParts } = built;

    const slotGeos = [];
    const slotMats = [];
    const entrySlots = [];
    const solidGeosForOutline = [];

    const customTex = needTextures && obj.textureDataUrl ? await loadImageTextureAsync(obj.textureDataUrl) : null;
    if (customTex) tempTexs.push(customTex);

    const useImportedParts =
      (obj.type === 'imported' || obj.type === 'custom_mesh') &&
      importedParts &&
      importedParts.length > 0 &&
      obj.params?.useOriginalMaterials !== false &&
      !obj.textureDataUrl;

    if (useImportedParts) {
      for (let i = 0; i < importedParts.length; i++) {
        const part = importedParts[i];
        const norm = normalizeGeometry(part.geo);
        if (!norm || norm.attributes.position.count === 0) continue;
        slotGeos.push(norm);
        tempGeos.push(norm);

        const isOverlay = Boolean(part.isOverlay || part.transparent || (part.alphaTest || 0) > 0.01);
        if (!isOverlay) {
          solidGeosForOutline.push(norm);
        }

        const partTex = needTextures && part.mapDataUrl ? await loadImageTextureAsync(part.mapDataUrl) : null;
        if (partTex) tempTexs.push(partTex);

        const matColorHex = part.mapDataUrl
          ? (part.tintWithColor ? (part.color || '#ffffff') : '#ffffff')
          : (part.color || '#ffffff');

        const matName = `${safeName}_${sanitizeIdentifier(part.name || `Part${i + 1}`, `Part${i + 1}`)}`;
        const matOpts = {
          name: matName,
          color: new THREE.Color(matColorHex),
          map: partTex || null,
          roughness: 0.9,
          metalness: 0.0,
          side: part.doubleSide ? THREE.DoubleSide : THREE.FrontSide
        };
        if (part.transparent || (part.opacity ?? 1) < 0.99) {
          matOpts.transparent = true;
          matOpts.opacity = part.opacity ?? 1;
          matOpts.depthWrite = false;
        }
        if ((part.alphaTest || 0) > 0.01) {
          matOpts.alphaTest = part.alphaTest;
          if (!matOpts.transparent) matOpts.depthWrite = true;
        }
        if (part.emissive && part.emissive !== '#000000') {
          matOpts.emissive = new THREE.Color(part.emissive);
          matOpts.emissiveIntensity = 0.35;
        }

        const mat = new THREE.MeshStandardMaterial(matOpts);
        slotMats.push(mat);
        tempMats.push(mat);

        entrySlots.push({
          geo: norm,
          matName,
          colorHex: matColorHex,
          mapDataUrl: part.mapDataUrl || null,
          opacity: part.opacity ?? 1,
          transparent: Boolean(part.transparent),
          alphaTest: part.alphaTest || 0,
          emissiveHex: part.emissive || null
        });
      }
    } else {
      if (primaryGeo && primaryGeo.attributes?.position?.count > 0) {
        const normPrimary = normalizeGeometry(primaryGeo);
        slotGeos.push(normPrimary);
        solidGeosForOutline.push(normPrimary);
        tempGeos.push(normPrimary);

        const colorHex = obj.textureDataUrl ? '#ffffff' : (obj.material?.color || '#d9dde6');
        const matName = `${safeName}_Base`;
        const baseMat = new THREE.MeshStandardMaterial({
          name: matName,
          color: new THREE.Color(colorHex),
          map: customTex || null,
          roughness: 0.92,
          metalness: 0.0,
          side: THREE.FrontSide
        });
        slotMats.push(baseMat);
        tempMats.push(baseMat);

        entrySlots.push({
          geo: normPrimary,
          matName,
          colorHex,
          mapDataUrl: obj.textureDataUrl || null,
          opacity: 1,
          transparent: false,
          alphaTest: 0,
          emissiveHex: null
        });
      }

      if (accentGeo && accentGeo.attributes?.position?.count > 0) {
        const normAccent = normalizeGeometry(accentGeo);
        slotGeos.push(normAccent);
        solidGeosForOutline.push(normAccent);
        tempGeos.push(normAccent);

        const colorHex = obj.textureDataUrl ? '#ffffff' : (obj.material?.accentColor || '#4b6c8b');
        const matName = `${safeName}_Accent`;
        const accentMat = new THREE.MeshStandardMaterial({
          name: matName,
          color: new THREE.Color(colorHex),
          map: customTex || null,
          roughness: 0.88,
          metalness: 0.0,
          side: THREE.FrontSide
        });
        slotMats.push(accentMat);
        tempMats.push(accentMat);

        entrySlots.push({
          geo: normAccent,
          matName,
          colorHex,
          mapDataUrl: obj.textureDataUrl || null,
          opacity: 1,
          transparent: false,
          alphaTest: 0,
          emissiveHex: null
        });
      }
    }

    const outlineEnabled = obj.outline?.enabled !== false && Number(obj.outline?.thickness || 0) > 0.0005;
    if (outlineEnabled && solidGeosForOutline.length > 0) {
      const combinedSurface = mergeParts(solidGeosForOutline);
      if (combinedSurface) {
        const hull = createInvertedHullGeometry(combinedSurface, Number(obj.outline.thickness));
        combinedSurface.dispose();
        const normHull = normalizeGeometry(hull);
        hull.dispose();

        if (normHull && normHull.attributes?.position?.count > 0) {
          slotGeos.push(normHull);
          tempGeos.push(normHull);

          const outlineColorHex = obj.outline?.color || '#0b0c10';
          const matName = `${safeName}_Outline`;
          const outlineMat = new THREE.MeshStandardMaterial({
            name: matName,
            color: new THREE.Color(outlineColorHex),
            roughness: 1.0,
            metalness: 0.0,
            side: THREE.FrontSide
          });
          slotMats.push(outlineMat);
          tempMats.push(outlineMat);

          entrySlots.push({
            geo: normHull,
            matName,
            colorHex: outlineColorHex,
            mapDataUrl: null,
            opacity: 1,
            transparent: false,
            alphaTest: 0,
            emissiveHex: null,
            isOutline: true
          });
        }
      }
    }

    if (primaryGeo) primaryGeo.dispose();
    if (accentGeo) accentGeo.dispose();

    if (slotGeos.length === 0) continue;

    const mergedMeshGeo = mergeGeometries(slotGeos, true);
    tempGeos.push(mergedMeshGeo);

    const mesh = new THREE.Mesh(
      mergedMeshGeo,
      slotMats.length === 1 ? slotMats[0] : slotMats
    );
    mesh.name = safeName;
    mesh.position.set(obj.position[0], obj.position[1], obj.position[2]);
    mesh.rotation.set(obj.rotation[0], obj.rotation[1], obj.rotation[2]);
    mesh.scale.set(obj.scale[0], obj.scale[1], obj.scale[2]);
    mesh.updateMatrix();
    mesh.updateMatrixWorld(true);
    exportScene.add(mesh);

    entries.push({
      name: safeName,
      matrixWorld: mesh.matrixWorld.clone(),
      slots: entrySlots
    });
  }

  return {
    exportScene,
    entries,
    dispose() {
      for (const g of tempGeos) g.dispose();
      for (const m of tempMats) m.dispose();
      for (const t of tempTexs) t.dispose();
    }
  };
}

function buildGLTFBlob(exportScene, binary) {
  return new Promise((resolve, reject) => {
    const exporter = new GLTFExporter();
    exporter.parse(
      exportScene,
      (result) => {
        if (binary && result instanceof ArrayBuffer) {
          resolve(new Blob([result], { type: 'model/gltf-binary' }));
        } else {
          const json = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
          resolve(new Blob([json], { type: 'model/gltf+json' }));
        }
      },
      (err) => reject(err instanceof Error ? err : new Error(String(err))),
      { binary }
    );
  });
}

async function buildOBJZipBlob(entries, baseName) {
  const safeBase = sanitizeIdentifier(baseName, 'AAPimation_Szene');
  const mtlFileName = `${safeBase}.mtl`;
  const objLines = [
    '# AAPimation 3D Export (OBJ + MTL + Textures)',
    `mtllib ${mtlFileName}`,
    ''
  ];
  const mtlLines = ['# AAPimation Material Library', ''];

  const zipFiles = {};
  const textureFileByDataUrl = new Map();
  let texCounter = 1;
  const usedMatNames = new Set();

  let vOffset = 1;
  let vtOffset = 1;
  let vnOffset = 1;

  const vTmp = new THREE.Vector3();
  const nTmp = new THREE.Vector3();
  const normalMat = new THREE.Matrix3();
  const cTmp = new THREE.Color();

  for (const entry of entries) {
    objLines.push(`o ${entry.name}`);
    normalMat.getNormalMatrix(entry.matrixWorld);
    const flipped = entry.matrixWorld.determinant() < 0;

    for (const slot of entry.slots) {
      let matId = sanitizeIdentifier(slot.matName, 'Material');
      let suffix = 2;
      while (usedMatNames.has(matId)) {
        matId = `${sanitizeIdentifier(slot.matName, 'Material')}_${suffix++}`;
      }
      usedMatNames.add(matId);

      // Emit MTL entry
      cTmp.set(slot.colorHex || '#ffffff');
      mtlLines.push(`newmtl ${matId}`);
      mtlLines.push(`Ka 0.1500 0.1500 0.1500`);
      mtlLines.push(`Kd ${cTmp.r.toFixed(4)} ${cTmp.g.toFixed(4)} ${cTmp.b.toFixed(4)}`);
      mtlLines.push(`Ks 0.0500 0.0500 0.0500`);
      mtlLines.push(`Ns 16.0000`);
      if (slot.emissiveHex && slot.emissiveHex !== '#000000') {
        const em = new THREE.Color(slot.emissiveHex);
        mtlLines.push(`Ke ${(em.r * 0.35).toFixed(4)} ${(em.g * 0.35).toFixed(4)} ${(em.b * 0.35).toFixed(4)}`);
      }
      const opacity = Math.min(1, Math.max(0, Number(slot.opacity ?? 1)));
      mtlLines.push(`d ${opacity.toFixed(4)}`);
      mtlLines.push('illum 2');

      if (slot.mapDataUrl) {
        let relTexPath = textureFileByDataUrl.get(slot.mapDataUrl);
        if (!relTexPath) {
          const pngBytes = await ensurePngBytesFromDataUrl(slot.mapDataUrl);
          if (pngBytes && pngBytes.length > 0) {
            const texName = `textures/tex_${String(texCounter++).padStart(2, '0')}_${matId.slice(0, 24)}.png`;
            zipFiles[texName] = [pngBytes, { level: 0 }];
            relTexPath = texName;
            textureFileByDataUrl.set(slot.mapDataUrl, relTexPath);
          }
        }
        if (relTexPath) {
          mtlLines.push(`map_Kd ${relTexPath}`);
          if (slot.transparent || slot.alphaTest > 0.01) {
            mtlLines.push(`map_d ${relTexPath}`);
          }
        }
      }
      mtlLines.push('');

      // Emit OBJ geometry
      const pos = slot.geo.getAttribute('position');
      const norm = slot.geo.getAttribute('normal');
      const uv = slot.geo.getAttribute('uv');
      if (!pos || pos.count < 3) continue;

      objLines.push(`g ${matId}`);
      objLines.push(`usemtl ${matId}`);

      for (let i = 0; i < pos.count; i++) {
        vTmp.fromBufferAttribute(pos, i).applyMatrix4(entry.matrixWorld);
        objLines.push(`v ${vTmp.x.toFixed(5)} ${vTmp.y.toFixed(5)} ${vTmp.z.toFixed(5)}`);
      }
      for (let i = 0; i < pos.count; i++) {
        const u = uv ? uv.getX(i) : 0;
        const v = uv ? uv.getY(i) : 0;
        objLines.push(`vt ${u.toFixed(5)} ${v.toFixed(5)}`);
      }
      for (let i = 0; i < pos.count; i++) {
        if (norm) {
          nTmp.fromBufferAttribute(norm, i).applyMatrix3(normalMat).normalize();
        } else {
          nTmp.set(0, 1, 0);
        }
        objLines.push(`vn ${nTmp.x.toFixed(5)} ${nTmp.y.toFixed(5)} ${nTmp.z.toFixed(5)}`);
      }

      const triCount = Math.floor(pos.count / 3);
      for (let t = 0; t < triCount; t++) {
        const i0 = t * 3;
        const i1 = flipped ? t * 3 + 2 : t * 3 + 1;
        const i2 = flipped ? t * 3 + 1 : t * 3 + 2;
        const a = `${vOffset + i0}/${vtOffset + i0}/${vnOffset + i0}`;
        const b = `${vOffset + i1}/${vtOffset + i1}/${vnOffset + i1}`;
        const c = `${vOffset + i2}/${vtOffset + i2}/${vnOffset + i2}`;
        objLines.push(`f ${a} ${b} ${c}`);
      }

      vOffset += pos.count;
      vtOffset += pos.count;
      vnOffset += pos.count;
    }
    objLines.push('');
  }

  zipFiles[`${safeBase}.obj`] = strToU8(objLines.join('\n'));
  zipFiles[mtlFileName] = strToU8(mtlLines.join('\n'));

  const zipped = zipSync(zipFiles, { level: 6 });
  return {
    blob: new Blob([zipped], { type: 'application/zip' }),
    textureCount: textureFileByDataUrl.size
  };
}

function buildBinarySTLBlob(entries) {
  let totalTris = 0;
  for (const entry of entries) {
    for (const slot of entry.slots) {
      if (slot.isOutline) continue; // Skip inverted-hull ink shell for 3D printing/CAD
      const pos = slot.geo.getAttribute('position');
      if (pos) totalTris += Math.floor(pos.count / 3);
    }
  }

  const bufferLength = 84 + totalTris * 50;
  const arrayBuffer = new ArrayBuffer(bufferLength);
  const view = new DataView(arrayBuffer);

  // 80-byte ASCII header
  const header = 'AAPimation Binary STL Export';
  for (let i = 0; i < header.length && i < 80; i++) {
    view.setUint8(i, header.charCodeAt(i));
  }
  view.setUint32(80, totalTris, true);

  let offset = 84;
  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const cb = new THREE.Vector3();
  const ab = new THREE.Vector3();

  for (const entry of entries) {
    const flipped = entry.matrixWorld.determinant() < 0;
    for (const slot of entry.slots) {
      if (slot.isOutline) continue;
      const pos = slot.geo.getAttribute('position');
      if (!pos) continue;
      const triCount = Math.floor(pos.count / 3);
      for (let t = 0; t < triCount; t++) {
        vA.fromBufferAttribute(pos, t * 3).applyMatrix4(entry.matrixWorld);
        vB.fromBufferAttribute(pos, flipped ? t * 3 + 2 : t * 3 + 1).applyMatrix4(entry.matrixWorld);
        vC.fromBufferAttribute(pos, flipped ? t * 3 + 1 : t * 3 + 2).applyMatrix4(entry.matrixWorld);

        cb.subVectors(vC, vB);
        ab.subVectors(vA, vB);
        cb.cross(ab).normalize();

        view.setFloat32(offset, cb.x, true); offset += 4;
        view.setFloat32(offset, cb.y, true); offset += 4;
        view.setFloat32(offset, cb.z, true); offset += 4;

        view.setFloat32(offset, vA.x, true); offset += 4;
        view.setFloat32(offset, vA.y, true); offset += 4;
        view.setFloat32(offset, vA.z, true); offset += 4;

        view.setFloat32(offset, vB.x, true); offset += 4;
        view.setFloat32(offset, vB.y, true); offset += 4;
        view.setFloat32(offset, vB.z, true); offset += 4;

        view.setFloat32(offset, vC.x, true); offset += 4;
        view.setFloat32(offset, vC.y, true); offset += 4;
        view.setFloat32(offset, vC.z, true); offset += 4;

        view.setUint16(offset, 0, true); offset += 2;
      }
    }
  }

  return new Blob([arrayBuffer], { type: 'model/stl' });
}

async function buildColoredPLYBlob(entries) {
  const samplers = new Map();
  let totalVerts = 0;
  let totalFaces = 0;

  for (const entry of entries) {
    for (const slot of entry.slots) {
      const pos = slot.geo.getAttribute('position');
      if (!pos || pos.count < 3) continue;
      const triCount = Math.floor(pos.count / 3);
      totalVerts += triCount * 3;
      totalFaces += triCount;
      if (slot.mapDataUrl && !samplers.has(slot.mapDataUrl)) {
        samplers.set(slot.mapDataUrl, await createPixelSampler(slot.mapDataUrl));
      }
    }
  }

  const lines = [
    'ply',
    'format ascii 1.0',
    'comment Exported by AAPimation',
    `element vertex ${totalVerts}`,
    'property float x',
    'property float y',
    'property float z',
    'property float nx',
    'property float ny',
    'property float nz',
    'property uchar red',
    'property uchar green',
    'property uchar blue',
    `element face ${totalFaces}`,
    'property list uchar int vertex_indices',
    'end_header'
  ];

  const faceLines = [];
  const vTmp = new THREE.Vector3();
  const nTmp = new THREE.Vector3();
  const normalMat = new THREE.Matrix3();
  const baseColor = new THREE.Color();
  let vBase = 0;

  for (const entry of entries) {
    normalMat.getNormalMatrix(entry.matrixWorld);
    const flipped = entry.matrixWorld.determinant() < 0;

    for (const slot of entry.slots) {
      const pos = slot.geo.getAttribute('position');
      const norm = slot.geo.getAttribute('normal');
      const uv = slot.geo.getAttribute('uv');
      if (!pos || pos.count < 3) continue;

      const sampler = slot.mapDataUrl ? samplers.get(slot.mapDataUrl) : null;
      baseColor.set(slot.colorHex || '#ffffff');
      const br = Math.round(baseColor.r * 255);
      const bg = Math.round(baseColor.g * 255);
      const bb = Math.round(baseColor.b * 255);

      const triCount = Math.floor(pos.count / 3);
      const count = triCount * 3;

      for (let i = 0; i < count; i++) {
        vTmp.fromBufferAttribute(pos, i).applyMatrix4(entry.matrixWorld);
        if (norm) {
          nTmp.fromBufferAttribute(norm, i).applyMatrix3(normalMat).normalize();
        } else {
          nTmp.set(0, 1, 0);
        }

        let r = br;
        let g = bg;
        let b = bb;
        if (sampler && uv) {
          const [sr, sg, sb] = sampler.sample(uv.getX(i), uv.getY(i));
          r = Math.round((sr * baseColor.r));
          g = Math.round((sg * baseColor.g));
          b = Math.round((sb * baseColor.b));
        }

        lines.push(
          `${vTmp.x.toFixed(5)} ${vTmp.y.toFixed(5)} ${vTmp.z.toFixed(5)} ${nTmp.x.toFixed(4)} ${nTmp.y.toFixed(4)} ${nTmp.z.toFixed(4)} ${r} ${g} ${b}`
        );
      }

      for (let t = 0; t < triCount; t++) {
        const i0 = vBase + t * 3;
        const i1 = vBase + (flipped ? t * 3 + 2 : t * 3 + 1);
        const i2 = vBase + (flipped ? t * 3 + 1 : t * 3 + 2);
        faceLines.push(`3 ${i0} ${i1} ${i2}`);
      }

      vBase += count;
    }
  }

  return new Blob([`${lines.join('\n')}\n${faceLines.join('\n')}\n`], {
    type: 'application/octet-stream'
  });
}

/**
 * Exports scene objects in the user's configured 3D format (GLB, GLTF, OBJ+MTL+Textures ZIP, STL, or PLY).
 */
export async function exportSceneObjects(objectsToExport, baseFilename = null, fileSettings = {}, formatOverride = null) {
  const visibleObjs = (objectsToExport || []).filter((o) => o && o.visible !== false);
  if (visibleObjs.length === 0) {
    throw new Error('Keine sichtbaren Objekte zum Exportieren vorhanden.');
  }

  const fmt = getExportFormatInfo(formatOverride || fileSettings?.exportFormat || 'glb');
  const bundle = await buildExportBundle(visibleObjs, fmt.includesTextures);

  try {
    let blob;
    let textureCount = 0;

    if (fmt.id === 'glb') {
      blob = await buildGLTFBlob(bundle.exportScene, true);
    } else if (fmt.id === 'gltf') {
      blob = await buildGLTFBlob(bundle.exportScene, false);
    } else if (fmt.id === 'obj') {
      const effectiveBase = (baseFilename || fileSettings?.exportFileName || 'AAPimation_Szene')
        .replace(/\.(glb|gltf|obj|stl|ply|zip)$/i, '');
      const objRes = await buildOBJZipBlob(bundle.entries, effectiveBase);
      blob = objRes.blob;
      textureCount = objRes.textureCount;
    } else if (fmt.id === 'stl') {
      blob = buildBinarySTLBlob(bundle.entries);
    } else if (fmt.id === 'ply') {
      blob = await buildColoredPLYBlob(bundle.entries);
    } else {
      blob = await buildGLTFBlob(bundle.exportScene, true);
    }

    const overrideName = baseFilename
      ? replaceFileExtension(baseFilename, fmt.extension)
      : null;

    const saveRes = await saveBlobWithSettings(blob, {
      kind: 'export',
      fileSettings,
      overrideFileName: overrideName,
      extension: fmt.extension,
      mimeType: fmt.mimeType,
      description: fmt.description
    });

    return {
      bytes: blob.size,
      objectCount: bundle.exportScene.children.length,
      format: fmt.id,
      formatLabel: fmt.name,
      textureCount,
      filename: saveRes.filename,
      location: saveRes.location,
      cancelled: saveRes.cancelled,
      method: saveRes.method
    };
  } finally {
    bundle.dispose();
  }
}

/**
 * Exports a PNG texture directly using the configured export folder/settings.
 */
export async function exportTexturePng(dataUrl, suggestedName = 'Textur.png', fileSettings = {}) {
  const bytes = await ensurePngBytesFromDataUrl(dataUrl);
  if (!bytes || bytes.length === 0) {
    throw new Error('Keine gültige Textur zum Exportieren vorhanden.');
  }
  const blob = new Blob([bytes], { type: 'image/png' });
  const safeName = sanitizeIdentifier(
    String(suggestedName || 'Textur').replace(/\.png$/i, ''),
    'Textur'
  );
  return saveBlobWithSettings(blob, {
    kind: 'export',
    fileSettings,
    overrideFileName: `${safeName}.png`,
    extension: '.png',
    mimeType: 'image/png',
    description: 'PNG-Textur (.png)'
  });
}
