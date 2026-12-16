import * as THREE from 'three';
import { GLTFLoader } from '../../vendor/three/jsm/loaders/GLTFLoader.js';
import { FBXLoader } from '../../vendor/three/jsm/loaders/FBXLoader.js';
import { OBJLoader } from '../../vendor/three/jsm/loaders/OBJLoader.js';
import { STLLoader } from '../../vendor/three/jsm/loaders/STLLoader.js';

// Stores original raw binary buffers so each rigged actor instance gets a clean,
// independent THREE.Skeleton + SkinnedMesh hierarchy, and frees everything on dispose.
const riggedRegistry = new Map();
let riggedSeq = 1;

function nextRigAssetId() {
  riggedSeq += 1;
  return `rig_${Date.now().toString(36)}_${riggedSeq}`;
}

function rgbArrayToColor(arr) {
  if (!Array.isArray(arr) || arr.length < 3) return null;
  return new THREE.Color(
    Math.max(0, Math.min(1, Number(arr[0]) || 0)),
    Math.max(0, Math.min(1, Number(arr[1]) || 0)),
    Math.max(0, Math.min(1, Number(arr[2]) || 0))
  );
}

function isNearBlack(col) {
  return !col || (col.r < 0.03 && col.g < 0.03 && col.b < 0.03);
}

/**
 * Fixes VRM 0.x / 1.0 MToon & unlit material quirks directly on live SkinnedMesh materials
 * while keeping skeletal skinning (`skinning` / `boneTexture`) 100% intact!
 */
async function repairRiggedMaterials(root, gltf = null) {
  const vrm0Props = gltf?.parser?.json?.extensions?.VRM?.materialProperties || null;
  const matIndexMap = new Map();
  if (gltf?.parser?.associations) {
    for (const [obj, assoc] of gltf.parser.associations.entries()) {
      if (obj?.isMaterial && assoc?.materials !== undefined) {
        matIndexMap.set(obj, assoc.materials);
      }
    }
  }

  const meshes = [];
  root.traverse((c) => {
    if (c.isMesh || c.isSkinnedMesh) meshes.push(c);
  });

  for (const mesh of meshes) {
    mesh.frustumCulled = false; // SkinnedMeshes can leave rest bounding sphere when posed!
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const nextMats = [];

    for (const m of mats) {
      if (!m) {
        nextMats.push(new THREE.MeshStandardMaterial({ color: '#d9dde6', roughness: 0.85 }));
        continue;
      }

      let vrmProp = null;
      if (vrm0Props) {
        const idx = matIndexMap.get(m);
        if (idx !== undefined && vrm0Props[idx]) vrmProp = vrm0Props[idx];
        else if (m.name) vrmProp = vrm0Props.find((vp) => vp?.name === m.name) || null;
      }

      // Recover missing albedo texture from emissiveMap or VRM _MainTex
      let mainTex = m.map || m.emissiveMap || null;
      if (!mainTex && vrmProp?.textureProperties?._MainTex !== undefined && gltf?.parser) {
        try {
          const tIdx = vrmProp.textureProperties._MainTex;
          if (Number.isInteger(tIdx) && tIdx >= 0) {
            mainTex = await gltf.parser.getDependency('texture', tIdx);
          }
        } catch {
          // ignore
        }
      }
      if (mainTex) {
        mainTex.colorSpace = THREE.SRGBColorSpace;
        mainTex.wrapS = THREE.RepeatWrapping;
        mainTex.wrapT = THREE.RepeatWrapping;
        mainTex.needsUpdate = true;
      }

      let baseColor = m.color ? m.color.clone() : new THREE.Color('#ffffff');
      if (vrmProp?.vectorProperties?._Color) {
        const vCol = rgbArrayToColor(vrmProp.vectorProperties._Color);
        if (vCol && (isNearBlack(baseColor) || !mainTex)) {
          if (!isNearBlack(vCol)) baseColor = vCol;
        }
      }
      if (isNearBlack(baseColor) && m.emissive && !isNearBlack(m.emissive)) {
        baseColor = m.emissive.clone();
      }
      if (mainTex && isNearBlack(baseColor)) {
        baseColor.set('#ffffff');
      }

      let transparent = Boolean(m.transparent || (typeof m.opacity === 'number' && m.opacity < 0.99));
      let opacity = typeof m.opacity === 'number' ? Math.max(0.02, Math.min(1, m.opacity)) : 1;
      let alphaTest = typeof m.alphaTest === 'number' && m.alphaTest > 0 ? m.alphaTest : 0;
      let side = m.side ?? THREE.FrontSide;

      if (vrmProp?.floatProperties) {
        const bm = Number(vrmProp.floatProperties._BlendMode);
        if (bm === 1) {
          alphaTest = Math.max(alphaTest, Number(vrmProp.floatProperties._Cutoff ?? 0.5) || 0.5);
          transparent = false;
        } else if (bm === 2 || bm === 3) {
          transparent = true;
        }
        if (Number(vrmProp.floatProperties._CullMode) === 0) {
          side = THREE.DoubleSide;
        }
      }

      const matName = String(m.name || '');
      const looksLikeOverlay = /eyelash|eyeline|eyebrow|facebrow|highlight|blush|tear|cheek|extra|transparent|alpha|glass|lace/i.test(matName);
      if (looksLikeOverlay && mainTex && !transparent && alphaTest === 0) {
        alphaTest = 0.25;
        side = THREE.DoubleSide;
      }
      if (transparent || alphaTest > 0) {
        side = THREE.DoubleSide;
      }

      // Use MeshStandardMaterial with soft anime roughness so SkinnedMesh + dynamic scene lights work seamlessly
      const fixed = new THREE.MeshStandardMaterial({
        name: matName,
        color: baseColor,
        map: mainTex || null,
        transparent,
        opacity,
        alphaTest,
        depthWrite: !transparent,
        side,
        roughness: 0.88,
        metalness: 0.0
      });
      if (m.emissive && !isNearBlack(m.emissive)) {
        fixed.emissive = m.emissive.clone();
        fixed.emissiveIntensity = 0.22;
      }

      if (m.dispose) m.dispose();
      nextMats.push(fixed);
    }

    mesh.material = Array.isArray(mesh.material) ? nextMats : nextMats[0];
  }
}

function normalizeRootBounds(root, targetHeight = 1.75) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  if (box.isEmpty()) return;
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);
  const maxDim = Math.max(size.x, size.y, size.z, 0.001);
  const scale = maxDim > 4.5 || maxDim < 0.35 ? targetHeight / maxDim : 1.0;

  root.scale.multiplyScalar(scale);
  root.updateMatrixWorld(true);
  const box2 = new THREE.Box3().setFromObject(root);
  const center2 = new THREE.Vector3();
  box2.getCenter(center2);
  root.position.x -= center2.x;
  root.position.z -= center2.z;
  root.position.y -= box2.min.y;
  root.updateMatrixWorld(true);
}

function collectSkeletonBones(root) {
  const boneMap = new Map();
  const ordered = [];

  root.traverse((obj) => {
    if (obj.isSkinnedMesh && obj.skeleton?.bones) {
      for (const b of obj.skeleton.bones) {
        if (!boneMap.has(b.name)) {
          boneMap.set(b.name, b);
          ordered.push(b);
        }
      }
    }
  });

  if (ordered.length === 0) {
    root.traverse((obj) => {
      if (obj.isBone && !boneMap.has(obj.name)) {
        boneMap.set(obj.name, obj);
        ordered.push(obj);
      }
    });
  }

  return ordered;
}

async function parseBufferToScene(buffer, ext) {
  let root = null;
  let gltf = null;

  if (ext === 'glb' || ext === 'vrm' || ext === 'gltf') {
    const loader = new GLTFLoader();
    const input = ext === 'gltf' ? new TextDecoder().decode(buffer) : buffer;
    gltf = await new Promise((resolve, reject) => {
      loader.parse(input, '', resolve, reject);
    });
    root = gltf.scene || gltf.scenes?.[0];
  } else if (ext === 'fbx') {
    const loader = new FBXLoader();
    root = loader.parse(buffer, '');
  } else if (ext === 'obj') {
    const loader = new OBJLoader();
    root = loader.parse(new TextDecoder().decode(buffer));
  } else if (ext === 'stl') {
    const loader = new STLLoader();
    const geo = loader.parse(buffer);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({ color: '#d9dde6', roughness: 0.82 })
    );
    root = new THREE.Group();
    root.add(mesh);
  } else {
    throw new Error(`Nicht unterstütztes 3D-Format: .${ext}`);
  }

  if (!root) {
    throw new Error('Keine 3D-Szene in der Datei gefunden');
  }

  await repairRiggedMaterials(root, gltf);
  const wrapper = new THREE.Group();
  wrapper.add(root);
  normalizeRootBounds(wrapper, 1.75);

  const bones = collectSkeletonBones(wrapper);
  const boneInfos = bones.map((b, idx) => {
    if (!b.name) b.name = `Bone_${idx}`;
    return {
      name: b.name,
      parentName: b.parent?.isBone ? b.parent.name : null,
      restQuat: [
        Number(b.quaternion.x.toFixed(5)),
        Number(b.quaternion.y.toFixed(5)),
        Number(b.quaternion.z.toFixed(5)),
        Number(b.quaternion.w.toFixed(5))
      ]
    };
  });

  // Dispose temporary scene cleanly if caller only wanted metadata, or return live instance
  return { root: wrapper, bones, boneInfos };
}

/**
 * Registers a 3D file (.vrm, .glb, .gltf, .fbx, .obj, .stl) in the Rigged Registry
 * and inspects its full Bone hierarchy so Animation Mode can pose and animate it.
 */
export async function loadRiggedActorFile(file) {
  const fileName = file.name || 'Charakter.vrm';
  const ext = fileName.split('.').pop().toLowerCase();
  const baseName = fileName.replace(/\.[^.]+$/, '') || 'Charakter';
  const buffer = await file.arrayBuffer();

  // Parse once to validate & extract bone names + rest pose
  const parsed = await parseBufferToScene(buffer.slice(0), ext);
  const assetId = nextRigAssetId();

  // Dispose preview parse geometry/materials immediately (re-instantiated cleanly in AnimViewport3D)
  disposeObject3DTree(parsed.root);

  const meta = {
    assetId,
    name: baseName,
    fileName,
    format: ext.toUpperCase(),
    ext,
    buffer,
    boneInfos: parsed.boneInfos,
    hasBones: parsed.boneInfos.length > 0
  };
  riggedRegistry.set(assetId, meta);
  return {
    assetId,
    name: baseName,
    fileName,
    format: meta.format,
    boneInfos: parsed.boneInfos,
    hasBones: meta.hasBones
  };
}

export function getRiggedAssetMeta(assetId) {
  return riggedRegistry.get(assetId) || null;
}

/**
 * Instantiates an independent rigged Three.js Object3D + bone lookup map for AnimViewport3D.
 */
export async function instantiateRiggedActor(assetId) {
  const entry = riggedRegistry.get(assetId);
  if (!entry) return null;
  const parsed = await parseBufferToScene(entry.buffer.slice(0), entry.ext);
  const boneByName = new Map();
  for (const b of parsed.bones) {
    boneByName.set(b.name, b);
  }
  return {
    root: parsed.root,
    bones: parsed.bones,
    boneByName,
    boneInfos: parsed.boneInfos
  };
}

export function disposeObject3DTree(root) {
  if (!root) return;
  root.traverse((obj) => {
    if (obj.geometry) obj.geometry.dispose();
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m.map) m.map.dispose();
        if (m.emissiveMap) m.emissiveMap.dispose();
        if (m.alphaMap) m.alphaMap.dispose();
        if (m.dispose) m.dispose();
      }
    }
  });
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode.apply(null, slice);
  }
  return btoa(binary);
}

function base64ToArrayBuffer(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

/**
 * Serializes referenced rigged assets (VRM/GLB/FBX/OBJ/STL) into JSON-safe Base64 entries.
 */
export function serializeRiggedAssetsForIds(assetIds) {
  const serialized = {};
  for (const id of assetIds || []) {
    if (!id || serialized[id]) continue;
    const entry = riggedRegistry.get(id);
    if (!entry || !entry.buffer) continue;
    serialized[id] = {
      assetId: entry.assetId,
      name: entry.name,
      fileName: entry.fileName,
      format: entry.format,
      ext: entry.ext,
      boneInfos: entry.boneInfos || [],
      hasBones: Boolean(entry.hasBones),
      bufferBase64: arrayBufferToBase64(entry.buffer)
    };
  }
  return serialized;
}

/**
 * Restores serialized rigged assets into the in-memory riggedRegistry on project load.
 */
export function deserializeRiggedAssets(serializedMap) {
  if (!serializedMap || typeof serializedMap !== 'object') return;
  for (const [id, entry] of Object.entries(serializedMap)) {
    if (!entry || typeof entry.bufferBase64 !== 'string' || !entry.bufferBase64) continue;
    try {
      const buffer = base64ToArrayBuffer(entry.bufferBase64);
      riggedRegistry.set(id, {
        assetId: entry.assetId || id,
        name: entry.name || 'Charakter',
        fileName: entry.fileName || 'Charakter.glb',
        format: entry.format || (entry.ext || 'GLB').toUpperCase(),
        ext: entry.ext || 'glb',
        buffer,
        boneInfos: Array.isArray(entry.boneInfos) ? entry.boneInfos : [],
        hasBones: Boolean(entry.hasBones)
      });
    } catch {
      // skip corrupted entry
    }
  }
}

export function disposeAllRiggedAssets() {
  riggedRegistry.clear();
}
