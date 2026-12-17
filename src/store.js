import { TEMPLATE_MAP } from './geometry/catalog.js';
import { sliceSceneObject, fuseSceneObjects } from './geometry/meshOps.js';
import { serializeAssetsForObjects, deserializeAssets } from './import/assetRegistry.js';
import {
  nextAnimId,
  createAnimationWindow,
  createSubScene,
  createAnimCamera,
  createAnimLight,
  buildPoseMapFromPreset
} from './anim/animState.js';
import {
  markTrackLiveEdit,
  clearTrackLiveEdit,
  syncSubSceneWorkingStateToFrame
} from './anim/animEvaluator.js';

import {
  loadSavedKeybindings,
  saveKeybindings,
  getDefaultKeybindings,
  KEYBINDING_DEFS
} from './keybindings.js';

const THEME_STORAGE_KEY = 'aapimation_theme_v1';
const CUSTOM_TEXTURES_KEY = 'aapimation_custom_textures_v1';
const CUSTOM_STICKERS_KEY = 'aapimation_custom_stickers_v1';
const FILE_SETTINGS_KEY = 'aapimation_file_settings_v1';
const MAX_HISTORY = 60;
const MAX_ANIM_HISTORY = 50;

export const DEFAULT_FILE_SETTINGS = {
  savePath: '',
  saveFileName: 'AAPimation_Projekt.aap.json',
  saveDirName: '',
  askOnSave: false,
  saveScope: 'project', // 'project' (entire project) | 'active_window' (only active window)
  exportPath: '',
  exportFileName: 'AAPimation_Szene.glb',
  exportDirName: '',
  exportFormat: 'glb',
  askOnExport: false,
  photoPath: '',
  photoFileName: 'AAPimation_Foto.png',
  photoDirName: '',
  askOnPhoto: false
};

export const DEFAULT_THEME = {
  gradStart: '#4a0d16',
  gradMid: '#15141c',
  gradEnd: '#0b3322',
  gradAngle: 135,
  viewportBg: '#1b1e26'
};

export const THEME_PRESETS = [
  {
    id: 'aap-default',
    name: 'AAP Rot-Grün Standard',
    theme: { ...DEFAULT_THEME }
  },
  {
    id: 'midnight-blue',
    name: 'Mitternacht Blau-Violett',
    theme: {
      gradStart: '#1e1b4b',
      gradMid: '#12141d',
      gradEnd: '#0c3547',
      gradAngle: 135,
      viewportBg: '#181b24'
    }
  },
  {
    id: 'sakura-dusk',
    name: 'Sakura Abenddämmerung',
    theme: {
      gradStart: '#4c132d',
      gradMid: '#19141d',
      gradEnd: '#2e1b3d',
      gradAngle: 135,
      viewportBg: '#1c1922'
    }
  },
  {
    id: 'neutral-graphite',
    name: 'Neutral Graphit',
    theme: {
      gradStart: '#20242c',
      gradMid: '#161920',
      gradEnd: '#1a2324',
      gradAngle: 135,
      viewportBg: '#1a1d24'
    }
  }
];

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function loadSavedTheme() {
  try {
    const raw = localStorage.getItem(THEME_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_THEME };
    return { ...DEFAULT_THEME, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_THEME };
  }
}

function saveTheme(theme) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(theme));
  } catch {
    // ignore storage errors
  }
}

function loadCustomTextures() {
  try {
    const raw = localStorage.getItem(CUSTOM_TEXTURES_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveCustomTextures(list) {
  try {
    localStorage.setItem(CUSTOM_TEXTURES_KEY, JSON.stringify(list));
  } catch {
    // ignore quota errors
  }
}

function loadCustomStickers() {
  try {
    const raw = localStorage.getItem(CUSTOM_STICKERS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function saveCustomStickers(list) {
  try {
    localStorage.setItem(CUSTOM_STICKERS_KEY, JSON.stringify(list));
  } catch {
    // ignore quota errors
  }
}

function loadFileSettings() {
  try {
    const raw = localStorage.getItem(FILE_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_FILE_SETTINGS };
    return { ...DEFAULT_FILE_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_FILE_SETTINGS };
  }
}

function saveFileSettings(settings) {
  try {
    localStorage.setItem(FILE_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

let idCounter = 1;
export function nextObjectId() {
  idCounter += 1;
  return `obj_${Date.now().toString(36)}_${idCounter}`;
}

let winCounter = 1;
function nextWindowId(prefix = 'win') {
  winCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${winCounter}`;
}

export function createObjectFromTemplate(type, overrides = {}, existingObjects = []) {
  const def = TEMPLATE_MAP[type] || TEMPLATE_MAP.box;
  const baseName = overrides.name || def.label;
  let suffix = 1;
  const existingNames = new Set(existingObjects.map((o) => o.name));
  let name = baseName;
  while (existingNames.has(name)) {
    suffix += 1;
    name = `${baseName} ${String(suffix).padStart(2, '0')}`;
  }

  const isExtrude = type === 'extrude';

  const obj = {
    id: nextObjectId(),
    name,
    type,
    visible: true,
    locked: false,
    position: [0, 0, 0],
    rotation: [0, 0, 0],
    scale: [1, 1, 1],
    params: { ...def.defaultParams, ...(overrides.params || {}) },
    modifiers: {
      bevel: {
        enabled: false,
        size: 0.05,
        segments: 2,
        ...(overrides.modifiers?.bevel || {})
      },
      extrude: {
        enabled: isExtrude,
        depth: isExtrude ? 1.2 : 0.8,
        bevelSize: 0.04,
        profile: 'l_shape',
        ...(overrides.modifiers?.extrude || {})
      },
      array: {
        enabled: false,
        count: 3,
        axis: 'x',
        offset: 2.0,
        offsetX: 2.0,
        offsetY: 0,
        offsetZ: 0,
        rotY: 0,
        ...(overrides.modifiers?.array || {})
      }
    },
    material: {
      color: overrides.material?.color || def.defaultColor,
      accentColor: overrides.material?.accentColor || def.defaultAccent,
      celEnabled: overrides.material?.celEnabled ?? true,
      celSteps: overrides.material?.celSteps ?? 3,
      celSmoothness: overrides.material?.celSmoothness ?? 0,
      celContrast: overrides.material?.celContrast ?? 0.9,
      shadowStrength: overrides.material?.shadowStrength ?? 0.55,
      roughness: overrides.material?.roughness ?? 0.82
    },
    outline: {
      enabled: overrides.outline?.enabled ?? true,
      thickness: overrides.outline?.thickness ?? 0.028,
      color: overrides.outline?.color || '#0b0c10'
    },
    textureDataUrl: overrides.textureDataUrl || null,
    texturePresetId: overrides.texturePresetId || null
  };

  if (overrides.position) obj.position = [...overrides.position];
  if (overrides.rotation) obj.rotation = [...overrides.rotation];
  if (overrides.scale) obj.scale = [...overrides.scale];

  return obj;
}

export function buildStarterObjects() {
  const list = [];
  const push = (type, overrides) => {
    const obj = createObjectFromTemplate(type, overrides, list);
    list.push(obj);
    return obj;
  };

  push('plane', {
    name: 'Asphalt Boden',
    position: [0, -0.16, 0],
    params: { width: 14, depth: 12, thickness: 0.16 },
    material: { color: '#373e4a', accentColor: '#262b34', celSteps: 2, shadowStrength: 0.45 },
    outline: { enabled: true, thickness: 0.02, color: '#0b0c10' }
  });

  push('building', {
    name: 'Wohnhaus Block',
    position: [-1.8, 0, -1.6],
    params: { width: 3.6, depth: 3.2, floors: 3, floorHeight: 1.25 },
    modifiers: { bevel: { enabled: true, size: 0.04, segments: 2 } },
    material: { color: '#e2d9c8', accentColor: '#486c8c', celSteps: 3, shadowStrength: 0.55 },
    outline: { enabled: true, thickness: 0.03, color: '#0b0c10' }
  });

  push('roof', {
    name: 'Hausdach',
    position: [-1.8, 3.75, -1.6],
    params: { width: 4.0, depth: 3.6, pitchHeight: 1.35, overhang: 0.35 },
    material: { color: '#3c5678', accentColor: '#d0d7e2', celSteps: 3, shadowStrength: 0.58 },
    outline: { enabled: true, thickness: 0.03, color: '#0b0c10' }
  });

  push('utility_pole', {
    name: 'Strommast',
    position: [2.4, 0, 1.1],
    rotation: [0, -0.35, 0],
    params: { height: 6.2, armWidth: 1.9, hasTransformer: 1 },
    material: { color: '#9ba3ae', accentColor: '#434d59', celSteps: 3, shadowStrength: 0.55 },
    outline: { enabled: true, thickness: 0.026, color: '#0b0c10' }
  });

  push('tree', {
    name: 'Sakura Baum',
    position: [3.6, 0, -2.1],
    params: { height: 3.5, crownRadius: 1.35, seed: 11 },
    material: { color: '#ec9ab6', accentColor: '#694938', celSteps: 3, shadowStrength: 0.5 },
    outline: { enabled: true, thickness: 0.028, color: '#140c14' }
  });

  push('rock', {
    name: 'Straßen-Fels',
    position: [1.3, 0, -2.9],
    rotation: [0, 0.7, 0],
    params: { radius: 0.85, detail: 1, roughness: 0.34, seed: 17 },
    material: { color: '#788292', accentColor: '#566457', celSteps: 3, shadowStrength: 0.6 },
    outline: { enabled: true, thickness: 0.028, color: '#0b0c10' }
  });

  return list;
}

export function createStore(initializer) {
  let state;
  const listeners = new Set();

  const getState = () => state;

  const setState = (partial, replace = false) => {
    const nextState = typeof partial === 'function' ? partial(state) : partial;
    if (nextState === undefined || Object.is(nextState, state)) return;
    const prevState = state;
    state = replace ? nextState : { ...state, ...nextState };
    for (const listener of listeners) {
      listener(state, prevState);
    }
  };

  const subscribe = (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };

  state = initializer(setState, getState);
  return { getState, setState, subscribe };
}

const initialObjects = buildStarterObjects();
const initialModelWin = {
  id: 'win_model_1',
  kind: 'model',
  title: 'Model',
  objects: initialObjects,
  selectedId: initialObjects[1]?.id || null,
  past: [],
  future: [],
  lightAzimuth: 42,
  lightElevation: 54,
  lightIntensity: 1.35,
  ambientIntensity: 0.55
};

function syncActiveModelWindowInArray(state) {
  const active = state.windows.find((w) => w.id === state.activeWindowId);
  if (!active || active.kind !== 'model') return state.windows;
  return state.windows.map((w) =>
    w.id === active.id
      ? {
          ...w,
          objects: state.objects,
          selectedId: state.selectedId,
          past: state.past,
          future: state.future,
          lightAzimuth: state.lightAzimuth,
          lightElevation: state.lightElevation,
          lightIntensity: state.lightIntensity,
          ambientIntensity: state.ambientIntensity
        }
      : w
  );
}

export const store = createStore((set, get) => ({
  // Multi-Window Workspace
  windows: [initialModelWin],
  activeWindowId: initialModelWin.id,
  lastModelWindowId: initialModelWin.id,
  windowBarCollapsed: false,

  // Active Model Window Mirror (fast access for Viewport3D & RightSidebar)
  objects: initialModelWin.objects,
  selectedId: initialModelWin.selectedId,
  past: [],
  future: [],

  // Tools & Transform State
  transformMode: 'translate', // select | translate | rotate | scale | cut | fuse
  cutCapEnabled: true,
  fuseSelectedIds: [],
  fuseColorMode: 'preserve', // preserve | first
  snapEnabled: false,
  snapMove: 0.5,
  snapRotateDeg: 15,
  snapScale: 0.25,
  modalOp: null,

  // Viewport & Lighting
  lightAzimuth: initialModelWin.lightAzimuth,
  lightElevation: initialModelWin.lightElevation,
  lightIntensity: initialModelWin.lightIntensity,
  ambientIntensity: initialModelWin.ambientIntensity,
  showGrid: true,
  showAxes: true,

  // Paint Mode State
  paintTool: 'brush', // brush | ink | airbrush | eraser | fill | eyedropper | line | stamp | text | sticker
  paintColor: '#e85d75',
  paintSize: 22,
  paintOpacity: 1.0,
  paintHardness: 0.85,
  paintSymmetryX: false,
  paintStampShape: 'star', // circle | square | star | window | stripes
  paintNavMode: 'paint', // paint | orbit | select
  paintSelectSubMode: 'lasso', // lasso | polygon
  paintHasMask: false,
  paintPolyPointCount: 0,
  paintFillTolerance: 28,
  paintLineMode: 'line', // line | curve | dashed | arrow | polyline | rect | circle
  paintCurvePhase: 0, // 0 = idle, 2 = bending control point
  paintPolylineCount: 0,
  paintText: 'AAP',
  paintTextFont: 'sans', // sans | serif | anime | mono
  paintTextBold: true,
  paintTextItalic: false,
  paintTextStroke: true,
  paintTextStrokeColor: '#0b0c10',
  paintTextStrokeWidth: 4,
  paintTextAngle: 0,
  paintStickerId: 'window',
  paintStickerScale: 160,
  paintStickerAspect: 1.0,
  paintStickerRotation: 0,
  paintHasActiveSticker: false,
  customTextures: loadCustomTextures(),
  customStickers: loadCustomStickers(),

  // Stats
  fps: 60,
  triCount: 0,

  // UI Filters / Modals
  outlinerFilter: '',
  activeModal: null, // null | 'settings' | 'shortcuts' | 'new-paint-window'
  toast: null,

  // Theme, File Settings & Keybindings (persisted)
  theme: loadSavedTheme(),
  fileSettings: loadFileSettings(),
  keybindings: loadSavedKeybindings(),
  assetRevision: 0,
  animPlaying: false,

  bumpAssetRevision() {
    set((s) => ({ assetRevision: (s.assetRevision || 0) + 1 }));
  },

  setAnimPlaying(playing) {
    set({ animPlaying: Boolean(playing) });
  },

  // --- Helpers ---
  showToast(message, kind = 'info') {
    set({ toast: { id: Date.now() + Math.random(), message, kind } });
  },

  clearToast() {
    set({ toast: null });
  },

  getActiveWindow() {
    const s = get();
    return s.windows.find((w) => w.id === s.activeWindowId) || s.windows[0];
  },

  getObjectForPaintWindow(win) {
    if (!win || win.kind !== 'paint' || win.paintTarget !== 'object') return null;
    if (win.standaloneObject) return win.standaloneObject;
    const s = get();
    const srcWin =
      win.sourceWindowId === s.activeWindowId
        ? { objects: s.objects }
        : s.windows.find((w) => w.id === win.sourceWindowId);
    return srcWin?.objects?.find((o) => o.id === win.sourceObjectId) || null;
  },

  // --- Window Management Actions ---
  toggleWindowBarCollapsed() {
    set((s) => ({ windowBarCollapsed: !s.windowBarCollapsed }));
  },

  switchWindow(winId) {
    const s = get();
    if (s.activeWindowId === winId) return;
    const target = s.windows.find((w) => w.id === winId);
    if (!target) return;

    const syncedWindows = syncActiveModelWindowInArray(s);
    const updatedTarget = syncedWindows.find((w) => w.id === winId);

    const patch = {
      windows: syncedWindows,
      activeWindowId: winId,
      modalOp: null,
      fuseSelectedIds: [],
      animPlaying: false
    };

    if (updatedTarget.kind === 'model') {
      patch.lastModelWindowId = updatedTarget.id;
      patch.objects = updatedTarget.objects;
      patch.selectedId = updatedTarget.selectedId;
      patch.past = updatedTarget.past;
      patch.future = updatedTarget.future;
      patch.lightAzimuth = updatedTarget.lightAzimuth;
      patch.lightElevation = updatedTarget.lightElevation;
      patch.lightIntensity = updatedTarget.lightIntensity;
      patch.ambientIntensity = updatedTarget.ambientIntensity;
    }

    set(patch);
  },

  addModelWindow(customTitle) {
    const s = get();
    const syncedWindows = syncActiveModelWindowInArray(s);
    const modelCount = syncedWindows.filter((w) => w.kind === 'model').length;
    const floorObj = createObjectFromTemplate(
      'plane',
      {
        name: 'Boden',
        position: [0, -0.16, 0],
        params: { width: 12, depth: 12, thickness: 0.16 },
        material: { color: '#373e4a', accentColor: '#262b34', celSteps: 2, shadowStrength: 0.45 },
        outline: { enabled: true, thickness: 0.02, color: '#0b0c10' }
      },
      []
    );

    const newWin = {
      id: nextWindowId('win_model'),
      kind: 'model',
      title: customTitle || `Model ${modelCount + 1}`,
      objects: [floorObj],
      selectedId: floorObj.id,
      past: [],
      future: [],
      lightAzimuth: 42,
      lightElevation: 54,
      lightIntensity: 1.35,
      ambientIntensity: 0.55
    };

    const curIdx = syncedWindows.findIndex((w) => w.id === s.activeWindowId);
    const insertAt = curIdx >= 0 ? curIdx + 1 : syncedWindows.length;
    const nextWindows = [...syncedWindows];
    nextWindows.splice(insertAt, 0, newWin);

    set({
      windows: nextWindows,
      activeWindowId: newWin.id,
      lastModelWindowId: newWin.id,
      objects: newWin.objects,
      selectedId: newWin.selectedId,
      past: [],
      future: [],
      lightAzimuth: newWin.lightAzimuth,
      lightElevation: newWin.lightElevation,
      lightIntensity: newWin.lightIntensity,
      ambientIntensity: newWin.ambientIntensity,
      modalOp: null
    });
    get().showToast(`Neues Fenster "${newWin.title}" erstellt`, 'success');
    return newWin.id;
  },

  openObjectInPaintMode(sourceWindowId, objectId) {
    const s = get();
    const syncedWindows = syncActiveModelWindowInArray(s);
    const srcWinId = sourceWindowId || s.lastModelWindowId;
    const srcIdx = syncedWindows.findIndex((w) => w.id === srcWinId && w.kind === 'model');
    if (srcIdx === -1) return null;

    const srcWin = syncedWindows[srcIdx];
    const obj = srcWin.objects.find((o) => o.id === objectId);
    if (!obj) {
      get().showToast('Bitte zuerst ein 3D-Objekt auswählen', 'error');
      return null;
    }

    // Reuse existing Paint window for this exact object if open
    const existing = syncedWindows.find(
      (w) =>
        w.kind === 'paint' &&
        w.paintTarget === 'object' &&
        w.sourceWindowId === srcWinId &&
        w.sourceObjectId === objectId
    );
    if (existing) {
      set({ windows: syncedWindows, activeWindowId: existing.id, modalOp: null });
      return existing.id;
    }

    const paintWin = {
      id: nextWindowId('win_paint'),
      kind: 'paint',
      paintTarget: 'object',
      title: `Zeichnen: ${obj.name}`,
      sourceWindowId: srcWinId,
      sourceObjectId: objectId,
      standaloneObject: null
    };

    // Place directly next to the source Model window
    const nextWindows = [...syncedWindows];
    nextWindows.splice(srcIdx + 1, 0, paintWin);

    set({
      windows: nextWindows,
      activeWindowId: paintWin.id,
      modalOp: null
    });
    get().showToast(`Zeichenmodus geöffnet: ${obj.name}`, 'info');
    return paintWin.id;
  },

  openImportedInPaintMode(assetInfo) {
    const s = get();
    const syncedWindows = syncActiveModelWindowInArray(s);
    const standaloneObj = createObjectFromTemplate(
      'imported',
      {
        name: assetInfo.name,
        params: {
          assetId: assetInfo.assetId,
          fileName: assetInfo.fileName,
          format: assetInfo.format,
          useOriginalMaterials: true,
          smoothShading: false
        },
        material: { color: '#ffffff', accentColor: '#64748b', celSteps: 3, shadowStrength: 0.5 },
        outline: { enabled: true, thickness: 0.008, color: '#0b0c10' }
      },
      []
    );

    const paintWin = {
      id: nextWindowId('win_paint'),
      kind: 'paint',
      paintTarget: 'object',
      title: `Zeichnen: ${assetInfo.name}`,
      sourceWindowId: null,
      sourceObjectId: null,
      standaloneObject: standaloneObj
    };

    const curIdx = syncedWindows.findIndex((w) => w.id === s.activeWindowId);
    const insertAt = curIdx >= 0 ? curIdx + 1 : syncedWindows.length;
    const nextWindows = [...syncedWindows];
    nextWindows.splice(insertAt, 0, paintWin);

    set({
      windows: nextWindows,
      activeWindowId: paintWin.id,
      activeModal: null,
      modalOp: null
    });
    get().showToast(`Importiert im Zeichenmodus: ${assetInfo.name} (${assetInfo.format})`, 'success');
    return paintWin.id;
  },

  openTextureBubbleWindow() {
    const s = get();
    const syncedWindows = syncActiveModelWindowInArray(s);
    const bubbleCount = syncedWindows.filter((w) => w.kind === 'paint' && w.paintTarget === 'bubble').length;
    const curIdx = syncedWindows.findIndex((w) => w.id === s.activeWindowId);
    const insertAt = curIdx >= 0 ? curIdx + 1 : syncedWindows.length;

    const bubbleWin = {
      id: nextWindowId('win_bubble'),
      kind: 'paint',
      paintTarget: 'bubble',
      title: bubbleCount === 0 ? 'Texturblase' : `Texturblase ${bubbleCount + 1}`,
      bubbleName: bubbleCount === 0 ? 'Eigene Textur' : `Eigene Textur ${bubbleCount + 1}`,
      bubbleTextureDataUrl: null,
      bubblePreviewShape: 'sphere', // 'sphere' | 'cube' | 'plane'
      bubbleTilePreview: false,
      bubbleAiPrompt: '',
      bubbleAiStyle: 30,
      bubbleAiSeamless: true,
      bubbleAiOverlay: null // { active, opacity, scale, brightness, blendMode }
    };

    const nextWindows = [...syncedWindows];
    nextWindows.splice(insertAt, 0, bubbleWin);

    set({
      windows: nextWindows,
      activeWindowId: bubbleWin.id,
      activeModal: null,
      modalOp: null
    });
    get().showToast('Texturblase geöffnet — Male deine Texturvorlage!', 'info');
    return bubbleWin.id;
  },

  renameWindow(winId, newTitle) {
    const clean = (newTitle || '').trim();
    if (!clean) return;
    set((s) => ({
      windows: s.windows.map((w) => (w.id === winId ? { ...w, title: clean } : w))
    }));
  },

  updatePaintWindowMeta(winId, patch) {
    set((s) => ({
      windows: s.windows.map((w) => (w.id === winId ? { ...w, ...patch } : w))
    }));
  },

  closeWindow(winId) {
    const s = get();
    const syncedWindows = syncActiveModelWindowInArray(s);
    const idx = syncedWindows.findIndex((w) => w.id === winId);
    if (idx === -1) return;

    const target = syncedWindows[idx];
    const modelWindows = syncedWindows.filter((w) => w.kind === 'model');
    if (target.kind === 'model' && modelWindows.length <= 1) {
      get().showToast('Mindestens ein Model-Fenster muss geöffnet bleiben', 'muted');
      return;
    }

    const nextWindows = syncedWindows.filter((w) => w.id !== winId);
    let nextActiveId = s.activeWindowId;
    if (nextActiveId === winId) {
      // Prefer switching back to sourceWindowId if closing a Paint window
      if (target.sourceWindowId && nextWindows.some((w) => w.id === target.sourceWindowId)) {
        nextActiveId = target.sourceWindowId;
      } else {
        const fallback = nextWindows[Math.max(0, idx - 1)] || nextWindows[0];
        nextActiveId = fallback.id;
      }
    }

    const nextActive = nextWindows.find((w) => w.id === nextActiveId);
    const patch = {
      windows: nextWindows,
      activeWindowId: nextActiveId,
      modalOp: null,
      animPlaying: false
    };

    if (nextActive && nextActive.kind === 'model') {
      patch.lastModelWindowId = nextActive.id;
      patch.objects = nextActive.objects;
      patch.selectedId = nextActive.selectedId;
      patch.past = nextActive.past;
      patch.future = nextActive.future;
      patch.lightAzimuth = nextActive.lightAzimuth;
      patch.lightElevation = nextActive.lightElevation;
      patch.lightIntensity = nextActive.lightIntensity;
      patch.ambientIntensity = nextActive.ambientIntensity;
    }

    set(patch);
  },

  // --- Animation Window & Sub-Scene Actions ---
  addAnimationWindow(customTitle) {
    const s = get();
    const syncedWindows = syncActiveModelWindowInArray(s);
    const animCount = syncedWindows.filter((w) => w.kind === 'animation').length;
    const title = customTitle || (animCount === 0 ? 'Animation' : `Animation ${animCount + 1}`);
    const animWin = createAnimationWindow(title);

    const curIdx = syncedWindows.findIndex((w) => w.id === s.activeWindowId);
    const insertAt = curIdx >= 0 ? curIdx + 1 : syncedWindows.length;
    const nextWindows = [...syncedWindows];
    nextWindows.splice(insertAt, 0, animWin);

    set({
      windows: nextWindows,
      activeWindowId: animWin.id,
      activeModal: null,
      modalOp: null,
      animPlaying: false
    });
    get().showToast(`Animations-Fenster „${title}“ geöffnet`, 'success');
    return animWin.id;
  },

  getActiveSubScene(winOverride = null) {
    const win = winOverride || get().getActiveWindow();
    if (!win || win.kind !== 'animation') return null;
    return win.subScenes.find((sc) => sc.id === win.activeSubSceneId) || win.subScenes[0] || null;
  },

  updateAnimWindow(winId, patchOrFn) {
    set((s) => ({
      windows: s.windows.map((w) => {
        if (w.id !== winId || w.kind !== 'animation') return w;
        return typeof patchOrFn === 'function' ? patchOrFn(w) : { ...w, ...patchOrFn };
      })
    }));
  },

  updateActiveSubScene(winId, updaterFn, opts = {}) {
    if (opts.recordHistory) {
      get().pushAnimHistory(winId);
    }
    set((s) => ({
      windows: s.windows.map((w) => {
        if (w.id !== winId || w.kind !== 'animation') return w;
        const nextSubs = w.subScenes.map((sc) => {
          if (sc.id !== w.activeSubSceneId) return sc;
          const draft = deepClone(sc);
          const res = updaterFn(draft, w);
          return res || draft;
        });
        return { ...w, subScenes: nextSubs };
      })
    }));
  },

  pushAnimHistory(winId = null) {
    const s = get();
    const targetId = winId || s.activeWindowId;
    const win = s.windows.find((w) => w.id === targetId && w.kind === 'animation');
    if (!win) return;
    const snap = {
      subScenes: deepClone(win.subScenes || []),
      activeSubSceneId: win.activeSubSceneId,
      selectedKind: win.selectedKind,
      selectedId: win.selectedId,
      selectedBoneName: win.selectedBoneName
    };
    set((st) => ({
      windows: st.windows.map((w) => {
        if (w.id !== targetId || w.kind !== 'animation') return w;
        const nextPast = [...(w.past || []), snap];
        if (nextPast.length > MAX_ANIM_HISTORY) nextPast.shift();
        return { ...w, past: nextPast, future: [] };
      })
    }));
  },

  undoAnim(winId = null) {
    const s = get();
    const targetId = winId || s.activeWindowId;
    const win = s.windows.find((w) => w.id === targetId && w.kind === 'animation');
    if (!win) return;
    const past = win.past || [];
    if (past.length === 0) {
      get().showToast('Nichts zum Rückgängigmachen', 'muted');
      return;
    }
    const prev = past[past.length - 1];
    const currentSnap = {
      subScenes: deepClone(win.subScenes || []),
      activeSubSceneId: win.activeSubSceneId,
      selectedKind: win.selectedKind,
      selectedId: win.selectedId,
      selectedBoneName: win.selectedBoneName
    };
    const nextPast = past.slice(0, -1);
    const nextFuture = [currentSnap, ...(win.future || [])].slice(0, MAX_ANIM_HISTORY);
    set((st) => ({
      animPlaying: false,
      windows: st.windows.map((w) => {
        if (w.id !== targetId || w.kind !== 'animation') return w;
        const restoredSubs = deepClone(prev.subScenes || w.subScenes);
        const validSubId = restoredSubs.some((sc) => sc.id === prev.activeSubSceneId)
          ? prev.activeSubSceneId
          : restoredSubs[0]?.id;
        return {
          ...w,
          subScenes: restoredSubs,
          activeSubSceneId: validSubId,
          selectedKind: prev.selectedKind,
          selectedId: prev.selectedId,
          selectedBoneName: prev.selectedBoneName,
          past: nextPast,
          future: nextFuture
        };
      })
    }));
    get().showToast('Rückgängig (Strg+Z)', 'info');
  },

  redoAnim(winId = null) {
    const s = get();
    const targetId = winId || s.activeWindowId;
    const win = s.windows.find((w) => w.id === targetId && w.kind === 'animation');
    if (!win) return;
    const future = win.future || [];
    if (future.length === 0) {
      get().showToast('Nichts zum Wiederherstellen', 'muted');
      return;
    }
    const next = future[0];
    const currentSnap = {
      subScenes: deepClone(win.subScenes || []),
      activeSubSceneId: win.activeSubSceneId,
      selectedKind: win.selectedKind,
      selectedId: win.selectedId,
      selectedBoneName: win.selectedBoneName
    };
    const nextFuture = future.slice(1);
    const nextPast = [...(win.past || []), currentSnap].slice(-MAX_ANIM_HISTORY);
    set((st) => ({
      animPlaying: false,
      windows: st.windows.map((w) => {
        if (w.id !== targetId || w.kind !== 'animation') return w;
        const restoredSubs = deepClone(next.subScenes || w.subScenes);
        const validSubId = restoredSubs.some((sc) => sc.id === next.activeSubSceneId)
          ? next.activeSubSceneId
          : restoredSubs[0]?.id;
        return {
          ...w,
          subScenes: restoredSubs,
          activeSubSceneId: validSubId,
          selectedKind: next.selectedKind,
          selectedId: next.selectedId,
          selectedBoneName: next.selectedBoneName,
          past: nextPast,
          future: nextFuture
        };
      })
    }));
    get().showToast('Wiederhergestellt (Strg+Y)', 'info');
  },

  addAnimSubScene(winId, customTitle = null) {
    const s = get();
    const win = s.windows.find((w) => w.id === winId && w.kind === 'animation');
    if (!win) return;
    get().pushAnimHistory(winId);
    const nextTitle = customTitle || `Unterszene ${win.subScenes.length + 1}`;
    const newSub = createSubScene(nextTitle);
    get().updateAnimWindow(winId, (w) => ({
      ...w,
      subScenes: [...w.subScenes, newSub],
      activeSubSceneId: newSub.id,
      activeViewCameraId: 'view',
      selectedKind: 'camera',
      selectedId: newSub.cameras[0]?.id || null,
      selectedBoneName: null
    }));
    set({ animPlaying: false });
    get().showToast(`„${nextTitle}“ erstellt`, 'success');
  },

  switchAnimSubScene(winId, subSceneId) {
    const s = get();
    const win = s.windows.find((w) => w.id === winId && w.kind === 'animation');
    if (!win || win.activeSubSceneId === subSceneId) return;
    const target = win.subScenes.find((sc) => sc.id === subSceneId);
    if (!target) return;
    get().updateAnimWindow(winId, (w) => {
      const nextSubScenes = (w.subScenes || []).map((sc) => {
        if (sc.id !== subSceneId) return sc;
        const nextSub = deepClone(sc);
        syncSubSceneWorkingStateToFrame(nextSub, nextSub.timeline?.currentFrame || 0);
        return nextSub;
      });
      const syncedTarget = nextSubScenes.find((sc) => sc.id === subSceneId) || target;
      return {
        ...w,
        subScenes: nextSubScenes,
        activeSubSceneId: syncedTarget.id,
        activeViewCameraId: 'view',
        selectedKind: syncedTarget.actors[0] ? 'actor' : 'camera',
        selectedId: syncedTarget.actors[0]?.id || syncedTarget.cameras[0]?.id || null,
        selectedBoneName: null
      };
    });
    set({ animPlaying: false });
  },

  duplicateAnimSubScene(winId, subSceneId) {
    const s = get();
    const win = s.windows.find((w) => w.id === winId && w.kind === 'animation');
    if (!win) return;
    const src = win.subScenes.find((sc) => sc.id === subSceneId);
    if (!src) return;
    get().pushAnimHistory(winId);
    const copy = deepClone(src);
    copy.id = nextAnimId('sub');
    copy.title = `${src.title} Kopie`;
    get().updateAnimWindow(winId, (w) => ({
      ...w,
      subScenes: [...w.subScenes, copy],
      activeSubSceneId: copy.id,
      activeViewCameraId: 'view',
      selectedBoneName: null
    }));
    set({ animPlaying: false });
    get().showToast(`Unterszene „${copy.title}“ dupliziert`, 'success');
  },

  renameAnimSubScene(winId, subSceneId, newTitle) {
    const clean = String(newTitle || '').trim();
    if (!clean) return;
    get().pushAnimHistory(winId);
    get().updateAnimWindow(winId, (w) => ({
      ...w,
      subScenes: w.subScenes.map((sc) => (sc.id === subSceneId ? { ...sc, title: clean } : sc))
    }));
  },

  deleteAnimSubScene(winId, subSceneId) {
    const s = get();
    const win = s.windows.find((w) => w.id === winId && w.kind === 'animation');
    if (!win || win.subScenes.length <= 1) {
      get().showToast('Mindestens eine Unterszene muss erhalten bleiben', 'muted');
      return;
    }
    get().pushAnimHistory(winId);
    const nextSubs = win.subScenes.filter((sc) => sc.id !== subSceneId);
    const nextActive = nextSubs[0];
    get().updateAnimWindow(winId, {
      subScenes: nextSubs,
      activeSubSceneId: win.activeSubSceneId === subSceneId ? nextActive.id : win.activeSubSceneId,
      activeViewCameraId: 'view',
      selectedKind: 'camera',
      selectedId: nextActive.cameras[0]?.id || null,
      selectedBoneName: null
    });
    set({ animPlaying: false });
    get().showToast('Unterszene gelöscht', 'info');
  },

  addModelObjectToAnim(winId, modelObj) {
    if (!modelObj) return null;
    get().pushAnimHistory(winId);
    const actorId = nextAnimId('act');
    const actor = {
      id: actorId,
      name: modelObj.name || 'Objekt',
      sourceKind: 'model_snapshot',
      modelSnapshot: deepClone(modelObj),
      rigAssetId: null,
      boneInfos: [],
      hasBones: false,
      meshCatalog: null,
      morphWeights: {},
      hiddenMeshParts: [],
      visible: true,
      position: [...(modelObj.position || [0, 0, 0])],
      rotation: [...(modelObj.rotation || [0, 0, 0])],
      scale: [...(modelObj.scale || [1, 1, 1])],
      bonePose: {}
    };
    get().updateActiveSubScene(winId, (sc) => {
      sc.actors.push(actor);
    });
    get().updateAnimWindow(winId, {
      selectedKind: 'actor',
      selectedId: actorId,
      selectedBoneName: null,
      toolMode: 'object',
      rightTab: 'inspector'
    });
    get().showToast(`„${actor.name}“ zur Unterszene hinzugefügt`, 'success');
    return actor;
  },

  addRiggedActorToAnim(winId, rigInfo) {
    if (!rigInfo) return null;
    get().pushAnimHistory(winId);
    const actorId = nextAnimId('act');
    const actor = {
      id: actorId,
      name: rigInfo.name || 'Charakter',
      sourceKind: 'rigged',
      modelSnapshot: null,
      rigAssetId: rigInfo.assetId,
      format: rigInfo.format,
      boneInfos: rigInfo.boneInfos || [],
      hasBones: Boolean(rigInfo.hasBones),
      meshCatalog: rigInfo.meshCatalog ? deepClone(rigInfo.meshCatalog) : null,
      morphWeights: {},
      hiddenMeshParts: [],
      visible: true,
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      bonePose: {}
    };
    get().updateActiveSubScene(winId, (sc) => {
      sc.actors.push(actor);
    });
    get().updateAnimWindow(winId, {
      selectedKind: 'actor',
      selectedId: actorId,
      selectedBoneName: rigInfo.hasBones ? (rigInfo.boneInfos[0]?.name || null) : null,
      toolMode: rigInfo.hasBones ? 'pose' : 'object',
      rightTab: 'inspector'
    });
    const boneNote = rigInfo.hasBones ? ` · ${rigInfo.boneInfos.length} Knochen` : '';
    const morphCount = rigInfo.meshCatalog?.morphs?.length || 0;
    const morphNote = morphCount > 0 ? ` · ${morphCount} Blendshapes` : '';
    get().showToast(`Importiert: „${actor.name}“ (${rigInfo.format}${boneNote}${morphNote})`, 'success');
    return actor;
  },

  addAnimCamera(winId, customName = null, poseOverride = null) {
    const s = get();
    const win = s.windows.find((w) => w.id === winId && w.kind === 'animation');
    const sub = get().getActiveSubScene(win);
    if (!sub) return null;
    get().pushAnimHistory(winId);
    const camNum = sub.cameras.length + 1;
    const colors = ['#38bdf8', '#a78bfa', '#4ade80', '#fb7185', '#f59e0b'];
    const cam = createAnimCamera(customName || `Kamera ${camNum}`, {
      isMain: false,
      color: colors[(camNum - 2) % colors.length],
      position: poseOverride?.position || [3.2, 1.8, 3.6],
      target: poseOverride?.target || [0, 1.0, 0],
      fov: poseOverride?.fov ?? 40
    });
    get().updateActiveSubScene(winId, (sc) => {
      sc.cameras.push(cam);
    });
    get().updateAnimWindow(winId, {
      selectedKind: 'camera',
      selectedId: cam.id,
      selectedBoneName: null,
      rightTab: 'inspector'
    });
    get().showToast(`${cam.name} hinzugefügt`, 'success');
    return cam;
  },

  addAnimLight(winId, type = 'point') {
    const s = get();
    const win = s.windows.find((w) => w.id === winId && w.kind === 'animation');
    const sub = get().getActiveSubScene(win);
    if (!sub) return null;
    get().pushAnimHistory(winId);
    const lgt = createAnimLight(type, sub.lights);
    get().updateActiveSubScene(winId, (sc) => {
      sc.lights.push(lgt);
    });
    get().updateAnimWindow(winId, {
      selectedKind: 'light',
      selectedId: lgt.id,
      selectedBoneName: null,
      rightTab: 'inspector'
    });
    get().showToast(`${lgt.name} hinzugefügt`, 'success');
    return lgt;
  },

  deleteAnimItem(winId, kind, itemId) {
    const s = get();
    const win = s.windows.find((w) => w.id === winId && w.kind === 'animation');
    const sub = get().getActiveSubScene(win);
    if (!sub) return;
    if (kind === 'camera') {
      const target = sub.cameras.find((c) => c.id === itemId);
      if (!target) return;
      if (target.isMain || sub.cameras.length <= 1) {
        get().showToast('Die Haupt-Kamera kann nicht gelöscht werden', 'muted');
        return;
      }
    }
    get().pushAnimHistory(winId);

    get().updateActiveSubScene(winId, (sc) => {
      if (kind === 'actor') {
        sc.actors = sc.actors.filter((a) => a.id !== itemId);
        delete sc.timeline.keyframes[`actor:${itemId}:transform`];
        delete sc.timeline.keyframes[`actor:${itemId}:pose`];
        delete sc.timeline.keyframes[`actor:${itemId}:morph`];
      } else if (kind === 'camera') {
        sc.cameras = sc.cameras.filter((c) => c.id !== itemId);
        delete sc.timeline.keyframes[`camera:${itemId}`];
        const fallbackId = sc.cameras[0]?.id;
        sc.timeline.cameraCuts = sc.timeline.cameraCuts
          .map((cut) => (cut.cameraId === itemId ? { ...cut, cameraId: fallbackId } : cut))
          .filter((cut) => Boolean(cut.cameraId));
      } else if (kind === 'light') {
        sc.lights = sc.lights.filter((l) => l.id !== itemId);
        delete sc.timeline.keyframes[`light:${itemId}`];
      }
    });

    get().updateAnimWindow(winId, (w) => ({
      ...w,
      activeViewCameraId: w.activeViewCameraId === itemId ? 'view' : w.activeViewCameraId,
      selectedId: w.selectedId === itemId ? null : w.selectedId,
      selectedKind: w.selectedId === itemId ? null : w.selectedKind,
      selectedBoneName: w.selectedId === itemId ? null : w.selectedBoneName
    }));
    get().showToast('Element entfernt', 'info');
  },

  setAnimCurrentFrame(winId, frame) {
    get().updateActiveSubScene(winId, (sc) => {
      syncSubSceneWorkingStateToFrame(sc, frame);
    });
  },

  setAnimKeyframe(winId, trackKey, frame, value, opts = {}) {
    if (!opts.skipHistory) get().pushAnimHistory(winId);
    const f = Math.max(0, Math.round(Number(frame) || 0));
    get().updateActiveSubScene(winId, (sc) => {
      const list = sc.timeline.keyframes[trackKey] || [];
      const filtered = list.filter((k) => k.frame !== f);
      filtered.push({ frame: f, value: deepClone(value) });
      filtered.sort((a, b) => a.frame - b.frame);
      sc.timeline.keyframes[trackKey] = filtered;
      clearTrackLiveEdit(sc, trackKey);
    });
  },

  deleteAnimKeyframe(winId, trackKey, frame) {
    get().pushAnimHistory(winId);
    const f = Math.round(Number(frame) || 0);
    get().updateActiveSubScene(winId, (sc) => {
      if (!sc.timeline.keyframes[trackKey]) return;
      sc.timeline.keyframes[trackKey] = sc.timeline.keyframes[trackKey].filter((k) => k.frame !== f);
      if (sc.timeline.keyframes[trackKey].length === 0) {
        delete sc.timeline.keyframes[trackKey];
      }
      syncSubSceneWorkingStateToFrame(sc, sc.timeline.currentFrame || 0);
    });
  },

  addAnimCameraCut(winId, frame, cameraId) {
    get().pushAnimHistory(winId);
    const f = Math.max(0, Math.round(Number(frame) || 0));
    get().updateActiveSubScene(winId, (sc) => {
      const filtered = sc.timeline.cameraCuts.filter((c) => c.frame !== f);
      filtered.push({ frame: f, cameraId });
      filtered.sort((a, b) => a.frame - b.frame);
      sc.timeline.cameraCuts = filtered;
    });
    get().showToast(`Kamera-Schnitt auf Frame ${f} gesetzt`, 'success');
  },

  removeAnimCameraCut(winId, frame) {
    const f = Math.round(Number(frame) || 0);
    if (f === 0) {
      get().showToast('Der Start-Schnitt bei Frame 0 bleibt bestehen', 'muted');
      return;
    }
    get().pushAnimHistory(winId);
    get().updateActiveSubScene(winId, (sc) => {
      sc.timeline.cameraCuts = sc.timeline.cameraCuts.filter((c) => c.frame !== f);
    });
  },

  recordSelectedKeyframe(winId) {
    const s = get();
    const win = s.windows.find((w) => w.id === winId && w.kind === 'animation');
    const sub = get().getActiveSubScene(win);
    if (!win || !sub) return;
    const f = Math.round(sub.timeline.currentFrame || 0);

    if (win.selectedKind === 'actor' && win.selectedId) {
      const actor = sub.actors.find((a) => a.id === win.selectedId);
      if (!actor) return;
      get().pushAnimHistory(winId);
      get().setAnimKeyframe(
        winId,
        `actor:${actor.id}:transform`,
        f,
        {
          position: [...actor.position],
          rotation: [...actor.rotation],
          scale: [...actor.scale]
        },
        { skipHistory: true }
      );
      if (actor.hasBones) {
        get().setAnimKeyframe(winId, `actor:${actor.id}:pose`, f, deepClone(actor.bonePose || {}), { skipHistory: true });
      }
      if ((actor.meshCatalog?.morphs?.length || 0) > 0 || Object.keys(actor.morphWeights || {}).length > 0) {
        get().setAnimKeyframe(winId, `actor:${actor.id}:morph`, f, deepClone(actor.morphWeights || {}), { skipHistory: true });
      }
      get().showToast(`Keyframe für „${actor.name}“ bei Frame ${f} gesetzt`, 'success');
    } else if (win.selectedKind === 'camera' && win.selectedId) {
      const cam = sub.cameras.find((c) => c.id === win.selectedId);
      if (!cam) return;
      get().setAnimKeyframe(winId, `camera:${cam.id}`, f, {
        position: [...cam.position],
        target: [...cam.target],
        fov: cam.fov,
        roll: cam.roll || 0
      });
      get().showToast(`Kamera-Keyframe für „${cam.name}“ bei Frame ${f} gesetzt`, 'success');
    } else if (win.selectedKind === 'light' && win.selectedId) {
      const lgt = sub.lights.find((l) => l.id === win.selectedId);
      if (!lgt) return;
      get().setAnimKeyframe(winId, `light:${lgt.id}`, f, {
        position: [...lgt.position],
        target: [...lgt.target],
        intensity: lgt.intensity,
        color: lgt.color
      });
      get().showToast(`Licht-Keyframe für „${lgt.name}“ bei Frame ${f} gesetzt`, 'success');
    } else {
      get().showToast('Bitte zuerst ein Objekt, eine Kamera oder ein Licht auswählen', 'muted');
    }
  },

  recordActorMorphKeyframe(winId, actorId) {
    const s = get();
    const win = s.windows.find((w) => w.id === winId && w.kind === 'animation');
    const sub = get().getActiveSubScene(win);
    if (!win || !sub) return;
    const actor = sub.actors.find((a) => a.id === actorId);
    if (!actor) return;
    const f = Math.round(sub.timeline.currentFrame || 0);
    get().setAnimKeyframe(winId, `actor:${actor.id}:morph`, f, deepClone(actor.morphWeights || {}));
    get().showToast(`Mimik-Keyframe für „${actor.name}“ bei Frame ${f} gesetzt`, 'success');
  },

  setActorMorphWeight(winId, actorId, morphKey, weight, opts = {}) {
    if (!morphKey) return;
    const clamped = Math.max(0, Math.min(1, Number(weight) || 0));
    if (opts.recordHistory) get().pushAnimHistory(winId);
    get().updateActiveSubScene(winId, (sc, w) => {
      const actor = sc.actors.find((a) => a.id === actorId);
      if (!actor) return;
      if (!actor.morphWeights) actor.morphWeights = {};
      if (clamped <= 0.0005) {
        delete actor.morphWeights[morphKey];
      } else {
        actor.morphWeights[morphKey] = Number(clamped.toFixed(4));
      }
      const key = `actor:${actor.id}:morph`;
      if (w.autoKey) {
        const f = Math.round(sc.timeline.currentFrame || 0);
        const list = (sc.timeline.keyframes[key] || []).filter((k) => k.frame !== f);
        list.push({ frame: f, value: deepClone(actor.morphWeights) });
        list.sort((a, b) => a.frame - b.frame);
        sc.timeline.keyframes[key] = list;
        clearTrackLiveEdit(sc, key);
      } else {
        markTrackLiveEdit(sc, key);
      }
    });
  },

  setActorMorphWeightsBatch(winId, actorId, patch, opts = {}) {
    if (!opts.skipHistory) get().pushAnimHistory(winId);
    get().updateActiveSubScene(winId, (sc, w) => {
      const actor = sc.actors.find((a) => a.id === actorId);
      if (!actor) return;
      const nextWeights = opts.replaceAll ? {} : { ...(actor.morphWeights || {}) };
      if (patch && typeof patch === 'object') {
        for (const [k, raw] of Object.entries(patch)) {
          const clamped = Math.max(0, Math.min(1, Number(raw) || 0));
          if (clamped <= 0.0005) delete nextWeights[k];
          else nextWeights[k] = Number(clamped.toFixed(4));
        }
      }
      actor.morphWeights = nextWeights;
      const key = `actor:${actor.id}:morph`;
      if (w.autoKey) {
        const f = Math.round(sc.timeline.currentFrame || 0);
        const list = (sc.timeline.keyframes[key] || []).filter((k) => k.frame !== f);
        list.push({ frame: f, value: deepClone(actor.morphWeights) });
        list.sort((a, b) => a.frame - b.frame);
        sc.timeline.keyframes[key] = list;
        clearTrackLiveEdit(sc, key);
      } else {
        markTrackLiveEdit(sc, key);
      }
    });
  },

  toggleActorMeshPart(winId, actorId, partKey) {
    if (!partKey) return;
    get().pushAnimHistory(winId);
    get().updateActiveSubScene(winId, (sc) => {
      const actor = sc.actors.find((a) => a.id === actorId);
      if (!actor) return;
      const list = Array.isArray(actor.hiddenMeshParts) ? [...actor.hiddenMeshParts] : [];
      const idx = list.indexOf(partKey);
      if (idx >= 0) list.splice(idx, 1);
      else list.push(partKey);
      actor.hiddenMeshParts = list;
    });
  },

  showAllActorMeshParts(winId, actorId) {
    get().pushAnimHistory(winId);
    get().updateActiveSubScene(winId, (sc) => {
      const actor = sc.actors.find((a) => a.id === actorId);
      if (!actor) return;
      actor.hiddenMeshParts = [];
    });
  },

  syncActorMeshCatalog(winId, actorId, meshCatalog) {
    if (!meshCatalog) return;
    set((s) => ({
      windows: s.windows.map((w) => {
        if (w.id !== winId || w.kind !== 'animation') return w;
        return {
          ...w,
          subScenes: w.subScenes.map((sc) => {
            if (!sc.actors.some((a) => a.id === actorId)) return sc;
            return {
              ...sc,
              actors: sc.actors.map((a) =>
                a.id === actorId ? { ...a, meshCatalog: deepClone(meshCatalog) } : a
              )
            };
          })
        };
      })
    }));
  },

  recordGlobalLightKeyframe(winId) {
    const s = get();
    const win = s.windows.find((w) => w.id === winId && w.kind === 'animation');
    const sub = get().getActiveSubScene(win);
    if (!win || !sub) return;
    const f = Math.round(sub.timeline.currentFrame || 0);
    const gl = sub.globalLight || {};
    get().setAnimKeyframe(winId, 'globalLight', f, {
      enabled: gl.enabled !== false,
      sunAzimuth: gl.sunAzimuth ?? 42,
      sunElevation: gl.sunElevation ?? 52,
      sunIntensity: gl.sunIntensity ?? 1.3,
      sunColor: gl.sunColor || '#fff8ec',
      ambientIntensity: gl.ambientIntensity ?? 0.52,
      hemiIntensity: gl.hemiIntensity ?? 0.42
    });
    get().showToast(`Gesamtlicht-Keyframe bei Frame ${f} gesetzt`, 'success');
  },

  setActorBoneRotation(winId, actorId, boneName, quatArray) {
    const s = get();
    const win = s.windows.find((w) => w.id === winId && w.kind === 'animation');
    if (!win) return;
    get().updateActiveSubScene(winId, (sc) => {
      const actor = sc.actors.find((a) => a.id === actorId);
      if (!actor) return;
      if (!actor.bonePose) actor.bonePose = {};
      if (quatArray) {
        const cleanQ = quatArray.map((n) => Number(n.toFixed(5)));
        const prev = actor.bonePose[boneName];
        if (prev && !Array.isArray(prev) && typeof prev === 'object' && (prev.p || prev.s)) {
          actor.bonePose[boneName] = { ...prev, q: cleanQ };
        } else {
          actor.bonePose[boneName] = cleanQ;
        }
      } else {
        delete actor.bonePose[boneName];
      }
      const key = `actor:${actor.id}:pose`;
      if (win.autoKey) {
        const f = Math.round(sc.timeline.currentFrame || 0);
        const list = (sc.timeline.keyframes[key] || []).filter((k) => k.frame !== f);
        list.push({ frame: f, value: deepClone(actor.bonePose) });
        list.sort((a, b) => a.frame - b.frame);
        sc.timeline.keyframes[key] = list;
        clearTrackLiveEdit(sc, key);
      } else {
        markTrackLiveEdit(sc, key);
      }
    });
  },

  setActorBoneTransform(winId, actorId, boneName, transformObj) {
    const s = get();
    const win = s.windows.find((w) => w.id === winId && w.kind === 'animation');
    if (!win) return;
    get().updateActiveSubScene(winId, (sc) => {
      const actor = sc.actors.find((a) => a.id === actorId);
      if (!actor) return;
      if (!actor.bonePose) actor.bonePose = {};
      if (!transformObj) {
        delete actor.bonePose[boneName];
      } else {
        const nextEntry = {};
        if (Array.isArray(transformObj.q) && transformObj.q.length === 4) {
          nextEntry.q = transformObj.q.map((n) => Number(n.toFixed(5)));
        }
        if (Array.isArray(transformObj.p) && transformObj.p.length === 3) {
          nextEntry.p = transformObj.p.map((n) => Number(n.toFixed(4)));
        }
        if (Array.isArray(transformObj.s) && transformObj.s.length === 3) {
          nextEntry.s = transformObj.s.map((n) => Number(Math.max(0.01, n).toFixed(4)));
        }
        actor.bonePose[boneName] = nextEntry;
      }
      const key = `actor:${actor.id}:pose`;
      if (win.autoKey) {
        const f = Math.round(sc.timeline.currentFrame || 0);
        const list = (sc.timeline.keyframes[key] || []).filter((k) => k.frame !== f);
        list.push({ frame: f, value: deepClone(actor.bonePose) });
        list.sort((a, b) => a.frame - b.frame);
        sc.timeline.keyframes[key] = list;
        clearTrackLiveEdit(sc, key);
      } else {
        markTrackLiveEdit(sc, key);
      }
    });
  },

  applyStarterPoseToActor(winId, actorId, presetId) {
    const s = get();
    const win = s.windows.find((w) => w.id === winId && w.kind === 'animation');
    const sub = get().getActiveSubScene(win);
    if (!win || !sub) return;
    const actor = sub.actors.find((a) => a.id === actorId);
    if (!actor || !actor.hasBones) return;
    get().pushAnimHistory(winId);
    const poseMap = buildPoseMapFromPreset(presetId, actor.boneInfos || []);
    get().updateActiveSubScene(winId, (sc) => {
      const target = sc.actors.find((a) => a.id === actorId);
      if (!target) return;
      target.bonePose = poseMap;
      const key = `actor:${target.id}:pose`;
      if (win.autoKey) {
        const f = Math.round(sc.timeline.currentFrame || 0);
        const list = (sc.timeline.keyframes[key] || []).filter((k) => k.frame !== f);
        list.push({ frame: f, value: deepClone(poseMap) });
        list.sort((a, b) => a.frame - b.frame);
        sc.timeline.keyframes[key] = list;
        clearTrackLiveEdit(sc, key);
      } else {
        markTrackLiveEdit(sc, key);
      }
    });
    get().showToast(`Start-Pose angewendet`, 'success');
  },

  // --- Paint Settings & Custom Texture Templates ---
  setPaintSettings(patch) {
    set(patch);
  },

  applyPaintedTextureToTarget(winId, dataUrl, presetId = null) {
    set((s) => {
      const nextWindows = s.windows.map((w) => {
        if (w.id === winId && w.paintTarget === 'bubble') {
          return { ...w, bubbleTextureDataUrl: dataUrl };
        }
        if (w.id === winId && w.standaloneObject) {
          return {
            ...w,
            standaloneObject: {
              ...w.standaloneObject,
              textureDataUrl: dataUrl,
              texturePresetId: presetId
            }
          };
        }
        return w;
      });

      const paintWin = nextWindows.find((w) => w.id === winId);
      if (paintWin && paintWin.sourceWindowId && paintWin.sourceObjectId) {
        const updatedWindows = nextWindows.map((w) => {
          if (w.id !== paintWin.sourceWindowId) return w;
          return {
            ...w,
            objects: w.objects.map((o) =>
              o.id === paintWin.sourceObjectId
                ? { ...o, textureDataUrl: dataUrl, texturePresetId: presetId }
                : o
            )
          };
        });
        return { windows: updatedWindows };
      }

      return { windows: nextWindows };
    });
  },

  saveCustomTexture(name, dataUrl) {
    if (!dataUrl) return null;
    const cleanName = (name || 'Eigene Textur').trim() || 'Eigene Textur';
    const item = {
      id: `ctex_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      name: cleanName,
      dataUrl
    };
    const next = [item, ...get().customTextures].slice(0, 24);
    saveCustomTextures(next);
    set({ customTextures: next });
    get().showToast(`Texturvorlage "${cleanName}" gespeichert`, 'success');
    return item;
  },

  deleteCustomTexture(id) {
    const next = get().customTextures.filter((t) => t.id !== id);
    saveCustomTextures(next);
    set({ customTextures: next });
  },

  saveCustomSticker(name, dataUrl, width = 256, height = 256) {
    if (!dataUrl) return null;
    const cleanName = (name || 'Eigener Sticker').trim() || 'Eigener Sticker';
    const item = {
      id: `cstk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      name: cleanName,
      dataUrl,
      width,
      height
    };
    const next = [item, ...get().customStickers].slice(0, 24);
    saveCustomStickers(next);
    set({
      customStickers: next,
      paintStickerId: item.id,
      paintTool: 'sticker',
      paintNavMode: 'paint'
    });
    get().showToast(`Sticker "${cleanName}" hochgeladen`, 'success');
    return item;
  },

  deleteCustomSticker(id) {
    const s = get();
    const next = s.customStickers.filter((st) => st.id !== id);
    saveCustomStickers(next);
    const patch = { customStickers: next };
    if (s.paintStickerId === id) {
      patch.paintStickerId = 'window';
    }
    set(patch);
  },

  // --- Model Window Undo/Redo & Scene Actions ---
  pushHistory() {
    const { objects, selectedId, past } = get();
    const snapshot = {
      objects: deepClone(objects),
      selectedId
    };
    const nextPast = [...past, snapshot];
    if (nextPast.length > MAX_HISTORY) nextPast.shift();
    set({ past: nextPast, future: [] });
  },

  undo() {
    const activeWin = get().getActiveWindow();
    if (activeWin?.kind === 'animation') {
      get().undoAnim(activeWin.id);
      return;
    }
    const { past, future, objects, selectedId } = get();
    if (past.length === 0) {
      get().showToast('Nichts zum Rückgängigmachen', 'muted');
      return;
    }
    const prev = past[past.length - 1];
    const nextPast = past.slice(0, -1);
    const nextFuture = [{ objects: deepClone(objects), selectedId }, ...future].slice(0, MAX_HISTORY);
    set({
      objects: deepClone(prev.objects),
      selectedId: prev.selectedId,
      past: nextPast,
      future: nextFuture,
      modalOp: null,
      fuseSelectedIds: []
    });
    get().showToast('Rückgängig (Strg+Z)', 'info');
  },

  redo() {
    const activeWin = get().getActiveWindow();
    if (activeWin?.kind === 'animation') {
      get().redoAnim(activeWin.id);
      return;
    }
    const { past, future, objects, selectedId } = get();
    if (future.length === 0) {
      get().showToast('Nichts zum Wiederherstellen', 'muted');
      return;
    }
    const next = future[0];
    const nextFuture = future.slice(1);
    const nextPast = [...past, { objects: deepClone(objects), selectedId }].slice(0, MAX_HISTORY);
    set({
      objects: deepClone(next.objects),
      selectedId: next.selectedId,
      past: nextPast,
      future: nextFuture,
      modalOp: null,
      fuseSelectedIds: []
    });
    get().showToast('Wiederhergestellt', 'info');
  },

  selectObject(id) {
    set({ selectedId: id || null });
  },

  setTransformMode(mode) {
    const s = get();
    if (mode === 'fuse') {
      const validIds = new Set(s.objects.map((o) => o.id));
      let nextFuse = s.fuseSelectedIds.filter((id) => validIds.has(id));
      if (nextFuse.length === 0 && s.selectedId && validIds.has(s.selectedId)) {
        nextFuse = [s.selectedId];
      }
      set({ transformMode: 'fuse', fuseSelectedIds: nextFuse, modalOp: null });
      return;
    }
    set({ transformMode: mode, fuseSelectedIds: [], modalOp: null });
  },

  setCutCapEnabled(enabled) {
    set({ cutCapEnabled: Boolean(enabled) });
  },

  setFuseColorMode(mode) {
    set({ fuseColorMode: mode === 'first' ? 'first' : 'preserve' });
  },

  toggleFuseCandidate(id) {
    if (!id) return;
    const s = get();
    if (!s.objects.some((o) => o.id === id)) return;
    const exists = s.fuseSelectedIds.includes(id);
    const nextIds = exists
      ? s.fuseSelectedIds.filter((x) => x !== id)
      : [...s.fuseSelectedIds, id];
    const nextSel = exists ? (nextIds[nextIds.length - 1] || s.selectedId) : id;
    set({ fuseSelectedIds: nextIds, selectedId: nextSel });
  },

  clearFuseSelection() {
    set({ fuseSelectedIds: [] });
  },

  cutSelectedObjectWithPlane(worldPlane) {
    const s = get();
    const obj = s.objects.find((o) => o.id === s.selectedId);
    if (!obj) {
      s.showToast('Bitte zuerst ein 3D-Objekt zum Schneiden auswählen', 'error');
      return false;
    }

    const res = sliceSceneObject(obj, worldPlane, s.cutCapEnabled);
    if (!res.ok) {
      s.showToast('Schnittlinie hat das ausgewählte Objekt nicht vollständig geteilt', 'muted');
      return false;
    }

    s.pushHistory();

    const makeUniqueName = (base, taken) => {
      let candidate = base;
      let n = 2;
      while (taken.has(candidate)) {
        candidate = `${base} ${n}`;
        n += 1;
      }
      taken.add(candidate);
      return candidate;
    };

    const otherObjects = s.objects.filter((o) => o.id !== obj.id);
    const takenNames = new Set(otherObjects.map((o) => o.name));
    const baseLabel = obj.name.replace(/\s*\(Teil [AB]\d*\)$/i, '');

    const makePiece = (pieceInfo, suffix) =>
      createObjectFromTemplate(
        'custom_mesh',
        {
          name: makeUniqueName(`${baseLabel} (Teil ${suffix})`, takenNames),
          position: pieceInfo.pivot,
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
          params: {
            assetId: pieceInfo.assetId,
            useOriginalMaterials: pieceInfo.useOriginalMaterials,
            meshOrigin: 'cut',
            partCount: pieceInfo.partCount
          },
          material: {
            color: pieceInfo.primaryColor || obj.material?.color || '#d9dde6',
            accentColor: obj.material?.accentColor || '#64748b',
            celSteps: obj.material?.celSteps ?? 3,
            shadowStrength: obj.material?.shadowStrength ?? 0.55
          },
          outline: {
            enabled: obj.outline?.enabled ?? true,
            thickness: obj.outline?.thickness ?? 0.028,
            color: obj.outline?.color || '#0b0c10'
          }
        },
        otherObjects
      );

    const objA = makePiece(res.pieceA, 'A');
    const objB = makePiece(res.pieceB, 'B');

    const idx = s.objects.findIndex((o) => o.id === obj.id);
    const nextObjects = [...s.objects];
    nextObjects.splice(idx, 1, objA, objB);

    set({
      objects: nextObjects,
      selectedId: objB.id,
      modalOp: null
    });
    get().showToast(`„${obj.name}“ in 2 getrennte Teile geschnitten`, 'success');
    return true;
  },

  fuseSelectedObjects() {
    const s = get();
    const byId = new Map(s.objects.map((o) => [o.id, o]));
    const targets = s.fuseSelectedIds.map((id) => byId.get(id)).filter(Boolean);

    if (targets.length < 2) {
      s.showToast('Bitte mindestens 2 Objekte nacheinander zum Fusionieren anklicken', 'error');
      return null;
    }

    const res = fuseSceneObjects(targets, s.fuseColorMode);
    if (!res.ok) {
      s.showToast('Objekte konnten nicht fusioniert werden', 'error');
      return null;
    }

    s.pushHistory();

    const primaryObj = targets[0];
    const targetIdSet = new Set(targets.map((o) => o.id));
    const remaining = s.objects.filter((o) => !targetIdSet.has(o.id));

    const fusedObj = createObjectFromTemplate(
      'custom_mesh',
      {
        name: `${primaryObj.name} Fusion`,
        position: res.fused.pivot,
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        params: {
          assetId: res.fused.assetId,
          useOriginalMaterials: res.fused.useOriginalMaterials,
          meshOrigin: 'fuse',
          partCount: res.fused.partCount
        },
        material: {
          color: res.fused.primaryColor || primaryObj.material?.color || '#d9dde6',
          accentColor: primaryObj.material?.accentColor || '#64748b',
          celSteps: primaryObj.material?.celSteps ?? 3,
          shadowStrength: primaryObj.material?.shadowStrength ?? 0.55
        },
        outline: {
          enabled: primaryObj.outline?.enabled ?? true,
          thickness: primaryObj.outline?.thickness ?? 0.028,
          color: primaryObj.outline?.color || '#0b0c10'
        }
      },
      remaining
    );

    const firstIdx = s.objects.findIndex((o) => targetIdSet.has(o.id));
    const nextObjects = [];
    let inserted = false;
    for (let i = 0; i < s.objects.length; i++) {
      const o = s.objects[i];
      if (targetIdSet.has(o.id)) {
        if (!inserted && i === firstIdx) {
          nextObjects.push(fusedObj);
          inserted = true;
        }
      } else {
        nextObjects.push(o);
      }
    }
    if (!inserted) nextObjects.push(fusedObj);

    set({
      objects: nextObjects,
      selectedId: fusedObj.id,
      fuseSelectedIds: [],
      transformMode: 'translate',
      modalOp: null
    });
    get().showToast(`${targets.length} Objekte zu „${fusedObj.name}“ fusioniert`, 'success');
    return fusedObj;
  },

  toggleSnap() {
    const next = !get().snapEnabled;
    set({ snapEnabled: next });
    get().showToast(next ? 'Raster-Snapping EIN' : 'Raster-Snapping AUS', 'info');
  },

  setSnapValues(patch) {
    set(patch);
  },

  setModalOp(modalOp) {
    set({ modalOp });
  },

  setLighting(patch) {
    set(patch);
  },

  setViewportFlags(patch) {
    set(patch);
  },

  setStats(fps, triCount) {
    set({ fps, triCount });
  },

  setOutlinerFilter(outlinerFilter) {
    set({ outlinerFilter });
  },

  setActiveModal(activeModal) {
    set({ activeModal });
  },

  setTheme(patch) {
    const nextTheme = { ...get().theme, ...patch };
    saveTheme(nextTheme);
    set({ theme: nextTheme });
  },

  resetTheme() {
    const nextTheme = { ...DEFAULT_THEME };
    saveTheme(nextTheme);
    set({ theme: nextTheme });
    get().showToast('Studio-Farben zurückgesetzt', 'info');
  },

  setFileSettings(patch) {
    const next = { ...get().fileSettings, ...patch };
    saveFileSettings(next);
    set({ fileSettings: next });
  },

  resetFileSettings() {
    const next = { ...DEFAULT_FILE_SETTINGS };
    saveFileSettings(next);
    set({ fileSettings: next });
    get().showToast('Speicher-, Export- & Foto-Pfade zurückgesetzt', 'info');
  },

  setKeybinding(actionId, binding) {
    if (!actionId || !binding?.key) return;
    const next = {
      ...get().keybindings,
      [actionId]: {
        key: String(binding.key).toLowerCase(),
        ctrl: Boolean(binding.ctrl),
        shift: Boolean(binding.shift),
        alt: Boolean(binding.alt)
      }
    };
    saveKeybindings(next);
    set({ keybindings: next });
  },

  resetKeybinding(actionId) {
    const def = KEYBINDING_DEFS.find((d) => d.id === actionId);
    if (!def) return;
    const next = { ...get().keybindings, [actionId]: { ...def.defaultBinding } };
    saveKeybindings(next);
    set({ keybindings: next });
  },

  resetAllKeybindings() {
    const next = getDefaultKeybindings();
    saveKeybindings(next);
    set({ keybindings: next });
    get().showToast('Alle Keybindings auf Standard zurückgesetzt', 'info');
  },

  addObject(type, overrides = {}) {
    get().pushHistory();
    const existing = get().objects;
    const obj = createObjectFromTemplate(type, overrides, existing);
    set({
      objects: [...existing, obj],
      selectedId: obj.id
    });
    get().showToast(`${obj.name} hinzugefügt`, 'success');
    return obj;
  },

  addImportedObject(assetInfo) {
    const s = get();
    // Ensure we add to a model window; if currently in Paint, switch to lastModelWindowId first
    const activeWin = s.getActiveWindow();
    if (activeWin?.kind !== 'model' && s.lastModelWindowId) {
      s.switchWindow(s.lastModelWindowId);
    }

    const obj = get().addObject('imported', {
      name: assetInfo.name,
      params: {
        assetId: assetInfo.assetId,
        fileName: assetInfo.fileName,
        format: assetInfo.format,
        useOriginalMaterials: true,
        smoothShading: false
      },
      material: { color: '#ffffff', accentColor: '#64748b', celSteps: 3, shadowStrength: 0.5 },
      outline: { enabled: true, thickness: 0.008, color: '#0b0c10' }
    });
    get().showToast(`Importiert: ${obj.name} (${assetInfo.format}, ${assetInfo.triCount.toLocaleString('de-DE')} Tris)`, 'success');
    return obj;
  },

  duplicateSelected() {
    const { selectedId, objects } = get();
    const src = objects.find((o) => o.id === selectedId);
    if (!src) return null;

    get().pushHistory();
    const copy = deepClone(src);
    copy.id = nextObjectId();
    const existingNames = new Set(objects.map((o) => o.name));
    let n = 2;
    let candidate = `${src.name} Kopie`;
    while (existingNames.has(candidate)) {
      candidate = `${src.name} Kopie ${n}`;
      n += 1;
    }
    copy.name = candidate;
    copy.position = [
      Number((src.position[0] + 0.6).toFixed(3)),
      src.position[1],
      Number((src.position[2] + 0.6).toFixed(3))
    ];

    set({
      objects: [...objects, copy],
      selectedId: copy.id
    });
    get().showToast(`${copy.name} dupliziert (Shift+D)`, 'success');
    return copy;
  },

  deleteObject(id) {
    const { objects, selectedId } = get();
    const target = objects.find((o) => o.id === id);
    if (!target) return;
    get().pushHistory();
    const nextObjects = objects.filter((o) => o.id !== id);
    const nextSelected = selectedId === id ? (nextObjects[0]?.id || null) : selectedId;
    const nextFuseIds = get().fuseSelectedIds.filter((fid) => fid !== id);
    set({
      objects: nextObjects,
      selectedId: nextSelected,
      fuseSelectedIds: nextFuseIds,
      modalOp: null
    });
    get().showToast(`${target.name} gelöscht`, 'info');
  },

  deleteSelected() {
    const { selectedId } = get();
    if (!selectedId) return;
    get().deleteObject(selectedId);
  },

  updateObject(id, patchOrUpdater, recordHistory = false) {
    const { objects } = get();
    const idx = objects.findIndex((o) => o.id === id);
    if (idx === -1) return;

    if (recordHistory) {
      get().pushHistory();
    }

    const current = objects[idx];
    const updated =
      typeof patchOrUpdater === 'function'
        ? patchOrUpdater(deepClone(current))
        : { ...current, ...patchOrUpdater };

    const nextObjects = objects.slice();
    nextObjects[idx] = updated;
    set({ objects: nextObjects });
  },

  clearScene() {
    get().pushHistory();
    set({ objects: [], selectedId: null, fuseSelectedIds: [], modalOp: null });
    get().showToast('Leere Szene erstellt', 'info');
  },

  loadStarterScene() {
    get().pushHistory();
    const starter = buildStarterObjects();
    set({
      objects: starter,
      selectedId: starter[1]?.id || null,
      fuseSelectedIds: [],
      modalOp: null
    });
    get().showToast('Anime-Straßenecke geladen', 'success');
  },

  async exportProjectJSON() {
    const s = get();
    const syncedWindows = syncActiveModelWindowInArray(s);
    const scope = s.fileSettings?.saveScope === 'active_window' ? 'active_window' : 'project';

    const sanitizeWindowForSave = (win) => {
      const copy = deepClone(win);
      if (copy.kind === 'model' || copy.kind === 'animation') {
        copy.past = [];
        copy.future = [];
      }
      if (copy.kind === 'animation' && Array.isArray(copy.subScenes)) {
        for (const sc of copy.subScenes) {
          if (sc.timeline) sc.timeline.liveEdits = null;
        }
      }
      return copy;
    };

    let windowsToSave = [];
    let savedActiveId = s.activeWindowId;
    let savedLastModelId = s.lastModelWindowId;

    if (scope === 'active_window') {
      const activeWin = syncedWindows.find((w) => w.id === s.activeWindowId) || syncedWindows[0];
      if (activeWin) {
        const copy = sanitizeWindowForSave(activeWin);
        // If saving a Paint window linked to a Model object on its own, make it self-contained
        if (copy.kind === 'paint' && copy.paintTarget === 'object' && !copy.standaloneObject && copy.sourceWindowId && copy.sourceObjectId) {
          const linkedObj = s.getObjectForPaintWindow(activeWin);
          if (linkedObj) {
            copy.standaloneObject = deepClone(linkedObj);
            copy.sourceWindowId = null;
            copy.sourceObjectId = null;
          }
        }
        windowsToSave = [copy];
        savedActiveId = copy.id;
        savedLastModelId = copy.kind === 'model' ? copy.id : null;
      }
    } else {
      windowsToSave = syncedWindows.map(sanitizeWindowForSave);
    }

    // Collect all model/standalone/snapshot objects so custom & imported mesh assets are preserved
    const allObjectsForAssets = [];
    const rigAssetIds = new Set();

    for (const w of windowsToSave) {
      if (w.kind === 'model' && Array.isArray(w.objects)) {
        for (const o of w.objects) allObjectsForAssets.push(o);
      } else if (w.kind === 'paint' && w.standaloneObject) {
        allObjectsForAssets.push(w.standaloneObject);
      } else if (w.kind === 'animation' && Array.isArray(w.subScenes)) {
        for (const sc of w.subScenes) {
          for (const actor of sc.actors || []) {
            if (actor.sourceKind === 'model_snapshot' && actor.modelSnapshot) {
              allObjectsForAssets.push(actor.modelSnapshot);
            } else if (actor.sourceKind === 'rigged' && actor.rigAssetId) {
              rigAssetIds.add(actor.rigAssetId);
            }
          }
        }
      }
    }

    const customAssets = serializeAssetsForObjects(allObjectsForAssets);

    let riggedAssets = {};
    if (rigAssetIds.size > 0) {
      const { serializeRiggedAssetsForIds } = await import('./anim/riggedLoader.js');
      riggedAssets = serializeRiggedAssetsForIds(Array.from(rigAssetIds));
    }

    // Also include top-level objects/lighting from the primary Model window (if present) for compatibility
    const primaryModel =
      windowsToSave.find((w) => w.kind === 'model' && w.id === savedActiveId) ||
      windowsToSave.find((w) => w.kind === 'model' && w.id === savedLastModelId) ||
      windowsToSave.find((w) => w.kind === 'model') ||
      null;

    return JSON.stringify(
      {
        app: 'AAPimation',
        version: 4,
        saveScope: scope,
        activeWindowId: savedActiveId,
        lastModelWindowId: savedLastModelId,
        windows: windowsToSave,
        lighting: primaryModel
          ? {
              lightAzimuth: primaryModel.lightAzimuth ?? 42,
              lightElevation: primaryModel.lightElevation ?? 54,
              lightIntensity: primaryModel.lightIntensity ?? 1.35,
              ambientIntensity: primaryModel.ambientIntensity ?? 0.55
            }
          : {
              lightAzimuth: s.lightAzimuth,
              lightElevation: s.lightElevation,
              lightIntensity: s.lightIntensity,
              ambientIntensity: s.ambientIntensity
            },
        objects: primaryModel ? primaryModel.objects : [],
        customAssets,
        riggedAssets
      },
      null,
      2
    );
  },

  async importProjectJSON(raw) {
    const parsed = JSON.parse(raw);
    const hasWindows = parsed && Array.isArray(parsed.windows) && parsed.windows.length > 0;
    const hasLegacyObjects = parsed && Array.isArray(parsed.objects);

    if (!hasWindows && !hasLegacyObjects) {
      throw new Error('Ungültiges AAPimation-Projektformat');
    }

    if (parsed.customAssets) {
      deserializeAssets(parsed.customAssets);
    }
    if (parsed.riggedAssets && Object.keys(parsed.riggedAssets).length > 0) {
      const { deserializeRiggedAssets } = await import('./anim/riggedLoader.js');
      deserializeRiggedAssets(parsed.riggedAssets);
    }

    const normalizeWindow = (win) => {
      const w = deepClone(win);
      if (w.kind === 'model') {
        w.objects = Array.isArray(w.objects) ? w.objects : [];
        w.selectedId = w.selectedId || w.objects[0]?.id || null;
        w.past = [];
        w.future = [];
        w.lightAzimuth = w.lightAzimuth ?? 42;
        w.lightElevation = w.lightElevation ?? 54;
        w.lightIntensity = w.lightIntensity ?? 1.35;
        w.ambientIntensity = w.ambientIntensity ?? 0.55;
      } else if (w.kind === 'paint' && w.paintTarget === 'bubble') {
        w.bubblePreviewShape = ['sphere', 'cube', 'plane'].includes(w.bubblePreviewShape)
          ? w.bubblePreviewShape
          : 'sphere';
        w.bubbleTilePreview = Boolean(w.bubbleTilePreview);
        w.bubbleAiPrompt = typeof w.bubbleAiPrompt === 'string' ? w.bubbleAiPrompt : '';
        w.bubbleAiStyle = typeof w.bubbleAiStyle === 'number' ? w.bubbleAiStyle : 30;
        w.bubbleAiSeamless = w.bubbleAiSeamless !== false;
        w.bubbleAiOverlay = null;
      } else if (w.kind === 'animation') {
        w.subScenes = Array.isArray(w.subScenes) && w.subScenes.length > 0 ? w.subScenes : [createSubScene('Szene 1')];
        for (const sc of w.subScenes) {
          if (!sc.globalLight) {
            sc.globalLight = { enabled: true, azimuth: 42, elevation: 52, intensity: 1.25, ambient: 0.45, color: '#fff8ee' };
          } else if (sc.globalLight.enabled === undefined) {
            sc.globalLight.enabled = true;
          }
          if (!Array.isArray(sc.cameras) || sc.cameras.length === 0) {
            sc.cameras = [createAnimCamera('Hauptkamera', true)];
          }
          for (const c of sc.cameras) {
            if (!c.captureMode) c.captureMode = 'video';
          }
          if (!sc.timeline) {
            sc.timeline = { fps: 24, durationFrames: 120, currentFrame: 0, loop: true, cameraCuts: [], keyframes: {} };
          }
          if (!sc.timeline.keyframes) sc.timeline.keyframes = {};
          sc.timeline.liveEdits = null;
          for (const actor of sc.actors || []) {
            if (!actor.morphWeights || typeof actor.morphWeights !== 'object') actor.morphWeights = {};
            if (!Array.isArray(actor.hiddenMeshParts)) actor.hiddenMeshParts = [];
          }
        }
        w.activeSubSceneId = w.subScenes.some((sc) => sc.id === w.activeSubSceneId)
          ? w.activeSubSceneId
          : w.subScenes[0].id;
        w.viewSource = w.viewSource || 'view';
        w.toolMode = w.toolMode || 'object';
        w.gizmoMode = w.gizmoMode || 'translate';
        w.rightTab = w.rightTab || 'inspector';
        w.past = [];
        w.future = [];
      }
      return w;
    };

    // Legacy v1-v3 project file (Model objects only)
    if (!hasWindows) {
      get().pushHistory();
      set((s) => ({
        objects: parsed.objects,
        selectedId: parsed.objects[0]?.id || null,
        fuseSelectedIds: [],
        ...(parsed.lighting || {}),
        modalOp: null,
        assetRevision: (s.assetRevision || 0) + 1
      }));
      get().showToast(`Projekt geladen (${parsed.objects.length} Objekte)`, 'success');
      return;
    }

    const loadedWindows = parsed.windows.map(normalizeWindow);
    const isSingleWindowSave = parsed.saveScope === 'active_window' && loadedWindows.length === 1;

    if (isSingleWindowSave) {
      const s = get();
      const syncedWindows = syncActiveModelWindowInArray(s);
      const single = loadedWindows[0];
      const curActive = syncedWindows.find((w) => w.id === s.activeWindowId);

      // If single saved window is a Model window and user is currently on a Model window, load into it (with Undo!)
      if (single.kind === 'model' && curActive?.kind === 'model') {
        get().pushHistory();
        set({
          objects: single.objects,
          selectedId: single.selectedId,
          fuseSelectedIds: [],
          lightAzimuth: single.lightAzimuth,
          lightElevation: single.lightElevation,
          lightIntensity: single.lightIntensity,
          ambientIntensity: single.ambientIntensity,
          modalOp: null,
          assetRevision: (s.assetRevision || 0) + 1
        });
        get().showToast(`Model-Fenster „${single.title || 'Model'}“ geladen (${single.objects.length} Objekte)`, 'success');
        return;
      }

      // Otherwise open the saved single window as a fresh tab alongside existing windows and switch to it
      single.id = nextWindowId(single.kind === 'animation' ? 'win_anim' : single.kind === 'paint' ? 'win_paint' : 'win_model');
      const curIdx = syncedWindows.findIndex((w) => w.id === s.activeWindowId);
      const insertAt = curIdx >= 0 ? curIdx + 1 : syncedWindows.length;
      const nextWindows = [...syncedWindows];
      nextWindows.splice(insertAt, 0, single);

      const patch = {
        windows: nextWindows,
        activeWindowId: single.id,
        modalOp: null,
        fuseSelectedIds: [],
        animPlaying: false,
        assetRevision: (s.assetRevision || 0) + 1
      };
      if (single.kind === 'model') {
        patch.lastModelWindowId = single.id;
        patch.objects = single.objects;
        patch.selectedId = single.selectedId;
        patch.past = [];
        patch.future = [];
        patch.lightAzimuth = single.lightAzimuth;
        patch.lightElevation = single.lightElevation;
        patch.lightIntensity = single.lightIntensity;
        patch.ambientIntensity = single.ambientIntensity;
      }
      set(patch);
      get().showToast(`Fenster „${single.title || single.kind}“ geladen`, 'success');
      return;
    }

    // Full Project load: restore all windows (Model, Paint, Animation)
    // Guarantee at least one Model window exists
    if (!loadedWindows.some((w) => w.kind === 'model')) {
      loadedWindows.unshift({
        id: nextWindowId('win_model'),
        kind: 'model',
        title: 'Model',
        objects: [],
        selectedId: null,
        past: [],
        future: [],
        lightAzimuth: 42,
        lightElevation: 54,
        lightIntensity: 1.35,
        ambientIntensity: 0.55
      });
    }

    const nextActiveId = loadedWindows.some((w) => w.id === parsed.activeWindowId)
      ? parsed.activeWindowId
      : loadedWindows[0].id;
    const nextLastModel =
      loadedWindows.find((w) => w.kind === 'model' && w.id === nextActiveId) ||
      loadedWindows.find((w) => w.kind === 'model' && w.id === parsed.lastModelWindowId) ||
      loadedWindows.find((w) => w.kind === 'model');

    set((s) => ({
      windows: loadedWindows,
      activeWindowId: nextActiveId,
      lastModelWindowId: nextLastModel.id,
      objects: nextLastModel.objects,
      selectedId: nextLastModel.selectedId,
      past: [],
      future: [],
      lightAzimuth: nextLastModel.lightAzimuth,
      lightElevation: nextLastModel.lightElevation,
      lightIntensity: nextLastModel.lightIntensity,
      ambientIntensity: nextLastModel.ambientIntensity,
      fuseSelectedIds: [],
      modalOp: null,
      animPlaying: false,
      assetRevision: (s.assetRevision || 0) + 1
    }));

    const counts = {
      model: loadedWindows.filter((w) => w.kind === 'model').length,
      paint: loadedWindows.filter((w) => w.kind === 'paint').length,
      animation: loadedWindows.filter((w) => w.kind === 'animation').length
    };
    const parts = [];
    if (counts.model) parts.push(`${counts.model} Model`);
    if (counts.paint) parts.push(`${counts.paint} Zeichnen`);
    if (counts.animation) parts.push(`${counts.animation} Animation`);
    get().showToast(`Gesamtes Projekt geladen (${parts.join(', ')})`, 'success');
  }
}));
