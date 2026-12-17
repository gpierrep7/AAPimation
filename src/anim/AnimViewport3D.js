import * as THREE from 'three';
import { OrbitControls } from '../../vendor/three/OrbitControls.js';
import { TransformControls } from '../../vendor/three/TransformControls.js';
import { store } from '../store.js';
import { COLOR_FILTERS, createDefaultPhotoConfig } from './animState.js';
import {
  evaluateSubSceneAtFrame,
  markTrackLiveEdit,
  clearTrackLiveEdit
} from './animEvaluator.js';
import {
  instantiateRiggedActor,
  disposeObject3DTree,
  disposeAllRiggedAssets,
  applyActorMorphsAndVisibility
} from './riggedLoader.js';
import { SkyboxDomeController } from './skyboxEngine.js';
import { saveBlobWithSettings } from '../export/fileIO.js';
import { matchesKeybinding } from '../keybindings.js';
import { buildObjectGeometries } from '../geometry/templates.js';
import { createInvertedHullGeometry } from '../geometry/outlineGeometry.js';
import { createAnimeToonMaterial, createOutlineMaterial, getTextureFromDataUrl } from '../geometry/toonMaterial.js';
import { mergeParts } from '../geometry/modifiers.js';

function detectSoftwareWebGL() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function buildCameraGizmo(colorHex = '#e5a93c') {
  const group = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: colorHex });
  const bodyGeo = new THREE.BoxGeometry(0.26, 0.18, 0.34);
  const body = new THREE.Mesh(bodyGeo, mat);
  body.name = 'cam_body';
  group.add(body);

  const lensGeo = new THREE.ConeGeometry(0.11, 0.2, 8);
  lensGeo.rotateX(Math.PI / 2);
  const lens = new THREE.Mesh(lensGeo, mat);
  lens.position.z = -0.24;
  group.add(lens);

  // Subtle camera frustum wireframe pointing along -Z
  const pts = [
    new THREE.Vector3(0, 0, -0.18), new THREE.Vector3(-0.48, 0.27, -1.1),
    new THREE.Vector3(0, 0, -0.18), new THREE.Vector3(0.48, 0.27, -1.1),
    new THREE.Vector3(0, 0, -0.18), new THREE.Vector3(-0.48, -0.27, -1.1),
    new THREE.Vector3(0, 0, -0.18), new THREE.Vector3(0.48, -0.27, -1.1),
    new THREE.Vector3(-0.48, 0.27, -1.1), new THREE.Vector3(0.48, 0.27, -1.1),
    new THREE.Vector3(0.48, 0.27, -1.1), new THREE.Vector3(0.48, -0.27, -1.1),
    new THREE.Vector3(0.48, -0.27, -1.1), new THREE.Vector3(-0.48, -0.27, -1.1),
    new THREE.Vector3(-0.48, -0.27, -1.1), new THREE.Vector3(-0.48, 0.27, -1.1)
  ];
  const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
  const lineMat = new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.78 });
  const frustum = new THREE.LineSegments(lineGeo, lineMat);
  group.add(frustum);

  return { group, bodyMat: mat, lineMat };
}

function buildLightGizmo(type, colorHex) {
  const group = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: colorHex || '#fff0b3' });
  const bulbGeo =
    type === 'spot'
      ? new THREE.ConeGeometry(0.14, 0.28, 10)
      : type === 'directional'
        ? new THREE.OctahedronGeometry(0.16, 0)
        : new THREE.SphereGeometry(0.13, 12, 10);
  const bulb = new THREE.Mesh(bulbGeo, mat);
  group.add(bulb);

  const ringGeo = new THREE.RingGeometry(0.19, 0.22, 18);
  const ringMat = new THREE.MeshBasicMaterial({
    color: colorHex || '#fff0b3',
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.65
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.rotation.x = Math.PI / 2;
  group.add(ring);

  return { group, mat, ringMat };
}

const MAX_PARTICLES = 560;

export class AnimViewport3D {
  constructor(containerEl, opts = {}) {
    this.container = containerEl;
    this.onPlaybackTick = opts.onPlaybackTick || null;
    this.isActive = false;
    this._disposed = false;
    this._rafId = null;
    this._lastTime = performance.now();
    this._playbackFrame = 0;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#181d27');

    // Dedicated SFM Work Camera ("View-Kamera")
    this.viewCamera = new THREE.PerspectiveCamera(46, 1, 0.08, 320);
    this.viewCamera.position.set(4.6, 2.8, 5.4);
    this._viewTarget = new THREE.Vector3(0, 1.05, 0);

    // Currently active render camera (either viewCamera or one of the scene cameras)
    this.activeRenderCamera = this.viewCamera;
    this._lastCamModeId = 'view';

    const isSoftwareGl = detectSoftwareWebGL();
    this.renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.container.appendChild(this.renderer.domElement);
    this._maxAnisotropy = Math.min(16, this.renderer.capabilities.getMaxAnisotropy() || 4);

    // Skybox Dome
    this.skyboxDome = new SkyboxDomeController(this.scene);

    // Global Lights
    this.ambientLight = new THREE.AmbientLight('#ffffff', 0.52);
    this.scene.add(this.ambientLight);

    this.hemiLight = new THREE.HemisphereLight('#dce9ff', '#3a4052', 0.42);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#fff8ec', 1.3);
    this.sunLight.position.set(8, 12, 8);
    this.scene.add(this.sunLight);

    this.rimLight = new THREE.DirectionalLight('#a8d0ff', 0.25);
    this.rimLight.position.set(-8, 6, -10);
    this.scene.add(this.rimLight);

    // Editor Helpers Group (hidden automatically during offline clip rendering)
    this.helpersGroup = new THREE.Group();
    this.scene.add(this.helpersGroup);

    this.gridHelper = new THREE.GridHelper(30, 30, '#4f5d78', '#2a3140');
    this.gridHelper.position.y = 0.001;
    this.helpersGroup.add(this.gridHelper);

    // Entity Maps
    this.actorEntries = new Map(); // actorId -> { group, sourceKind, sig, loading, rigData, boneMarkerGroup, boneMarkers, boneLines }
    this.cameraEntries = new Map(); // camId -> { camera, gizmo, color }
    this.lightEntries = new Map(); // lightId -> { type, light, targetObj, gizmo }

    // Bone Marker Shared Resources
    this._boneSphereGeo = new THREE.SphereGeometry(0.028, 10, 8);
    this._boneMatNormal = new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      depthTest: false,
      transparent: true,
      opacity: 0.85
    });
    this._boneMatSelected = new THREE.MeshBasicMaterial({
      color: '#f59e0b',
      depthTest: false,
      transparent: true,
      opacity: 1.0
    });
    this._boneLineMat = new THREE.LineBasicMaterial({
      color: '#7dd3fc',
      depthTest: false,
      transparent: true,
      opacity: 0.52
    });

    // Deterministic Particle System
    this._initParticles();

    // OrbitControls (rebound dynamically between View-Kamera & Scene Cameras)
    this.orbit = new OrbitControls(this.viewCamera, this.renderer.domElement);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.09;
    this.orbit.target.copy(this._viewTarget);
    this.orbit.mouseButtons = {
      LEFT: null,
      MIDDLE: THREE.MOUSE.ROTATE,
      RIGHT: THREE.MOUSE.PAN
    };
    this.orbit.update();

    this._syncingCameraFromOrbit = false;
    this._orbitDragging = false;
    this.orbit.addEventListener('start', () => {
      this._orbitDragging = true;
      if (!this.isActive || this._syncingCameraFromOrbit) return;
      const win = this._getActiveAnimWindow();
      if (win && win.activeViewCameraId && win.activeViewCameraId !== 'view') {
        store.getState().pushAnimHistory(win.id);
      }
    });
    this.orbit.addEventListener('end', () => {
      this._orbitDragging = false;
    });
    this.orbit.addEventListener('change', () => {
      if (!this.isActive || this._syncingCameraFromOrbit) return;
      const win = this._getActiveAnimWindow();
      if (!win) return;
      if (win.activeViewCameraId === 'view') {
        this._viewTarget.copy(this.orbit.target);
      } else {
        this._commitOrbitToSceneCamera(win.id, win.activeViewCameraId);
      }
    });

    // TransformControls Gizmo (for Actors, Cameras, Lights, and live 3D Bones!)
    this.transform = new TransformControls(this.viewCamera, this.renderer.domElement);
    this.scene.add(this.transform.getHelper());
    this._gizmoDragging = false;
    this._gizmoTargetMeta = null; // { kind: 'actor'|'camera'|'light'|'bone', id, boneName? }

    this.transform.addEventListener('dragging-changed', (e) => {
      if (e.value && !this._gizmoDragging) {
        const win = this._getActiveAnimWindow();
        if (win) store.getState().pushAnimHistory(win.id);
      }
      this._gizmoDragging = e.value;
      this.orbit.enabled = !e.value;
    });

    this.transform.addEventListener('objectChange', () => {
      if (!this._gizmoDragging || !this._gizmoTargetMeta) return;
      this._commitGizmoTransform();
    });

    // FX & Viewfinder DOM overlays
    this.vignetteEl = document.getElementById('anim-fx-vignette');
    this.cinemaFrameEl = document.getElementById('anim-cinema-frame');
    this.cinemaLabelEl = document.getElementById('anim-cinema-label');
    this.photoVfEl = document.getElementById('anim-photo-viewfinder');
    this.photoVfBadgeEl = document.getElementById('anim-vf-badge');
    this.photoVfFlashEl = document.getElementById('anim-vf-flash');
    this.photoVfShutterEl = document.getElementById('anim-vf-shutter');
    this._onShutterClick = () => {
      const win = this._getActiveAnimWindow();
      if (win && win.activeViewCameraId && win.activeViewCameraId !== 'view') {
        this.capturePhotoFromCamera(win.activeViewCameraId);
      }
    };
    this.photoVfShutterEl?.addEventListener('click', this._onShutterClick);

    // Pointer picking + Keyboard shortcuts
    this._raycaster = new THREE.Raycaster();
    this._pointerDownPos = null;
    this._bindEvents();

    // ResizeObserver
    this._resizeObserver = new ResizeObserver(() => this.resize());
    this._resizeObserver.observe(this.container);
    this.resize();

    // Store Subscription
    this._unsubscribe = store.subscribe((state) => {
      if (!this.isActive || this._disposed) return;
      this._syncFromStore(state);
    });
  }

  _initParticles() {
    const rand = seededRand(13379);
    this._particleSeeds = [];
    const positions = new Float32Array(MAX_PARTICLES * 3);
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this._particleSeeds.push({
        x: (rand() - 0.5) * 18,
        y: rand() * 9.5,
        z: (rand() - 0.5) * 18,
        speed: 0.65 + rand() * 0.95,
        phase: rand() * Math.PI * 2,
        drift: 0.35 + rand() * 0.9
      });
      positions[i * 3] = 0;
      positions[i * 3 + 1] = -999;
      positions[i * 3 + 2] = 0;
    }
    this._particleGeo = new THREE.BufferGeometry();
    this._particleGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this._particleMat = new THREE.PointsMaterial({
      color: '#ffb7d5',
      size: 0.14,
      transparent: true,
      opacity: 0.85,
      depthWrite: false
    });
    this._particles = new THREE.Points(this._particleGeo, this._particleMat);
    this._particles.frustumCulled = false;
    this._particles.visible = false;
    this.scene.add(this._particles);
  }

  _updateParticlesDeterministic(effects, timeSec) {
    const type = effects?.particlesType || 'none';
    if (type === 'none') {
      this._particles.visible = false;
      return;
    }
    this._particles.visible = true;
    const density = Math.max(0.05, Math.min(1, Number(effects?.particlesDensity ?? 0.55)));
    const activeCount = Math.max(12, Math.round(MAX_PARTICLES * density));
    const posAttr = this._particleGeo.getAttribute('position');
    const arr = posAttr.array;

    if (type === 'sakura') {
      this._particleMat.color.set('#ffb7d5');
      this._particleMat.size = 0.14;
      this._particleMat.opacity = 0.88;
    } else if (type === 'rain') {
      this._particleMat.color.set('#a8d8ff');
      this._particleMat.size = 0.085;
      this._particleMat.opacity = 0.62;
    } else if (type === 'snow') {
      this._particleMat.color.set('#f4f9ff');
      this._particleMat.size = 0.12;
      this._particleMat.opacity = 0.88;
    } else if (type === 'fireflies') {
      this._particleMat.color.set('#ffe47a');
      this._particleMat.size = 0.16;
      this._particleMat.opacity = 0.92;
    }

    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (i >= activeCount) {
        arr[i * 3 + 1] = -999;
        continue;
      }
      const p = this._particleSeeds[i];
      let x = p.x;
      let y = p.y;
      let z = p.z;

      if (type === 'sakura') {
        y = ((p.y - timeSec * 0.72 * p.speed) % 9.5 + 9.5) % 9.5;
        x = p.x + Math.sin(timeSec * 1.4 + p.phase) * p.drift + timeSec * 0.25;
        x = ((x + 9) % 18 + 18) % 18 - 9;
        z = p.z + Math.cos(timeSec * 1.1 + p.phase) * p.drift * 0.7;
      } else if (type === 'rain') {
        y = ((p.y - timeSec * 7.8 * p.speed) % 9.5 + 9.5) % 9.5;
        x = p.x + timeSec * 0.45;
        x = ((x + 9) % 18 + 18) % 18 - 9;
      } else if (type === 'snow') {
        y = ((p.y - timeSec * 1.1 * p.speed) % 9.5 + 9.5) % 9.5;
        x = p.x + Math.sin(timeSec * 0.9 + p.phase) * 0.45;
        z = p.z + Math.cos(timeSec * 0.8 + p.phase) * 0.45;
      } else if (type === 'fireflies') {
        y = 0.35 + ((p.y * 0.38 + Math.sin(timeSec * 1.2 * p.speed + p.phase) * 0.45 + 4) % 3.8);
        x = p.x * 0.65 + Math.sin(timeSec * 0.75 * p.speed + p.phase) * 0.9;
        z = p.z * 0.65 + Math.cos(timeSec * 0.68 * p.speed + p.phase) * 0.9;
      }

      arr[i * 3] = x;
      arr[i * 3 + 1] = y;
      arr[i * 3 + 2] = z;
    }
    posAttr.needsUpdate = true;
  }

  _getActiveAnimWindow(state = store.getState()) {
    const w = state.getActiveWindow();
    return w && w.kind === 'animation' ? w : null;
  }

  _bindEvents() {
    const dom = this.renderer.domElement;

    this._onPointerDown = (e) => {
      if (!this.isActive || e.button !== 0 || this._gizmoDragging) return;
      this._pointerDownPos = { x: e.clientX, y: e.clientY };
    };

    this._onPointerUp = (e) => {
      if (!this.isActive || e.button !== 0 || !this._pointerDownPos) return;
      const dx = e.clientX - this._pointerDownPos.x;
      const dy = e.clientY - this._pointerDownPos.y;
      this._pointerDownPos = null;
      if (Math.hypot(dx, dy) > 6 || this._gizmoDragging) return;
      this._pickAtClientPos(e.clientX, e.clientY);
    };

    this._onContextMenu = (e) => e.preventDefault();

    this._onKeyDown = (e) => {
      if (!this.isActive) return;
      const activeEl = document.activeElement;
      const tag = activeEl?.tagName;
      const isTextInput =
        (tag === 'INPUT' && !['range', 'checkbox', 'button', 'color'].includes(activeEl?.type)) ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT';
      if (isTextInput) return;
      const state = store.getState();
      if (state.activeModal) return;
      const win = this._getActiveAnimWindow(state);
      const sub = state.getActiveSubScene(win);
      if (!win || !sub) return;

      const kb = state.keybindings || {};
      const isCtrlShiftZ = (e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && String(e.key || '').toLowerCase() === 'z';
      if (matchesKeybinding(e, kb['anim.undo'])) {
        e.preventDefault();
        activeEl?.blur?.();
        state.undoAnim(win.id);
      } else if (matchesKeybinding(e, kb['anim.redo']) || isCtrlShiftZ) {
        e.preventDefault();
        activeEl?.blur?.();
        state.redoAnim(win.id);
      } else if (matchesKeybinding(e, kb['anim.playPause'])) {
        e.preventDefault();
        this.togglePlayback();
      } else if (matchesKeybinding(e, kb['anim.nextFrame'], { ignoreShift: true })) {
        e.preventDefault();
        this.stepFrame(e.shiftKey ? 5 : 1);
      } else if (matchesKeybinding(e, kb['anim.prevFrame'], { ignoreShift: true })) {
        e.preventDefault();
        this.stepFrame(e.shiftKey ? -5 : -1);
      } else if (matchesKeybinding(e, kb['anim.keyframe'])) {
        e.preventDefault();
        state.recordSelectedKeyframe(win.id);
      } else if (matchesKeybinding(e, kb['anim.translate'])) {
        e.preventDefault();
        state.updateAnimWindow(win.id, { gizmoMode: 'translate' });
      } else if (matchesKeybinding(e, kb['anim.rotate'])) {
        e.preventDefault();
        state.updateAnimWindow(win.id, { gizmoMode: 'rotate' });
      } else if (matchesKeybinding(e, kb['anim.scale'])) {
        e.preventDefault();
        state.updateAnimWindow(win.id, { gizmoMode: 'scale' });
      } else if (matchesKeybinding(e, kb['anim.togglePose'])) {
        e.preventDefault();
        state.updateAnimWindow(win.id, {
          toolMode: win.toolMode === 'pose' ? 'object' : 'pose'
        });
      } else if (matchesKeybinding(e, kb['anim.takePhoto'])) {
        e.preventDefault();
        const camId =
          win.activeViewCameraId && win.activeViewCameraId !== 'view'
            ? win.activeViewCameraId
            : win.selectedKind === 'camera' && win.selectedId
              ? win.selectedId
              : sub.cameras?.[0]?.id;
        if (camId) this.capturePhotoFromCamera(camId);
      } else if (matchesKeybinding(e, kb['anim.delete']) && win.selectedKind && win.selectedId) {
        e.preventDefault();
        state.deleteAnimItem(win.id, win.selectedKind, win.selectedId);
      }
    };

    dom.addEventListener('pointerdown', this._onPointerDown);
    dom.addEventListener('pointerup', this._onPointerUp);
    dom.addEventListener('contextmenu', this._onContextMenu);
    window.addEventListener('keydown', this._onKeyDown);
  }

  _pickAtClientPos(clientX, clientY) {
    const state = store.getState();
    const win = this._getActiveAnimWindow(state);
    if (!win) return;

    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    this._raycaster.setFromCamera(ndc, this.activeRenderCamera);

    // 1. In Pose Mode (or when bones are visible), test clickable 3D bone joints first!
    if (win.showBones && win.toolMode === 'pose') {
      const markerMeshes = [];
      for (const entry of this.actorEntries.values()) {
        if (entry.boneMarkers && entry.group.visible) {
          for (const m of entry.boneMarkers) markerMeshes.push(m);
        }
      }
      if (markerMeshes.length > 0) {
        const boneHits = this._raycaster.intersectObjects(markerMeshes, false);
        if (boneHits.length > 0) {
          const hit = boneHits[0].object;
          state.updateAnimWindow(win.id, {
            selectedKind: 'actor',
            selectedId: hit.userData.actorId,
            selectedBoneName: hit.userData.boneName,
            toolMode: 'pose',
            rightTab: 'inspector'
          });
          return;
        }
      }
    }

    // 2. Test Scene Camera & Light Gizmos (only when visible in View-Kamera mode)
    const gizmoTargets = [];
    if (win.activeViewCameraId === 'view') {
      for (const [camId, cEntry] of this.cameraEntries.entries()) {
        if (cEntry.gizmo.group.visible) {
          cEntry.gizmo.group.traverse((o) => {
            if (o.isMesh) {
              o.userData._pickKind = 'camera';
              o.userData._pickId = camId;
              gizmoTargets.push(o);
            }
          });
        }
      }
    }
    for (const [lgtId, lEntry] of this.lightEntries.entries()) {
      if (lEntry.gizmo.group.visible) {
        lEntry.gizmo.group.traverse((o) => {
          if (o.isMesh) {
            o.userData._pickKind = 'light';
            o.userData._pickId = lgtId;
            gizmoTargets.push(o);
          }
        });
      }
    }
    if (gizmoTargets.length > 0) {
      const gHits = this._raycaster.intersectObjects(gizmoTargets, false);
      if (gHits.length > 0) {
        const u = gHits[0].object.userData;
        state.updateAnimWindow(win.id, {
          selectedKind: u._pickKind,
          selectedId: u._pickId,
          selectedBoneName: null,
          toolMode: 'object',
          rightTab: 'inspector'
        });
        return;
      }
    }

    // 3. Test Actors
    const actorMeshes = [];
    for (const [actorId, entry] of this.actorEntries.entries()) {
      if (!entry.group.visible) continue;
      entry.group.traverse((o) => {
        if (o.isMesh || o.isSkinnedMesh) {
          o.userData._pickActorId = actorId;
          actorMeshes.push(o);
        }
      });
    }
    if (actorMeshes.length > 0) {
      const aHits = this._raycaster.intersectObjects(actorMeshes, false);
      if (aHits.length > 0) {
        const actorId = aHits[0].object.userData._pickActorId;
        state.updateAnimWindow(win.id, {
          selectedKind: 'actor',
          selectedId: actorId,
          rightTab: 'inspector'
        });
        return;
      }
    }
  }

  _commitOrbitToSceneCamera(winId, camId) {
    const cEntry = this.cameraEntries.get(camId);
    if (!cEntry) return;
    const pos = [
      Number(cEntry.camera.position.x.toFixed(3)),
      Number(cEntry.camera.position.y.toFixed(3)),
      Number(cEntry.camera.position.z.toFixed(3))
    ];
    const tgt = [
      Number(this.orbit.target.x.toFixed(3)),
      Number(this.orbit.target.y.toFixed(3)),
      Number(this.orbit.target.z.toFixed(3))
    ];
    store.getState().updateActiveSubScene(winId, (sc, win) => {
      const cam = sc.cameras.find((c) => c.id === camId);
      if (!cam) return;
      cam.position = pos;
      cam.target = tgt;
      const key = `camera:${cam.id}`;
      if (win.autoKey) {
        const f = Math.round(sc.timeline.currentFrame || 0);
        const list = (sc.timeline.keyframes[key] || []).filter((k) => k.frame !== f);
        list.push({
          frame: f,
          value: { position: [...pos], target: [...tgt], fov: cam.fov, roll: cam.roll || 0 }
        });
        list.sort((a, b) => a.frame - b.frame);
        sc.timeline.keyframes[key] = list;
        clearTrackLiveEdit(sc, key);
      } else {
        markTrackLiveEdit(sc, key);
      }
    });
  }

  _commitGizmoTransform() {
    const meta = this._gizmoTargetMeta;
    const obj = this.transform.object;
    const state = store.getState();
    const win = this._getActiveAnimWindow(state);
    if (!meta || !obj || !win) return;

    if (meta.kind === 'bone') {
      const q = obj.quaternion;
      const p = obj.position;
      const s = obj.scale;
      state.setActorBoneTransform(win.id, meta.id, meta.boneName, {
        q: [q.x, q.y, q.z, q.w],
        p: [p.x, p.y, p.z],
        s: [Math.max(0.01, s.x), Math.max(0.01, s.y), Math.max(0.01, s.z)]
      });
      return;
    }

    if (meta.kind === 'actor') {
      const pos = [
        Number(obj.position.x.toFixed(3)),
        Number(obj.position.y.toFixed(3)),
        Number(obj.position.z.toFixed(3))
      ];
      const rot = [
        Number(obj.rotation.x.toFixed(4)),
        Number(obj.rotation.y.toFixed(4)),
        Number(obj.rotation.z.toFixed(4))
      ];
      const scl = [
        Number(Math.max(0.01, obj.scale.x).toFixed(3)),
        Number(Math.max(0.01, obj.scale.y).toFixed(3)),
        Number(Math.max(0.01, obj.scale.z).toFixed(3))
      ];
      state.updateActiveSubScene(win.id, (sc, w) => {
        const actor = sc.actors.find((a) => a.id === meta.id);
        if (!actor) return;
        actor.position = pos;
        actor.rotation = rot;
        actor.scale = scl;
        const key = `actor:${actor.id}:transform`;
        if (w.autoKey) {
          const f = Math.round(sc.timeline.currentFrame || 0);
          const list = (sc.timeline.keyframes[key] || []).filter((k) => k.frame !== f);
          list.push({ frame: f, value: { position: [...pos], rotation: [...rot], scale: [...scl] } });
          list.sort((a, b) => a.frame - b.frame);
          sc.timeline.keyframes[key] = list;
          clearTrackLiveEdit(sc, key);
        } else {
          markTrackLiveEdit(sc, key);
        }
      });
      return;
    }

    if (meta.kind === 'camera') {
      const pos = [
        Number(obj.position.x.toFixed(3)),
        Number(obj.position.y.toFixed(3)),
        Number(obj.position.z.toFixed(3))
      ];
      const isRotating = this.transform.mode === 'rotate';
      state.updateActiveSubScene(win.id, (sc, w) => {
        const cam = sc.cameras.find((c) => c.id === meta.id);
        if (!cam) return;
        cam.position = pos;
        if (isRotating) {
          const curDist = Math.max(
            0.5,
            Math.hypot(
              (cam.target?.[0] || 0) - pos[0],
              (cam.target?.[1] || 0) - pos[1],
              (cam.target?.[2] || 0) - pos[2]
            )
          );
          const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(obj.quaternion).normalize();
          cam.target = [
            Number((pos[0] + fwd.x * curDist).toFixed(3)),
            Number((pos[1] + fwd.y * curDist).toFixed(3)),
            Number((pos[2] + fwd.z * curDist).toFixed(3))
          ];
        }
        const key = `camera:${cam.id}`;
        if (w.autoKey) {
          const f = Math.round(sc.timeline.currentFrame || 0);
          const list = (sc.timeline.keyframes[key] || []).filter((k) => k.frame !== f);
          list.push({
            frame: f,
            value: { position: [...pos], target: [...cam.target], fov: cam.fov, roll: cam.roll || 0 }
          });
          list.sort((a, b) => a.frame - b.frame);
          sc.timeline.keyframes[key] = list;
          clearTrackLiveEdit(sc, key);
        } else {
          markTrackLiveEdit(sc, key);
        }
      });
      return;
    }

    if (meta.kind === 'light') {
      const pos = [
        Number(obj.position.x.toFixed(3)),
        Number(obj.position.y.toFixed(3)),
        Number(obj.position.z.toFixed(3))
      ];
      state.updateActiveSubScene(win.id, (sc, w) => {
        const lgt = sc.lights.find((l) => l.id === meta.id);
        if (!lgt) return;
        lgt.position = pos;
        const key = `light:${lgt.id}`;
        if (w.autoKey) {
          const f = Math.round(sc.timeline.currentFrame || 0);
          const list = (sc.timeline.keyframes[key] || []).filter((k) => k.frame !== f);
          list.push({
            frame: f,
            value: { position: [...pos], target: [...lgt.target], intensity: lgt.intensity, color: lgt.color }
          });
          list.sort((a, b) => a.frame - b.frame);
          sc.timeline.keyframes[key] = list;
          clearTrackLiveEdit(sc, key);
        } else {
          markTrackLiveEdit(sc, key);
        }
      });
    }
  }

  adoptViewToCamera(camId) {
    const state = store.getState();
    const win = this._getActiveAnimWindow(state);
    if (!win || !camId) return;
    const pos = [
      Number(this.viewCamera.position.x.toFixed(3)),
      Number(this.viewCamera.position.y.toFixed(3)),
      Number(this.viewCamera.position.z.toFixed(3))
    ];
    const tgt = [
      Number(this._viewTarget.x.toFixed(3)),
      Number(this._viewTarget.y.toFixed(3)),
      Number(this._viewTarget.z.toFixed(3))
    ];
    state.pushAnimHistory(win.id);
    state.updateActiveSubScene(win.id, (sc, w) => {
      const cam = sc.cameras.find((c) => c.id === camId);
      if (!cam) return;
      cam.position = pos;
      cam.target = tgt;
      const key = `camera:${cam.id}`;
      if (w.autoKey) {
        const f = Math.round(sc.timeline.currentFrame || 0);
        const list = (sc.timeline.keyframes[key] || []).filter((k) => k.frame !== f);
        list.push({
          frame: f,
          value: { position: [...pos], target: [...tgt], fov: cam.fov, roll: cam.roll || 0 }
        });
        list.sort((a, b) => a.frame - b.frame);
        sc.timeline.keyframes[key] = list;
        clearTrackLiveEdit(sc, key);
      } else {
        markTrackLiveEdit(sc, key);
      }
    });
    state.showToast('View-Kamera Ansicht auf Kamera übernommen', 'success');
  }

  resetViewCamera() {
    this.viewCamera.position.set(4.6, 2.8, 5.4);
    this._viewTarget.set(0, 1.05, 0);
    if (this.orbit.object === this.viewCamera) {
      this._syncingCameraFromOrbit = true;
      this.orbit.target.copy(this._viewTarget);
      this.orbit.update();
      this._syncingCameraFromOrbit = false;
    }
  }

  togglePlayback() {
    const state = store.getState();
    const win = this._getActiveAnimWindow(state);
    const sub = state.getActiveSubScene(win);
    if (!win || !sub) return;
    if (state.animPlaying) {
      // Commit exact playback frame back to store on pause & sync working state
      state.setAnimCurrentFrame(win.id, Math.round(this._playbackFrame));
      state.setAnimPlaying(false);
    } else {
      const dur = Math.max(1, sub.timeline.durationFrames || 120);
      const startF = sub.timeline.currentFrame >= dur ? 0 : Number(sub.timeline.currentFrame || 0);
      this._playbackFrame = startF;
      state.setAnimCurrentFrame(win.id, Math.round(startF));
      this._lastTime = performance.now();
      state.setAnimPlaying(true);
    }
  }

  stepFrame(delta) {
    const state = store.getState();
    const win = this._getActiveAnimWindow(state);
    const sub = state.getActiveSubScene(win);
    if (!win || !sub) return;
    if (state.animPlaying) state.setAnimPlaying(false);
    const dur = Math.max(1, sub.timeline.durationFrames || 120);
    const nextF = Math.max(0, Math.min(dur, Math.round((sub.timeline.currentFrame || 0) + delta)));
    this._playbackFrame = nextF;
    state.setAnimCurrentFrame(win.id, nextF);
  }

  seekToFrame(frame) {
    const state = store.getState();
    const win = this._getActiveAnimWindow(state);
    const sub = state.getActiveSubScene(win);
    if (!win || !sub) return;
    const dur = Math.max(1, sub.timeline.durationFrames || 120);
    const clamped = Math.max(0, Math.min(dur, Math.round(Number(frame) || 0)));
    this._playbackFrame = clamped;
    state.setAnimCurrentFrame(win.id, clamped);
  }

  _buildModelSnapshotIntoGroup(group, obj) {
    const { primaryGeo, accentGeo, importedParts, uvMode } = buildObjectGeometries(obj);
    const mapTex = obj.textureDataUrl
      ? getTextureFromDataUrl(obj.textureDataUrl, {
          repeat: uvMode === 'original',
          anisotropy: this._maxAnisotropy
        })
      : null;
    const useOriginalParts =
      (obj.type === 'imported' || obj.type === 'custom_mesh') &&
      importedParts &&
      importedParts.length > 0 &&
      obj.params?.useOriginalMaterials !== false &&
      !mapTex;

    const shadeOpts = {
      celEnabled: obj.material?.celEnabled !== false,
      celSmoothness: obj.material?.celSmoothness ?? 0,
      celContrast: obj.material?.celContrast ?? 0.9,
      roughness: obj.material?.roughness ?? 0.82
    };
    const outlineActive = Boolean(obj.outline?.enabled && obj.outline?.thickness > 0);
    const outlineSourceGeos = [];
    const meshByPartKey = new Map();
    const parts = [];
    const registerPart = (mesh, label) => {
      const partKey = `part_${parts.length}`;
      mesh.userData._aapPartKey = partKey;
      meshByPartKey.set(partKey, mesh);
      parts.push({ key: partKey, label });
    };

    if (useOriginalParts) {
      importedParts.forEach((part, idx) => {
        const partGeo = part._tempCloned ? part.geo : part.geo.clone();
        const partTex = part.mapDataUrl
          ? getTextureFromDataUrl(part.mapDataUrl, { repeat: true, anisotropy: this._maxAnisotropy })
          : null;
        const mat = createAnimeToonMaterial(
          part.color,
          obj.material?.celSteps,
          obj.material?.shadowStrength,
          partTex,
          {
            ...shadeOpts,
            transparent: Boolean(part.transparent),
            opacity: part.opacity ?? 1,
            alphaTest: part.alphaTest ?? 0,
            doubleSide: Boolean(part.doubleSide),
            emissive: part.emissive || null,
            tintWithColor: Boolean(part.tintWithColor)
          }
        );
        const mesh = new THREE.Mesh(partGeo, mat);
        if (part.transparent && !(part.alphaTest > 0)) mesh.renderOrder = 2;
        group.add(mesh);
        registerPart(mesh, part.name || `Mesh-Teil ${idx + 1}`);
        if (outlineActive && !part.transparent && !part.isOverlay) {
          outlineSourceGeos.push(partGeo);
        }
      });
      if (primaryGeo) primaryGeo.dispose();
      if (accentGeo) accentGeo.dispose();
    } else {
      const pMat = createAnimeToonMaterial(
        obj.material?.color,
        obj.material?.celSteps,
        obj.material?.shadowStrength,
        mapTex,
        shadeOpts
      );
      const pMesh = new THREE.Mesh(primaryGeo, pMat);
      group.add(pMesh);
      registerPart(pMesh, 'Haupt-Mesh');
      if (outlineActive) outlineSourceGeos.push(primaryGeo);

      if (accentGeo) {
        const aMat = createAnimeToonMaterial(
          obj.material?.accentColor,
          obj.material?.celSteps,
          obj.material?.shadowStrength,
          null,
          shadeOpts
        );
        const aMesh = new THREE.Mesh(accentGeo, aMat);
        group.add(aMesh);
        registerPart(aMesh, 'Akzent-Mesh');
        if (outlineActive) outlineSourceGeos.push(accentGeo);
      }
    }

    if (outlineActive && outlineSourceGeos.length > 0) {
      const srcGeo =
        outlineSourceGeos.length === 1
          ? outlineSourceGeos[0].clone()
          : mergeParts(outlineSourceGeos.map((g) => g.clone()));
      if (srcGeo) {
        const outGeo = createInvertedHullGeometry(srcGeo, obj.outline.thickness);
        srcGeo.dispose();
        const outMesh = new THREE.Mesh(outGeo, createOutlineMaterial(obj.outline.color));
        group.add(outMesh);
        registerPart(outMesh, 'Outline');
      }
    }

    return {
      meshByPartKey,
      meshCatalog: {
        hasMesh: parts.length > 0,
        parts,
        morphs: [],
        presetMap: {}
      }
    };
  }

  _buildBoneOverlayForEntry(entry, actorId) {
    if (entry.boneMarkerGroup) {
      this.helpersGroup.remove(entry.boneMarkerGroup);
      if (entry.boneLines) entry.boneLines.geometry.dispose();
    }
    const bmGroup = new THREE.Group();
    const markers = [];
    const bones = entry.rigData?.bones || [];
    const boneSet = new Set(bones);

    for (const bone of bones) {
      const sp = new THREE.Mesh(this._boneSphereGeo, this._boneMatNormal);
      sp.renderOrder = 60;
      sp.userData.actorId = actorId;
      sp.userData.boneName = bone.name;
      sp.userData.boneRef = bone;
      bmGroup.add(sp);
      markers.push(sp);
    }

    // Bone connections (parent bone -> child bone)
    const pairs = [];
    for (const bone of bones) {
      if (bone.parent && boneSet.has(bone.parent)) {
        pairs.push([bone.parent, bone]);
      }
    }
    const linePos = new Float32Array(Math.max(1, pairs.length) * 6);
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.BufferAttribute(linePos, 3));
    const lines = new THREE.LineSegments(lineGeo, this._boneLineMat);
    lines.renderOrder = 55;
    lines.frustumCulled = false;
    bmGroup.add(lines);

    this.helpersGroup.add(bmGroup);
    entry.boneMarkerGroup = bmGroup;
    entry.boneMarkers = markers;
    entry.boneLines = lines;
    entry.bonePairs = pairs;
  }

  _updateBoneOverlays(win) {
    const show = Boolean(win?.showBones);
    const camPos = this.activeRenderCamera.position;
    const tmpA = new THREE.Vector3();
    const tmpB = new THREE.Vector3();

    for (const [actorId, entry] of this.actorEntries.entries()) {
      if (!entry.boneMarkerGroup) continue;
      const visible = show && entry.group.visible && win?.toolMode === 'pose';
      entry.boneMarkerGroup.visible = visible;
      if (!visible) continue;

      entry.group.updateMatrixWorld(true);
      const isSelectedActor = win.selectedKind === 'actor' && win.selectedId === actorId;

      for (const sp of entry.boneMarkers) {
        const bone = sp.userData.boneRef;
        bone.getWorldPosition(tmpA);
        sp.position.copy(tmpA);
        const dist = camPos.distanceTo(tmpA);
        const scale = Math.max(0.55, Math.min(2.6, dist * 0.28));
        const isSelBone = isSelectedActor && win.selectedBoneName === bone.name;
        sp.scale.setScalar(isSelBone ? scale * 1.45 : scale);
        sp.material = isSelBone ? this._boneMatSelected : this._boneMatNormal;
      }

      if (entry.bonePairs && entry.bonePairs.length > 0 && entry.boneLines) {
        const posAttr = entry.boneLines.geometry.getAttribute('position');
        const arr = posAttr.array;
        for (let i = 0; i < entry.bonePairs.length; i++) {
          const [pBone, cBone] = entry.bonePairs[i];
          pBone.getWorldPosition(tmpA);
          cBone.getWorldPosition(tmpB);
          arr[i * 6] = tmpA.x;
          arr[i * 6 + 1] = tmpA.y;
          arr[i * 6 + 2] = tmpA.z;
          arr[i * 6 + 3] = tmpB.x;
          arr[i * 6 + 4] = tmpB.y;
          arr[i * 6 + 5] = tmpB.z;
        }
        posAttr.needsUpdate = true;
      }
    }
  }

  _syncActors(sub) {
    const seen = new Set();

    for (const actor of sub.actors || []) {
      seen.add(actor.id);
      let entry = this.actorEntries.get(actor.id);

      if (!entry) {
        const group = new THREE.Group();
        group.name = actor.name || 'Actor';
        this.scene.add(group);
        entry = {
          group,
          sourceKind: actor.sourceKind,
          sig: '',
          loading: false,
          rigData: null,
          meshByPartKey: new Map(),
          meshCatalog: null,
          restQuats: new Map(),
          restPositions: new Map(),
          restScales: new Map(),
          boneMarkerGroup: null,
          boneMarkers: [],
          boneLines: null,
          bonePairs: []
        };
        this.actorEntries.set(actor.id, entry);
      }

      if (actor.sourceKind === 'model_snapshot') {
        const sig = actor.id + ':' + (actor.modelSnapshot?.textureDataUrl?.length || 0);
        if (entry.sig !== sig) {
          entry.sig = sig;
          while (entry.group.children.length > 0) {
            const ch = entry.group.children[0];
            entry.group.remove(ch);
            disposeObject3DTree(ch);
          }
          const built = this._buildModelSnapshotIntoGroup(entry.group, actor.modelSnapshot);
          entry.meshByPartKey = built.meshByPartKey;
          entry.meshCatalog = built.meshCatalog;
          const activeWin = this._getActiveAnimWindow();
          if (activeWin && (!actor.meshCatalog || (actor.meshCatalog.parts?.length || 0) !== built.meshCatalog.parts.length)) {
            const targetWinId = activeWin.id;
            const targetActorId = actor.id;
            const cat = built.meshCatalog;
            queueMicrotask(() => {
              if (!this._disposed) store.getState().syncActorMeshCatalog(targetWinId, targetActorId, cat);
            });
          }
        }
      } else if (actor.sourceKind === 'rigged' && actor.rigAssetId) {
        const sig = `rig:${actor.rigAssetId}`;
        if (entry.sig !== sig && !entry.loading) {
          entry.loading = true;
          entry.sig = sig;
          instantiateRiggedActor(actor.rigAssetId).then((rigData) => {
            if (this._disposed || !this.actorEntries.has(actor.id)) {
              if (rigData?.root) disposeObject3DTree(rigData.root);
              return;
            }
            entry.loading = false;
            if (!rigData) return;
            entry.rigData = rigData;
            entry.meshByPartKey = rigData.meshByPartKey || new Map();
            entry.meshCatalog = rigData.meshCatalog || null;
            entry.restQuats.clear();
            entry.restPositions.clear();
            entry.restScales.clear();
            for (const bi of rigData.boneInfos || []) {
              entry.restQuats.set(bi.name, new THREE.Quaternion(...bi.restQuat));
            }
            for (const [bName, bone] of rigData.boneByName?.entries() || []) {
              if (!entry.restQuats.has(bName)) entry.restQuats.set(bName, bone.quaternion.clone());
              entry.restPositions.set(bName, bone.position.clone());
              entry.restScales.set(bName, bone.scale.clone());
            }
            entry.group.add(rigData.root);
            this._buildBoneOverlayForEntry(entry, actor.id);
            const curWin = this._getActiveAnimWindow();
            if (curWin && rigData.meshCatalog && !actor.meshCatalog) {
              store.getState().syncActorMeshCatalog(curWin.id, actor.id, rigData.meshCatalog);
            }
            this._syncFromStore(store.getState());
          });
        }
      }
    }

    // Remove deleted actors
    for (const [id, entry] of this.actorEntries.entries()) {
      if (!seen.has(id)) {
        if (this.transform.object && (this.transform.object === entry.group || entry.group.getObjectById(this.transform.object.id))) {
          this.transform.detach();
          this._gizmoTargetMeta = null;
        }
        this.scene.remove(entry.group);
        disposeObject3DTree(entry.group);
        if (entry.boneMarkerGroup) {
          this.helpersGroup.remove(entry.boneMarkerGroup);
          if (entry.boneLines) entry.boneLines.geometry.dispose();
        }
        this.actorEntries.delete(id);
      }
    }
  }

  _syncCamerasAndLightsStructure(sub) {
    // Cameras
    const seenCams = new Set();
    for (const cam of sub.cameras || []) {
      seenCams.add(cam.id);
      let cEntry = this.cameraEntries.get(cam.id);
      if (!cEntry) {
        const camera = new THREE.PerspectiveCamera(cam.fov || 42, this._getAspect(), 0.08, 320);
        const gizmo = buildCameraGizmo(cam.color || '#e5a93c');
        this.helpersGroup.add(gizmo.group);
        cEntry = { camera, gizmo, color: cam.color };
        this.cameraEntries.set(cam.id, cEntry);
      }
      if (cEntry.color !== cam.color) {
        cEntry.color = cam.color;
        cEntry.gizmo.bodyMat.color.set(cam.color || '#e5a93c');
        cEntry.gizmo.lineMat.color.set(cam.color || '#e5a93c');
      }
    }
    for (const [id, cEntry] of this.cameraEntries.entries()) {
      if (!seenCams.has(id)) {
        if (this.transform.object === cEntry.gizmo.group) {
          this.transform.detach();
          this._gizmoTargetMeta = null;
        }
        this.helpersGroup.remove(cEntry.gizmo.group);
        disposeObject3DTree(cEntry.gizmo.group);
        this.cameraEntries.delete(id);
      }
    }

    // Dynamic Lights
    const seenLights = new Set();
    for (const lgt of sub.lights || []) {
      seenLights.add(lgt.id);
      let lEntry = this.lightEntries.get(lgt.id);
      if (lEntry && lEntry.type !== lgt.type) {
        this._removeLightEntry(lgt.id, lEntry);
        lEntry = null;
      }
      if (!lEntry) {
        let light;
        let targetObj = null;
        if (lgt.type === 'spot') {
          light = new THREE.SpotLight(lgt.color || '#ffe5b4', lgt.intensity ?? 3.2, lgt.distance ?? 18, THREE.MathUtils.degToRad(lgt.angleDeg ?? 35), 0.35);
          targetObj = new THREE.Object3D();
          this.scene.add(targetObj);
          light.target = targetObj;
        } else if (lgt.type === 'directional') {
          light = new THREE.DirectionalLight(lgt.color || '#ffffff', lgt.intensity ?? 1.1);
          targetObj = new THREE.Object3D();
          this.scene.add(targetObj);
          light.target = targetObj;
        } else {
          light = new THREE.PointLight(lgt.color || '#8ad8ff', lgt.intensity ?? 2.4, lgt.distance ?? 18);
        }
        this.scene.add(light);
        const gizmo = buildLightGizmo(lgt.type, lgt.color);
        this.helpersGroup.add(gizmo.group);
        lEntry = { type: lgt.type, light, targetObj, gizmo };
        this.lightEntries.set(lgt.id, lEntry);
      }
    }
    for (const [id, lEntry] of this.lightEntries.entries()) {
      if (!seenLights.has(id)) {
        this._removeLightEntry(id, lEntry);
      }
    }
  }

  _removeLightEntry(id, lEntry) {
    if (this.transform.object === lEntry.gizmo.group) {
      this.transform.detach();
      this._gizmoTargetMeta = null;
    }
    this.scene.remove(lEntry.light);
    if (lEntry.targetObj) this.scene.remove(lEntry.targetObj);
    this.helpersGroup.remove(lEntry.gizmo.group);
    disposeObject3DTree(lEntry.gizmo.group);
    this.lightEntries.delete(id);
  }

  _applyEvaluatedStateToScene(sub, evalState, isLivePreview = true) {
    // 1. Global Light (supports enabled toggle + optional timeline keyframes!)
    const gl = evalState.globalLight || sub.globalLight || {};
    const glEnabled = gl.enabled !== false;
    const az = THREE.MathUtils.degToRad(Number(gl.sunAzimuth ?? 42));
    const el = THREE.MathUtils.degToRad(Number(gl.sunElevation ?? 52));
    const r = 16;
    this.sunLight.position.set(
      Math.cos(el) * Math.sin(az) * r,
      Math.sin(el) * r,
      Math.cos(el) * Math.cos(az) * r
    );
    this.sunLight.visible = glEnabled;
    this.sunLight.intensity = glEnabled ? Number(gl.sunIntensity ?? 1.3) : 0;
    this.sunLight.color.set(gl.sunColor || '#fff8ec');
    this.ambientLight.intensity = glEnabled ? Number(gl.ambientIntensity ?? 0.52) : 0;
    this.hemiLight.intensity = glEnabled ? Number(gl.hemiIntensity ?? 0.42) : 0;
    this.rimLight.intensity = glEnabled ? 0.25 : 0;

    // 2. Skybox
    this.skyboxDome.update(sub.skybox);

    // 3. Fog & Deterministic Particles
    const fx = sub.effects || {};
    if (fx.fogEnabled) {
      const near = Math.max(0.5, Number(fx.fogNear ?? 10));
      const far = Math.max(near + 2, Number(fx.fogFar ?? 46));
      if (!this.scene.fog) {
        this.scene.fog = new THREE.Fog(fx.fogColor || '#9fbce0', near, far);
      } else {
        this.scene.fog.color.set(fx.fogColor || '#9fbce0');
        this.scene.fog.near = near;
        this.scene.fog.far = far;
      }
    } else {
      this.scene.fog = null;
    }
    this._updateParticlesDeterministic(fx, evalState.timeSec);

    // 4. Actors (Transform + Rigged Bone Poses)
    for (const actor of sub.actors || []) {
      const entry = this.actorEntries.get(actor.id);
      const aEval = evalState.actors[actor.id];
      if (!entry || !aEval) continue;
      entry.group.visible = aEval.visible;

      const draggingThisActor =
        isLivePreview && this._gizmoDragging && this._gizmoTargetMeta?.kind === 'actor' && this._gizmoTargetMeta.id === actor.id;
      if (!draggingThisActor) {
        entry.group.position.set(aEval.position[0], aEval.position[1], aEval.position[2]);
        entry.group.rotation.set(aEval.rotation[0], aEval.rotation[1], aEval.rotation[2]);
        entry.group.scale.set(aEval.scale[0], aEval.scale[1], aEval.scale[2]);
      }

      if (entry.rigData?.boneByName) {
        const pose = aEval.bonePose || {};
        for (const [bName, bone] of entry.rigData.boneByName.entries()) {
          const draggingThisBone =
            isLivePreview &&
            this._gizmoDragging &&
            this._gizmoTargetMeta?.kind === 'bone' &&
            this._gizmoTargetMeta.id === actor.id &&
            this._gizmoTargetMeta.boneName === bName;
          if (draggingThisBone) continue;

          const rawPose = pose[bName];
          const qArr = Array.isArray(rawPose) ? rawPose : rawPose?.q;
          const pArr = rawPose && !Array.isArray(rawPose) ? rawPose.p : null;
          const sArr = rawPose && !Array.isArray(rawPose) ? rawPose.s : null;

          if (Array.isArray(qArr) && qArr.length === 4) {
            bone.quaternion.set(qArr[0], qArr[1], qArr[2], qArr[3]).normalize();
          } else {
            const rq = entry.restQuats.get(bName);
            if (rq) bone.quaternion.copy(rq);
          }

          if (Array.isArray(pArr) && pArr.length === 3) {
            bone.position.set(pArr[0], pArr[1], pArr[2]);
          } else {
            const rp = entry.restPositions?.get(bName);
            if (rp) bone.position.copy(rp);
          }

          if (Array.isArray(sArr) && sArr.length === 3) {
            bone.scale.set(
              Math.max(0.01, sArr[0]),
              Math.max(0.01, sArr[1]),
              Math.max(0.01, sArr[2])
            );
          } else {
            const rs = entry.restScales?.get(bName);
            if (rs) bone.scale.copy(rs);
          }
        }
      }

      if (entry.meshByPartKey && entry.meshByPartKey.size > 0) {
        applyActorMorphsAndVisibility(
          entry.meshByPartKey,
          entry.meshCatalog || actor.meshCatalog,
          aEval.morphWeights,
          aEval.hiddenMeshParts
        );
      }
    }

    // 5. Cameras
    const aspect = this._getAspect();
    for (const cam of sub.cameras || []) {
      const cEntry = this.cameraEntries.get(cam.id);
      const cEval = evalState.cameras[cam.id];
      if (!cEntry || !cEval) continue;

      const draggingThisCam =
        isLivePreview && this._gizmoDragging && this._gizmoTargetMeta?.kind === 'camera' && this._gizmoTargetMeta.id === cam.id;

      cEntry.camera.fov = Math.max(12, Math.min(120, Number(cEval.fov ?? 42)));
      cEntry.camera.aspect = aspect;
      cEntry.camera.updateProjectionMatrix();

      if (!draggingThisCam) {
        cEntry.camera.position.set(cEval.position[0], cEval.position[1], cEval.position[2]);
      } else {
        cEntry.camera.position.copy(cEntry.gizmo.group.position);
      }
      cEntry.camera.lookAt(cEval.target[0], cEval.target[1], cEval.target[2]);
      if (cEval.roll) {
        cEntry.camera.rotateZ(THREE.MathUtils.degToRad(cEval.roll));
      }

      if (!draggingThisCam) {
        cEntry.gizmo.group.position.copy(cEntry.camera.position);
        cEntry.gizmo.group.quaternion.copy(cEntry.camera.quaternion);
      }
    }

    // 6. Dynamic Lights
    for (const lgt of sub.lights || []) {
      const lEntry = this.lightEntries.get(lgt.id);
      const lEval = evalState.lights[lgt.id];
      if (!lEntry || !lEval) continue;

      const draggingThisLight =
        isLivePreview && this._gizmoDragging && this._gizmoTargetMeta?.kind === 'light' && this._gizmoTargetMeta.id === lgt.id;

      lEntry.light.visible = lgt.enabled !== false;
      lEntry.light.intensity = lgt.enabled !== false ? Number(lEval.intensity ?? 2) : 0;
      lEntry.light.color.set(lEval.color || '#ffffff');
      if (lEntry.type === 'point' || lEntry.type === 'spot') {
        lEntry.light.distance = Number(lgt.distance ?? 18);
      }
      if (lEntry.type === 'spot') {
        lEntry.light.angle = THREE.MathUtils.degToRad(Math.max(5, Math.min(82, Number(lgt.angleDeg ?? 35))));
      }
      if (!draggingThisLight) {
        lEntry.light.position.set(lEval.position[0], lEval.position[1], lEval.position[2]);
        lEntry.gizmo.group.position.copy(lEntry.light.position);
      } else {
        lEntry.light.position.copy(lEntry.gizmo.group.position);
      }
      if (lEntry.targetObj) {
        lEntry.targetObj.position.set(lEval.target[0], lEval.target[1], lEval.target[2]);
        lEntry.targetObj.updateMatrixWorld();
      }
      lEntry.gizmo.mat.color.set(lEval.color || '#ffffff');
      lEntry.gizmo.ringMat.color.set(lEval.color || '#ffffff');
      lEntry.gizmo.group.visible = lgt.enabled !== false;
    }
  }

  _updatePhotoViewfinderLayout(camObj) {
    if (!this.photoVfEl) return;
    if (!camObj || camObj.captureMode !== 'photo') {
      this.photoVfEl.classList.add('hidden');
      return;
    }
    this.photoVfEl.classList.remove('hidden');

    const photo = createDefaultPhotoConfig(camObj.photo || {});
    const vpW = Math.max(1, this.container.clientWidth);
    const vpH = Math.max(1, this.container.clientHeight);
    const vpAspect = vpW / vpH;
    const targetAspect = Math.max(0.2, photo.width / Math.max(1, photo.height));

    let frameW = vpW;
    let frameH = vpH;
    if (vpAspect > targetAspect) {
      frameH = vpH;
      frameW = Math.round(vpH * targetAspect);
    } else {
      frameW = vpW;
      frameH = Math.round(vpW / targetAspect);
    }

    const left = Math.max(0, Math.round((vpW - frameW) / 2));
    const top = Math.max(0, Math.round((vpH - frameH) / 2));
    const right = Math.max(0, vpW - left - frameW);
    const bottom = Math.max(0, vpH - top - frameH);

    const mTop = this.photoVfEl.querySelector('.vf-mask-top');
    const mBot = this.photoVfEl.querySelector('.vf-mask-bottom');
    const mLeft = this.photoVfEl.querySelector('.vf-mask-left');
    const mRight = this.photoVfEl.querySelector('.vf-mask-right');
    const box = this.photoVfEl.querySelector('.vf-frame-box');

    if (mTop) mTop.style.height = `${top}px`;
    if (mBot) mBot.style.height = `${bottom}px`;
    if (mLeft) {
      mLeft.style.top = `${top}px`;
      mLeft.style.bottom = `${bottom}px`;
      mLeft.style.width = `${left}px`;
    }
    if (mRight) {
      mRight.style.top = `${top}px`;
      mRight.style.bottom = `${bottom}px`;
      mRight.style.width = `${right}px`;
    }
    if (box) {
      box.style.left = `${left}px`;
      box.style.top = `${top}px`;
      box.style.width = `${frameW}px`;
      box.style.height = `${frameH}px`;
    }

    if (this.photoVfBadgeEl) {
      this.photoVfBadgeEl.textContent = `📷 ${camObj.name} · ${photo.aspectRatio} · ${photo.width}×${photo.height} · ${photo.format.toUpperCase()}`;
    }
  }

  _applyRealtimeFX(sub, win) {
    const fx = sub.effects || {};
    const filterObj = COLOR_FILTERS.find((f) => f.id === fx.colorFilter) || COLOR_FILTERS[0];
    const viewingSceneCam = Boolean(win.activeViewCameraId && win.activeViewCameraId !== 'view');
    const camObj = viewingSceneCam
      ? (sub.cameras || []).find((c) => c.id === win.activeViewCameraId) || null
      : null;
    const isPhotoCam = Boolean(camObj && camObj.captureMode === 'photo');

    const parts = [];
    if (filterObj.css && filterObj.css !== 'none') parts.push(filterObj.css);
    if (fx.bloomEnabled && fx.bloomStrength > 0.01) {
      const b = 1 + fx.bloomStrength * 0.14;
      const sat = 1 + fx.bloomStrength * 0.15;
      parts.push(`brightness(${b.toFixed(2)}) saturate(${sat.toFixed(2)})`);
    }

    if (isPhotoCam) {
      const p = createDefaultPhotoConfig(camObj.photo || {});
      if (Math.abs(p.exposure - 1) > 0.01) parts.push(`brightness(${p.exposure.toFixed(2)})`);
      if (Math.abs(p.contrast - 1) > 0.01) parts.push(`contrast(${p.contrast.toFixed(2)})`);
      if (Math.abs(p.saturation - 1) > 0.01) parts.push(`saturate(${p.saturation.toFixed(2)})`);
      if (p.softFocus > 0.02) parts.push(`blur(${(p.softFocus * 1.4).toFixed(2)}px)`);
    }

    this.renderer.domElement.style.filter = parts.length > 0 ? parts.join(' ') : 'none';

    if (this.vignetteEl) {
      if (fx.vignetteEnabled && fx.vignetteStrength > 0.01) {
        const s = Math.max(0.05, Math.min(1, Number(fx.vignetteStrength)));
        this.vignetteEl.style.opacity = '1';
        this.vignetteEl.style.background = `radial-gradient(ellipse at center, rgba(0,0,0,0) 44%, rgba(0,0,0,${(s * 0.78).toFixed(2)}) 100%)`;
      } else {
        this.vignetteEl.style.opacity = '0';
      }
    }

    if (this.cinemaFrameEl) {
      const showVideoFrame = viewingSceneCam && !isPhotoCam;
      this.cinemaFrameEl.classList.toggle('hidden', !showVideoFrame);
      if (showVideoFrame && this.cinemaLabelEl) {
        this.cinemaLabelEl.textContent = `🎥 ${camObj?.name || 'Kamera'} · ${(camObj?.fov ?? 42)}°`;
      }
    }

    this._updatePhotoViewfinderLayout(isPhotoCam ? camObj : null);
  }

  _syncActiveCameraAndGizmo(win, sub, evalState) {
    const isPlaying = store.getState().animPlaying;
    const desiredCamId =
      win.activeViewCameraId === 'view'
        ? 'view'
        : isPlaying
          ? evalState.activeCutCameraId || win.activeViewCameraId
          : win.activeViewCameraId;

    let nextCam = this.viewCamera;
    let nextTarget = this._viewTarget;

    if (desiredCamId !== 'view' && this.cameraEntries.has(desiredCamId)) {
      const cEntry = this.cameraEntries.get(desiredCamId);
      nextCam = cEntry.camera;
      const cEval = evalState.cameras[desiredCamId];
      if (cEval?.target) {
        nextTarget = new THREE.Vector3(cEval.target[0], cEval.target[1], cEval.target[2]);
      }
    }

    this.activeRenderCamera = nextCam;

    if (this._lastCamModeId !== desiredCamId) {
      this._lastCamModeId = desiredCamId;
      this._syncingCameraFromOrbit = true;
      this.orbit.object = nextCam;
      this.orbit.target.copy(nextTarget);
      this.orbit.update();
      this._syncingCameraFromOrbit = false;
      this.transform.camera = nextCam;
    } else if (desiredCamId !== 'view' && !this._orbitDragging && !this._gizmoDragging) {
      this._syncingCameraFromOrbit = true;
      this.orbit.target.copy(nextTarget);
      this.orbit.update();
      this._syncingCameraFromOrbit = false;
    }

    // Hide camera gizmos when viewing through that exact camera
    for (const [camId, cEntry] of this.cameraEntries.entries()) {
      cEntry.gizmo.group.visible = desiredCamId === 'view' || camId !== desiredCamId;
    }

    this.gridHelper.visible = win.showGrid !== false;

    // Attach TransformControls to the right selected target (unless playing)
    if (isPlaying) {
      if (this.transform.object) this.transform.detach();
      this.transform.getHelper().visible = false;
      this._gizmoTargetMeta = null;
      return;
    }

    let targetObj = null;
    let targetMeta = null;
    let mode = ['translate', 'rotate', 'scale'].includes(win.gizmoMode) ? win.gizmoMode : 'translate';
    let space = mode === 'scale' ? 'local' : 'world';

    if (win.toolMode === 'pose' && win.selectedKind === 'actor' && win.selectedId && win.selectedBoneName) {
      const aEntry = this.actorEntries.get(win.selectedId);
      const bone = aEntry?.rigData?.boneByName?.get(win.selectedBoneName);
      if (bone) {
        targetObj = bone;
        targetMeta = { kind: 'bone', id: win.selectedId, boneName: win.selectedBoneName };
        space = 'local';
      }
    } else if (win.selectedKind === 'actor' && win.selectedId) {
      const aEntry = this.actorEntries.get(win.selectedId);
      if (aEntry && aEntry.group.visible) {
        targetObj = aEntry.group;
        targetMeta = { kind: 'actor', id: win.selectedId };
      }
    } else if (win.selectedKind === 'camera' && win.selectedId && desiredCamId === 'view') {
      const cEntry = this.cameraEntries.get(win.selectedId);
      if (cEntry) {
        targetObj = cEntry.gizmo.group;
        targetMeta = { kind: 'camera', id: win.selectedId };
        mode = mode === 'rotate' ? 'rotate' : 'translate';
        space = mode === 'rotate' ? 'local' : 'world';
      }
    } else if (win.selectedKind === 'light' && win.selectedId) {
      const lEntry = this.lightEntries.get(win.selectedId);
      if (lEntry) {
        targetObj = lEntry.gizmo.group;
        targetMeta = { kind: 'light', id: win.selectedId };
        mode = 'translate';
      }
    }

    if (targetObj) {
      if (this.transform.object !== targetObj) {
        this.transform.attach(targetObj);
      }
      this.transform.setMode(mode);
      this.transform.setSpace(space);
      this.transform.getHelper().visible = true;
      this._gizmoTargetMeta = targetMeta;
    } else {
      if (this.transform.object) this.transform.detach();
      this.transform.getHelper().visible = false;
      this._gizmoTargetMeta = null;
    }
  }

  _syncFromStore(state) {
    const win = this._getActiveAnimWindow(state);
    const sub = state.getActiveSubScene(win);
    if (!win || !sub) return;

    if (!state.animPlaying) {
      this._playbackFrame = Number(sub.timeline.currentFrame || 0);
    }

    this._syncActors(sub);
    this._syncCamerasAndLightsStructure(sub);

    const evalFrame = state.animPlaying ? this._playbackFrame : Number(sub.timeline.currentFrame || 0);
    const evalState = evaluateSubSceneAtFrame(sub, evalFrame, { useLiveEdits: !state.animPlaying });
    this._applyEvaluatedStateToScene(sub, evalState, true);
    this._syncActiveCameraAndGizmo(win, sub, evalState);
    this._applyRealtimeFX(sub, win);
    this._updateBoneOverlays(win);
  }

  _getAspect() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    return w / Math.max(1, h);
  }

  resize() {
    if (this._disposed) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    const aspect = w / h;
    this.viewCamera.aspect = aspect;
    this.viewCamera.updateProjectionMatrix();
    for (const cEntry of this.cameraEntries.values()) {
      cEntry.camera.aspect = aspect;
      cEntry.camera.updateProjectionMatrix();
    }
    const state = store.getState();
    const win = this._getActiveAnimWindow(state);
    const sub = state.getActiveSubScene(win);
    if (win && sub && win.activeViewCameraId !== 'view') {
      const camObj = sub.cameras.find((c) => c.id === win.activeViewCameraId);
      if (camObj?.captureMode === 'photo') {
        this._updatePhotoViewfinderLayout(camObj);
      }
    }
  }

  /**
   * Deterministic offline frame renderer used by clipRenderer.js (Video & PNG Sequence)
   * AND Photo Camera capture (PNG / JPG with Exposure/Contrast/Saturation, Soft Focus,
   * Film Grain & Chromatic Aberration).
   */
  renderDeterministicFrameToCanvas(subScene, frame, cameraSource, outCanvas, extraOpts = {}) {
    const state = store.getState();
    const win = this._getActiveAnimWindow(state);
    this._syncActors(subScene);
    this._syncCamerasAndLightsStructure(subScene);

    const evalState = evaluateSubSceneAtFrame(subScene, frame);
    this._applyEvaluatedStateToScene(subScene, evalState, false);

    // Choose target camera
    const targetCamId = cameraSource === 'timeline' ? evalState.activeCutCameraId : cameraSource;
    let renderCam = this.cameraEntries.get(targetCamId)?.camera || null;
    if (!renderCam) {
      const firstId = subScene.cameras?.[0]?.id;
      renderCam = this.cameraEntries.get(firstId)?.camera || this.viewCamera;
    }

    // Save state & hide all editor overlays
    const prevHelpersVis = this.helpersGroup.visible;
    const prevTransformVis = this.transform.getHelper().visible;
    const prevSize = new THREE.Vector2();
    this.renderer.getSize(prevSize);
    const prevPixelRatio = this.renderer.getPixelRatio();
    const prevAspect = renderCam.aspect;
    const prevFov = renderCam.fov;

    this.helpersGroup.visible = false;
    this.transform.getHelper().visible = false;

    const outW = outCanvas.width;
    const outH = outCanvas.height;
    const outAspect = outW / Math.max(1, outH);

    // Match viewfinder framing 1:1 when photo aspect is wider than live viewport (letterboxed)
    if (extraOpts.matchViewfinderCrop) {
      const vpAspect = this._getAspect();
      if (outAspect > vpAspect + 0.001) {
        const halfFovRad = THREE.MathUtils.degToRad(prevFov * 0.5);
        const adjusted = Math.atan(Math.tan(halfFovRad) * (vpAspect / outAspect));
        renderCam.fov = THREE.MathUtils.radToDeg(adjusted * 2);
      }
    }

    this.renderer.setPixelRatio(1);
    this.renderer.setSize(outW, outH, false);
    renderCam.aspect = outAspect;
    renderCam.updateProjectionMatrix();

    this.renderer.render(this.scene, renderCam);

    // Composite onto outCanvas with WYSIWYG Color Filter, Photo Grading, Bloom, Soft Focus,
    // Chromatic Aberration, Film Grain & Vignette
    const ctx = outCanvas.getContext('2d');
    const fx = subScene.effects || {};
    const photo = extraOpts.photoConfig || null;
    const filterObj = COLOR_FILTERS.find((f) => f.id === fx.colorFilter) || COLOR_FILTERS[0];

    const filterParts = [];
    if (filterObj.css && filterObj.css !== 'none') filterParts.push(filterObj.css);
    if (photo) {
      if (Math.abs((photo.exposure ?? 1) - 1) > 0.01) filterParts.push(`brightness(${Number(photo.exposure).toFixed(2)})`);
      if (Math.abs((photo.contrast ?? 1) - 1) > 0.01) filterParts.push(`contrast(${Number(photo.contrast).toFixed(2)})`);
      if (Math.abs((photo.saturation ?? 1) - 1) > 0.01) filterParts.push(`saturate(${Number(photo.saturation).toFixed(2)})`);
    }

    ctx.save();
    ctx.clearRect(0, 0, outW, outH);
    ctx.filter = filterParts.length > 0 ? filterParts.join(' ') : 'none';
    ctx.drawImage(this.renderer.domElement, 0, 0, outW, outH);
    ctx.restore();

    // Anime-Glow Bloom pass (fast downscaled blur + additive screen composite)
    if (fx.bloomEnabled && fx.bloomStrength > 0.01) {
      const bw = Math.max(64, Math.round(outW * 0.25));
      const bh = Math.max(36, Math.round(outH * 0.25));
      if (!this._bloomCanvas) this._bloomCanvas = document.createElement('canvas');
      this._bloomCanvas.width = bw;
      this._bloomCanvas.height = bh;
      const bctx = this._bloomCanvas.getContext('2d');
      bctx.clearRect(0, 0, bw, bh);
      bctx.filter = `blur(${Math.round(4 + fx.bloomStrength * 10)}px) brightness(1.18) contrast(1.22)`;
      bctx.drawImage(outCanvas, 0, 0, bw, bh);
      bctx.filter = 'none';

      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = Math.max(0.08, Math.min(0.85, fx.bloomStrength * 0.65));
      ctx.drawImage(this._bloomCanvas, 0, 0, outW, outH);
      ctx.restore();
    }

    // Photo Effect: Soft Focus (dreamy lens diffusion glow)
    if (photo && photo.softFocus > 0.01) {
      const sf = Math.max(0, Math.min(1, Number(photo.softFocus)));
      const sw = Math.max(96, Math.round(outW * 0.35));
      const sh = Math.max(96, Math.round(outH * 0.35));
      if (!this._softCanvas) this._softCanvas = document.createElement('canvas');
      this._softCanvas.width = sw;
      this._softCanvas.height = sh;
      const sctx = this._softCanvas.getContext('2d');
      sctx.clearRect(0, 0, sw, sh);
      sctx.filter = `blur(${(2 + sf * 9).toFixed(1)}px)`;
      sctx.drawImage(outCanvas, 0, 0, sw, sh);
      sctx.filter = 'none';

      ctx.save();
      ctx.globalCompositeOperation = 'lighten';
      ctx.globalAlpha = 0.22 + sf * 0.45;
      ctx.drawImage(this._softCanvas, 0, 0, outW, outH);
      ctx.restore();
    }

    // Photo Effect: Chromatic Aberration (RGB edge fringe) & Film Grain (pixel pass)
    const caAmount = photo ? Math.max(0, Math.min(1, Number(photo.chromaticAberration || 0))) : 0;
    const grainAmount = photo ? Math.max(0, Math.min(1, Number(photo.filmGrain || 0))) : 0;
    if (caAmount > 0.01 || grainAmount > 0.01) {
      const imgData = ctx.getImageData(0, 0, outW, outH);
      const src = new Uint8ClampedArray(imgData.data);
      const dst = imgData.data;
      const shiftPx = Math.round(caAmount * Math.max(2, outW * 0.0055));
      const grainAmp = grainAmount * 36;
      const rand = seededRand(77123 + Math.round(frame) * 31);

      for (let y = 0; y < outH; y++) {
        const rowOff = y * outW;
        for (let x = 0; x < outW; x++) {
          const i = (rowOff + x) * 4;
          let r = src[i];
          let g = src[i + 1];
          let b = src[i + 2];

          if (shiftPx > 0) {
            const rx = Math.min(outW - 1, x + shiftPx);
            const bx = Math.max(0, x - shiftPx);
            r = src[(rowOff + rx) * 4];
            b = src[(rowOff + bx) * 4 + 2];
          }

          if (grainAmp > 0.2) {
            const n = (rand() - 0.5) * grainAmp;
            r = Math.max(0, Math.min(255, r + n));
            g = Math.max(0, Math.min(255, g + n));
            b = Math.max(0, Math.min(255, b + n));
          }

          dst[i] = r;
          dst[i + 1] = g;
          dst[i + 2] = b;
        }
      }
      ctx.putImageData(imgData, 0, 0);
    }

    // Vignette pass
    if (fx.vignetteEnabled && fx.vignetteStrength > 0.01) {
      const strength = Math.max(0.05, Math.min(1, Number(fx.vignetteStrength)));
      const rad = Math.hypot(outW, outH) * 0.56;
      const grad = ctx.createRadialGradient(outW * 0.5, outH * 0.5, rad * 0.42, outW * 0.5, outH * 0.5, rad);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, `rgba(0,0,0,${(strength * 0.78).toFixed(2)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, outW, outH);
    }

    // Restore viewport size & editor overlays
    this.helpersGroup.visible = prevHelpersVis;
    this.transform.getHelper().visible = prevTransformVis;
    renderCam.fov = prevFov;
    renderCam.aspect = prevAspect;
    renderCam.updateProjectionMatrix();
    this.renderer.setPixelRatio(prevPixelRatio);
    this.renderer.setSize(prevSize.x, prevSize.y, false);
    if (win) this._syncFromStore(store.getState());
  }

  /**
   * Captures a high-resolution PNG or JPG photo directly through the given camera lens
   * using its configured aspect ratio, resolution, photo effects, and Photo Save Path settings.
   */
  async capturePhotoFromCamera(camId) {
    const state = store.getState();
    const win = this._getActiveAnimWindow(state);
    const sub = state.getActiveSubScene(win);
    if (!win || !sub) return;
    const camObj = (sub.cameras || []).find((c) => c.id === camId) || sub.cameras?.[0];
    if (!camObj) return;

    const photo = createDefaultPhotoConfig(camObj.photo || {});
    const w = Math.max(64, Math.min(7680, Math.round(Number(photo.width) || 1920)));
    const h = Math.max(64, Math.min(7680, Math.round(Number(photo.height) || 1080)));

    // Brief viewfinder shutter flash feedback
    if (this.photoVfFlashEl) {
      this.photoVfFlashEl.classList.remove('active');
      void this.photoVfFlashEl.offsetWidth;
      this.photoVfFlashEl.classList.add('active');
    }

    const outCanvas = document.createElement('canvas');
    outCanvas.width = w;
    outCanvas.height = h;

    const frame = Math.round(sub.timeline.currentFrame || 0);
    this.renderDeterministicFrameToCanvas(sub, frame, camObj.id, outCanvas, {
      photoConfig: photo,
      matchViewfinderCrop: true
    });

    const isJpg = photo.format === 'jpg';
    const mimeType = isJpg ? 'image/jpeg' : 'image/png';
    const ext = isJpg ? '.jpg' : '.png';
    const quality = isJpg ? Math.max(0.5, Math.min(1, Number(photo.jpgQuality ?? 0.92))) : undefined;

    const blob = await new Promise((resolve) => outCanvas.toBlob(resolve, mimeType, quality));
    if (!blob) {
      state.showToast('Foto konnte nicht erzeugt werden', 'error');
      return;
    }

    const basePrefix = (state.fileSettings?.photoFileName || 'AAPimation_Foto')
      .replace(/\.(png|jpg|jpeg)$/i, '')
      .replace(/[^\w\-äöüÄÖÜß]/g, '_') || 'AAPimation_Foto';
    const camSafe = (camObj.name || 'Kamera').replace(/[^\w\-äöüÄÖÜß]/g, '_');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(11, 19);
    const overrideFileName = `${basePrefix}_${camSafe}_${w}x${h}_${stamp}${ext}`;

    try {
      const res = await saveBlobWithSettings(blob, {
        kind: 'photo',
        fileSettings: state.fileSettings,
        overrideFileName,
        extension: ext,
        mimeType,
        description: `Foto (${ext.toUpperCase()})`
      });
      if (!res.cancelled) {
        state.showToast(
          `📸 Foto gespeichert: ${res.location} (${w}×${h}, ${Math.round(blob.size / 1024)} KB)`,
          'success'
        );
      }
    } catch (err) {
      state.showToast(`Foto-Speicherfehler: ${err.message}`, 'error');
    }
  }

  setActive(active) {
    if (this._disposed) return;
    const next = Boolean(active);
    if (this.isActive === next) return;
    this.isActive = next;

    if (!next) {
      if (this._rafId !== null) {
        cancelAnimationFrame(this._rafId);
        this._rafId = null;
      }
      if (store.getState().animPlaying) {
        store.getState().setAnimPlaying(false);
      }
      return;
    }

    this.resize();
    this._syncFromStore(store.getState());
    this._lastTime = performance.now();
    this._startLoop();
  }

  _startLoop() {
    if (this._rafId !== null || !this.isActive || this._disposed) return;

    const tick = (now) => {
      if (!this.isActive || this._disposed) {
        this._rafId = null;
        return;
      }
      this._rafId = requestAnimationFrame(tick);

      const dtSec = Math.min(0.1, Math.max(0, (now - this._lastTime) / 1000));
      this._lastTime = now;

      const state = store.getState();
      const win = this._getActiveAnimWindow(state);
      const sub = state.getActiveSubScene(win);

      if (win && sub && state.animPlaying) {
        const fps = Math.max(1, Number(sub.timeline.fps) || 24);
        const dur = Math.max(1, Number(sub.timeline.durationFrames) || 120);
        this._playbackFrame += dtSec * fps;
        if (this._playbackFrame >= dur) {
          if (sub.timeline.loop !== false) {
            this._playbackFrame = this._playbackFrame % dur;
          } else {
            this._playbackFrame = dur;
            state.setAnimCurrentFrame(win.id, dur);
            state.setAnimPlaying(false);
          }
        }
        const evalState = evaluateSubSceneAtFrame(sub, this._playbackFrame);
        this._applyEvaluatedStateToScene(sub, evalState, true);
        this._syncActiveCameraAndGizmo(win, sub, evalState);
        if (this.onPlaybackTick) {
          this.onPlaybackTick(this._playbackFrame, fps, dur);
        }
      } else if (win) {
        this._updateBoneOverlays(win);
      }

      if (this.orbit.enabled) {
        this.orbit.update();
      }
      this.renderer.render(this.scene, this.activeRenderCamera);
    };

    this._rafId = requestAnimationFrame(tick);
  }

  dispose() {
    if (this._disposed) return;
    this._disposed = true;
    this.isActive = false;

    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    if (this._unsubscribe) this._unsubscribe();
    if (this._resizeObserver) this._resizeObserver.disconnect();

    const dom = this.renderer.domElement;
    dom.removeEventListener('pointerdown', this._onPointerDown);
    dom.removeEventListener('pointerup', this._onPointerUp);
    dom.removeEventListener('contextmenu', this._onContextMenu);
    window.removeEventListener('keydown', this._onKeyDown);
    this.photoVfShutterEl?.removeEventListener('click', this._onShutterClick);
    this.photoVfEl?.classList.add('hidden');

    this.transform.detach();
    this.transform.dispose();
    this.orbit.dispose();

    for (const entry of this.actorEntries.values()) {
      disposeObject3DTree(entry.group);
      if (entry.boneLines) entry.boneLines.geometry.dispose();
    }
    this.actorEntries.clear();

    for (const cEntry of this.cameraEntries.values()) {
      disposeObject3DTree(cEntry.gizmo.group);
    }
    this.cameraEntries.clear();

    for (const lEntry of this.lightEntries.values()) {
      disposeObject3DTree(lEntry.gizmo.group);
    }
    this.lightEntries.clear();

    this._boneSphereGeo.dispose();
    this._boneMatNormal.dispose();
    this._boneMatSelected.dispose();
    this._boneLineMat.dispose();
    this._particleGeo.dispose();
    this._particleMat.dispose();
    this.skyboxDome.dispose();

    this.renderer.dispose();
    if (dom.parentNode) dom.parentNode.removeChild(dom);
    disposeAllRiggedAssets();
  }
}
