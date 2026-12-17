import { store, THEME_PRESETS } from '../store.js';
import {
  exportSceneObjects,
  EXPORT_FORMATS,
  getExportFormatInfo,
  replaceFileExtension
} from '../export/modelExporter.js';
import {
  saveBlobWithSettings,
  pickTargetDirectory,
  clearTargetDirectory,
  isDirectoryPickerSupported
} from '../export/fileIO.js';
import {
  KEYBINDING_CATEGORIES,
  KEYBINDING_DEFS,
  bindingFromKeyboardEvent,
  formatKeybinding,
  findKeybindingConflicts,
  bindingSignature
} from '../keybindings.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function initTopBar(topbarEl, modalBackdropEl, modalDialogEl, fileInputEl, onTriggerImport) {
  let recordingActionId = null;
  let activeCaptureHandler = null;

  function stopKeyCapture() {
    if (activeCaptureHandler) {
      window.removeEventListener('keydown', activeCaptureHandler, true);
      activeCaptureHandler = null;
    }
    recordingActionId = null;
  }

  function getTargetModelWindow(state) {
    const active = state.getActiveWindow();
    if (active?.kind === 'model') return { id: active.id, title: active.title, objects: state.objects, selectedId: state.selectedId };
    const last = state.windows.find((w) => w.id === state.lastModelWindowId) || state.windows.find((w) => w.kind === 'model');
    return last || { id: null, title: 'Model', objects: [], selectedId: null };
  }

  function renderTopBar(state) {
    const activeWin = state.getActiveWindow();
    const isModel = activeWin?.kind === 'model';
    const isAnim = activeWin?.kind === 'animation';
    const canUndo = isModel ? state.past.length > 0 : isAnim ? (activeWin.past?.length || 0) > 0 : false;
    const canRedo = isModel ? state.future.length > 0 : isAnim ? (activeWin.future?.length || 0) > 0 : false;
    const paintObj = activeWin?.kind === 'paint' ? state.getObjectForPaintWindow(activeWin) : null;
    const hasSel = isModel ? Boolean(state.selectedId) : Boolean(paintObj);
    const targetModelWin = getTargetModelWindow(state);
    const exportFmt = getExportFormatInfo(state.fileSettings?.exportFormat);

    topbarEl.innerHTML = `
      <div class="brand-wrap">
        <div class="brand-badge">AAP</div>
        <div>
          <h1 class="brand-title">AAPimation <span class="brand-sub">Easy-to-use 3D software</span></h1>
        </div>
      </div>

      <div class="topbar-group">
        <button type="button" id="tb-undo" class="btn" ${!canUndo ? 'disabled' : ''} title="Rückgängig (Strg+Z)">↶ Undo</button>
        <button type="button" id="tb-redo" class="btn" ${!canRedo ? 'disabled' : ''} title="Wiederherstellen (Strg+Y)">↷ Redo</button>
        <button type="button" id="tb-dup" class="btn" ${!isModel || !hasSel ? 'disabled' : ''} title="Auswahl duplizieren (Shift+D)">⧉ Duplizieren</button>
        <button type="button" id="tb-del" class="btn btn-danger" ${!isModel || !hasSel ? 'disabled' : ''} title="Löschen (X / Entf)">✕ Löschen</button>

        <div class="topbar-divider"></div>

        <button type="button" id="tb-import-model" class="btn btn-teal" title="3D-Objekt importieren (.vrm, .glb, .gltf, .obj, .fbx, .stl)">⬆ 3D Import</button>
        <button type="button" id="tb-demo" class="btn" ${!isModel ? 'disabled' : ''} title="Anime-Straßenecke laden">Demo-Szene</button>
        <button type="button" id="tb-new" class="btn" ${!isModel ? 'disabled' : ''} title="Leere Szene starten">Neu</button>
        <button type="button" id="tb-save" class="btn" title="${state.fileSettings?.saveScope === 'active_window' ? 'Nur aktuell aktives Fenster als JSON speichern (änderbar in Einstellungen)' : 'Gesamtes Projekt (alle Fenster &amp; Animationen) als JSON speichern'}">Speichern</button>
        <button type="button" id="tb-load" class="btn" title="Projekt- oder Fenster-JSON laden">Laden</button>

        <div class="topbar-divider"></div>

        <button type="button" id="tb-settings" class="btn" title="Export-Format, Pfade &amp; Studio-Design">⚙ Einstellungen</button>
        <button type="button" id="tb-help" class="btn btn-icon-only" title="Tastenkürzel anzeigen">?</button>

        <div class="topbar-divider"></div>

        <button type="button" id="tb-export-sel" class="btn btn-teal" ${!hasSel ? 'disabled' : ''} title="Ausgewähltes Objekt exportieren (${escapeHtml(exportFmt.name)})">
          ⬇ Auswahl ${escapeHtml(exportFmt.shortLabel)}
        </button>
        ${
          isAnim
            ? `
        <button type="button" id="tb-export-all" class="btn btn-primary" title="Animations-Clip als MP4, MOV oder PNG-Sequenz rendern">
          🎬 Clip rendern
        </button>
        `
            : `
        <button type="button" id="tb-export-all" class="btn btn-primary" ${targetModelWin.objects.length === 0 ? 'disabled' : ''} title="Gesamte Szene exportieren (${escapeHtml(exportFmt.name)}) — Format unter Einstellungen änderbar">
          ⬇ Szene Export (${escapeHtml(exportFmt.shortLabel)})
        </button>
        `
        }
      </div>
    `;

    topbarEl.querySelector('#tb-undo')?.addEventListener('click', () => store.getState().undo());
    topbarEl.querySelector('#tb-redo')?.addEventListener('click', () => store.getState().redo());
    topbarEl.querySelector('#tb-dup')?.addEventListener('click', () => store.getState().duplicateSelected());
    topbarEl.querySelector('#tb-del')?.addEventListener('click', () => store.getState().deleteSelected());

    topbarEl.querySelector('#tb-import-model')?.addEventListener('click', () => {
      const curKind = store.getState().getActiveWindow()?.kind;
      if (onTriggerImport) onTriggerImport(curKind === 'animation' ? 'animation' : 'model');
    });

    topbarEl.querySelector('#tb-demo')?.addEventListener('click', () => store.getState().loadStarterScene());
    topbarEl.querySelector('#tb-new')?.addEventListener('click', () => store.getState().clearScene());

    topbarEl.querySelector('#tb-save')?.addEventListener('click', async () => {
      const s = store.getState();
      try {
        const json = await s.exportProjectJSON();
        const blob = new Blob([json], { type: 'application/json' });
        const isWinOnly = s.fileSettings?.saveScope === 'active_window';
        const activeWin = s.getActiveWindow();
        const safeWinTitle = (activeWin?.title || 'Fenster').replace(/[^\w\-äöüÄÖÜß]/g, '_');
        const res = await saveBlobWithSettings(blob, {
          kind: 'save',
          fileSettings: s.fileSettings,
          overrideFileName: isWinOnly ? `${safeWinTitle}.aap.json` : null,
          extension: '.aap.json',
          mimeType: 'application/json',
          description: isWinOnly ? 'AAPimation-Fenster (.aap.json)' : 'AAPimation-Projekt (.aap.json)'
        });
        if (!res.cancelled) {
          const scopeLabel = isWinOnly ? `Aktives Fenster („${activeWin?.title || 'Fenster'}“)` : 'Gesamtes Projekt';
          s.showToast(`${scopeLabel} gespeichert: ${res.location}`, 'success');
        }
      } catch (err) {
        s.showToast(`Speicherfehler: ${err.message}`, 'error');
      }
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
        const res = await exportSceneObjects([obj], safe, s.fileSettings);
        if (!res.cancelled) {
          const texInfo = res.textureCount > 0 ? `, ${res.textureCount} Textur${res.textureCount === 1 ? '' : 'en'}` : '';
          s.showToast(`Exportiert: ${res.location} (${Math.round(res.bytes / 1024)} KB${texInfo})`, 'success');
        }
      } catch (err) {
        s.showToast(`Export-Fehler: ${err.message}`, 'error');
      }
    });

    topbarEl.querySelector('#tb-export-all')?.addEventListener('click', async () => {
      const s = store.getState();
      if (s.getActiveWindow()?.kind === 'animation') {
        s.setActiveModal('anim-render-clip');
        return;
      }
      const mw = getTargetModelWindow(s);
      try {
        const res = await exportSceneObjects(mw.objects, null, s.fileSettings);
        if (!res.cancelled) {
          const texInfo = res.textureCount > 0 ? `, ${res.textureCount} Textur${res.textureCount === 1 ? '' : 'en'}` : '';
          s.showToast(
            `Szene exportiert: ${res.location} (${res.objectCount} Objekte, ${Math.round(res.bytes / 1024)} KB${texInfo})`,
            'success'
          );
        }
      } catch (err) {
        s.showToast(`Export-Fehler: ${err.message}`, 'error');
      }
    });
  }

  function renderModal(state) {
    if (!state.activeModal) {
      stopKeyCapture();
      modalBackdropEl.classList.add('hidden');
      return;
    }
    if (state.activeModal.startsWith('anim-')) {
      stopKeyCapture();
      return;
    }
    if (state.activeModal !== 'keybindings') {
      stopKeyCapture();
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
      const fs = state.fileSettings || {};
      const canPickDir = isDirectoryPickerSupported();

      modalDialogEl.innerHTML = `
        <div class="modal-header">
          <h2 class="modal-title">Einstellungen — Pfade, Steuerung &amp; Design</h2>
          <button type="button" id="modal-close" class="btn btn-icon-only">✕</button>
        </div>

        <div class="kb-settings-bar">
          <div class="kb-settings-bar-text">
            <strong>⌨ Tastenkombinationen (Keybindings)</strong>
            <span class="kb-settings-bar-sub">Alle Shortcuts für Model, Zeichnen &amp; Animation frei belegen</span>
          </div>
          <button type="button" id="open-keybindings-btn" class="btn btn-primary">⌨ Keybindings</button>
        </div>

        <div class="inspector-section">
          <div class="inspector-section-title">
            <span>Speicher-, Export- &amp; Foto-Pfade</span>
            <button type="button" id="fs-reset" class="banner-btn">Zurücksetzen</button>
          </div>

          <div class="path-group">
            <div class="path-group-title">💾 Projekt speichern (.aap.json)</div>
            <div class="control-row">
              <span class="control-label">Speicherumfang</span>
              <select id="fs-save-scope" class="select-input" style="flex:1;">
                <option value="project" ${fs.saveScope !== 'active_window' ? 'selected' : ''}>Gesamtes Projekt (alle Fenster &amp; Animationen)</option>
                <option value="active_window" ${fs.saveScope === 'active_window' ? 'selected' : ''}>Nur aktuell aktives Fenster speichern</option>
              </select>
            </div>
            <p class="tool-options-hint" style="margin:0 0 4px;">
              ${
                fs.saveScope === 'active_window'
                  ? 'Speichert ausschließlich den aktuell geöffneten Tab (Model-, Zeichen- oder Animations-Fenster).'
                  : 'Standard: Speichert dein komplettes Projekt inkl. aller Model-, Zeichen- & Animations-Fenster, Unterszenen, Kameras, Keyframes & Assets.'
              }
            </p>
            <div class="control-row">
              <span class="control-label">Speicherpfad</span>
              <div class="path-input-row">
                <input type="text" id="fs-save-path" class="text-input" style="flex:1;" placeholder="z. B. Projekte/Anime" value="${escapeHtml(fs.savePath || '')}" />
                ${
                  canPickDir
                    ? `<button type="button" id="fs-pick-save-dir" class="btn btn-compact" title="Lokalen Zielordner direkt auswählen">📁 Ordner</button>`
                    : ''
                }
              </div>
            </div>
            ${
              fs.saveDirName
                ? `
              <div class="dir-linked-row">
                <span>✓ Verknüpfter Ordner: <strong>${escapeHtml(fs.saveDirName)}</strong></span>
                <button type="button" id="fs-clear-save-dir" class="banner-btn">Trennen</button>
              </div>
            `
                : ''
            }
            <div class="control-row">
              <span class="control-label">Dateiname</span>
              <input type="text" id="fs-save-name" class="text-input" style="flex:1;" value="${escapeHtml(fs.saveFileName || 'AAPimation_Projekt.aap.json')}" />
            </div>
            <div class="control-row">
              <label class="switch-label">
                <input type="checkbox" id="fs-ask-save" ${fs.askOnSave ? 'checked' : ''} />
                <span>Beim Speichern immer Speicherort abfragen (Speichern unter)</span>
              </label>
            </div>
          </div>

          <hr style="border:none;border-top:1px solid var(--border);margin:9px 0;" />

          <div class="path-group">
            ${(() => {
              const curFmt = getExportFormatInfo(fs.exportFormat);
              const fmtHints = {
                glb: 'GLB bettet alle gemalten & importierten Texturen direkt in einer kompakten Datei ein (ideal für Blender, Unity, Godot & Web).',
                gltf: 'GLTF speichert das 3D-Modell als lesbares JSON inkl. eingebetteter Texturen.',
                obj: 'OBJ wird als .zip-Paket mit .obj, .mtl und allen Texturen im Ordner textures/*.png geliefert — direkt bereit für weitere Verwendung.',
                stl: 'Binäres STL für 3D-Druck & CAD (reine Geometrie ohne Texturen/Farben).',
                ply: 'PLY speichert das Mesh mit direkt auf die Vertices eingebrannten Textur- & Materialfarben.'
              };
              return `
                <div class="path-group-title">⬇ 3D-Export (${escapeHtml(curFmt.name)})</div>
                <div class="control-row">
                  <span class="control-label">Export-Format</span>
                  <select id="fs-export-format" class="select-input" style="flex:1;">
                    ${EXPORT_FORMATS.map(
                      (f) => `<option value="${f.id}" ${f.id === curFmt.id ? 'selected' : ''}>${escapeHtml(f.label)}</option>`
                    ).join('')}
                  </select>
                </div>
                <p id="fs-export-fmt-hint" class="tool-options-hint" style="margin:0 0 4px;">${fmtHints[curFmt.id] || ''}</p>
              `;
            })()}
            <div class="control-row">
              <span class="control-label">Export-Pfad</span>
              <div class="path-input-row">
                <input type="text" id="fs-export-path" class="text-input" style="flex:1;" placeholder="z. B. Exporte/3D" value="${escapeHtml(fs.exportPath || '')}" />
                ${
                  canPickDir
                    ? `<button type="button" id="fs-pick-export-dir" class="btn btn-compact" title="Lokalen Export-Ordner direkt auswählen">📁 Ordner</button>`
                    : ''
                }
              </div>
            </div>
            ${
              fs.exportDirName
                ? `
              <div class="dir-linked-row">
                <span>✓ Verknüpfter Ordner: <strong>${escapeHtml(fs.exportDirName)}</strong></span>
                <button type="button" id="fs-clear-export-dir" class="banner-btn">Trennen</button>
              </div>
            `
                : ''
            }
            <div class="control-row">
              <span class="control-label">Export-Dateiname</span>
              <input type="text" id="fs-export-name" class="text-input" style="flex:1;" value="${escapeHtml(fs.exportFileName || 'AAPimation_Szene.glb')}" />
            </div>
            <div class="control-row">
              <label class="switch-label">
                <input type="checkbox" id="fs-ask-export" ${fs.askOnExport ? 'checked' : ''} />
                <span>Beim Exportieren immer Zielort abfragen (Speichern unter)</span>
              </label>
            </div>
          </div>

          <hr style="border:none;border-top:1px solid var(--border);margin:9px 0;" />

          <div class="path-group">
            <div class="path-group-title">📸 Foto-Kamera speichern (.png / .jpg)</div>
            <div class="control-row">
              <span class="control-label">Foto-Pfad</span>
              <div class="path-input-row">
                <input type="text" id="fs-photo-path" class="text-input" style="flex:1;" placeholder="z. B. Fotos/Renderings" value="${escapeHtml(fs.photoPath || '')}" />
                ${
                  canPickDir
                    ? `<button type="button" id="fs-pick-photo-dir" class="btn btn-compact" title="Lokalen Foto-Ordner direkt auswählen">📁 Ordner</button>`
                    : ''
                }
              </div>
            </div>
            ${
              fs.photoDirName
                ? `
              <div class="dir-linked-row">
                <span>✓ Verknüpfter Ordner: <strong>${escapeHtml(fs.photoDirName)}</strong></span>
                <button type="button" id="fs-clear-photo-dir" class="banner-btn">Trennen</button>
              </div>
            `
                : ''
            }
            <div class="control-row">
              <span class="control-label">Foto-Dateiname</span>
              <input type="text" id="fs-photo-name" class="text-input" style="flex:1;" value="${escapeHtml(fs.photoFileName || 'AAPimation_Foto')}" />
            </div>
            <div class="control-row">
              <label class="switch-label">
                <input type="checkbox" id="fs-ask-photo" ${fs.askOnPhoto ? 'checked' : ''} />
                <span>Beim Foto-Speichern immer Zielort abfragen (Speichern unter)</span>
              </label>
            </div>
          </div>

          <p class="tool-options-hint" style="margin:6px 0 0;">
            Hinweis: Mit „📁 Ordner“ wird direkt in deinen gewählten lokalen Ordner geschrieben (wenn vom Browser erlaubt). Andernfalls wird der Pfad/Dateiname automatisch für den Download übernommen.
          </p>
        </div>

        <div class="section-label"><span>Studio-Farbverlauf Schnell-Presets</span></div>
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
          <button type="button" id="th-reset" class="btn">Farben zurücksetzen</button>
          <button type="button" id="th-done" class="btn btn-primary">Fertig</button>
        </div>
      `;

      modalDialogEl.querySelector('#modal-close')?.addEventListener('click', () => store.getState().setActiveModal(null));
      modalDialogEl.querySelector('#th-done')?.addEventListener('click', () => store.getState().setActiveModal(null));
      modalDialogEl.querySelector('#open-keybindings-btn')?.addEventListener('click', () => {
        store.getState().setActiveModal('keybindings');
      });
      modalDialogEl.querySelector('#th-reset')?.addEventListener('click', () => {
        store.getState().resetTheme();
        renderModal(store.getState());
      });

      // File path settings bindings
      modalDialogEl.querySelector('#fs-save-scope')?.addEventListener('change', (e) => {
        const val = e.target.value === 'active_window' ? 'active_window' : 'project';
        store.getState().setFileSettings({ saveScope: val });
        renderModal(store.getState());
      });
      modalDialogEl.querySelector('#fs-save-path')?.addEventListener('input', (e) => {
        store.getState().setFileSettings({ savePath: e.target.value });
      });
      modalDialogEl.querySelector('#fs-save-name')?.addEventListener('input', (e) => {
        store.getState().setFileSettings({ saveFileName: e.target.value });
      });
      modalDialogEl.querySelector('#fs-ask-save')?.addEventListener('change', (e) => {
        store.getState().setFileSettings({ askOnSave: e.target.checked });
      });
      modalDialogEl.querySelector('#fs-export-format')?.addEventListener('change', (e) => {
        const nextFmt = getExportFormatInfo(e.target.value);
        const curName = store.getState().fileSettings?.exportFileName || 'AAPimation_Szene.glb';
        const nextName = replaceFileExtension(curName, nextFmt.extension);
        store.getState().setFileSettings({ exportFormat: nextFmt.id, exportFileName: nextName });
        renderModal(store.getState());
      });
      modalDialogEl.querySelector('#fs-export-path')?.addEventListener('input', (e) => {
        store.getState().setFileSettings({ exportPath: e.target.value });
      });
      modalDialogEl.querySelector('#fs-export-name')?.addEventListener('input', (e) => {
        store.getState().setFileSettings({ exportFileName: e.target.value });
      });
      modalDialogEl.querySelector('#fs-ask-export')?.addEventListener('change', (e) => {
        store.getState().setFileSettings({ askOnExport: e.target.checked });
      });

      modalDialogEl.querySelector('#fs-photo-path')?.addEventListener('input', (e) => {
        store.getState().setFileSettings({ photoPath: e.target.value });
      });
      modalDialogEl.querySelector('#fs-photo-name')?.addEventListener('input', (e) => {
        store.getState().setFileSettings({ photoFileName: e.target.value });
      });
      modalDialogEl.querySelector('#fs-ask-photo')?.addEventListener('change', (e) => {
        store.getState().setFileSettings({ askOnPhoto: e.target.checked });
      });

      modalDialogEl.querySelector('#fs-pick-save-dir')?.addEventListener('click', async () => {
        const res = await pickTargetDirectory('save');
        if (res.ok) {
          store.getState().setFileSettings({ saveDirName: res.name, savePath: res.name });
          store.getState().showToast(`Speicher-Ordner gewählt: ${res.name}`, 'success');
          renderModal(store.getState());
        } else if (res.unsupported) {
          store.getState().showToast('Direkte Ordnerauswahl ist in dieser Ansicht eingeschränkt — nutze das Pfad-Feld oder „Speichern unter“.', 'muted');
        }
      });

      modalDialogEl.querySelector('#fs-clear-save-dir')?.addEventListener('click', async () => {
        await clearTargetDirectory('save');
        store.getState().setFileSettings({ saveDirName: '' });
        renderModal(store.getState());
      });

      modalDialogEl.querySelector('#fs-pick-export-dir')?.addEventListener('click', async () => {
        const res = await pickTargetDirectory('export');
        if (res.ok) {
          store.getState().setFileSettings({ exportDirName: res.name, exportPath: res.name });
          store.getState().showToast(`Export-Ordner gewählt: ${res.name}`, 'success');
          renderModal(store.getState());
        } else if (res.unsupported) {
          store.getState().showToast('Direkte Ordnerauswahl ist in dieser Ansicht eingeschränkt — nutze das Pfad-Feld oder „Speichern unter“.', 'muted');
        }
      });

      modalDialogEl.querySelector('#fs-clear-export-dir')?.addEventListener('click', async () => {
        await clearTargetDirectory('export');
        store.getState().setFileSettings({ exportDirName: '' });
        renderModal(store.getState());
      });

      modalDialogEl.querySelector('#fs-pick-photo-dir')?.addEventListener('click', async () => {
        const res = await pickTargetDirectory('photo');
        if (res.ok) {
          store.getState().setFileSettings({ photoDirName: res.name, photoPath: res.name });
          store.getState().showToast(`Foto-Ordner gewählt: ${res.name}`, 'success');
          renderModal(store.getState());
        } else if (res.unsupported) {
          store.getState().showToast('Direkte Ordnerauswahl ist in dieser Ansicht eingeschränkt — nutze das Pfad-Feld oder „Speichern unter“.', 'muted');
        }
      });

      modalDialogEl.querySelector('#fs-clear-photo-dir')?.addEventListener('click', async () => {
        await clearTargetDirectory('photo');
        store.getState().setFileSettings({ photoDirName: '' });
        renderModal(store.getState());
      });

      modalDialogEl.querySelector('#fs-reset')?.addEventListener('click', async () => {
        await clearTargetDirectory('save');
        await clearTargetDirectory('export');
        await clearTargetDirectory('photo');
        store.getState().resetFileSettings();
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
    } else if (state.activeModal === 'keybindings') {
      const kb = state.keybindings || {};
      const conflicts = findKeybindingConflicts(kb);

      modalDialogEl.innerHTML = `
        <div class="modal-header">
          <h2 class="modal-title">⌨ Tastenkombinationen (Keybindings)</h2>
          <button type="button" id="modal-close" class="btn btn-icon-only">✕</button>
        </div>
        <p style="margin:0 0 10px;font-size:12px;color:var(--text-muted);">
          Klicke auf eine Taste und drücke deine gewünschte neue Taste oder Kombination (z. B. Strg+Shift+S). Mit <strong>Esc</strong> brichst du die Aufnahme ab.
        </p>

        ${KEYBINDING_CATEGORIES.map((cat) => {
          const items = KEYBINDING_DEFS.filter((d) => d.category === cat.id);
          return `
            <div class="kb-category">
              <div class="kb-cat-title">${escapeHtml(cat.label)}</div>
              <div class="kb-list">
                ${items
                  .map((def) => {
                    const cur = kb[def.id] || def.defaultBinding;
                    const isRec = recordingActionId === def.id;
                    const isConflict = conflicts.has(def.id);
                    const isModified = bindingSignature(cur) !== bindingSignature(def.defaultBinding);
                    return `
                      <div class="kb-row">
                        <span class="kb-label">${escapeHtml(def.label)}</span>
                        <div class="kb-actions">
                          ${isConflict ? `<span class="kb-conflict-tag" title="Doppelte Belegung in diesem Modus">Konflikt</span>` : ''}
                          <button
                            type="button"
                            class="kb-key-btn ${isRec ? 'recording' : ''} ${isConflict && !isRec ? 'conflict' : ''}"
                            data-kb-record="${def.id}"
                            title="Klicken zum Neu-Belegen"
                          >
                            ${isRec ? 'Taste drücken…' : escapeHtml(formatKeybinding(cur))}
                          </button>
                          <button
                            type="button"
                            class="kb-reset-one"
                            data-kb-reset="${def.id}"
                            ${!isModified ? 'disabled' : ''}
                            title="Auf Standard zurücksetzen (${escapeHtml(formatKeybinding(def.defaultBinding))})"
                          >↺</button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            </div>
          `;
        }).join('')}

        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:12px;flex-wrap:wrap;">
          <button type="button" id="kb-back-settings" class="btn">← Einstellungen</button>
          <div style="display:flex;gap:6px;">
            <button type="button" id="kb-reset-all" class="btn">Alle zurücksetzen</button>
            <button type="button" id="kb-done" class="btn btn-primary">Fertig</button>
          </div>
        </div>
      `;

      modalDialogEl.querySelector('#modal-close')?.addEventListener('click', () => {
        stopKeyCapture();
        store.getState().setActiveModal(null);
      });
      modalDialogEl.querySelector('#kb-done')?.addEventListener('click', () => {
        stopKeyCapture();
        store.getState().setActiveModal(null);
      });
      modalDialogEl.querySelector('#kb-back-settings')?.addEventListener('click', () => {
        stopKeyCapture();
        store.getState().setActiveModal('settings');
      });
      modalDialogEl.querySelector('#kb-reset-all')?.addEventListener('click', () => {
        stopKeyCapture();
        store.getState().resetAllKeybindings();
        store.getState().showToast('Alle Tastenkombinationen auf Standard zurückgesetzt', 'success');
        renderModal(store.getState());
      });

      modalDialogEl.querySelectorAll('[data-kb-reset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          stopKeyCapture();
          store.getState().resetKeybinding(btn.dataset.kbReset);
          renderModal(store.getState());
        });
      });

      modalDialogEl.querySelectorAll('[data-kb-record]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const actionId = btn.dataset.kbRecord;
          if (recordingActionId === actionId) {
            stopKeyCapture();
            renderModal(store.getState());
            return;
          }
          stopKeyCapture();
          recordingActionId = actionId;
          renderModal(store.getState());

          activeCaptureHandler = (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            if (ev.key === 'Escape' && !ev.ctrlKey && !ev.altKey && !ev.shiftKey && !ev.metaKey) {
              stopKeyCapture();
              renderModal(store.getState());
              return;
            }
            const nextBinding = bindingFromKeyboardEvent(ev);
            if (!nextBinding) return; // ignore modifier-only keypress
            const targetId = recordingActionId;
            stopKeyCapture();
            store.getState().setKeybinding(targetId, nextBinding);
            renderModal(store.getState());
          };
          window.addEventListener('keydown', activeCaptureHandler, true);
        });
      });
    } else if (state.activeModal === 'shortcuts') {
      const kb = state.keybindings || {};
      const fmt = (id) => escapeHtml(formatKeybinding(kb[id]));

      modalDialogEl.innerHTML = `
        <div class="modal-header">
          <h2 class="modal-title">Steuerung &amp; Tastenkürzel</h2>
          <button type="button" id="modal-close" class="btn btn-icon-only">✕</button>
        </div>
        <table class="shortcut-table">
          <tr><td>Model: Mittlere MT</td><td>Kamera drehen (Orbit) · Shift+MMT: Verschieben</td></tr>
          <tr><td>Zeichenmodus: MMT</td><td>Kamera vertikal &amp; horizontal verschieben (Pan)</td></tr>
          <tr><td>Zeichenmodus: RMT</td><td>Um das Objekt drehen · LMT: Direkt bemalen</td></tr>
          <tr><td>${fmt('model.translate')} / ${fmt('model.rotate')} / ${fmt('model.scale')}</td><td>Model: Bewegen / Drehen / Skalieren (+ X/Y/Z Achse)</td></tr>
          <tr><td>${fmt('model.cut')} / ${fmt('model.fuse')}</td><td>Model: Schneiden / Objekte fusionieren</td></tr>
          <tr><td>${fmt('model.duplicate')} / ${fmt('model.delete')}</td><td>Model: Objekt duplizieren / löschen</td></tr>
          <tr><td>${fmt('model.undo')} / ${fmt('model.redo')}</td><td>Rückgängig / Wiederherstellen</td></tr>
          <tr><td>${fmt('anim.playPause')} / ${fmt('anim.prevFrame')} ${fmt('anim.nextFrame')}</td><td>Animation: Abspielen / Pause · Frame schrittweise</td></tr>
          <tr><td>${fmt('anim.keyframe')} / ${fmt('anim.togglePose')}</td><td>Animation: Keyframe setzen / Objekt- &amp; Knochen-Modus</td></tr>
          <tr><td>${fmt('anim.undo')} / ${fmt('anim.redo')}</td><td>Animation: Rückgängig / Wiederherstellen</td></tr>
          <tr><td>${fmt('anim.takePhoto')}</td><td>Animation: Foto durch aktive Foto-Kamera aufnehmen</td></tr>
          <tr><td>3D-Import</td><td>Unterstützt .vrm, .glb, .gltf, .obj, .fbx, .stl</td></tr>
        </table>
        <div style="display:flex;justify-content:flex-end;margin-top:12px;">
          <button type="button" id="sc-open-kb" class="btn btn-primary">⌨ Keybindings anpassen</button>
        </div>
      `;
      modalDialogEl.querySelector('#modal-close')?.addEventListener('click', () => store.getState().setActiveModal(null));
      modalDialogEl.querySelector('#sc-open-kb')?.addEventListener('click', () => store.getState().setActiveModal('keybindings'));
    }
  }

  fileInputEl.addEventListener('change', async () => {
    const file = fileInputEl.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      await store.getState().importProjectJSON(text);
    } catch (err) {
      store.getState().showToast(`Ladefehler: ${err.message}`, 'error');
    }
  });

  modalBackdropEl.addEventListener('click', (e) => {
    if (e.target === modalBackdropEl) {
      stopKeyCapture();
      store.getState().setActiveModal(null);
    }
  });

  let prevBarSig = '';
  let prevModalSig = '';

  function sync(state) {
    const activeWin = state.getActiveWindow();
    const targetMw = getTargetModelWindow(state);
    const animPastLen = activeWin?.kind === 'animation' ? activeWin.past?.length || 0 : 0;
    const animFutureLen = activeWin?.kind === 'animation' ? activeWin.future?.length || 0 : 0;
    const barSig = `${state.activeWindowId}|${activeWin?.kind}|${state.selectedId}|${state.objects.length}|${state.past.length}|${state.future.length}|${animPastLen}|${animFutureLen}|${targetMw.objects.length}|${state.fileSettings?.exportFormat || 'glb'}|${state.fileSettings?.saveScope || 'project'}`;
    if (barSig !== prevBarSig) {
      prevBarSig = barSig;
      renderTopBar(state);
    }

    const kbSig =
      state.activeModal === 'keybindings' || state.activeModal === 'shortcuts'
        ? JSON.stringify(state.keybindings || {})
        : '';
    const modalSig = `${state.activeModal}|${state.activeWindowId}|${kbSig}`;
    if (modalSig !== prevModalSig) {
      prevModalSig = modalSig;
      renderModal(state);
    }
  }

  sync(store.getState());
  return store.subscribe(sync);
}
