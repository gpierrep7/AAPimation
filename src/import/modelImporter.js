import * as THREE from 'three';
import { GLTFLoader } from '../../vendor/three/jsm/loaders/GLTFLoader.js';
import { OBJLoader } from '../../vendor/three/jsm/loaders/OBJLoader.js';
import { FBXLoader } from '../../vendor/three/jsm/loaders/FBXLoader.js';
import { STLLoader } from '../../vendor/three/jsm/loaders/STLLoader.js';
import { normalizeGeometry, mergeParts, computeSmoothNormals } from '../geometry/modifiers.js';
import { ensureCleanUVs } from '../geometry/uvAtlas.js';
import { registerAsset } from './assetRegistry.js';

const MAX_IMPORT_TEX_DIM = 2048;

/**
 * Extracts a texture image (HTMLImageElement, ImageBitmap, HTMLCanvasElement, OffscreenCanvas,
 * or DataTexture pixel buffer) into a crisp PNG Data URL, optionally compositing an alphaMap.
 */
function textureImageToDataUrl(image, alphaImage = null) {
  if (!image) return null;
  try {
    const w = image.width || image.naturalWidth || image.videoWidth || 0;
    const h = image.height || image.naturalHeight || image.videoHeight || 0;
    if (!w || !h) return null;

    const scale = Math.min(1, MAX_IMPORT_TEX_DIM / Math.max(w, h));
    const cw = Math.max(1, Math.round(w * scale));
    const ch = Math.max(1, Math.round(h * scale));

    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d', { willReadFrequently: Boolean(alphaImage) });
    ctx.clearRect(0, 0, cw, ch);

    if (image.data && (image.data instanceof Uint8Array || image.data instanceof Uint8ClampedArray)) {
      const tmp = document.createElement('canvas');
      tmp.width = w;
      tmp.height = h;
      const tCtx = tmp.getContext('2d');
      const rgba = new Uint8ClampedArray(w * h * 4);
      const stride = Math.max(1, Math.floor(image.data.length / (w * h)));
      for (let i = 0, j = 0; i < w * h * 4; i += 4, j += stride) {
        rgba[i] = image.data[j] ?? 255;
        rgba[i + 1] = stride >= 2 ? (image.data[j + 1] ?? 255) : rgba[i];
        rgba[i + 2] = stride >= 3 ? (image.data[j + 2] ?? 255) : rgba[i];
        rgba[i + 3] = stride >= 4 ? (image.data[j + 3] ?? 255) : 255;
      }
      tCtx.putImageData(new ImageData(rgba, w, h), 0, 0);
      ctx.drawImage(tmp, 0, 0, cw, ch);
    } else {
      ctx.drawImage(image, 0, 0, cw, ch);
    }

    // Composite separate alphaMap into the PNG alpha channel if present
    if (alphaImage) {
      try {
        const ac = document.createElement('canvas');
        ac.width = cw;
        ac.height = ch;
        const actx = ac.getContext('2d', { willReadFrequently: true });
        actx.drawImage(alphaImage, 0, 0, cw, ch);
        const baseData = ctx.getImageData(0, 0, cw, ch);
        const alphaData = actx.getImageData(0, 0, cw, ch);
        const bd = baseData.data;
        const ad = alphaData.data;
        for (let i = 0; i < bd.length; i += 4) {
          const lum = ad[i]; // grayscale green/red channel
          bd[i + 3] = Math.round((bd[i + 3] * lum) / 255);
        }
        ctx.putImageData(baseData, 0, 0);
      } catch {
        // Ignore alphaMap errors
      }
    }

    return canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}

function rgbArrayToHex(arr) {
  if (!Array.isArray(arr) || arr.length < 3) return null;
  const r = Math.max(0, Math.min(1, Number(arr[0]) || 0));
  const g = Math.max(0, Math.min(1, Number(arr[1]) || 0));
  const b = Math.max(0, Math.min(1, Number(arr[2]) || 0));
  return '#' + new THREE.Color(r, g, b).getHexString();
}

function isNearBlackHex(hex) {
  if (!hex) return true;
  const c = new THREE.Color(hex);
  return c.r < 0.03 && c.g < 0.03 && c.b < 0.03;
}

/**
 * Extracts rich material metadata from a Three.js Material (including VRM 0.x / 1.0 MToon,
 * KHR_materials_unlit, transparent/alphaTest overlays, emissive fallbacks, and DoubleSide).
 */
async function extractMaterialInfo(mat, gltfMeta = null, imageCache = null) {
  const m = Array.isArray(mat) ? mat[0] : mat;
  if (!m) {
    return {
      matName: 'Material',
      color: '#d9dde6',
      mapDataUrl: null,
      transparent: false,
      opacity: 1,
      alphaTest: 0,
      doubleSide: false,
      emissive: null,
      tintWithColor: false,
      isOverlay: false,
      needsFlipV: false
    };
  }

  let color = '#ffffff';
  if (m.color && typeof m.color.getHexString === 'function') {
    color = '#' + m.color.getHexString();
  }

  // Prefer main albedo map, fall back to emissiveMap if albedo is missing
  let primaryMap = m.map || null;
  if (!primaryMap && m.emissiveMap) {
    primaryMap = m.emissiveMap;
  }

  // Check VRM 0.x / 1.0 extension metadata for accurate MToon colors, textures & blend modes
  let vrmMatProp = null;
  if (gltfMeta?.vrm0MaterialProps && gltfMeta.vrm0MaterialProps.length > 0) {
    const matIdx = gltfMeta.materialIndexMap?.get(m);
    if (matIdx !== undefined && gltfMeta.vrm0MaterialProps[matIdx]) {
      vrmMatProp = gltfMeta.vrm0MaterialProps[matIdx];
    } else if (m.name) {
      vrmMatProp = gltfMeta.vrm0MaterialProps.find((vp) => vp?.name === m.name) || null;
    }
  }

  // If primaryMap is missing, check VRM 0.x _MainTex via gltf parser
  if (!primaryMap && vrmMatProp?.textureProperties?._MainTex !== undefined && gltfMeta?.parser) {
    try {
      const texIdx = vrmMatProp.textureProperties._MainTex;
      if (Number.isInteger(texIdx) && texIdx >= 0) {
        const loadedTex = await gltfMeta.parser.getDependency('texture', texIdx);
        if (loadedTex?.image) primaryMap = loadedTex;
      }
    } catch {
      // ignore VRM fallback texture error
    }
  }

  // Deduplicate expensive canvas PNG encoding across shared textures
  let mapDataUrl = null;
  const imgSource = primaryMap?.image || primaryMap?.source?.data || null;
  const alphaSource = m.alphaMap?.image || m.alphaMap?.source?.data || null;
  if (imgSource) {
    if (imageCache && !alphaSource && imageCache.has(imgSource)) {
      mapDataUrl = imageCache.get(imgSource);
    } else {
      mapDataUrl = textureImageToDataUrl(imgSource, alphaSource);
      if (imageCache && !alphaSource && mapDataUrl) {
        imageCache.set(imgSource, mapDataUrl);
      }
    }
  }

  // Recover color from VRM 0.x _Color or emissive if baseColor was left black by an unlit/MToon exporter
  if (vrmMatProp?.vectorProperties?._Color) {
    const vrmHex = rgbArrayToHex(vrmMatProp.vectorProperties._Color);
    if (vrmHex && (isNearBlackHex(color) || !mapDataUrl)) {
      if (!isNearBlackHex(vrmHex)) color = vrmHex;
    }
  }

  let emissiveHex = null;
  if (m.emissive && typeof m.emissive.getHexString === 'function') {
    const emHex = '#' + m.emissive.getHexString();
    if (!isNearBlackHex(emHex)) {
      emissiveHex = emHex;
      if (isNearBlackHex(color)) {
        color = emHex;
      }
    }
  }

  // If a textured part still has pure black multiplier (common shader export quirk), lift to white so texture shows!
  if (mapDataUrl && isNearBlackHex(color)) {
    color = '#ffffff';
  }

  // Transparency, alpha cutout & culling
  let transparent = Boolean(m.transparent || (typeof m.opacity === 'number' && m.opacity < 0.99));
  let opacity = typeof m.opacity === 'number' ? Math.max(0.02, Math.min(1, m.opacity)) : 1;
  let alphaTest = typeof m.alphaTest === 'number' && m.alphaTest > 0 ? m.alphaTest : 0;
  let doubleSide = m.side === THREE.DoubleSide;

  // VRM 0.x MToon blend mode / cutoff / cull mode hints
  if (vrmMatProp?.floatProperties) {
    const fp = vrmMatProp.floatProperties;
    // _BlendMode: 0=Opaque, 1=Cutout, 2=Transparent, 3=TransparentWithZWrite
    const blendMode = Number(fp._BlendMode);
    if (blendMode === 1) {
      alphaTest = Math.max(alphaTest, Number(fp._Cutoff ?? 0.5) || 0.5);
      transparent = false;
    } else if (blendMode === 2 || blendMode === 3) {
      transparent = true;
    }
    // _CullMode: 0=Off (DoubleSide), 1=Front, 2=Back
    if (Number(fp._CullMode) === 0) {
      doubleSide = true;
    }
  }

  // VRM face/eye/hair overlay heuristics: transparent layers with textures need alphaTest or blend + DoubleSide
  const matName = String(m.name || '');
  const looksLikeOverlay = /eyelash|eyeline|eyebrow|facebrow|highlight|blush|tear|cheek|extra|transparent|alpha|glass|lace/i.test(matName);
  if (looksLikeOverlay && mapDataUrl && !transparent && alphaTest === 0) {
    alphaTest = 0.25;
    doubleSide = true;
  }

  // If alphaTest is active on a cutout texture, prefer crisp alphaTest without blend sorting glitches
  if (alphaTest > 0 && !looksLikeOverlay && opacity >= 0.99) {
    transparent = false;
  }
  if (transparent || alphaTest > 0) {
    doubleSide = true;
  }

  const isOverlay = Boolean(transparent || alphaTest > 0 || looksLikeOverlay);
  const needsFlipV = Boolean(primaryMap && primaryMap.flipY === false);

  return {
    matName: matName || 'Material',
    color,
    mapDataUrl,
    transparent,
    opacity,
    alphaTest,
    doubleSide,
    emissive: emissiveHex,
    tintWithColor: Boolean(mapDataUrl && color.toLowerCase() !== '#ffffff'),
    isOverlay,
    needsFlipV
  };
}

/**
 * Splits a BufferGeometry by its `groups` when a mesh uses an array of materials,
 * preserving smooth normals and UVs cleanly.
 */
function splitGeometryByMaterialGroups(geometry, materials) {
  const groups = geometry.groups;
  if (!Array.isArray(materials) || materials.length <= 1 || !groups || groups.length === 0) {
    const clean = normalizeGeometry(geometry);
    return clean ? [{ geo: clean, mat: Array.isArray(materials) ? materials[0] : materials }] : [];
  }

  // Normalize into clean Float32 non-indexed position/normal/uv before slicing by groups
  const nonIndexed = normalizeGeometry(geometry);
  if (!nonIndexed) return [];

  const posAttr = nonIndexed.attributes.position;
  const normAttr = nonIndexed.attributes.normal;
  const uvAttr = nonIndexed.attributes.uv;
  const totalCount = posAttr.count;

  const slices = [];
  for (const g of groups) {
    const start = Math.max(0, g.start || 0);
    const count = Math.min(totalCount - start, g.count || 0);
    if (count < 3) continue;

    const sub = new THREE.BufferGeometry();
    sub.morphAttributes = {};
    sub.morphTargetsRelative = false;
    sub.setAttribute(
      'position',
      new THREE.BufferAttribute(posAttr.array.slice(start * 3, (start + count) * 3), 3)
    );
    if (normAttr) {
      sub.setAttribute(
        'normal',
        new THREE.BufferAttribute(normAttr.array.slice(start * 3, (start + count) * 3), 3)
      );
    }
    if (uvAttr) {
      sub.setAttribute(
        'uv',
        new THREE.BufferAttribute(uvAttr.array.slice(start * 2, (start + count) * 2), 2)
      );
    }

    const mat = materials[g.materialIndex] || materials[0];
    slices.push({ geo: sub, mat });
  }

  nonIndexed.dispose();
  if (slices.length === 0) {
    const clean = normalizeGeometry(geometry);
    return clean ? [{ geo: clean, mat: materials[0] }] : [];
  }
  return slices;
}

/**
 * Reverses triangle winding on a non-indexed BufferGeometry (needed when world matrix has negative scale determinant).
 */
function flipTriangleWinding(geo) {
  const attrs = ['position', 'normal', 'uv'];
  const count = geo.attributes.position.count;
  for (const name of attrs) {
    const attr = geo.attributes[name];
    if (!attr) continue;
    const itemSize = attr.itemSize;
    const arr = attr.array;
    for (let i = 0; i + 2 < count; i += 3) {
      const b1 = (i + 1) * itemSize;
      const b2 = (i + 2) * itemSize;
      for (let k = 0; k < itemSize; k++) {
        const tmp = arr[b1 + k];
        arr[b1 + k] = arr[b2 + k];
        arr[b2 + k] = tmp;
      }
    }
    attr.needsUpdate = true;
  }
}

/**
 * Flips UV V-coordinates (v -> 1 - v) so glTF/VRM top-left textures align with Three.js & Paint canvas UVs.
 */
function flipUvV(geo) {
  const uv = geo.attributes.uv;
  if (!uv) return;
  for (let i = 0; i < uv.count; i++) {
    uv.setY(i, 1.0 - uv.getY(i));
  }
  uv.needsUpdate = true;
}

function parseGltfOrVrm(buffer, isTextJson = false) {
  return new Promise((resolve, reject) => {
    const loader = new GLTFLoader();
    const input = isTextJson ? new TextDecoder().decode(buffer) : buffer;
    loader.parse(
      input,
      '',
      (gltf) => resolve(gltf),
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
  let gltfMeta = null;
  const isGltfLike = ext === 'vrm' || ext === 'glb' || ext === 'gltf';

  if (ext === 'vrm' || ext === 'glb') {
    const gltf = await parseGltfOrVrm(buffer, false);
    rootObj = gltf.scene || gltf.scenes?.[0];
    const materialIndexMap = new Map();
    if (gltf.parser?.associations) {
      for (const [obj, assoc] of gltf.parser.associations.entries()) {
        if (assoc && typeof assoc.materials === 'number') {
          materialIndexMap.set(obj, assoc.materials);
        }
      }
    }
    gltfMeta = {
      parser: gltf.parser || null,
      json: gltf.parser?.json || null,
      vrm0MaterialProps: gltf.parser?.json?.extensions?.VRM?.materialProperties || null,
      materialIndexMap
    };
  } else if (ext === 'gltf') {
    const gltf = await parseGltfOrVrm(buffer, true);
    rootObj = gltf.scene || gltf.scenes?.[0];
    gltfMeta = {
      parser: gltf.parser || null,
      json: gltf.parser?.json || null,
      vrm0MaterialProps: gltf.parser?.json?.extensions?.VRM?.materialProperties || null,
      materialIndexMap: new Map()
    };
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

  const meshNodes = [];
  rootObj.traverse((child) => {
    if (!child.isMesh || !child.geometry?.attributes?.position) return;
    if (child.geometry.attributes.position.count === 0) return;
    meshNodes.push(child);
  });

  if (meshNodes.length === 0) {
    throw new Error('Keine Geometrie-Meshes in dieser Datei gefunden.');
  }

  const rawParts = [];
  let anyOriginalUv = false;
  const imageCache = new Map();

  for (const child of meshNodes) {
    const worldDet = child.matrixWorld.determinant();
    const isMirrored = worldDet < 0;
    const slices = splitGeometryByMaterialGroups(child.geometry, child.material);

    for (let sIdx = 0; sIdx < slices.length; sIdx++) {
      const { geo: sliceGeo, mat } = slices[sIdx];
      const hadOriginalNormals = Boolean(sliceGeo.attributes.normal);

      // Compute smooth normals BEFORE toNonIndexed if missing (STL / raw OBJ)
      if (!hadOriginalNormals && sliceGeo.index) {
        sliceGeo.computeVertexNormals();
      }

      const hasUv = Boolean(
        sliceGeo.attributes.uv && sliceGeo.attributes.uv.count === sliceGeo.attributes.position.count
      );
      if (hasUv) anyOriginalUv = true;

      // Apply world transform (correctly transforms positions AND normals via normalMatrix)
      sliceGeo.applyMatrix4(child.matrixWorld);

      const norm = normalizeGeometry(sliceGeo);
      sliceGeo.dispose();
      if (!norm || norm.attributes.position.count === 0) continue;

      if (isMirrored) {
        flipTriangleWinding(norm);
      }

      // If still missing original normals (non-indexed STL/OBJ), compute smooth welded normals
      if (!hadOriginalNormals) {
        computeSmoothNormals(norm, 55);
      }

      const matInfo = await extractMaterialInfo(mat, gltfMeta, imageCache);

      // Flip V coordinate for glTF / GLB / VRM textures (glTF origin is top-left, Three.js/Paint is bottom-left)
      if (hasUv && (isGltfLike || matInfo.needsFlipV)) {
        flipUvV(norm);
      }

      const partLabel =
        matInfo.matName && matInfo.matName !== 'Material'
          ? matInfo.matName
          : child.name || `Teil_${rawParts.length + 1}`;

      rawParts.push({
        name: partLabel,
        geo: norm,
        color: matInfo.color,
        mapDataUrl: matInfo.mapDataUrl,
        transparent: matInfo.transparent,
        opacity: matInfo.opacity,
        alphaTest: matInfo.alphaTest,
        doubleSide: matInfo.doubleSide,
        emissive: matInfo.emissive,
        tintWithColor: matInfo.tintWithColor,
        isOverlay: matInfo.isOverlay,
        hasOriginalUv: hasUv
      });
    }
  }

  if (rawParts.length === 0) {
    throw new Error('Keine gültige Geometrie in dieser Datei gefunden.');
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
    // applyMatrix4 preserves smooth vertex normals cleanly — DO NOT call computeVertexNormals() on non-indexed mesh!
    p.geo.applyMatrix4(xform);
    if (!p.hasOriginalUv) {
      ensureCleanUVs(p.geo, true);
    }
    p.geo.computeBoundingBox();
    p.geo.computeBoundingSphere();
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
