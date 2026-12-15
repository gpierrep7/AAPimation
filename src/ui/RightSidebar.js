import { store } from '../store.js';
import { TEMPLATE_MAP } from '../geometry/catalog.js';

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

export function initRightSidebar(outlinerEl, inspectorEl) {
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
                  return `
                    <div class="outliner-item ${isSel ? 'selected' : ''}" data-oid="${obj.id}">
                      <button type="button" class="mini-icon-btn" data-vis="${obj.id}" title="${obj.visible ? 'Ausblenden' : 'Einblenden'}">
                        ${obj.visible ? '👁' : '◌'}
                      </button>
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
        store.getState().selectObject(id);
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

      <!-- Objektname -->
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
        `
            : ''
        }
        ${
          obj.textureDataUrl
            ? `
          <div class="control-row" style="margin-top:4px;">
            <span class="control-label" style="color:var(--teal);">✓ Eigene Textur aktiv</span>
            <button type="button" id="insp-clear-tex" class="btn" style="padding:3px 7px;font-size:11px;">Entfernen</button>
          </div>
        `
            : ''
        }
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
              <input type="number" step="0.1" min="0.05" class="num-input" data-vec="scale" data-idx="${i}" value="${Number(obj.scale[i]).toFixed(2)}" />
            </div>
          `
            )
            .join('')}
        </div>
      </div>

      <!-- Vorlagen-Parameter -->
      ${
        def.paramDefs && def.paramDefs.length > 0
          ? `
        <div class="inspector-section">
          <div class="inspector-section-title"><span>Form &amp; Maße</span></div>
          ${def.paramDefs
            .map((p) => {
              const val = Number(obj.params[p.key] ?? 1);
              return `
                <div class="control-row">
                  <span class="control-label">${p.label}</span>
                  <div class="control-right">
                    <input type="range" class="range-slider" data-param="${p.key}" min="${p.min}" max="${p.max}" step="${p.step}" value="${val}" />
                    <span class="val-pill">${p.step < 1 ? val.toFixed(2) : Math.round(val)}</span>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      `
          : ''
      }

      <!-- Anime Cel-Shading & Inverted-Hull Outline -->
      <div class="inspector-section">
        <div class="inspector-section-title"><span>Anime Cel-Shading &amp; Outline</span></div>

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

        <div class="control-row">
          <span class="control-label">Cel-Stufen</span>
          <div class="control-right">
            <input type="range" id="mat-steps" class="range-slider" min="2" max="5" step="1" value="${obj.material.celSteps}" />
            <span class="val-pill">${obj.material.celSteps}</span>
          </div>
        </div>

        <div class="control-row">
          <span class="control-label">Schatten-Tiefe</span>
          <div class="control-right">
            <input type="range" id="mat-shadow" class="range-slider" min="0.2" max="0.9" step="0.05" value="${obj.material.shadowStrength}" />
            <span class="val-pill">${Number(obj.material.shadowStrength).toFixed(2)}</span>
          </div>
        </div>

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
            <span class="val-pill">${Number(obj.outline.thickness).toFixed(3)}</span>
          </div>
        </div>
      </div>

      <!-- Modifikatoren -->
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
        if (vecKey === 'scale') val = Math.max(0.05, val);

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

    // Dynamic template params
    inspectorEl.querySelectorAll('[data-param]').forEach((sl) => {
      sl.addEventListener('pointerdown', armHistoryOnce);
      sl.addEventListener('input', () => {
        const pKey = sl.dataset.param;
        const val = Number(sl.value);
        const step = Number(sl.step || 1);
        const pill = sl.parentElement.querySelector('.val-pill');
        if (pill) pill.textContent = step < 1 ? val.toFixed(2) : Math.round(val);

        store.getState().updateObject(obj.id, (draft) => {
          draft.params[pKey] = val;
          return draft;
        });
      });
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

    const bindSlider = (sel, fixed, suffix, pathFn) => {
      const sl = inspectorEl.querySelector(sel);
      if (!sl) return;
      sl.addEventListener('pointerdown', armHistoryOnce);
      sl.addEventListener('input', () => {
        const val = Number(sl.value);
        const pill = sl.parentElement.querySelector('.val-pill');
        if (pill) pill.textContent = (fixed ? val.toFixed(fixed) : val) + suffix;
        store.getState().updateObject(obj.id, (draft) => pathFn(draft, val));
      });
    };

    bindSlider('#mat-steps', 0, '', (d, v) => { d.material.celSteps = v; return d; });
    bindSlider('#mat-shadow', 2, '', (d, v) => { d.material.shadowStrength = v; return d; });
    bindSlider('#out-thick', 3, '', (d, v) => { d.outline.thickness = v; return d; });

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
