import * as THREE from 'three';
import { mergeGeometries } from '../../vendor/three/BufferGeometryUtils.js';

/**
 * Converts any BufferGeometry into non-indexed form with `position`, `normal`, and `uv`
 * attributes so `mergeGeometries` always succeeds cleanly across mixed primitives.
 */
export function normalizeGeometry(geo) {
  if (!geo) return null;
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  for (const attrName of Object.keys(g.attributes)) {
    if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
      g.deleteAttribute(attrName);
    }
  }
  if (!g.attributes.normal) {
    g.computeVertexNormals();
  }
  if (!g.attributes.uv && g.attributes.position) {
    const count = g.attributes.position.count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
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
  const b = Math.min(Math.max(0, bevelSize), Math.min(w, h, d) * 0.28);
  let geo;

  if (b <= 0.002) {
    geo = new THREE.BoxGeometry(w, h, d);
    if (!centerY) geo.translate(0, h / 2, 0);
    return normalizeGeometry(geo);
  }

  const innerW = Math.max(0.02, w - b * 2);
  const innerH = Math.max(0.02, h - b * 2);
  const innerD = Math.max(0.02, d - b * 2);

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
    bevelSegments: Math.max(1, Math.min(4, Math.round(bevelSegments))),
    curveSegments: 4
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
  const w = Math.max(0.2, width);
  const h = Math.max(0.2, height);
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

  const b = Math.min(Math.max(0, bevelSize), Math.min(w, h, depth) * 0.22);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.05, depth),
    bevelEnabled: b > 0.002,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: Math.max(1, Math.min(4, Math.round(bevelSegments))),
    curveSegments: 10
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
