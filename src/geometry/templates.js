import * as THREE from 'three';
import {
  normalizeGeometry,
  mergeParts,
  computeSmoothNormals,
  createBeveledBox,
  createExtrudedProfileGeometry,
  applyArrayModifier
} from './modifiers.js';
import { ensureCleanUVs } from './uvAtlas.js';
import { getAsset } from '../import/assetRegistry.js';

function seededRand(seed) {
  let s = (Math.floor(seed) || 1) * 16807 % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function makeTranslatedBox(w, h, d, x, y, z, bevelSize = 0, bevelSegs = 2) {
  const g = createBeveledBox(w, h, d, bevelSize, bevelSegs, true);
  g.translate(x, y, z);
  return g;
}

function buildBuilding(params, bevelSize, bevelSegs) {
  const width = Number(params.width ?? 3.6);
  const depth = Number(params.depth ?? 3.2);
  const floors = Math.max(1, Math.min(8, Math.round(params.floors ?? 3)));
  const floorHeight = Number(params.floorHeight ?? 1.25);
  const totalH = floors * floorHeight;

  const primary = [];
  const accent = [];

  // Main building body (resting on Y=0)
  primary.push(createBeveledBox(width, totalH, depth, bevelSize, bevelSegs, false));

  // Roof parapet ledge around top
  const parapetH = 0.14;
  const wallT = 0.14;
  primary.push(makeTranslatedBox(width + 0.12, parapetH, wallT, 0, totalH + parapetH / 2, depth / 2 - wallT / 2 + 0.04, bevelSize * 0.5, bevelSegs));
  primary.push(makeTranslatedBox(width + 0.12, parapetH, wallT, 0, totalH + parapetH / 2, -depth / 2 + wallT / 2 - 0.04, bevelSize * 0.5, bevelSegs));
  primary.push(makeTranslatedBox(wallT, parapetH, depth, width / 2 - wallT / 2 + 0.04, totalH + parapetH / 2, 0, bevelSize * 0.5, bevelSegs));
  primary.push(makeTranslatedBox(wallT, parapetH, depth, -width / 2 + wallT / 2 - 0.04, totalH + parapetH / 2, 0, bevelSize * 0.5, bevelSegs));

  // Entrance doorway + awning on front (+Z)
  const doorW = Math.min(0.9, width * 0.28);
  const doorH = Math.min(1.0, floorHeight * 0.85);
  accent.push(makeTranslatedBox(doorW, doorH, 0.1, 0, doorH / 2, depth / 2 + 0.03, 0, 1));
  accent.push(makeTranslatedBox(doorW + 0.45, 0.1, 0.45, 0, doorH + 0.12, depth / 2 + 0.2, bevelSize * 0.4, 1));

  // Windows per floor (front & back + sides)
  const colsFront = Math.max(2, Math.floor(width / 1.1));
  const winW = Math.min(0.55, (width / colsFront) * 0.52);
  const winH = floorHeight * 0.46;

  for (let f = 0; f < floors; f++) {
    const wy = f * floorHeight + floorHeight * 0.58;
    for (let c = 0; c < colsFront; c++) {
      const wx = -width / 2 + ((c + 0.5) / colsFront) * width;
      // Skip middle ground floor where door is
      if (f === 0 && Math.abs(wx) < doorW * 0.7) continue;
      // Front & Back windows
      accent.push(makeTranslatedBox(winW, winH, 0.08, wx, wy, depth / 2 + 0.02));
      accent.push(makeTranslatedBox(winW, winH, 0.08, wx, wy, -depth / 2 - 0.02));
    }

    // Side windows
    const colsSide = Math.max(1, Math.floor(depth / 1.25));
    for (let s = 0; s < colsSide; s++) {
      const wz = -depth / 2 + ((s + 0.5) / colsSide) * depth;
      accent.push(makeTranslatedBox(0.08, winH, winW, width / 2 + 0.02, wy, wz));
      accent.push(makeTranslatedBox(0.08, winH, winW, -width / 2 - 0.02, wy, wz));
    }
  }

  return { primaryGeo: mergeParts(primary), accentGeo: mergeParts(accent) };
}

function buildRoof(params, bevelSize, bevelSegs) {
  const width = Number(params.width ?? 4.0);
  const depth = Number(params.depth ?? 3.6);
  const pitchH = Number(params.pitchHeight ?? 1.4);
  const overhang = Number(params.overhang ?? 0.35);

  const totalW = width + overhang * 2;
  const totalD = depth + overhang * 2;
  const hw = totalW / 2;

  // Gable prism extruded along Z
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0);
  shape.lineTo(hw, 0);
  shape.lineTo(0, pitchH);
  shape.closePath();

  const gable = new THREE.ExtrudeGeometry(shape, {
    depth: totalD,
    bevelEnabled: bevelSize > 0.002,
    bevelThickness: Math.min(0.08, bevelSize),
    bevelSize: Math.min(0.08, bevelSize),
    bevelSegments: Math.max(1, bevelSegs)
  });
  gable.translate(0, 0, -totalD / 2);

  // Sloped roof tile overhangs + ridge beam (Japanese Kirizuma accent)
  const slopeLen = Math.hypot(hw, pitchH) + 0.12;
  const slopeAngle = Math.atan2(pitchH, hw);

  const leftSlope = createBeveledBox(slopeLen, 0.12, totalD + 0.16, bevelSize * 0.5, 1, true);
  leftSlope.rotateZ(slopeAngle);
  leftSlope.translate(-hw * 0.5, pitchH * 0.5 + 0.05, 0);

  const rightSlope = createBeveledBox(slopeLen, 0.12, totalD + 0.16, bevelSize * 0.5, 1, true);
  rightSlope.rotateZ(-slopeAngle);
  rightSlope.translate(hw * 0.5, pitchH * 0.5 + 0.05, 0);

  const ridgeBeam = makeTranslatedBox(0.24, 0.2, totalD + 0.28, 0, pitchH + 0.1, 0, bevelSize * 0.5, 1);

  return {
    primaryGeo: mergeParts([gable, leftSlope, rightSlope]),
    accentGeo: mergeParts([ridgeBeam])
  };
}

function buildStairs(params, bevelSize, bevelSegs) {
  const width = Number(params.width ?? 1.8);
  const height = Number(params.height ?? 1.5);
  const depth = Number(params.depth ?? 2.4);
  const steps = Math.max(2, Math.min(18, Math.round(params.steps ?? 7)));

  const stepH = height / steps;
  const stepD = depth / steps;

  const primary = [];
  const accent = [];

  for (let i = 0; i < steps; i++) {
    const curH = stepH * (i + 1);
    const cz = -depth / 2 + stepD * (i + 0.5);
    primary.push(makeTranslatedBox(width, curH, stepD + 0.005, 0, curH / 2, cz, bevelSize * 0.6, bevelSegs));
    // Subtle step tread nose in accent color
    accent.push(makeTranslatedBox(width + 0.03, 0.04, 0.08, 0, curH + 0.01, cz - stepD * 0.45, 0, 1));
  }

  // Side stringers
  const stringerW = 0.09;
  const diagLen = Math.hypot(depth, height);
  const angle = Math.atan2(height, depth);
  for (const side of [-1, 1]) {
    const s = createBeveledBox(stringerW, 0.16, diagLen, bevelSize * 0.4, 1, true);
    s.rotateX(-angle);
    s.translate(side * (width / 2 + stringerW / 2), height / 2 + 0.04, 0);
    accent.push(s);
  }

  return { primaryGeo: mergeParts(primary), accentGeo: mergeParts(accent) };
}

function buildChair(params, bevelSize, bevelSegs) {
  const w = Number(params.width ?? 0.56);
  const seatH = Number(params.seatHeight ?? 0.48);
  const backH = Number(params.backHeight ?? 0.52);
  const d = w * 0.92;
  const legT = Math.max(0.035, w * 0.075);

  const primary = [];
  const accent = [];

  // Seat
  primary.push(makeTranslatedBox(w, 0.055, d, 0, seatH, 0, Math.max(0.012, bevelSize), Math.max(1, bevelSegs)));

  // Backrest slats
  primary.push(makeTranslatedBox(w * 0.94, backH * 0.42, 0.045, 0, seatH + backH * 0.72, -d / 2 + 0.03, Math.max(0.01, bevelSize), 1));

  // 4 legs + back posts (metal frame accent)
  const ox = w / 2 - legT * 0.8;
  const oz = d / 2 - legT * 0.8;
  accent.push(makeTranslatedBox(legT, seatH, legT, -ox, seatH / 2, oz));
  accent.push(makeTranslatedBox(legT, seatH, legT, ox, seatH / 2, oz));
  accent.push(makeTranslatedBox(legT, seatH + backH, legT, -ox, (seatH + backH) / 2, -oz));
  accent.push(makeTranslatedBox(legT, seatH + backH, legT, ox, (seatH + backH) / 2, -oz));

  // Under-seat crossbar
  accent.push(makeTranslatedBox(w - legT, 0.035, 0.035, 0, seatH * 0.45, -oz));

  return { primaryGeo: mergeParts(primary), accentGeo: mergeParts(accent) };
}

function buildTree(params) {
  const height = Number(params.height ?? 3.4);
  const crownR = Number(params.crownRadius ?? 1.25);
  const seed = Number(params.seed ?? 7);
  const rand = seededRand(seed);

  const primary = [];
  const accent = [];

  const trunkH = height * 0.56;
  const trunk = new THREE.CylinderGeometry(crownR * 0.14, crownR * 0.24, trunkH, 14);
  trunk.translate(0, trunkH / 2, 0);
  accent.push(trunk);

  // Two stylized branches
  for (let b = 0; b < 2; b++) {
    const br = new THREE.CylinderGeometry(crownR * 0.07, crownR * 0.11, trunkH * 0.45, 10);
    br.rotateZ((b === 0 ? 1 : -1) * 0.52);
    br.rotateY(b * 2.1 + rand() * 0.8);
    br.translate((b === 0 ? -1 : 1) * crownR * 0.28, trunkH * 0.72, 0);
    accent.push(br);
  }

  // Stylized anime foliage clusters (higher subdivision + smooth welded normals)
  const puffs = [
    { x: 0, y: trunkH + crownR * 0.52, z: 0, s: 1.0 },
    { x: crownR * 0.58, y: trunkH + crownR * 0.15, z: crownR * 0.22, s: 0.74 },
    { x: -crownR * 0.55, y: trunkH + crownR * 0.22, z: -crownR * 0.2, s: 0.72 },
    { x: crownR * 0.15, y: trunkH + crownR * 0.25, z: -crownR * 0.58, s: 0.68 },
    { x: -crownR * 0.15, y: trunkH + crownR * 0.18, z: crownR * 0.56, s: 0.68 }
  ];

  for (const p of puffs) {
    const ico = new THREE.IcosahedronGeometry(crownR * p.s * 0.78, 2);
    const pos = ico.attributes.position;
    const jitterByPos = new Map();
    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);
      const key = `${Math.round(vx * 500)},${Math.round(vy * 500)},${Math.round(vz * 500)}`;
      let j = jitterByPos.get(key);
      if (!j) {
        j = [0.9 + rand() * 0.2, 0.86 + rand() * 0.16];
        jitterByPos.set(key, j);
      }
      pos.setXYZ(i, vx * j[0], vy * j[1], vz * j[0]);
    }
    computeSmoothNormals(ico, 85);
    ico.translate(
      p.x + (rand() - 0.5) * 0.18,
      p.y + (rand() - 0.5) * 0.14,
      p.z + (rand() - 0.5) * 0.18
    );
    primary.push(ico);
  }

  return { primaryGeo: mergeParts(primary), accentGeo: mergeParts(accent) };
}

function buildUtilityPole(params, bevelSize) {
  const height = Number(params.height ?? 6.2);
  const armW = Number(params.armWidth ?? 1.9);
  const hasTrafo = Math.round(params.hasTransformer ?? 1) === 1;

  const primary = [];
  const accent = [];

  // Concrete tapered main pole
  const pole = new THREE.CylinderGeometry(0.11, 0.18, height, 20);
  pole.translate(0, height / 2, 0);
  primary.push(pole);

  // Two steel crossarms near top
  const armHeights = [height * 0.88, height * 0.76];
  for (const ay of armHeights) {
    accent.push(makeTranslatedBox(armW, 0.08, 0.09, 0, ay, 0.1, bevelSize * 0.3, 1));
    // Diagonal braces
    for (const side of [-1, 1]) {
      const brace = createBeveledBox(0.035, 0.56, 0.035, 0, 1, true);
      brace.rotateZ(side * 0.78);
      brace.translate(side * 0.26, ay - 0.22, 0.08);
      accent.push(brace);
    }
    // Ceramic insulators on top of crossarm
    for (let k = -1; k <= 1; k++) {
      const ins = new THREE.CylinderGeometry(0.038, 0.048, 0.12, 12);
      ins.translate(k * (armW * 0.38), ay + 0.1, 0.1);
      primary.push(ins);
    }
  }

  // Climbing pegs on upper half
  for (let i = 0; i < 6; i++) {
    const py = height * 0.42 + i * 0.44;
    const side = i % 2 === 0 ? 1 : -1;
    accent.push(makeTranslatedBox(0.16, 0.025, 0.025, side * 0.17, py, 0));
  }

  // Pole-mounted transformer cylinder
  if (hasTrafo) {
    const trafo = new THREE.CylinderGeometry(0.24, 0.24, 0.68, 20);
    trafo.translate(0, height * 0.63, -0.34);
    accent.push(trafo);
    // Support bracket
    accent.push(makeTranslatedBox(0.16, 0.1, 0.34, 0, height * 0.63, -0.18));
  }

  return { primaryGeo: mergeParts(primary), accentGeo: mergeParts(accent) };
}

function buildStreetLamp(params, bevelSize, bevelSegs) {
  const height = Math.max(1.8, Number(params.height ?? 4.4));
  const armLen = Math.max(0.35, Number(params.armLength ?? 1.05));
  const lampStyle = Math.round(params.lampStyle ?? 1) === 2 ? 2 : 1;

  const primary = [];
  const accent = [];

  // Stepped base plinth resting on Y = 0
  const baseFlange = new THREE.CylinderGeometry(0.17, 0.22, 0.14, 16);
  baseFlange.translate(0, 0.07, 0);
  primary.push(baseFlange);

  const basePedestal = new THREE.CylinderGeometry(0.125, 0.16, 0.36, 16);
  basePedestal.translate(0, 0.32, 0);
  primary.push(basePedestal);

  const collarRing = new THREE.CylinderGeometry(0.14, 0.14, 0.07, 16);
  collarRing.translate(0, 0.52, 0);
  primary.push(collarRing);

  // Main tapered steel pole
  const poleStart = 0.54;
  const poleH = Math.max(1.0, height - poleStart);
  const pole = new THREE.CylinderGeometry(0.058, 0.095, poleH, 18);
  pole.translate(0, poleStart + poleH / 2, 0);
  primary.push(pole);

  if (lampStyle === 2) {
    // Classic park / old-town lantern on top of pole
    const neck = new THREE.CylinderGeometry(0.11, 0.07, 0.12, 12);
    neck.translate(0, height + 0.05, 0);
    primary.push(neck);

    const basePlate = new THREE.CylinderGeometry(0.22, 0.17, 0.07, 6);
    basePlate.translate(0, height + 0.14, 0);
    primary.push(basePlate);

    // Glowing lantern glass core (accent)
    const glass = new THREE.CylinderGeometry(0.185, 0.14, 0.44, 6);
    glass.translate(0, height + 0.39, 0);
    accent.push(glass);

    // 4 lantern frame struts around glass
    for (let i = 0; i < 4; i++) {
      const ang = (i * Math.PI) / 2 + Math.PI / 4;
      const strut = createBeveledBox(0.028, 0.48, 0.028, 0, 1, true);
      strut.rotateZ(-0.1);
      strut.rotateY(ang);
      strut.translate(Math.cos(ang) * 0.165, height + 0.39, -Math.sin(ang) * 0.165);
      primary.push(strut);
    }

    // Peaked hexagonal lantern roof + top finial
    const roof = new THREE.CylinderGeometry(0.035, 0.29, 0.22, 6);
    roof.translate(0, height + 0.71, 0);
    primary.push(roof);

    const finial = new THREE.SphereGeometry(0.052, 12, 10);
    finial.translate(0, height + 0.85, 0);
    primary.push(finial);
  } else {
    // Modern streetlamp with angled outreach arm & streamlined lamp head
    const topCap = new THREE.CylinderGeometry(0.072, 0.068, 0.11, 14);
    topCap.translate(0, height + 0.02, 0);
    primary.push(topCap);

    // Angled riser section of arm
    const riseZ = armLen * 0.48;
    const riseY = 0.28;
    const diagLen = Math.hypot(riseZ, riseY);
    const diagAng = Math.atan2(riseY, riseZ);
    const riser = createBeveledBox(0.068, 0.068, diagLen, bevelSize * 0.25, 1, true);
    riser.rotateX(-diagAng);
    riser.translate(0, height - 0.06 + riseY * 0.5, riseZ * 0.5);
    primary.push(riser);

    // Horizontal outreach section of arm
    const horizLen = Math.max(0.2, armLen - riseZ + 0.06);
    const armY = height - 0.06 + riseY;
    primary.push(
      makeTranslatedBox(0.068, 0.068, horizLen, 0, armY, riseZ + horizLen * 0.5 - 0.04, bevelSize * 0.25, 1)
    );

    // Diagonal brace under the arm
    const braceZ = Math.min(0.46, armLen * 0.45);
    const braceY = 0.46;
    const braceLen = Math.hypot(braceZ, braceY);
    const braceAng = Math.atan2(braceY, braceZ);
    const brace = createBeveledBox(0.034, 0.034, braceLen, 0, 1, true);
    brace.rotateX(-braceAng);
    brace.translate(0, height - 0.36 + braceY * 0.35, braceZ * 0.52);
    primary.push(brace);

    // Streamlined lamp head housing (primary)
    const headZ = armLen + 0.14;
    primary.push(makeTranslatedBox(0.32, 0.1, 0.54, 0, armY - 0.01, headZ, Math.max(0.015, bevelSize * 0.5), bevelSegs));
    primary.push(makeTranslatedBox(0.22, 0.055, 0.4, 0, armY + 0.06, headZ - 0.03, Math.max(0.01, bevelSize * 0.3), 1));

    // Glowing diffuser lens tucked underneath the lamp head (accent)
    accent.push(makeTranslatedBox(0.25, 0.065, 0.42, 0, armY - 0.075, headZ + 0.01, Math.max(0.01, bevelSize * 0.3), 1));
  }

  return { primaryGeo: mergeParts(primary), accentGeo: mergeParts(accent) };
}

function buildRock(params) {
  const radius = Number(params.radius ?? 1.0);
  const detail = Math.max(1, Math.min(3, Math.round(params.detail ?? 1)));
  const roughness = Number(params.roughness ?? 0.32);
  const seed = Number(params.seed ?? 12);

  const geo = new THREE.IcosahedronGeometry(radius, detail);
  const pos = geo.attributes.position;

  // Deterministic displacement keyed by vertex position so shared vertices move identically (no splits!)
  const vertexFactors = new Map();
  const rand = seededRand(seed);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const key = `${Math.round(x * 1000)},${Math.round(y * 1000)},${Math.round(z * 1000)}`;
    let factor = vertexFactors.get(key);
    if (factor === undefined) {
      factor = 1 + (rand() * 2 - 1) * roughness;
      vertexFactors.set(key, factor);
    }
    const nx = x * factor * 1.12;
    const ny = Math.max(-radius * 0.25, y * factor * 0.78);
    const nz = z * factor * 0.96;
    pos.setXYZ(i, nx, ny, nz);
  }

  geo.computeBoundingBox();
  const minY = geo.boundingBox.min.y;
  geo.translate(0, -minY, 0);
  geo.computeVertexNormals();

  return { primaryGeo: normalizeGeometry(geo), accentGeo: null };
}

/**
 * Main entry point: builds { primaryGeo, accentGeo } for any AAPimation scene object,
 * applying Bevel, Extrude, and Array modifiers cleanly.
 */
export function buildObjectGeometries(obj) {
  const params = obj.params || {};
  const bevelMod = obj.modifiers?.bevel || {};
  const extrudeMod = obj.modifiers?.extrude || {};
  const arrayMod = obj.modifiers?.array || {};

  const bevelSize = bevelMod.enabled ? Number(bevelMod.size ?? 0.05) : 0;
  const bevelSegs = bevelMod.enabled ? Math.max(1, Math.min(4, Math.round(bevelMod.segments ?? 2))) : 1;

  let result;

  if (obj.type === 'imported' || obj.type === 'custom_mesh') {
    const asset = getAsset(params.assetId);
    if (!asset) {
      const fallback = ensureCleanUVs(createBeveledBox(1.2, 1.2, 1.2, bevelSize, bevelSegs, false), true);
      return { primaryGeo: fallback, accentGeo: null, importedParts: null, uvMode: 'atlas' };
    }
    const baseGeo = asset.combinedGeo ? asset.combinedGeo.clone() : createBeveledBox(1, 1, 1, 0, 1, false);
    if (!asset.hasOriginalUv) {
      ensureCleanUVs(baseGeo, true);
    }
    if (params.smoothShading === true) {
      computeSmoothNormals(baseGeo, 72);
    }
    const arrayed = applyArrayModifier(baseGeo, null, arrayMod);
    const partsOut =
      arrayMod.enabled && (arrayMod.count || 1) > 1
        ? null
        : params.smoothShading === true && asset.parts
          ? asset.parts.map((p) => {
              const g = p.geo.clone();
              computeSmoothNormals(g, 72);
              return { ...p, geo: g, _tempCloned: true };
            })
          : asset.parts;
    return {
      primaryGeo: arrayed.primaryGeo,
      accentGeo: null,
      importedParts: partsOut,
      uvMode: asset.hasOriginalUv ? 'original' : 'atlas'
    };
  }

  if (obj.type === 'extrude' || (extrudeMod.enabled && obj.type === 'box')) {
    const profile = extrudeMod.profile || 'l_shape';
    const depth = Number(extrudeMod.depth ?? 1.0);
    const eb = bevelMod.enabled ? bevelSize : Number(extrudeMod.bevelSize ?? 0.04);
    const w = Number(params.width ?? 1.8);
    const h = Number(params.height ?? 1.6);
    result = {
      primaryGeo: createExtrudedProfileGeometry(profile, w, h, depth, eb, bevelSegs),
      accentGeo: null
    };
  } else {
    switch (obj.type) {
      case 'box': {
        const w = Math.max(0.005, Number(params.width ?? 1.4));
        const h = Math.max(0.005, Number(params.height ?? 1.4));
        const d = Math.max(0.005, Number(params.depth ?? 1.4));
        const taperTop = Math.max(0.01, Number(params.taperTop ?? 1.0));
        const roundness = Math.max(0, Math.min(0.48, Number(params.roundness ?? 0)));
        const effectiveBevel = Math.max(bevelSize, roundness * Math.min(w, h, d));
        const effectiveSegs = roundness > 0.001 ? Math.max(2, bevelSegs) : bevelSegs;
        const geo = createBeveledBox(w, h, d, effectiveBevel, effectiveSegs, false);
        if (Math.abs(taperTop - 1.0) > 0.001) {
          const pos = geo.attributes.position;
          for (let i = 0; i < pos.count; i++) {
            const y = pos.getY(i);
            const t = Math.max(0, Math.min(1, y / h));
            const s = 1 + (taperTop - 1) * t;
            pos.setX(i, pos.getX(i) * s);
            pos.setZ(i, pos.getZ(i) * s);
          }
          pos.needsUpdate = true;
          geo.computeVertexNormals();
        }
        result = { primaryGeo: geo, accentGeo: null };
        break;
      }
      case 'cylinder': {
        const rt = Math.max(0, Number(params.radiusTop ?? 0.65));
        const rb = Math.max(0.005, Number(params.radiusBottom ?? 0.65));
        const h = Math.max(0.005, Number(params.height ?? 1.8));
        const seg = Math.max(3, Math.min(96, Math.round(params.radialSegments ?? 32)));
        const arcDeg = Math.max(5, Math.min(360, Number(params.arcDeg ?? 360)));
        const thetaLength = (arcDeg * Math.PI) / 180;
        const g = new THREE.CylinderGeometry(rt, rb, h, seg, 1, false, 0, thetaLength);
        g.translate(0, h / 2, 0);
        result = { primaryGeo: normalizeGeometry(g), accentGeo: null };
        break;
      }
      case 'sphere': {
        const r = Math.max(0.005, Number(params.radius ?? 0.85));
        const det = Math.max(0, Math.min(5, Math.round(params.detail ?? 3)));
        const sy = Math.max(0.01, Number(params.squashY ?? 1.0));
        const sz = Math.max(0.01, Number(params.squashZ ?? 1.0));
        const segTable = [
          [10, 8],
          [16, 12],
          [24, 18],
          [36, 26],
          [48, 36],
          [64, 48]
        ];
        const [wSeg, hSeg] = segTable[det] || [36, 26];
        const g = new THREE.SphereGeometry(r, wSeg, hSeg);
        if (Math.abs(sy - 1) > 0.001 || Math.abs(sz - 1) > 0.001) {
          g.scale(1, sy, sz);
        }
        g.translate(0, r * sy, 0);
        // SphereGeometry is indexed with smooth radial normals; normalizeGeometry preserves them!
        result = { primaryGeo: normalizeGeometry(g), accentGeo: null };
        break;
      }
      case 'plane': {
        const w = Math.max(0.01, Number(params.width ?? 10));
        const d = Math.max(0.01, Number(params.depth ?? 10));
        const t = Math.max(0.002, Number(params.thickness ?? 0.16));
        result = {
          primaryGeo: createBeveledBox(w, t, d, bevelSize, bevelSegs, false),
          accentGeo: null
        };
        break;
      }
      case 'building':
        result = buildBuilding(params, bevelSize, bevelSegs);
        break;
      case 'roof':
        result = buildRoof(params, bevelSize, bevelSegs);
        break;
      case 'stairs':
        result = buildStairs(params, bevelSize, bevelSegs);
        break;
      case 'chair':
        result = buildChair(params, bevelSize, bevelSegs);
        break;
      case 'tree':
        result = buildTree(params);
        break;
      case 'utility_pole':
        result = buildUtilityPole(params, bevelSize);
        break;
      case 'streetlamp':
        result = buildStreetLamp(params, bevelSize, bevelSegs);
        break;
      case 'rock':
        result = buildRock(params);
        break;
      default:
        result = {
          primaryGeo: createBeveledBox(1.2, 1.2, 1.2, bevelSize, bevelSegs, false),
          accentGeo: null
        };
    }
  }

  const arrayed = applyArrayModifier(result.primaryGeo, result.accentGeo, arrayMod);
  if (arrayed.primaryGeo) arrayed.primaryGeo = ensureCleanUVs(arrayed.primaryGeo, true);
  if (arrayed.accentGeo) arrayed.accentGeo = ensureCleanUVs(arrayed.accentGeo, true);
  return { ...arrayed, importedParts: null, uvMode: 'atlas' };
}
