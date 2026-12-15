import * as THREE from 'three';

/**
 * 3x2 UV Atlas tile layout:
 *  0 (+Z Front): col=0, row=0
 *  1 (-Z Back):  col=1, row=0
 *  2 (+X Right): col=2, row=0
 *  3 (-X Left):  col=0, row=1
 *  4 (+Y Top):   col=1, row=1
 *  5 (-Y Bot):   col=2, row=1
 */
export const ATLAS_COLS = 3;
export const ATLAS_ROWS = 2;

/**
 * Ensures geometry has clean non-overlapping UVs.
 * - If `!forceAtlas` and valid `uv` already exists, returns geometry unchanged (preserves VRM/GLB/OBJ UVs).
 * - Otherwise unwraps triangles into a clean 3x2 atlas by dominant face normal.
 */
export function ensureCleanUVs(geometry, forceAtlas = false) {
  if (!geometry || !geometry.attributes?.position) return geometry;

  const posCount = geometry.attributes.position.count;
  const existingUv = geometry.attributes.uv;
  if (!forceAtlas && existingUv && existingUv.count === posCount) {
    return geometry;
  }

  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  const pos = g.attributes.position;
  const count = pos.count;

  g.computeBoundingBox();
  const bb = g.boundingBox;
  const minX = bb.min.x;
  const minY = bb.min.y;
  const minZ = bb.min.z;
  const spanX = Math.max(1e-4, bb.max.x - bb.min.x);
  const spanY = Math.max(1e-4, bb.max.y - bb.min.y);
  const spanZ = Math.max(1e-4, bb.max.z - bb.min.z);

  const uvs = new Float32Array(count * 2);
  const margin = 0.015;
  const inner = 1 - margin * 2;

  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const n = new THREE.Vector3();

  for (let i = 0; i + 2 < count; i += 3) {
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, i + 1);
    c.fromBufferAttribute(pos, i + 2);

    ab.subVectors(b, a);
    ac.subVectors(c, a);
    n.crossVectors(ab, ac);

    const ax = Math.abs(n.x);
    const ay = Math.abs(n.y);
    const az = Math.abs(n.z);

    let tile = 0;
    if (az >= ax && az >= ay) {
      tile = n.z >= 0 ? 0 : 1; // +Z or -Z
    } else if (ax >= ay && ax >= az) {
      tile = n.x >= 0 ? 2 : 3; // +X or -X
    } else {
      tile = n.y >= 0 ? 4 : 5; // +Y or -Y
    }

    const col = tile % ATLAS_COLS;
    const row = Math.floor(tile / ATLAS_COLS);
    const vBot = 1 - (row + 1) / ATLAS_ROWS;

    const verts = [a, b, c];
    for (let k = 0; k < 3; k++) {
      const v = verts[k];
      let lu = 0.5;
      let lv = 0.5;

      if (tile === 0) {
        lu = (v.x - minX) / spanX;
        lv = (v.y - minY) / spanY;
      } else if (tile === 1) {
        lu = 1 - (v.x - minX) / spanX;
        lv = (v.y - minY) / spanY;
      } else if (tile === 2) {
        lu = 1 - (v.z - minZ) / spanZ;
        lv = (v.y - minY) / spanY;
      } else if (tile === 3) {
        lu = (v.z - minZ) / spanZ;
        lv = (v.y - minY) / spanY;
      } else if (tile === 4) {
        lu = (v.x - minX) / spanX;
        lv = 1 - (v.z - minZ) / spanZ;
      } else {
        lu = (v.x - minX) / spanX;
        lv = (v.z - minZ) / spanZ;
      }

      lu = Math.max(0, Math.min(1, lu));
      lv = Math.max(0, Math.min(1, lv));

      const uCoord = (col + margin + lu * inner) / ATLAS_COLS;
      const vCoord = vBot + (margin + lv * inner) / ATLAS_ROWS;

      const idx = (i + k) * 2;
      uvs[idx] = uCoord;
      uvs[idx + 1] = vCoord;
    }
  }

  g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return g;
}
