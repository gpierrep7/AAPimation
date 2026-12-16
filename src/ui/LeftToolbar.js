import { store } from '../store.js';
import { TEMPLATE_CATALOG } from '../geometry/catalog.js';

const ICONS = {
  box: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 9h16M9 4v16"/>',
  cylinder: '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v12c0 1.66 3.13 3 7 3s7-1.34 7-3V6"/>',
  sphere: '<circle cx="12" cy="12" r="8"/><ellipse cx="12" cy="12" rx="8" ry="3.2"/><path d="M12 4v16"/>',
  plane: '<path d="M3 15l9-5 9 5-9 5-9-5z"/>',
  extrude: '<path d="M5 19V7h6v6h8v6H5z"/>',
  building: '<rect x="5" y="3" width="14" height="18" rx="1"/><path d="M9 7h2M13 7h2M9 11h2M13 11h2M10 21v-4h4v4"/>',
  roof: '<path d="M3 13l9-7 9 7"/><path d="M5 12v7h14v-7"/>',
  stairs: '<path d="M4 19h16v-4h-4v-4h-4V7H8V4H4v15z"/>',
  chair: '<path d="M7 4v9h10M7 13v7M17 13v7M7 8h8"/>',
  tree: '<path d="M12 21v-7"/><circle cx="12" cy="9" r="5"/><circle cx="8" cy="11" r="3"/><circle cx="16" cy="11" r="3"/>',
  utility_pole: '<path d="M12 3v18M6 7h12M7 11h10M9 7l3 3 3-3"/>',
  streetlamp: '<path d="M9 21h6M12 21V6a3 3 0 0 1 3-3h3"/><path d="M15 6h5l-1 3h-3l-1-3z"/><path d="M16.5 11.5v1M18.5 11.5v1"/>',
  rock: '<path d="M4 17l3-9 5-3 6 4 2 8H4z"/>'
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function initLeftToolbar(container, onTriggerImport) {
  function render() {
    const state = store.getState();
    const prims = TEMPLATE_CATALOG.filter((t) => !t.hideFromPalette && t.category === 'Grundformen');
    const prefabs = TEMPLATE_CATALOG.filter((t) => !t.hideFromPalette && t.category === 'Vorfertigungen');
    const selectedObj = state.objects.find((o) => o.id === state.selectedId) || null;
    const byId = new Map(state.objects.map((o) => [o.id, o]));
    const fuseObjs = state.fuseSelectedIds.map((id) => byId.get(id)).filter(Boolean);

    let contextPanelHtml = '';
    if (state.transformMode === 'cut') {
      contextPanelHtml = `
        <div class="tool-options-card">
          <div class="tool-options-head">
            <span>✂ Schneiden</span>
            <span class="tool-options-target">${selectedObj ? escapeHtml(selectedObj.name) : 'Kein Objekt'}</span>
          </div>
          <div class="tool-options-row">
            <span class="control-label">Schnittfläche</span>
            <div class="segmented-toggle">
              <button type="button" class="seg-btn ${state.cutCapEnabled ? 'active' : ''}" data-cut-cap="1" title="Schnittfläche automatisch massiv schließen">Massiv</button>
              <button type="button" class="seg-btn ${!state.cutCapEnabled ? 'active' : ''}" data-cut-cap="0" title="Schnittkante offen/hohl lassen">Offen</button>
            </div>
          </div>
          <div class="tool-options-hint">
            ${
              selectedObj
                ? 'Linie über das ausgewählte Objekt ziehen (Shift = 0°/45°/90°).'
                : 'Wähle zuerst ein 3D-Objekt im Szenen-Baum oder per Auswahl-Werkzeug.'
            }
          </div>
        </div>
      `;
    } else if (state.transformMode === 'fuse') {
      contextPanelHtml = `
        <div class="tool-options-card fuse-card">
          <div class="tool-options-head">
            <span>⊕ Fusionieren</span>
            <span class="count-badge">${fuseObjs.length} gewählt</span>
          </div>
          <div class="tool-options-row">
            <span class="control-label">Farben</span>
            <div class="segmented-toggle">
              <button type="button" class="seg-btn ${state.fuseColorMode === 'preserve' ? 'active' : ''}" data-fuse-color="preserve" title="Einzelteil-Farben bei gemeinsamem Cel-Shading behalten">Einzelteile</button>
              <button type="button" class="seg-btn ${state.fuseColorMode === 'first' ? 'active' : ''}" data-fuse-color="first" title="Farbe des ersten Objekts übernehmen">1. Objekt</button>
            </div>
          </div>
          ${
            fuseObjs.length > 0
              ? `
            <div class="fuse-queue-chips">
              ${fuseObjs
                .map(
                  (o, idx) => `
                <button type="button" class="fuse-chip" data-fuse-remove="${o.id}" title="Aus Auswahl entfernen">
                  <span class="fuse-order-badge">${idx + 1}</span>
                  <span class="fuse-chip-name">${escapeHtml(o.name)}</span>
                  <span class="fuse-chip-x">×</span>
                </button>
              `
                )
                .join('')}
            </div>
          `
              : `<div class="tool-options-hint">Klicke 2 oder mehr Objekte nacheinander an.</div>`
          }
          <div class="fuse-action-row">
            <button type="button" id="btn-exec-fuse" class="btn btn-primary" style="flex:1;justify-content:center;" ${fuseObjs.length < 2 ? 'disabled' : ''}>
              Fusionieren${fuseObjs.length >= 2 ? ` (${fuseObjs.length})` : ''}
            </button>
            <button type="button" id="btn-clear-fuse" class="btn btn-compact" ${fuseObjs.length === 0 ? 'disabled' : ''} title="Fusions-Auswahl leeren">Leeren</button>
          </div>
        </div>
      `;
    }

    container.innerHTML = `
      <div>
        <div class="section-label"><span>Werkzeuge</span></div>
        <div class="tool-grid">
          <button type="button" class="tool-btn ${state.transformMode === 'select' ? 'active' : ''}" data-mode="select">
            <span class="tool-btn-left">Auswahl</span><span class="tool-kbd">V</span>
          </button>
          <button type="button" class="tool-btn ${state.transformMode === 'translate' ? 'active' : ''}" data-mode="translate">
            <span class="tool-btn-left">Bewegen</span><span class="tool-kbd">G</span>
          </button>
          <button type="button" class="tool-btn ${state.transformMode === 'rotate' ? 'active' : ''}" data-mode="rotate">
            <span class="tool-btn-left">Drehen</span><span class="tool-kbd">R</span>
          </button>
          <button type="button" class="tool-btn ${state.transformMode === 'scale' ? 'active' : ''}" data-mode="scale">
            <span class="tool-btn-left">Skalieren</span><span class="tool-kbd">S</span>
          </button>
          <button type="button" class="tool-btn ${state.transformMode === 'cut' ? 'active' : ''}" data-mode="cut" title="Ausgewähltes 3D-Objekt mit einer Linie zerschneiden (C)">
            <span class="tool-btn-left">Schneiden</span><span class="tool-kbd">C</span>
          </button>
          <button type="button" class="tool-btn ${state.transformMode === 'fuse' ? 'active-teal' : ''}" data-mode="fuse" title="2 oder mehr Objekte anklicken und fusionieren (M)">
            <span class="tool-btn-left">Fusionieren</span><span class="tool-kbd">M</span>
          </button>
        </div>

        ${contextPanelHtml}

        <div class="snap-bar">
          <button type="button" id="btn-snap-toggle" class="tool-btn snap-toggle ${state.snapEnabled ? 'active' : ''}" title="Raster-Snapping (oder Strg beim Ziehen halten)">
            <span>⊞ Snap: ${state.snapEnabled ? 'EIN' : 'AUS'}</span>
          </button>
          <select id="select-snap-step" class="select-input" title="Raster-Schrittweite">
            <option value="0.25" ${state.snapMove === 0.25 ? 'selected' : ''}>0.25m</option>
            <option value="0.5" ${state.snapMove === 0.5 ? 'selected' : ''}>0.5m</option>
            <option value="1" ${state.snapMove === 1 ? 'selected' : ''}>1.0m</option>
          </select>
        </div>

        <div class="snap-bar">
          <button type="button" id="btn-grid-toggle" class="tool-btn snap-toggle ${state.showGrid ? 'active' : ''}">Raster</button>
          <button type="button" id="btn-axes-toggle" class="tool-btn snap-toggle ${state.showAxes ? 'active' : ''}">Achsen</button>
        </div>
      </div>

      <div>
        <div class="section-label"><span>Grundformen</span><span>+</span></div>
        <div class="template-grid">
          ${prims
            .map(
              (t) => `
            <button type="button" class="template-btn" data-add="${t.type}" title="${t.label} hinzufügen">
              <svg viewBox="0 0 24 24">${ICONS[t.type] || ICONS.box}</svg>
              <span>${t.label}</span>
            </button>
          `
            )
            .join('')}
        </div>
      </div>

      <div>
        <div class="section-label"><span>Vorfertigungen</span><span>+</span></div>
        <div class="template-grid">
          ${prefabs
            .map(
              (t) => `
            <button type="button" class="template-btn" data-add="${t.type}" title="${t.label} hinzufügen">
              <svg viewBox="0 0 24 24">${ICONS[t.type] || ICONS.box}</svg>
              <span>${t.label}</span>
            </button>
          `
            )
            .join('')}
        </div>
      </div>

      <div style="margin-top:auto;">
        <button type="button" id="lt-import-model" class="btn btn-teal" style="width:100%;justify-content:center;" title="3D-Objekt importieren (.vrm, .glb, .gltf, .obj, .fbx, .stl)">
          ⬆ 3D-Objekt importieren
        </button>
      </div>
    `;

    container.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => store.getState().setTransformMode(btn.dataset.mode));
    });

    container.querySelectorAll('[data-cut-cap]').forEach((btn) => {
      btn.addEventListener('click', () => store.getState().setCutCapEnabled(btn.dataset.cutCap === '1'));
    });

    container.querySelectorAll('[data-fuse-color]').forEach((btn) => {
      btn.addEventListener('click', () => store.getState().setFuseColorMode(btn.dataset.fuseColor));
    });

    container.querySelectorAll('[data-fuse-remove]').forEach((btn) => {
      btn.addEventListener('click', () => store.getState().toggleFuseCandidate(btn.dataset.fuseRemove));
    });

    container.querySelector('#btn-exec-fuse')?.addEventListener('click', () => {
      store.getState().fuseSelectedObjects();
    });

    container.querySelector('#btn-clear-fuse')?.addEventListener('click', () => {
      store.getState().clearFuseSelection();
    });

    container.querySelector('#btn-snap-toggle')?.addEventListener('click', () => {
      store.getState().toggleSnap();
    });

    container.querySelector('#select-snap-step')?.addEventListener('change', (e) => {
      store.getState().setSnapValues({ snapMove: Number(e.target.value) });
    });

    container.querySelector('#btn-grid-toggle')?.addEventListener('click', () => {
      store.getState().setViewportFlags({ showGrid: !store.getState().showGrid });
    });

    container.querySelector('#btn-axes-toggle')?.addEventListener('click', () => {
      store.getState().setViewportFlags({ showAxes: !store.getState().showAxes });
    });

    container.querySelectorAll('[data-add]').forEach((btn) => {
      btn.addEventListener('click', () => {
        store.getState().addObject(btn.dataset.add);
      });
    });

    container.querySelector('#lt-import-model')?.addEventListener('click', () => {
      if (onTriggerImport) onTriggerImport('model');
    });
  }

  let prevKey = '';
  const sync = (state) => {
    const win = state.getActiveWindow();
    if (!win || win.kind !== 'model') {
      prevKey = '';
      return;
    }
    const selObj = state.objects.find((o) => o.id === state.selectedId);
    const fuseNames = state.fuseSelectedIds
      .map((id) => state.objects.find((o) => o.id === id)?.name || '')
      .join('|');
    const key = [
      win.id,
      state.transformMode,
      state.cutCapEnabled,
      state.fuseColorMode,
      state.fuseSelectedIds.join(','),
      fuseNames,
      state.selectedId || '',
      selObj?.name || '',
      state.snapEnabled,
      state.snapMove,
      state.showGrid,
      state.showAxes
    ].join('::');
    if (key !== prevKey) {
      prevKey = key;
      render();
    }
  };

  sync(store.getState());
  return store.subscribe(sync);
}
