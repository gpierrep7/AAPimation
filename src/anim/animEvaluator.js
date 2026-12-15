import * as THREE from 'three';

function applyEasing(t, mode) {
  const c = Math.max(0, Math.min(1, t));
  if (mode === 'step') return 0;
  if (mode === 'smooth') return c * c * (3 - 2 * c);
  return c;
}

function lerpArray(a, b, t) {
  const out = new Array(a.length);
  for (let i = 0; i < a.length; i++) {
    out[i] = a[i] + (b[i] - a[i]) * t;
  }
  return out;
}

function lerpHexColor(hexA, hexB, t) {
  const cA = new THREE.Color(hexA || '#ffffff');
  const cB = new THREE.Color(hexB || '#ffffff');
  cA.lerp(cB, t);
  return '#' + cA.getHexString();
}

const _qA = new THREE.Quaternion();
const _qB = new THREE.Quaternion();
const _qOut = new THREE.Quaternion();

function slerpQuatArray(qA, qB, t) {
  _qA.set(qA[0], qA[1], qA[2], qA[3]).normalize();
  _qB.set(qB[0], qB[1], qB[2], qB[3]).normalize();
  _qOut.slerpQuaternions(_qA, _qB, t);
  return [_qOut.x, _qOut.y, _qOut.z, _qOut.w];
}

function findSurroundingKeys(keys, frame) {
  if (!keys || keys.length === 0) return null;
  if (keys.length === 1 || frame <= keys[0].frame) {
    return { a: keys[0], b: keys[0], alpha: 0 };
  }
  const last = keys[keys.length - 1];
  if (frame >= last.frame) {
    return { a: last, b: last, alpha: 0 };
  }
  for (let i = 0; i < keys.length - 1; i++) {
    const k0 = keys[i];
    const k1 = keys[i + 1];
    if (frame >= k0.frame && frame <= k1.frame) {
      const span = Math.max(1e-6, k1.frame - k0.frame);
      return { a: k0, b: k1, alpha: (frame - k0.frame) / span };
    }
  }
  return { a: last, b: last, alpha: 0 };
}

function evaluateActorTransformKeys(keys, frame, fallback, interpMode) {
  const pair = findSurroundingKeys(keys, frame);
  if (!pair) return fallback;
  const t = applyEasing(pair.alpha, interpMode);
  if (t <= 0) return pair.a.value;
  if (t >= 1) return pair.b.value;
  return {
    position: lerpArray(pair.a.value.position, pair.b.value.position, t),
    rotation: lerpArray(pair.a.value.rotation, pair.b.value.rotation, t),
    scale: lerpArray(pair.a.value.scale, pair.b.value.scale, t)
  };
}

function evaluatePoseKeys(keys, frame, fallbackPose, interpMode) {
  const pair = findSurroundingKeys(keys, frame);
  if (!pair) return fallbackPose || {};
  const t = applyEasing(pair.alpha, interpMode);
  const poseA = pair.a.value || {};
  const poseB = pair.b.value || {};
  if (t <= 0) return poseA;
  if (t >= 1) return poseB;

  const allBones = new Set([...Object.keys(poseA), ...Object.keys(poseB)]);
  const out = {};
  for (const bn of allBones) {
    const qa = poseA[bn];
    const qb = poseB[bn];
    if (qa && qb) {
      out[bn] = slerpQuatArray(qa, qb, t);
    } else if (qa) {
      out[bn] = slerpQuatArray(qa, [0, 0, 0, 1], t);
    } else if (qb) {
      out[bn] = slerpQuatArray([0, 0, 0, 1], qb, t);
    }
  }
  return out;
}

function evaluateCameraKeys(keys, frame, fallback, interpMode) {
  const pair = findSurroundingKeys(keys, frame);
  if (!pair) return fallback;
  const t = applyEasing(pair.alpha, interpMode);
  if (t <= 0) return pair.a.value;
  if (t >= 1) return pair.b.value;
  return {
    position: lerpArray(pair.a.value.position, pair.b.value.position, t),
    target: lerpArray(pair.a.value.target, pair.b.value.target, t),
    fov: pair.a.value.fov + (pair.b.value.fov - pair.a.value.fov) * t,
    roll: (pair.a.value.roll || 0) + ((pair.b.value.roll || 0) - (pair.a.value.roll || 0)) * t
  };
}

function evaluateLightKeys(keys, frame, fallback, interpMode) {
  const pair = findSurroundingKeys(keys, frame);
  if (!pair) return fallback;
  const t = applyEasing(pair.alpha, interpMode);
  if (t <= 0) return pair.a.value;
  if (t >= 1) return pair.b.value;
  return {
    position: lerpArray(pair.a.value.position, pair.b.value.position, t),
    target: lerpArray(pair.a.value.target || [0, 0, 0], pair.b.value.target || [0, 0, 0], t),
    intensity: pair.a.value.intensity + (pair.b.value.intensity - pair.a.value.intensity) * t,
    color: lerpHexColor(pair.a.value.color, pair.b.value.color, t)
  };
}

function evaluateGlobalLightKeys(keys, frame, fallback, interpMode) {
  const base = {
    enabled: fallback?.enabled !== false,
    sunAzimuth: fallback?.sunAzimuth ?? 42,
    sunElevation: fallback?.sunElevation ?? 52,
    sunIntensity: fallback?.sunIntensity ?? 1.3,
    sunColor: fallback?.sunColor || '#fff8ec',
    ambientIntensity: fallback?.ambientIntensity ?? 0.52,
    hemiIntensity: fallback?.hemiIntensity ?? 0.42
  };
  const pair = findSurroundingKeys(keys, frame);
  if (!pair) return base;
  const t = applyEasing(pair.alpha, interpMode);
  const a = { ...base, ...(pair.a.value || {}) };
  const b = { ...base, ...(pair.b.value || {}) };
  if (t <= 0) return a;
  if (t >= 1) return b;
  const aOn = a.enabled !== false;
  const bOn = b.enabled !== false;
  return {
    enabled: t < 0.5 ? aOn : bOn,
    sunAzimuth: a.sunAzimuth + (b.sunAzimuth - a.sunAzimuth) * t,
    sunElevation: a.sunElevation + (b.sunElevation - a.sunElevation) * t,
    sunIntensity: (aOn ? a.sunIntensity : 0) + ((bOn ? b.sunIntensity : 0) - (aOn ? a.sunIntensity : 0)) * t,
    sunColor: lerpHexColor(a.sunColor, b.sunColor, t),
    ambientIntensity: (aOn ? a.ambientIntensity : 0) + ((bOn ? b.ambientIntensity : 0) - (aOn ? a.ambientIntensity : 0)) * t,
    hemiIntensity: (aOn ? a.hemiIntensity : 0) + ((bOn ? b.hemiIntensity : 0) - (aOn ? a.hemiIntensity : 0)) * t
  };
}

/**
 * Resolves which scene camera is active at `frame` according to the timeline's Camera Cut track.
 */
export function resolveActiveCameraIdAtFrame(subScene, frame) {
  const cuts = subScene?.timeline?.cameraCuts || [];
  const validCamIds = new Set((subScene?.cameras || []).map((c) => c.id));
  let chosen = subScene?.cameras?.[0]?.id || null;
  const sorted = [...cuts].sort((a, b) => a.frame - b.frame);
  for (const cut of sorted) {
    if (cut.frame <= frame && validCamIds.has(cut.cameraId)) {
      chosen = cut.cameraId;
    }
  }
  return chosen;
}

/**
 * Pure deterministic evaluator for any sub-scene at any frame (supports fractional frames too).
 * Used identically for live viewport scrubbing, playback, and frame-by-frame clip rendering.
 */
export function evaluateSubSceneAtFrame(subScene, frame) {
  const tl = subScene?.timeline || {};
  const kf = tl.keyframes || {};
  const interp = tl.interpolation || 'smooth';

  const actors = {};
  for (const actor of subScene.actors || []) {
    const trKeys = kf[`actor:${actor.id}:transform`];
    const poseKeys = kf[`actor:${actor.id}:pose`];
    const tr = evaluateActorTransformKeys(
      trKeys,
      frame,
      { position: actor.position, rotation: actor.rotation, scale: actor.scale },
      interp
    );
    const pose = evaluatePoseKeys(poseKeys, frame, actor.bonePose || {}, interp);
    actors[actor.id] = {
      position: tr.position,
      rotation: tr.rotation,
      scale: tr.scale,
      bonePose: pose,
      visible: actor.visible !== false
    };
  }

  const cameras = {};
  for (const cam of subScene.cameras || []) {
    const camKeys = kf[`camera:${cam.id}`];
    const cVal = evaluateCameraKeys(
      camKeys,
      frame,
      { position: cam.position, target: cam.target, fov: cam.fov, roll: cam.roll || 0 },
      interp
    );
    cameras[cam.id] = cVal;
  }

  const lights = {};
  for (const lgt of subScene.lights || []) {
    const lKeys = kf[`light:${lgt.id}`];
    const lVal = evaluateLightKeys(
      lKeys,
      frame,
      { position: lgt.position, target: lgt.target, intensity: lgt.intensity, color: lgt.color },
      interp
    );
    lights[lgt.id] = lVal;
  }

  const globalLight = evaluateGlobalLightKeys(
    kf.globalLight,
    frame,
    subScene.globalLight,
    interp
  );

  const activeCutCameraId = resolveActiveCameraIdAtFrame(subScene, frame);

  return {
    frame,
    timeSec: frame / Math.max(1, Number(tl.fps) || 24),
    actors,
    cameras,
    lights,
    globalLight,
    activeCutCameraId
  };
}

export function formatTimecode(frame, fps = 24) {
  const safeFps = Math.max(1, Math.round(fps));
  const f = Math.max(0, Math.round(frame));
  const totalSec = Math.floor(f / safeFps);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const remFrames = f % safeFps;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(remFrames).padStart(2, '0')}`;
}
