import { store } from '../store.js';
import { getPresetTextures } from '../paint/presetTextures.js';
import { getPresetStickers } from '../paint/presetStickers.js';
import { getExportFormatInfo, exportTexturePng } from '../export/modelExporter.js';

const PAINT_TOOLS = [
  { id: 'brush', label: 'Pinsel', icon: '🖌' },
  { id: 'ink', label: 'Stift', icon: '✒' },
  { id: 'airbrush', label: 'Airbrush', icon: '💨' },
  { id: 'eraser', label: 'Radierer', icon: '🩹' },
  { id: 'fill', label: 'Füllen', icon: '🪣' },
  { id: 'eyedropper', label: 'Pipette', icon: '💧' },
  { id: 'line', label: 'Linie', icon: '╱' },
  { id: 'stamp', label: 'Stempel', icon: '★' },
  { id: 'text', label: 'Text', icon: 'T' },
  { id: 'sticker', label: 'Sticker', icon: '🏷' }
];

const LINE_MODES = [
  { id: 'line', label: 'Linie', icon: '╱' },
  { id: 'curve', label: 'Kurve', icon: '∿' },
  { id: 'dashed', label: 'Gestrichelt', icon: '┄' },
  { id: 'arrow', label: 'Pfeil', icon: '↗' },
  { id: 'polyline', label: 'Polylinie', icon: '⟋' },
  { id: 'rect', label: 'Rechteck', icon: '▭' },
  { id: 'circle', label: 'Kreis', icon: '○' }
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

function getAiStyleLabel(val) {
  const n = Number(val);
  if (n <= 20) return 'Comic / Anime';
  if (n <= 48) return 'Handgemalt';
  if (n <= 76) return 'Semi-Realistisch';
  return 'Fotorealistisch';
}

export function initPaintUI(
  leftToolbarEl,
  outlinerEl,
  inspectorEl,
  paintViewport,
  onExportObject,
  onTriggerStickerUpload,
  paintBannerEl,
  onTriggerTextureUpload
) {
  const bubbleShapeBarEl = document.getElementById('paint-bubble-shape-bar');
  const bubbleTileBtnEl = document.getElementById('paint-bubble-tile-btn');
  const aiGenBusyByWin = new Set();
  const aiGenErrorByWin = new Map();

  bubbleShapeBarEl?.querySelectorAll('[data-bshape]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const win = store.getState().getActiveWindow();
      if (!win || win.kind !== 'paint' || win.paintTarget !== 'bubble') return;
      store.getState().updatePaintWindowMeta(win.id, { bubblePreviewShape: btn.dataset.bshape });
    });
  });

  bubbleTileBtnEl?.addEventListener('click', () => {
    const win = store.getState().getActiveWindow();
    if (!win || win.kind !== 'paint' || win.paintTarget !== 'bubble') return;
    store.getState().updatePaintWindowMeta(win.id, { bubbleTilePreview: !win.bubbleTilePreview });
  });

  function syncBubbleShapeHud(win) {
    if (!bubbleShapeBarEl) return;
    if (!win || win.kind !== 'paint' || win.paintTarget !== 'bubble') {
      bubbleShapeBarEl.classList.add('hidden');
      return;
    }
    bubbleShapeBarEl.classList.remove('hidden');
    const activeShape = ['sphere', 'cube', 'plane'].includes(win.bubblePreviewShape)
      ? win.bubblePreviewShape
      : 'sphere';
    bubbleShapeBarEl.querySelectorAll('[data-bshape]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.bshape === activeShape);
    });
    if (bubbleTileBtnEl) {
      bubbleTileBtnEl.classList.toggle('hidden', activeShape !== 'plane');
      bubbleTileBtnEl.classList.toggle('active', Boolean(win.bubbleTilePreview));
    }
  }

  function renderPaintBanner(state, win) {
    if (!paintBannerEl) return;
    if (!win || win.kind !== 'paint') {
      paintBannerEl.classList.add('hidden');
      return;
    }

    if (state.paintHasActiveSticker && state.paintTool === 'sticker') {
      paintBannerEl.className = 'tool-mode-banner mode-paint';
      paintBannerEl.innerHTML = `
        <span>🏷 <strong>Sticker live anpassen:</strong> Ziehen = Position · <kbd>Shift+Rad</kbd> Größe · <kbd>Alt+Rad</kbd> Drehen</span>
        <button type="button" class="banner-btn banner-btn-primary" data-pb-confirm-sticker>✓ Aufkleben</button>
        <button type="button" class="banner-btn" data-pb-cancel-sticker>Abbrechen</button>
      `;
    } else if (state.paintNavMode === 'select') {
      const isPoly = state.paintSelectSubMode === 'polygon';
      paintBannerEl.className = 'tool-mode-banner mode-fuse';
      paintBannerEl.innerHTML = isPoly
        ? `
          <span>⬚ <strong>Zeichenbereich (Punkte):</strong> ${state.paintPolyPointCount} Punkt${state.paintPolyPointCount === 1 ? '' : 'e'} gesetzt · Klick auf Startpunkt / Doppelklick / <kbd>Enter</kbd> schließt</span>
          ${state.paintPolyPointCount >= 3 ? `<button type="button" class="banner-btn banner-btn-primary" data-pb-close-poly>✓ Bereich schließen</button>` : ''}
          ${state.paintHasMask ? `<button type="button" class="banner-btn" data-pb-clear-mask>✕ Aufheben</button>` : ''}
          ${state.paintHasMask ? `<button type="button" class="banner-btn" data-pb-back-paint>🎨 Zeichnen</button>` : ''}
        `
        : `
          <span>⬚ <strong>Zeichenbereich (Freihand):</strong> Bereich direkt auf dem 3D-Objekt umranden</span>
          ${state.paintHasMask ? `<button type="button" class="banner-btn" data-pb-clear-mask>✕ Aufheben</button>` : ''}
          ${state.paintHasMask ? `<button type="button" class="banner-btn banner-btn-primary" data-pb-back-paint>🎨 Zeichnen</button>` : ''}
        `;
    } else if (state.paintTool === 'line' && state.paintCurvePhase === 2) {
      paintBannerEl.className = 'tool-mode-banner mode-paint';
      paintBannerEl.innerHTML = `
        <span>∿ <strong>Kurve biegen:</strong> Maus bewegen &amp; klicken oder <kbd>Enter</kbd> zum Bestätigen</span>
        <button type="button" class="banner-btn banner-btn-primary" data-pb-commit-curve>✓ Übernehmen</button>
        <button type="button" class="banner-btn" data-pb-cancel-curve>Abbrechen</button>
      `;
    } else if (state.paintTool === 'line' && state.paintLineMode === 'polyline' && state.paintPolylineCount > 0) {
      paintBannerEl.className = 'tool-mode-banner mode-paint';
      paintBannerEl.innerHTML = `
        <span>⟋ <strong>Polylinie:</strong> ${state.paintPolylineCount} Punkt${state.paintPolylineCount === 1 ? '' : 'e'} · Doppelklick oder <kbd>Enter</kbd> beendet</span>
        ${state.paintPolylineCount >= 2 ? `<button type="button" class="banner-btn banner-btn-primary" data-pb-finish-poly>✓ Fertig</button>` : ''}
        <button type="button" class="banner-btn" data-pb-cancel-poly>Abbrechen</button>
      `;
    } else if (state.paintHasMask) {
      paintBannerEl.className = 'tool-mode-banner mode-fuse';
      paintBannerEl.innerHTML = `
        <span>⬚ <strong>Zeichenbereich aktiv</strong> — Malen nur im ausgewählten Bereich</span>
        <button type="button" class="banner-btn" data-pb-edit-mask>Bearbeiten</button>
        <button type="button" class="banner-btn" data-pb-clear-mask>✕ Aufheben</button>
      `;
    } else {
      paintBannerEl.classList.add('hidden');
      return;
    }

    paintBannerEl.classList.remove('hidden');

    paintBannerEl.querySelector('[data-pb-confirm-sticker]')?.addEventListener('click', () => paintViewport.confirmActiveSticker());
    paintBannerEl.querySelector('[data-pb-cancel-sticker]')?.addEventListener('click', () => paintViewport.cancelActiveSticker());
    paintBannerEl.querySelector('[data-pb-close-poly]')?.addEventListener('click', () => paintViewport.closePolygonSelection());
    paintBannerEl.querySelector('[data-pb-clear-mask]')?.addEventListener('click', () => paintViewport.clearSelectionMask());
    paintBannerEl.querySelector('[data-pb-back-paint]')?.addEventListener('click', () => store.getState().setPaintSettings({ paintNavMode: 'paint' }));
    paintBannerEl.querySelector('[data-pb-edit-mask]')?.addEventListener('click', () => store.getState().setPaintSettings({ paintNavMode: 'select' }));
    paintBannerEl.querySelector('[data-pb-commit-curve]')?.addEventListener('click', () => paintViewport.commitCurveDraft());
    paintBannerEl.querySelector('[data-pb-cancel-curve]')?.addEventListener('click', () => paintViewport.cancelCurveDraft());
    paintBannerEl.querySelector('[data-pb-finish-poly]')?.addEventListener('click', () => paintViewport.finishPolylineDraft());
    paintBannerEl.querySelector('[data-pb-cancel-poly]')?.addEventListener('click', () => paintViewport.cancelPolylineDraft());
  }

  function renderContextualToolCard(state) {
    if (state.paintTool === 'stamp') {
      return `
        <div class="tool-options-card">
          <div class="tool-options-head"><span>★ Stempel-Form</span></div>
          <select id="paint-stamp-shape" class="select-input" style="width:100%;">
            <option value="star" ${state.paintStampShape === 'star' ? 'selected' : ''}>★ Stern</option>
            <option value="window" ${state.paintStampShape === 'window' ? 'selected' : ''}>🪟 Fenster-Muster</option>
            <option value="stripes" ${state.paintStampShape === 'stripes' ? 'selected' : ''}>≡ Streifen</option>
            <option value="circle" ${state.paintStampShape === 'circle' ? 'selected' : ''}>● Kreis</option>
            <option value="square" ${state.paintStampShape === 'square' ? 'selected' : ''}>■ Quadrat</option>
          </select>
        </div>
      `;
    }

    if (state.paintTool === 'fill') {
      return `
        <div class="tool-options-card">
          <div class="tool-options-head"><span>🪣 Füllen-Optionen</span></div>
          <div class="control-row">
            <span class="control-label">Toleranz</span>
            <div class="control-right">
              <input type="range" id="paint-fill-tol" class="range-slider" min="0" max="100" step="1" value="${state.paintFillTolerance}" />
              <span class="val-pill">${state.paintFillTolerance}</span>
            </div>
          </div>
          <div class="tool-options-hint">0 = exakte Farbe · höher füllt ähnliche Farbtöne im Bereich.</div>
        </div>
      `;
    }

    if (state.paintTool === 'line') {
      const mode = state.paintLineMode || 'line';
      const hints = {
        line: 'Ziehe auf dem Objekt eine gerade Linie (Shift = 45°).',
        curve:
          state.paintCurvePhase === 2
            ? 'Maus bewegen zum Biegen — Klick oder Enter bestätigt.'
            : '1. Linie ziehen · 2. Maus bewegen zum Biegen & klicken.',
        dashed: 'Ziehe eine gestrichelte Linie (Shift = 45°).',
        arrow: 'Ziehe von Start zur Pfeilspitze (Shift = 45°).',
        polyline: 'Punkte nacheinander anklicken · Doppelklick oder Enter beendet.',
        rect: 'Ecke zu Ecke ziehen (Shift = Quadrat).',
        circle: 'Rahmen aufziehen (Shift = perfekter Kreis).'
      };

      return `
        <div class="tool-options-card">
          <div class="tool-options-head"><span>╱ Linien-Modus</span></div>
          <div class="line-mode-grid">
            ${LINE_MODES.map(
              (m) => `
              <button type="button" class="line-mode-btn ${mode === m.id ? 'active' : ''}" data-linemode="${m.id}">
                <span>${m.icon} ${m.label}</span>
              </button>
            `
            ).join('')}
          </div>
          <div class="tool-options-hint">${hints[mode] || ''}</div>
          ${
            state.paintCurvePhase === 2
              ? `
            <div class="fuse-action-row">
              <button type="button" id="paint-commit-curve" class="btn btn-primary btn-compact" style="flex:1;justify-content:center;">✓ Kurve übernehmen</button>
              <button type="button" id="paint-cancel-curve" class="btn btn-compact">✕</button>
            </div>
          `
              : ''
          }
          ${
            mode === 'polyline' && state.paintPolylineCount > 0
              ? `
            <div class="fuse-action-row">
              <button type="button" id="paint-finish-polyline" class="btn btn-primary btn-compact" style="flex:1;justify-content:center;" ${state.paintPolylineCount < 2 ? 'disabled' : ''}>✓ Fertig (${state.paintPolylineCount})</button>
              <button type="button" id="paint-cancel-polyline" class="btn btn-compact">✕</button>
            </div>
          `
              : ''
          }
        </div>
      `;
    }

    if (state.paintTool === 'text') {
      return `
        <div class="tool-options-card">
          <div class="tool-options-head"><span>T Text-Werkzeug</span></div>
          <input type="text" id="paint-text-input" class="text-input" style="width:100%;" placeholder="Text eingeben..." value="${escapeHtml(state.paintText)}" />
          <div class="control-row" style="margin-top:2px;">
            <span class="control-label">Schrift</span>
            <select id="paint-text-font" class="select-input" style="flex:1;">
              <option value="sans" ${state.paintTextFont === 'sans' ? 'selected' : ''}>Sans</option>
              <option value="serif" ${state.paintTextFont === 'serif' ? 'selected' : ''}>Serif</option>
              <option value="anime" ${state.paintTextFont === 'anime' ? 'selected' : ''}>Anime</option>
              <option value="mono" ${state.paintTextFont === 'mono' ? 'selected' : ''}>Mono</option>
            </select>
          </div>
          <div class="text-style-row">
            <button type="button" id="paint-text-bold" class="style-toggle-btn ${state.paintTextBold ? 'active' : ''}" title="Fett"><strong>B</strong> Fett</button>
            <button type="button" id="paint-text-italic" class="style-toggle-btn ${state.paintTextItalic ? 'active' : ''}" title="Kursiv"><em>I</em> Kursiv</button>
          </div>
          <div class="control-row">
            <label class="switch-label">
              <input type="checkbox" id="paint-text-stroke" ${state.paintTextStroke ? 'checked' : ''} />
              <span>Kontur</span>
            </label>
            <input type="color" id="paint-text-stroke-color" class="color-input" value="${state.paintTextStrokeColor}" ${!state.paintTextStroke ? 'disabled' : ''} />
          </div>
          ${
            state.paintTextStroke
              ? `
            <div class="control-row">
              <span class="control-label">Konturstärke</span>
              <div class="control-right">
                <input type="range" id="paint-text-stroke-w" class="range-slider" min="1" max="12" step="1" value="${state.paintTextStrokeWidth}" />
                <span class="val-pill">${state.paintTextStrokeWidth}px</span>
              </div>
            </div>
          `
              : ''
          }
          <div class="control-row">
            <span class="control-label">Winkel</span>
            <div class="control-right">
              <input type="range" id="paint-text-angle" class="range-slider" min="-180" max="180" step="5" value="${state.paintTextAngle}" />
              <span class="val-pill">${state.paintTextAngle}°</span>
            </div>
          </div>
          <div class="tool-options-hint">Auf Objekt klicken &amp; ziehen zum Positionieren, beim Loslassen wird der Text aufgemalt.</div>
        </div>
      `;
    }

    if (state.paintTool === 'sticker') {
      const presetStickers = getPresetStickers();
      return `
        <div class="tool-options-card fuse-card">
          <div class="tool-options-head">
            <span>🏷 Sticker</span>
            ${state.paintHasActiveSticker ? `<span class="tool-options-target" style="color:var(--teal);">Live aktiv</span>` : ''}
          </div>
          <div class="sticker-grid">
            ${presetStickers
              .map(
                (st) => `
              <button type="button" class="sticker-card ${state.paintStickerId === st.id ? 'active' : ''}" data-sticker-id="${st.id}" title="${st.name}">
                <img src="${st.thumbDataUrl}" alt="${st.name}" />
                <span>${st.name}</span>
              </button>
            `
              )
              .join('')}
          </div>

          <button type="button" id="paint-upload-sticker" class="btn btn-teal btn-compact" style="width:100%;justify-content:center;">
            + Bild hochladen (.jpg / .png)
          </button>

          ${
            state.customStickers.length > 0
              ? `
            <div>
              <div class="section-label" style="margin:2px 0 4px;"><span>Eigene Sticker (${state.customStickers.length})</span></div>
              <div class="sticker-grid">
                ${state.customStickers
                  .map(
                    (cs) => `
                  <div class="sticker-card ${state.paintStickerId === cs.id ? 'active' : ''}" data-sticker-id="${cs.id}" title="${escapeHtml(cs.name)}">
                    <img src="${cs.dataUrl}" alt="${escapeHtml(cs.name)}" />
                    <span>${escapeHtml(cs.name)}</span>
                    <button type="button" class="texture-del-btn" data-del-cstk="${cs.id}" title="Sticker löschen">×</button>
                  </div>
                `
                  )
                  .join('')}
              </div>
            </div>
          `
              : ''
          }

          <div class="control-row" style="margin-top:2px;">
            <span class="control-label">Größe</span>
            <div class="control-right">
              <input type="range" id="paint-sticker-scale" class="range-slider" min="24" max="520" step="4" value="${state.paintStickerScale}" />
              <span class="val-pill">${state.paintStickerScale}px</span>
            </div>
          </div>
          <div class="control-row">
            <span class="control-label">Höhe</span>
            <div class="control-right">
              <input type="range" id="paint-sticker-aspect" class="range-slider" min="0.4" max="2.0" step="0.05" value="${state.paintStickerAspect}" />
              <span class="val-pill">${Math.round(state.paintStickerAspect * 100)}%</span>
            </div>
          </div>
          <div class="control-row">
            <span class="control-label">Drehung</span>
            <div class="control-right">
              <input type="range" id="paint-sticker-rot" class="range-slider" min="-180" max="180" step="5" value="${state.paintStickerRotation}" />
              <span class="val-pill">${state.paintStickerRotation}°</span>
            </div>
          </div>

          ${
            state.paintHasActiveSticker
              ? `
            <div class="fuse-action-row">
              <button type="button" id="paint-sticker-confirm" class="btn btn-primary btn-compact" style="flex:1;justify-content:center;">✓ Aufkleben</button>
              <button type="button" id="paint-sticker-cancel" class="btn btn-danger btn-compact">Verwerfen</button>
            </div>
            <div class="tool-options-hint">Ziehen = Position · Shift+Rad = Größe · Alt+Rad = Drehen · Enter = Aufkleben.</div>
          `
              : `<div class="tool-options-hint">Klicke auf das 3D-Objekt, um den Sticker live anzupassen &amp; aufzukleben.</div>`
          }
        </div>
      `;
    }

    return '';
  }

  function renderLeftPaintTools(state) {
    const isSelectMode = state.paintNavMode === 'select';
    const isPoly = state.paintSelectSubMode === 'polygon';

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
          <button type="button" class="tool-btn tool-btn-full ${isSelectMode ? 'active-teal' : ''}" data-pnav="select">
            <span>⬚ Zeichenbereich${state.paintHasMask ? ' (Aktiv)' : ''}</span><span class="tool-kbd">Maske</span>
          </button>
        </div>

        ${
          isSelectMode
            ? `
          <div class="tool-options-card fuse-card">
            <div class="tool-options-head">
              <span>⬚ Zeichenbereich wählen</span>
              ${state.paintHasMask ? `<span class="tool-options-target" style="color:var(--green);">Aktiv</span>` : ''}
            </div>
            <div class="tool-options-row">
              <span class="control-label">Methode</span>
              <div class="segmented-toggle">
                <button type="button" class="seg-btn ${!isPoly ? 'active' : ''}" data-sel-sub="lasso">Freihand</button>
                <button type="button" class="seg-btn ${isPoly ? 'active' : ''}" data-sel-sub="polygon">Punkte</button>
              </div>
            </div>
            <div class="tool-options-hint">
              ${
                isPoly
                  ? 'Setze Punkte direkt auf das 3D-Objekt. Klick auf den grünen Startpunkt, Doppelklick oder Enter schließt den Bereich.'
                  : 'Umschließe den gewünschten Bereich mit einem Strich direkt auf dem 3D-Objekt (Shift = Bereich erweitern).'
              }
            </div>
            ${
              isPoly && state.paintPolyPointCount > 0
                ? `
              <div class="fuse-action-row">
                <button type="button" id="paint-poly-close" class="btn btn-primary btn-compact" style="flex:1;justify-content:center;" ${state.paintPolyPointCount < 3 ? 'disabled' : ''}>✓ Schließen (${state.paintPolyPointCount})</button>
                <button type="button" id="paint-poly-undo" class="btn btn-compact" title="Letzten Punkt entfernen">↶</button>
              </div>
            `
                : ''
            }
            ${
              state.paintHasMask
                ? `
              <div class="fuse-action-row">
                <button type="button" id="paint-back-to-draw" class="btn btn-primary btn-compact" style="flex:1;justify-content:center;">🎨 Zeichnen</button>
                <button type="button" id="paint-clear-mask" class="btn btn-danger btn-compact">Aufheben</button>
              </div>
            `
                : ''
            }
          </div>
        `
            : state.paintHasMask
              ? `
          <div class="mask-active-pill">
            <span>⬚ Bereich aktiv</span>
            <button type="button" id="paint-goto-select" class="banner-btn">Ändern / Aufheben</button>
          </div>
        `
              : ''
        }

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
            <button type="button" class="tool-btn ${state.paintTool === t.id && !isSelectMode ? 'active' : ''}" data-ptool="${t.id}">
              <span>${t.icon} ${t.label}</span>
            </button>
          `
          ).join('')}
        </div>
        ${renderContextualToolCard(state)}
      </div>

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

    // Bind Mouse Mode & Zeichenbereich
    leftToolbarEl.querySelectorAll('[data-pnav]').forEach((b) => {
      b.addEventListener('click', () => store.getState().setPaintSettings({ paintNavMode: b.dataset.pnav }));
    });
    leftToolbarEl.querySelectorAll('[data-sel-sub]').forEach((b) => {
      b.addEventListener('click', () => store.getState().setPaintSettings({ paintSelectSubMode: b.dataset.selSub }));
    });
    leftToolbarEl.querySelector('#paint-poly-close')?.addEventListener('click', () => paintViewport.closePolygonSelection());
    leftToolbarEl.querySelector('#paint-poly-undo')?.addEventListener('click', () => paintViewport.undoLastSelectionPoint());
    leftToolbarEl.querySelector('#paint-clear-mask')?.addEventListener('click', () => paintViewport.clearSelectionMask());
    leftToolbarEl.querySelector('#paint-back-to-draw')?.addEventListener('click', () =>
      store.getState().setPaintSettings({ paintNavMode: 'paint' })
    );
    leftToolbarEl.querySelector('#paint-goto-select')?.addEventListener('click', () =>
      store.getState().setPaintSettings({ paintNavMode: 'select' })
    );

    // Bind Paint Tools (clicking a tool also switches out of select/orbit back to paint)
    leftToolbarEl.querySelectorAll('[data-ptool]').forEach((b) => {
      b.addEventListener('click', () => {
        store.getState().setPaintSettings({ paintTool: b.dataset.ptool, paintNavMode: 'paint' });
      });
    });

    // Stamp
    leftToolbarEl.querySelector('#paint-stamp-shape')?.addEventListener('change', (e) => {
      store.getState().setPaintSettings({ paintStampShape: e.target.value });
    });

    // Fill tolerance
    const bindRange = (sel, key, fmt) => {
      const el = leftToolbarEl.querySelector(sel);
      el?.addEventListener('input', () => {
        const v = Number(el.value);
        el.parentElement.querySelector('.val-pill').textContent = fmt(v);
        store.getState().setPaintSettings({ [key]: v });
      });
    };
    bindRange('#paint-fill-tol', 'paintFillTolerance', (v) => `${v}`);

    // Line modes
    leftToolbarEl.querySelectorAll('[data-linemode]').forEach((b) => {
      b.addEventListener('click', () => store.getState().setPaintSettings({ paintLineMode: b.dataset.linemode }));
    });
    leftToolbarEl.querySelector('#paint-commit-curve')?.addEventListener('click', () => paintViewport.commitCurveDraft());
    leftToolbarEl.querySelector('#paint-cancel-curve')?.addEventListener('click', () => paintViewport.cancelCurveDraft());
    leftToolbarEl.querySelector('#paint-finish-polyline')?.addEventListener('click', () => paintViewport.finishPolylineDraft());
    leftToolbarEl.querySelector('#paint-cancel-polyline')?.addEventListener('click', () => paintViewport.cancelPolylineDraft());

    // Text tool
    leftToolbarEl.querySelector('#paint-text-input')?.addEventListener('input', (e) => {
      store.getState().setPaintSettings({ paintText: e.target.value });
    });
    leftToolbarEl.querySelector('#paint-text-font')?.addEventListener('change', (e) => {
      store.getState().setPaintSettings({ paintTextFont: e.target.value });
    });
    leftToolbarEl.querySelector('#paint-text-bold')?.addEventListener('click', () => {
      store.getState().setPaintSettings({ paintTextBold: !store.getState().paintTextBold });
    });
    leftToolbarEl.querySelector('#paint-text-italic')?.addEventListener('click', () => {
      store.getState().setPaintSettings({ paintTextItalic: !store.getState().paintTextItalic });
    });
    leftToolbarEl.querySelector('#paint-text-stroke')?.addEventListener('change', (e) => {
      store.getState().setPaintSettings({ paintTextStroke: e.target.checked });
    });
    leftToolbarEl.querySelector('#paint-text-stroke-color')?.addEventListener('input', (e) => {
      store.getState().setPaintSettings({ paintTextStrokeColor: e.target.value });
    });
    bindRange('#paint-text-stroke-w', 'paintTextStrokeWidth', (v) => `${v}px`);
    bindRange('#paint-text-angle', 'paintTextAngle', (v) => `${v}°`);

    // Sticker tool
    leftToolbarEl.querySelectorAll('[data-sticker-id]').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('[data-del-cstk]')) return;
        store.getState().setPaintSettings({ paintStickerId: card.dataset.stickerId });
      });
    });
    leftToolbarEl.querySelectorAll('[data-del-cstk]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        store.getState().deleteCustomSticker(btn.dataset.delCstk);
      });
    });
    leftToolbarEl.querySelector('#paint-upload-sticker')?.addEventListener('click', () => {
      if (onTriggerStickerUpload) onTriggerStickerUpload();
    });
    bindRange('#paint-sticker-scale', 'paintStickerScale', (v) => `${v}px`);
    bindRange('#paint-sticker-aspect', 'paintStickerAspect', (v) => `${Math.round(v * 100)}%`);
    bindRange('#paint-sticker-rot', 'paintStickerRotation', (v) => `${v}°`);
    leftToolbarEl.querySelector('#paint-sticker-confirm')?.addEventListener('click', () => paintViewport.confirmActiveSticker());
    leftToolbarEl.querySelector('#paint-sticker-cancel')?.addEventListener('click', () => paintViewport.cancelActiveSticker());

    // Color & brush sliders
    leftToolbarEl.querySelector('#paint-color')?.addEventListener('input', (e) => {
      store.getState().setPaintSettings({ paintColor: e.target.value });
    });
    leftToolbarEl.querySelectorAll('[data-swatch]').forEach((b) => {
      b.addEventListener('click', () => store.getState().setPaintSettings({ paintColor: b.dataset.swatch }));
    });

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
    const partInfo = !isBubble ? paintViewport.getActivePartInfo() : { isMultiPart: false, activePartIndex: 0, parts: [] };
    const exportFmt = getExportFormatInfo(state.fileSettings?.exportFormat);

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
        <div class="panel-header" data-collapse-key="paint-outliner-obj">
          <h2 class="panel-title">🎨 ${escapeHtml(obj?.name || 'Objekt')}</h2>
        </div>
        <p style="margin:0 0 8px;font-size:12px;color:var(--text-muted);">
          Änderungen werden live auf dieses 3D-Objekt übertragen.
        </p>
        ${
          partInfo.isMultiPart && partInfo.parts.length > 1
            ? `
          <div class="control-row" style="margin-bottom:8px;">
            <span class="control-label">Material-Teil</span>
            <select id="paint-part-select" class="select-input" style="flex:1;max-width:170px;" title="Wähle welcher Teil des 3D-Modells bemalt wird">
              ${partInfo.parts
                .map(
                  (p) =>
                    `<option value="${p.index}" ${p.index === partInfo.activePartIndex ? 'selected' : ''}>${escapeHtml(p.name)}</option>`
                )
                .join('')}
            </select>
          </div>
        `
            : ''
        }
        <div style="display:flex;flex-direction:column;gap:6px;">
          ${
            win.sourceWindowId
              ? `<button type="button" id="btn-back-to-model" class="btn btn-primary" style="justify-content:center;">← Zurück zum Model-Fenster</button>`
              : `<button type="button" id="btn-export-paint-obj" class="btn btn-primary" style="justify-content:center;">⬇ Objekt exportieren (${exportFmt.shortLabel})</button>`
          }
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
            <button type="button" id="btn-save-obj-as-tpl" class="btn btn-teal" style="justify-content:center;">★ Als Vorlage</button>
            <button type="button" id="btn-close-paint-win" class="btn" style="justify-content:center;">Schließen</button>
          </div>
        </div>
      `;

    outlinerEl.querySelector('#paint-part-select')?.addEventListener('change', (e) => {
      paintViewport.setActivePartIndex(Number(e.target.value));
    });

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
      const base = `${obj?.name || 'Textur'} Vorlage`;
      store.getState().saveCustomTexture(base, dataUrl);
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

    const aiStyle = typeof win.bubbleAiStyle === 'number' ? win.bubbleAiStyle : 30;
    const aiSeamless = win.bubbleAiSeamless !== false;
    const isAiBusy = aiGenBusyByWin.has(win.id);
    const aiError = aiGenErrorByWin.get(win.id) || '';
    const ov = win.bubbleAiOverlay?.active ? win.bubbleAiOverlay : null;

    const aiGeneratorSection = isBubble
      ? `
      <div class="inspector-section ai-tex-card">
        <div class="inspector-section-title">
          <span>✨ KI-Textur generieren</span>
          <span class="ai-style-badge" id="bubble-ai-style-label">${getAiStyleLabel(aiStyle)}</span>
        </div>
        <textarea
          id="bubble-ai-prompt"
          class="text-input ai-tex-prompt"
          rows="2"
          placeholder="z. B. Moosbewachsene Steinmauer, Anime-Holzplanken, bunte Ziegel…"
        >${escapeHtml(win.bubbleAiPrompt || '')}</textarea>
        <div class="control-row" style="margin-top:6px;">
          <span class="control-label">Stil</span>
          <div class="control-right" style="flex:1;justify-content:flex-end;">
            <input type="range" id="bubble-ai-style" class="range-slider" min="0" max="100" step="1" value="${aiStyle}" />
            <span class="val-pill" id="bubble-ai-style-val">${aiStyle}%</span>
          </div>
        </div>
        <div class="ai-style-scale">
          <span>Comic</span>
          <span>Handgemalt</span>
          <span>Realistisch</span>
        </div>
        <div class="control-row" style="margin-top:5px;">
          <label class="switch-label">
            <input type="checkbox" id="bubble-ai-seamless" ${aiSeamless ? 'checked' : ''} />
            <span>Nahtlos kachelbar (Seamless)</span>
          </label>
        </div>
        <button
          type="button"
          id="bubble-ai-generate"
          class="btn btn-teal"
          style="width:100%;justify-content:center;margin-top:7px;"
          ${isAiBusy ? 'disabled' : ''}
        >
          ${isAiBusy ? '⏳ Generiere Textur…' : '✨ Textur generieren'}
        </button>
        <div id="bubble-ai-error" class="ai-tex-error ${aiError ? '' : 'hidden'}">${escapeHtml(aiError)}</div>
        ${
          ov
            ? `
          <div class="ai-overlay-box">
            <div class="ai-overlay-head">
              <span>🎛 KI-Ebene anpassen</span>
              <span class="anim-mini-tag teal">Live</span>
            </div>
            <div class="control-row">
              <span class="control-label">Deckkraft</span>
              <div class="control-right">
                <input type="range" id="bubble-ai-op" class="range-slider" min="0" max="100" step="1" value="${Math.round((ov.opacity ?? 1) * 100)}" />
                <span class="val-pill">${Math.round((ov.opacity ?? 1) * 100)}%</span>
              </div>
            </div>
            <div class="control-row">
              <span class="control-label">Kacheln</span>
              <div class="control-right">
                <input type="range" id="bubble-ai-scale" class="range-slider" min="0.5" max="4" step="0.1" value="${Number(ov.scale ?? 1).toFixed(1)}" />
                <span class="val-pill">${Number(ov.scale ?? 1).toFixed(1)}×</span>
              </div>
            </div>
            <div class="control-row">
              <span class="control-label">Helligkeit</span>
              <div class="control-right">
                <input type="range" id="bubble-ai-bright" class="range-slider" min="50" max="150" step="1" value="${Math.round((ov.brightness ?? 1) * 100)}" />
                <span class="val-pill">${Math.round((ov.brightness ?? 1) * 100)}%</span>
              </div>
            </div>
            <div class="control-row">
              <span class="control-label">Mischmodus</span>
              <select id="bubble-ai-blend" class="select-input" style="flex:1;max-width:148px;">
                <option value="source-over" ${(ov.blendMode || 'source-over') === 'source-over' ? 'selected' : ''}>Normal</option>
                <option value="multiply" ${ov.blendMode === 'multiply' ? 'selected' : ''}>Multiplizieren</option>
                <option value="overlay" ${ov.blendMode === 'overlay' ? 'selected' : ''}>Überlagern</option>
                <option value="soft-light" ${ov.blendMode === 'soft-light' ? 'selected' : ''}>Weiches Licht</option>
              </select>
            </div>
            <div class="fuse-action-row" style="margin-top:6px;">
              <button type="button" id="bubble-ai-bake" class="btn btn-primary btn-compact" style="flex:1;justify-content:center;">✓ Fest einbacken</button>
              <button type="button" id="bubble-ai-discard" class="btn btn-danger btn-compact">✕ Verwerfen</button>
            </div>
            <div class="tool-options-hint" style="margin-top:4px;">
              Direktes Übermalen backt die Ebene automatisch mit Undo ein.
            </div>
          </div>
        `
            : ''
        }
      </div>
    `
      : '';

    inspectorEl.innerHTML = `
      ${aiGeneratorSection}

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
        <div class="inspector-section-title"><span>Vorgefertigte Texturen</span></div>
        <div class="texture-grid">
          ${presets
            .map(
              (pt) => `
            <div class="texture-card" data-preset-tex="${pt.id}" title="Auf Objekt oder Zeichenbereich legen: ${pt.name}">
              <img src="${pt.thumbDataUrl}" alt="${pt.name}" />
              <span>${pt.name}</span>
            </div>
          `
            )
            .join('')}
        </div>
      </div>

      <div class="inspector-section">
        <div class="inspector-section-title">
          <span>2D Textur-Vorschau</span>
          <div class="tex-action-group">
            <button type="button" id="paint-import-tex" class="btn btn-compact" title="Bilddatei (.png, .jpg, .webp) auf Textur laden">🖼 Laden</button>
            <button type="button" id="paint-export-png" class="btn btn-compact" title="Aktuelle Textur als PNG exportieren">⬇ PNG</button>
          </div>
        </div>
        <canvas id="paint-preview-canvas" width="240" height="240" class="paint-preview-canvas"></canvas>
      </div>
    `;

    if (isBubble) {
      const promptEl = inspectorEl.querySelector('#bubble-ai-prompt');
      const styleEl = inspectorEl.querySelector('#bubble-ai-style');
      const styleValEl = inspectorEl.querySelector('#bubble-ai-style-val');
      const styleLblEl = inspectorEl.querySelector('#bubble-ai-style-label');
      const seamlessEl = inspectorEl.querySelector('#bubble-ai-seamless');
      const genBtnEl = inspectorEl.querySelector('#bubble-ai-generate');
      const errEl = inspectorEl.querySelector('#bubble-ai-error');

      promptEl?.addEventListener('input', (e) => {
        store.getState().updatePaintWindowMeta(win.id, { bubbleAiPrompt: e.target.value });
      });

      styleEl?.addEventListener('input', (e) => {
        const v = Number(e.target.value);
        if (styleValEl) styleValEl.textContent = `${v}%`;
        if (styleLblEl) styleLblEl.textContent = getAiStyleLabel(v);
        store.getState().updatePaintWindowMeta(win.id, { bubbleAiStyle: v });
      });

      seamlessEl?.addEventListener('change', (e) => {
        store.getState().updatePaintWindowMeta(win.id, { bubbleAiSeamless: e.target.checked });
      });

      const syncOverlayMetaPatch = (patch) => {
        const curWin = store.getState().windows.find((w) => w.id === win.id);
        if (curWin?.bubbleAiOverlay?.active) {
          store.getState().updatePaintWindowMeta(win.id, {
            bubbleAiOverlay: { ...curWin.bubbleAiOverlay, ...patch }
          });
        }
      };

      const bindOverlaySlider = (sel, key, parseVal, fmt) => {
        const el = inspectorEl.querySelector(sel);
        if (!el) return;
        el.addEventListener('input', () => {
          const v = parseVal(el.value);
          const pill = el.parentElement?.querySelector('.val-pill');
          if (pill) pill.textContent = fmt(v);
          paintViewport.updatePendingAiOverlay({ [key]: v });
        });
        el.addEventListener('change', () => {
          const v = parseVal(el.value);
          syncOverlayMetaPatch({ [key]: v });
        });
      };

      bindOverlaySlider('#bubble-ai-op', 'opacity', (s) => Number(s) / 100, (v) => `${Math.round(v * 100)}%`);
      bindOverlaySlider('#bubble-ai-scale', 'scale', (s) => Number(s), (v) => `${v.toFixed(1)}×`);
      bindOverlaySlider('#bubble-ai-bright', 'brightness', (s) => Number(s) / 100, (v) => `${Math.round(v * 100)}%`);

      inspectorEl.querySelector('#bubble-ai-blend')?.addEventListener('change', (e) => {
        const blendMode = e.target.value;
        paintViewport.updatePendingAiOverlay({ blendMode });
        syncOverlayMetaPatch({ blendMode });
      });

      inspectorEl.querySelector('#bubble-ai-bake')?.addEventListener('click', () => {
        paintViewport.bakePendingAiOverlay(false);
      });

      inspectorEl.querySelector('#bubble-ai-discard')?.addEventListener('click', () => {
        paintViewport.discardPendingAiOverlay();
      });

      genBtnEl?.addEventListener('click', async () => {
        if (aiGenBusyByWin.has(win.id)) return;
        const promptText = (promptEl?.value || '').trim();
        if (!promptText) {
          const msg = 'Bitte gib zuerst eine Beschreibung für die Textur ein.';
          aiGenErrorByWin.set(win.id, msg);
          if (errEl) {
            errEl.textContent = msg;
            errEl.classList.remove('hidden');
          }
          store.getState().showToast(msg, 'error');
          promptEl?.focus();
          return;
        }

        const styleVal = Number(styleEl?.value ?? 30);
        const seamlessVal = seamlessEl ? seamlessEl.checked : true;

        aiGenBusyByWin.add(win.id);
        aiGenErrorByWin.delete(win.id);
        if (errEl) {
          errEl.textContent = '';
          errEl.classList.add('hidden');
        }
        genBtnEl.disabled = true;
        genBtnEl.textContent = '⏳ Generiere Textur…';

        try {
          const resp = await fetch('/api/textures/generate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              prompt: promptText,
              style: styleVal,
              seamless: seamlessVal
            })
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok || !data?.dataUrl) {
            throw new Error(data?.error || `Textur-Generierung fehlgeschlagen (${resp.status}).`);
          }

          const curActive = store.getState().getActiveWindow();
          if (curActive && curActive.id === win.id) {
            paintViewport.setPendingAiTexture(data.dataUrl);
            // If overlay controls were already mounted (regenerating), reset sliders to defaults
            const resetSlider = (sel, val, label) => {
              const el = inspectorEl.querySelector(sel);
              if (el) {
                el.value = String(val);
                const pill = el.parentElement?.querySelector('.val-pill');
                if (pill) pill.textContent = label;
              }
            };
            resetSlider('#bubble-ai-op', 100, '100%');
            resetSlider('#bubble-ai-scale', '1.0', '1.0×');
            resetSlider('#bubble-ai-bright', 100, '100%');
            const blendEl = inspectorEl.querySelector('#bubble-ai-blend');
            if (blendEl) blendEl.value = 'source-over';
            store.getState().showToast('KI-Textur generiert — passe sie an oder male direkt darüber!', 'success');
          }
        } catch (err) {
          const msg = err?.message || 'Fehler bei der KI-Textur-Generierung.';
          aiGenErrorByWin.set(win.id, msg);
          const curErrEl = inspectorEl.querySelector('#bubble-ai-error');
          if (curErrEl) {
            curErrEl.textContent = msg;
            curErrEl.classList.remove('hidden');
          }
          store.getState().showToast(msg, 'error');
        } finally {
          aiGenBusyByWin.delete(win.id);
          const curBtn = inspectorEl.querySelector('#bubble-ai-generate');
          if (curBtn) {
            curBtn.disabled = false;
            curBtn.textContent = '✨ Textur generieren';
          }
        }
      });
    }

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

    inspectorEl.querySelector('#paint-import-tex')?.addEventListener('click', () => {
      if (onTriggerTextureUpload) onTriggerTextureUpload('paint');
    });

    inspectorEl.querySelector('#paint-export-png')?.addEventListener('click', async () => {
      const s = store.getState();
      const dataUrl = paintViewport.getTextureDataUrl();
      if (!dataUrl) return;
      const base = isBubble ? (win.bubbleName || 'Texturblase') : (obj?.name || 'Textur');
      try {
        const res = await exportTexturePng(dataUrl, `${base}_Textur.png`, s.fileSettings);
        if (!res.cancelled) {
          s.showToast(`Textur gespeichert: ${res.location}`, 'success');
        }
      } catch (err) {
        s.showToast(`Textur-Export fehlgeschlagen: ${err.message}`, 'error');
      }
    });

    const previewEl = inspectorEl.querySelector('#paint-preview-canvas');
    paintViewport.setPreviewCanvas(previewEl);
  }

  let prevLeftSig = '';
  let prevRightSig = '';
  let prevBannerSig = '';

  function sync(state) {
    const win = state.getActiveWindow();
    syncBubbleShapeHud(win);
    if (!win || win.kind !== 'paint') {
      prevLeftSig = '';
      prevRightSig = '';
      prevBannerSig = '';
      renderPaintBanner(state, null);
      return;
    }

    // Note: intentionally exclude paintText & continuously dragged slider values when focused inside text input
    const leftSig = JSON.stringify({
      winId: win.id,
      paintTool: state.paintTool,
      paintColor: state.paintColor,
      paintSymmetryX: state.paintSymmetryX,
      paintStampShape: state.paintStampShape,
      paintNavMode: state.paintNavMode,
      paintSelectSubMode: state.paintSelectSubMode,
      paintHasMask: state.paintHasMask,
      paintPolyPointCount: state.paintPolyPointCount,
      paintLineMode: state.paintLineMode,
      paintCurvePhase: state.paintCurvePhase,
      paintPolylineCount: state.paintPolylineCount,
      paintTextFont: state.paintTextFont,
      paintTextBold: state.paintTextBold,
      paintTextItalic: state.paintTextItalic,
      paintTextStroke: state.paintTextStroke,
      paintTextStrokeColor: state.paintTextStrokeColor,
      paintStickerId: state.paintStickerId,
      paintHasActiveSticker: state.paintHasActiveSticker,
      customStickerIds: state.customStickers.map((c) => c.id)
    });

    if (leftSig !== prevLeftSig) {
      prevLeftSig = leftSig;
      renderLeftPaintTools(state);
    } else {
      // Live-sync range inputs if modified externally (e.g. Shift+Wheel / Alt+Wheel on sticker)
      const syncSlider = (sel, val, fmt) => {
        const el = leftToolbarEl.querySelector(sel);
        if (el && document.activeElement !== el && Number(el.value) !== Number(val)) {
          el.value = String(val);
          const pill = el.parentElement?.querySelector('.val-pill');
          if (pill) pill.textContent = fmt(val);
        }
      };
      syncSlider('#paint-sticker-scale', state.paintStickerScale, (v) => `${v}px`);
      syncSlider('#paint-sticker-aspect', state.paintStickerAspect, (v) => `${Math.round(v * 100)}%`);
      syncSlider('#paint-sticker-rot', state.paintStickerRotation, (v) => `${v}°`);
      syncSlider('#paint-size', state.paintSize, (v) => `${v}px`);
    }

    const bannerSig = JSON.stringify({
      winId: win.id,
      paintNavMode: state.paintNavMode,
      paintSelectSubMode: state.paintSelectSubMode,
      paintHasMask: state.paintHasMask,
      paintPolyPointCount: state.paintPolyPointCount,
      paintTool: state.paintTool,
      paintLineMode: state.paintLineMode,
      paintCurvePhase: state.paintCurvePhase,
      paintPolylineCount: state.paintPolylineCount,
      paintHasActiveSticker: state.paintHasActiveSticker
    });

    if (bannerSig !== prevBannerSig) {
      prevBannerSig = bannerSig;
      renderPaintBanner(state, win);
    }

    const obj = state.getObjectForPaintWindow(win);
    const partInfo = paintViewport.getActivePartInfo();
    const rightSig = JSON.stringify({
      winId: win.id,
      target: win.paintTarget,
      objId: obj?.id || null,
      objName: obj?.name || null,
      exportFormat: state.fileSettings?.exportFormat || 'glb',
      partCount: partInfo.parts.length,
      activePartIndex: partInfo.activePartIndex,
      assetRev: state.assetRevision || 0,
      customTexIds: state.customTextures.map((c) => c.id),
      bubbleAiOverlayActive: win.paintTarget === 'bubble' ? Boolean(win.bubbleAiOverlay?.active) : false
    });

    if (rightSig !== prevRightSig) {
      prevRightSig = rightSig;
      renderRightPaintPanels(state, win);
    }
  }

  sync(store.getState());
  return store.subscribe(sync);
}
