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

function unpackBoneEntry(entry) {
  if (!entry) return null;
  if (Array.isArray(entry) && entry.length === 4) {
    return { q: entry, p: null, s: null };
  }
  if (typeof entry === 'object') {
    return {
      q: Array.isArray(entry.q) && entry.q.length === 4 ? entry.q : null,
      p: Array.isArray(entry.p) && entry.p.length === 3 ? entry.p : null,
      s: Array.isArray(entry.s) && entry.s.length === 3 ? entry.s : null
    };
  }
  return null;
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
    const a = unpackBoneEntry(poseA[bn]);
    const b = unpackBoneEntry(poseB[bn]);
    if (!a && !b) continue;

    let q = null;
    if (a?.q && b?.q) {
      q = slerpQuatArray(a.q, b.q, t);
    } else if (a?.q) {
      q = slerpQuatArray(a.q, [0, 0, 0, 1], t);
    } else if (b?.q) {
      q = slerpQuatArray([0, 0, 0, 1], b.q, t);
    }

    const p =
      a?.p && b?.p
        ? lerpArray(a.p, b.p, t)
        : a?.p
          ? a.p
          : b?.p
            ? b.p
            : null;

    const s =
      a?.s && b?.s
        ? lerpArray(a.s, b.s, t)
        : a?.s
          ? lerpArray(a.s, [1, 1, 1], t)
          : b?.s
            ? lerpArray([1, 1, 1], b.s, t)
            : null;

    if (p || s) {
      out[bn] = { q, p, s };
    } else if (q) {
      out[bn] = q;
    }
  }
  return out;
}

function evaluateMorphKeys(keys, frame, fallbackMorphs, interpMode) {
  const pair = findSurroundingKeys(keys, frame);
  if (!pair) return fallbackMorphs || {};
  const t = applyEasing(pair.alpha, interpMode);
  const mA = pair.a.value || {};
  const mB = pair.b.value || {};
  if (t <= 0) return mA;
  if (t >= 1) return mB;

  const allKeys = new Set([...Object.keys(mA), ...Object.keys(mB)]);
  const out = {};
  for (const k of allKeys) {
    const vA = Number(mA[k]) || 0;
    const vB = Number(mB[k]) || 0;
    const v = vA + (vB - vA) * t;
    if (v > 0.0005) out[k] = Math.min(1, v);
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

function cloneJson(v) {
  return JSON.parse(JSON.stringify(v));
}

export function markTrackLiveEdit(subScene, trackKey) {
  if (!subScene?.timeline || !trackKey) return;
  const f = Math.round(subScene.timeline.currentFrame || 0);
  if (!subScene.timeline.liveEdits || Math.round(subScene.timeline.liveEdits.frame) !== f) {
    subScene.timeline.liveEdits = { frame: f, tracks: {} };
  }
  if (!subScene.timeline.liveEdits.tracks) {
    subScene.timeline.liveEdits.tracks = {};
  }
  subScene.timeline.liveEdits.tracks[trackKey] = true;
}

export function clearTrackLiveEdit(subScene, trackKey = null) {
  if (!subScene?.timeline?.liveEdits) return;
  if (!trackKey) {
    subScene.timeline.liveEdits = null;
    return;
  }
  if (subScene.timeline.liveEdits.tracks) {
    delete subScene.timeline.liveEdits.tracks[trackKey];
    if (Object.keys(subScene.timeline.liveEdits.tracks).length === 0) {
      subScene.timeline.liveEdits = null;
    }
  }
}

export function hasLiveTrackEdit(subScene, trackKey, frame = null) {
  const le = subScene?.timeline?.liveEdits;
  if (!le || !le.tracks) return false;
  const targetF = frame === null ? Math.round(subScene?.timeline?.currentFrame || 0) : Math.round(frame);
  if (Math.round(le.frame) !== targetF) return false;
  return Boolean(le.tracks[trackKey]);
}

/**
 * Pure deterministic evaluator for any sub-scene at any frame (supports fractional frames too).
 * Used identically for live viewport scrubbing, playback, and frame-by-frame clip rendering.
 * Pass `{ useLiveEdits: true }` ONLY in paused live-editing previews so unkeyed edits on the
 * current frame stay visible instead of snapping back to earlier keyframes.
 */
export function evaluateSubSceneAtFrame(subScene, frame, opts = {}) {
  const tl = subScene?.timeline || {};
  const kf = tl.keyframes || {};
  const interp = tl.interpolation || 'smooth';
  const useLiveEdits = Boolean(opts?.useLiveEdits);
  const live = useLiveEdits ? tl.liveEdits : null;
  const liveActive = Boolean(live && live.tracks && Math.round(frame) === Math.round(live.frame));
  const useLive = (trackKey) => Boolean(liveActive && live.tracks[trackKey]);

  const actors = {};
  for (const actor of subScene.actors || []) {
    const trKey = `actor:${actor.id}:transform`;
    const poseKey = `actor:${actor.id}:pose`;
    const morphKey = `actor:${actor.id}:morph`;
    const trKeys = kf[trKey];
    const poseKeys = kf[poseKey];
    const morphKeys = kf[morphKey];

    const tr = useLive(trKey)
      ? { position: actor.position, rotation: actor.rotation, scale: actor.scale }
      : evaluateActorTransformKeys(
          trKeys,
          frame,
          { position: actor.position, rotation: actor.rotation, scale: actor.scale },
          interp
        );
    const pose = useLive(poseKey)
      ? actor.bonePose || {}
      : evaluatePoseKeys(poseKeys, frame, actor.bonePose || {}, interp);
    const morphWeights = useLive(morphKey)
      ? actor.morphWeights || {}
      : evaluateMorphKeys(morphKeys, frame, actor.morphWeights || {}, interp);

    actors[actor.id] = {
      position: tr.position,
      rotation: tr.rotation,
      scale: tr.scale,
      bonePose: pose,
      morphWeights,
      hiddenMeshParts: Array.isArray(actor.hiddenMeshParts) ? actor.hiddenMeshParts : [],
      visible: actor.visible !== false
    };
  }

  const cameras = {};
  for (const cam of subScene.cameras || []) {
    const camKey = `camera:${cam.id}`;
    const camKeys = kf[camKey];
    const cVal = useLive(camKey)
      ? { position: cam.position, target: cam.target, fov: cam.fov, roll: cam.roll || 0 }
      : evaluateCameraKeys(
          camKeys,
          frame,
          { position: cam.position, target: cam.target, fov: cam.fov, roll: cam.roll || 0 },
          interp
        );
    cameras[cam.id] = cVal;
  }

  const lights = {};
  for (const lgt of subScene.lights || []) {
    const lKey = `light:${lgt.id}`;
    const lKeys = kf[lKey];
    const lVal = useLive(lKey)
      ? { position: lgt.position, target: lgt.target, intensity: lgt.intensity, color: lgt.color }
      : evaluateLightKeys(
          lKeys,
          frame,
          { position: lgt.position, target: lgt.target, intensity: lgt.intensity, color: lgt.color },
          interp
        );
    lights[lgt.id] = lVal;
  }

  const globalLight = useLive('globalLight')
    ? {
        enabled: subScene.globalLight?.enabled !== false,
        sunAzimuth: subScene.globalLight?.sunAzimuth ?? 42,
        sunElevation: subScene.globalLight?.sunElevation ?? 52,
        sunIntensity: subScene.globalLight?.sunIntensity ?? 1.3,
        sunColor: subScene.globalLight?.sunColor || '#fff8ec',
        ambientIntensity: subScene.globalLight?.ambientIntensity ?? 0.52,
        hemiIntensity: subScene.globalLight?.hemiIntensity ?? 0.42
      }
    : evaluateGlobalLightKeys(kf.globalLight, frame, subScene.globalLight, interp);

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

/**
 * Synchronizes all editable working properties of a sub-scene to the pure keyframe-evaluated
 * state at `frame` and clears any unkeyed live-edit staging from previous frames.
 */
export function syncSubSceneWorkingStateToFrame(subScene, frame) {
  if (!subScene || !subScene.timeline) return;
  const dur = Math.max(1, Number(subScene.timeline.durationFrames) || 120);
  const clamped = Math.max(0, Math.min(dur, Math.round(Number(frame) || 0)));
  subScene.timeline.currentFrame = clamped;
  subScene.timeline.liveEdits = null;

  const evalState = evaluateSubSceneAtFrame(subScene, clamped, { useLiveEdits: false });

  for (const actor of subScene.actors || []) {
    const aEval = evalState.actors?.[actor.id];
    if (!aEval) continue;
    actor.position = [...aEval.position];
    actor.rotation = [...aEval.rotation];
    actor.scale = [...aEval.scale];
    actor.bonePose = cloneJson(aEval.bonePose || {});
    actor.morphWeights = cloneJson(aEval.morphWeights || {});
  }

  for (const cam of subScene.cameras || []) {
    const cEval = evalState.cameras?.[cam.id];
    if (!cEval) continue;
    cam.position = [...cEval.position];
    cam.target = [...cEval.target];
    cam.fov = cEval.fov;
    cam.roll = cEval.roll || 0;
  }

  for (const lgt of subScene.lights || []) {
    const lEval = evalState.lights?.[lgt.id];
    if (!lEval) continue;
    lgt.position = [...lEval.position];
    lgt.target = [...lEval.target];
    lgt.intensity = lEval.intensity;
    lgt.color = lEval.color;
  }

  if (subScene.globalLight && evalState.globalLight) {
    Object.assign(subScene.globalLight, evalState.globalLight);
  }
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
