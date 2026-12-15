import * as THREE from 'three';
import { OrbitControls } from '../../vendor/three/OrbitControls.js';
import { TransformControls } from '../../vendor/three/TransformControls.js';
import { store } from '../store.js';
import { buildObjectGeometries } from '../geometry/templates.js';
import { createInvertedHullGeometry } from '../geometry/outlineGeometry.js';
import { createAnimeToonMaterial, createOutlineMaterial, getTextureFromDataUrl } from '../geometry/toonMaterial.js';
import { mergeParts } from '../geometry/modifiers.js';
import { getAsset } from '../import/assetRegistry.js';
import { matchesKeybinding } from '../keybindings.js';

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

export class Viewport3D {
  constructor(containerEl) {
    this.container = containerEl;
    this.isActive = true;
    this.objectMap = new Map(); // id -> { group, primaryMesh, accentMesh, extraMeshes, outlineMesh, geoSig, matSig }

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(46, 1, 0.1, 250);
    this.camera.position.set(7.5, 5.6, 8.8);

    const isSoftwareGl = detectSoftwareWebGL();
    this.renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.container.appendChild(this.renderer.domElement);
    this._maxAnisotropy = Math.min(16, this.renderer.capabilities.getMaxAnisotropy() || 4);

    // Balanced 3-Point Studio Lighting (Key + Sky/Ground Hemisphere + Subtle Rim)
    this.ambientLight = new THREE.AmbientLight('#ffffff', 0.35);
    this.scene.add(this.ambientLight);

    this.hemiLight = new THREE.HemisphereLight('#dce9ff', '#3a3d4a', 0.55);
    this.scene.add(this.hemiLight);

    this.dirLight = new THREE.DirectionalLight('#fff8ef', 1.35);
    this.scene.add(this.dirLight);

    this.rimLight = new THREE.DirectionalLight('#bfd9ff', 0.32);
    this.rimLight.position.set(-10, 8, -12);
    this.scene.add(this.rimLight);

    // Grid & Axes Cross
    this.gridHelper = new THREE.GridHelper(28, 28, '#4a5568', '#2a303c');
    this.gridHelper.position.y = 0.001;
    this.scene.add(this.gridHelper);

    this.axesHelper = new THREE.AxesHelper(2.8);
    this.axesHelper.position.y = 0.005;
    this.scene.add(this.axesHelper);

    // Selection highlight box
    this.selectionBox = new THREE.BoxHelper(new THREE.Object3D(), '#e5a93c');
    this.selectionBox.visible = false;
    this.selectionBox.material.transparent = true;
    this.selectionBox.material.opacity = 0.85;
    this.scene.add(this.selectionBox);

    // Multi-selection highlight boxes for Fusionieren mode
    this.fuseBoxHelpers = new Map(); // id -> THREE.BoxHelper

    // Cut-line SVG overlay elements
    this.cutOverlayEl = document.getElementById('cut-line-overlay');
    this.cutLineShadowEl = document.getElementById('cut-line-shadow');
    this.cutLineStrokeEl = document.getElementById('cut-line-stroke');
    this.cutPtStartEl = document.getElementById('cut-pt-start');
    this.cutPtEndEl = document.getElementById('cut-pt-end');
    this.cutSession = null;

    // Axis guide line for modal G/R/S + X/Y/Z
    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-40, 0, 0),
      new THREE.Vector3(40, 0, 0)
    ]);
    this.axisGuideLine = new THREE.Line(
      lineGeo,
      new THREE.LineBasicMaterial({ color: '#ff5252', transparent: true, opacity: 0.85 })
    );
    this.axisGuideLine.visible = false;
    this.scene.add(this.axisGuideLine);

    // Blender-style OrbitControls (Middle Mouse Orbit, Shift+Middle Pan, Wheel Zoom, Alt+LMB fallback)
    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.09;
    this.orbit.target.set(0, 1.2, 0);
    this.orbit.mouseButtons = {
      LEFT: null,
      MIDDLE: THREE.MOUSE.ROTATE,
      RIGHT: null
    };
    this.orbit.update();

    // TransformControls (Gizmos)
    this.transform = new TransformControls(this.camera, this.renderer.domElement);
    this.transform.setSpace('world');
    this.scene.add(this.transform.getHelper());

    this._gizmoDragging = false;
    this._gizmoHistoryPushed = false;

    this.transform.addEventListener('dragging-changed', (e) => {
      this._gizmoDragging = e.value;
      this.orbit.enabled = !e.value;
      if (e.value) {
        this._gizmoHistoryPushed = false;
      } else {
        this._gizmoHistoryPushed = false;
      }
    });

    this.transform.addEventListener('objectChange', () => {
      const attached = this.transform.object;
      if (!attached || !attached.userData.objectId) return;
      const id = attached.userData.objectId;

      if (!this._gizmoHistoryPushed) {
        store.getState().pushHistory();
        this._gizmoHistoryPushed = true;
      }

      store.getState().updateObject(
        id,
        {
          position: [
            Number(attached.position.x.toFixed(3)),
            Number(attached.position.y.toFixed(3)),
            Number(attached.position.z.toFixed(3))
          ],
          rotation: [
            Number(attached.rotation.x.toFixed(4)),
            Number(attached.rotation.y.toFixed(4)),
            Number(attached.rotation.z.toFixed(4))
          ],
          scale: [
            Number(Math.max(0.005, attached.scale.x).toFixed(3)),
            Number(Math.max(0.005, attached.scale.y).toFixed(3)),
            Number(Math.max(0.005, attached.scale.z).toFixed(3))
          ]
        },
        false
      );
      this._updateSelectionBox();
    });

    // Raycaster & pointer state
    this.raycaster = new THREE.Raycaster();
    this.pointerDownPos = null;
    this.modalSession = null; // active modal G/R/S state
    this.lastMouseClient = { x: 0, y: 0 };

    // FPS tracking
    this._frames = 0;
    this._lastFpsTime = performance.now();
    this._triCount = 0;

    this._bindEvents();
    this._syncFromStore(store.getState());
    this._unsubscribe = store.subscribe((next) => this._syncFromStore(next));

    this._resizeObserver = new ResizeObserver(() => this._handleResize());
    this._resizeObserver.observe(this.container);
    this._handleResize();

    this._animate();
  }

  _bindEvents() {
    const dom = this.renderer.domElement;

    // Prevent browser middle-mouse auto-scroll and handle Shift+MMB pan / Alt+LMB orbit
    dom.addEventListener('mousedown', (e) => {
      if (e.button === 1) {
        e.preventDefault();
        this.orbit.mouseButtons.MIDDLE = e.shiftKey ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
      }
      if (e.button === 0 && e.altKey) {
        this.orbit.mouseButtons.LEFT = e.shiftKey ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
      } else {
        this.orbit.mouseButtons.LEFT = null;
      }
    });

    dom.addEventListener('auxclick', (e) => {
      if (e.button === 1) e.preventDefault();
    });

    dom.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (this.modalSession) {
        this._cancelModalTransform();
      } else if (this.cutSession) {
        this._cancelCutLine();
      }
    });

    dom.addEventListener('pointerdown', (e) => {
      this.lastMouseClient = { x: e.clientX, y: e.clientY };
      if (this.modalSession) {
        if (e.button === 0) {
          e.stopPropagation();
          this._confirmModalTransform();
        } else if (e.button === 2) {
          e.stopPropagation();
          this._cancelModalTransform();
        }
        return;
      }

      if (e.button === 2 && this.cutSession) {
        e.stopPropagation();
        this._cancelCutLine();
        return;
      }

      if (e.button === 0 && !e.altKey) {
        const state = store.getState();
        if (state.transformMode === 'cut') {
          this._startCutLine(e);
          return;
        }
        this.pointerDownPos = { x: e.clientX, y: e.clientY };
      } else {
        this.pointerDownPos = null;
      }
    });

    window.addEventListener('pointermove', (e) => {
      this.lastMouseClient = { x: e.clientX, y: e.clientY };
      if (this.modalSession) {
        this._updateModalTransform(e);
      } else if (this.cutSession) {
        this._updateCutLine(e);
      }
    });

    window.addEventListener('pointerup', (e) => {
      if (this.cutSession && e.button === 0) {
        this._finishCutLine(e);
      }
    });

    dom.addEventListener('pointerup', (e) => {
      if (this.modalSession || this.cutSession) return;
      if (e.button !== 0 || e.altKey || this._gizmoDragging || !this.pointerDownPos) return;
      const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
      this.pointerDownPos = null;
      if (dist <= 5) {
        this._pickObjectAt(e.clientX, e.clientY);
      }
    });

    // Keyboard shortcuts (customizable via Einstellungen -> Keybindings)
    this._onKeyDown = (e) => {
      if (!this.isActive) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      const state = store.getState();
      if (state.activeModal) return;

      // Ctrl temporary snap toggle while dragging gizmo
      if (e.key === 'Control') {
        this._ctrlHeld = true;
        this._applySnapSettings(state);
      }

      const key = e.key.toLowerCase();
      const kb = state.keybindings || {};

      // Undo / Redo
      if (matchesKeybinding(e, kb['model.undo'])) {
        e.preventDefault();
        if (this.modalSession) this._cancelModalTransform();
        state.undo();
        return;
      }
      if (
        matchesKeybinding(e, kb['model.redo']) ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && key === 'z')
      ) {
        e.preventDefault();
        if (this.modalSession) this._cancelModalTransform();
        state.redo();
        return;
      }

      // Modal transform active: X/Y/Z axis lock, Enter confirm, Esc cancel
      if (this.modalSession) {
        if (key === 'x' || key === 'y' || key === 'z') {
          e.preventDefault();
          this.modalSession.axis = this.modalSession.axis === key ? null : key;
          store.getState().setModalOp({ mode: this.modalSession.mode, axis: this.modalSession.axis });
          this._updateAxisGuide();
          this._updateModalTransform({ clientX: this.lastMouseClient.x, clientY: this.lastMouseClient.y, ctrlKey: e.ctrlKey });
          return;
        }
        if (key === 'enter') {
          e.preventDefault();
          this._confirmModalTransform();
          return;
        }
        if (key === 'escape') {
          e.preventDefault();
          this._cancelModalTransform();
          return;
        }
      }

      // Cut / Fuse modal Escape & Enter
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if (key === 'escape') {
          if (this.cutSession) {
            e.preventDefault();
            this._cancelCutLine();
            return;
          }
          if (state.transformMode === 'cut' || state.transformMode === 'fuse') {
            e.preventDefault();
            state.setTransformMode('translate');
            return;
          }
        }
        if (key === 'enter' && state.transformMode === 'fuse' && state.fuseSelectedIds.length >= 2) {
          e.preventDefault();
          state.fuseSelectedObjects();
          return;
        }
      }

      // Duplicate
      if (matchesKeybinding(e, kb['model.duplicate'])) {
        e.preventDefault();
        state.duplicateSelected();
        return;
      }

      // Delete (configured key or Delete fallback)
      if (
        matchesKeybinding(e, kb['model.delete']) ||
        (key === 'delete' && !e.ctrlKey && !e.metaKey && !e.altKey)
      ) {
        if (state.selectedId) {
          e.preventDefault();
          state.deleteSelected();
        }
        return;
      }

      // Tool modes & Modal G / R / S / C / M / V / F
      if (matchesKeybinding(e, kb['model.select'])) {
        e.preventDefault();
        state.setTransformMode('select');
        return;
      }
      if (matchesKeybinding(e, kb['model.translate'])) {
        e.preventDefault();
        state.setTransformMode('translate');
        if (state.selectedId) this._startModalTransform('translate');
        return;
      }
      if (matchesKeybinding(e, kb['model.rotate'])) {
        e.preventDefault();
        state.setTransformMode('rotate');
        if (state.selectedId) this._startModalTransform('rotate');
        return;
      }
      if (matchesKeybinding(e, kb['model.scale'])) {
        e.preventDefault();
        state.setTransformMode('scale');
        if (state.selectedId) this._startModalTransform('scale');
        return;
      }
      if (matchesKeybinding(e, kb['model.cut'])) {
        e.preventDefault();
        state.setTransformMode('cut');
        return;
      }
      if (matchesKeybinding(e, kb['model.fuse'])) {
        e.preventDefault();
        state.setTransformMode('fuse');
        return;
      }
      if (
        matchesKeybinding(e, kb['model.focus']) ||
        (key === '.' && !e.ctrlKey && !e.metaKey && !e.altKey)
      ) {
        e.preventDefault();
        this.setCameraView('focus');
        return;
      }
    };

    this._onKeyUp = (e) => {
      if (e.key === 'Control') {
        this._ctrlHeld = false;
        this._applySnapSettings(store.getState());
      }
    };

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
  }

  _startModalTransform(mode) {
    const state = store.getState();
    const obj = state.objects.find((o) => o.id === state.selectedId);
    if (!obj) return;

    this.transform.enabled = false;
    this.orbit.enabled = false;

    this.modalSession = {
      id: obj.id,
      mode,
      axis: null,
      startClient: { ...this.lastMouseClient },
      origPos: [...obj.position],
      origRot: [...obj.rotation],
      origScale: [...obj.scale]
    };
    state.setModalOp({ mode, axis: null });
    this._updateAxisGuide();
  }

  _updateModalTransform(e) {
    const ms = this.modalSession;
    if (!ms) return;
    const state = store.getState();
    const obj = state.objects.find((o) => o.id === ms.id);
    if (!obj) {
      this._cancelModalTransform();
      return;
    }

    const dx = e.clientX - ms.startClient.x;
    const dy = e.clientY - ms.startClient.y;
    const useSnap = state.snapEnabled !== Boolean(e.ctrlKey);

    if (ms.mode === 'translate') {
      // Project screen delta along camera right & up/forward vectors
      const camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
      const camUp = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
      const dist = this.camera.position.distanceTo(new THREE.Vector3(...ms.origPos));
      const sensitivity = Math.max(0.004, dist * 0.0016);

      const move = new THREE.Vector3()
        .addScaledVector(camRight, dx * sensitivity)
        .addScaledVector(camUp, -dy * sensitivity);

      if (ms.axis === 'x') { move.y = 0; move.z = 0; }
      else if (ms.axis === 'y') { move.x = 0; move.z = 0; }
      else if (ms.axis === 'z') { move.x = 0; move.y = 0; }

      let nx = ms.origPos[0] + move.x;
      let ny = ms.origPos[1] + move.y;
      let nz = ms.origPos[2] + move.z;

      if (useSnap) {
        const s = state.snapMove || 0.5;
        if (!ms.axis || ms.axis === 'x') nx = Math.round(nx / s) * s;
        if (!ms.axis || ms.axis === 'y') ny = Math.round(ny / s) * s;
        if (!ms.axis || ms.axis === 'z') nz = Math.round(nz / s) * s;
      }

      state.updateObject(ms.id, {
        position: [Number(nx.toFixed(3)), Number(ny.toFixed(3)), Number(nz.toFixed(3))]
      });
    } else if (ms.mode === 'rotate') {
      let deltaRad = (dx - dy * 0.5) * 0.012;
      if (useSnap) {
        const stepRad = ((state.snapRotateDeg || 15) * Math.PI) / 180;
        deltaRad = Math.round(deltaRad / stepRad) * stepRad;
      }
      const rot = [...ms.origRot];
      const idx = ms.axis === 'x' ? 0 : ms.axis === 'z' ? 2 : 1;
      rot[idx] = Number((rot[idx] + deltaRad).toFixed(4));
      state.updateObject(ms.id, { rotation: rot });
    } else if (ms.mode === 'scale') {
      const factor = Math.max(0.1, 1 + (dx - dy) * 0.006);
      const next = [...ms.origScale];
      const snapS = state.snapScale || 0.25;

      const applyAxis = (i) => {
        let v = Math.max(0.005, ms.origScale[i] * factor);
        if (useSnap) v = Math.max(snapS, Math.round(v / snapS) * snapS);
        next[i] = Number(v.toFixed(3));
      };

      if (!ms.axis) {
        applyAxis(0); applyAxis(1); applyAxis(2);
      } else if (ms.axis === 'x') applyAxis(0);
      else if (ms.axis === 'y') applyAxis(1);
      else if (ms.axis === 'z') applyAxis(2);

      state.updateObject(ms.id, { scale: next });
    }

    this._updateAxisGuide();
  }

  _confirmModalTransform() {
    const ms = this.modalSession;
    if (!ms) return;
    const state = store.getState();
    const obj = state.objects.find((o) => o.id === ms.id);
    const finalPos = obj ? [...obj.position] : ms.origPos;
    const finalRot = obj ? [...obj.rotation] : ms.origRot;
    const finalScale = obj ? [...obj.scale] : ms.origScale;

    // Temporarily restore original to capture clean Undo snapshot, then apply final
    state.updateObject(ms.id, {
      position: ms.origPos,
      rotation: ms.origRot,
      scale: ms.origScale
    });
    state.pushHistory();
    state.updateObject(ms.id, {
      position: finalPos,
      rotation: finalRot,
      scale: finalScale
    });

    this._endModalSession();
  }

  _cancelModalTransform() {
    const ms = this.modalSession;
    if (!ms) return;
    store.getState().updateObject(ms.id, {
      position: ms.origPos,
      rotation: ms.origRot,
      scale: ms.origScale
    });
    this._endModalSession();
  }

  _endModalSession() {
    this.modalSession = null;
    this.transform.enabled = true;
    this.orbit.enabled = true;
    this.axisGuideLine.visible = false;
    store.getState().setModalOp(null);
  }

  _updateAxisGuide() {
    const ms = this.modalSession;
    if (!ms || !ms.axis) {
      this.axisGuideLine.visible = false;
      return;
    }
    const entry = this.objectMap.get(ms.id);
    const pos = entry ? entry.group.position : new THREE.Vector3();
    this.axisGuideLine.position.copy(pos);

    if (ms.axis === 'x') {
      this.axisGuideLine.rotation.set(0, 0, 0);
      this.axisGuideLine.material.color.set('#ff5555');
    } else if (ms.axis === 'y') {
      this.axisGuideLine.rotation.set(0, 0, Math.PI / 2);
      this.axisGuideLine.material.color.set('#55e066');
    } else {
      this.axisGuideLine.rotation.set(0, Math.PI / 2, 0);
      this.axisGuideLine.material.color.set('#5599ff');
    }
    this.axisGuideLine.visible = true;
  }

  _startCutLine(e) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    this.cutSession = {
      startLocal: { x, y },
      curLocal: { x, y },
      startClient: { x: e.clientX, y: e.clientY }
    };
    this._renderCutOverlay();
  }

  _updateCutLine(e) {
    if (!this.cutSession) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    let x = e.clientX - rect.left;
    let y = e.clientY - rect.top;

    if (e.shiftKey) {
      const dx = x - this.cutSession.startLocal.x;
      const dy = y - this.cutSession.startLocal.y;
      const len = Math.hypot(dx, dy);
      if (len > 4) {
        const snappedAngle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
        x = this.cutSession.startLocal.x + Math.cos(snappedAngle) * len;
        y = this.cutSession.startLocal.y + Math.sin(snappedAngle) * len;
      }
    }

    this.cutSession.curLocal = { x, y };
    this._renderCutOverlay();
  }

  _renderCutOverlay() {
    if (!this.cutOverlayEl) return;
    if (!this.cutSession) {
      this.cutOverlayEl.classList.add('hidden');
      return;
    }
    const { startLocal, curLocal } = this.cutSession;
    const dist = Math.hypot(curLocal.x - startLocal.x, curLocal.y - startLocal.y);
    if (dist <= 4) {
      this.cutOverlayEl.classList.add('hidden');
      return;
    }
    this.cutOverlayEl.classList.remove('hidden');
    for (const line of [this.cutLineShadowEl, this.cutLineStrokeEl]) {
      if (!line) continue;
      line.setAttribute('x1', startLocal.x.toFixed(1));
      line.setAttribute('y1', startLocal.y.toFixed(1));
      line.setAttribute('x2', curLocal.x.toFixed(1));
      line.setAttribute('y2', curLocal.y.toFixed(1));
    }
    if (this.cutPtStartEl) {
      this.cutPtStartEl.setAttribute('cx', startLocal.x.toFixed(1));
      this.cutPtStartEl.setAttribute('cy', startLocal.y.toFixed(1));
    }
    if (this.cutPtEndEl) {
      this.cutPtEndEl.setAttribute('cx', curLocal.x.toFixed(1));
      this.cutPtEndEl.setAttribute('cy', curLocal.y.toFixed(1));
    }
  }

  _cancelCutLine() {
    this.cutSession = null;
    if (this.cutOverlayEl) this.cutOverlayEl.classList.add('hidden');
  }

  _finishCutLine(e) {
    const session = this.cutSession;
    if (!session) return;
    this._updateCutLine(e);
    const { startLocal, curLocal } = session;
    this._cancelCutLine();

    const dist = Math.hypot(curLocal.x - startLocal.x, curLocal.y - startLocal.y);
    if (dist <= 6) {
      // Short click in Cut mode lets the user pick/switch which object to cut
      this._pickObjectAt(e.clientX, e.clientY);
      return;
    }

    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;

    const toWorldOnRay = (lx, ly) => {
      const ndc = new THREE.Vector3(
        (lx / rect.width) * 2 - 1,
        -(ly / rect.height) * 2 + 1,
        0.5
      );
      return ndc.unproject(this.camera);
    };

    const camPos = new THREE.Vector3();
    this.camera.getWorldPosition(camPos);
    const pA = toWorldOnRay(startLocal.x, startLocal.y);
    const pB = toWorldOnRay(curLocal.x, curLocal.y);

    const v1 = pA.sub(camPos);
    const v2 = pB.sub(camPos);
    const normal = new THREE.Vector3().crossVectors(v1, v2);
    if (normal.lengthSq() < 1e-10) return;
    normal.normalize();

    const worldPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, camPos);
    store.getState().cutSelectedObjectWithPlane(worldPlane);
  }

  _pickObjectAt(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );

    this.raycaster.setFromCamera(ndc, this.camera);
    const pickables = [];
    for (const entry of this.objectMap.values()) {
      if (!entry.group.visible) continue;
      if (entry.primaryMesh) pickables.push(entry.primaryMesh);
      if (entry.accentMesh) pickables.push(entry.accentMesh);
      if (entry.extraMeshes) pickables.push(...entry.extraMeshes);
    }

    const state = store.getState();
    const hits = this.raycaster.intersectObjects(pickables, false);
    if (hits.length > 0) {
      const hitId = hits[0].object.userData.objectId;
      if (hitId) {
        if (state.transformMode === 'fuse') {
          state.toggleFuseCandidate(hitId);
        } else {
          state.selectObject(hitId);
        }
        return;
      }
    }
    if (state.transformMode !== 'fuse') {
      state.selectObject(null);
    }
  }

  _applySnapSettings(state) {
    const active = state.snapEnabled !== Boolean(this._ctrlHeld);
    if (active) {
      this.transform.setTranslationSnap(state.snapMove || 0.5);
      this.transform.setRotationSnap(THREE.MathUtils.degToRad(state.snapRotateDeg || 15));
      this.transform.setScaleSnap(state.snapScale || 0.25);
    } else {
      this.transform.setTranslationSnap(null);
      this.transform.setRotationSnap(null);
      this.transform.setScaleSnap(null);
    }
  }

  _syncFromStore(state) {
    // 1. Solid viewport background (NEVER gradient)
    const bgHex = state.theme?.viewportBg || '#1b1e26';
    if (!this.scene.background || this.scene.background.getHexString() !== bgHex.replace('#', '').toLowerCase()) {
      this.scene.background = new THREE.Color(bgHex);
    }

    // 2. Grid, Axes & Cel-Shading Sun Light
    this.gridHelper.visible = state.showGrid;
    this.axesHelper.visible = state.showAxes;

    const az = THREE.MathUtils.degToRad(state.lightAzimuth ?? 42);
    const el = THREE.MathUtils.degToRad(state.lightElevation ?? 54);
    const r = 18;
    this.dirLight.position.set(
      r * Math.cos(el) * Math.sin(az),
      r * Math.sin(el),
      r * Math.cos(el) * Math.cos(az)
    );
    this.dirLight.intensity = state.lightIntensity ?? 1.35;
    const amb = state.ambientIntensity ?? 0.55;
    this.ambientLight.intensity = amb * 0.55;
    this.hemiLight.intensity = amb * 0.9;
    this.rimLight.position.set(
      -r * Math.cos(el) * Math.sin(az),
      r * 0.55,
      -r * Math.cos(el) * Math.cos(az)
    );

    // 3. Reconcile scene objects
    const seenIds = new Set();
    let totalTris = 0;

    for (const obj of state.objects) {
      seenIds.add(obj.id);
      let entry = this.objectMap.get(obj.id);
      if (!entry) {
        const group = new THREE.Group();
        group.userData.objectId = obj.id;
        this.scene.add(group);
        entry = {
          group,
          primaryMesh: null,
          accentMesh: null,
          outlineMesh: null,
          geoSig: '',
          matSig: '',
          outlineSig: ''
        };
        this.objectMap.set(obj.id, entry);
      }

      entry.group.visible = obj.visible !== false;
      entry.group.position.set(obj.position[0], obj.position[1], obj.position[2]);
      entry.group.rotation.set(obj.rotation[0], obj.rotation[1], obj.rotation[2]);
      entry.group.scale.set(obj.scale[0], obj.scale[1], obj.scale[2]);

      const outlineActive = obj.outline?.enabled !== false && Number(obj.outline?.thickness || 0) > 0.0005;
      const geoSig = JSON.stringify({
        type: obj.type,
        params: obj.params,
        modifiers: obj.modifiers,
        hasTexOverride: Boolean(obj.textureDataUrl),
        outlineThickness: outlineActive ? Number(obj.outline.thickness) : 0
      });

      if (geoSig !== entry.geoSig) {
        entry.geoSig = geoSig;
        this._rebuildEntryGeometry(entry, obj, outlineActive);
      }

      const assetRev = obj.params?.assetId ? (getAsset(obj.params.assetId)?.textureRevision || 0) : 0;
      const matSig = JSON.stringify({
        color: obj.material?.color,
        accentColor: obj.material?.accentColor,
        celEnabled: obj.material?.celEnabled !== false,
        celSteps: obj.material?.celSteps,
        celSmoothness: obj.material?.celSmoothness ?? 0,
        celContrast: obj.material?.celContrast ?? 0.9,
        shadowStrength: obj.material?.shadowStrength,
        roughness: obj.material?.roughness ?? 0.82,
        textureDataUrl: obj.textureDataUrl || null,
        assetRev,
        useOriginalMaterials: obj.params?.useOriginalMaterials !== false,
        outlineColor: obj.outline?.color,
        outlineActive
      });

      if (matSig !== entry.matSig) {
        entry.matSig = matSig;
        this._updateEntryMaterials(entry, obj, outlineActive);
      }

      if (entry.group.visible) {
        if (entry.primaryMesh?.geometry) totalTris += Math.floor(entry.primaryMesh.geometry.attributes.position.count / 3);
        if (entry.accentMesh?.geometry) totalTris += Math.floor(entry.accentMesh.geometry.attributes.position.count / 3);
        if (entry.extraMeshes) {
          for (const em of entry.extraMeshes) {
            if (em.geometry) totalTris += Math.floor(em.geometry.attributes.position.count / 3);
          }
        }
        if (entry.outlineMesh?.visible && entry.outlineMesh.geometry) {
          totalTris += Math.floor(entry.outlineMesh.geometry.attributes.position.count / 3);
        }
      }
    }

    // Remove deleted objects
    for (const [id, entry] of this.objectMap.entries()) {
      if (!seenIds.has(id)) {
        if (this.transform.object === entry.group) {
          this.transform.detach();
        }
        this._disposeEntryMeshes(entry);
        this.scene.remove(entry.group);
        this.objectMap.delete(id);
      }
    }

    this._triCount = totalTris;

    // 4. Sync TransformControls attachment, cursor mode & highlight boxes
    this.container.classList.toggle('mode-cut', state.transformMode === 'cut');
    this.container.classList.toggle('mode-fuse', state.transformMode === 'fuse');

    const isGizmoMode =
      state.transformMode === 'translate' ||
      state.transformMode === 'rotate' ||
      state.transformMode === 'scale';
    const selectedEntry = state.selectedId ? this.objectMap.get(state.selectedId) : null;
    if (selectedEntry && selectedEntry.group.visible && isGizmoMode) {
      if (this.transform.object !== selectedEntry.group) {
        this.transform.attach(selectedEntry.group);
      }
      this.transform.setMode(state.transformMode);
      this.transform.getHelper().visible = true;
    } else {
      if (this.transform.object) this.transform.detach();
      this.transform.getHelper().visible = false;
    }

    this._applySnapSettings(state);
    this._syncFuseHighlights(state);
    this._updateSelectionBox(selectedEntry?.group || null);
  }

  _disposeEntryMeshes(entry) {
    for (const key of ['primaryMesh', 'accentMesh', 'outlineMesh']) {
      const m = entry[key];
      if (m) {
        entry.group.remove(m);
        if (m.geometry) m.geometry.dispose();
        if (m.material) m.material.dispose();
        entry[key] = null;
      }
    }
    if (entry.extraMeshes) {
      for (const m of entry.extraMeshes) {
        entry.group.remove(m);
        if (m.geometry) m.geometry.dispose();
        if (m.material) m.material.dispose();
      }
      entry.extraMeshes = [];
    }
  }

  _rebuildEntryGeometry(entry, obj, outlineActive) {
    this._disposeEntryMeshes(entry);
    entry.extraMeshes = [];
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

    const outlineSourceGeos = [];

    if (useOriginalParts) {
      for (let idx = 0; idx < importedParts.length; idx++) {
        const part = importedParts[idx];
        const partGeo = part._tempCloned ? part.geo : part.geo.clone();
        const partTex = part.mapDataUrl
          ? getTextureFromDataUrl(part.mapDataUrl, { repeat: true, anisotropy: this._maxAnisotropy })
          : null;
        const partShadeOpts = {
          ...shadeOpts,
          transparent: Boolean(part.transparent),
          opacity: part.opacity ?? 1,
          alphaTest: part.alphaTest ?? 0,
          doubleSide: Boolean(part.doubleSide),
          emissive: part.emissive || null,
          tintWithColor: Boolean(part.tintWithColor)
        };
        const mat = createAnimeToonMaterial(
          part.color,
          obj.material?.celSteps,
          obj.material?.shadowStrength,
          partTex,
          partShadeOpts
        );
        const mesh = new THREE.Mesh(partGeo, mat);
        mesh.userData.objectId = obj.id;
        mesh.userData.partIndex = idx;
        mesh.userData.partMeta = {
          color: part.color || '#ffffff',
          transparent: Boolean(part.transparent),
          opacity: part.opacity ?? 1,
          alphaTest: part.alphaTest ?? 0,
          doubleSide: Boolean(part.doubleSide),
          emissive: part.emissive || null,
          tintWithColor: Boolean(part.tintWithColor),
          isOverlay: Boolean(part.isOverlay)
        };
        if (part.transparent && !(part.alphaTest > 0)) {
          mesh.renderOrder = 2;
        }
        entry.group.add(mesh);
        entry.extraMeshes.push(mesh);

        // Exclude transparent / alpha-cutout overlays (VRM eyelashes, eyebrows, eye highlights, blush)
        // from the opaque Inverted-Hull outline so they never turn into black shells!
        if (!part.isOverlay && !part.transparent && !(part.alphaTest > 0)) {
          outlineSourceGeos.push(partGeo);
        }
      }
      if (primaryGeo) primaryGeo.dispose();
    } else {
      if (primaryGeo) {
        const pMat = createAnimeToonMaterial(
          obj.material?.color,
          obj.material?.celSteps,
          obj.material?.shadowStrength,
          mapTex,
          shadeOpts
        );
        const pMesh = new THREE.Mesh(primaryGeo, pMat);
        pMesh.userData.objectId = obj.id;
        entry.group.add(pMesh);
        entry.primaryMesh = pMesh;
        outlineSourceGeos.push(primaryGeo);
      }

      if (accentGeo) {
        const aMat = createAnimeToonMaterial(
          obj.material?.accentColor,
          obj.material?.celSteps,
          obj.material?.shadowStrength,
          mapTex,
          shadeOpts
        );
        const aMesh = new THREE.Mesh(accentGeo, aMat);
        aMesh.userData.objectId = obj.id;
        entry.group.add(aMesh);
        entry.accentMesh = aMesh;
        outlineSourceGeos.push(accentGeo);
      }
    }

    if (outlineActive && outlineSourceGeos.length > 0) {
      const merged = mergeParts(outlineSourceGeos);
      if (merged) {
        const hullGeo = createInvertedHullGeometry(merged, Number(obj.outline?.thickness ?? 0.028));
        merged.dispose();
        const oMat = createOutlineMaterial(obj.outline?.color || '#0b0c10');
        const oMesh = new THREE.Mesh(hullGeo, oMat);
        oMesh.userData.isOutline = true;
        entry.group.add(oMesh);
        entry.outlineMesh = oMesh;
      }
    }
  }

  _updateEntryMaterials(entry, obj, outlineActive) {
    const steps = obj.material?.celSteps ?? 3;
    const shadow = obj.material?.shadowStrength ?? 0.55;
    const shadeOpts = {
      celEnabled: obj.material?.celEnabled !== false,
      celSmoothness: obj.material?.celSmoothness ?? 0,
      celContrast: obj.material?.celContrast ?? 0.9,
      roughness: obj.material?.roughness ?? 0.82
    };
    const asset = obj.params?.assetId ? getAsset(obj.params.assetId) : null;
    const mapTex = obj.textureDataUrl
      ? getTextureFromDataUrl(obj.textureDataUrl, {
          repeat: Boolean(asset?.hasOriginalUv),
          anisotropy: this._maxAnisotropy
        })
      : null;

    if (entry.primaryMesh) {
      entry.primaryMesh.material.dispose();
      entry.primaryMesh.material = createAnimeToonMaterial(obj.material?.color, steps, shadow, mapTex, shadeOpts);
    }
    if (entry.accentMesh) {
      entry.accentMesh.material.dispose();
      entry.accentMesh.material = createAnimeToonMaterial(obj.material?.accentColor, steps, shadow, mapTex, shadeOpts);
    }
    if (entry.extraMeshes && entry.extraMeshes.length > 0) {
      for (const em of entry.extraMeshes) {
        const meta = em.userData.partMeta || {};
        const partIdx = em.userData.partIndex;
        const latestPart = asset?.parts?.[partIdx];
        const partTex = latestPart?.mapDataUrl
          ? getTextureFromDataUrl(latestPart.mapDataUrl, { repeat: true, anisotropy: this._maxAnisotropy })
          : em.material.map || null;
        const curCol = meta.color || ('#' + em.material.color.getHexString());
        em.material.dispose();
        em.material = createAnimeToonMaterial(curCol, steps, shadow, partTex, {
          ...shadeOpts,
          transparent: Boolean(meta.transparent),
          opacity: meta.opacity ?? 1,
          alphaTest: meta.alphaTest ?? 0,
          doubleSide: Boolean(meta.doubleSide),
          emissive: meta.emissive || null,
          tintWithColor: Boolean(meta.tintWithColor)
        });
      }
    }
    if (entry.outlineMesh) {
      entry.outlineMesh.visible = outlineActive;
      entry.outlineMesh.material.color.set(obj.outline?.color || '#0b0c10');
    }
  }

  _syncFuseHighlights(state) {
    const activeIds =
      state.transformMode === 'fuse' ? new Set(state.fuseSelectedIds || []) : new Set();

    // Remove boxes no longer queued
    for (const [id, helper] of this.fuseBoxHelpers.entries()) {
      if (!activeIds.has(id) || !this.objectMap.has(id)) {
        this.scene.remove(helper);
        helper.geometry?.dispose();
        helper.material?.dispose();
        this.fuseBoxHelpers.delete(id);
      }
    }

    // Add or update boxes for all queued objects
    for (const id of activeIds) {
      const entry = this.objectMap.get(id);
      if (!entry || !entry.group.visible || !entry.group.children.length) continue;
      let helper = this.fuseBoxHelpers.get(id);
      if (!helper) {
        helper = new THREE.BoxHelper(entry.group, '#38bdf8');
        helper.material.transparent = true;
        helper.material.opacity = 0.95;
        this.scene.add(helper);
        this.fuseBoxHelpers.set(id, helper);
      }
      helper.setFromObject(entry.group);
      helper.visible = true;
    }
  }

  setActive(active) {
    if (this.isActive === active) return;
    this.isActive = active;
    if (active) {
      this._handleResize();
      this._lastFpsTime = performance.now();
      this._frames = 0;
      this._animate();
    } else {
      cancelAnimationFrame(this._raf);
      if (this.modalSession) this._cancelModalTransform();
      if (this.cutSession) this._cancelCutLine();
    }
  }

  _updateSelectionBox(groupOverride) {
    const state = store.getState();
    if (state.transformMode === 'fuse') {
      this.selectionBox.visible = false;
      return;
    }
    const group = groupOverride || (state.selectedId ? this.objectMap.get(state.selectedId)?.group : null);
    if (!group || !group.visible || (!group.children.length)) {
      this.selectionBox.visible = false;
      return;
    }
    this.selectionBox.setFromObject(group);
    this.selectionBox.visible = true;
  }

  setCameraView(view) {
    const state = store.getState();
    const selected = state.selectedId ? this.objectMap.get(state.selectedId)?.group : null;
    const focusTarget = new THREE.Vector3(0, 1.2, 0);

    if (selected) {
      const box = new THREE.Box3().setFromObject(selected);
      if (!box.isEmpty()) {
        box.getCenter(focusTarget);
      }
    }

    if (view === 'persp') {
      this.camera.position.set(7.5, 5.6, 8.8);
      this.orbit.target.set(0, 1.2, 0);
    } else if (view === 'front') {
      this.camera.position.set(focusTarget.x, focusTarget.y + 0.4, focusTarget.z + 10.5);
      this.orbit.target.copy(focusTarget);
    } else if (view === 'side') {
      this.camera.position.set(focusTarget.x + 10.5, focusTarget.y + 0.4, focusTarget.z);
      this.orbit.target.copy(focusTarget);
    } else if (view === 'top') {
      this.camera.position.set(focusTarget.x, focusTarget.y + 12.5, focusTarget.z + 0.01);
      this.orbit.target.copy(focusTarget);
    } else if (view === 'focus') {
      const dir = this.camera.position.clone().sub(this.orbit.target).normalize();
      if (dir.lengthSq() < 0.001) dir.set(0.6, 0.45, 0.7).normalize();
      this.orbit.target.copy(focusTarget);
      this.camera.position.copy(focusTarget).addScaledVector(dir, 6.2);
    }
    this.orbit.update();
  }

  _handleResize() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  _animate() {
    if (!this.isActive) return;
    this._raf = requestAnimationFrame(() => this._animate());
    this.orbit.update();
    this.renderer.render(this.scene, this.camera);

    this._frames += 1;
    const now = performance.now();
    if (now - this._lastFpsTime >= 600) {
      const fps = Math.round((this._frames * 1000) / (now - this._lastFpsTime));
      this._frames = 0;
      this._lastFpsTime = now;
      store.getState().setStats(fps, this._triCount);
    }
  }

  dispose() {
    cancelAnimationFrame(this._raf);
    this._unsubscribe();
    this._resizeObserver.disconnect();
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    this.transform.dispose();
    this.orbit.dispose();
    this.renderer.dispose();
  }
}
