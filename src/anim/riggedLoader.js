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

const PRESET_VRM_NAMES = {
  a: ['a', 'aa'],
  e: ['e', 'ee'],
  i: ['i', 'ih'],
  o: ['o', 'oh'],
  u: ['u', 'ou'],
  smile: ['joy', 'happy', 'smile', 'fun'],
  blink: ['blink', 'eye_close', 'close'],
  sad: ['sorrow', 'sad'],
  angry: ['angry', 'anger'],
  surprised: ['surprised', 'surprise', 'shock']
};

const PRESET_REGEX_FALLBACKS = {
  a: [
    /(^|[_\-.\s])(fcl_mth_a|mth_a|mouth_a|viseme_aa|viseme_a|vrc\.v_aa|aa|a)($|[_\-.\s])/i,
    /^あ$/
  ],
  e: [
    /(^|[_\-.\s])(fcl_mth_e|mth_e|mouth_e|viseme_e|viseme_ee|vrc\.v_e|ee|e)($|[_\-.\s])/i,
    /^え$/
  ],
  i: [
    /(^|[_\-.\s])(fcl_mth_i|mth_i|mouth_i|viseme_i|viseme_ih|vrc\.v_ih|ih|i)($|[_\-.\s])/i,
    /^い$/
  ],
  o: [
    /(^|[_\-.\s])(fcl_mth_o|mth_o|mouth_o|viseme_o|viseme_oh|vrc\.v_oh|oh|o)($|[_\-.\s])/i,
    /^お$/
  ],
  u: [
    /(^|[_\-.\s])(fcl_mth_u|mth_u|mouth_u|viseme_u|viseme_ou|vrc\.v_ou|ou|u)($|[_\-.\s])/i,
    /^う$/
  ],
  smile: [
    /(^|[_\-.\s])(fcl_all_joy|fcl_all_fun|joy|happy|smile|mouth_smile|mouthsmile|laugh|cheerful)($|[_\-.\s])/i,
    /(fcl_all_joy|fcl_mth_joy|fcl_mth_fun|smile|happy|joy)/i,
    /(笑い|にっこり|笑顔|微笑)/
  ],
  blink: [
    /(^|[_\-.\s])(fcl_eye_close|eye_close|blink|blink_both|eyeblink|eyes_closed|close_eyes)($|[_\-.\s])/i,
    /(fcl_eye_close$|eye_close|eyeblink)/i,
    /(まばたき|ウィンク両|両目閉じ)/
  ],
  sad: [
    /(^|[_\-.\s])(fcl_all_sorrow|sorrow|sad|sadness|cry|frown)($|[_\-.\s])/i,
    /(fcl_all_sorrow|sorrow|sad)/i,
    /(悲しい|悲しみ|困る)/
  ],
  angry: [
    /(^|[_\-.\s])(fcl_all_angry|angry|anger|mad|furious)($|[_\-.\s])/i,
    /(fcl_all_angry|angry|anger)/i,
    /(怒り|怒る)/
  ],
  surprised: [
    /(^|[_\-.\s])(fcl_all_surprised|surprised|surprise|shock|shocked|amazed)($|[_\-.\s])/i,
    /(fcl_all_surprised|surpris|shock)/i,
    /(驚き|びっくり)/
  ]
};

function cleanPartLabel(mesh, idx) {
  let raw = String(mesh.name || '').trim();
  if (!raw || /^mesh(_\d+)?$/i.test(raw) || /^primitive(_\d+)?$/i.test(raw)) {
    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    const matName = String(mat?.name || '').trim();
    if (matName) raw = matName;
    else if (mesh.parent?.name && !/^scene|root|armature$/i.test(mesh.parent.name)) {
      raw = mesh.parent.name;
    }
  }
  if (!raw) raw = `Mesh ${idx + 1}`;
  return raw;
}

function extractMeshCatalog(wrapper, gltf = null) {
  const parts = [];
  const meshByPartKey = new Map();
  const allMeshes = [];
  const meshesByGltfMeshIdx = new Map();
  const meshesByGltfNodeIdx = new Map();
  const associations = gltf?.parser?.associations || null;

  const pushMapArr = (map, key, val) => {
    if (key === undefined || key === null) return;
    let arr = map.get(key);
    if (!arr) {
      arr = [];
      map.set(key, arr);
    }
    if (!arr.includes(val)) arr.push(val);
  };

  let partIdx = 0;
  wrapper.traverse((obj) => {
    if (!obj.isMesh && !obj.isSkinnedMesh) return;
    const partKey = `part_${partIdx}`;
    const label = cleanPartLabel(obj, partIdx);
    partIdx += 1;

    obj.userData._aapPartKey = partKey;
    parts.push({ key: partKey, label });
    meshByPartKey.set(partKey, obj);
    allMeshes.push(obj);

    if (associations) {
      const assoc = associations.get(obj);
      const parentAssoc = obj.parent ? associations.get(obj.parent) : null;
      const meshIdx = assoc?.meshes ?? parentAssoc?.meshes;
      const nodeIdx = assoc?.nodes ?? parentAssoc?.nodes;
      if (meshIdx !== undefined) pushMapArr(meshesByGltfMeshIdx, meshIdx, obj);
      if (nodeIdx !== undefined) pushMapArr(meshesByGltfNodeIdx, nodeIdx, obj);
    }
  });

  // Also map glTF node indices that point to Groups containing multiple primitive meshes
  if (associations) {
    for (const [nodeObj, assoc] of associations.entries()) {
      if (assoc?.nodes === undefined || !nodeObj?.traverse) continue;
      nodeObj.traverse((child) => {
        if (child.isMesh || child.isSkinnedMesh) {
          pushMapArr(meshesByGltfNodeIdx, assoc.nodes, child);
        }
      });
    }
  }

  const morphs = [];
  const seenKeys = new Set();

  // 1. VRM 0.x blendShapeMaster.blendShapeGroups
  const vrm0Groups = gltf?.parser?.json?.extensions?.VRM?.blendShapeMaster?.blendShapeGroups;
  if (Array.isArray(vrm0Groups)) {
    vrm0Groups.forEach((grp, gIdx) => {
      if (!grp || !Array.isArray(grp.binds) || grp.binds.length === 0) return;
      const presetLower = String(grp.presetName || '').trim().toLowerCase();
      const rawName = String(grp.name || grp.presetName || `VRM_${gIdx}`).trim();
      const bindings = [];
      for (const b of grp.binds) {
        const targetMeshes = meshesByGltfMeshIdx.get(b.mesh) || (allMeshes[b.mesh] ? [allMeshes[b.mesh]] : []);
        const w = Math.max(0, Math.min(1, Number(b.weight ?? 100) / 100));
        const mIdx = Number(b.index);
        if (!Number.isInteger(mIdx) || mIdx < 0 || w <= 0) continue;
        for (const tm of targetMeshes) {
          if (tm.morphTargetInfluences && mIdx < tm.morphTargetInfluences.length) {
            bindings.push({ partKey: tm.userData._aapPartKey, morphIndex: mIdx, weight: w });
          }
        }
      }
      if (bindings.length === 0) return;
      let key = `vrm:${presetLower && presetLower !== 'unknown' ? presetLower : rawName}`;
      if (seenKeys.has(key)) key = `${key}_${gIdx}`;
      seenKeys.add(key);
      morphs.push({
        key,
        label: rawName,
        kind: 'vrm',
        vrmPreset: presetLower && presetLower !== 'unknown' ? presetLower : null,
        bindings
      });
    });
  }

  // 2. VRM 1.0 VRMC_vrm.expressions (preset + custom)
  const vrm1Expr = gltf?.parser?.json?.extensions?.VRMC_vrm?.expressions;
  if (vrm1Expr && typeof vrm1Expr === 'object') {
    const collectVrm1 = (mapObj, isPreset) => {
      if (!mapObj || typeof mapObj !== 'object') return;
      for (const [exprName, def] of Object.entries(mapObj)) {
        if (!def || !Array.isArray(def.morphTargetBinds) || def.morphTargetBinds.length === 0) continue;
        const bindings = [];
        for (const b of def.morphTargetBinds) {
          const targetMeshes = meshesByGltfNodeIdx.get(b.node) || [];
          const w = Math.max(0, Math.min(1, Number(b.weight ?? 1)));
          const mIdx = Number(b.index);
          if (!Number.isInteger(mIdx) || mIdx < 0 || w <= 0) continue;
          for (const tm of targetMeshes) {
            if (tm.morphTargetInfluences && mIdx < tm.morphTargetInfluences.length) {
              bindings.push({ partKey: tm.userData._aapPartKey, morphIndex: mIdx, weight: w });
            }
          }
        }
        if (bindings.length === 0) continue;
        const lower = String(exprName).trim().toLowerCase();
        let key = `vrm1:${lower}`;
        if (seenKeys.has(key)) key = `${key}_c`;
        seenKeys.add(key);
        morphs.push({
          key,
          label: exprName,
          kind: 'vrm',
          vrmPreset: isPreset ? lower : null,
          bindings
        });
      }
    };
    collectVrm1(vrm1Expr.preset, true);
    collectVrm1(vrm1Expr.custom, false);
  }

  // 3. All direct Three.js morphTargetDictionary entries across all meshes (GLB / GLTF / FBX / VRM)
  const rawByName = new Map();
  for (const mesh of allMeshes) {
    const dict = mesh.morphTargetDictionary;
    const infl = mesh.morphTargetInfluences;
    if (!dict || !infl) continue;
    const partKey = mesh.userData._aapPartKey;
    for (const [mName, mIdx] of Object.entries(dict)) {
      if (!Number.isInteger(mIdx) || mIdx < 0 || mIdx >= infl.length) continue;
      let entry = rawByName.get(mName);
      if (!entry) {
        entry = {
          key: `morph:${mName}`,
          label: mName,
          kind: 'morph',
          vrmPreset: null,
          bindings: []
        };
        rawByName.set(mName, entry);
      }
      entry.bindings.push({ partKey, morphIndex: mIdx, weight: 1 });
    }
  }
  for (const entry of rawByName.values()) {
    if (!seenKeys.has(entry.key)) {
      seenKeys.add(entry.key);
      morphs.push(entry);
    }
  }

  // 4. Resolve standard preset IDs (a, e, i, o, u, smile, blink, sad, angry, surprised)
  const presetMap = {};
  const vrmMorphs = morphs.filter((m) => m.kind === 'vrm');
  const rawMorphs = morphs.filter((m) => m.kind === 'morph');

  for (const [presetId, vrmNames] of Object.entries(PRESET_VRM_NAMES)) {
    let found = null;
    // Priority 1: Exact VRM presetName match
    for (const vn of vrmNames) {
      found = vrmMorphs.find((m) => m.vrmPreset === vn);
      if (found) break;
    }
    // Priority 2: VRM group label exact or regex match
    if (!found) {
      for (const vn of vrmNames) {
        found = vrmMorphs.find((m) => m.label.toLowerCase() === vn);
        if (found) break;
      }
    }
    if (!found) {
      const regexes = PRESET_REGEX_FALLBACKS[presetId] || [];
      for (const rx of regexes) {
        found = vrmMorphs.find((m) => rx.test(m.label));
        if (found) break;
      }
    }
    // Priority 3: Raw morphTargetDictionary name regex match
    if (!found) {
      const regexes = PRESET_REGEX_FALLBACKS[presetId] || [];
      for (const rx of regexes) {
        found = rawMorphs.find((m) => rx.test(m.label));
        if (found) break;
      }
    }
    presetMap[presetId] = found ? found.key : null;
  }

  return {
    meshByPartKey,
    meshCatalog: {
      hasMesh: parts.length > 0,
      parts,
      morphs,
      presetMap
    }
  };
}

/**
 * Applies evaluated morph weights and hidden sub-mesh part visibility directly to live Three.js meshes.
 * Zero per-frame heap allocations on the hot path when no hidden parts change.
 */
export function applyActorMorphsAndVisibility(meshByPartKey, meshCatalog, morphWeights, hiddenMeshParts) {
  if (!meshByPartKey || meshByPartKey.size === 0) return;

  // 1. Reset morphTargetInfluences to 0 on all morph-capable meshes
  for (const mesh of meshByPartKey.values()) {
    if (mesh.morphTargetInfluences && mesh.morphTargetInfluences.length > 0) {
      mesh.morphTargetInfluences.fill(0);
    }
  }

  // 2. Apply active morph weights using meshCatalog bindings (supports VRM multi-bind + direct morphs)
  if (morphWeights && typeof morphWeights === 'object') {
    const morphList = meshCatalog?.morphs || [];
    for (const [mKey, rawVal] of Object.entries(morphWeights)) {
      const val = Math.max(0, Math.min(1, Number(rawVal) || 0));
      if (val <= 0.0005) continue;
      const def = morphList.find((m) => m.key === mKey);
      if (def && Array.isArray(def.bindings)) {
        for (const bind of def.bindings) {
          const mesh = meshByPartKey.get(bind.partKey);
          if (!mesh?.morphTargetInfluences) continue;
          if (bind.morphIndex >= 0 && bind.morphIndex < mesh.morphTargetInfluences.length) {
            const cur = mesh.morphTargetInfluences[bind.morphIndex] || 0;
            mesh.morphTargetInfluences[bind.morphIndex] = Math.min(1, cur + val * (bind.weight ?? 1));
          }
        }
      } else if (mKey.startsWith('morph:')) {
        const rawName = mKey.slice(6);
        for (const mesh of meshByPartKey.values()) {
          const idx = mesh.morphTargetDictionary?.[rawName];
          if (idx !== undefined && mesh.morphTargetInfluences && idx < mesh.morphTargetInfluences.length) {
            const cur = mesh.morphTargetInfluences[idx] || 0;
            mesh.morphTargetInfluences[idx] = Math.min(1, cur + val);
          }
        }
      }
    }
  }

  // 3. Apply sub-mesh part visibility
  const hiddenList = Array.isArray(hiddenMeshParts) ? hiddenMeshParts : [];
  for (const [partKey, mesh] of meshByPartKey.entries()) {
    mesh.visible = !hiddenList.includes(partKey);
  }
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

  const { meshByPartKey, meshCatalog } = extractMeshCatalog(wrapper, gltf);

  // Dispose temporary scene cleanly if caller only wanted metadata, or return live instance
  return { root: wrapper, bones, boneInfos, meshByPartKey, meshCatalog };
}

/**
 * Registers a 3D file (.vrm, .glb, .gltf, .fbx, .obj, .stl) in the Rigged Registry
 * and inspects its full Bone hierarchy & Blendshape/Mesh catalog so Animation Mode can pose and animate it.
 */
export async function loadRiggedActorFile(file) {
  const fileName = file.name || 'Charakter.vrm';
  const ext = fileName.split('.').pop().toLowerCase();
  const baseName = fileName.replace(/\.[^.]+$/, '') || 'Charakter';
  const buffer = await file.arrayBuffer();

  // Parse once to validate & extract bone names + rest pose + morph targets / VRM expressions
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
    hasBones: parsed.boneInfos.length > 0,
    meshCatalog: parsed.meshCatalog
  };
  riggedRegistry.set(assetId, meta);
  return {
    assetId,
    name: baseName,
    fileName,
    format: meta.format,
    boneInfos: parsed.boneInfos,
    hasBones: meta.hasBones,
    meshCatalog: parsed.meshCatalog
  };
}

export function getRiggedAssetMeta(assetId) {
  return riggedRegistry.get(assetId) || null;
}

/**
 * Instantiates an independent rigged Three.js Object3D + bone & mesh lookup maps for AnimViewport3D.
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
    boneInfos: parsed.boneInfos,
    meshByPartKey: parsed.meshByPartKey,
    meshCatalog: parsed.meshCatalog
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
