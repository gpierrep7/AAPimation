import { store } from '../store.js';
import { TEMPLATE_MAP } from '../geometry/catalog.js';
import { getAsset } from '../import/assetRegistry.js';
import { exportTexturePng } from '../export/modelExporter.js';

function radToDeg(r) {
  return Number(((r * 180) / Math.PI).toFixed(1));
}
function degToRad(d) {
  return (d * Math.PI) / 180;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function initRightSidebar(outlinerEl, inspectorEl, onTriggerTextureUpload) {
  let sliderHistoryArmed = false;

  function armHistoryOnce() {
    if (!sliderHistoryArmed) {
      store.getState().pushHistory();
      sliderHistoryArmed = true;
      const clearArm = () => {
        sliderHistoryArmed = false;
        window.removeEventListener('pointerup', clearArm);
      };
      window.addEventListener('pointerup', clearArm, { once: true });
    }
  }

  function renderOutliner(state) {
    const q = (state.outlinerFilter || '').trim().toLowerCase();
    const filtered = q
      ? state.objects.filter((o) => o.name.toLowerCase().includes(q) || o.type.toLowerCase().includes(q))
      : state.objects;

    outlinerEl.innerHTML = `
      <div class="panel-header">
        <h2 class="panel-title">Szenen-Baum <span class="count-badge">${state.objects.length}</span></h2>
      </div>
      <input id="outliner-search" class="search-input" type="text" placeholder="Objekte filtern..." value="${escapeHtml(state.outlinerFilter)}" />
      <div class="outliner-list">
        ${
          filtered.length === 0
            ? `<div style="color:var(--text-muted);font-size:12px;padding:8px 4px;">Keine Objekte</div>`
            : filtered
                .map((obj) => {
                  const def = TEMPLATE_MAP[obj.type];
                  const isSel = obj.id === state.selectedId;
                  const fuseIdx = state.transformMode === 'fuse' ? state.fuseSelectedIds.indexOf(obj.id) : -1;
                  const isFuseSel = fuseIdx >= 0;
                  return `
                    <div class="outliner-item ${isSel ? 'selected' : ''} ${isFuseSel ? 'fuse-selected' : ''}" data-oid="${obj.id}">
                      <button type="button" class="mini-icon-btn" data-vis="${obj.id}" title="${obj.visible ? 'Ausblenden' : 'Einblenden'}">
                        ${obj.visible ? '👁' : '◌'}
                      </button>
                      ${isFuseSel ? `<span class="fuse-order-badge">${fuseIdx + 1}</span>` : ''}
                      <span class="outliner-item-name" title="Doppelklick zum Umbenennen">${escapeHtml(obj.name)}</span>
                      <span class="outliner-item-type">${escapeHtml(def?.label || obj.type)}</span>
                      <button type="button" class="mini-icon-btn" data-del="${obj.id}" title="Löschen (X)">✕</button>
                    </div>
                  `;
                })
                .join('')
        }
      </div>
    `;

    const searchInput = outlinerEl.querySelector('#outliner-search');
    searchInput?.addEventListener('input', (e) => {
      store.getState().setOutlinerFilter(e.target.value);
    });

    outlinerEl.querySelectorAll('.outliner-item').forEach((row) => {
      const id = row.dataset.oid;
      row.addEventListener('click', (e) => {
        if (e.target.closest('[data-vis]') || e.target.closest('[data-del]')) return;
        const s = store.getState();
        if (s.transformMode === 'fuse') {
          s.toggleFuseCandidate(id);
        } else {
          s.selectObject(id);
        }
      });

      const nameEl = row.querySelector('.outliner-item-name');
      nameEl?.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        const current = store.getState().objects.find((o) => o.id === id);
        if (!current) return;
        const nextName = window.prompt('Neuer Objektname:', current.name);
        if (nextName && nextName.trim()) {
          store.getState().updateObject(id, { name: nextName.trim() }, true);
        }
      });
    });

    outlinerEl.querySelectorAll('[data-vis]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.dataset.vis;
        const cur = store.getState().objects.find((o) => o.id === id);
        if (cur) store.getState().updateObject(id, { visible: !cur.visible }, true);
      });
    });

    outlinerEl.querySelectorAll('[data-del]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        store.getState().deleteObject(btn.dataset.del);
      });
    });
  }

  function renderGlobalLightingInspector(state) {
    inspectorEl.innerHTML = `
      <div class="panel-header">
        <h2 class="panel-title">Szene &amp; Cel-Licht</h2>
      </div>
      <p style="margin:0 0 10px 0;font-size:12px;color:var(--text-muted);">
        Wähle ein Objekt im 3D-Viewport oder Szenen-Baum aus, um Form, Cel-Shading, Outline und Modifikatoren zu bearbeiten.
      </p>

      <div class="inspector-section">
        <div class="inspector-section-title"><span>Globale Lichtrichtung (Cel-Shading)</span></div>
        <div class="control-row">
          <span class="control-label">Azimut (Winkel)</span>
          <div class="control-right">
            <input type="range" class="range-slider" id="glob-az" min="0" max="360" step="1" value="${state.lightAzimuth}" />
            <span class="val-pill">${state.lightAzimuth}°</span>
          </div>
        </div>
        <div class="control-row">
          <span class="control-label">Sonnenhöhe</span>
          <div class="control-right">
            <input type="range" class="range-slider" id="glob-el" min="10" max="88" step="1" value="${state.lightElevation}" />
            <span class="val-pill">${state.lightElevation}°</span>
          </div>
        </div>
        <div class="control-row">
          <span class="control-label">Lichtstärke</span>
          <div class="control-right">
            <input type="range" class="range-slider" id="glob-int" min="0.2" max="2.5" step="0.05" value="${state.lightIntensity}" />
            <span class="val-pill">${state.lightIntensity.toFixed(2)}</span>
          </div>
        </div>
        <div class="control-row">
          <span class="control-label">Umgebungslicht</span>
          <div class="control-right">
            <input type="range" class="range-slider" id="glob-amb" min="0.1" max="1.2" step="0.05" value="${state.ambientIntensity}" />
            <span class="val-pill">${state.ambientIntensity.toFixed(2)}</span>
          </div>
        </div>
      </div>
    `;

    const bindRange = (id, key, suffix = '', fixed = 0) => {
      const el = inspectorEl.querySelector(id);
      if (!el) return;
      el.addEventListener('input', () => {
        const val = Number(el.value);
        const pill = el.parentElement.querySelector('.val-pill');
        if (pill) pill.textContent = (fixed ? val.toFixed(fixed) : val) + suffix;
        store.getState().setLighting({ [key]: val });
      });
    };

    bindRange('#glob-az', 'lightAzimuth', '°', 0);
    bindRange('#glob-el', 'lightElevation', '°', 0);
    bindRange('#glob-int', 'lightIntensity', '', 2);
    bindRange('#glob-amb', 'ambientIntensity', '', 2);
  }

  function renderObjectInspector(state, obj) {
    const def = TEMPLATE_MAP[obj.type] || { label: obj.type, hasAccent: false, paramDefs: [] };
    const bevel = obj.modifiers.bevel;
    const extrude = obj.modifiers.extrude;
    const array = obj.modifiers.array;
    const showExtrudeCard = obj.type === 'extrude' || obj.type === 'box';

    inspectorEl.innerHTML = `
      <div class="panel-header">
        <h2 class="panel-title">${escapeHtml(def.label)}</h2>
        <div style="display:flex;gap:4px;">
          <button type="button" id="insp-dup" class="btn" style="padding:4px 7px;font-size:11px;" title="Duplizieren (Shift+D)">Dupl.</button>
          <button type="button" id="insp-del" class="btn btn-danger" style="padding:4px 7px;font-size:11px;" title="Löschen (X)">✕</button>
        </div>
      </div>

      <!-- Objektname, Import-Optionen & Textur -->
      <div class="inspector-section">
        <div class="control-row">
          <span class="control-label">Name</span>
          <input type="text" id="insp-name" class="text-input" style="width:185px;" value="${escapeHtml(obj.name)}" />
        </div>
        ${
          obj.type === 'imported'
            ? `
          <div class="control-row" style="margin-top:4px;">
            <span class="control-label">Import (${escapeHtml(obj.params?.format || '3D')})</span>
            <label class="switch-label">
              <input type="checkbox" id="imp-orig-mats" ${obj.params?.useOriginalMaterials !== false ? 'checked' : ''} />
              <span>Original-Material</span>
            </label>
          </div>
          <div class="control-row">
            <span class="control-label">Oberfläche</span>
            <label class="switch-label" title="Berechnet weiche Normalen für kantige 3D-Imports">
              <input type="checkbox" id="imp-smooth" ${obj.params?.smoothShading ? 'checked' : ''} />
              <span>Glätten (Smooth)</span>
            </label>
          </div>
        `
            : obj.type === 'custom_mesh'
            ? `
          ${
            (obj.params?.partCount || 1) > 1
              ? `
            <div class="control-row" style="margin-top:4px;">
              <span class="control-label">${obj.params?.meshOrigin === 'fuse' ? 'Fusioniert' : 'Geschnitten'} (${obj.params.partCount} Teile)</span>
              <label class="switch-label">
                <input type="checkbox" id="imp-orig-mats" ${obj.params?.useOriginalMaterials !== false ? 'checked' : ''} />
                <span>Einzelteil-Farben</span>
              </label>
            </div>
          `
              : ''
          }
          <div class="control-row" style="margin-top:4px;">
            <span class="control-label">Oberfläche</span>
            <label class="switch-label">
              <input type="checkbox" id="imp-smooth" ${obj.params?.smoothShading ? 'checked' : ''} />
              <span>Glätten (Smooth)</span>
            </label>
          </div>
        `
            : ''
        }
        ${(() => {
          const importedAsset = obj.params?.assetId ? getAsset(obj.params.assetId) : null;
          const importedTex = importedAsset?.parts?.find((p) => p.mapDataUrl)?.mapDataUrl || null;
          const exportableTex = obj.textureDataUrl || importedTex;
          return `
            <div class="control-row" style="margin-top:5px;">
              <span class="control-label">${obj.textureDataUrl ? '<span style="color:var(--teal);">✓ Textur aktiv</span>' : 'Textur'}</span>
              <div class="tex-action-group">
                <button type="button" id="insp-load-tex" class="btn btn-compact" title="Bilddatei (.png, .jpg, .webp) direkt als Textur laden">🖼 Laden</button>
                ${
                  exportableTex
                    ? `<button type="button" id="insp-export-tex" class="btn btn-compact" title="Objekt-Textur als PNG speichern">⬇ PNG</button>`
                    : ''
                }
                ${
                  obj.textureDataUrl
                    ? `<button type="button" id="insp-clear-tex" class="btn btn-compact btn-danger" title="Eigene Textur entfernen">✕</button>`
                    : ''
                }
              </div>
            </div>
          `;
        })()}
      </div>

      <!-- Transform -->
      <div class="inspector-section">
        <div class="inspector-section-title"><span>Transform</span></div>
        <div class="vec3-row">
          <span class="vec3-label">Pos</span>
          ${['X', 'Y', 'Z']
            .map(
              (ax, i) => `
            <div class="axis-input-wrap">
              <span class="axis-tag axis-${ax.toLowerCase()}">${ax}</span>
              <input type="number" step="0.1" class="num-input" data-vec="position" data-idx="${i}" value="${Number(obj.position[i]).toFixed(2)}" />
            </div>
          `
            )
            .join('')}
        </div>
        <div class="vec3-row">
          <span class="vec3-label">Rot °</span>
          ${['X', 'Y', 'Z']
            .map(
              (ax, i) => `
            <div class="axis-input-wrap">
              <span class="axis-tag axis-${ax.toLowerCase()}">${ax}</span>
              <input type="number" step="5" class="num-input" data-vec="rotation" data-idx="${i}" value="${radToDeg(obj.rotation[i])}" />
            </div>
          `
            )
            .join('')}
        </div>
        <div class="vec3-row">
          <span class="vec3-label">Skal</span>
          ${['X', 'Y', 'Z']
            .map(
              (ax, i) => `
            <div class="axis-input-wrap">
              <span class="axis-tag axis-${ax.toLowerCase()}">${ax}</span>
              <input type="number" step="0.01" min="0.001" class="num-input" data-vec="scale" data-idx="${i}" value="${Number(obj.scale[i]).toFixed(2)}" />
            </div>
          `
            )
            .join('')}
        </div>
      </div>

      <!-- Vorlagen-Parameter (Form & Maße mit Slider + direkter Zahleneingabe) -->
      ${
        def.paramDefs && def.paramDefs.length > 0
          ? `
        <div class="inspector-section">
          <div class="inspector-section-title"><span>Form &amp; Maße</span></div>
          ${def.paramDefs
            .map((p) => {
              const val = Number(obj.params[p.key] ?? def.defaultParams?.[p.key] ?? 1);
              const hardMin = p.hardMin ?? p.min;
              const hardMax = p.hardMax ?? Math.max(p.max * 4, p.max);
              const decimals = p.step < 0.01 ? 3 : p.step < 1 ? 2 : 0;
              const formatted = decimals > 0 ? val.toFixed(decimals) : Math.round(val);
              const clampedSlider = Math.min(p.max, Math.max(p.min, val));
              return `
                <div class="control-row">
                  <span class="control-label">${p.label}</span>
                  <div class="control-right">
                    <input type="range" class="range-slider" data-param="${p.key}" min="${p.min}" max="${p.max}" step="${p.step}" value="${clampedSlider}" />
                    <input type="number" class="val-num-input" data-param-num="${p.key}" min="${hardMin}" max="${hardMax}" step="${p.step}" value="${formatted}" title="Direkt Zahl eingeben" />
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      `
          : ''
      }

      <!-- Cel-Shading & Inverted-Hull Outline -->
      <div class="inspector-section">
        <div class="inspector-section-title">
          <span>Cel-Shading &amp; Outline</span>
          <label class="switch-label">
            <input type="checkbox" id="mat-cel-on" ${obj.material.celEnabled !== false ? 'checked' : ''} />
            <span>Cel-Shading</span>
          </label>
        </div>

        <div class="control-row">
          <span class="control-label">Basisfarbe</span>
          <div class="control-right">
            <input type="color" id="mat-color" class="color-input" value="${obj.material.color}" />
          </div>
        </div>

        ${
          def.hasAccent
            ? `
          <div class="control-row">
            <span class="control-label">Akzentfarbe</span>
            <div class="control-right">
              <input type="color" id="mat-accent" class="color-input" value="${obj.material.accentColor}" />
            </div>
          </div>
        `
            : ''
        }

        ${
          obj.material.celEnabled !== false
            ? (() => {
                const stepsVal = Math.max(2, Math.round(Number(obj.material.celSteps ?? 3)));
                const smoothVal = Math.round(Number(obj.material.celSmoothness ?? 0) * 100);
                const contrastVal = Number(obj.material.celContrast ?? 0.9);
                const modeLabel =
                  stepsVal <= 5 && smoothVal < 25
                    ? 'Klassisch'
                    : stepsVal <= 16 && smoothVal < 65
                      ? 'Abgestuft'
                      : 'Weich / Fließend';
                return `
                  <div class="control-row">
                    <span class="control-label">Cel-Stufen</span>
                    <div class="control-right">
                      <input type="range" id="mat-steps" class="range-slider" min="2" max="64" step="1" value="${Math.min(64, stepsVal)}" />
                      <input type="number" id="mat-steps-num" class="val-num-input" min="2" max="128" step="1" value="${stepsVal}" title="2–5 klassisch · ab 16+ fließend" />
                    </div>
                  </div>
                  <div class="control-row" style="margin-top:-3px;margin-bottom:6px;">
                    <span class="control-label" style="font-size:10.5px;">Shading-Stil</span>
                    <span id="mat-cel-badge" class="cel-mode-tag">${modeLabel}</span>
                  </div>

                  <div class="control-row">
                    <span class="control-label">Übergang (Weich)</span>
                    <div class="control-right">
                      <input type="range" id="mat-smooth" class="range-slider" min="0" max="100" step="1" value="${smoothVal}" />
                      <span class="val-pill">${smoothVal}%</span>
                    </div>
                  </div>

                  <div class="control-row">
                    <span class="control-label">Schatten-Tiefe</span>
                    <div class="control-right">
                      <input type="range" id="mat-shadow" class="range-slider" min="0" max="0.95" step="0.01" value="${Number(obj.material.shadowStrength ?? 0.55)}" />
                      <input type="number" id="mat-shadow-num" class="val-num-input" min="0" max="0.95" step="0.01" value="${Number(obj.material.shadowStrength ?? 0.55).toFixed(2)}" />
                    </div>
                  </div>

                  <div class="control-row">
                    <span class="control-label">Licht-Kontrast</span>
                    <div class="control-right">
                      <input type="range" id="mat-contrast" class="range-slider" min="0.3" max="2.2" step="0.05" value="${contrastVal}" />
                      <input type="number" id="mat-contrast-num" class="val-num-input" min="0.25" max="2.5" step="0.05" value="${contrastVal.toFixed(2)}" />
                    </div>
                  </div>
                `;
              })()
            : `
              <div class="control-row">
                <span class="control-label">Rauheit (Glatt)</span>
                <div class="control-right">
                  <input type="range" id="mat-roughness" class="range-slider" min="0.05" max="1" step="0.01" value="${Number(obj.material.roughness ?? 0.82)}" />
                  <input type="number" id="mat-roughness-num" class="val-num-input" min="0.05" max="1" step="0.01" value="${Number(obj.material.roughness ?? 0.82).toFixed(2)}" />
                </div>
              </div>
              <div class="tool-options-hint" style="margin-bottom:4px;">Klassisches Cel-Shading ist deaktiviert — weiches 3D-Standard-Shading aktiv.</div>
            `
        }

        <hr style="border:none;border-top:1px solid var(--border);margin:8px 0;" />

        <div class="control-row">
          <label class="switch-label">
            <input type="checkbox" id="out-enabled" ${obj.outline.enabled ? 'checked' : ''} />
            <span>Inverted-Hull Outline</span>
          </label>
          <input type="color" id="out-color" class="color-input" value="${obj.outline.color}" title="Outline-Farbe" />
        </div>

        <div class="control-row">
          <span class="control-label">Outline-Dicke</span>
          <div class="control-right">
            <input type="range" id="out-thick" class="range-slider" min="0.002" max="0.12" step="0.002" value="${obj.outline.thickness}" />
            <input type="number" id="out-thick-num" class="val-num-input" min="0.001" max="0.5" step="0.002" value="${Number(obj.outline.thickness).toFixed(3)}" />
          </div>
        </div>
      </div>

      <!-- Modifikatoren -->
      ${
        obj.type !== 'custom_mesh'
          ? `
      <div class="inspector-section">
        <div class="inspector-section-title">
          <span>Modifikator: Abschrägen (Bevel)</span>
          <label class="switch-label">
            <input type="checkbox" id="mod-bevel-on" ${bevel.enabled ? 'checked' : ''} />
            <span>Aktiv</span>
          </label>
        </div>
        ${
          bevel.enabled
            ? `
          <div class="control-row">
            <span class="control-label">Größe</span>
            <div class="control-right">
              <input type="range" id="mod-bevel-size" class="range-slider" min="0.01" max="0.22" step="0.01" value="${bevel.size}" />
              <span class="val-pill">${Number(bevel.size).toFixed(2)}</span>
            </div>
          </div>
          <div class="control-row">
            <span class="control-label">Segmente</span>
            <div class="control-right">
              <input type="range" id="mod-bevel-seg" class="range-slider" min="1" max="4" step="1" value="${bevel.segments}" />
              <span class="val-pill">${bevel.segments}</span>
            </div>
          </div>
        `
            : ''
        }
      </div>
      `
          : ''
      }

      ${
        showExtrudeCard
          ? `
        <div class="inspector-section">
          <div class="inspector-section-title">
            <span>Modifikator: Extrudieren</span>
            <label class="switch-label">
              <input type="checkbox" id="mod-ext-on" ${extrude.enabled ? 'checked' : ''} />
              <span>Aktiv</span>
            </label>
          </div>
          ${
            extrude.enabled
              ? `
            <div class="control-row">
              <span class="control-label">Profil</span>
              <select id="mod-ext-profile" class="select-input">
                <option value="l_shape" ${extrude.profile === 'l_shape' ? 'selected' : ''}>L-Form</option>
                <option value="t_shape" ${extrude.profile === 't_shape' ? 'selected' : ''}>T-Form</option>
                <option value="arch" ${extrude.profile === 'arch' ? 'selected' : ''}>Torbogen</option>
                <option value="gable" ${extrude.profile === 'gable' ? 'selected' : ''}>Giebel</option>
                <option value="hex" ${extrude.profile === 'hex' ? 'selected' : ''}>Sechseck</option>
                <option value="star" ${extrude.profile === 'star' ? 'selected' : ''}>Stern</option>
                <option value="rect" ${extrude.profile === 'rect' ? 'selected' : ''}>Rechteck</option>
              </select>
            </div>
            <div class="control-row">
              <span class="control-label">Extrude-Tiefe</span>
              <div class="control-right">
                <input type="range" id="mod-ext-depth" class="range-slider" min="0.1" max="4.0" step="0.1" value="${extrude.depth}" />
                <span class="val-pill">${Number(extrude.depth).toFixed(1)}</span>
              </div>
            </div>
          `
              : ''
          }
        </div>
      `
          : ''
      }

      <div class="inspector-section">
        <div class="inspector-section-title">
          <span>Modifikator: Array-Tool</span>
          <label class="switch-label">
            <input type="checkbox" id="mod-arr-on" ${array.enabled ? 'checked' : ''} />
            <span>Aktiv</span>
          </label>
        </div>
        ${
          array.enabled
            ? `
          <div class="control-row">
            <span class="control-label">Anzahl</span>
            <div class="control-right">
              <input type="range" id="mod-arr-count" class="range-slider" min="1" max="20" step="1" value="${array.count}" />
              <span class="val-pill">${array.count}</span>
            </div>
          </div>
          <div class="control-row">
            <span class="control-label">Achse</span>
            <select id="mod-arr-axis" class="select-input">
              <option value="x" ${array.axis === 'x' ? 'selected' : ''}>X-Achse</option>
              <option value="y" ${array.axis === 'y' ? 'selected' : ''}>Y-Achse</option>
              <option value="z" ${array.axis === 'z' ? 'selected' : ''}>Z-Achse</option>
            </select>
          </div>
          <div class="control-row">
            <span class="control-label">Abstand</span>
            <div class="control-right">
              <input type="range" id="mod-arr-offset" class="range-slider" min="-8" max="8" step="0.1" value="${array.offset}" />
              <span class="val-pill">${Number(array.offset).toFixed(1)}</span>
            </div>
          </div>
          <div class="control-row">
            <span class="control-label">Drehung Y °</span>
            <div class="control-right">
              <input type="range" id="mod-arr-roty" class="range-slider" min="-45" max="45" step="1" value="${array.rotY || 0}" />
              <span class="val-pill">${array.rotY || 0}°</span>
            </div>
          </div>
        `
            : ''
        }
      </div>

      <!-- Schnelle Licht-Kontrolle -->
      <div class="inspector-section">
        <div class="inspector-section-title"><span>Globale Lichtrichtung</span></div>
        <div class="control-row">
          <span class="control-label">Azimut</span>
          <div class="control-right">
            <input type="range" id="insp-light-az" class="range-slider" min="0" max="360" step="1" value="${state.lightAzimuth}" />
            <span class="val-pill">${state.lightAzimuth}°</span>
          </div>
        </div>
        <div class="control-row">
          <span class="control-label">Höhe</span>
          <div class="control-right">
            <input type="range" id="insp-light-el" class="range-slider" min="10" max="88" step="1" value="${state.lightElevation}" />
            <span class="val-pill">${state.lightElevation}°</span>
          </div>
        </div>
      </div>

      <!-- Nach Zeichenmodus (rechts unten bei Auswahl) -->
      <div class="inspector-paint-cta">
        <button type="button" id="btn-to-paint-mode" class="btn btn-paint-cta">
          🎨 Nach Zeichenmodus
        </button>
      </div>
    `;

    // Wire events
    inspectorEl.querySelector('#insp-dup')?.addEventListener('click', () => store.getState().duplicateSelected());
    inspectorEl.querySelector('#insp-del')?.addEventListener('click', () => store.getState().deleteSelected());

    inspectorEl.querySelector('#insp-name')?.addEventListener('change', (e) => {
      const v = e.target.value.trim();
      if (v) store.getState().updateObject(obj.id, { name: v }, true);
    });

    inspectorEl.querySelector('#imp-orig-mats')?.addEventListener('change', (e) => {
      store.getState().updateObject(
        obj.id,
        (d) => {
          d.params.useOriginalMaterials = e.target.checked;
          return d;
        },
        true
      );
    });

    inspectorEl.querySelector('#imp-smooth')?.addEventListener('change', (e) => {
      store.getState().updateObject(
        obj.id,
        (d) => {
          d.params.smoothShading = e.target.checked;
          return d;
        },
        true
      );
    });

    inspectorEl.querySelector('#insp-load-tex')?.addEventListener('click', () => {
      if (onTriggerTextureUpload) onTriggerTextureUpload('model');
    });

    inspectorEl.querySelector('#insp-export-tex')?.addEventListener('click', async () => {
      const s = store.getState();
      const cur = s.objects.find((o) => o.id === obj.id) || obj;
      const asset = cur.params?.assetId ? getAsset(cur.params.assetId) : null;
      const texUrl = cur.textureDataUrl || asset?.parts?.find((p) => p.mapDataUrl)?.mapDataUrl;
      if (!texUrl) return;
      try {
        const res = await exportTexturePng(texUrl, `${cur.name}_Textur.png`, s.fileSettings);
        if (!res.cancelled) {
          s.showToast(`Textur gespeichert: ${res.location}`, 'success');
        }
      } catch (err) {
        s.showToast(`Textur-Export fehlgeschlagen: ${err.message}`, 'error');
      }
    });

    inspectorEl.querySelector('#insp-clear-tex')?.addEventListener('click', () => {
      store.getState().updateObject(obj.id, { textureDataUrl: null, texturePresetId: null }, true);
      store.getState().showToast('Textur entfernt', 'info');
    });

    inspectorEl.querySelector('#btn-to-paint-mode')?.addEventListener('click', () => {
      const s = store.getState();
      s.openObjectInPaintMode(s.activeWindowId, obj.id);
    });

    // Transform numeric inputs
    inspectorEl.querySelectorAll('[data-vec]').forEach((inp) => {
      inp.addEventListener('change', () => {
        const vecKey = inp.dataset.vec;
        const idx = Number(inp.dataset.idx);
        let val = Number(inp.value) || 0;
        if (vecKey === 'rotation') val = degToRad(val);
        if (vecKey === 'scale') val = Math.max(0.001, val);

        store.getState().updateObject(
          obj.id,
          (draft) => {
            draft[vecKey][idx] = Number(val.toFixed(4));
            return draft;
          },
          true
        );
      });
    });

    // Dynamic template params (paired Slider + Direct Numeric Input)
    inspectorEl.querySelectorAll('[data-param]').forEach((sl) => {
      const pKey = sl.dataset.param;
      const pDef = (def.paramDefs || []).find((d) => d.key === pKey) || { min: 0.01, max: 100, step: 0.01 };
      const numInp = inspectorEl.querySelector(`[data-param-num="${pKey}"]`);
      const decimals = pDef.step < 0.01 ? 3 : pDef.step < 1 ? 2 : 0;

      sl.addEventListener('pointerdown', armHistoryOnce);
      sl.addEventListener('input', () => {
        const val = Number(sl.value);
        if (numInp) numInp.value = decimals > 0 ? val.toFixed(decimals) : String(Math.round(val));
        store.getState().updateObject(obj.id, (draft) => {
          draft.params[pKey] = val;
          return draft;
        });
      });

      if (numInp) {
        const applyTyped = (commitHistory) => {
          const parsed = Number(String(numInp.value).replace(',', '.'));
          if (!Number.isFinite(parsed)) return;
          const hardMin = pDef.hardMin ?? pDef.min;
          const hardMax = pDef.hardMax ?? Math.max(pDef.max * 4, pDef.max);
          const clamped = Math.min(hardMax, Math.max(hardMin, parsed));
          const finalVal = pDef.step >= 1 ? Math.round(clamped) : Number(clamped.toFixed(4));
          sl.value = String(Math.min(pDef.max, Math.max(pDef.min, finalVal)));
          store.getState().updateObject(
            obj.id,
            (draft) => {
              draft.params[pKey] = finalVal;
              return draft;
            },
            commitHistory
          );
        };
        numInp.addEventListener('input', () => applyTyped(false));
        numInp.addEventListener('change', () => {
          applyTyped(true);
          const cur = Number(store.getState().objects.find((o) => o.id === obj.id)?.params?.[pKey]);
          if (Number.isFinite(cur)) {
            numInp.value = decimals > 0 ? cur.toFixed(decimals) : String(Math.round(cur));
          }
        });
      }
    });

    // Material & Outline
    const bindColor = (sel, pathFn) => {
      const inp = inspectorEl.querySelector(sel);
      if (!inp) return;
      inp.addEventListener('pointerdown', armHistoryOnce);
      inp.addEventListener('input', () => {
        store.getState().updateObject(obj.id, (draft) => pathFn(draft, inp.value));
      });
    };

    bindColor('#mat-color', (d, v) => { d.material.color = v; return d; });
    bindColor('#mat-accent', (d, v) => { d.material.accentColor = v; return d; });
    bindColor('#out-color', (d, v) => { d.outline.color = v; return d; });

    const refreshCelBadge = () => {
      const badge = inspectorEl.querySelector('#mat-cel-badge');
      if (!badge) return;
      const curObj = store.getState().objects.find((o) => o.id === obj.id);
      if (!curObj) return;
      const st = Math.round(Number(curObj.material.celSteps ?? 3));
      const sm = Math.round(Number(curObj.material.celSmoothness ?? 0) * 100);
      badge.textContent =
        st <= 5 && sm < 25 ? 'Klassisch' : st <= 16 && sm < 65 ? 'Abgestuft' : 'Weich / Fließend';
    };

    const bindSlider = (sel, fixed, suffix, pathFn) => {
      const sl = inspectorEl.querySelector(sel);
      if (!sl) return;
      sl.addEventListener('pointerdown', armHistoryOnce);
      sl.addEventListener('input', () => {
        const val = Number(sl.value);
        const pill = sl.parentElement.querySelector('.val-pill');
        if (pill) pill.textContent = (fixed ? val.toFixed(fixed) : val) + suffix;
        store.getState().updateObject(obj.id, (draft) => pathFn(draft, val));
        refreshCelBadge();
      });
    };

    const bindSliderAndNum = (slSel, numSel, minVal, maxVal, fixed, pathFn) => {
      const sl = inspectorEl.querySelector(slSel);
      const num = inspectorEl.querySelector(numSel);
      if (!sl) return;
      sl.addEventListener('pointerdown', armHistoryOnce);
      sl.addEventListener('input', () => {
        const val = Number(sl.value);
        if (num) num.value = fixed > 0 ? val.toFixed(fixed) : String(Math.round(val));
        store.getState().updateObject(obj.id, (draft) => pathFn(draft, val));
        refreshCelBadge();
      });
      if (num) {
        const applyVal = (commit) => {
          const parsed = Number(String(num.value).replace(',', '.'));
          if (!Number.isFinite(parsed)) return;
          const clamped = Math.min(maxVal, Math.max(minVal, parsed));
          const v = fixed === 0 ? Math.round(clamped) : Number(clamped.toFixed(fixed));
          sl.value = String(Math.min(Number(sl.max), Math.max(Number(sl.min), v)));
          store.getState().updateObject(obj.id, (draft) => pathFn(draft, v), commit);
          refreshCelBadge();
        };
        num.addEventListener('input', () => applyVal(false));
        num.addEventListener('change', () => applyVal(true));
      }
    };

    inspectorEl.querySelector('#mat-cel-on')?.addEventListener('change', (e) => {
      store.getState().updateObject(obj.id, (d) => { d.material.celEnabled = e.target.checked; return d; }, true);
    });

    bindSliderAndNum('#mat-steps', '#mat-steps-num', 2, 128, 0, (d, v) => { d.material.celSteps = v; return d; });
    bindSlider('#mat-smooth', 0, '%', (d, v) => { d.material.celSmoothness = Number((v / 100).toFixed(2)); return d; });
    bindSliderAndNum('#mat-shadow', '#mat-shadow-num', 0, 0.95, 2, (d, v) => { d.material.shadowStrength = v; return d; });
    bindSliderAndNum('#mat-contrast', '#mat-contrast-num', 0.25, 2.5, 2, (d, v) => { d.material.celContrast = v; return d; });
    bindSliderAndNum('#mat-roughness', '#mat-roughness-num', 0.05, 1.0, 2, (d, v) => { d.material.roughness = v; return d; });
    bindSliderAndNum('#out-thick', '#out-thick-num', 0.001, 0.5, 3, (d, v) => { d.outline.thickness = v; return d; });

    inspectorEl.querySelector('#out-enabled')?.addEventListener('change', (e) => {
      store.getState().updateObject(obj.id, (d) => { d.outline.enabled = e.target.checked; return d; }, true);
    });

    // Bevel
    inspectorEl.querySelector('#mod-bevel-on')?.addEventListener('change', (e) => {
      store.getState().updateObject(obj.id, (d) => { d.modifiers.bevel.enabled = e.target.checked; return d; }, true);
    });
    bindSlider('#mod-bevel-size', 2, '', (d, v) => { d.modifiers.bevel.size = v; return d; });
    bindSlider('#mod-bevel-seg', 0, '', (d, v) => { d.modifiers.bevel.segments = v; return d; });

    // Extrude
    inspectorEl.querySelector('#mod-ext-on')?.addEventListener('change', (e) => {
      store.getState().updateObject(obj.id, (d) => { d.modifiers.extrude.enabled = e.target.checked; return d; }, true);
    });
    inspectorEl.querySelector('#mod-ext-profile')?.addEventListener('change', (e) => {
      store.getState().updateObject(obj.id, (d) => { d.modifiers.extrude.profile = e.target.value; return d; }, true);
    });
    bindSlider('#mod-ext-depth', 1, '', (d, v) => { d.modifiers.extrude.depth = v; return d; });

    // Array
    inspectorEl.querySelector('#mod-arr-on')?.addEventListener('change', (e) => {
      store.getState().updateObject(obj.id, (d) => { d.modifiers.array.enabled = e.target.checked; return d; }, true);
    });
    inspectorEl.querySelector('#mod-arr-axis')?.addEventListener('change', (e) => {
      store.getState().updateObject(obj.id, (d) => { d.modifiers.array.axis = e.target.value; return d; }, true);
    });
    bindSlider('#mod-arr-count', 0, '', (d, v) => { d.modifiers.array.count = v; return d; });
    bindSlider('#mod-arr-offset', 1, '', (d, v) => { d.modifiers.array.offset = v; return d; });
    bindSlider('#mod-arr-roty', 0, '°', (d, v) => { d.modifiers.array.rotY = v; return d; });

    // Global light quick sliders
    const azEl = inspectorEl.querySelector('#insp-light-az');
    azEl?.addEventListener('input', () => {
      const v = Number(azEl.value);
      azEl.parentElement.querySelector('.val-pill').textContent = `${v}°`;
      store.getState().setLighting({ lightAzimuth: v });
    });
    const elEl = inspectorEl.querySelector('#insp-light-el');
    elEl?.addEventListener('input', () => {
      const v = Number(elEl.value);
      elEl.parentElement.querySelector('.val-pill').textContent = `${v}°`;
      store.getState().setLighting({ lightElevation: v });
    });
  }

  let prevOutlinerSig = '';
  let prevInspectorKey = '';

  function sync(state) {
    const activeWin = state.getActiveWindow();
    if (!activeWin || activeWin.kind !== 'model') {
      prevOutlinerSig = '';
      prevInspectorKey = '';
      return;
    }

    // 1. Outliner
    const outSig = JSON.stringify({
      winId: activeWin.id,
      selectedId: state.selectedId,
      transformMode: state.transformMode,
      fuseSelectedIds: state.fuseSelectedIds,
      filter: state.outlinerFilter,
      items: state.objects.map((o) => [o.id, o.name, o.type, o.visible])
    });
    if (outSig !== prevOutlinerSig) {
      prevOutlinerSig = outSig;
      const focusedSearch = document.activeElement?.id === 'outliner-search';
      const selStart = focusedSearch ? document.activeElement.selectionStart : null;
      renderOutliner(state);
      if (focusedSearch) {
        const nextInp = outlinerEl.querySelector('#outliner-search');
        nextInp?.focus();
        if (selStart !== null) nextInp?.setSelectionRange(selStart, selStart);
      }
    }

    // 2. Inspector
    const selectedObj = state.objects.find((o) => o.id === state.selectedId) || null;
    const inspKey = selectedObj
      ? JSON.stringify({
          winId: activeWin.id,
          id: selectedObj.id,
          name: selectedObj.name,
          hasTex: Boolean(selectedObj.textureDataUrl),
          origMats: selectedObj.params?.useOriginalMaterials !== false,
          smoothShading: Boolean(selectedObj.params?.smoothShading),
          assetRev: state.assetRevision || 0,
          celOn: selectedObj.material?.celEnabled !== false,
          bevelOn: selectedObj.modifiers.bevel.enabled,
          extOn: selectedObj.modifiers.extrude.enabled,
          arrOn: selectedObj.modifiers.array.enabled
        })
      : `GLOBAL_${activeWin.id}`;

    const activeInsideInspector = inspectorEl.contains(document.activeElement);

    if (inspKey !== prevInspectorKey) {
      prevInspectorKey = inspKey;
      if (selectedObj) renderObjectInspector(state, selectedObj);
      else renderGlobalLightingInspector(state);
    } else if (selectedObj && !activeInsideInspector) {
      // Sync numeric transform fields when gizmo/modal transform moves the object
      const setVecInputs = (vecKey, values, isRot = false) => {
        values.forEach((v, i) => {
          const inp = inspectorEl.querySelector(`[data-vec="${vecKey}"][data-idx="${i}"]`);
          if (inp) inp.value = isRot ? radToDeg(v) : Number(v).toFixed(2);
        });
      };
      setVecInputs('position', selectedObj.position);
      setVecInputs('rotation', selectedObj.rotation, true);
      setVecInputs('scale', selectedObj.scale);
    }
  }

  sync(store.getState());
  return store.subscribe(sync);
}
