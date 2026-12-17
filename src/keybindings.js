// Central customizable Keybindings registry for Model, Paint, and Animation modes.

export const KEYBINDINGS_STORAGE_KEY = 'aapimation_keybindings_v1';

export const KEYBINDING_CATEGORIES = [
  { id: 'model', label: '🧊 Model-Modus' },
  { id: 'paint', label: '🎨 Zeichenmodus' },
  { id: 'anim', label: '🎬 Animations-Studio' }
];

export const KEYBINDING_DEFS = [
  // --- Model Mode ---
  { id: 'model.select', category: 'model', label: 'Auswahl-Werkzeug', defaultBinding: { key: 'v', ctrl: false, shift: false, alt: false } },
  { id: 'model.translate', category: 'model', label: 'Bewegen', defaultBinding: { key: 'g', ctrl: false, shift: false, alt: false } },
  { id: 'model.rotate', category: 'model', label: 'Drehen', defaultBinding: { key: 'r', ctrl: false, shift: false, alt: false } },
  { id: 'model.scale', category: 'model', label: 'Skalieren', defaultBinding: { key: 's', ctrl: false, shift: false, alt: false } },
  { id: 'model.cut', category: 'model', label: 'Schneiden', defaultBinding: { key: 'c', ctrl: false, shift: false, alt: false } },
  { id: 'model.fuse', category: 'model', label: 'Fusionieren', defaultBinding: { key: 'm', ctrl: false, shift: false, alt: false } },
  { id: 'model.focus', category: 'model', label: 'Auf Auswahl fokussieren', defaultBinding: { key: 'f', ctrl: false, shift: false, alt: false } },
  { id: 'model.duplicate', category: 'model', label: 'Auswahl duplizieren', defaultBinding: { key: 'd', ctrl: false, shift: true, alt: false } },
  { id: 'model.delete', category: 'model', label: 'Auswahl löschen', defaultBinding: { key: 'x', ctrl: false, shift: false, alt: false } },
  { id: 'model.undo', category: 'model', label: 'Rückgängig', defaultBinding: { key: 'z', ctrl: true, shift: false, alt: false } },
  { id: 'model.redo', category: 'model', label: 'Wiederherstellen', defaultBinding: { key: 'y', ctrl: true, shift: false, alt: false } },

  // --- Paint Mode ---
  { id: 'paint.undo', category: 'paint', label: 'Pinsel Rückgängig', defaultBinding: { key: 'z', ctrl: true, shift: false, alt: false } },
  { id: 'paint.redo', category: 'paint', label: 'Pinsel Wiederherstellen', defaultBinding: { key: 'y', ctrl: true, shift: false, alt: false } },
  { id: 'paint.confirm', category: 'paint', label: 'Sticker / Auswahl / Kurve bestätigen', defaultBinding: { key: 'enter', ctrl: false, shift: false, alt: false } },
  { id: 'paint.cancel', category: 'paint', label: 'Aktion abbrechen', defaultBinding: { key: 'escape', ctrl: false, shift: false, alt: false } },
  { id: 'paint.stepBack', category: 'paint', label: 'Letzten Punkt entfernen', defaultBinding: { key: 'backspace', ctrl: false, shift: false, alt: false } },

  // --- Animation Mode ---
  { id: 'anim.playPause', category: 'anim', label: 'Abspielen / Pause', defaultBinding: { key: ' ', ctrl: false, shift: false, alt: false } },
  { id: 'anim.nextFrame', category: 'anim', label: 'Nächster Frame', defaultBinding: { key: 'arrowright', ctrl: false, shift: false, alt: false } },
  { id: 'anim.prevFrame', category: 'anim', label: 'Vorheriger Frame', defaultBinding: { key: 'arrowleft', ctrl: false, shift: false, alt: false } },
  { id: 'anim.keyframe', category: 'anim', label: 'Keyframe setzen', defaultBinding: { key: 'k', ctrl: false, shift: false, alt: false } },
  { id: 'anim.togglePose', category: 'anim', label: 'Objekt- / Knochen-Modus wechseln', defaultBinding: { key: 'p', ctrl: false, shift: false, alt: false } },
  { id: 'anim.translate', category: 'anim', label: 'Gizmo: Bewegen', defaultBinding: { key: 'g', ctrl: false, shift: false, alt: false } },
  { id: 'anim.rotate', category: 'anim', label: 'Gizmo: Drehen', defaultBinding: { key: 'r', ctrl: false, shift: false, alt: false } },
  { id: 'anim.scale', category: 'anim', label: 'Gizmo: Skalieren', defaultBinding: { key: 's', ctrl: false, shift: false, alt: false } },
  { id: 'anim.takePhoto', category: 'anim', label: 'Foto aufnehmen (Foto-Kamera)', defaultBinding: { key: 'f12', ctrl: false, shift: false, alt: false } },
  { id: 'anim.undo', category: 'anim', label: 'Rückgängig', defaultBinding: { key: 'z', ctrl: true, shift: false, alt: false } },
  { id: 'anim.redo', category: 'anim', label: 'Wiederherstellen', defaultBinding: { key: 'y', ctrl: true, shift: false, alt: false } },
  { id: 'anim.delete', category: 'anim', label: 'Ausgewähltes Element löschen', defaultBinding: { key: 'delete', ctrl: false, shift: false, alt: false } }
];

export function getDefaultKeybindings() {
  const map = {};
  for (const def of KEYBINDING_DEFS) {
    map[def.id] = { ...def.defaultBinding };
  }
  return map;
}

export function loadSavedKeybindings() {
  const defaults = getDefaultKeybindings();
  try {
    const raw = localStorage.getItem(KEYBINDINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaults;
    for (const def of KEYBINDING_DEFS) {
      const b = parsed[def.id];
      if (b && typeof b.key === 'string' && b.key.length > 0) {
        defaults[def.id] = {
          key: b.key.toLowerCase(),
          ctrl: Boolean(b.ctrl),
          shift: Boolean(b.shift),
          alt: Boolean(b.alt)
        };
      }
    }
    return defaults;
  } catch {
    return defaults;
  }
}

export function saveKeybindings(bindings) {
  try {
    localStorage.setItem(KEYBINDINGS_STORAGE_KEY, JSON.stringify(bindings));
  } catch {
    // ignore storage errors
  }
}

function normalizeEventKey(e) {
  if (!e) return '';
  if (e.code === 'Space' || e.key === ' ') return ' ';
  return String(e.key || '').toLowerCase();
}

/**
 * Converts a live KeyboardEvent into a storable binding object,
 * returning null if only a modifier key was pressed.
 */
export function bindingFromKeyboardEvent(e) {
  const k = normalizeEventKey(e);
  if (!k || k === 'control' || k === 'shift' || k === 'alt' || k === 'meta' || k === 'dead') {
    return null;
  }
  return {
    key: k,
    ctrl: Boolean(e.ctrlKey || e.metaKey),
    shift: Boolean(e.shiftKey),
    alt: Boolean(e.altKey)
  };
}

/**
 * Checks whether a KeyboardEvent matches a configured binding.
 */
export function matchesKeybinding(e, binding, opts = {}) {
  if (!e || !binding || !binding.key) return false;
  const evKey = normalizeEventKey(e);
  if (evKey !== String(binding.key).toLowerCase()) return false;
  const evCtrl = Boolean(e.ctrlKey || e.metaKey);
  const evShift = Boolean(e.shiftKey);
  const evAlt = Boolean(e.altKey);

  if (evCtrl !== Boolean(binding.ctrl)) return false;
  if (evAlt !== Boolean(binding.alt)) return false;
  if (!opts.ignoreShift && evShift !== Boolean(binding.shift)) return false;
  return true;
}

const PRETTY_KEYS = {
  ' ': 'Leertaste',
  arrowleft: '←',
  arrowright: '→',
  arrowup: '↑',
  arrowdown: '↓',
  enter: 'Enter',
  escape: 'Esc',
  backspace: 'Rücktaste',
  delete: 'Entf',
  tab: 'Tab'
};

export function formatKeybinding(binding) {
  if (!binding || !binding.key) return '—';
  const parts = [];
  if (binding.ctrl) parts.push('Strg');
  if (binding.alt) parts.push('Alt');
  if (binding.shift) parts.push('Shift');
  const k = String(binding.key).toLowerCase();
  const label = PRETTY_KEYS[k] || (k.length === 1 ? k.toUpperCase() : k.toUpperCase());
  parts.push(label);
  return parts.join(' + ');
}

export function bindingSignature(binding) {
  if (!binding || !binding.key) return '';
  return `${binding.ctrl ? 'C' : ''}${binding.alt ? 'A' : ''}${binding.shift ? 'S' : ''}:${String(binding.key).toLowerCase()}`;
}

/**
 * Finds duplicate bindings within the same mode category.
 * Returns a Set of actionIds that share a binding with another action in the same category.
 */
export function findKeybindingConflicts(bindings) {
  const conflicts = new Set();
  for (const cat of KEYBINDING_CATEGORIES) {
    const bySig = new Map();
    for (const def of KEYBINDING_DEFS) {
      if (def.category !== cat.id) continue;
      const sig = bindingSignature(bindings[def.id] || def.defaultBinding);
      if (!sig) continue;
      if (!bySig.has(sig)) bySig.set(sig, []);
      bySig.get(sig).push(def.id);
    }
    for (const ids of bySig.values()) {
      if (ids.length > 1) {
        for (const id of ids) conflicts.add(id);
      }
    }
  }
  return conflicts;
}
