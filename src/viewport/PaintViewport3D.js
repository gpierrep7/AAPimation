import * as THREE from 'three';
import { OrbitControls } from '../../vendor/three/OrbitControls.js';
import { store } from '../store.js';
import { buildObjectGeometries } from '../geometry/templates.js';
import { createInvertedHullGeometry } from '../geometry/outlineGeometry.js';
import { createAnimeToonMaterial, createOutlineMaterial } from '../geometry/toonMaterial.js';
import { mergeParts } from '../geometry/modifiers.js';
import { ATLAS_COLS, ATLAS_ROWS } from '../geometry/uvAtlas.js';
import { getPresetTextureById, drawTextureOntoPaintCanvas } from '../paint/presetTextures.js';

const TEX_SIZE = 1024;
const MAX_PAINT_UNDO = 28;

export class PaintViewport3D {
  constructor(containerEl) {
    this.container = containerEl;
    this.isActive = false;
    this.sessions = new Map(); // winId -> { paintCanvas, baseCanvas, undoStack, redoStack, isAtlas, centerY, camDist }
    this.currentWinId = null;
    this.currentTargetSig = '';

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.05, 200);
    this.camera.position.set(0, 1.2, 5.5);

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
    this.ambientLight = new THREE.AmbientLight('#ffffff', 0.72);
    this.scene.add(this.ambientLight);
    this.dirLight = new THREE.DirectionalLight('#fff8ef', 1.25);
    this.dirLight.position.set(5, 8, 9);
    this.scene.add(this.dirLight);

    // Subtle floor reference ring
    this.gridHelper = new THREE.GridHelper(10, 10, '#3a4252', '#262c38');
    this.gridHelper.position.y = -0.002;
    this.scene.add(this.gridHelper);

    // Target Group
    this.targetGroup = new THREE.Group();
    this.scene.add(this.targetGroup);
    this.paintMeshes = [];
    this.outlineMesh = null;
    this.canvasTexture = null;

    // Camera Controls:
    // Middle Mouse Button = PAN vertically & horizontally (user request!)
    // Right Mouse Button (or Orbit tool toggle) = ROTATE around object
    this.orbit = new OrbitControls(this.camera, this.renderer.domElement);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.1;
    this.orbit.mouseButtons = {
      LEFT: null,
      MIDDLE: THREE.MOUSE.PAN,
      RIGHT: THREE.MOUSE.ROTATE
    };
    this.orbit.screenSpacePanning = true;
    this.orbit.update();

    this.raycaster = new THREE.Raycaster();
    this.isDrawing = false;
    this.lastUv = null;
    this.lineStartUv = null;
    this.linePreSnapshot = null;

    this._previewCanvasEl = null;

    this._bindEvents();
    this._resizeObserver = new ResizeObserver(() => this._handleResize());
    this._resizeObserver.observe(this.container);
    this._handleResize();

    this._unsubscribe = store.subscribe((s) => this._onStoreChange(s));
  }

  setPreviewCanvas(el) {
    this._previewCanvasEl = el;
    this._refreshPreview();
  }

  _getOrCreateSession(win) {
    if (this.sessions.has(win.id)) {
      return this.sessions.get(win.id);
    }

    const paintCanvas = document.createElement('canvas');
    paintCanvas.width = TEX_SIZE;
    paintCanvas.height = TEX_SIZE;

    const baseCanvas = document.createElement('canvas');
    baseCanvas.width = TEX_SIZE;
    baseCanvas.height = TEX_SIZE;

    const session = {
      paintCanvas,
      baseCanvas,
      undoStack: [],
      redoStack: [],
      isAtlas: false,
      centerY: 1.0,
      camDist: 5.5,
      initialized: false
    };
    this.sessions.set(win.id, session);
    return session;
  }

  _bindEvents() {
    const dom = this.renderer.domElement;

    dom.addEventListener('mousedown', (e) => {
      if (e.button === 1) e.preventDefault();
    });
    dom.addEventListener('auxclick', (e) => {
      if (e.button === 1) e.preventDefault();
    });
    dom.addEventListener('contextmenu', (e) => e.preventDefault());

    dom.addEventListener('pointerdown', (e) => {
      if (!this.isActive || e.button !== 0) return;
      const state = store.getState();
      if (state.paintNavMode === 'orbit' || e.altKey) return;

      const hit = this._raycastSurface(e.clientX, e.clientY);
      if (!hit || !hit.uv) return;

      const win = state.getActiveWindow();
      const session = this._getOrCreateSession(win);

      if (state.paintTool === 'eyedropper') {
        this._pickColorAtUv(session, hit.uv);
        return;
      }

      if (state.paintTool === 'fill') {
        this._pushPaintUndo(session);
        this._fillAtUv(session, hit.uv, state);
        this._syncTextureAndStore(win, session);
        return;
      }

      if (state.paintTool === 'stamp') {
        this._pushPaintUndo(session);
        this._drawStampAtUv(session, hit.uv, state);
        this._syncTextureAndStore(win, session);
        return;
      }

      if (state.paintTool === 'line') {
        this._pushPaintUndo(session);
        const ctx = session.paintCanvas.getContext('2d');
        this.linePreSnapshot = ctx.getImageData(0, 0, TEX_SIZE, TEX_SIZE);
        this.lineStartUv = hit.uv.clone();
        this.isDrawing = true;
        dom.setPointerCapture?.(e.pointerId);
        return;
      }

      // Freehand tools: brush, ink, airbrush, eraser
      this._pushPaintUndo(session);
      this.isDrawing = true;
      this.lastUv = hit.uv.clone();
      dom.setPointerCapture?.(e.pointerId);
      this._dabStroke(session, hit.uv, hit.uv, state);
      this._refreshTextureVisuals(session);
    });

    dom.addEventListener('pointermove', (e) => {
      if (!this.isActive || !this.isDrawing) return;
      const state = store.getState();
      const win = state.getActiveWindow();
      const session = this._getOrCreateSession(win);

      const hit = this._raycastSurface(e.clientX, e.clientY);
      if (!hit || !hit.uv) {
        this.lastUv = null;
        return;
      }

      if (state.paintTool === 'line' && this.lineStartUv && this.linePreSnapshot) {
        const ctx = session.paintCanvas.getContext('2d');
        ctx.putImageData(this.linePreSnapshot, 0, 0);
        this._dabStroke(session, this.lineStartUv, hit.uv, { ...state, paintTool: 'ink' });
        this._refreshTextureVisuals(session);
        return;
      }

      if (this.lastUv) {
        const pxDist = Math.hypot((hit.uv.x - this.lastUv.x) * TEX_SIZE, (hit.uv.y - this.lastUv.y) * TEX_SIZE);
        if (pxDist > 160) {
          // UV seam crossed: lift stroke cleanly instead of streaking across UV chart
          this._dabStroke(session, hit.uv, hit.uv, state);
        } else {
          this._dabStroke(session, this.lastUv, hit.uv, state);
        }
      } else {
        this._dabStroke(session, hit.uv, hit.uv, state);
      }
      this.lastUv = hit.uv.clone();
      this._refreshTextureVisuals(session);
    });

    const finishStroke = () => {
      if (!this.isDrawing) return;
      this.isDrawing = false;
      this.lastUv = null;
      this.lineStartUv = null;
      this.linePreSnapshot = null;

      const state = store.getState();
      const win = state.getActiveWindow();
      if (win?.kind === 'paint') {
        const session = this._getOrCreateSession(win);
        this._syncTextureAndStore(win, session);
      }
    };

    dom.addEventListener('pointerup', finishStroke);
    dom.addEventListener('pointercancel', finishStroke);

    // Undo / Redo shortcuts inside Paint mode
    this._onKeyDown = (e) => {
      if (!this.isActive) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 'z' && !e.shiftKey) {
          e.preventDefault();
          this.undoPaint();
        } else if ((k === 'z' && e.shiftKey) || k === 'y') {
          e.preventDefault();
          this.redoPaint();
        }
      }
    };
    window.addEventListener('keydown', this._onKeyDown);
  }

  _raycastSurface(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.paintMeshes, false);
    return hits[0] || null;
  }

  _uvToPx(uv) {
    return {
      x: uv.x * TEX_SIZE,
      y: (1 - uv.y) * TEX_SIZE
    };
  }

  _pushPaintUndo(session) {
    const ctx = session.paintCanvas.getContext('2d');
    const snap = ctx.getImageData(0, 0, TEX_SIZE, TEX_SIZE);
    session.undoStack.push(snap);
    if (session.undoStack.length > MAX_PAINT_UNDO) session.undoStack.shift();
    session.redoStack = [];
  }

  undoPaint() {
    const win = store.getState().getActiveWindow();
    if (!win || win.kind !== 'paint') return;
    const session = this._getOrCreateSession(win);
    if (session.undoStack.length === 0) {
      store.getState().showToast('Kein Pinselstrich zum Rückgängigmachen', 'muted');
      return;
    }
    const ctx = session.paintCanvas.getContext('2d');
    session.redoStack.push(ctx.getImageData(0, 0, TEX_SIZE, TEX_SIZE));
    const prev = session.undoStack.pop();
    ctx.putImageData(prev, 0, 0);
    this._syncTextureAndStore(win, session);
    store.getState().showToast('Pinselstrich rückgängig', 'info');
  }

  redoPaint() {
    const win = store.getState().getActiveWindow();
    if (!win || win.kind !== 'paint') return;
    const session = this._getOrCreateSession(win);
    if (session.redoStack.length === 0) return;
    const ctx = session.paintCanvas.getContext('2d');
    session.undoStack.push(ctx.getImageData(0, 0, TEX_SIZE, TEX_SIZE));
    const next = session.redoStack.pop();
    ctx.putImageData(next, 0, 0);
    this._syncTextureAndStore(win, session);
  }

  _dabStroke(session, uvA, uvB, state) {
    const ctx = session.paintCanvas.getContext('2d');
    const a = this._uvToPx(uvA);
    const b = this._uvToPx(uvB);

    const drawPair = (p1, p2) => {
      this._drawSegment(ctx, session, p1.x, p1.y, p2.x, p2.y, state);
      if (state.paintSymmetryX) {
        const mx1 = this._mirrorPxX(p1.x, session.isAtlas);
        const mx2 = this._mirrorPxX(p2.x, session.isAtlas);
        this._drawSegment(ctx, session, mx1, p1.y, mx2, p2.y, state);
      }
    };

    drawPair(a, b);
  }

  _mirrorPxX(x, isAtlas) {
    if (!isAtlas) return TEX_SIZE - x;
    const tileW = TEX_SIZE / ATLAS_COLS;
    const col = Math.min(ATLAS_COLS - 1, Math.max(0, Math.floor(x / tileW)));
    const localX = x - col * tileW;
    return col * tileW + (tileW - localX);
  }

  _drawSegment(ctx, session, x1, y1, x2, y2, state) {
    const tool = state.paintTool;
    const size = Math.max(2, Number(state.paintSize) || 18);
    const opacity = Math.max(0.05, Math.min(1, Number(state.paintOpacity) || 1));
    const hardness = Math.max(0.1, Math.min(1, Number(state.paintHardness) || 0.85));

    if (tool === 'eraser') {
      const dist = Math.hypot(x2 - x1, y2 - y1);
      const steps = Math.max(1, Math.ceil(dist / Math.max(1, size * 0.25)));
      const rad = size * 0.5;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const cx = x1 + (x2 - x1) * t;
        const cy = y1 + (y2 - y1) * t;
        ctx.save();
        ctx.beginPath();
        ctx.arc(cx, cy, rad, 0, Math.PI * 2);
        ctx.clip();
        ctx.globalAlpha = opacity;
        ctx.drawImage(session.baseCanvas, 0, 0);
        ctx.restore();
      }
      return;
    }

    if (tool === 'ink') {
      ctx.save();
      ctx.strokeStyle = state.paintColor;
      ctx.globalAlpha = opacity;
      ctx.lineWidth = size * 0.65;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.restore();
      return;
    }

    const dist = Math.hypot(x2 - x1, y2 - y1);
    const spacing = Math.max(1.5, size * (tool === 'airbrush' ? 0.28 : 0.2));
    const steps = Math.max(1, Math.ceil(dist / spacing));
    const rad = tool === 'airbrush' ? size * 0.9 : size * 0.55;

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const cx = x1 + (x2 - x1) * t;
      const cy = y1 + (y2 - y1) * t;
      const grad = ctx.createRadialGradient(cx, cy, rad * (tool === 'airbrush' ? 0.05 : hardness * 0.65), cx, cy, rad);
      grad.addColorStop(0, state.paintColor);
      grad.addColorStop(1, 'rgba(0,0,0,0)');

      ctx.save();
      ctx.globalAlpha = tool === 'airbrush' ? opacity * 0.14 : opacity * 0.55;
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  _drawStampAtUv(session, uv, state) {
    const ctx = session.paintCanvas.getContext('2d');
    const p = this._uvToPx(uv);
    const size = Math.max(10, Number(state.paintSize) * 1.8);
    const shape = state.paintStampShape || 'star';

    const stampAt = (cx, cy) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.fillStyle = state.paintColor;
      ctx.globalAlpha = Number(state.paintOpacity) || 1;

      if (shape === 'circle') {
        ctx.beginPath();
        ctx.arc(0, 0, size * 0.5, 0, Math.PI * 2);
        ctx.fill();
      } else if (shape === 'square') {
        ctx.fillRect(-size * 0.5, -size * 0.5, size, size);
      } else if (shape === 'window') {
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(-size * 0.55, -size * 0.65, size * 1.1, size * 1.3);
        ctx.fillStyle = state.paintColor;
        ctx.fillRect(-size * 0.44, -size * 0.54, size * 0.39, size * 0.48);
        ctx.fillRect(size * 0.05, -size * 0.54, size * 0.39, size * 0.48);
        ctx.fillRect(-size * 0.44, size * 0.05, size * 0.39, size * 0.48);
        ctx.fillRect(size * 0.05, size * 0.05, size * 0.39, size * 0.48);
      } else if (shape === 'stripes') {
        for (let k = -2; k <= 2; k++) {
          ctx.fillRect(-size * 0.6, k * (size * 0.24) - size * 0.06, size * 1.2, size * 0.12);
        }
      } else {
        // star
        ctx.beginPath();
        for (let i = 0; i < 10; i++) {
          const r = i % 2 === 0 ? size * 0.55 : size * 0.24;
          const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
          if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
          else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    };

    stampAt(p.x, p.y);
    if (state.paintSymmetryX) {
      stampAt(this._mirrorPxX(p.x, session.isAtlas), p.y);
    }
  }

  _fillAtUv(session, uv, state) {
    const ctx = session.paintCanvas.getContext('2d');
    ctx.save();
    ctx.globalAlpha = Number(state.paintOpacity) || 1;
    ctx.fillStyle = state.paintColor;

    if (session.isAtlas) {
      const p = this._uvToPx(uv);
      const tw = TEX_SIZE / ATLAS_COLS;
      const th = TEX_SIZE / ATLAS_ROWS;
      const col = Math.min(ATLAS_COLS - 1, Math.max(0, Math.floor(p.x / tw)));
      const row = Math.min(ATLAS_ROWS - 1, Math.max(0, Math.floor(p.y / th)));
      ctx.fillRect(col * tw, row * th, tw, th);
    } else {
      ctx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    }
    ctx.restore();
  }

  _pickColorAtUv(session, uv) {
    const p = this._uvToPx(uv);
    const px = Math.min(TEX_SIZE - 1, Math.max(0, Math.floor(p.x)));
    const py = Math.min(TEX_SIZE - 1, Math.max(0, Math.floor(p.y)));
    const ctx = session.paintCanvas.getContext('2d');
    const d = ctx.getImageData(px, py, 1, 1).data;
    const hex =
      '#' +
      [d[0], d[1], d[2]]
        .map((n) => n.toString(16).padStart(2, '0'))
        .join('');
    store.getState().setPaintSettings({ paintColor: hex, paintTool: 'brush' });
    store.getState().showToast(`Farbe aufgenommen: ${hex}`, 'info');
  }

  applyPresetTexture(presetId) {
    const win = store.getState().getActiveWindow();
    if (!win || win.kind !== 'paint') return;
    const preset = getPresetTextureById(presetId);
    if (!preset) return;

    const session = this._getOrCreateSession(win);
    this._pushPaintUndo(session);

    const pCtx = session.paintCanvas.getContext('2d');
    const bCtx = session.baseCanvas.getContext('2d');
    drawTextureOntoPaintCanvas(pCtx, preset.canvas, TEX_SIZE, session.isAtlas);
    drawTextureOntoPaintCanvas(bCtx, preset.canvas, TEX_SIZE, session.isAtlas);

    this._syncTextureAndStore(win, session, presetId);
    store.getState().showToast(`Textur "${preset.name}" angewendet`, 'success');
  }

  applyCustomTextureDataUrl(dataUrl, label = 'Eigene Textur') {
    const win = store.getState().getActiveWindow();
    if (!win || win.kind !== 'paint' || !dataUrl) return;
    const session = this._getOrCreateSession(win);

    const img = new Image();
    img.onload = () => {
      this._pushPaintUndo(session);
      const pCtx = session.paintCanvas.getContext('2d');
      const bCtx = session.baseCanvas.getContext('2d');
      drawTextureOntoPaintCanvas(pCtx, img, TEX_SIZE, session.isAtlas);
      drawTextureOntoPaintCanvas(bCtx, img, TEX_SIZE, session.isAtlas);
      this._syncTextureAndStore(win, session, null);
      store.getState().showToast(`Vorlage "${label}" auf Objekt gelegt`, 'success');
    };
    img.src = dataUrl;
  }

  clearPaintToBase() {
    const win = store.getState().getActiveWindow();
    if (!win || win.kind !== 'paint') return;
    const session = this._getOrCreateSession(win);
    this._pushPaintUndo(session);

    const state = store.getState();
    const obj = state.getObjectForPaintWindow(win);
    const fillCol = win.paintTarget === 'bubble' ? '#e6ecf5' : (obj?.material?.color || '#d9dde6');

    const pCtx = session.paintCanvas.getContext('2d');
    const bCtx = session.baseCanvas.getContext('2d');
    pCtx.fillStyle = fillCol;
    pCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    bCtx.fillStyle = fillCol;
    bCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

    this._refreshTextureVisuals(session);
    if (win.paintTarget === 'object') {
      state.applyPaintedTextureToTarget(win.id, null, null);
    } else {
      state.applyPaintedTextureToTarget(win.id, null, null);
    }
    store.getState().showToast('Textur zurückgesetzt', 'info');
  }

  getTextureDataUrl() {
    const win = store.getState().getActiveWindow();
    if (!win || win.kind !== 'paint') return null;
    const session = this._getOrCreateSession(win);
    return session.paintCanvas.toDataURL('image/png');
  }

  _refreshTextureVisuals(session) {
    if (this.canvasTexture) {
      this.canvasTexture.needsUpdate = true;
    }
    this._refreshPreview(session);
  }

  _refreshPreview(sessionOverride) {
    if (!this._previewCanvasEl) return;
    const win = store.getState().getActiveWindow();
    if (!win || win.kind !== 'paint') return;
    const session = sessionOverride || this.sessions.get(win.id);
    if (!session) return;
    const pCtx = this._previewCanvasEl.getContext('2d');
    pCtx.clearRect(0, 0, this._previewCanvasEl.width, this._previewCanvasEl.height);
    pCtx.drawImage(session.paintCanvas, 0, 0, this._previewCanvasEl.width, this._previewCanvasEl.height);
  }

  _syncTextureAndStore(win, session, presetId = null) {
    this._refreshTextureVisuals(session);
    const dataUrl = session.paintCanvas.toDataURL('image/png');
    store.getState().applyPaintedTextureToTarget(win.id, dataUrl, presetId);
  }

  _loadSessionInitialPixels(session, win, obj) {
    const pCtx = session.paintCanvas.getContext('2d');
    const bCtx = session.baseCanvas.getContext('2d');

    const baseCol = win.paintTarget === 'bubble' ? '#e8eef7' : (obj?.material?.color || '#d9dde6');
    bCtx.fillStyle = baseCol;
    bCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

    const existingUrl =
      win.paintTarget === 'bubble' ? win.bubbleTextureDataUrl : obj?.textureDataUrl;

    if (existingUrl) {
      const img = new Image();
      img.onload = () => {
        pCtx.drawImage(img, 0, 0, TEX_SIZE, TEX_SIZE);
        this._refreshTextureVisuals(session);
      };
      img.src = existingUrl;
    } else {
      pCtx.fillStyle = baseCol;
      pCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
      // For Texture Bubble, draw a subtle faint grid guide on initial canvas? Keep clean solid anime sphere!
      if (obj?.type === 'imported' && obj.params?.useOriginalMaterials !== false) {
        // Seed canvas with first imported part's texture if available
        const built = buildObjectGeometries(obj);
        const firstMap = built.importedParts?.find((p) => p.mapDataUrl)?.mapDataUrl;
        if (built.primaryGeo) built.primaryGeo.dispose();
        if (firstMap) {
          const img = new Image();
          img.onload = () => {
            pCtx.drawImage(img, 0, 0, TEX_SIZE, TEX_SIZE);
            bCtx.drawImage(img, 0, 0, TEX_SIZE, TEX_SIZE);
            this._refreshTextureVisuals(session);
          };
          img.src = firstMap;
        }
      }
    }
    session.initialized = true;
  }

  _rebuildSceneTarget(win, state) {
    // Clear previous meshes
    for (const m of this.paintMeshes) {
      this.targetGroup.remove(m);
      m.geometry?.dispose();
      m.material?.dispose();
    }
    this.paintMeshes = [];
    if (this.outlineMesh) {
      this.targetGroup.remove(this.outlineMesh);
      this.outlineMesh.geometry?.dispose();
      this.outlineMesh.material?.dispose();
      this.outlineMesh = null;
    }
    if (this.canvasTexture) {
      this.canvasTexture.dispose();
      this.canvasTexture = null;
    }

    const session = this._getOrCreateSession(win);
    const obj = state.getObjectForPaintWindow(win);

    let surfaceGeo = null;
    let accentGeo = null;
    let celSteps = 3;
    let shadowStrength = 0.55;
    let outlineThickness = 0.025;
    let outlineColor = '#0b0c10';
    let outlineEnabled = true;

    if (win.paintTarget === 'bubble') {
      surfaceGeo = new THREE.SphereGeometry(1.55, 64, 48);
      surfaceGeo.translate(0, 1.65, 0);
      session.isAtlas = false;
    } else if (obj) {
      const built = buildObjectGeometries(obj);
      surfaceGeo = built.primaryGeo;
      accentGeo = built.accentGeo;
      session.isAtlas = built.uvMode === 'atlas';
      celSteps = obj.material?.celSteps ?? 3;
      shadowStrength = obj.material?.shadowStrength ?? 0.55;
      outlineThickness = Number(obj.outline?.thickness ?? 0.028);
      outlineColor = obj.outline?.color || '#0b0c10';
      outlineEnabled = obj.outline?.enabled !== false;
    } else {
      surfaceGeo = new THREE.BoxGeometry(1.5, 1.5, 1.5);
      surfaceGeo.translate(0, 0.75, 0);
      session.isAtlas = false;
    }

    if (!session.initialized) {
      this._loadSessionInitialPixels(session, win, obj);
    }

    this.canvasTexture = new THREE.CanvasTexture(session.paintCanvas);
    this.canvasTexture.colorSpace = THREE.SRGBColorSpace;
    this.canvasTexture.flipY = true;
    this.canvasTexture.needsUpdate = true;

    const mergedSurface = mergeParts([surfaceGeo, accentGeo]);
    if (surfaceGeo) surfaceGeo.dispose();
    if (accentGeo) accentGeo.dispose();

    if (mergedSurface) {
      const mat = createAnimeToonMaterial('#ffffff', celSteps, shadowStrength, this.canvasTexture);
      const mesh = new THREE.Mesh(mergedSurface, mat);
      this.targetGroup.add(mesh);
      this.paintMeshes.push(mesh);

      if (outlineEnabled && outlineThickness > 0.0005) {
        const hull = createInvertedHullGeometry(mergedSurface, outlineThickness);
        const oMat = createOutlineMaterial(outlineColor);
        this.outlineMesh = new THREE.Mesh(hull, oMat);
        this.targetGroup.add(this.outlineMesh);
      }

      // Compute center & camera framing from Front (+Z)
      mergedSurface.computeBoundingBox();
      const bb = mergedSurface.boundingBox;
      const size = new THREE.Vector3();
      const center = new THREE.Vector3();
      bb.getSize(size);
      bb.getCenter(center);

      session.centerY = center.y;
      const maxDim = Math.max(size.x, size.y, size.z, 1.2);
      session.camDist = maxDim * 1.9 + 1.2;

      if (this.currentWinId !== win.id) {
        this.setCameraSide('front', session);
      }
    }

    this.currentWinId = win.id;
    this._refreshPreview(session);
  }

  setCameraSide(side = 'front', sessionOverride = null) {
    const win = store.getState().getActiveWindow();
    const session = sessionOverride || (win ? this.sessions.get(win.id) : null);
    const cy = session?.centerY ?? 1.2;
    const d = session?.camDist ?? 5.5;

    this.orbit.target.set(0, cy, 0);
    if (side === 'front') this.camera.position.set(0, cy, d);
    else if (side === 'back') this.camera.position.set(0, cy, -d);
    else if (side === 'right') this.camera.position.set(d, cy, 0);
    else if (side === 'left') this.camera.position.set(-d, cy, 0);
    else if (side === 'top') this.camera.position.set(0, cy + d, 0.01);
    else if (side === 'bottom') this.camera.position.set(0, cy - d, 0.01);
    else if (side === 'center') this.camera.position.set(0, cy, d);

    this.orbit.update();
  }

  _onStoreChange(state) {
    // Update solid background
    const bgHex = state.theme?.viewportBg || '#1b1e26';
    if (!this.scene.background || this.scene.background.getHexString() !== bgHex.replace('#', '').toLowerCase()) {
      this.scene.background = new THREE.Color(bgHex);
    }

    if (!this.isActive) return;

    // Toggle LMB between Paint and Orbit
    if (state.paintNavMode === 'orbit') {
      this.orbit.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
    } else {
      this.orbit.mouseButtons.LEFT = null;
    }

    const win = state.getActiveWindow();
    if (!win || win.kind !== 'paint') return;

    const obj = state.getObjectForPaintWindow(win);
    const sig = JSON.stringify({
      winId: win.id,
      target: win.paintTarget,
      objId: obj?.id || null,
      type: obj?.type || null,
      params: obj?.params || null,
      modifiers: obj?.modifiers || null,
      outline: obj?.outline || null,
      celSteps: obj?.material?.celSteps,
      shadowStrength: obj?.material?.shadowStrength
    });

    if (sig !== this.currentTargetSig) {
      this.currentTargetSig = sig;
      this._rebuildSceneTarget(win, state);
    }
  }

  setActive(active) {
    if (this.isActive === active) return;
    this.isActive = active;
    if (active) {
      this._handleResize();
      this.currentTargetSig = '';
      this._onStoreChange(store.getState());
      this._animate();
    } else {
      cancelAnimationFrame(this._raf);
      this.isDrawing = false;
    }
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
  }

  dispose() {
    cancelAnimationFrame(this._raf);
    this._unsubscribe();
    this._resizeObserver.disconnect();
    window.removeEventListener('keydown', this._onKeyDown);
    this.orbit.dispose();
    this.renderer.dispose();
  }
}
