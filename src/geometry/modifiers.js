import * as THREE from 'three';
import { mergeGeometries } from '../../vendor/three/BufferGeometryUtils.js';

/**
 * Computes smooth welded vertex normals with a crease-angle threshold so curved surfaces
 * look smooth and non-polygonal while sharp architectural edges stay crisp.
 */
export function computeSmoothNormals(geo, creaseAngleDeg = 55) {
  if (!geo || !geo.attributes?.position) return geo;

  const pos = geo.attributes.position;
  const count = pos.count;
  if (count < 3) return geo;

  // Compute flat face normals first
  const faceNormals = new Float32Array(count * 3);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const fn = new THREE.Vector3();

  if (geo.index) {
    // Indexed mesh: Three.js built-in computeVertexNormals already averages shared vertices
    geo.computeVertexNormals();
    return geo;
  }

  // Non-indexed mesh: weld normals across spatially coincident vertices within creaseAngleDeg
  const cosThreshold = Math.cos((Math.max(0, Math.min(180, creaseAngleDeg)) * Math.PI) / 180);
  const buckets = new Map();
  const keys = new Array(count);

  for (let i = 0; i + 2 < count; i += 3) {
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, i + 1);
    c.fromBufferAttribute(pos, i + 2);
    ab.subVectors(b, a);
    ac.subVectors(c, a);
    fn.crossVectors(ab, ac);
    const areaLen = fn.length();
    if (areaLen > 1e-12) {
      fn.divideScalar(areaLen);
    } else {
      fn.set(0, 1, 0);
    }

    for (let k = 0; k < 3; k++) {
      const idx = i + k;
      const base = idx * 3;
      faceNormals[base] = fn.x;
      faceNormals[base + 1] = fn.y;
      faceNormals[base + 2] = fn.z;

      const vx = pos.getX(idx);
      const vy = pos.getY(idx);
      const vz = pos.getZ(idx);
      const key = `${Math.round(vx * 5000)},${Math.round(vy * 5000)},${Math.round(vz * 5000)}`;
      keys[idx] = key;

      let list = buckets.get(key);
      if (!list) {
        list = [];
        buckets.set(key, list);
      }
      // Weight by triangle area (areaLen) for higher quality smooth shading
      list.push(fn.x, fn.y, fn.z, areaLen);
    }
  }

  const outNormals = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const base = i * 3;
    const fx = faceNormals[base];
    const fy = faceNormals[base + 1];
    const fz = faceNormals[base + 2];
    const list = buckets.get(keys[i]);

    if (!list || list.length <= 4) {
      outNormals[base] = fx;
      outNormals[base + 1] = fy;
      outNormals[base + 2] = fz;
      continue;
    }

    let sx = 0;
    let sy = 0;
    let sz = 0;
    for (let j = 0; j < list.length; j += 4) {
      const nx = list[j];
      const ny = list[j + 1];
      const nz = list[j + 2];
      const w = list[j + 3];
      const dot = fx * nx + fy * ny + fz * nz;
      if (dot >= cosThreshold) {
        sx += nx * w;
        sy += ny * w;
        sz += nz * w;
      }
    }
    const len = Math.hypot(sx, sy, sz);
    if (len > 1e-8) {
      outNormals[base] = sx / len;
      outNormals[base + 1] = sy / len;
      outNormals[base + 2] = sz / len;
    } else {
      outNormals[base] = fx;
      outNormals[base + 1] = fy;
      outNormals[base + 2] = fz;
    }
  }

  geo.setAttribute('normal', new THREE.BufferAttribute(outNormals, 3));
  return geo;
}

function toFloat32Attribute(attr, itemSize) {
  if (!attr) return null;
  if (!attr.isInterleavedBufferAttribute && attr.array instanceof Float32Array && attr.itemSize === itemSize) {
    return new THREE.BufferAttribute(new Float32Array(attr.array), itemSize);
  }
  const count = attr.count;
  const out = new Float32Array(count * itemSize);
  for (let i = 0; i < count; i++) {
    const base = i * itemSize;
    out[base] = attr.getX(i);
    if (itemSize >= 2) out[base + 1] = attr.getY(i);
    if (itemSize >= 3) out[base + 2] = attr.getZ(i);
  }
  return new THREE.BufferAttribute(out, itemSize);
}

/**
 * Converts any BufferGeometry into clean non-indexed form with Float32Array `position`,
 * `normal`, and `uv` attributes while PRESERVING existing smooth vertex normals and
 * stripping morphTargets / skinning / groups so mergeGeometries never fails on VRM models.
 */
export function normalizeGeometry(geo) {
  if (!geo || !geo.attributes?.position) return null;
  let working = geo;
  let tempCloned = false;

  // If indexed geometry lacks normals, compute smooth normals BEFORE converting to non-indexed
  if (geo.index && !geo.attributes.normal) {
    working = geo.clone();
    tempCloned = true;
    working.computeVertexNormals();
  }

  const raw = working.index ? working.toNonIndexed() : working;
  const posAttr = toFloat32Attribute(raw.attributes.position, 3);
  const normAttr = raw.attributes.normal ? toFloat32Attribute(raw.attributes.normal, 3) : null;
  const uvAttr = raw.attributes.uv ? toFloat32Attribute(raw.attributes.uv, 2) : null;

  if (raw !== working) raw.dispose();
  if (tempCloned) working.dispose();

  const g = new THREE.BufferGeometry();
  g.morphAttributes = {};
  g.morphTargetsRelative = false;
  g.setAttribute('position', posAttr);

  if (normAttr) {
    g.setAttribute('normal', normAttr);
  } else {
    computeSmoothNormals(g, 55);
  }

  if (uvAttr) {
    g.setAttribute('uv', uvAttr);
  } else {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(posAttr.count * 2), 2));
  }
  return g;
}

export function mergeParts(geometries) {
  const valid = [];
  for (const raw of geometries) {
    if (!raw) continue;
    const norm = normalizeGeometry(raw);
    if (norm && norm.attributes.position && norm.attributes.position.count > 0) {
      valid.push(norm);
    }
  }
  if (valid.length === 0) return null;
  if (valid.length === 1) return valid[0];
  const merged = mergeGeometries(valid, false);
  for (const v of valid) v.dispose();
  return merged;
}

/**
 * Creates a box with optional bevel, centered on X/Z and either centered on Y or resting on Y=0.
 */
export function createBeveledBox(w, h, d, bevelSize = 0, bevelSegments = 2, centerY = false) {
  const sw = Math.max(0.005, Number(w) || 0.005);
  const sh = Math.max(0.005, Number(h) || 0.005);
  const sd = Math.max(0.005, Number(d) || 0.005);
  const b = Math.min(Math.max(0, bevelSize), Math.min(sw, sh, sd) * 0.28);
  let geo;

  if (b <= 0.0008) {
    geo = new THREE.BoxGeometry(sw, sh, sd);
    if (!centerY) geo.translate(0, sh / 2, 0);
    return normalizeGeometry(geo);
  }

  const innerW = Math.max(0.002, sw - b * 2);
  const innerH = Math.max(0.002, sh - b * 2);
  const innerD = Math.max(0.002, sd - b * 2);

  const shape = new THREE.Shape();
  shape.moveTo(-innerW / 2, -innerH / 2);
  shape.lineTo(innerW / 2, -innerH / 2);
  shape.lineTo(innerW / 2, innerH / 2);
  shape.lineTo(-innerW / 2, innerH / 2);
  shape.closePath();

  geo = new THREE.ExtrudeGeometry(shape, {
    depth: innerD,
    bevelEnabled: true,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: Math.max(1, Math.min(5, Math.round(bevelSegments))),
    curveSegments: 8
  });

  // Extrude goes along +Z from -b to innerD + b; center on X, Y, Z
  geo.center();
  if (!centerY) {
    geo.computeBoundingBox();
    const minY = geo.boundingBox.min.y;
    geo.translate(0, -minY, 0);
  }
  return normalizeGeometry(geo);
}

/**
 * Builds an extruded 2D anime architecture/prop profile.
 * Profiles: 'rect' | 'l_shape' | 't_shape' | 'arch' | 'hex' | 'star' | 'gable'
 */
export function createExtrudedProfileGeometry(
  profile = 'l_shape',
  width = 1.8,
  height = 1.6,
  depth = 1.0,
  bevelSize = 0.04,
  bevelSegments = 2
) {
  const w = Math.max(0.01, Number(width) || 0.01);
  const h = Math.max(0.01, Number(height) || 0.01);
  const hw = w / 2;
  const shape = new THREE.Shape();

  switch (profile) {
    case 'rect': {
      shape.moveTo(-hw, 0);
      shape.lineTo(hw, 0);
      shape.lineTo(hw, h);
      shape.lineTo(-hw, h);
      shape.closePath();
      break;
    }
    case 'l_shape': {
      const armW = w * 0.42;
      const baseH = h * 0.42;
      shape.moveTo(-hw, 0);
      shape.lineTo(hw, 0);
      shape.lineTo(hw, baseH);
      shape.lineTo(-hw + armW, baseH);
      shape.lineTo(-hw + armW, h);
      shape.lineTo(-hw, h);
      shape.closePath();
      break;
    }
    case 't_shape': {
      const stemW = w * 0.36;
      const topH = h * 0.34;
      shape.moveTo(-stemW / 2, 0);
      shape.lineTo(stemW / 2, 0);
      shape.lineTo(stemW / 2, h - topH);
      shape.lineTo(hw, h - topH);
      shape.lineTo(hw, h);
      shape.lineTo(-hw, h);
      shape.lineTo(-hw, h - topH);
      shape.lineTo(-stemW / 2, h - topH);
      shape.closePath();
      break;
    }
    case 'arch': {
      const pillarH = h * 0.55;
      shape.moveTo(-hw, 0);
      shape.lineTo(hw, 0);
      shape.lineTo(hw, pillarH);
      shape.absarc(0, pillarH, hw, 0, Math.PI, false);
      shape.lineTo(-hw, 0);
      shape.closePath();
      break;
    }
    case 'hex': {
      const r = Math.min(w, h) * 0.5;
      const cy = r;
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2 + Math.PI / 6;
        const x = Math.cos(ang) * r;
        const y = cy + Math.sin(ang) * r;
        if (i === 0) shape.moveTo(x, y);
        else shape.lineTo(x, y);
      }
      shape.closePath();
      break;
    }
    case 'star': {
      const outer = Math.min(w, h) * 0.52;
      const inner = outer * 0.44;
      const cy = outer;
      for (let i = 0; i < 10; i++) {
        const r = i % 2 === 0 ? outer : inner;
        const ang = (i / 10) * Math.PI * 2 - Math.PI / 2;
        const x = Math.cos(ang) * r;
        const y = cy + Math.sin(ang) * r;
        if (i === 0) shape.moveTo(x, y);
        else shape.lineTo(x, y);
      }
      shape.closePath();
      break;
    }
    case 'gable':
    default: {
      const wallH = h * 0.45;
      shape.moveTo(-hw, 0);
      shape.lineTo(hw, 0);
      shape.lineTo(hw, wallH);
      shape.lineTo(0, h);
      shape.lineTo(-hw, wallH);
      shape.closePath();
      break;
    }
  }

  const b = Math.min(Math.max(0, bevelSize), Math.min(w, h, Math.max(0.01, depth)) * 0.22);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.01, Number(depth) || 0.01),
    bevelEnabled: b > 0.0008,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: Math.max(1, Math.min(5, Math.round(bevelSegments))),
    curveSegments: 16
  });

  // Center X and Z, rest bottom at Y = 0
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  const cx = (bb.min.x + bb.max.x) * 0.5;
  const cz = (bb.min.z + bb.max.z) * 0.5;
  geo.translate(-cx, -bb.min.y, -cz);
  return normalizeGeometry(geo);
}

/**
 * Repeats primaryGeo & accentGeo `count` times along configured axis/offsets.
 */
export function applyArrayModifier(primaryGeo, accentGeo, arrayMod) {
  if (!arrayMod || !arrayMod.enabled || (arrayMod.count || 1) <= 1) {
    return { primaryGeo, accentGeo };
  }

  const count = Math.max(1, Math.min(20, Math.round(arrayMod.count)));
  const axis = arrayMod.axis || 'x';
  const step = Number(arrayMod.offset ?? 2.0);
  const dx = axis === 'x' ? step : Number(arrayMod.offsetX || 0);
  const dy = axis === 'y' ? step : Number(arrayMod.offsetY || 0);
  const dz = axis === 'z' ? step : Number(arrayMod.offsetZ || 0);
  const dRotY = ((Number(arrayMod.rotY) || 0) * Math.PI) / 180;

  const primaryParts = [];
  const accentParts = [];

  for (let i = 0; i < count; i++) {
    const mat = new THREE.Matrix4();
    const rot = new THREE.Matrix4().makeRotationY(dRotY * i);
    const trans = new THREE.Matrix4().makeTranslation(dx * i, dy * i, dz * i);
    mat.multiplyMatrices(trans, rot);

    if (primaryGeo) {
      const pClone = primaryGeo.clone();
      pClone.applyMatrix4(mat);
      primaryParts.push(pClone);
    }
    if (accentGeo) {
      const aClone = accentGeo.clone();
      aClone.applyMatrix4(mat);
      accentParts.push(aClone);
    }
  }

  if (primaryGeo) primaryGeo.dispose();
  if (accentGeo) accentGeo.dispose();

  return {
    primaryGeo: mergeParts(primaryParts),
    accentGeo: accentParts.length > 0 ? mergeParts(accentParts) : null
  };
}
