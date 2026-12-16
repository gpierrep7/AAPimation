import * as THREE from 'three';
import { OrbitControls } from '../../vendor/three/OrbitControls.js';
import { store } from '../store.js';
import { buildObjectGeometries } from '../geometry/templates.js';
import { createInvertedHullGeometry } from '../geometry/outlineGeometry.js';
import {
  createAnimeToonMaterial,
  createOutlineMaterial,
  getTextureFromDataUrl
} from '../geometry/toonMaterial.js';
import { getAsset, updateAssetPartTexture } from '../import/assetRegistry.js';
import { mergeParts } from '../geometry/modifiers.js';
import { ATLAS_COLS, ATLAS_ROWS } from '../geometry/uvAtlas.js';
import { getPresetTextureById, drawTextureOntoPaintCanvas } from '../paint/presetTextures.js';
import { getPresetStickerById } from '../paint/presetStickers.js';
import { matchesKeybinding } from '../keybindings.js';

const TEX_SIZE = 1024;
const MAX_PAINT_UNDO = 28;

const FONT_FAMILIES = {
  sans: '"Segoe UI Variable", "Segoe UI", system-ui, -apple-system, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  anime: '"Trebuchet MS", "Comic Sans MS", "Arial Rounded MT Bold", cursive, sans-serif',
  mono: '"JetBrains Mono", "Cascadia Code", Consolas, monospace'
};

function hexToRgb(hex) {
  const clean = String(hex || '#ffffff').replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0');
  const num = parseInt(full.slice(0, 6), 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function makeOffscreenCanvas(size = TEX_SIZE) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  return c;
}

export class PaintViewport3D {
  constructor(containerEl) {
    this.container = containerEl;
    this.isActive = false;
    this.sessions = new Map();
    this.currentWinId = null;
    this.currentTargetSig = '';
    this._stickerImgCache = new Map(); // stickerId -> { img, loaded, dataUrl }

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

    // Balanced 3-Point Studio Lighting (matching Model Viewport)
    this.ambientLight = new THREE.AmbientLight('#ffffff', 0.45);
    this.scene.add(this.ambientLight);
    this.hemiLight = new THREE.HemisphereLight('#dce9ff', '#3a3d4a', 0.42);
    this.scene.add(this.hemiLight);
    this.dirLight = new THREE.DirectionalLight('#fff8ef', 1.15);
    this.dirLight.position.set(5, 8, 9);
    this.scene.add(this.dirLight);
    this.rimLight = new THREE.DirectionalLight('#b9d6ff', 0.34);
    this.rimLight.position.set(-6, 5, -7);
    this.scene.add(this.rimLight);

    // Subtle floor reference grid
    this.gridHelper = new THREE.GridHelper(10, 10, '#3a4252', '#262c38');
    this.gridHelper.position.y = -0.002;
    this.scene.add(this.gridHelper);

    // Target Group
    this.targetGroup = new THREE.Group();
    this.scene.add(this.targetGroup);
    this.paintMeshes = [];
    this.displayMeshes = [];
    this.outlineMesh = null;
    this.canvasTexture = null;

    // Camera Controls:
    // MMT = Pan, RMT = Rotate around object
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
    this.isDraggingSticker = false;
    this.isDraggingText = false;
    this.isLassoing = false;
    this.lastUv = null;
    this.activeTileRect = null;
    this.lineStartPx = null;
    this.lineCurrentPx = null;
    this.shiftHeld = false;

    this._previewCanvasEl = null;
    this._lastPaintTool = store.getState().paintTool;
    this._lastLineMode = store.getState().paintLineMode;
    this._lastOverlaySig = '';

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

    const session = {
      paintCanvas: makeOffscreenCanvas(TEX_SIZE),
      baseCanvas: makeOffscreenCanvas(TEX_SIZE),
      maskCanvas: makeOffscreenCanvas(TEX_SIZE),
      displayCanvas: makeOffscreenCanvas(TEX_SIZE),
      strokeCanvas: makeOffscreenCanvas(TEX_SIZE),
      overlayCanvas: makeOffscreenCanvas(TEX_SIZE),
      undoStack: [],
      redoStack: [],
      isAtlas: false,
      isMultiPart: false,
      activePartIndex: 0,
      partMetaList: [],
      centerY: 1.0,
      camDist: 5.5,
      initialized: false,

      // Selection mask (Zeichenbereich)
      hasMask: false,
      maskContours: [],
      lassoDraft: [],
      polygonDraft: [],
      draftTileRect: null,
      hoverPt: null,

      // Extended line / curve / polyline drafts
      linePreview: null, // { mode, startPx, endPx, tileRect, shift }
      curveDraft: null, // { startPx, endPx, ctrlPx, tileRect }
      polylineDraft: [],
      polylineTileRect: null,

      // Text live drag preview
      textPreview: null, // { px, tileRect }

      // Interactive live sticker placement
      activeSticker: null, // { px, tileRect }

      // Texture Bubble preview & non-destructive AI overlay layer
      isBubble: win.paintTarget === 'bubble',
      bubbleShape: win.bubblePreviewShape || 'sphere',
      bubbleTilePreview: Boolean(win.bubbleTilePreview),
      pendingAiLayer: null // { img, dataUrl, opacity, scale, brightness, blendMode }
    };
    this.sessions.set(win.id, session);
    return session;
  }

  _getActiveSession() {
    const win = store.getState().getActiveWindow();
    if (!win || win.kind !== 'paint') return null;
    return this._getOrCreateSession(win);
  }

  _syncSessionFlagsToStore(session) {
    if (!session) return;
    const s = store.getState();
    const patch = {};
    const hasMask = Boolean(session.hasMask);
    const polyCount = session.polygonDraft.length;
    const curvePhase = session.curveDraft ? 2 : 0;
    const polylineCount = session.polylineDraft.length;
    const hasSticker = Boolean(session.activeSticker);

    if (s.paintHasMask !== hasMask) patch.paintHasMask = hasMask;
    if (s.paintPolyPointCount !== polyCount) patch.paintPolyPointCount = polyCount;
    if (s.paintCurvePhase !== curvePhase) patch.paintCurvePhase = curvePhase;
    if (s.paintPolylineCount !== polylineCount) patch.paintPolylineCount = polylineCount;
    if (s.paintHasActiveSticker !== hasSticker) patch.paintHasActiveSticker = hasSticker;

    if (Object.keys(patch).length > 0) {
      s.setPaintSettings(patch);
    }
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

    // Wheel capture for live Sticker scale (Shift+Wheel) & rotation (Alt+Wheel)
    dom.addEventListener(
      'wheel',
      (e) => {
        if (!this.isActive) return;
        const state = store.getState();
        const session = this._getActiveSession();
        if (!session || !session.activeSticker || state.paintTool !== 'sticker') return;
        if (!e.shiftKey && !e.altKey) return;

        e.preventDefault();
        e.stopImmediatePropagation();
        const dir = e.deltaY < 0 ? 1 : -1;
        if (e.shiftKey) {
          const nextScale = Math.max(24, Math.min(520, Math.round((state.paintStickerScale || 160) + dir * 14)));
          state.setPaintSettings({ paintStickerScale: nextScale });
        } else if (e.altKey) {
          let nextRot = Math.round((state.paintStickerRotation || 0) + dir * 8);
          if (nextRot > 180) nextRot -= 360;
          if (nextRot < -180) nextRot += 360;
          state.setPaintSettings({ paintStickerRotation: nextRot });
        }
      },
      { capture: true, passive: false }
    );

    dom.addEventListener('pointerdown', (e) => {
      if (!this.isActive || e.button !== 0) return;
      const state = store.getState();
      if (state.paintNavMode === 'orbit' || e.altKey) return;

      const hit = this._raycastSurface(e.clientX, e.clientY);
      if (!hit || !hit.uv) return;

      const win = state.getActiveWindow();
      const session = this._getOrCreateSession(win);
      // Auto-bake live AI overlay on first paint action so user can immediately paint over it
      if (state.paintNavMode === 'paint' && state.paintTool !== 'eyedropper' && session.pendingAiLayer) {
        this.bakePendingAiOverlay(true);
      }
      const px = this._uvToPx(hit.uv);
      const tileRect = this._getAtlasTileRect(px.x, px.y, session.isAtlas);
      this.shiftHeld = e.shiftKey;

      // --- MODE: ZEICHENBEREICH (Selection Mask) ---
      if (state.paintNavMode === 'select') {
        if (state.paintSelectSubMode === 'polygon') {
          if (session.polygonDraft.length === 0) {
            session.draftTileRect = tileRect;
          }
          // Close polygon if clicking close to first vertex
          if (session.polygonDraft.length >= 3) {
            const first = session.polygonDraft[0];
            if (Math.hypot(px.x - first.x, px.y - first.y) <= 22) {
              this.closePolygonSelection(e.shiftKey);
              return;
            }
          }
          session.polygonDraft.push(px);
          session.hoverPt = px;
          this._syncSessionFlagsToStore(session);
          this._composeDisplayCanvas(session, state);
          return;
        }

        // Freihand (Lasso)
        this.isLassoing = true;
        session.lassoDraft = [px];
        session.draftTileRect = tileRect;
        dom.setPointerCapture?.(e.pointerId);
        this._composeDisplayCanvas(session, state);
        return;
      }

      // --- MODE: ZEICHNEN ---
      if (state.paintTool === 'eyedropper') {
        this._pickColorAtUv(session, hit.uv);
        return;
      }

      if (state.paintTool === 'fill') {
        if (session.hasMask && !this._isPixelInsideMask(session, px.x, px.y)) {
          state.showToast('Klicke innerhalb des ausgewählten Zeichenbereichs', 'muted');
          return;
        }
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

      if (state.paintTool === 'text') {
        this.isDraggingText = true;
        session.textPreview = { px, tileRect };
        dom.setPointerCapture?.(e.pointerId);
        this._composeDisplayCanvas(session, state);
        return;
      }

      if (state.paintTool === 'sticker') {
        this._ensureStickerImageLoaded(state, () => {
          this._composeDisplayCanvas(session, store.getState());
        });
        session.activeSticker = { px, tileRect };
        this.isDraggingSticker = true;
        dom.setPointerCapture?.(e.pointerId);
        this._syncSessionFlagsToStore(session);
        this._composeDisplayCanvas(session, state);
        return;
      }

      if (state.paintTool === 'line') {
        const lineMode = state.paintLineMode || 'line';

        if (lineMode === 'curve') {
          if (session.curveDraft) {
            // Phase 2 click: confirm bent curve
            session.curveDraft.ctrlPx = px;
            this.commitCurveDraft();
            return;
          }
          // Phase 1 drag: start -> end
          this.isDrawing = true;
          this.lineStartPx = px;
          this.lineCurrentPx = px;
          this.activeTileRect = tileRect;
          session.linePreview = {
            mode: 'line',
            startPx: px,
            endPx: px,
            tileRect,
            shift: e.shiftKey
          };
          dom.setPointerCapture?.(e.pointerId);
          this._composeDisplayCanvas(session, state);
          return;
        }

        if (lineMode === 'polyline') {
          if (session.polylineDraft.length === 0) {
            session.polylineTileRect = tileRect;
          }
          session.polylineDraft.push(px);
          session.hoverPt = px;
          this._syncSessionFlagsToStore(session);
          this._composeDisplayCanvas(session, state);
          return;
        }

        // line | dashed | arrow | rect | circle
        this.isDrawing = true;
        this.lineStartPx = px;
        this.lineCurrentPx = px;
        this.activeTileRect = tileRect;
        session.linePreview = {
          mode: lineMode,
          startPx: px,
          endPx: px,
          tileRect,
          shift: e.shiftKey
        };
        dom.setPointerCapture?.(e.pointerId);
        this._composeDisplayCanvas(session, state);
        return;
      }

      // Freehand tools: brush, ink, airbrush, eraser
      this._pushPaintUndo(session);
      this.isDrawing = true;
      this.lastUv = hit.uv.clone();
      this.activeTileRect = tileRect;
      dom.setPointerCapture?.(e.pointerId);
      this._dabStroke(session, hit.uv, hit.uv, state, tileRect);
      this._composeDisplayCanvas(session, state);
    });

    dom.addEventListener('pointermove', (e) => {
      if (!this.isActive) return;
      const state = store.getState();
      const win = state.getActiveWindow();
      if (!win || win.kind !== 'paint') return;
      const session = this._getOrCreateSession(win);
      this.shiftHeld = e.shiftKey;

      // Hover previews for Polygon selection, Curve bending, or Polyline
      const needsHover =
        (state.paintNavMode === 'select' && state.paintSelectSubMode === 'polygon' && session.polygonDraft.length > 0) ||
        (state.paintNavMode === 'paint' && state.paintTool === 'line' && Boolean(session.curveDraft)) ||
        (state.paintNavMode === 'paint' && state.paintTool === 'line' && state.paintLineMode === 'polyline' && session.polylineDraft.length > 0);

      if (!this.isDrawing && !this.isLassoing && !this.isDraggingSticker && !this.isDraggingText) {
        if (!needsHover) return;
        const hit = this._raycastSurface(e.clientX, e.clientY);
        if (!hit || !hit.uv) return;
        const px = this._uvToPx(hit.uv);
        if (session.curveDraft) {
          session.curveDraft.ctrlPx = px;
        } else {
          session.hoverPt = px;
        }
        this._composeDisplayCanvas(session, state);
        return;
      }

      const hit = this._raycastSurface(e.clientX, e.clientY);
      if (!hit || !hit.uv) {
        this.lastUv = null;
        return;
      }
      const px = this._uvToPx(hit.uv);

      if (this.isLassoing) {
        const last = session.lassoDraft[session.lassoDraft.length - 1];
        if (!last) {
          session.lassoDraft.push(px);
        } else {
          const dist = Math.hypot(px.x - last.x, px.y - last.y);
          if (dist >= 4 && dist < 180) {
            session.lassoDraft.push(px);
          }
        }
        this._composeDisplayCanvas(session, state);
        return;
      }

      if (this.isDraggingSticker && session.activeSticker) {
        session.activeSticker.px = px;
        session.activeSticker.tileRect = this._getAtlasTileRect(px.x, px.y, session.isAtlas);
        this._composeDisplayCanvas(session, state);
        return;
      }

      if (this.isDraggingText && session.textPreview) {
        session.textPreview.px = px;
        session.textPreview.tileRect = this._getAtlasTileRect(px.x, px.y, session.isAtlas);
        this._composeDisplayCanvas(session, state);
        return;
      }

      if (state.paintTool === 'line' && this.lineStartPx && session.linePreview) {
        this.lineCurrentPx = px;
        session.linePreview.endPx = px;
        session.linePreview.shift = e.shiftKey;
        this._composeDisplayCanvas(session, state);
        return;
      }

      // Freehand brush/ink/airbrush/eraser
      const tileRect = this._getAtlasTileRect(px.x, px.y, session.isAtlas);
      if (this.lastUv) {
        const prevPx = this._uvToPx(this.lastUv);
        const pxDist = Math.hypot(px.x - prevPx.x, px.y - prevPx.y);
        if (pxDist > 160) {
          this._dabStroke(session, hit.uv, hit.uv, state, tileRect);
        } else {
          this._dabStroke(session, this.lastUv, hit.uv, state, tileRect);
        }
      } else {
        this._dabStroke(session, hit.uv, hit.uv, state, tileRect);
      }
      this.lastUv = hit.uv.clone();
      this._composeDisplayCanvas(session, state);
    });

    const finishPointer = (e) => {
      const state = store.getState();
      const win = state.getActiveWindow();
      const session = win?.kind === 'paint' ? this._getOrCreateSession(win) : null;

      if (this.isLassoing) {
        this.isLassoing = false;
        if (session) {
          if (session.lassoDraft.length >= 3) {
            this._applyPolygonToMask(session, session.lassoDraft, Boolean(e?.shiftKey));
            session.lassoDraft = [];
            this._syncSessionFlagsToStore(session);
            this._composeDisplayCanvas(session, state);
            state.showToast('Zeichenbereich ausgewählt — wechsle auf „Zeichnen“ zum Bemalen', 'success');
          } else {
            session.lassoDraft = [];
            this._composeDisplayCanvas(session, state);
          }
        }
        return;
      }

      if (this.isDraggingSticker) {
        this.isDraggingSticker = false;
        return;
      }

      if (this.isDraggingText) {
        this.isDraggingText = false;
        if (session && session.textPreview && win) {
          const preview = session.textPreview;
          session.textPreview = null;
          if ((state.paintText || '').trim().length > 0) {
            this._pushPaintUndo(session);
            this._commitTextAtPx(session, preview.px, preview.tileRect, state);
            this._syncTextureAndStore(win, session);
          } else {
            this._composeDisplayCanvas(session, state);
          }
        }
        return;
      }

      if (!this.isDrawing) return;
      this.isDrawing = false;

      if (session && state.paintTool === 'line' && session.linePreview && win) {
        const lp = session.linePreview;
        session.linePreview = null;
        this.lineStartPx = null;
        this.lineCurrentPx = null;

        if (state.paintLineMode === 'curve') {
          const dist = Math.hypot(lp.endPx.x - lp.startPx.x, lp.endPx.y - lp.startPx.y);
          if (dist >= 4) {
            session.curveDraft = {
              startPx: lp.startPx,
              endPx: lp.endPx,
              ctrlPx: {
                x: (lp.startPx.x + lp.endPx.x) * 0.5,
                y: (lp.startPx.y + lp.endPx.y) * 0.5
              },
              tileRect: lp.tileRect
            };
            this._syncSessionFlagsToStore(session);
            this._composeDisplayCanvas(session, state);
            state.showToast('Maus bewegen zum Biegen — Klick oder Enter bestätigt die Kurve', 'info');
          } else {
            this._composeDisplayCanvas(session, state);
          }
          return;
        }

        this._pushPaintUndo(session);
        this._commitShapeLine(session, lp, state);
        this._syncTextureAndStore(win, session);
        return;
      }

      this.lastUv = null;
      this.lineStartPx = null;
      this.lineCurrentPx = null;
      this.activeTileRect = null;

      if (win && session) {
        this._syncTextureAndStore(win, session);
      }
    };

    dom.addEventListener('pointerup', finishPointer);
    dom.addEventListener('pointercancel', finishPointer);

    // Double-click finishes Polygon selection or Polyline
    dom.addEventListener('dblclick', (e) => {
      if (!this.isActive) return;
      const state = store.getState();
      const session = this._getActiveSession();
      if (!session) return;

      if (state.paintNavMode === 'select' && state.paintSelectSubMode === 'polygon' && session.polygonDraft.length >= 3) {
        // Remove potential duplicate vertex added by second click of dblclick
        const last = session.polygonDraft[session.polygonDraft.length - 1];
        const prev = session.polygonDraft[session.polygonDraft.length - 2];
        if (last && prev && Math.hypot(last.x - prev.x, last.y - prev.y) < 10) {
          session.polygonDraft.pop();
        }
        if (session.polygonDraft.length >= 3) {
          this.closePolygonSelection(e.shiftKey);
        }
        return;
      }

      if (state.paintNavMode === 'paint' && state.paintTool === 'line' && state.paintLineMode === 'polyline' && session.polylineDraft.length >= 2) {
        const last = session.polylineDraft[session.polylineDraft.length - 1];
        const prev = session.polylineDraft[session.polylineDraft.length - 2];
        if (last && prev && Math.hypot(last.x - prev.x, last.y - prev.y) < 10) {
          session.polylineDraft.pop();
        }
        this.finishPolylineDraft();
      }
    });

    // Keyboard shortcuts inside Paint mode (customizable via Einstellungen -> Keybindings)
    this._onKeyDown = (e) => {
      if (!this.isActive) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      const state = store.getState();
      if (state.activeModal) return;

      const kb = state.keybindings || {};
      const k = e.key.toLowerCase();

      if (matchesKeybinding(e, kb['paint.undo'])) {
        e.preventDefault();
        this.undoPaint();
        return;
      }
      if (
        matchesKeybinding(e, kb['paint.redo']) ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && k === 'z')
      ) {
        e.preventDefault();
        this.redoPaint();
        return;
      }

      const session = this._getActiveSession();
      if (!session) return;

      if (matchesKeybinding(e, kb['paint.confirm'], { ignoreShift: true })) {
        if (session.activeSticker) {
          e.preventDefault();
          this.confirmActiveSticker();
        } else if (session.polygonDraft.length >= 3) {
          e.preventDefault();
          this.closePolygonSelection(e.shiftKey);
        } else if (session.curveDraft) {
          e.preventDefault();
          this.commitCurveDraft();
        } else if (session.polylineDraft.length >= 2) {
          e.preventDefault();
          this.finishPolylineDraft();
        }
      } else if (matchesKeybinding(e, kb['paint.cancel'])) {
        if (session.activeSticker) {
          e.preventDefault();
          this.cancelActiveSticker();
        } else if (session.polygonDraft.length > 0) {
          e.preventDefault();
          session.polygonDraft = [];
          session.hoverPt = null;
          this._syncSessionFlagsToStore(session);
          this._composeDisplayCanvas(session, state);
        } else if (session.curveDraft) {
          e.preventDefault();
          this.cancelCurveDraft();
        } else if (session.polylineDraft.length > 0) {
          e.preventDefault();
          this.cancelPolylineDraft();
        }
      } else if (matchesKeybinding(e, kb['paint.stepBack'])) {
        if (session.polygonDraft.length > 0) {
          e.preventDefault();
          this.undoLastSelectionPoint();
        } else if (session.polylineDraft.length > 0) {
          e.preventDefault();
          session.polylineDraft.pop();
          this._syncSessionFlagsToStore(session);
          this._composeDisplayCanvas(session, state);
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
    const u = uv.x > 1 || uv.x < 0 ? ((uv.x % 1) + 1) % 1 : uv.x;
    const v = uv.y > 1 || uv.y < 0 ? ((uv.y % 1) + 1) % 1 : uv.y;
    return {
      x: u * TEX_SIZE,
      y: (1 - v) * TEX_SIZE
    };
  }

  _getAtlasTileRect(x, y, isAtlas) {
    if (!isAtlas) {
      return { x: 0, y: 0, w: TEX_SIZE, h: TEX_SIZE };
    }
    const tw = TEX_SIZE / ATLAS_COLS;
    const th = TEX_SIZE / ATLAS_ROWS;
    const col = Math.min(ATLAS_COLS - 1, Math.max(0, Math.floor(x / tw)));
    const row = Math.min(ATLAS_ROWS - 1, Math.max(0, Math.floor(y / th)));
    return { x: col * tw, y: row * th, w: tw, h: th };
  }

  _mirrorPxX(x, isAtlas) {
    if (!isAtlas) return TEX_SIZE - x;
    const tileW = TEX_SIZE / ATLAS_COLS;
    const col = Math.min(ATLAS_COLS - 1, Math.max(0, Math.floor(x / tileW)));
    const localX = x - col * tileW;
    return col * tileW + (tileW - localX);
  }

  _isPixelInsideMask(session, px, py) {
    if (!session.hasMask) return true;
    const ix = Math.min(TEX_SIZE - 1, Math.max(0, Math.floor(px)));
    const iy = Math.min(TEX_SIZE - 1, Math.max(0, Math.floor(py)));
    const mCtx = session.maskCanvas.getContext('2d');
    const alpha = mCtx.getImageData(ix, iy, 1, 1).data[3];
    return alpha >= 64;
  }

  // --- ZEICHENBEREICH (Selection Mask) API ---
  _applyPolygonToMask(session, points, additive = false) {
    if (!points || points.length < 3) return;
    const mCtx = session.maskCanvas.getContext('2d');
    if (!additive) {
      mCtx.clearRect(0, 0, TEX_SIZE, TEX_SIZE);
      session.maskContours = [];
    }
    mCtx.save();
    if (session.isAtlas && session.draftTileRect) {
      const r = session.draftTileRect;
      mCtx.beginPath();
      mCtx.rect(r.x, r.y, r.w, r.h);
      mCtx.clip();
    }
    mCtx.fillStyle = '#ffffff';
    mCtx.beginPath();
    mCtx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) {
      mCtx.lineTo(points[i].x, points[i].y);
    }
    mCtx.closePath();
    mCtx.fill();
    mCtx.restore();

    session.maskContours.push(points.map((p) => ({ x: p.x, y: p.y })));
    session.hasMask = true;
  }

  closePolygonSelection(additive = false) {
    const state = store.getState();
    const session = this._getActiveSession();
    if (!session) return;
    if (session.polygonDraft.length < 3) {
      state.showToast('Setze mindestens 3 Punkte auf dem Objekt', 'muted');
      return;
    }
    this._applyPolygonToMask(session, session.polygonDraft, additive);
    session.polygonDraft = [];
    session.hoverPt = null;
    this._syncSessionFlagsToStore(session);
    this._composeDisplayCanvas(session, state);
    state.showToast('Zeichenbereich festgelegt — wechsle auf „Zeichnen“ zum Bemalen', 'success');
  }

  undoLastSelectionPoint() {
    const session = this._getActiveSession();
    if (!session || session.polygonDraft.length === 0) return;
    session.polygonDraft.pop();
    this._syncSessionFlagsToStore(session);
    this._composeDisplayCanvas(session, store.getState());
  }

  clearSelectionMask() {
    const state = store.getState();
    const session = this._getActiveSession();
    if (!session) return;
    const mCtx = session.maskCanvas.getContext('2d');
    mCtx.clearRect(0, 0, TEX_SIZE, TEX_SIZE);
    session.hasMask = false;
    session.maskContours = [];
    session.lassoDraft = [];
    session.polygonDraft = [];
    session.hoverPt = null;
    this._syncSessionFlagsToStore(session);
    this._composeDisplayCanvas(session, state);
    state.showToast('Zeichenbereich aufgehoben', 'info');
  }

  // --- CURVE & POLYLINE API ---
  commitCurveDraft() {
    const state = store.getState();
    const win = state.getActiveWindow();
    const session = this._getActiveSession();
    if (!win || !session || !session.curveDraft) return;
    const draft = session.curveDraft;
    session.curveDraft = null;
    this._syncSessionFlagsToStore(session);

    this._pushPaintUndo(session);
    this._renderMaskedToPaintCanvas(session, draft.tileRect, (ctx) => {
      this._drawCurveStroke(ctx, draft.startPx, draft.ctrlPx, draft.endPx, state);
      if (state.paintSymmetryX) {
        const ms = { x: this._mirrorPxX(draft.startPx.x, session.isAtlas), y: draft.startPx.y };
        const mc = { x: this._mirrorPxX(draft.ctrlPx.x, session.isAtlas), y: draft.ctrlPx.y };
        const me = { x: this._mirrorPxX(draft.endPx.x, session.isAtlas), y: draft.endPx.y };
        this._drawCurveStroke(ctx, ms, mc, me, state);
      }
    });
    this._syncTextureAndStore(win, session);
    state.showToast('Kurve gezeichnet', 'success');
  }

  cancelCurveDraft() {
    const session = this._getActiveSession();
    if (!session || !session.curveDraft) return;
    session.curveDraft = null;
    this._syncSessionFlagsToStore(session);
    this._composeDisplayCanvas(session, store.getState());
  }

  finishPolylineDraft() {
    const state = store.getState();
    const win = state.getActiveWindow();
    const session = this._getActiveSession();
    if (!win || !session || session.polylineDraft.length < 2) {
      if (session) {
        session.polylineDraft = [];
        session.hoverPt = null;
        this._syncSessionFlagsToStore(session);
        this._composeDisplayCanvas(session, state);
      }
      return;
    }

    const pts = session.polylineDraft.slice();
    const tileRect = session.polylineTileRect;
    session.polylineDraft = [];
    session.polylineTileRect = null;
    session.hoverPt = null;
    this._syncSessionFlagsToStore(session);

    this._pushPaintUndo(session);
    this._renderMaskedToPaintCanvas(session, tileRect, (ctx) => {
      this._drawPolylineStroke(ctx, pts, state);
      if (state.paintSymmetryX) {
        const mPts = pts.map((p) => ({ x: this._mirrorPxX(p.x, session.isAtlas), y: p.y }));
        this._drawPolylineStroke(ctx, mPts, state);
      }
    });
    this._syncTextureAndStore(win, session);
    state.showToast('Polylinie gezeichnet', 'success');
  }

  cancelPolylineDraft() {
    const session = this._getActiveSession();
    if (!session) return;
    session.polylineDraft = [];
    session.polylineTileRect = null;
    session.hoverPt = null;
    this._syncSessionFlagsToStore(session);
    this._composeDisplayCanvas(session, store.getState());
  }

  // --- STICKER API ---
  _getStickerSource(state) {
    const id = state.paintStickerId || 'window';
    const preset = getPresetStickerById(id);
    if (preset) {
      return { source: preset.canvas, width: preset.width, height: preset.height, ready: true };
    }
    const custom = state.customStickers.find((c) => c.id === id);
    if (!custom) {
      const fallback = getPresetStickerById('window');
      return fallback
        ? { source: fallback.canvas, width: fallback.width, height: fallback.height, ready: true }
        : null;
    }
    let cached = this._stickerImgCache.get(custom.id);
    if (!cached || cached.dataUrl !== custom.dataUrl) {
      const img = new Image();
      cached = { img, loaded: false, dataUrl: custom.dataUrl };
      this._stickerImgCache.set(custom.id, cached);
      img.onload = () => {
        cached.loaded = true;
        const session = this._getActiveSession();
        if (session) this._composeDisplayCanvas(session, store.getState());
      };
      img.src = custom.dataUrl;
    }
    if (!cached.loaded) return { source: null, width: custom.width || 256, height: custom.height || 256, ready: false };
    return {
      source: cached.img,
      width: cached.img.naturalWidth || custom.width || 256,
      height: cached.img.naturalHeight || custom.height || 256,
      ready: true
    };
  }

  _ensureStickerImageLoaded(state, onLoaded) {
    const info = this._getStickerSource(state);
    if (info && info.ready) {
      onLoaded?.();
    }
  }

  _drawStickerOnCtx(ctx, px, state) {
    const info = this._getStickerSource(state);
    if (!info || !info.source) return;

    const targetW = Math.max(16, Number(state.paintStickerScale) || 160);
    const naturalAspect = info.height / Math.max(1, info.width);
    const aspectMul = Math.max(0.35, Math.min(2.5, Number(state.paintStickerAspect) || 1.0));
    const targetH = targetW * naturalAspect * aspectMul;
    const rad = ((Number(state.paintStickerRotation) || 0) * Math.PI) / 180;
    const opacity = Math.max(0.1, Math.min(1, Number(state.paintOpacity) || 1));

    ctx.save();
    ctx.translate(px.x, px.y);
    ctx.rotate(rad);
    ctx.globalAlpha = opacity;
    ctx.drawImage(info.source, -targetW * 0.5, -targetH * 0.5, targetW, targetH);
    ctx.restore();
  }

  _drawStickerFrameOnCtx(ctx, px, state) {
    const info = this._getStickerSource(state);
    if (!info) return;

    const targetW = Math.max(16, Number(state.paintStickerScale) || 160);
    const naturalAspect = info.height / Math.max(1, info.width);
    const aspectMul = Math.max(0.35, Math.min(2.5, Number(state.paintStickerAspect) || 1.0));
    const targetH = targetW * naturalAspect * aspectMul;
    const rad = ((Number(state.paintStickerRotation) || 0) * Math.PI) / 180;

    ctx.save();
    ctx.translate(px.x, px.y);
    ctx.rotate(rad);
    ctx.globalAlpha = 1;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.78)';
    ctx.lineWidth = 4;
    ctx.strokeRect(-targetW * 0.5, -targetH * 0.5, targetW, targetH);

    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 5]);
    ctx.strokeRect(-targetW * 0.5, -targetH * 0.5, targetW, targetH);
    ctx.setLineDash([]);

    const corners = [
      [-targetW * 0.5, -targetH * 0.5],
      [targetW * 0.5, -targetH * 0.5],
      [targetW * 0.5, targetH * 0.5],
      [-targetW * 0.5, targetH * 0.5]
    ];
    ctx.fillStyle = '#e5a93c';
    ctx.strokeStyle = '#0b0c10';
    ctx.lineWidth = 2;
    for (const [cx, cy] of corners) {
      ctx.beginPath();
      ctx.arc(cx, cy, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(0, -targetH * 0.5);
    ctx.lineTo(0, -targetH * 0.5 - 18);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, -targetH * 0.5 - 20, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = '#38bdf8';
    ctx.fill();
    ctx.strokeStyle = '#0b0c10';
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.restore();
  }

  confirmActiveSticker() {
    const state = store.getState();
    const win = state.getActiveWindow();
    const session = this._getActiveSession();
    if (!win || !session || !session.activeSticker) return;

    const st = session.activeSticker;
    this._pushPaintUndo(session);

    this._renderMaskedToPaintCanvas(session, st.tileRect, (ctx) => {
      this._drawStickerOnCtx(ctx, st.px, state, false);
      if (state.paintSymmetryX) {
        const mx = this._mirrorPxX(st.px.x, session.isAtlas);
        this._drawStickerOnCtx(ctx, { x: mx, y: st.px.y }, state, false);
      }
    });

    session.activeSticker = null;
    this._syncSessionFlagsToStore(session);
    this._syncTextureAndStore(win, session);
    state.showToast('Sticker aufgeklebt', 'success');
  }

  cancelActiveSticker() {
    const session = this._getActiveSession();
    if (!session || !session.activeSticker) return;
    session.activeSticker = null;
    this._syncSessionFlagsToStore(session);
    this._composeDisplayCanvas(session, store.getState());
  }

  // --- MASKED COMMIT PIPELINE ---
  _renderMaskedToPaintCanvas(session, tileRect, drawFn) {
    const sCtx = session.strokeCanvas.getContext('2d');
    sCtx.globalCompositeOperation = 'source-over';
    sCtx.globalAlpha = 1;
    sCtx.clearRect(0, 0, TEX_SIZE, TEX_SIZE);

    sCtx.save();
    if (session.isAtlas && tileRect) {
      sCtx.beginPath();
      sCtx.rect(tileRect.x, tileRect.y, tileRect.w, tileRect.h);
      sCtx.clip();
    }
    drawFn(sCtx);
    sCtx.restore();

    if (session.hasMask) {
      sCtx.save();
      sCtx.globalCompositeOperation = 'destination-in';
      sCtx.drawImage(session.maskCanvas, 0, 0);
      sCtx.restore();
    }

    const pCtx = session.paintCanvas.getContext('2d');
    pCtx.save();
    pCtx.globalCompositeOperation = 'source-over';
    pCtx.globalAlpha = 1;
    pCtx.drawImage(session.strokeCanvas, 0, 0);
    pCtx.restore();
  }

  // --- NON-DESTRUCTIVE AI TEXTURE OVERLAY LAYER ---
  _drawPendingAiLayerToCtx(targetCtx, layer, session) {
    if (!layer || !layer.img) return;
    const scale = Math.max(0.5, Math.min(4, Number(layer.scale) || 1));
    const opacity = Math.max(0, Math.min(1, Number(layer.opacity ?? 1)));
    const brightness = Math.max(0.5, Math.min(1.5, Number(layer.brightness ?? 1)));
    const blendMode = layer.blendMode || 'source-over';
    if (opacity <= 0.001) return;

    const tileSize = TEX_SIZE / scale;

    const drawTiled = (ctx) => {
      ctx.save();
      ctx.filter = Math.abs(brightness - 1) > 0.01 ? `brightness(${Math.round(brightness * 100)}%)` : 'none';
      const cols = Math.ceil(TEX_SIZE / tileSize) + 1;
      const rows = Math.ceil(TEX_SIZE / tileSize) + 1;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          ctx.drawImage(layer.img, c * tileSize, r * tileSize, tileSize, tileSize);
        }
      }
      ctx.restore();
    };

    if (session?.hasMask) {
      const oCtx = session.overlayCanvas.getContext('2d');
      oCtx.globalCompositeOperation = 'source-over';
      oCtx.globalAlpha = 1;
      oCtx.clearRect(0, 0, TEX_SIZE, TEX_SIZE);
      drawTiled(oCtx);
      oCtx.save();
      oCtx.globalCompositeOperation = 'destination-in';
      oCtx.drawImage(session.maskCanvas, 0, 0);
      oCtx.restore();

      targetCtx.save();
      targetCtx.globalAlpha = opacity;
      targetCtx.globalCompositeOperation = blendMode;
      targetCtx.drawImage(session.overlayCanvas, 0, 0);
      targetCtx.restore();
    } else {
      targetCtx.save();
      targetCtx.globalAlpha = opacity;
      targetCtx.globalCompositeOperation = blendMode;
      drawTiled(targetCtx);
      targetCtx.restore();
    }
  }

  setPendingAiTexture(dataUrl) {
    const state = store.getState();
    const win = state.getActiveWindow();
    if (!win || win.kind !== 'paint' || !dataUrl) return;
    const session = this._getOrCreateSession(win);

    const img = new Image();
    img.onload = () => {
      const overlayMeta = {
        active: true,
        opacity: 1,
        scale: 1,
        brightness: 1,
        blendMode: 'source-over'
      };
      session.pendingAiLayer = {
        img,
        dataUrl,
        ...overlayMeta
      };
      store.getState().updatePaintWindowMeta(win.id, { bubbleAiOverlay: overlayMeta });
      this._composeDisplayCanvas(session, store.getState());
    };
    img.src = dataUrl;
  }

  updatePendingAiOverlay(patch) {
    const state = store.getState();
    const win = state.getActiveWindow();
    if (!win || win.kind !== 'paint') return;
    const session = this._getOrCreateSession(win);
    if (!session.pendingAiLayer) return;

    Object.assign(session.pendingAiLayer, patch);
    this._composeDisplayCanvas(session, state);
  }

  bakePendingAiOverlay(silent = false) {
    const state = store.getState();
    const win = state.getActiveWindow();
    if (!win || win.kind !== 'paint') return false;
    const session = this._getOrCreateSession(win);
    if (!session.pendingAiLayer) return false;

    const layer = session.pendingAiLayer;
    this._pushPaintUndo(session);
    const pCtx = session.paintCanvas.getContext('2d');
    this._drawPendingAiLayerToCtx(pCtx, layer, session);

    session.pendingAiLayer = null;
    state.updatePaintWindowMeta(win.id, { bubbleAiOverlay: null });
    this._syncTextureAndStore(win, session, null);

    if (!silent) {
      state.showToast('KI-Textur eingebacken — du kannst sie jetzt frei übermalen', 'success');
    }
    return true;
  }

  discardPendingAiOverlay() {
    const state = store.getState();
    const win = state.getActiveWindow();
    if (!win || win.kind !== 'paint') return;
    const session = this._getOrCreateSession(win);
    if (!session.pendingAiLayer) return;

    session.pendingAiLayer = null;
    state.updatePaintWindowMeta(win.id, { bubbleAiOverlay: null });
    this._composeDisplayCanvas(session, state);
    state.showToast('KI-Ebene verworfen', 'info');
  }

  // --- DISPLAY COMPOSITOR (Non-destructive AI Overlay + Mask Dimming + Live Overlays) ---
  _composeDisplayCanvas(session, state) {
    const dCtx = session.displayCanvas.getContext('2d');
    dCtx.globalCompositeOperation = 'source-over';
    dCtx.globalAlpha = 1;
    dCtx.clearRect(0, 0, TEX_SIZE, TEX_SIZE);

    // 1. Clean paint texture
    dCtx.drawImage(session.paintCanvas, 0, 0);

    // 1b. Non-destructive adjustable AI generated texture layer (if active)
    if (session.pendingAiLayer) {
      this._drawPendingAiLayerToCtx(dCtx, session.pendingAiLayer, session);
    }

    // 2. Live tool previews (clipped to mask if active!)
    const hasLiveContent =
      Boolean(session.linePreview) ||
      Boolean(session.curveDraft) ||
      session.polylineDraft.length > 0 ||
      Boolean(session.textPreview) ||
      Boolean(session.activeSticker);

    if (hasLiveContent) {
      const sCtx = session.strokeCanvas.getContext('2d');
      sCtx.globalCompositeOperation = 'source-over';
      sCtx.globalAlpha = 1;
      sCtx.clearRect(0, 0, TEX_SIZE, TEX_SIZE);

      if (session.linePreview) {
        const lp = session.linePreview;
        sCtx.save();
        if (session.isAtlas && lp.tileRect) {
          sCtx.beginPath();
          sCtx.rect(lp.tileRect.x, lp.tileRect.y, lp.tileRect.w, lp.tileRect.h);
          sCtx.clip();
        }
        this._drawShapeLine(sCtx, lp, state, session.isAtlas);
        sCtx.restore();
      }

      if (session.curveDraft) {
        const cd = session.curveDraft;
        sCtx.save();
        if (session.isAtlas && cd.tileRect) {
          sCtx.beginPath();
          sCtx.rect(cd.tileRect.x, cd.tileRect.y, cd.tileRect.w, cd.tileRect.h);
          sCtx.clip();
        }
        this._drawCurveStroke(sCtx, cd.startPx, cd.ctrlPx, cd.endPx, state);
        if (state.paintSymmetryX) {
          this._drawCurveStroke(
            sCtx,
            { x: this._mirrorPxX(cd.startPx.x, session.isAtlas), y: cd.startPx.y },
            { x: this._mirrorPxX(cd.ctrlPx.x, session.isAtlas), y: cd.ctrlPx.y },
            { x: this._mirrorPxX(cd.endPx.x, session.isAtlas), y: cd.endPx.y },
            state
          );
        }
        sCtx.restore();
      }

      if (session.polylineDraft.length > 0) {
        const pts = session.hoverPt ? [...session.polylineDraft, session.hoverPt] : session.polylineDraft;
        sCtx.save();
        if (session.isAtlas && session.polylineTileRect) {
          const r = session.polylineTileRect;
          sCtx.beginPath();
          sCtx.rect(r.x, r.y, r.w, r.h);
          sCtx.clip();
        }
        if (pts.length >= 2) {
          this._drawPolylineStroke(sCtx, pts, state);
          if (state.paintSymmetryX) {
            this._drawPolylineStroke(
              sCtx,
              pts.map((p) => ({ x: this._mirrorPxX(p.x, session.isAtlas), y: p.y })),
              state
            );
          }
        }
        sCtx.restore();
      }

      if (session.textPreview) {
        const tp = session.textPreview;
        sCtx.save();
        if (session.isAtlas && tp.tileRect) {
          sCtx.beginPath();
          sCtx.rect(tp.tileRect.x, tp.tileRect.y, tp.tileRect.w, tp.tileRect.h);
          sCtx.clip();
        }
        this._drawStyledText(sCtx, tp.px.x, tp.px.y, state);
        if (state.paintSymmetryX) {
          this._drawStyledText(sCtx, this._mirrorPxX(tp.px.x, session.isAtlas), tp.px.y, state);
        }
        sCtx.restore();
      }

      if (session.activeSticker) {
        const st = session.activeSticker;
        sCtx.save();
        if (session.isAtlas && st.tileRect) {
          sCtx.beginPath();
          sCtx.rect(st.tileRect.x, st.tileRect.y, st.tileRect.w, st.tileRect.h);
          sCtx.clip();
        }
        this._drawStickerOnCtx(sCtx, st.px, state, false);
        if (state.paintSymmetryX) {
          this._drawStickerOnCtx(sCtx, { x: this._mirrorPxX(st.px.x, session.isAtlas), y: st.px.y }, state, false);
        }
        sCtx.restore();
      }

      if (session.hasMask) {
        sCtx.save();
        sCtx.globalCompositeOperation = 'destination-in';
        sCtx.drawImage(session.maskCanvas, 0, 0);
        sCtx.restore();
      }

      dCtx.drawImage(session.strokeCanvas, 0, 0);
    }

    // 3. Subtle dimming of unselected region when Zeichenbereich mask is active
    if (session.hasMask) {
      const oCtx = session.overlayCanvas.getContext('2d');
      oCtx.globalCompositeOperation = 'source-over';
      oCtx.clearRect(0, 0, TEX_SIZE, TEX_SIZE);
      oCtx.fillStyle = 'rgba(8, 12, 22, 0.42)';
      oCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
      oCtx.globalCompositeOperation = 'destination-out';
      oCtx.drawImage(session.maskCanvas, 0, 0);
      oCtx.globalCompositeOperation = 'source-over';

      dCtx.drawImage(session.overlayCanvas, 0, 0);

      // Crisp outline around selected region(s)
      for (const contour of session.maskContours) {
        if (contour.length < 3) continue;
        dCtx.save();
        dCtx.beginPath();
        dCtx.moveTo(contour[0].x, contour[0].y);
        for (let i = 1; i < contour.length; i++) {
          dCtx.lineTo(contour[i].x, contour[i].y);
        }
        dCtx.closePath();
        dCtx.strokeStyle = 'rgba(0, 0, 0, 0.72)';
        dCtx.lineWidth = 5;
        dCtx.stroke();
        dCtx.strokeStyle = '#38bdf8';
        dCtx.lineWidth = 2.5;
        dCtx.setLineDash([10, 6]);
        dCtx.stroke();
        dCtx.restore();
      }
    }

    // 4. Unclipped UI guides (sticker frame, curve handle, polyline dots, selection drafts)
    if (session.activeSticker) {
      this._drawStickerFrameOnCtx(dCtx, session.activeSticker.px, state);
    }

    if (session.curveDraft) {
      const { startPx, ctrlPx, endPx } = session.curveDraft;
      dCtx.save();
      dCtx.strokeStyle = 'rgba(56, 189, 248, 0.75)';
      dCtx.lineWidth = 2;
      dCtx.setLineDash([6, 4]);
      dCtx.beginPath();
      dCtx.moveTo(startPx.x, startPx.y);
      dCtx.lineTo(ctrlPx.x, ctrlPx.y);
      dCtx.lineTo(endPx.x, endPx.y);
      dCtx.stroke();
      dCtx.setLineDash([]);
      for (const [pt, col] of [
        [startPx, '#38bdf8'],
        [endPx, '#38bdf8'],
        [ctrlPx, '#e5a93c']
      ]) {
        dCtx.beginPath();
        dCtx.arc(pt.x, pt.y, 6.5, 0, Math.PI * 2);
        dCtx.fillStyle = col;
        dCtx.fill();
        dCtx.strokeStyle = '#0b0c10';
        dCtx.lineWidth = 2;
        dCtx.stroke();
      }
      dCtx.restore();
    }

    if (session.polylineDraft.length > 0) {
      dCtx.save();
      for (const pt of session.polylineDraft) {
        dCtx.beginPath();
        dCtx.arc(pt.x, pt.y, 5.5, 0, Math.PI * 2);
        dCtx.fillStyle = '#e5a93c';
        dCtx.fill();
        dCtx.strokeStyle = '#0b0c10';
        dCtx.lineWidth = 2;
        dCtx.stroke();
      }
      dCtx.restore();
    }

    // Selection Lasso Draft
    if (session.lassoDraft.length >= 2) {
      const pts = session.lassoDraft;
      dCtx.save();
      dCtx.beginPath();
      dCtx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) dCtx.lineTo(pts[i].x, pts[i].y);
      dCtx.closePath();
      dCtx.fillStyle = 'rgba(56, 189, 248, 0.16)';
      dCtx.fill();
      dCtx.strokeStyle = 'rgba(0, 0, 0, 0.75)';
      dCtx.lineWidth = 5;
      dCtx.stroke();
      dCtx.strokeStyle = '#38bdf8';
      dCtx.lineWidth = 2.6;
      dCtx.setLineDash([8, 5]);
      dCtx.stroke();
      dCtx.restore();
    }

    // Selection Polygon Points Draft
    if (session.polygonDraft.length >= 1) {
      const pts = session.polygonDraft;
      dCtx.save();
      dCtx.beginPath();
      dCtx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) dCtx.lineTo(pts[i].x, pts[i].y);
      if (session.hoverPt) dCtx.lineTo(session.hoverPt.x, session.hoverPt.y);

      if (pts.length >= 2) {
        dCtx.fillStyle = 'rgba(56, 189, 248, 0.14)';
        dCtx.fill();
      }
      dCtx.strokeStyle = 'rgba(0, 0, 0, 0.8)';
      dCtx.lineWidth = 5;
      dCtx.stroke();
      dCtx.strokeStyle = '#38bdf8';
      dCtx.lineWidth = 2.6;
      dCtx.setLineDash([8, 5]);
      dCtx.stroke();
      dCtx.setLineDash([]);

      for (let i = 0; i < pts.length; i++) {
        const pt = pts[i];
        dCtx.beginPath();
        dCtx.arc(pt.x, pt.y, i === 0 ? 8 : 6, 0, Math.PI * 2);
        dCtx.fillStyle = i === 0 && pts.length >= 3 ? '#4ade80' : '#e5a93c';
        dCtx.fill();
        dCtx.strokeStyle = '#0b0c10';
        dCtx.lineWidth = 2.2;
        dCtx.stroke();
      }
      dCtx.restore();
    }

    this._refreshTextureVisuals(session);
  }

  // --- UNDO / REDO ---
  _pushPaintUndo(session) {
    const ctx = session.paintCanvas.getContext('2d');
    const snap = ctx.getImageData(0, 0, TEX_SIZE, TEX_SIZE);
    session.undoStack.push(snap);
    if (session.undoStack.length > MAX_PAINT_UNDO) session.undoStack.shift();
    session.redoStack = [];
  }

  undoPaint() {
    const state = store.getState();
    const win = state.getActiveWindow();
    if (!win || win.kind !== 'paint') return;
    const session = this._getOrCreateSession(win);
    if (session.undoStack.length === 0) {
      state.showToast('Kein Pinselstrich zum Rückgängigmachen', 'muted');
      return;
    }
    const ctx = session.paintCanvas.getContext('2d');
    session.redoStack.push(ctx.getImageData(0, 0, TEX_SIZE, TEX_SIZE));
    const prev = session.undoStack.pop();
    ctx.putImageData(prev, 0, 0);
    this._syncTextureAndStore(win, session);
    state.showToast('Pinselstrich rückgängig', 'info');
  }

  redoPaint() {
    const state = store.getState();
    const win = state.getActiveWindow();
    if (!win || win.kind !== 'paint') return;
    const session = this._getOrCreateSession(win);
    if (session.redoStack.length === 0) return;
    const ctx = session.paintCanvas.getContext('2d');
    session.undoStack.push(ctx.getImageData(0, 0, TEX_SIZE, TEX_SIZE));
    const next = session.redoStack.pop();
    ctx.putImageData(next, 0, 0);
    this._syncTextureAndStore(win, session);
  }

  // --- FREEHAND TOOLS (Brush, Stift/Ink, Airbrush, Eraser) ---
  _dabStroke(session, uvA, uvB, state, tileRect) {
    const a = this._uvToPx(uvA);
    const b = this._uvToPx(uvB);
    const wrapSeamless = Boolean(session.isBubble && !session.isAtlas);

    // Shortest wrapped path when dragging across a 2x2 tile boundary
    if (wrapSeamless) {
      if (b.x - a.x > TEX_SIZE * 0.5) b.x -= TEX_SIZE;
      else if (b.x - a.x < -TEX_SIZE * 0.5) b.x += TEX_SIZE;
      if (b.y - a.y > TEX_SIZE * 0.5) b.y -= TEX_SIZE;
      else if (b.y - a.y < -TEX_SIZE * 0.5) b.y += TEX_SIZE;
    }

    const size = Math.max(2, Number(state.paintSize) || 18);
    const pad = size + 6;
    const minX = Math.min(a.x, b.x);
    const maxX = Math.max(a.x, b.x);
    const minY = Math.min(a.y, b.y);
    const maxY = Math.max(a.y, b.y);

    const xOffsets = [0];
    const yOffsets = [0];
    if (wrapSeamless) {
      if (minX < pad) xOffsets.push(TEX_SIZE);
      if (maxX > TEX_SIZE - pad) xOffsets.push(-TEX_SIZE);
      if (minY < pad) yOffsets.push(TEX_SIZE);
      if (maxY > TEX_SIZE - pad) yOffsets.push(-TEX_SIZE);
    }

    if (state.paintTool === 'eraser') {
      const sCtx = session.strokeCanvas.getContext('2d');
      sCtx.globalCompositeOperation = 'source-over';
      sCtx.globalAlpha = 1;
      sCtx.clearRect(0, 0, TEX_SIZE, TEX_SIZE);

      const opacity = Math.max(0.05, Math.min(1, Number(state.paintOpacity) || 1));
      const rad = size * 0.5;

      const stampEraseMask = (x1, y1, x2, y2) => {
        const dist = Math.hypot(x2 - x1, y2 - y1);
        const steps = Math.max(1, Math.ceil(dist / Math.max(1, size * 0.25)));
        sCtx.fillStyle = `rgba(255,255,255,${opacity})`;
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const cx = x1 + (x2 - x1) * t;
          const cy = y1 + (y2 - y1) * t;
          sCtx.beginPath();
          sCtx.arc(cx, cy, rad, 0, Math.PI * 2);
          sCtx.fill();
        }
      };

      sCtx.save();
      if (session.isAtlas && tileRect) {
        sCtx.beginPath();
        sCtx.rect(tileRect.x, tileRect.y, tileRect.w, tileRect.h);
        sCtx.clip();
      }
      for (const ox of xOffsets) {
        for (const oy of yOffsets) {
          stampEraseMask(a.x + ox, a.y + oy, b.x + ox, b.y + oy);
        }
      }
      if (state.paintSymmetryX) {
        stampEraseMask(this._mirrorPxX(a.x, session.isAtlas), a.y, this._mirrorPxX(b.x, session.isAtlas), b.y);
      }
      sCtx.restore();

      if (session.hasMask) {
        sCtx.save();
        sCtx.globalCompositeOperation = 'destination-in';
        sCtx.drawImage(session.maskCanvas, 0, 0);
        sCtx.restore();
      }

      // Fill masked eraser region with baseCanvas pixels
      sCtx.save();
      sCtx.globalCompositeOperation = 'source-in';
      sCtx.drawImage(session.baseCanvas, 0, 0);
      sCtx.restore();

      const pCtx = session.paintCanvas.getContext('2d');
      pCtx.drawImage(session.strokeCanvas, 0, 0);
      return;
    }

    this._renderMaskedToPaintCanvas(session, tileRect, (ctx) => {
      for (const ox of xOffsets) {
        for (const oy of yOffsets) {
          this._drawSegment(ctx, a.x + ox, a.y + oy, b.x + ox, b.y + oy, state);
        }
      }
      if (state.paintSymmetryX) {
        const mx1 = this._mirrorPxX(a.x, session.isAtlas);
        const mx2 = this._mirrorPxX(b.x, session.isAtlas);
        this._drawSegment(ctx, mx1, a.y, mx2, b.y, state);
      }
    });
  }

  _drawSegment(ctx, x1, y1, x2, y2, state) {
    const tool = state.paintTool;
    const size = Math.max(2, Number(state.paintSize) || 18);
    const opacity = Math.max(0.05, Math.min(1, Number(state.paintOpacity) || 1));
    const hardness = Math.max(0.1, Math.min(1, Number(state.paintHardness) || 0.85));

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
      const grad = ctx.createRadialGradient(
        cx,
        cy,
        rad * (tool === 'airbrush' ? 0.05 : hardness * 0.65),
        cx,
        cy,
        rad
      );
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

  // --- EXTENDED LINE & SHAPE DRAWING ---
  _commitShapeLine(session, lp, state) {
    this._renderMaskedToPaintCanvas(session, lp.tileRect, (ctx) => {
      this._drawShapeLine(ctx, lp, state, session.isAtlas);
    });
  }

  _drawShapeLine(ctx, lp, state, isAtlas) {
    const drawOne = (s, e) => {
      const size = Math.max(2, Number(state.paintSize) || 18);
      const lw = Math.max(2, size * 0.65);
      const opacity = Math.max(0.05, Math.min(1, Number(state.paintOpacity) || 1));

      let ex = e.x;
      let ey = e.y;
      if (lp.shift) {
        const dx = ex - s.x;
        const dy = ey - s.y;
        if (lp.mode === 'rect' || lp.mode === 'circle') {
          const m = Math.max(Math.abs(dx), Math.abs(dy));
          ex = s.x + Math.sign(dx || 1) * m;
          ey = s.y + Math.sign(dy || 1) * m;
        } else {
          // 45 deg angle snap
          const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
          const len = Math.hypot(dx, dy);
          ex = s.x + Math.cos(ang) * len;
          ey = s.y + Math.sin(ang) * len;
        }
      }

      ctx.save();
      ctx.strokeStyle = state.paintColor;
      ctx.fillStyle = state.paintColor;
      ctx.globalAlpha = opacity;
      ctx.lineWidth = lw;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (lp.mode === 'dashed') {
        ctx.setLineDash([Math.max(10, lw * 2.1), Math.max(8, lw * 1.4)]);
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(ex, ey);
        ctx.stroke();
      } else if (lp.mode === 'arrow') {
        const dx = ex - s.x;
        const dy = ey - s.y;
        const len = Math.hypot(dx, dy);
        const headLen = Math.max(14, lw * 2.8);
        const angle = Math.atan2(dy, dx);
        const shaftEndX = len > headLen * 0.8 ? ex - Math.cos(angle) * (headLen * 0.65) : s.x;
        const shaftEndY = len > headLen * 0.8 ? ey - Math.sin(angle) * (headLen * 0.65) : s.y;

        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(shaftEndX, shaftEndY);
        ctx.stroke();

        if (len >= 4) {
          ctx.beginPath();
          ctx.moveTo(ex, ey);
          ctx.lineTo(
            ex - headLen * Math.cos(angle - Math.PI / 6),
            ey - headLen * Math.sin(angle - Math.PI / 6)
          );
          ctx.lineTo(
            ex - headLen * Math.cos(angle + Math.PI / 6),
            ey - headLen * Math.sin(angle + Math.PI / 6)
          );
          ctx.closePath();
          ctx.fill();
        }
      } else if (lp.mode === 'rect') {
        const rx = Math.min(s.x, ex);
        const ry = Math.min(s.y, ey);
        const rw = Math.abs(ex - s.x);
        const rh = Math.abs(ey - s.y);
        ctx.strokeRect(rx, ry, rw, rh);
      } else if (lp.mode === 'circle') {
        const cx = (s.x + ex) * 0.5;
        const cy = (s.y + ey) * 0.5;
        const rx = Math.max(1, Math.abs(ex - s.x) * 0.5);
        const ry = Math.max(1, Math.abs(ey - s.y) * 0.5);
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        // Default straight line
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(ex, ey);
        ctx.stroke();
      }
      ctx.restore();
    };

    drawOne(lp.startPx, lp.endPx);
    if (state.paintSymmetryX) {
      drawOne(
        { x: this._mirrorPxX(lp.startPx.x, isAtlas), y: lp.startPx.y },
        { x: this._mirrorPxX(lp.endPx.x, isAtlas), y: lp.endPx.y }
      );
    }
  }

  _drawCurveStroke(ctx, startPx, ctrlPx, endPx, state) {
    const size = Math.max(2, Number(state.paintSize) || 18);
    ctx.save();
    ctx.strokeStyle = state.paintColor;
    ctx.globalAlpha = Math.max(0.05, Math.min(1, Number(state.paintOpacity) || 1));
    ctx.lineWidth = Math.max(2, size * 0.65);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(startPx.x, startPx.y);
    ctx.quadraticCurveTo(ctrlPx.x, ctrlPx.y, endPx.x, endPx.y);
    ctx.stroke();
    ctx.restore();
  }

  _drawPolylineStroke(ctx, pts, state) {
    if (pts.length < 2) return;
    const size = Math.max(2, Number(state.paintSize) || 18);
    ctx.save();
    ctx.strokeStyle = state.paintColor;
    ctx.globalAlpha = Math.max(0.05, Math.min(1, Number(state.paintOpacity) || 1));
    ctx.lineWidth = Math.max(2, size * 0.65);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.stroke();
    ctx.restore();
  }

  // --- TEXT TOOL ---
  _drawStyledText(ctx, px, py, state) {
    const rawText = String(state.paintText || '').trim();
    if (!rawText) return;

    const fontPx = Math.max(14, Math.round((Number(state.paintSize) || 22) * 2.2));
    const fontFamily = FONT_FAMILIES[state.paintTextFont] || FONT_FAMILIES.sans;
    const weight = state.paintTextBold ? '800' : '500';
    const style = state.paintTextItalic ? 'italic' : 'normal';
    const angleRad = ((Number(state.paintTextAngle) || 0) * Math.PI) / 180;
    const opacity = Math.max(0.05, Math.min(1, Number(state.paintOpacity) || 1));

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(angleRad);
    ctx.globalAlpha = opacity;
    ctx.font = `${style} ${weight} ${fontPx}px ${fontFamily}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const lines = rawText.split(/\r?\n/);
    const lineHeight = fontPx * 1.15;
    const startY = -((lines.length - 1) * lineHeight) * 0.5;

    for (let i = 0; i < lines.length; i++) {
      const ly = startY + i * lineHeight;
      if (state.paintTextStroke && Number(state.paintTextStrokeWidth) > 0) {
        ctx.strokeStyle = state.paintTextStrokeColor || '#0b0c10';
        ctx.lineWidth = Math.max(1, Number(state.paintTextStrokeWidth) * 2);
        ctx.lineJoin = 'round';
        ctx.miterLimit = 2;
        ctx.strokeText(lines[i], 0, ly);
      }
      ctx.fillStyle = state.paintColor;
      ctx.fillText(lines[i], 0, ly);
    }
    ctx.restore();
  }

  _commitTextAtPx(session, px, tileRect, state) {
    this._renderMaskedToPaintCanvas(session, tileRect, (ctx) => {
      this._drawStyledText(ctx, px.x, px.y, state);
      if (state.paintSymmetryX) {
        this._drawStyledText(ctx, this._mirrorPxX(px.x, session.isAtlas), px.y, state);
      }
    });
  }

  // --- STAMP TOOL ---
  _drawStampAtUv(session, uv, state) {
    const p = this._uvToPx(uv);
    const tileRect = this._getAtlasTileRect(p.x, p.y, session.isAtlas);
    const size = Math.max(10, Number(state.paintSize) * 1.8);
    const shape = state.paintStampShape || 'star';

    const stampAt = (ctx, cx, cy) => {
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
        // Stern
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

    this._renderMaskedToPaintCanvas(session, tileRect, (ctx) => {
      stampAt(ctx, p.x, p.y);
      if (state.paintSymmetryX) {
        stampAt(ctx, this._mirrorPxX(p.x, session.isAtlas), p.y);
      }
    });
  }

  // --- FLOOD FILL WITH TOLERANCE & MASK ---
  _fillAtUv(session, uv, state) {
    const p = this._uvToPx(uv);
    const sx = Math.min(TEX_SIZE - 1, Math.max(0, Math.floor(p.x)));
    const sy = Math.min(TEX_SIZE - 1, Math.max(0, Math.floor(p.y)));
    const tile = this._getAtlasTileRect(sx, sy, session.isAtlas);

    const minX = Math.max(0, Math.floor(tile.x));
    const minY = Math.max(0, Math.floor(tile.y));
    const maxX = Math.min(TEX_SIZE - 1, Math.floor(tile.x + tile.w) - 1);
    const maxY = Math.min(TEX_SIZE - 1, Math.floor(tile.y + tile.h) - 1);

    const ctx = session.paintCanvas.getContext('2d');
    const imgData = ctx.getImageData(0, 0, TEX_SIZE, TEX_SIZE);
    const data = imgData.data;

    let maskData = null;
    if (session.hasMask) {
      maskData = session.maskCanvas.getContext('2d').getImageData(0, 0, TEX_SIZE, TEX_SIZE).data;
    }

    const startIdx = (sy * TEX_SIZE + sx) * 4;
    if (maskData && maskData[startIdx + 3] < 64) return;

    const tr = data[startIdx];
    const tg = data[startIdx + 1];
    const tb = data[startIdx + 2];

    const [fr, fg, fb] = hexToRgb(state.paintColor);
    const opacity = Math.max(0.05, Math.min(1, Number(state.paintOpacity) || 1));
    const invOp = 1 - opacity;

    const tolVal = Math.max(0, Math.min(100, Number(state.paintFillTolerance ?? 28)));
    const maxDistSq = tolVal === 0 ? 0 : Math.pow((tolVal / 100) * 442, 2);

    const visited = new Uint8Array(TEX_SIZE * TEX_SIZE);
    const stack = new Int32Array(TEX_SIZE * TEX_SIZE);
    let sp = 0;

    const matches = (x, y) => {
      const pIdx = y * TEX_SIZE + x;
      if (visited[pIdx]) return false;
      const off = pIdx * 4;
      if (maskData && maskData[off + 3] < 64) return false;
      const dr = data[off] - tr;
      const dg = data[off + 1] - tg;
      const db = data[off + 2] - tb;
      return dr * dr + dg * dg + db * db <= maxDistSq;
    };

    const startPos = sy * TEX_SIZE + sx;
    visited[startPos] = 1;
    stack[sp++] = startPos;

    while (sp > 0) {
      const pos = stack[--sp];
      const cx = pos % TEX_SIZE;
      const cy = (pos - cx) / TEX_SIZE;

      // Expand left & right on scanline
      let lx = cx;
      while (lx > minX && matches(lx - 1, cy)) {
        lx--;
        visited[cy * TEX_SIZE + lx] = 1;
      }
      let rx = cx;
      while (rx < maxX && matches(rx + 1, cy)) {
        rx++;
        visited[cy * TEX_SIZE + rx] = 1;
      }

      // Paint scanline and seed rows above & below
      let spanUp = false;
      let spanDown = false;
      for (let x = lx; x <= rx; x++) {
        const off = (cy * TEX_SIZE + x) * 4;
        data[off] = Math.round(data[off] * invOp + fr * opacity);
        data[off + 1] = Math.round(data[off + 1] * invOp + fg * opacity);
        data[off + 2] = Math.round(data[off + 2] * invOp + fb * opacity);
        data[off + 3] = 255;

        if (cy > minY) {
          const mUp = matches(x, cy - 1);
          if (!spanUp && mUp) {
            const upPos = (cy - 1) * TEX_SIZE + x;
            visited[upPos] = 1;
            stack[sp++] = upPos;
            spanUp = true;
          } else if (spanUp && !mUp) {
            spanUp = false;
          }
        }
        if (cy < maxY) {
          const mDown = matches(x, cy + 1);
          if (!spanDown && mDown) {
            const dnPos = (cy + 1) * TEX_SIZE + x;
            visited[dnPos] = 1;
            stack[sp++] = dnPos;
            spanDown = true;
          } else if (spanDown && !mDown) {
            spanDown = false;
          }
        }
      }
    }

    ctx.putImageData(imgData, 0, 0);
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
    const state = store.getState();
    const win = state.getActiveWindow();
    if (!win || win.kind !== 'paint') return;
    const preset = getPresetTextureById(presetId);
    if (!preset) return;

    const session = this._getOrCreateSession(win);
    this._pushPaintUndo(session);

    if (session.hasMask) {
      this._renderMaskedToPaintCanvas(session, null, (ctx) => {
        drawTextureOntoPaintCanvas(ctx, preset.canvas, TEX_SIZE, session.isAtlas);
      });
    } else {
      const pCtx = session.paintCanvas.getContext('2d');
      const bCtx = session.baseCanvas.getContext('2d');
      drawTextureOntoPaintCanvas(pCtx, preset.canvas, TEX_SIZE, session.isAtlas);
      drawTextureOntoPaintCanvas(bCtx, preset.canvas, TEX_SIZE, session.isAtlas);
    }

    this._syncTextureAndStore(win, session, presetId);
    state.showToast(
      session.hasMask ? `Textur "${preset.name}" im Zeichenbereich angewendet` : `Textur "${preset.name}" angewendet`,
      'success'
    );
  }

  applyCustomTextureDataUrl(dataUrl, label = 'Eigene Textur') {
    const state = store.getState();
    const win = state.getActiveWindow();
    if (!win || win.kind !== 'paint' || !dataUrl) return;
    const session = this._getOrCreateSession(win);

    const img = new Image();
    img.onload = () => {
      this._pushPaintUndo(session);
      if (session.hasMask) {
        this._renderMaskedToPaintCanvas(session, null, (ctx) => {
          drawTextureOntoPaintCanvas(ctx, img, TEX_SIZE, session.isAtlas);
        });
      } else {
        const pCtx = session.paintCanvas.getContext('2d');
        const bCtx = session.baseCanvas.getContext('2d');
        drawTextureOntoPaintCanvas(pCtx, img, TEX_SIZE, session.isAtlas);
        drawTextureOntoPaintCanvas(bCtx, img, TEX_SIZE, session.isAtlas);
      }
      this._syncTextureAndStore(win, session, null);
      store.getState().showToast(`Vorlage "${label}" auf Objekt gelegt`, 'success');
    };
    img.src = dataUrl;
  }

  clearPaintToBase() {
    const state = store.getState();
    const win = state.getActiveWindow();
    if (!win || win.kind !== 'paint') return;
    const session = this._getOrCreateSession(win);
    this._pushPaintUndo(session);

    const obj = state.getObjectForPaintWindow(win);
    const fillCol = win.paintTarget === 'bubble' ? '#e6ecf5' : (obj?.material?.color || '#d9dde6');

    const pCtx = session.paintCanvas.getContext('2d');
    const bCtx = session.baseCanvas.getContext('2d');
    pCtx.fillStyle = fillCol;
    pCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    bCtx.fillStyle = fillCol;
    bCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

    this._composeDisplayCanvas(session, state);
    if (session.isMultiPart && obj?.params?.assetId) {
      updateAssetPartTexture(obj.params.assetId, session.activePartIndex, null);
      state.bumpAssetRevision();
    } else {
      state.applyPaintedTextureToTarget(win.id, null, null);
    }
    state.showToast('Textur zurückgesetzt', 'info');
  }

  getTextureDataUrl() {
    const win = store.getState().getActiveWindow();
    if (!win || win.kind !== 'paint') return null;
    const session = this._getOrCreateSession(win);
    if (session.pendingAiLayer) {
      const tmp = makeOffscreenCanvas(TEX_SIZE);
      const tCtx = tmp.getContext('2d');
      tCtx.drawImage(session.paintCanvas, 0, 0);
      this._drawPendingAiLayerToCtx(tCtx, session.pendingAiLayer, session);
      return tmp.toDataURL('image/png');
    }
    return session.paintCanvas.toDataURL('image/png');
  }

  getActivePartInfo() {
    const win = store.getState().getActiveWindow();
    if (!win || win.kind !== 'paint') return { isMultiPart: false, activePartIndex: 0, parts: [] };
    const session = this.sessions.get(win.id);
    if (!session || !session.isMultiPart) return { isMultiPart: false, activePartIndex: 0, parts: [] };
    return {
      isMultiPart: true,
      activePartIndex: session.activePartIndex,
      parts: session.partMetaList || []
    };
  }

  setActivePartIndex(partIdx) {
    const state = store.getState();
    const win = state.getActiveWindow();
    if (!win || win.kind !== 'paint') return;
    const session = this._getOrCreateSession(win);
    if (!session.isMultiPart) return;
    const nextIdx = Math.max(0, Math.min(session.partMetaList.length - 1, Number(partIdx) || 0));
    if (nextIdx === session.activePartIndex) return;

    session.activePartIndex = nextIdx;
    session.undoStack = [];
    session.redoStack = [];
    session.initialized = false;
    session.hasMask = false;
    session.maskContours = [];
    session.lassoDraft = [];
    session.polygonDraft = [];
    session.activeSticker = null;
    session.curveDraft = null;
    session.polylineDraft = [];

    this.currentTargetSig = '';
    this._rebuildSceneTarget(win, state);
    const partLabel = session.partMetaList[nextIdx]?.name || `Teil ${nextIdx + 1}`;
    state.showToast(`Material gewählt: ${partLabel}`, 'info');
    state.bumpAssetRevision();
  }

  importImageFileToCanvas(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        const cleanName = (file.name || 'Textur').replace(/\.[^.]+$/, '');
        this.applyCustomTextureDataUrl(reader.result, cleanName);
      }
    };
    reader.onerror = () => {
      store.getState().showToast('Bild konnte nicht gelesen werden', 'error');
    };
    reader.readAsDataURL(file);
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
    pCtx.drawImage(session.displayCanvas, 0, 0, this._previewCanvasEl.width, this._previewCanvasEl.height);
  }

  _syncTextureAndStore(win, session, presetId = null) {
    const state = store.getState();
    this._composeDisplayCanvas(session, state);
    const dataUrl = session.paintCanvas.toDataURL('image/png');
    const obj = state.getObjectForPaintWindow(win);
    if (session.isMultiPart && obj?.params?.assetId) {
      updateAssetPartTexture(obj.params.assetId, session.activePartIndex, dataUrl);
      state.bumpAssetRevision();
    } else {
      state.applyPaintedTextureToTarget(win.id, dataUrl, presetId);
    }
  }

  _loadSessionInitialPixels(session, win, obj, activePart = null) {
    const pCtx = session.paintCanvas.getContext('2d');
    const bCtx = session.baseCanvas.getContext('2d');

    const baseCol =
      win.paintTarget === 'bubble'
        ? '#e8eef7'
        : activePart
          ? activePart.color || '#ffffff'
          : obj?.material?.color || '#d9dde6';

    bCtx.clearRect(0, 0, TEX_SIZE, TEX_SIZE);
    pCtx.clearRect(0, 0, TEX_SIZE, TEX_SIZE);
    bCtx.fillStyle = baseCol;
    bCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);
    pCtx.fillStyle = baseCol;
    pCtx.fillRect(0, 0, TEX_SIZE, TEX_SIZE);

    const existingUrl =
      win.paintTarget === 'bubble'
        ? win.bubbleTextureDataUrl
        : activePart
          ? activePart.mapDataUrl
          : obj?.textureDataUrl;

    if (existingUrl) {
      const img = new Image();
      img.onload = () => {
        if (activePart && (activePart.transparent || (activePart.alphaTest || 0) > 0.01)) {
          pCtx.clearRect(0, 0, TEX_SIZE, TEX_SIZE);
          bCtx.clearRect(0, 0, TEX_SIZE, TEX_SIZE);
        }
        pCtx.drawImage(img, 0, 0, TEX_SIZE, TEX_SIZE);
        bCtx.drawImage(img, 0, 0, TEX_SIZE, TEX_SIZE);
        this._composeDisplayCanvas(session, store.getState());
      };
      img.src = existingUrl;
    } else if (!activePart && obj?.type === 'imported' && obj.params?.useOriginalMaterials !== false) {
      const asset = getAsset(obj.params?.assetId);
      const firstMap = asset?.parts?.find((p) => p.mapDataUrl)?.mapDataUrl;
      if (firstMap) {
        const img = new Image();
        img.onload = () => {
          pCtx.drawImage(img, 0, 0, TEX_SIZE, TEX_SIZE);
          bCtx.drawImage(img, 0, 0, TEX_SIZE, TEX_SIZE);
          this._composeDisplayCanvas(session, store.getState());
        };
        img.src = firstMap;
      }
    }
    session.initialized = true;
    this._composeDisplayCanvas(session, store.getState());
  }

  _rebuildSceneTarget(win, state) {
    for (const m of this.displayMeshes) {
      this.targetGroup.remove(m);
      m.geometry?.dispose();
      m.material?.dispose();
    }
    this.displayMeshes = [];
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

    if (this._tileGuideLines) {
      this.targetGroup.remove(this._tileGuideLines);
      this._tileGuideLines.geometry?.dispose();
      this._tileGuideLines.material?.dispose();
      this._tileGuideLines = null;
    }

    const session = this._getOrCreateSession(win);
    const obj = state.getObjectForPaintWindow(win);

    let surfaceGeo = null;
    let accentGeo = null;
    let importedParts = null;
    let celSteps = 3;
    let shadowStrength = 0.55;
    let shadeOpts = { celEnabled: true, celSmoothness: 0, celContrast: 0.9, roughness: 0.82 };
    let outlineThickness = 0.025;
    let outlineColor = '#0b0c10';
    let outlineEnabled = true;
    let bubbleShapeChanged = false;
    let bubbleShape = 'sphere';
    let bubbleTile2x2 = false;

    if (win.paintTarget === 'bubble') {
      bubbleShape = ['sphere', 'cube', 'plane'].includes(win.bubblePreviewShape)
        ? win.bubblePreviewShape
        : 'sphere';
      bubbleTile2x2 = bubbleShape === 'plane' && Boolean(win.bubbleTilePreview);
      bubbleShapeChanged = this.currentWinId === win.id && session.bubbleShape !== bubbleShape;

      session.isBubble = true;
      session.bubbleShape = bubbleShape;
      session.bubbleTilePreview = bubbleTile2x2;

      if (bubbleShape === 'cube') {
        surfaceGeo = new THREE.BoxGeometry(2.35, 2.35, 2.35);
        surfaceGeo.translate(0, 1.5, 0);
        outlineThickness = 0.022;
      } else if (bubbleShape === 'plane') {
        surfaceGeo = new THREE.PlaneGeometry(3.25, 3.25, 1, 1);
        surfaceGeo.translate(0, 1.65, 0);
        if (bubbleTile2x2) {
          const uvAttr = surfaceGeo.attributes.uv;
          for (let i = 0; i < uvAttr.count; i++) {
            uvAttr.setXY(i, uvAttr.getX(i) * 2, uvAttr.getY(i) * 2);
          }
          uvAttr.needsUpdate = true;
        }
        outlineEnabled = false;
        shadeOpts = { celEnabled: false, celSmoothness: 1, celContrast: 0.5, roughness: 1.0, doubleSide: true };
      } else {
        surfaceGeo = new THREE.SphereGeometry(1.55, 64, 48);
        surfaceGeo.translate(0, 1.65, 0);
      }
      session.isAtlas = false;
      session.isMultiPart = false;
      session.partMetaList = [];
    } else if (obj) {
      session.isBubble = false;
      const built = buildObjectGeometries(obj);
      surfaceGeo = built.primaryGeo;
      accentGeo = built.accentGeo;
      importedParts = built.importedParts || null;
      session.isAtlas = built.uvMode === 'atlas';
      celSteps = obj.material?.celSteps ?? 3;
      shadowStrength = obj.material?.shadowStrength ?? 0.55;
      shadeOpts = {
        celEnabled: obj.material?.celEnabled !== false,
        celSmoothness: obj.material?.celSmoothness ?? 0,
        celContrast: obj.material?.celContrast ?? 0.9,
        roughness: obj.material?.roughness ?? 0.82
      };
      outlineThickness = Number(obj.outline?.thickness ?? 0.028);
      outlineColor = obj.outline?.color || '#0b0c10';
      outlineEnabled = obj.outline?.enabled !== false;
    } else {
      session.isBubble = false;
      surfaceGeo = new THREE.BoxGeometry(1.5, 1.5, 1.5);
      surfaceGeo.translate(0, 0.75, 0);
      session.isAtlas = false;
      session.isMultiPart = false;
      session.partMetaList = [];
    }

    const useMultiPart =
      win.paintTarget !== 'bubble' &&
      obj &&
      (obj.type === 'imported' || obj.type === 'custom_mesh') &&
      importedParts &&
      importedParts.length > 1 &&
      obj.params?.useOriginalMaterials !== false &&
      !obj.textureDataUrl;

    const maxAniso = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());

    if (useMultiPart) {
      session.isMultiPart = true;
      session.partMetaList = importedParts.map((p, idx) => ({
        index: idx,
        name: p.name || `Material ${idx + 1}`,
        color: p.color || '#ffffff',
        hasMap: Boolean(p.mapDataUrl)
      }));
      if (session.activePartIndex >= importedParts.length) {
        session.activePartIndex = 0;
      }
      const activePart = importedParts[session.activePartIndex];
      if (!session.initialized) {
        this._loadSessionInitialPixels(session, win, obj, activePart);
      }

      this.canvasTexture = new THREE.CanvasTexture(session.displayCanvas);
      this.canvasTexture.colorSpace = THREE.SRGBColorSpace;
      this.canvasTexture.wrapS = THREE.RepeatWrapping;
      this.canvasTexture.wrapT = THREE.RepeatWrapping;
      this.canvasTexture.flipY = true;
      this.canvasTexture.anisotropy = maxAniso;
      this._composeDisplayCanvas(session, state);

      const solidGeos = [];
      const bounds = new THREE.Box3();

      for (let i = 0; i < importedParts.length; i++) {
        const part = importedParts[i];
        if (!part.geo) continue;
        const geo = part.geo.clone();
        geo.computeBoundingBox();
        if (geo.boundingBox) bounds.union(geo.boundingBox);

        const isOverlay = Boolean(part.isOverlay || part.transparent || (part.alphaTest || 0) > 0.01);
        if (!isOverlay) solidGeos.push(geo);

        const isActive = i === session.activePartIndex;
        const tex = isActive
          ? this.canvasTexture
          : part.mapDataUrl
            ? getTextureFromDataUrl(part.mapDataUrl, { repeat: true, anisotropy: maxAniso })
            : null;
        const partColor = isActive
          ? '#ffffff'
          : part.mapDataUrl
            ? (part.tintWithColor ? (part.color || '#ffffff') : '#ffffff')
            : (part.color || '#ffffff');

        const mat = createAnimeToonMaterial(partColor, celSteps, shadowStrength, tex, {
          ...shadeOpts,
          transparent: Boolean(part.transparent || (part.opacity ?? 1) < 0.99),
          opacity: part.opacity ?? 1,
          alphaTest: part.alphaTest || 0,
          doubleSide: Boolean(part.doubleSide),
          emissive: part.emissive || null,
          tintWithColor: !isActive && Boolean(part.tintWithColor)
        });
        const mesh = new THREE.Mesh(geo, mat);
        if (isOverlay) mesh.renderOrder = 2;
        this.targetGroup.add(mesh);
        this.displayMeshes.push(mesh);
        if (isActive) {
          this.paintMeshes.push(mesh);
        }
      }

      if (surfaceGeo) surfaceGeo.dispose();
      if (accentGeo) accentGeo.dispose();

      if (outlineEnabled && outlineThickness > 0.0005 && solidGeos.length > 0) {
        const mergedSolid = mergeParts(solidGeos);
        if (mergedSolid) {
          const hull = createInvertedHullGeometry(mergedSolid, outlineThickness);
          mergedSolid.dispose();
          const oMat = createOutlineMaterial(outlineColor);
          this.outlineMesh = new THREE.Mesh(hull, oMat);
          this.targetGroup.add(this.outlineMesh);
        }
      }

      if (!bounds.isEmpty()) {
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        bounds.getSize(size);
        bounds.getCenter(center);
        session.centerY = center.y;
        const maxDim = Math.max(size.x, size.y, size.z, 1.2);
        session.camDist = maxDim * 1.9 + 1.2;
        if (this.currentWinId !== win.id) {
          this.setCameraSide('front', session);
        }
      }
    } else {
      session.isMultiPart = false;
      session.partMetaList = [];
      if (!session.initialized) {
        this._loadSessionInitialPixels(session, win, obj, null);
      }

      this.canvasTexture = new THREE.CanvasTexture(session.displayCanvas);
      this.canvasTexture.colorSpace = THREE.SRGBColorSpace;
      this.canvasTexture.wrapS = THREE.RepeatWrapping;
      this.canvasTexture.wrapT = THREE.RepeatWrapping;
      this.canvasTexture.flipY = true;
      this.canvasTexture.anisotropy = maxAniso;
      this._composeDisplayCanvas(session, state);

      const mergedSurface = mergeParts([surfaceGeo, accentGeo]);
      if (surfaceGeo) surfaceGeo.dispose();
      if (accentGeo) accentGeo.dispose();

      if (mergedSurface) {
        const mat =
          win.paintTarget === 'bubble' && bubbleShape === 'plane'
            ? new THREE.MeshBasicMaterial({
                map: this.canvasTexture,
                side: THREE.DoubleSide
              })
            : createAnimeToonMaterial('#ffffff', celSteps, shadowStrength, this.canvasTexture, shadeOpts);
        const mesh = new THREE.Mesh(mergedSurface, mat);
        this.targetGroup.add(mesh);
        this.displayMeshes.push(mesh);
        this.paintMeshes.push(mesh);

        // Subtle 2x2 seam crosshair + frame on flat tile preview
        if (win.paintTarget === 'bubble' && bubbleShape === 'plane') {
          const half = 1.625;
          const cy = 1.65;
          const zOff = 0.008;
          const pts = [
            new THREE.Vector3(-half, cy - half, zOff),
            new THREE.Vector3(half, cy - half, zOff),
            new THREE.Vector3(half, cy - half, zOff),
            new THREE.Vector3(half, cy + half, zOff),
            new THREE.Vector3(half, cy + half, zOff),
            new THREE.Vector3(-half, cy + half, zOff),
            new THREE.Vector3(-half, cy + half, zOff),
            new THREE.Vector3(-half, cy - half, zOff)
          ];
          if (bubbleTile2x2) {
            pts.push(
              new THREE.Vector3(0, cy - half, zOff),
              new THREE.Vector3(0, cy + half, zOff),
              new THREE.Vector3(-half, cy, zOff),
              new THREE.Vector3(half, cy, zOff)
            );
          }
          const guideGeo = new THREE.BufferGeometry().setFromPoints(pts);
          const guideMat = new THREE.LineBasicMaterial({
            color: bubbleTile2x2 ? '#38bdf8' : '#64748b',
            transparent: true,
            opacity: bubbleTile2x2 ? 0.55 : 0.45
          });
          this._tileGuideLines = new THREE.LineSegments(guideGeo, guideMat);
          this.targetGroup.add(this._tileGuideLines);
        }

        if (outlineEnabled && outlineThickness > 0.0005) {
          const hull = createInvertedHullGeometry(mergedSurface, outlineThickness);
          const oMat = createOutlineMaterial(outlineColor);
          this.outlineMesh = new THREE.Mesh(hull, oMat);
          this.targetGroup.add(this.outlineMesh);
        }

        mergedSurface.computeBoundingBox();
        const bb = mergedSurface.boundingBox;
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        bb.getSize(size);
        bb.getCenter(center);

        session.centerY = center.y;
        const maxDim = Math.max(size.x, size.y, size.z, 1.2);
        session.camDist = bubbleShape === 'plane' ? maxDim * 1.48 : maxDim * 1.9 + 1.2;

        if (this.currentWinId !== win.id || bubbleShapeChanged) {
          if (win.paintTarget === 'bubble' && bubbleShape === 'cube') {
            const d = session.camDist * 0.72;
            this.orbit.target.set(0, session.centerY, 0);
            this.camera.position.set(d, session.centerY + d * 0.55, d);
            this.orbit.update();
          } else {
            this.setCameraSide('front', session);
          }
        }
      }
    }

    this.currentWinId = win.id;
    this._syncSessionFlagsToStore(session);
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
    const bgHex = state.theme?.viewportBg || '#1b1e26';
    if (!this.scene.background || this.scene.background.getHexString() !== bgHex.replace('#', '').toLowerCase()) {
      this.scene.background = new THREE.Color(bgHex);
    }

    if (!this.isActive) return;

    // Toggle LMB between Paint/Select and Orbit
    if (state.paintNavMode === 'orbit') {
      this.orbit.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
    } else {
      this.orbit.mouseButtons.LEFT = null;
    }

    // Cursor cues on paint viewport
    const dom = this.renderer.domElement;
    if (state.paintNavMode === 'orbit') {
      dom.style.cursor = 'grab';
    } else if (state.paintNavMode === 'select') {
      dom.style.cursor = 'crosshair';
    } else if (state.paintTool === 'eyedropper' || state.paintTool === 'line' || state.paintTool === 'text') {
      dom.style.cursor = 'crosshair';
    } else if (state.paintTool === 'sticker') {
      dom.style.cursor = 'move';
    } else {
      dom.style.cursor = 'default';
    }

    const win = state.getActiveWindow();
    if (!win || win.kind !== 'paint') return;

    const session = this._getOrCreateSession(win);

    // Clean up tool-specific drafts when user switches tool or line mode
    if (this._lastPaintTool !== state.paintTool) {
      const prevTool = this._lastPaintTool;
      this._lastPaintTool = state.paintTool;
      let dirty = false;
      if (prevTool === 'line' && (session.curveDraft || session.polylineDraft.length > 0)) {
        session.curveDraft = null;
        session.polylineDraft = [];
        session.hoverPt = null;
        dirty = true;
      }
      if (prevTool === 'sticker' && session.activeSticker) {
        session.activeSticker = null;
        dirty = true;
      }
      if (dirty) {
        this._syncSessionFlagsToStore(session);
        this._composeDisplayCanvas(session, state);
      }
    }

    if (this._lastLineMode !== state.paintLineMode) {
      this._lastLineMode = state.paintLineMode;
      if (session.curveDraft || session.polylineDraft.length > 0) {
        session.curveDraft = null;
        session.polylineDraft = [];
        session.hoverPt = null;
        this._syncSessionFlagsToStore(session);
        this._composeDisplayCanvas(session, state);
      }
    }

    // Re-compose live sticker preview immediately when sticker sliders/selection change
    const overlaySig = `${state.paintStickerId}|${state.paintStickerScale}|${state.paintStickerAspect}|${state.paintStickerRotation}|${state.paintOpacity}|${state.paintSymmetryX}`;
    if (overlaySig !== this._lastOverlaySig) {
      this._lastOverlaySig = overlaySig;
      if (session.activeSticker) {
        this._ensureStickerImageLoaded(state, () => {
          this._composeDisplayCanvas(session, store.getState());
        });
        this._composeDisplayCanvas(session, state);
      }
    }

    const obj = state.getObjectForPaintWindow(win);
    const sig = JSON.stringify({
      winId: win.id,
      target: win.paintTarget,
      bubblePreviewShape: win.paintTarget === 'bubble' ? (win.bubblePreviewShape || 'sphere') : null,
      bubbleTilePreview: win.paintTarget === 'bubble' ? Boolean(win.bubbleTilePreview) : false,
      objId: obj?.id || null,
      type: obj?.type || null,
      params: obj?.params || null,
      modifiers: obj?.modifiers || null,
      outline: obj?.outline || null,
      celEnabled: obj?.material?.celEnabled !== false,
      celSteps: obj?.material?.celSteps,
      celSmoothness: obj?.material?.celSmoothness ?? 0,
      celContrast: obj?.material?.celContrast ?? 0.9,
      shadowStrength: obj?.material?.shadowStrength,
      roughness: obj?.material?.roughness ?? 0.82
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
      this.isLassoing = false;
      this.isDraggingSticker = false;
      this.isDraggingText = false;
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
    if (this.canvasTexture) this.canvasTexture.dispose();
    this.orbit.dispose();
    this.renderer.dispose();
  }
}
