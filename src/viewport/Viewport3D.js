import * as THREE from 'three';
import { OrbitControls } from '../../vendor/three/OrbitControls.js';
import { TransformControls } from '../../vendor/three/TransformControls.js';
import { store } from '../store.js';
import { buildObjectGeometries } from '../geometry/templates.js';
import { createInvertedHullGeometry } from '../geometry/outlineGeometry.js';
import { createAnimeToonMaterial, createOutlineMaterial, getTextureFromDataUrl } from '../geometry/toonMaterial.js';
import { mergeParts } from '../geometry/modifiers.js';

export class Viewport3D {
  constructor(containerEl) {
    this.container = containerEl;
    this.isActive = true;
    this.objectMap = new Map(); // id -> { group, primaryMesh, accentMesh, extraMeshes, outlineMesh, geoSig, matSig }

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(46, 1, 0.1, 250);
    this.camera.position.set(7.5, 5.6, 8.8);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.container.appendChild(this.renderer.domElement);

    // Lighting
    this.ambientLight = new THREE.AmbientLight('#ffffff', 0.55);
    this.scene.add(this.ambientLight);

    this.dirLight = new THREE.DirectionalLight('#fff8ef', 1.35);
    this.scene.add(this.dirLight);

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
            Number(Math.max(0.05, attached.scale.x).toFixed(3)),
            Number(Math.max(0.05, attached.scale.y).toFixed(3)),
            Number(Math.max(0.05, attached.scale.z).toFixed(3))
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

      if (e.button === 0 && !e.altKey) {
        this.pointerDownPos = { x: e.clientX, y: e.clientY };
      } else {
        this.pointerDownPos = null;
      }
    });

    window.addEventListener('pointermove', (e) => {
      this.lastMouseClient = { x: e.clientX, y: e.clientY };
      if (this.modalSession) {
        this._updateModalTransform(e);
      }
    });

    dom.addEventListener('pointerup', (e) => {
      if (this.modalSession) return;
      if (e.button !== 0 || e.altKey || this._gizmoDragging || !this.pointerDownPos) return;
      const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
      this.pointerDownPos = null;
      if (dist <= 5) {
        this._pickObjectAt(e.clientX, e.clientY);
      }
    });

    // Keyboard shortcuts (Blender style)
    this._onKeyDown = (e) => {
      if (!this.isActive) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      // Ctrl temporary snap toggle while dragging gizmo
      if (e.key === 'Control') {
        this._ctrlHeld = true;
        this._applySnapSettings(store.getState());
      }

      const key = e.key.toLowerCase();
      const state = store.getState();

      // Undo / Redo
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        if (key === 'z' && !e.shiftKey) {
          e.preventDefault();
          if (this.modalSession) this._cancelModalTransform();
          state.undo();
          return;
        }
        if ((key === 'z' && e.shiftKey) || key === 'y') {
          e.preventDefault();
          if (this.modalSession) this._cancelModalTransform();
          state.redo();
          return;
        }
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

      // Duplicate (Shift+D)
      if (e.shiftKey && key === 'd') {
        e.preventDefault();
        state.duplicateSelected();
        return;
      }

      // Delete (X or Delete)
      if ((key === 'x' || key === 'delete') && !e.ctrlKey && !e.metaKey) {
        if (state.selectedId) {
          e.preventDefault();
          state.deleteSelected();
        }
        return;
      }

      // Tool modes & Modal G / R / S
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if (key === 'v') {
          e.preventDefault();
          state.setTransformMode('select');
          return;
        }
        if (key === 'g') {
          e.preventDefault();
          state.setTransformMode('translate');
          if (state.selectedId) this._startModalTransform('translate');
          return;
        }
        if (key === 'r') {
          e.preventDefault();
          state.setTransformMode('rotate');
          if (state.selectedId) this._startModalTransform('rotate');
          return;
        }
        if (key === 's') {
          e.preventDefault();
          state.setTransformMode('scale');
          if (state.selectedId) this._startModalTransform('scale');
          return;
        }
        if (key === 'f' || key === '.') {
          e.preventDefault();
          this.setCameraView('focus');
          return;
        }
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
        let v = Math.max(0.05, ms.origScale[i] * factor);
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

    const hits = this.raycaster.intersectObjects(pickables, false);
    if (hits.length > 0) {
      const hitId = hits[0].object.userData.objectId;
      if (hitId) {
        store.getState().selectObject(hitId);
        return;
      }
    }
    store.getState().selectObject(null);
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
    this.ambientLight.intensity = state.ambientIntensity ?? 0.55;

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

      const matSig = JSON.stringify({
        color: obj.material?.color,
        accentColor: obj.material?.accentColor,
        celSteps: obj.material?.celSteps,
        shadowStrength: obj.material?.shadowStrength,
        textureDataUrl: obj.textureDataUrl || null,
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

    // 4. Sync TransformControls attachment & mode
    const selectedEntry = state.selectedId ? this.objectMap.get(state.selectedId) : null;
    if (selectedEntry && selectedEntry.group.visible && state.transformMode !== 'select') {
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
    const { primaryGeo, accentGeo, importedParts } = buildObjectGeometries(obj);
    const mapTex = obj.textureDataUrl ? getTextureFromDataUrl(obj.textureDataUrl) : null;
    const useOriginalParts =
      obj.type === 'imported' &&
      importedParts &&
      importedParts.length > 0 &&
      obj.params?.useOriginalMaterials !== false &&
      !mapTex;

    if (useOriginalParts) {
      for (const part of importedParts) {
        const partGeo = part.geo.clone();
        const partTex = part.mapDataUrl ? getTextureFromDataUrl(part.mapDataUrl) : null;
        const mat = createAnimeToonMaterial(
          part.color,
          obj.material?.celSteps,
          obj.material?.shadowStrength,
          partTex
        );
        const mesh = new THREE.Mesh(partGeo, mat);
        mesh.userData.objectId = obj.id;
        entry.group.add(mesh);
        entry.extraMeshes.push(mesh);
      }
      if (primaryGeo) primaryGeo.dispose();
    } else {
      if (primaryGeo) {
        const pMat = createAnimeToonMaterial(
          obj.material?.color,
          obj.material?.celSteps,
          obj.material?.shadowStrength,
          mapTex
        );
        const pMesh = new THREE.Mesh(primaryGeo, pMat);
        pMesh.userData.objectId = obj.id;
        entry.group.add(pMesh);
        entry.primaryMesh = pMesh;
      }

      if (accentGeo) {
        const aMat = createAnimeToonMaterial(
          obj.material?.accentColor,
          obj.material?.celSteps,
          obj.material?.shadowStrength,
          mapTex
        );
        const aMesh = new THREE.Mesh(accentGeo, aMat);
        aMesh.userData.objectId = obj.id;
        entry.group.add(aMesh);
        entry.accentMesh = aMesh;
      }
    }

    if (outlineActive && (primaryGeo || accentGeo || entry.extraMeshes.length > 0)) {
      const merged =
        entry.extraMeshes.length > 0
          ? mergeParts(entry.extraMeshes.map((m) => m.geometry))
          : mergeParts([primaryGeo, accentGeo]);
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
    const mapTex = obj.textureDataUrl ? getTextureFromDataUrl(obj.textureDataUrl) : null;

    if (entry.primaryMesh) {
      entry.primaryMesh.material.dispose();
      entry.primaryMesh.material = createAnimeToonMaterial(obj.material?.color, steps, shadow, mapTex);
    }
    if (entry.accentMesh) {
      entry.accentMesh.material.dispose();
      entry.accentMesh.material = createAnimeToonMaterial(obj.material?.accentColor, steps, shadow, mapTex);
    }
    if (entry.extraMeshes && entry.extraMeshes.length > 0) {
      // Imported parts keep their own texture/color, only update celSteps/shadow
      for (const em of entry.extraMeshes) {
        const curMap = em.material.map || null;
        const curCol = '#' + em.material.color.getHexString();
        em.material.dispose();
        em.material = createAnimeToonMaterial(curCol, steps, shadow, curMap);
      }
    }
    if (entry.outlineMesh) {
      entry.outlineMesh.visible = outlineActive;
      entry.outlineMesh.material.color.set(obj.outline?.color || '#0b0c10');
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
    }
  }

  _updateSelectionBox(groupOverride) {
    const state = store.getState();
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
