import { store, THEME_PRESETS } from '../store.js';
import { exportToGLB } from '../export/glbExporter.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function initTopBar(topbarEl, modalBackdropEl, modalDialogEl, fileInputEl, onTriggerImport) {
  function getTargetModelWindow(state) {
    const active = state.getActiveWindow();
    if (active?.kind === 'model') return { id: active.id, title: active.title, objects: state.objects, selectedId: state.selectedId };
    const last = state.windows.find((w) => w.id === state.lastModelWindowId) || state.windows.find((w) => w.kind === 'model');
    return last || { id: null, title: 'Model', objects: [], selectedId: null };
  }

  function renderTopBar(state) {
    const activeWin = state.getActiveWindow();
    const isModel = activeWin?.kind === 'model';
    const paintObj = !isModel ? state.getObjectForPaintWindow(activeWin) : null;
    const hasSel = isModel ? Boolean(state.selectedId) : Boolean(paintObj);
    const targetModelWin = getTargetModelWindow(state);

    topbarEl.innerHTML = `
      <div class="brand-wrap">
        <div class="brand-badge">AAP</div>
        <div>
          <h1 class="brand-title">AAPimation <span class="brand-sub">Mini-Blender für Anime-Umgebungen</span></h1>
        </div>
      </div>

      <div class="topbar-group">
        <button type="button" id="tb-undo" class="btn" ${!isModel || state.past.length === 0 ? 'disabled' : ''} title="Rückgängig (Strg+Z)">↶ Undo</button>
        <button type="button" id="tb-redo" class="btn" ${!isModel || state.future.length === 0 ? 'disabled' : ''} title="Wiederherstellen (Strg+Y)">↷ Redo</button>
        <button type="button" id="tb-dup" class="btn" ${!isModel || !hasSel ? 'disabled' : ''} title="Auswahl duplizieren (Shift+D)">⧉ Duplizieren</button>
        <button type="button" id="tb-del" class="btn btn-danger" ${!isModel || !hasSel ? 'disabled' : ''} title="Löschen (X / Entf)">✕ Löschen</button>

        <div class="topbar-divider"></div>

        <button type="button" id="tb-import-model" class="btn btn-teal" title="3D-Objekt importieren (.vrm, .glb, .gltf, .obj, .fbx, .stl)">⬆ 3D Import</button>
        <button type="button" id="tb-demo" class="btn" ${!isModel ? 'disabled' : ''} title="Anime-Straßenecke laden">Demo-Szene</button>
        <button type="button" id="tb-new" class="btn" ${!isModel ? 'disabled' : ''} title="Leere Szene starten">Neu</button>
        <button type="button" id="tb-save" class="btn" title="Projekt als JSON speichern">Speichern</button>
        <button type="button" id="tb-load" class="btn" title="Projekt-JSON laden">Laden</button>

        <div class="topbar-divider"></div>

        <button type="button" id="tb-settings" class="btn" title="Studio-Farbverlauf & Einstellungen">⚙ Einstellungen</button>
        <button type="button" id="tb-help" class="btn btn-icon-only" title="Tastenkürzel anzeigen">?</button>

        <div class="topbar-divider"></div>

        <button type="button" id="tb-export-sel" class="btn btn-teal" ${!hasSel ? 'disabled' : ''} title="Ausgewähltes Objekt als Blender-.glb exportieren">
          ⬇ Auswahl .glb
        </button>
        <button type="button" id="tb-export-all" class="btn btn-primary" ${targetModelWin.objects.length === 0 ? 'disabled' : ''} title="Model-Szene als Blender-.glb exportieren">
          ⬇ Blender Export (.glb)
        </button>
      </div>
    `;

    topbarEl.querySelector('#tb-undo')?.addEventListener('click', () => store.getState().undo());
    topbarEl.querySelector('#tb-redo')?.addEventListener('click', () => store.getState().redo());
    topbarEl.querySelector('#tb-dup')?.addEventListener('click', () => store.getState().duplicateSelected());
    topbarEl.querySelector('#tb-del')?.addEventListener('click', () => store.getState().deleteSelected());

    topbarEl.querySelector('#tb-import-model')?.addEventListener('click', () => {
      if (onTriggerImport) onTriggerImport('model');
    });

    topbarEl.querySelector('#tb-demo')?.addEventListener('click', () => store.getState().loadStarterScene());
    topbarEl.querySelector('#tb-new')?.addEventListener('click', () => store.getState().clearScene());

    topbarEl.querySelector('#tb-save')?.addEventListener('click', () => {
      const json = store.getState().exportProjectJSON();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'AAPimation_Projekt.aap.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      store.getState().showToast('Projekt gespeichert (.aap.json)', 'success');
    });

    topbarEl.querySelector('#tb-load')?.addEventListener('click', () => {
      fileInputEl.value = '';
      fileInputEl.click();
    });

    topbarEl.querySelector('#tb-settings')?.addEventListener('click', () => {
      store.getState().setActiveModal('settings');
    });

    topbarEl.querySelector('#tb-help')?.addEventListener('click', () => {
      store.getState().setActiveModal('shortcuts');
    });

    topbarEl.querySelector('#tb-export-sel')?.addEventListener('click', async () => {
      const s = store.getState();
      const curWin = s.getActiveWindow();
      const obj =
        curWin?.kind === 'paint'
          ? s.getObjectForPaintWindow(curWin)
          : s.objects.find((o) => o.id === s.selectedId);
      if (!obj) return;
      try {
        const safe = obj.name.replace(/[^\w\-äöüÄÖÜß]/g, '_') || 'Objekt';
        const res = await exportToGLB([obj], `${safe}.glb`);
        s.showToast(`Exportiert: ${res.filename} (${Math.round(res.bytes / 1024)} KB)`, 'success');
      } catch (err) {
        s.showToast(`Export-Fehler: ${err.message}`, 'error');
      }
    });

    topbarEl.querySelector('#tb-export-all')?.addEventListener('click', async () => {
      const s = store.getState();
      const mw = getTargetModelWindow(s);
      try {
        const res = await exportToGLB(mw.objects, 'AAPimation_Szene.glb');
        s.showToast(`Blender .glb exportiert (${res.objectCount} Objekte, ${Math.round(res.bytes / 1024)} KB)`, 'success');
      } catch (err) {
        s.showToast(`Export-Fehler: ${err.message}`, 'error');
      }
    });
  }

  function renderModal(state) {
    if (!state.activeModal) {
      modalBackdropEl.classList.add('hidden');
      return;
    }

    modalBackdropEl.classList.remove('hidden');

    if (state.activeModal === 'new-paint-window') {
      const targetWin = getTargetModelWindow(state);
      const objs = targetWin.objects || [];

      modalDialogEl.innerHTML = `
        <div class="modal-header">
          <h2 class="modal-title">Neues Zeichen-Fenster öffnen</h2>
          <button type="button" id="modal-close" class="btn btn-icon-only">✕</button>
        </div>
        <p style="margin:0 0 12px;font-size:12.5px;color:var(--text-muted);">
          Was möchtest du im neuen Zeichen-Fenster bearbeiten?
        </p>

        <div class="paint-choice-list">
          <div class="paint-choice-card">
            <div class="paint-choice-title">1. Objekt aus „${escapeHtml(targetWin.title)}“ rüberbringen</div>
            <p class="paint-choice-desc">Öffnet ein vorhandenes 3D-Objekt aus deinem Model-Fenster direkt im Zeichenmodus.</p>
            ${
              objs.length > 0
                ? `
              <div style="display:flex;gap:8px;margin-top:8px;">
                <select id="npw-obj-select" class="select-input" style="flex:1;">
                  ${objs
                    .map(
                      (o) =>
                        `<option value="${o.id}" ${o.id === targetWin.selectedId ? 'selected' : ''}>${escapeHtml(o.name)}</option>`
                    )
                    .join('')}
                </select>
                <button type="button" id="npw-open-existing" class="btn btn-primary">Rüberbringen</button>
              </div>
            `
                : `<span style="font-size:11.5px;color:var(--rose);">Keine Objekte im aktuellen Model-Fenster vorhanden.</span>`
            }
          </div>

          <div class="paint-choice-card">
            <div class="paint-choice-title">2. Neues 3D-Objekt importieren</div>
            <p class="paint-choice-desc">Lädt eine 3D-Datei (.vrm, .glb, .gltf, .obj, .fbx, .stl) direkt zum Bemalen.</p>
            <button type="button" id="npw-import" class="btn btn-teal" style="margin-top:8px;">⬆ Datei auswählen &amp; in Zeichenmodus laden</button>
          </div>

          <div class="paint-choice-card">
            <div class="paint-choice-title">3. Textur zeichnen (Texturblase)</div>
            <p class="paint-choice-desc">Öffnet eine runde 3D-Texturblase, um eigene Texturvorlagen für Objekte zu malen und zu speichern.</p>
            <button type="button" id="npw-bubble" class="btn btn-primary" style="margin-top:8px;">🫧 Texturblase öffnen</button>
          </div>
        </div>
      `;

      modalDialogEl.querySelector('#modal-close')?.addEventListener('click', () => store.getState().setActiveModal(null));

      modalDialogEl.querySelector('#npw-open-existing')?.addEventListener('click', () => {
        const oid = modalDialogEl.querySelector('#npw-obj-select')?.value;
        store.getState().setActiveModal(null);
        if (oid && targetWin.id) {
          store.getState().openObjectInPaintMode(targetWin.id, oid);
        }
      });

      modalDialogEl.querySelector('#npw-import')?.addEventListener('click', () => {
        if (onTriggerImport) onTriggerImport('paint');
      });

      modalDialogEl.querySelector('#npw-bubble')?.addEventListener('click', () => {
        store.getState().openTextureBubbleWindow();
      });
    } else if (state.activeModal === 'settings') {
      const t = state.theme;
      modalDialogEl.innerHTML = `
        <div class="modal-header">
          <h2 class="modal-title">Studio-Design &amp; Farben</h2>
          <button type="button" id="modal-close" class="btn btn-icon-only">✕</button>
        </div>

        <div class="section-label"><span>Schnell-Presets</span></div>
        <div class="preset-grid">
          ${THEME_PRESETS.map(
            (p) => `
            <button type="button" class="preset-card" data-preset="${p.id}">
              <span class="preset-swatch" style="background:linear-gradient(135deg, ${p.theme.gradStart}, ${p.theme.gradMid}, ${p.theme.gradEnd});"></span>
              <span>${p.name}</span>
            </button>
          `
          ).join('')}
        </div>

        <div class="inspector-section">
          <div class="inspector-section-title"><span>Äußerer Studio-Verlauf</span></div>
          <div class="control-row">
            <span class="control-label">Oben-Links (Startfarbe)</span>
            <input type="color" id="th-start" class="color-input" value="${t.gradStart}" />
          </div>
          <div class="control-row">
            <span class="control-label">Mitte (Übergang)</span>
            <input type="color" id="th-mid" class="color-input" value="${t.gradMid}" />
          </div>
          <div class="control-row">
            <span class="control-label">Unten-Rechts (Endfarbe)</span>
            <input type="color" id="th-end" class="color-input" value="${t.gradEnd}" />
          </div>
          <div class="control-row">
            <span class="control-label">Verlaufswinkel</span>
            <div class="control-right">
              <input type="range" id="th-angle" class="range-slider" min="0" max="360" step="5" value="${t.gradAngle}" />
              <span class="val-pill">${t.gradAngle}°</span>
            </div>
          </div>
        </div>

        <div class="inspector-section">
          <div class="inspector-section-title"><span>3D-Viewport (Immer einfarbig)</span></div>
          <div class="control-row">
            <span class="control-label">Viewport-Hintergrund</span>
            <input type="color" id="th-vp" class="color-input" value="${t.viewportBg}" />
          </div>
        </div>

        <div style="display:flex;justify-content:space-between;margin-top:12px;">
          <button type="button" id="th-reset" class="btn">Standard wiederherstellen</button>
          <button type="button" id="th-done" class="btn btn-primary">Fertig</button>
        </div>
      `;

      modalDialogEl.querySelector('#modal-close')?.addEventListener('click', () => store.getState().setActiveModal(null));
      modalDialogEl.querySelector('#th-done')?.addEventListener('click', () => store.getState().setActiveModal(null));
      modalDialogEl.querySelector('#th-reset')?.addEventListener('click', () => {
        store.getState().resetTheme();
        renderModal(store.getState());
      });

      modalDialogEl.querySelectorAll('[data-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const preset = THEME_PRESETS.find((p) => p.id === btn.dataset.preset);
          if (preset) {
            store.getState().setTheme(preset.theme);
            renderModal(store.getState());
          }
        });
      });

      const bindThemeColor = (id, key) => {
        const el = modalDialogEl.querySelector(id);
        el?.addEventListener('input', () => store.getState().setTheme({ [key]: el.value }));
      };
      bindThemeColor('#th-start', 'gradStart');
      bindThemeColor('#th-mid', 'gradMid');
      bindThemeColor('#th-end', 'gradEnd');
      bindThemeColor('#th-vp', 'viewportBg');

      const angEl = modalDialogEl.querySelector('#th-angle');
      angEl?.addEventListener('input', () => {
        const v = Number(angEl.value);
        angEl.parentElement.querySelector('.val-pill').textContent = `${v}°`;
        store.getState().setTheme({ gradAngle: v });
      });
    } else if (state.activeModal === 'shortcuts') {
      modalDialogEl.innerHTML = `
        <div class="modal-header">
          <h2 class="modal-title">Blender-Steuerung &amp; Zeichenmodus</h2>
          <button type="button" id="modal-close" class="btn btn-icon-only">✕</button>
        </div>
        <table class="shortcut-table">
          <tr><td>Model: Mittlere MT</td><td>Kamera drehen (Orbit) · Shift+MMT: Verschieben</td></tr>
          <tr><td>Zeichenmodus: MMT</td><td>Kamera vertikal &amp; horizontal verschieben (Pan)</td></tr>
          <tr><td>Zeichenmodus: RMT</td><td>Um das Objekt drehen · LMT: Direkt bemalen</td></tr>
          <tr><td>G / R / S</td><td>Bewegen / Drehen / Skalieren (+ X/Y/Z Achse)</td></tr>
          <tr><td>Shift + D</td><td>Objekt duplizieren</td></tr>
          <tr><td>X oder Entf</td><td>Objekt löschen</td></tr>
          <tr><td>Strg + Z / Strg + Y</td><td>Rückgängig / Wiederherstellen (Model &amp; Zeichnen)</td></tr>
          <tr><td>3D-Import</td><td>Unterstützt .vrm, .glb, .gltf, .obj, .fbx, .stl</td></tr>
        </table>
      `;
      modalDialogEl.querySelector('#modal-close')?.addEventListener('click', () => store.getState().setActiveModal(null));
    }
  }

  fileInputEl.addEventListener('change', async () => {
    const file = fileInputEl.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      store.getState().importProjectJSON(text);
    } catch (err) {
      store.getState().showToast(`Ladefehler: ${err.message}`, 'error');
    }
  });

  modalBackdropEl.addEventListener('click', (e) => {
    if (e.target === modalBackdropEl) store.getState().setActiveModal(null);
  });

  let prevBarSig = '';
  let prevModalSig = '';

  function sync(state) {
    const activeWin = state.getActiveWindow();
    const targetMw = getTargetModelWindow(state);
    const barSig = `${state.activeWindowId}|${activeWin?.kind}|${state.selectedId}|${state.objects.length}|${state.past.length}|${state.future.length}|${targetMw.objects.length}`;
    if (barSig !== prevBarSig) {
      prevBarSig = barSig;
      renderTopBar(state);
    }

    const modalSig = `${state.activeModal}|${state.activeWindowId}`;
    if (modalSig !== prevModalSig) {
      prevModalSig = modalSig;
      renderModal(state);
    }
  }

  sync(store.getState());
  return store.subscribe(sync);
}
