import * as THREE from 'three';

let animIdSeq = 1;
export function nextAnimId(prefix = 'an') {
  animIdSeq += 1;
  return `${prefix}_${Date.now().toString(36)}_${animIdSeq}`;
}

export const SKYBOX_PRESETS = [
  {
    id: 'anime_day',
    name: 'Anime Tag',
    params: {
      zenith: '#1d5bbf',
      horizon: '#8ed2ff',
      ground: '#3c5268',
      sunAzimuth: 42,
      sunElevation: 48,
      sunColor: '#fff6d6',
      sunSize: 0.055,
      cloudDensity: 0.55,
      cloudColor: '#ffffff',
      starDensity: 0
    }
  },
  {
    id: 'golden_sunset',
    name: 'Sonnenuntergang',
    params: {
      zenith: '#251a4a',
      horizon: '#ff7e47',
      ground: '#2b1b28',
      sunAzimuth: 205,
      sunElevation: 12,
      sunColor: '#ffcf70',
      sunSize: 0.085,
      cloudDensity: 0.65,
      cloudColor: '#ffb58a',
      starDensity: 0.15
    }
  },
  {
    id: 'sakura_dusk',
    name: 'Sakura Dämmerung',
    params: {
      zenith: '#2d1c48',
      horizon: '#f497b6',
      ground: '#261b30',
      sunAzimuth: 145,
      sunElevation: 18,
      sunColor: '#ffe0ec',
      sunSize: 0.07,
      cloudDensity: 0.45,
      cloudColor: '#ffd4e6',
      starDensity: 0.28
    }
  },
  {
    id: 'starry_night',
    name: 'Sternennacht',
    params: {
      zenith: '#050816',
      horizon: '#162447',
      ground: '#0a0d16',
      sunAzimuth: 310,
      sunElevation: 34,
      sunColor: '#dceeff',
      sunSize: 0.048,
      cloudDensity: 0.2,
      cloudColor: '#3a4b6e',
      starDensity: 0.92
    }
  },
  {
    id: 'cyber_neon',
    name: 'Cyberpunk Neon',
    params: {
      zenith: '#0b0620',
      horizon: '#5b146e',
      ground: '#0b1828',
      sunAzimuth: 180,
      sunElevation: 14,
      sunColor: '#ff4fd8',
      sunSize: 0.095,
      cloudDensity: 0.35,
      cloudColor: '#66d9ff',
      starDensity: 0.45
    }
  },
  {
    id: 'studio_neutral',
    name: 'Studio Neutral',
    params: {
      zenith: '#262b36',
      horizon: '#3c4352',
      ground: '#1a1d24',
      sunAzimuth: 45,
      sunElevation: 62,
      sunColor: '#ffffff',
      sunSize: 0.03,
      cloudDensity: 0,
      cloudColor: '#ffffff',
      starDensity: 0
    }
  }
];

export const COLOR_FILTERS = [
  { id: 'none', name: 'Aus (Original)', css: 'none' },
  { id: 'anime', name: 'Anime Lebendig', css: 'contrast(1.07) saturate(1.22) brightness(1.03)' },
  { id: 'cinema_warm', name: 'Kino Warm', css: 'contrast(1.1) saturate(1.08) sepia(0.16) hue-rotate(-6deg)' },
  { id: 'moon_cold', name: 'Mondlicht Kalt', css: 'contrast(1.08) saturate(0.88) hue-rotate(12deg) brightness(0.96)' },
  { id: 'night', name: 'Nacht-Stimmung', css: 'contrast(1.16) brightness(0.82) saturate(0.82) hue-rotate(16deg)' }
];

export const PARTICLE_TYPES = [
  { id: 'none', name: 'Aus' },
  { id: 'sakura', name: 'Sakura-Blüten' },
  { id: 'rain', name: 'Regen' },
  { id: 'snow', name: 'Schnee' },
  { id: 'fireflies', name: 'Glühwürmchen / Funken' }
];

export function createDefaultSkybox(presetId = 'anime_day') {
  const preset = SKYBOX_PRESETS.find((p) => p.id === presetId) || SKYBOX_PRESETS[0];
  return {
    mode: 'preset', // 'preset' | 'editor' | 'image'
    presetId: preset.id,
    imageDataUrl: null,
    imageName: '',
    rotationY: 0,
    exposure: 1.0,
    params: { ...preset.params }
  };
}

export function createDefaultEffects() {
  return {
    fogEnabled: false,
    fogColor: '#9fbce0',
    fogNear: 10,
    fogFar: 46,
    bloomEnabled: false,
    bloomStrength: 0.45,
    vignetteEnabled: false,
    vignetteStrength: 0.38,
    particlesType: 'none',
    particlesDensity: 0.55,
    colorFilter: 'none'
  };
}

export const PHOTO_ASPECT_RATIOS = [
  { id: '16:9', label: '16:9 (Breitbild)', ratio: 16 / 9 },
  { id: '3:4', label: '3:4 (Hochformat)', ratio: 3 / 4 },
  { id: '4:3', label: '4:3 (Klassisch)', ratio: 4 / 3 },
  { id: '1:1', label: '1:1 (Quadrat)', ratio: 1 },
  { id: '9:16', label: '9:16 (Vertikal / Story)', ratio: 9 / 16 },
  { id: '21:9', label: '21:9 (Kino-Widescreen)', ratio: 21 / 9 }
];

export const PHOTO_RES_TIERS = [
  { id: 'hd', label: 'HD (Schnell)', longEdge: 1280 },
  { id: 'fhd', label: 'Full-HD (Standard)', longEdge: 1920 },
  { id: '4k', label: '4K / Ultra (Hoch)', longEdge: 3840 },
  { id: 'custom', label: 'Eigene Auflösung', longEdge: null }
];

export function getPhotoAspectNumber(aspectId = '16:9') {
  const found = PHOTO_ASPECT_RATIOS.find((a) => a.id === aspectId);
  return found ? found.ratio : 16 / 9;
}

export function computePhotoResolution(aspectId = '16:9', resTier = 'fhd') {
  const ratio = getPhotoAspectNumber(aspectId);
  const tier = PHOTO_RES_TIERS.find((t) => t.id === resTier);
  const longEdge = tier?.longEdge || 1920;
  let w;
  let h;
  if (ratio >= 1) {
    w = longEdge;
    h = Math.round(longEdge / ratio);
  } else {
    h = longEdge;
    w = Math.round(longEdge * ratio);
  }
  // Keep even pixel dimensions
  w = Math.max(64, Math.round(w / 2) * 2);
  h = Math.max(64, Math.round(h / 2) * 2);
  return { width: w, height: h };
}

export function createDefaultPhotoConfig(overrides = {}) {
  const aspectRatio = overrides.aspectRatio || '16:9';
  const resTier = overrides.resTier || 'fhd';
  const dims = computePhotoResolution(aspectRatio, resTier);
  return {
    aspectRatio,
    resTier,
    width: overrides.width || dims.width,
    height: overrides.height || dims.height,
    format: overrides.format === 'jpg' ? 'jpg' : 'png',
    jpgQuality: overrides.jpgQuality ?? 0.92,
    exposure: overrides.exposure ?? 1.0,
    contrast: overrides.contrast ?? 1.0,
    saturation: overrides.saturation ?? 1.0,
    softFocus: overrides.softFocus ?? 0,
    filmGrain: overrides.filmGrain ?? 0,
    chromaticAberration: overrides.chromaticAberration ?? 0
  };
}

export function createDefaultGlobalLight() {
  return {
    enabled: true,
    sunAzimuth: 42,
    sunElevation: 52,
    sunIntensity: 1.3,
    sunColor: '#fff8ec',
    ambientIntensity: 0.52,
    hemiIntensity: 0.42
  };
}

export function createAnimCamera(name = 'Haupt-Kamera', overrides = {}) {
  return {
    id: overrides.id || nextAnimId('cam'),
    name,
    isMain: Boolean(overrides.isMain),
    captureMode: overrides.captureMode === 'photo' ? 'photo' : 'video', // 'video' | 'photo'
    photo: createDefaultPhotoConfig(overrides.photo || {}),
    color: overrides.color || (overrides.isMain ? '#e5a93c' : '#38bdf8'),
    position: overrides.position ? [...overrides.position] : [0, 1.55, 4.6],
    target: overrides.target ? [...overrides.target] : [0, 1.05, 0],
    fov: overrides.fov ?? 42,
    roll: overrides.roll ?? 0,
    visible: overrides.visible ?? true
  };
}

export function createAnimLight(type = 'point', existingLights = [], overrides = {}) {
  const labelMap = { point: 'Punktlicht', spot: 'Spotlicht', directional: 'Sonnenlicht' };
  const base = overrides.name || labelMap[type] || 'Licht';
  const count = existingLights.filter((l) => l.type === type).length + 1;
  return {
    id: overrides.id || nextAnimId('lgt'),
    name: overrides.name || `${base} ${count}`,
    type, // 'point' | 'spot' | 'directional'
    enabled: overrides.enabled ?? true,
    color: overrides.color || (type === 'spot' ? '#ffe5b4' : type === 'directional' ? '#ffffff' : '#8ad8ff'),
    intensity: overrides.intensity ?? (type === 'point' ? 2.4 : type === 'spot' ? 3.2 : 1.1),
    distance: overrides.distance ?? 18,
    angleDeg: overrides.angleDeg ?? 35,
    position: overrides.position ? [...overrides.position] : [2.2, 2.8, 2.2],
    target: overrides.target ? [...overrides.target] : [0, 1.0, 0]
  };
}

export function createSubScene(title = 'Unterszene 1', overrides = {}) {
  const mainCam = createAnimCamera('Haupt-Kamera', { isMain: true });
  return {
    id: overrides.id || nextAnimId('sub'),
    title,
    actors: overrides.actors || [],
    cameras: overrides.cameras || [mainCam],
    lights: overrides.lights || [],
    globalLight: { ...createDefaultGlobalLight(), ...(overrides.globalLight || {}) },
    skybox: overrides.skybox ? JSON.parse(JSON.stringify(overrides.skybox)) : createDefaultSkybox('anime_day'),
    effects: { ...createDefaultEffects(), ...(overrides.effects || {}) },
    timeline: {
      fps: 24,
      durationFrames: 120,
      currentFrame: 0,
      loop: true,
      interpolation: 'smooth', // 'smooth' | 'linear' | 'step'
      cameraCuts: [{ frame: 0, cameraId: mainCam.id }],
      keyframes: {}, // trackKey -> [{ frame, value }]
      ...(overrides.timeline || {})
    }
  };
}

export function createAnimationWindow(title = 'Animation', customSubScenes = null) {
  const sub1 = createSubScene('Unterszene 1');
  const subScenes = customSubScenes && customSubScenes.length > 0 ? customSubScenes : [sub1];
  return {
    id: nextAnimId('win_anim'),
    kind: 'animation',
    title,
    subScenes,
    activeSubSceneId: subScenes[0].id,
    activeViewCameraId: 'view', // 'view' (free Work Camera) or a scene camera id
    toolMode: 'object', // 'object' | 'pose'
    gizmoMode: 'translate', // 'translate' | 'rotate' | 'scale'
    selectedKind: 'camera', // 'actor' | 'camera' | 'light' | null
    selectedId: subScenes[0].cameras[0]?.id || null,
    selectedBoneName: null,
    autoKey: false,
    showBones: true,
    showGrid: true,
    rightTab: 'inspector', // 'inspector' | 'skybox' | 'effects'
    past: [],
    future: []
  };
}

/**
 * Standard VRM / Blendshape Mouth Visemes & Facial Expression Presets
 */
export const MESH_EXPRESSION_PRESETS = [
  // Mouth visemes (Lip-Sync)
  { id: 'a', label: 'A', group: 'mouth', title: 'Mundform A (Lip-Sync)' },
  { id: 'e', label: 'E', group: 'mouth', title: 'Mundform E (Lip-Sync)' },
  { id: 'i', label: 'I', group: 'mouth', title: 'Mundform I (Lip-Sync)' },
  { id: 'o', label: 'O', group: 'mouth', title: 'Mundform O (Lip-Sync)' },
  { id: 'u', label: 'U', group: 'mouth', title: 'Mundform U (Lip-Sync)' },
  // Facial expressions
  { id: 'smile', label: 'Lächeln', icon: '😊', group: 'expression', title: 'Lächeln / Freude (Joy / Happy)' },
  { id: 'blink', label: 'Augen zu', icon: '😌', group: 'expression', title: 'Augen schließen / Blinzeln (Blink)' },
  { id: 'sad', label: 'Traurig', icon: '😢', group: 'expression', title: 'Trauriger Ausdruck (Sad / Sorrow)' },
  { id: 'angry', label: 'Wütend', icon: '😠', group: 'expression', title: 'Wütender Ausdruck (Angry)' },
  { id: 'surprised', label: 'Überrascht', icon: '😲', group: 'expression', title: 'Überraschter Ausdruck (Surprised)' }
];

/**
 * Humanoid Bone Matching & Optional Starter Poses (VRM 0.x/1.0, Mixamo, Blender/FBX)
 */
const HUMANOID_PATTERNS = {
  hips: /(^|[_:.\-\s])(hips|pelvis|j_bip_c_hips|root_hips)($|[_:.\-\s])/i,
  spine: /(^|[_:.\-\s])(spine|j_bip_c_spine)($|[_:.\-\s])/i,
  chest: /(^|[_:.\-\s])(chest|spine1|spine2|upperchest|j_bip_c_chest|j_bip_c_upperchest)($|[_:.\-\s])/i,
  neck: /(^|[_:.\-\s])(neck|j_bip_c_neck)($|[_:.\-\s])/i,
  head: /(^|[_:.\-\s])(head|j_bip_c_head)($|[_:.\-\s])/i,
  leftUpperArm: /(j_bip_l_upperarm|left.?upper.?arm|left.?arm$|upperarm.?l$|arm.?l$|l.?upper.?arm)/i,
  rightUpperArm: /(j_bip_r_upperarm|right.?upper.?arm|right.?arm$|upperarm.?r$|arm.?r$|r.?upper.?arm)/i,
  leftLowerArm: /(j_bip_l_lowerarm|left.?lower.?arm|left.?fore.?arm|lowerarm.?l$|forearm.?l$|l.?lower.?arm)/i,
  rightLowerArm: /(j_bip_r_lowerarm|right.?lower.?arm|right.?fore.?arm|lowerarm.?r$|forearm.?r$|r.?lower.?arm)/i,
  leftHand: /(j_bip_l_hand|left.?hand|hand.?l$)/i,
  rightHand: /(j_bip_r_hand|right.?hand|hand.?r$)/i,
  leftUpperLeg: /(j_bip_l_upperleg|left.?up.?leg|left.?upper.?leg|left.?thigh|thigh.?l$|upperleg.?l$)/i,
  rightUpperLeg: /(j_bip_r_upperleg|right.?up.?leg|right.?upper.?leg|right.?thigh|thigh.?r$|upperleg.?r$)/i,
  leftLowerLeg: /(j_bip_l_lowerleg|left.?leg$|left.?shin|left.?calf|lowerleg.?l$|shin.?l$)/i,
  rightLowerLeg: /(j_bip_r_lowerleg|right.?leg$|right.?shin|right.?calf|lowerleg.?r$|shin.?r$)/i
};

const FRIENDLY_LABELS = {
  hips: 'Hüfte',
  spine: 'Wirbelsäule',
  chest: 'Brust',
  neck: 'Hals',
  head: 'Kopf',
  leftUpperArm: 'Oberarm (L)',
  rightUpperArm: 'Oberarm (R)',
  leftLowerArm: 'Unterarm (L)',
  rightLowerArm: 'Unterarm (R)',
  leftHand: 'Hand (L)',
  rightHand: 'Hand (R)',
  leftUpperLeg: 'Oberschenkel (L)',
  rightUpperLeg: 'Oberschenkel (R)',
  leftLowerLeg: 'Unterschenkel (L)',
  rightLowerLeg: 'Unterschenkel (R)'
};

export function matchHumanoidRole(boneName) {
  const n = String(boneName || '');
  for (const [role, regex] of Object.entries(HUMANOID_PATTERNS)) {
    if (regex.test(n)) return role;
  }
  return null;
}

export function getFriendlyBoneLabel(boneName) {
  const role = matchHumanoidRole(boneName);
  if (role && FRIENDLY_LABELS[role]) {
    return `${FRIENDLY_LABELS[role]} · ${boneName}`;
  }
  return boneName;
}

export const STARTER_POSES = [
  { id: 't_pose', name: 'T-Pose (Reset)', offsetsDeg: {} },
  {
    id: 'relaxed',
    name: 'Entspannt',
    offsetsDeg: {
      leftUpperArm: [0, 0, -58],
      rightUpperArm: [0, 0, 58],
      leftLowerArm: [0, 12, -10],
      rightLowerArm: [0, -12, 10],
      head: [4, -6, 2]
    }
  },
  {
    id: 'wave',
    name: 'Winken',
    offsetsDeg: {
      leftUpperArm: [0, 0, -62],
      leftLowerArm: [0, 14, -8],
      rightUpperArm: [-20, 0, -42],
      rightLowerArm: [0, 0, -58],
      rightHand: [0, 0, -18],
      head: [-4, 10, -8],
      chest: [0, 6, -4]
    }
  },
  {
    id: 'walk_a',
    name: 'Gehen (Schritt L)',
    offsetsDeg: {
      leftUpperLeg: [-28, 0, 0],
      leftLowerLeg: [18, 0, 0],
      rightUpperLeg: [24, 0, 0],
      rightLowerLeg: [26, 0, 0],
      leftUpperArm: [24, 0, -54],
      leftLowerArm: [-24, 0, 0],
      rightUpperArm: [-26, 0, 54],
      rightLowerArm: [-32, 0, 0],
      spine: [6, 8, 0]
    }
  },
  {
    id: 'walk_b',
    name: 'Gehen (Schritt R)',
    offsetsDeg: {
      rightUpperLeg: [-28, 0, 0],
      rightLowerLeg: [18, 0, 0],
      leftUpperLeg: [24, 0, 0],
      leftLowerLeg: [26, 0, 0],
      rightUpperArm: [24, 0, 54],
      rightLowerArm: [-24, 0, 0],
      leftUpperArm: [-26, 0, -54],
      leftLowerArm: [-32, 0, 0],
      spine: [6, -8, 0]
    }
  },
  {
    id: 'sit',
    name: 'Sitzen',
    offsetsDeg: {
      leftUpperLeg: [-86, 0, 4],
      rightUpperLeg: [-86, 0, -4],
      leftLowerLeg: [86, 0, 0],
      rightLowerLeg: [86, 0, 0],
      leftUpperArm: [12, 0, -52],
      rightUpperArm: [12, 0, 52],
      leftLowerArm: [-34, 18, 0],
      rightLowerArm: [-34, -18, 0],
      spine: [5, 0, 0]
    }
  },
  {
    id: 'jump',
    name: 'Sprung / Jubel',
    offsetsDeg: {
      leftUpperArm: [-18, 0, 58],
      rightUpperArm: [-18, 0, -58],
      leftLowerArm: [0, 0, 20],
      rightLowerArm: [0, 0, -20],
      leftUpperLeg: [-36, 0, 6],
      leftLowerLeg: [62, 0, 0],
      rightUpperLeg: [14, 0, -6],
      rightLowerLeg: [48, 0, 0],
      chest: [-10, 0, 0],
      head: [-12, 0, 0]
    }
  }
];

/**
 * Computes a pose quaternion map `{ [boneName]: [qx, qy, qz, qw] }` from a starter pose preset,
 * applied relative to each bone's rest quaternion.
 */
export function buildPoseMapFromPreset(presetId, boneInfos) {
  const preset = STARTER_POSES.find((p) => p.id === presetId);
  if (!preset || !Array.isArray(boneInfos)) return {};
  if (preset.id === 't_pose') return {};

  const out = {};
  const qRest = new THREE.Quaternion();
  const qDelta = new THREE.Quaternion();
  const euler = new THREE.Euler();

  for (const b of boneInfos) {
    const role = matchHumanoidRole(b.name);
    if (!role || !preset.offsetsDeg[role]) continue;
    const [dx, dy, dz] = preset.offsetsDeg[role];
    euler.set(
      THREE.MathUtils.degToRad(dx),
      THREE.MathUtils.degToRad(dy),
      THREE.MathUtils.degToRad(dz),
      'XYZ'
    );
    qDelta.setFromEuler(euler);
    if (Array.isArray(b.restQuat) && b.restQuat.length === 4) {
      qRest.set(b.restQuat[0], b.restQuat[1], b.restQuat[2], b.restQuat[3]);
    } else {
      qRest.identity();
    }
    qRest.multiply(qDelta).normalize();
    out[b.name] = [
      Number(qRest.x.toFixed(5)),
      Number(qRest.y.toFixed(5)),
      Number(qRest.z.toFixed(5)),
      Number(qRest.w.toFixed(5))
    ];
  }
  return out;
}
