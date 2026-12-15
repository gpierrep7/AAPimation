import * as THREE from 'three';
import { buildObjectGeometries } from './templates.js';
import { mergeParts, normalizeGeometry } from './modifiers.js';
import { ensureCleanUVs } from './uvAtlas.js';
import { registerAsset } from '../import/assetRegistry.js';

const PLANE_EPS = 1e-5;
let customMeshSeq = 1;

function nextCustomAssetId(prefix = 'cmesh') {
  customMeshSeq += 1;
  return `${prefix}_${Date.now().toString(36)}_${customMeshSeq}`;
}

function getWorldMatrix(obj) {
  const pos = new THREE.Vector3(...(obj.position || [0, 0, 0]));
  const euler = new THREE.Euler(
    obj.rotation?.[0] || 0,
    obj.rotation?.[1] || 0,
    obj.rotation?.[2] || 0,
    'XYZ'
  );
  const quat = new THREE.Quaternion().setFromEuler(euler);
  const scale = new THREE.Vector3(...(obj.scale || [1, 1, 1]));
  return new THREE.Matrix4().compose(pos, quat, scale);
}

/**
 * Extracts all visible surface parts of a scene object transformed into world space.
 * Returns array of { geo, color, mapDataUrl, hasOriginalUv }.
 */
export function extractWorldParts(obj) {
  const built = buildObjectGeometries(obj);
  const { primaryGeo, accentGeo, importedParts, uvMode } = built;
  const worldMat = getWorldMatrix(obj);

  const parts = [];
  const hasTexOverride = Boolean(obj.textureDataUrl);
  const useOriginalParts =
    (obj.type === 'imported' || obj.type === 'custom_mesh') &&
    importedParts &&
    importedParts.length > 0 &&
    obj.params?.useOriginalMaterials !== false &&
    !hasTexOverride;

  if (useOriginalParts) {
    for (const part of importedParts) {
      if (!part.geo || !part.geo.attributes?.position?.count) continue;
      const g = normalizeGeometry(part.geo);
      g.applyMatrix4(worldMat);
      g.computeBoundingBox();
      parts.push({
        name: part.name || '',
        geo: g,
        color: part.color || '#ffffff',
        mapDataUrl: part.mapDataUrl || null,
        transparent: Boolean(part.transparent),
        opacity: part.opacity ?? 1,
        alphaTest: part.alphaTest ?? 0,
        doubleSide: Boolean(part.doubleSide),
        emissive: part.emissive || null,
        tintWithColor: Boolean(part.tintWithColor),
        isOverlay: Boolean(part.isOverlay),
        hasOriginalUv: uvMode === 'original' || Boolean(part.mapDataUrl)
      });
    }
    if (primaryGeo) primaryGeo.dispose();
    if (accentGeo) accentGeo.dispose();
  } else if (hasTexOverride) {
    const merged = mergeParts([primaryGeo, accentGeo]);
    if (primaryGeo) primaryGeo.dispose();
    if (accentGeo) accentGeo.dispose();
    if (merged) {
      merged.applyMatrix4(worldMat);
      merged.computeBoundingBox();
      parts.push({
        geo: merged,
        color: '#ffffff',
        mapDataUrl: obj.textureDataUrl,
        hasOriginalUv: true
      });
    }
  } else {
    if (primaryGeo && primaryGeo.attributes?.position?.count > 0) {
      const g = normalizeGeometry(primaryGeo);
      primaryGeo.dispose();
      g.applyMatrix4(worldMat);
      g.computeBoundingBox();
      parts.push({
        geo: g,
        color: obj.material?.color || '#d9dde6',
        mapDataUrl: null,
        hasOriginalUv: false
      });
    } else if (primaryGeo) {
      primaryGeo.dispose();
    }

    if (accentGeo && accentGeo.attributes?.position?.count > 0) {
      const g = normalizeGeometry(accentGeo);
      accentGeo.dispose();
      g.applyMatrix4(worldMat);
      g.computeBoundingBox();
      parts.push({
        geo: g,
        color: obj.material?.accentColor || '#4b6c8b',
        mapDataUrl: null,
        hasOriginalUv: false
      });
    } else if (accentGeo) {
      accentGeo.dispose();
    }
  }

  return parts;
}

function lerpVertex(a, b, t) {
  const n = new THREE.Vector3().lerpVectors(a.n, b.n, t);
  if (n.lengthSq() > 1e-10) n.normalize();
  else n.copy(a.n);
  return {
    p: new THREE.Vector3().lerpVectors(a.p, b.p, t),
    n,
    uv: new THREE.Vector2().lerpVectors(a.uv, b.uv, t)
  };
}

function pushTri(bucket, a, b, c) {
  bucket.pos.push(a.p.x, a.p.y, a.p.z, b.p.x, b.p.y, b.p.z, c.p.x, c.p.y, c.p.z);
  bucket.norm.push(a.n.x, a.n.y, a.n.z, b.n.x, b.n.y, b.n.z, c.n.x, c.n.y, c.n.z);
  bucket.uv.push(a.uv.x, a.uv.y, b.uv.x, b.uv.y, c.uv.x, c.uv.y);
}

function bucketToGeometry(bucket) {
  if (!bucket || bucket.pos.length < 9) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(bucket.pos), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(bucket.norm), 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(bucket.uv), 2));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Builds an orthonormal 2D basis (uAxis, vAxis) on the slicing plane such that
 * uAxis × vAxis = -plane.normal (positive-side cap outward normal).
 */
function buildPlaneBasis(plane) {
  const capNormalPos = plane.normal.clone().negate().normalize();
  const origin = plane.normal.clone().multiplyScalar(-plane.constant);
  const ref = Math.abs(capNormalPos.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const uAxis = new THREE.Vector3().crossVectors(ref, capNormalPos).normalize();
  const vAxis = new THREE.Vector3().crossVectors(capNormalPos, uAxis).normalize();
  return { origin, uAxis, vAxis, capNormalPos };
}

function signedArea2D(loop) {
  let area = 0;
  const n = loop.length;
  for (let i = 0; i < n; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % n];
    area += a.x * b.y - b.x * a.y;
  }
  return area * 0.5;
}

function pointInPolygon2D(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function simplifyLoop2D(pts) {
  if (pts.length < 3) return [];
  const cleaned = [];
  for (let i = 0; i < pts.length; i++) {
    const prev = cleaned[cleaned.length - 1];
    const cur = pts[i];
    if (!prev || prev.distanceToSquared(cur) > 1e-10) {
      cleaned.push(cur);
    }
  }
  if (cleaned.length >= 2 && cleaned[0].distanceToSquared(cleaned[cleaned.length - 1]) <= 1e-10) {
    cleaned.pop();
  }
  if (cleaned.length < 3) return [];

  // Remove nearly collinear intermediate vertices
  const out = [];
  const n = cleaned.length;
  for (let i = 0; i < n; i++) {
    const a = cleaned[(i - 1 + n) % n];
    const b = cleaned[i];
    const c = cleaned[(i + 1) % n];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    const dot = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y);
    if (Math.abs(cross) > 1e-9 || dot < 0) {
      out.push(b);
    }
  }
  return out.length >= 3 ? out : cleaned;
}

/**
 * Stitches directed 2D cut segments into closed polygons and triangulates them
 * with THREE.ShapeUtils.triangulateShape (supports concave shapes & holes).
 */
function buildCapBuckets(posCapEdges3D, plane) {
  if (!posCapEdges3D || posCapEdges3D.length < 3) {
    return { posCap: null, negCap: null };
  }

  const { origin, uAxis, vAxis, capNormalPos } = buildPlaneBasis(plane);
  const capNormalNeg = capNormalPos.clone().negate();

  const to2D = (p3) => {
    const rel = p3.clone().sub(origin);
    return new THREE.Vector2(rel.dot(uAxis), rel.dot(vAxis));
  };

  const to3D = (p2) =>
    origin
      .clone()
      .addScaledVector(uAxis, p2.x)
      .addScaledVector(vAxis, p2.y);

  // Filter zero-length edges
  const edges = [];
  for (const [s3, e3] of posCapEdges3D) {
    const a = to2D(s3);
    const b = to2D(e3);
    if (a.distanceToSquared(b) > 1e-10) {
      edges.push({ a, b, used: false });
    }
  }
  if (edges.length < 3) return { posCap: null, negCap: null };

  // Build spatial lookup for fast exact stitching, with tolerant fallback
  const qKey = (v) => `${Math.round(v.x * 2000)},${Math.round(v.y * 2000)}`;
  const startMap = new Map();
  for (let i = 0; i < edges.length; i++) {
    const k = qKey(edges[i].a);
    let list = startMap.get(k);
    if (!list) {
      list = [];
      startMap.set(k, list);
    }
    list.push(i);
  }

  const findNextEdge = (pt) => {
    const k = qKey(pt);
    const candidates = startMap.get(k);
    if (candidates) {
      let bestIdx = -1;
      let bestD2 = Infinity;
      for (const idx of candidates) {
        if (edges[idx].used) continue;
        const d2 = edges[idx].a.distanceToSquared(pt);
        if (d2 < bestD2) {
          bestD2 = d2;
          bestIdx = idx;
        }
      }
      if (bestIdx !== -1 && bestD2 < 1e-4) return bestIdx;
    }

    // Fallback: nearest unused edge start within tolerance
    let bestIdx = -1;
    let bestD2 = 1e-3;
    for (let i = 0; i < edges.length; i++) {
      if (edges[i].used) continue;
      const d2 = edges[i].a.distanceToSquared(pt);
      if (d2 < bestD2) {
        bestD2 = d2;
        bestIdx = i;
      }
    }
    return bestIdx;
  };

  const rawLoops = [];
  for (let i = 0; i < edges.length; i++) {
    if (edges[i].used) continue;
    edges[i].used = true;
    const loop = [edges[i].a, edges[i].b];
    const startPt = edges[i].a;
    let curPt = edges[i].b;
    let guard = 0;

    while (curPt.distanceToSquared(startPt) > 1e-6 && guard < edges.length + 2) {
      guard += 1;
      const nextIdx = findNextEdge(curPt);
      if (nextIdx === -1) break;
      edges[nextIdx].used = true;
      curPt = edges[nextIdx].b;
      loop.push(curPt);
    }

    if (curPt.distanceToSquared(startPt) <= 2e-3 && loop.length >= 3) {
      const simplified = simplifyLoop2D(loop);
      if (simplified.length >= 3 && Math.abs(signedArea2D(simplified)) > 1e-7) {
        rawLoops.push(simplified);
      }
    }
  }

  if (rawLoops.length === 0) return { posCap: null, negCap: null };

  // Classify outer contours (area > 0) vs holes (area < 0)
  const outers = [];
  const holes = [];
  for (const loop of rawLoops) {
    const area = signedArea2D(loop);
    if (area > 0) outers.push({ pts: loop, area, holes: [] });
    else holes.push({ pts: loop, area });
  }

  // Assign each hole to smallest enclosing outer; orphan holes become outer contours
  for (const hole of holes) {
    let bestOuter = null;
    for (const outer of outers) {
      if (pointInPolygon2D(hole.pts[0], outer.pts)) {
        if (!bestOuter || outer.area < bestOuter.area) {
          bestOuter = outer;
        }
      }
    }
    if (bestOuter) {
      bestOuter.holes.push(hole.pts);
    } else {
      const flipped = [...hole.pts].reverse();
      outers.push({ pts: flipped, area: -hole.area, holes: [] });
    }
  }

  // Compute 2D bounds for planar cap UVs
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const outer of outers) {
    for (const p of outer.pts) {
      if (p.x < minU) minU = p.x;
      if (p.x > maxU) maxU = p.x;
      if (p.y < minV) minV = p.y;
      if (p.y > maxV) maxV = p.y;
    }
  }
  const spanU = Math.max(1e-4, maxU - minU);
  const spanV = Math.max(1e-4, maxV - minV);

  const posBucket = { pos: [], norm: [], uv: [] };
  const negBucket = { pos: [], norm: [], uv: [] };

  for (const outer of outers) {
    const faces = THREE.ShapeUtils.triangulateShape(outer.pts, outer.holes);
    if (!faces || faces.length === 0) continue;

    const allPts2D = [...outer.pts];
    for (const h of outer.holes) {
      for (const hp of h) allPts2D.push(hp);
    }

    const verts3D = allPts2D.map((p2) => ({
      p: to3D(p2),
      uv: new THREE.Vector2((p2.x - minU) / spanU, (p2.y - minV) / spanV)
    }));

    for (const [i0, i1, i2] of faces) {
      const v0 = verts3D[i0];
      const v1 = verts3D[i1];
      const v2 = verts3D[i2];
      if (!v0 || !v1 || !v2) continue;

      // Verify winding matches capNormalPos
      const e1 = v1.p.clone().sub(v0.p);
      const e2 = v2.p.clone().sub(v0.p);
      const cross = new THREE.Vector3().crossVectors(e1, e2);
      if (cross.lengthSq() < 1e-12) continue;

      const aligned = cross.dot(capNormalPos) >= 0;
      const a = aligned ? v0 : v0;
      const b = aligned ? v1 : v2;
      const c = aligned ? v2 : v1;

      pushTri(
        posBucket,
        { p: a.p, n: capNormalPos, uv: a.uv },
        { p: b.p, n: capNormalPos, uv: b.uv },
        { p: c.p, n: capNormalPos, uv: c.uv }
      );
      pushTri(
        negBucket,
        { p: a.p, n: capNormalNeg, uv: a.uv },
        { p: c.p, n: capNormalNeg, uv: c.uv },
        { p: b.p, n: capNormalNeg, uv: b.uv }
      );
    }
  }

  return {
    posCap: bucketToGeometry(posBucket),
    negCap: bucketToGeometry(negBucket)
  };
}

/**
 * Slices a single non-indexed BufferGeometry by a world-space THREE.Plane.
 */
export function sliceGeometryByPlane(geo, plane, capEnabled = true) {
  const normGeo = normalizeGeometry(geo);
  if (!normGeo || !normGeo.attributes?.position) {
    return { posGeo: null, negGeo: null };
  }

  const posAttr = normGeo.attributes.position;
  const normAttr = normGeo.attributes.normal;
  const uvAttr = normGeo.attributes.uv;
  const count = posAttr.count;

  const posBucket = { pos: [], norm: [], uv: [] };
  const negBucket = { pos: [], norm: [], uv: [] };
  const posCapEdges = [];

  const readVert = (idx) => ({
    p: new THREE.Vector3(posAttr.getX(idx), posAttr.getY(idx), posAttr.getZ(idx)),
    n: new THREE.Vector3(normAttr.getX(idx), normAttr.getY(idx), normAttr.getZ(idx)),
    uv: new THREE.Vector2(uvAttr.getX(idx), uvAttr.getY(idx))
  });

  for (let i = 0; i + 2 < count; i += 3) {
    const verts = [readVert(i), readVert(i + 1), readVert(i + 2)];
    const dists = verts.map((v) => plane.distanceToPoint(v.p));
    const signs = dists.map((d) => (d > PLANE_EPS ? 1 : d < -PLANE_EPS ? -1 : 0));

    const posCount = signs.filter((s) => s > 0).length;
    const negCount = signs.filter((s) => s < 0).length;

    if (negCount === 0 && posCount > 0) {
      pushTri(posBucket, verts[0], verts[1], verts[2]);
      // If 2 vertices lie exactly on the plane, their edge bounds the positive side
      if (posCount === 1) {
        const pIdx = signs.indexOf(1);
        const a = verts[(pIdx + 1) % 3];
        const b = verts[(pIdx + 2) % 3];
        // Positive triangle has edge a -> b on plane, so positive cap edge is b -> a
        posCapEdges.push([b.p.clone(), a.p.clone()]);
      }
      continue;
    }

    if (posCount === 0 && negCount > 0) {
      pushTri(negBucket, verts[0], verts[1], verts[2]);
      continue;
    }

    if (posCount === 0 && negCount === 0) {
      // Coplanar triangle
      const e1 = verts[1].p.clone().sub(verts[0].p);
      const e2 = verts[2].p.clone().sub(verts[0].p);
      const fn = new THREE.Vector3().crossVectors(e1, e2);
      if (fn.dot(plane.normal) >= 0) {
        pushTri(negBucket, verts[0], verts[1], verts[2]);
      } else {
        pushTri(posBucket, verts[0], verts[1], verts[2]);
      }
      continue;
    }

    // Straddling triangle: both posCount > 0 and negCount > 0
    if (posCount === 1 && negCount === 1) {
      // One vertex on the plane, one positive, one negative
      const zIdx = signs.indexOf(0);
      const vOn = verts[zIdx];
      const vA = verts[(zIdx + 1) % 3];
      const vB = verts[(zIdx + 2) % 3];
      const dA = dists[(zIdx + 1) % 3];
      const dB = dists[(zIdx + 2) % 3];
      const sA = signs[(zIdx + 1) % 3];

      const t = dA / (dA - dB);
      const vM = lerpVertex(vA, vB, t);

      if (sA > 0) {
        // Positive tri: (vOn, vA, vM) -> cut edge is vM -> vOn -> cap edge vOn -> vM
        pushTri(posBucket, vOn, vA, vM);
        pushTri(negBucket, vOn, vM, vB);
        posCapEdges.push([vOn.p.clone(), vM.p.clone()]);
      } else {
        // Positive tri: (vOn, vM, vB) -> cut edge is vOn -> vM -> cap edge vM -> vOn
        pushTri(negBucket, vOn, vA, vM);
        pushTri(posBucket, vOn, vM, vB);
        posCapEdges.push([vM.p.clone(), vOn.p.clone()]);
      }
    } else {
      // 1 vertex on one side, 2 on the other
      const loneSign = posCount === 1 ? 1 : -1;
      const lIdx = signs.indexOf(loneSign);
      const vLone = verts[lIdx];
      const v1 = verts[(lIdx + 1) % 3];
      const v2 = verts[(lIdx + 2) % 3];
      const dL = dists[lIdx];
      const d1 = dists[(lIdx + 1) % 3];
      const d2 = dists[(lIdx + 2) % 3];

      const m1 = lerpVertex(vLone, v1, dL / (dL - d1));
      const m2 = lerpVertex(vLone, v2, dL / (dL - d2));

      if (loneSign > 0) {
        // Positive tri: (vLone, m1, m2) -> cut edge m1 -> m2 -> cap edge m2 -> m1
        pushTri(posBucket, vLone, m1, m2);
        pushTri(negBucket, m1, v1, v2);
        pushTri(negBucket, m1, v2, m2);
        posCapEdges.push([m2.p.clone(), m1.p.clone()]);
      } else {
        // Positive quad: (m1, v1, v2) + (m1, v2, m2) -> cut edge m2 -> m1 -> cap edge m1 -> m2
        pushTri(negBucket, vLone, m1, m2);
        pushTri(posBucket, m1, v1, v2);
        pushTri(posBucket, m1, v2, m2);
        posCapEdges.push([m1.p.clone(), m2.p.clone()]);
      }
    }
  }

  normGeo.dispose();

  let posGeo = bucketToGeometry(posBucket);
  let negGeo = bucketToGeometry(negBucket);

  if (capEnabled && posCapEdges.length >= 3 && posGeo && negGeo) {
    const { posCap, negCap } = buildCapBuckets(posCapEdges, plane);
    if (posCap) {
      const combined = mergeParts([posGeo, posCap]);
      posGeo.dispose();
      posCap.dispose();
      posGeo = combined;
    }
    if (negCap) {
      const combined = mergeParts([negGeo, negCap]);
      negGeo.dispose();
      negCap.dispose();
      negGeo = combined;
    }
  }

  return { posGeo, negGeo };
}

/**
 * Registers world-space parts as a centered custom_mesh asset (bottom-center pivot)
 * and returns { assetId, pivot: [x,y,z], useOriginalMaterials, primaryColor, hasOriginalUv }.
 */
function finalizePartsIntoCustomAsset(worldParts, preserveColors = true, fallbackColor = '#d9dde6') {
  const validParts = worldParts.filter((p) => p.geo && p.geo.attributes?.position?.count >= 3);
  if (validParts.length === 0) return null;

  // Compute combined world bounding box
  const combinedBox = new THREE.Box3();
  for (const p of validParts) {
    p.geo.computeBoundingBox();
    combinedBox.union(p.geo.boundingBox);
  }
  if (combinedBox.isEmpty()) return null;

  const pivot = new THREE.Vector3(
    (combinedBox.min.x + combinedBox.max.x) * 0.5,
    combinedBox.min.y,
    (combinedBox.min.z + combinedBox.max.z) * 0.5
  );

  // Translate all parts to local space around bottom-center pivot
  for (const p of validParts) {
    p.geo.translate(-pivot.x, -pivot.y, -pivot.z);
    p.geo.computeBoundingBox();
    p.geo.computeBoundingSphere();
  }

  let finalParts = [];
  let hasOriginalUv = false;

  if (preserveColors) {
    // Group parts sharing the same color & texture to minimize draw calls
    const groups = new Map();
    for (const p of validParts) {
      const key = `${(p.color || '#ffffff').toLowerCase()}|${p.mapDataUrl || ''}|${p.transparent ? 1 : 0}|${p.alphaTest || 0}|${p.doubleSide ? 1 : 0}`;
      let arr = groups.get(key);
      if (!arr) {
        arr = [];
        groups.set(key, arr);
      }
      arr.push(p);
      if (p.hasOriginalUv) hasOriginalUv = true;
    }

    for (const groupParts of groups.values()) {
      const merged = mergeParts(groupParts.map((gp) => gp.geo));
      for (const gp of groupParts) gp.geo.dispose();
      if (!merged) continue;
      const sample = groupParts[0];
      if (!sample.mapDataUrl) {
        ensureCleanUVs(merged, true);
      }
      finalParts.push({
        name: sample.name || '',
        geo: merged,
        color: sample.color || fallbackColor,
        mapDataUrl: sample.mapDataUrl || null,
        transparent: Boolean(sample.transparent),
        opacity: sample.opacity ?? 1,
        alphaTest: sample.alphaTest ?? 0,
        doubleSide: Boolean(sample.doubleSide),
        emissive: sample.emissive || null,
        tintWithColor: Boolean(sample.tintWithColor),
        isOverlay: Boolean(sample.isOverlay)
      });
    }
  } else {
    const merged = mergeParts(validParts.map((p) => p.geo));
    for (const p of validParts) p.geo.dispose();
    if (!merged) return null;
    ensureCleanUVs(merged, true);
    finalParts = [{ geo: merged, color: fallbackColor, mapDataUrl: null }];
    hasOriginalUv = false;
  }

  const combinedGeo = mergeParts(finalParts.map((p) => p.geo));
  if (!combinedGeo) return null;
  if (!hasOriginalUv) {
    ensureCleanUVs(combinedGeo, true);
  }

  const assetId = nextCustomAssetId();
  registerAsset({
    id: assetId,
    parts: finalParts,
    combinedGeo,
    hasOriginalUv
  });

  // Determine whether multi-material rendering is needed
  const hasTexture = finalParts.some((p) => Boolean(p.mapDataUrl));
  const useOriginalMaterials = preserveColors && (finalParts.length > 1 || hasTexture);
  const primaryColor = finalParts[0]?.color || fallbackColor;

  return {
    assetId,
    pivot: [
      Number(pivot.x.toFixed(4)),
      Number(pivot.y.toFixed(4)),
      Number(pivot.z.toFixed(4))
    ],
    useOriginalMaterials,
    primaryColor,
    hasOriginalUv,
    partCount: finalParts.length
  };
}

/**
 * Slices a scene object into two independent custom_mesh definitions along a world-space plane.
 */
export function sliceSceneObject(obj, worldPlane, capEnabled = true) {
  const worldParts = extractWorldParts(obj);
  if (worldParts.length === 0) {
    return { ok: false, reason: 'empty' };
  }

  const posParts = [];
  const negParts = [];

  for (const part of worldParts) {
    const { posGeo, negGeo } = sliceGeometryByPlane(part.geo, worldPlane, capEnabled);
    part.geo.dispose();
    if (posGeo && posGeo.attributes.position.count >= 3) {
      posParts.push({
        ...part,
        geo: posGeo
      });
    }
    if (negGeo && negGeo.attributes.position.count >= 3) {
      negParts.push({
        ...part,
        geo: negGeo
      });
    }
  }

  if (posParts.length === 0 || negParts.length === 0) {
    for (const p of posParts) p.geo.dispose();
    for (const p of negParts) p.geo.dispose();
    return { ok: false, reason: 'missed' };
  }

  const fallbackColor = obj.material?.color || '#d9dde6';
  const pieceA = finalizePartsIntoCustomAsset(posParts, true, fallbackColor);
  const pieceB = finalizePartsIntoCustomAsset(negParts, true, fallbackColor);

  if (!pieceA || !pieceB) {
    return { ok: false, reason: 'degenerate' };
  }

  return { ok: true, pieceA, pieceB };
}

/**
 * Fuses 2 or more scene objects into a single custom_mesh asset sharing
 * one coordinate frame, one Cel-Shading configuration, and one unified Inverted-Hull Outline.
 * colorMode: 'preserve' (keep individual part colors) | 'first' (adopt first object's material color).
 */
export function fuseSceneObjects(objects, colorMode = 'preserve') {
  if (!Array.isArray(objects) || objects.length < 2) {
    return { ok: false, reason: 'too_few' };
  }

  const allWorldParts = [];
  for (const obj of objects) {
    const parts = extractWorldParts(obj);
    for (const p of parts) {
      allWorldParts.push(p);
    }
  }

  if (allWorldParts.length === 0) {
    return { ok: false, reason: 'empty' };
  }

  const primaryObj = objects[0];
  const preserveColors = colorMode !== 'first';
  const fallbackColor = primaryObj.material?.color || '#d9dde6';

  const result = finalizePartsIntoCustomAsset(allWorldParts, preserveColors, fallbackColor);
  if (!result) {
    return { ok: false, reason: 'failed' };
  }

  return { ok: true, fused: result };
}
