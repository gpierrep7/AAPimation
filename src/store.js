import { TEMPLATE_MAP } from './geometry/catalog.js';

const THEME_STORAGE_KEY = 'aapimation_theme_v1';
const CUSTOM_TEXTURES_KEY = 'aapimation_custom_textures_v1';
const MAX_HISTORY = 60;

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
      celSteps: overrides.material?.celSteps ?? 3,
      shadowStrength: overrides.material?.shadowStrength ?? 0.55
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
    name: 'Jap. Strommast',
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
  transformMode: 'translate',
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
  paintTool: 'brush', // brush | ink | airbrush | eraser | fill | eyedropper | line | stamp
  paintColor: '#e85d75',
  paintSize: 22,
  paintOpacity: 1.0,
  paintHardness: 0.85,
  paintSymmetryX: false,
  paintStampShape: 'star', // circle | square | star | window | stripes
  paintNavMode: 'paint', // paint | orbit
  customTextures: loadCustomTextures(),

  // Stats
  fps: 60,
  triCount: 0,

  // UI Filters / Modals
  outlinerFilter: '',
  activeModal: null, // null | 'settings' | 'shortcuts' | 'new-paint-window'
  toast: null,

  // Theme (persisted)
  theme: loadSavedTheme(),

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
      modalOp: null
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
          useOriginalMaterials: true
        },
        material: { color: '#ffffff', accentColor: '#64748b', celSteps: 3, shadowStrength: 0.5 },
        outline: { enabled: true, thickness: 0.02, color: '#0b0c10' }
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
      bubbleTextureDataUrl: null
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
      modalOp: null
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
      modalOp: null
    });
    get().showToast('Rückgängig (Strg+Z)', 'info');
  },

  redo() {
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
      modalOp: null
    });
    get().showToast('Wiederhergestellt', 'info');
  },

  selectObject(id) {
    set({ selectedId: id || null });
  },

  setTransformMode(mode) {
    set({ transformMode: mode });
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
        useOriginalMaterials: true
      },
      material: { color: '#ffffff', accentColor: '#64748b', celSteps: 3, shadowStrength: 0.5 },
      outline: { enabled: true, thickness: 0.02, color: '#0b0c10' }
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
    set({
      objects: nextObjects,
      selectedId: nextSelected,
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
    set({ objects: [], selectedId: null, modalOp: null });
    get().showToast('Leere Szene erstellt', 'info');
  },

  loadStarterScene() {
    get().pushHistory();
    const starter = buildStarterObjects();
    set({
      objects: starter,
      selectedId: starter[1]?.id || null,
      modalOp: null
    });
    get().showToast('Anime-Straßenecke geladen', 'success');
  },

  exportProjectJSON() {
    const { objects, lightAzimuth, lightElevation, lightIntensity, ambientIntensity } = get();
    return JSON.stringify(
      {
        app: 'AAPimation',
        version: 2,
        lighting: { lightAzimuth, lightElevation, lightIntensity, ambientIntensity },
        objects
      },
      null,
      2
    );
  },

  importProjectJSON(raw) {
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.objects)) {
      throw new Error('Ungültiges AAPimation-Projektformat');
    }
    get().pushHistory();
    set({
      objects: parsed.objects,
      selectedId: parsed.objects[0]?.id || null,
      ...(parsed.lighting || {}),
      modalOp: null
    });
    get().showToast(`Projekt geladen (${parsed.objects.length} Objekte)`, 'success');
  }
}));
