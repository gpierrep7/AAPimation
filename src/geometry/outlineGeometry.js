import * as THREE from 'three';

/**
 * Generates a watertight Inverted-Hull outline BufferGeometry.
 * - Welds vertex normals by spatial position so hard 90° edges expand smoothly without cracks.
 * - Displaces vertices outward along welded normals by `thickness`.
 * - Reverses triangle winding order so `THREE.FrontSide` renders the interior backfaces cleanly
 *   both in the Three.js viewport and when imported into Blender with Backface Culling.
 */
export function createInvertedHullGeometry(sourceGeometry, thickness = 0.028) {
  if (!sourceGeometry || !sourceGeometry.attributes?.position) {
    return new THREE.BufferGeometry();
  }

  const nonIndexed = sourceGeometry.index
    ? sourceGeometry.toNonIndexed()
    : sourceGeometry.clone();

  nonIndexed.computeVertexNormals();

  const posAttr = nonIndexed.attributes.position;
  const normAttr = nonIndexed.attributes.normal;
  const count = posAttr.count;

  // 1. Accumulate normals by quantized position key (smooth welded normals)
  const normalSums = new Map();
  const keys = new Array(count);

  for (let i = 0; i < count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    const key = `${Math.round(x * 10000)},${Math.round(y * 10000)},${Math.round(z * 10000)}`;
    keys[i] = key;

    const nx = normAttr.getX(i);
    const ny = normAttr.getY(i);
    const nz = normAttr.getZ(i);

    let acc = normalSums.get(key);
    if (!acc) {
      acc = [0, 0, 0];
      normalSums.set(key, acc);
    }
    acc[0] += nx;
    acc[1] += ny;
    acc[2] += nz;
  }

  // Normalize welded sums
  for (const acc of normalSums.values()) {
    const len = Math.hypot(acc[0], acc[1], acc[2]);
    if (len > 1e-8) {
      acc[0] /= len;
      acc[1] /= len;
      acc[2] /= len;
    } else {
      acc[0] = 0;
      acc[1] = 1;
      acc[2] = 0;
    }
  }

  // 2. Displace positions along welded normals
  const outPositions = new Float32Array(count * 3);
  const outNormals = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    const acc = normalSums.get(keys[i]);
    const px = posAttr.getX(i) + acc[0] * thickness;
    const py = posAttr.getY(i) + acc[1] * thickness;
    const pz = posAttr.getZ(i) + acc[2] * thickness;

    const base = i * 3;
    outPositions[base] = px;
    outPositions[base + 1] = py;
    outPositions[base + 2] = pz;

    outNormals[base] = -acc[0];
    outNormals[base + 1] = -acc[1];
    outNormals[base + 2] = -acc[2];
  }

  // 3. Flip triangle winding (swap vertex i+1 and i+2)
  for (let i = 0; i + 2 < count; i += 3) {
    const b1 = (i + 1) * 3;
    const b2 = (i + 2) * 3;
    for (let k = 0; k < 3; k++) {
      const tmpP = outPositions[b1 + k];
      outPositions[b1 + k] = outPositions[b2 + k];
      outPositions[b2 + k] = tmpP;

      const tmpN = outNormals[b1 + k];
      outNormals[b1 + k] = outNormals[b2 + k];
      outNormals[b2 + k] = tmpN;
    }
  }

  nonIndexed.dispose();

  const hull = new THREE.BufferGeometry();
  hull.setAttribute('position', new THREE.BufferAttribute(outPositions, 3));
  hull.setAttribute('normal', new THREE.BufferAttribute(outNormals, 3));
  hull.computeBoundingBox();
  hull.computeBoundingSphere();
  return hull;
}
