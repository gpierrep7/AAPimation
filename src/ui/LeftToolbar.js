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
  rock: '<path d="M4 17l3-9 5-3 6 4 2 8H4z"/>'
};

export function initLeftToolbar(container, onTriggerImport) {
  function render() {
    const state = store.getState();
    const prims = TEMPLATE_CATALOG.filter((t) => !t.hideFromPalette && t.category === 'Grundformen');
    const anime = TEMPLATE_CATALOG.filter((t) => !t.hideFromPalette && t.category === 'Anime-Umgebung');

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
        </div>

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
        <div class="section-label"><span>Anime-Umgebung</span><span>+</span></div>
        <div class="template-grid">
          ${anime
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
    const key = `${win.id}|${state.transformMode}|${state.snapEnabled}|${state.snapMove}|${state.showGrid}|${state.showAxes}`;
    if (key !== prevKey) {
      prevKey = key;
      render();
    }
  };

  sync(store.getState());
  return store.subscribe(sync);
}
