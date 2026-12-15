import { store } from '../store.js';
import { getPresetTextures } from '../paint/presetTextures.js';

const PAINT_TOOLS = [
  { id: 'brush', label: 'Pinsel', icon: '🖌' },
  { id: 'ink', label: 'Anime-Stift', icon: '✒' },
  { id: 'airbrush', label: 'Airbrush', icon: '💨' },
  { id: 'eraser', label: 'Radierer', icon: '🩹' },
  { id: 'fill', label: 'Füllen', icon: '🪣' },
  { id: 'eyedropper', label: 'Pipette', icon: '💧' },
  { id: 'line', label: 'Linie', icon: '╱' },
  { id: 'stamp', label: 'Stempel', icon: '★' }
];

const ANIME_SWATCHES = [
  '#ffffff',
  '#151821',
  '#e85d75',
  '#f59e0b',
  '#fde047',
  '#4ade80',
  '#38bdf8',
  '#6366f1',
  '#c084fc',
  '#f472b6',
  '#a16207',
  '#64748b'
];

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function initPaintUI(leftToolbarEl, outlinerEl, inspectorEl, paintViewport, onExportObject) {
  function renderLeftPaintTools(state) {
    leftToolbarEl.innerHTML = `
      <div>
        <div class="section-label"><span>Maus-Modus</span></div>
        <div class="tool-grid">
          <button type="button" class="tool-btn ${state.paintNavMode === 'paint' ? 'active' : ''}" data-pnav="paint">
            <span>🎨 Zeichnen</span><span class="tool-kbd">LMT</span>
          </button>
          <button type="button" class="tool-btn ${state.paintNavMode === 'orbit' ? 'active' : ''}" data-pnav="orbit">
            <span>🔄 Drehen</span><span class="tool-kbd">LMT</span>
          </button>
        </div>
        <p style="margin:6px 2px 0;font-size:11px;color:var(--text-muted);line-height:1.35;">
          <strong>MMT (Mausrad):</strong> Vertikal &amp; horizontal fahren<br/>
          <strong>RMT:</strong> Objekt drehen
        </p>
      </div>

      <div>
        <div class="section-label"><span>Zeichentools</span></div>
        <div class="tool-grid">
          ${PAINT_TOOLS.map(
            (t) => `
            <button type="button" class="tool-btn ${state.paintTool === t.id ? 'active' : ''}" data-ptool="${t.id}">
              <span>${t.icon} ${t.label}</span>
            </button>
          `
          ).join('')}
        </div>
      </div>

      ${
        state.paintTool === 'stamp'
          ? `
        <div>
          <div class="section-label"><span>Stempel-Form</span></div>
          <select id="paint-stamp-shape" class="select-input" style="width:100%;">
            <option value="star" ${state.paintStampShape === 'star' ? 'selected' : ''}>★ Anime-Stern</option>
            <option value="window" ${state.paintStampShape === 'window' ? 'selected' : ''}>🪟 Fenster-Muster</option>
            <option value="stripes" ${state.paintStampShape === 'stripes' ? 'selected' : ''}>≡ Streifen</option>
            <option value="circle" ${state.paintStampShape === 'circle' ? 'selected' : ''}>● Kreis</option>
            <option value="square" ${state.paintStampShape === 'square' ? 'selected' : ''}>■ Quadrat</option>
          </select>
        </div>
      `
          : ''
      }

      <div>
        <div class="section-label"><span>Farbe &amp; Pinsel</span></div>
        <div class="control-row">
          <span class="control-label">Farbe</span>
          <input type="color" id="paint-color" class="color-input" value="${state.paintColor}" />
        </div>
        <div class="swatch-grid">
          ${ANIME_SWATCHES.map(
            (hex) => `
            <button type="button" class="swatch-btn ${state.paintColor.toLowerCase() === hex ? 'active' : ''}" data-swatch="${hex}" style="background:${hex};" title="${hex}"></button>
          `
          ).join('')}
        </div>

        <div class="control-row" style="margin-top:8px;">
          <span class="control-label">Größe</span>
          <div class="control-right">
            <input type="range" id="paint-size" class="range-slider" min="2" max="90" step="1" value="${state.paintSize}" />
            <span class="val-pill">${state.paintSize}px</span>
          </div>
        </div>
        <div class="control-row">
          <span class="control-label">Deckkraft</span>
          <div class="control-right">
            <input type="range" id="paint-opacity" class="range-slider" min="0.1" max="1" step="0.05" value="${state.paintOpacity}" />
            <span class="val-pill">${Math.round(state.paintOpacity * 100)}%</span>
          </div>
        </div>
        <div class="control-row">
          <span class="control-label">Härte</span>
          <div class="control-right">
            <input type="range" id="paint-hardness" class="range-slider" min="0.1" max="1" step="0.05" value="${state.paintHardness}" />
            <span class="val-pill">${Math.round(state.paintHardness * 100)}%</span>
          </div>
        </div>

        <div class="control-row" style="margin-top:6px;">
          <label class="switch-label">
            <input type="checkbox" id="paint-sym-x" ${state.paintSymmetryX ? 'checked' : ''} />
            <span>X-Symmetrie spiegeln</span>
          </label>
        </div>
      </div>

      <div style="display:flex;flex-direction:column;gap:6px;margin-top:auto;">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
          <button type="button" id="paint-undo" class="btn">↶ Undo</button>
          <button type="button" id="paint-redo" class="btn">↷ Redo</button>
        </div>
        <button type="button" id="paint-clear" class="btn btn-danger">Textur zurücksetzen</button>
      </div>
    `;

    leftToolbarEl.querySelectorAll('[data-pnav]').forEach((b) => {
      b.addEventListener('click', () => store.getState().setPaintSettings({ paintNavMode: b.dataset.pnav }));
    });
    leftToolbarEl.querySelectorAll('[data-ptool]').forEach((b) => {
      b.addEventListener('click', () => store.getState().setPaintSettings({ paintTool: b.dataset.ptool }));
    });
    leftToolbarEl.querySelector('#paint-stamp-shape')?.addEventListener('change', (e) => {
      store.getState().setPaintSettings({ paintStampShape: e.target.value });
    });
    leftToolbarEl.querySelector('#paint-color')?.addEventListener('input', (e) => {
      store.getState().setPaintSettings({ paintColor: e.target.value });
    });
    leftToolbarEl.querySelectorAll('[data-swatch]').forEach((b) => {
      b.addEventListener('click', () => store.getState().setPaintSettings({ paintColor: b.dataset.swatch }));
    });

    const bindRange = (sel, key, fmt) => {
      const el = leftToolbarEl.querySelector(sel);
      el?.addEventListener('input', () => {
        const v = Number(el.value);
        el.parentElement.querySelector('.val-pill').textContent = fmt(v);
        store.getState().setPaintSettings({ [key]: v });
      });
    };
    bindRange('#paint-size', 'paintSize', (v) => `${v}px`);
    bindRange('#paint-opacity', 'paintOpacity', (v) => `${Math.round(v * 100)}%`);
    bindRange('#paint-hardness', 'paintHardness', (v) => `${Math.round(v * 100)}%`);

    leftToolbarEl.querySelector('#paint-sym-x')?.addEventListener('change', (e) => {
      store.getState().setPaintSettings({ paintSymmetryX: e.target.checked });
    });
    leftToolbarEl.querySelector('#paint-undo')?.addEventListener('click', () => paintViewport.undoPaint());
    leftToolbarEl.querySelector('#paint-redo')?.addEventListener('click', () => paintViewport.redoPaint());
    leftToolbarEl.querySelector('#paint-clear')?.addEventListener('click', () => paintViewport.clearPaintToBase());
  }

  function renderRightPaintPanels(state, win) {
    const obj = state.getObjectForPaintWindow(win);
    const isBubble = win.paintTarget === 'bubble';
    const presets = getPresetTextures();

    // Top-right panel: Ziel & Abschluss
    outlinerEl.innerHTML = isBubble
      ? `
        <div class="panel-header">
          <h2 class="panel-title">🫧 Texturblase</h2>
        </div>
        <p style="margin:0 0 8px;font-size:12px;color:var(--text-muted);">
          Male hier eine eigene Texturvorlage und speichere sie für alle Objekte.
        </p>
        <div class="control-row">
          <span class="control-label">Vorlagen-Name</span>
          <input type="text" id="bubble-tpl-name" class="text-input" style="width:165px;" value="${escapeHtml(win.bubbleName || 'Eigene Textur')}" />
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;margin-top:10px;">
          <button type="button" id="btn-save-bubble-close" class="btn btn-primary" style="justify-content:center;">
            ✓ Als Vorlage speichern &amp; schließen
          </button>
          <button type="button" id="btn-close-paint-win" class="btn" style="justify-content:center;">
            Fenster schließen
          </button>
        </div>
      `
      : `
        <div class="panel-header">
          <h2 class="panel-title">🎨 ${escapeHtml(obj?.name || 'Objekt')}</h2>
        </div>
        <p style="margin:0 0 8px;font-size:12px;color:var(--text-muted);">
          Änderungen werden live auf dieses 3D-Objekt übertragen.
        </p>
        <div style="display:flex;flex-direction:column;gap:6px;">
          ${
            win.sourceWindowId
              ? `<button type="button" id="btn-back-to-model" class="btn btn-primary" style="justify-content:center;">← Zurück zum Model-Fenster</button>`
              : `<button type="button" id="btn-export-paint-obj" class="btn btn-primary" style="justify-content:center;">⬇ Objekt als .glb exportieren</button>`
          }
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
            <button type="button" id="btn-save-obj-as-tpl" class="btn btn-teal" style="justify-content:center;">★ Als Vorlage</button>
            <button type="button" id="btn-close-paint-win" class="btn" style="justify-content:center;">Schließen</button>
          </div>
        </div>
      `;

    outlinerEl.querySelector('#bubble-tpl-name')?.addEventListener('input', (e) => {
      store.getState().updatePaintWindowMeta(win.id, { bubbleName: e.target.value });
    });

    outlinerEl.querySelector('#btn-save-bubble-close')?.addEventListener('click', () => {
      const nameInput = outlinerEl.querySelector('#bubble-tpl-name')?.value || win.bubbleName || 'Eigene Textur';
      const dataUrl = paintViewport.getTextureDataUrl();
      store.getState().saveCustomTexture(nameInput, dataUrl);
      store.getState().closeWindow(win.id);
    });

    outlinerEl.querySelector('#btn-save-obj-as-tpl')?.addEventListener('click', () => {
      const dataUrl = paintViewport.getTextureDataUrl();
      const tplName = window.prompt('Name für die neue Texturvorlage:', `${obj?.name || 'Textur'} Vorlage`);
      if (tplName && tplName.trim()) {
        store.getState().saveCustomTexture(tplName.trim(), dataUrl);
      }
    });

    outlinerEl.querySelector('#btn-back-to-model')?.addEventListener('click', () => {
      if (win.sourceWindowId) store.getState().switchWindow(win.sourceWindowId);
    });

    outlinerEl.querySelector('#btn-export-paint-obj')?.addEventListener('click', () => {
      if (obj && onExportObject) onExportObject(obj);
    });

    outlinerEl.querySelector('#btn-close-paint-win')?.addEventListener('click', () => {
      store.getState().closeWindow(win.id);
    });

    // Bottom-right panel: Eigene Texturvorlagen + Vorgefertigte Texturen + 2D-Vorschau
    inspectorEl.innerHTML = `
      <div class="inspector-section">
        <div class="inspector-section-title">
          <span>Eigene Texturvorlagen (${state.customTextures.length})</span>
        </div>
        ${
          state.customTextures.length === 0
            ? `<p style="margin:0;font-size:11.5px;color:var(--text-muted);">Noch keine eigenen Vorlagen. Erstelle eine über "+ Zeichnen → Texturblase".</p>`
            : `
          <div class="texture-grid">
            ${state.customTextures
              .map(
                (ct) => `
              <div class="texture-card" data-custom-tex="${ct.id}" title="Auf Objekt anwenden: ${escapeHtml(ct.name)}">
                <img src="${ct.dataUrl}" alt="${escapeHtml(ct.name)}" />
                <span>${escapeHtml(ct.name)}</span>
                <button type="button" class="texture-del-btn" data-del-ctex="${ct.id}" title="Vorlage löschen">×</button>
              </div>
            `
              )
              .join('')}
          </div>
        `
        }
      </div>

      <div class="inspector-section">
        <div class="inspector-section-title"><span>Vorgefertigte Texturen (Ganzes Objekt)</span></div>
        <div class="texture-grid">
          ${presets
            .map(
              (pt) => `
            <div class="texture-card" data-preset-tex="${pt.id}" title="Auf ganzes Objekt legen: ${pt.name}">
              <img src="${pt.thumbDataUrl}" alt="${pt.name}" />
              <span>${pt.name}</span>
            </div>
          `
            )
            .join('')}
        </div>
      </div>

      <div class="inspector-section">
        <div class="inspector-section-title"><span>2D Textur-Vorschau</span></div>
        <canvas id="paint-preview-canvas" width="240" height="240" class="paint-preview-canvas"></canvas>
      </div>
    `;

    inspectorEl.querySelectorAll('[data-preset-tex]').forEach((card) => {
      card.addEventListener('click', () => {
        paintViewport.applyPresetTexture(card.dataset.presetTex);
      });
    });

    inspectorEl.querySelectorAll('[data-custom-tex]').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('[data-del-ctex]')) return;
        const ct = store.getState().customTextures.find((x) => x.id === card.dataset.customTex);
        if (ct) paintViewport.applyCustomTextureDataUrl(ct.dataUrl, ct.name);
      });
    });

    inspectorEl.querySelectorAll('[data-del-ctex]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        store.getState().deleteCustomTexture(btn.dataset.delCtex);
      });
    });

    const previewEl = inspectorEl.querySelector('#paint-preview-canvas');
    paintViewport.setPreviewCanvas(previewEl);
  }

  let prevLeftSig = '';
  let prevRightSig = '';

  function sync(state) {
    const win = state.getActiveWindow();
    if (!win || win.kind !== 'paint') {
      prevLeftSig = '';
      prevRightSig = '';
      return;
    }

    const leftSig = JSON.stringify({
      winId: win.id,
      paintTool: state.paintTool,
      paintColor: state.paintColor,
      paintSize: state.paintSize,
      paintOpacity: state.paintOpacity,
      paintHardness: state.paintHardness,
      paintSymmetryX: state.paintSymmetryX,
      paintStampShape: state.paintStampShape,
      paintNavMode: state.paintNavMode
    });

    if (leftSig !== prevLeftSig) {
      prevLeftSig = leftSig;
      renderLeftPaintTools(state);
    }

    const obj = state.getObjectForPaintWindow(win);
    const rightSig = JSON.stringify({
      winId: win.id,
      target: win.paintTarget,
      objId: obj?.id || null,
      objName: obj?.name || null,
      customTexIds: state.customTextures.map((c) => c.id)
    });

    if (rightSig !== prevRightSig) {
      prevRightSig = rightSig;
      renderRightPaintPanels(state, win);
    }
  }

  sync(store.getState());
  return store.subscribe(sync);
}
