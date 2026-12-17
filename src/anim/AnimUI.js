import * as THREE from 'three';
import { store } from '../store.js';
import {
  SKYBOX_PRESETS,
  COLOR_FILTERS,
  PARTICLE_TYPES,
  STARTER_POSES,
  PHOTO_ASPECT_RATIOS,
  PHOTO_RES_TIERS,
  computePhotoResolution,
  createDefaultPhotoConfig,
  getFriendlyBoneLabel,
  MESH_EXPRESSION_PRESETS
} from './animState.js';
import {
  formatTimecode,
  evaluateSubSceneAtFrame,
  markTrackLiveEdit,
  clearTrackLiveEdit,
  hasLiveTrackEdit
} from './animEvaluator.js';
import { renderProceduralSkyboxCanvas } from './skyboxEngine.js';
import { renderAnimationClip } from './clipRenderer.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function radToDeg(r) {
  return Number(((r * 180) / Math.PI).toFixed(1));
}
function degToRad(d) {
  return (d * Math.PI) / 180;
}

function quatToEulerDeg(qArr) {
  const q = Array.isArray(qArr) && qArr.length === 4
    ? new THREE.Quaternion(qArr[0], qArr[1], qArr[2], qArr[3]).normalize()
    : new THREE.Quaternion();
  const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
  return [
    Math.round(THREE.MathUtils.radToDeg(e.x)),
    Math.round(THREE.MathUtils.radToDeg(e.y)),
    Math.round(THREE.MathUtils.radToDeg(e.z))
  ];
}

function eulerDegToQuatArray(dx, dy, dz) {
  const e = new THREE.Euler(
    THREE.MathUtils.degToRad(dx),
    THREE.MathUtils.degToRad(dy),
    THREE.MathUtils.degToRad(dz),
    'XYZ'
  );
  const q = new THREE.Quaternion().setFromEuler(e).normalize();
  return [q.x, q.y, q.z, q.w];
}

export function initAnimUI(els, callbacks) {
  const {
    leftToolbarEl,
    outlinerEl,
    inspectorEl,
    hudTopEl,
    timelineDockEl,
    modalBackdropEl,
    modalDialogEl
  } = els;

  const {
    getAnimViewport,
    onTriggerRiggedImport,
    onTriggerSkyboxImport
  } = callbacks;

  let boneSearchFilter = '';
  let morphSearchFilter = '';
  let morphOnlyActive = false;
  let activeMeshPresetId = null;
  let renderAbortCtrl = null;
  let isRenderingClip = false;
  let editingSubSceneId = null;

  function armSliderUndo(el, winId) {
    if (!el) return;
    el.addEventListener('pointerdown', () => {
      store.getState().pushAnimHistory(winId);
    });
  }

  function getActiveContext(state = store.getState()) {
    const win = state.getActiveWindow();
    if (!win || win.kind !== 'animation') return { win: null, sub: null };
    const sub = state.getActiveSubScene(win);
    return { win, sub };
  }

  // Smooth playhead updater called at 60Hz during playback without full DOM rebuilds
  function updatePlayheadVisual(frame, fps, dur) {
    const safeDur = Math.max(1, dur || 120);
    const pct = Math.max(0, Math.min(100, (frame / safeDur) * 100));
    const tcEl = timelineDockEl?.querySelector('#anim-tl-timecode');
    if (tcEl) {
      tcEl.textContent = `${formatTimecode(frame, fps)} · F ${Math.round(frame)} / ${safeDur}`;
    }
    const needle = timelineDockEl?.querySelector('#anim-playhead-needle');
    if (needle) {
      needle.style.left = `${pct}%`;
    }
  }

  // ---------------------------------------------------------------------------
  // 1. TOP HUD BAR: Unterszenen + Kamera-Umschalter + Clip rendern
  // ---------------------------------------------------------------------------
  function renderHudTop(state, win, sub) {
    if (!hudTopEl) return;
    const isView = win.activeViewCameraId === 'view';
    const activeSceneCam = (sub.cameras || []).find((c) => c.id === win.activeViewCameraId) || null;
    const targetCamForAdopt =
      win.selectedKind === 'camera'
        ? sub.cameras.find((c) => c.id === win.selectedId) || sub.cameras[0]
        : sub.cameras[0];

    hudTopEl.innerHTML = `
      <div class="anim-subscene-row">
        <div class="anim-subscene-tabs">
          ${win.subScenes
            .map((sc) => {
              const active = sc.id === sub.id;
              if (editingSubSceneId === sc.id) {
                return `
                  <div class="anim-sub-pill active">
                    <input type="text" class="anim-sub-rename-inp" data-sub-rename="${sc.id}" value="${escapeHtml(sc.title)}" />
                  </div>
                `;
              }
              return `
                <div class="anim-sub-pill ${active ? 'active' : ''}" data-sub-id="${sc.id}" title="Unterszene wechseln · Doppelklick zum Umbenennen">
                  <span>🎞 ${escapeHtml(sc.title)}</span>
                  ${
                    active
                      ? `<button type="button" class="anim-pill-mini" data-sub-dup="${sc.id}" title="Unterszene duplizieren">⧉</button>`
                      : ''
                  }
                  ${
                    win.subScenes.length > 1
                      ? `<button type="button" class="anim-pill-mini" data-sub-del="${sc.id}" title="Unterszene löschen">×</button>`
                      : ''
                  }
                </div>
              `;
            })
            .join('')}
          <button type="button" id="anim-add-sub" class="hud-pill" title="Neue Unterszene erstellen">+ Unterszene</button>
        </div>
      </div>

      <div class="anim-camera-row">
        <div class="anim-camera-pills">
          <button type="button" class="hud-pill ${isView ? 'active-view' : ''}" data-cam-switch="view" title="Freie Arbeits-Ansicht (bewegt keine Szenen-Kamera)">
            🧭 View-Kamera
          </button>
          ${isView ? `<button type="button" id="anim-reset-view" class="hud-pill" title="View-Kamera zurücksetzen">↺</button>` : ''}
          <span class="anim-hud-sep"></span>
          ${(sub.cameras || [])
            .map((cam) => {
              const act = win.activeViewCameraId === cam.id;
              const modeIcon = cam.captureMode === 'photo' ? '📷 ' : '';
              return `
                <button type="button" class="hud-pill ${act ? 'active-cam' : ''}" data-cam-switch="${cam.id}" title="Durch „${escapeHtml(cam.name)}“ blicken">
                  <span class="cam-dot" style="background:${cam.color || '#e5a93c'};"></span>
                  ${modeIcon}${escapeHtml(cam.name)}
                </button>
              `;
            })
            .join('')}
          <button type="button" id="anim-quick-add-cam" class="hud-pill" title="Zusätzliche Kamera hinzufügen">+ Kamera</button>
        </div>

        <div class="anim-camera-actions">
          ${
            isView && targetCamForAdopt
              ? `<button type="button" id="anim-adopt-view" class="hud-pill hud-pill-amber" title="Aktuelle View-Kamera-Position auf „${escapeHtml(targetCamForAdopt.name)}“ übernehmen">📍 Ansicht → ${escapeHtml(targetCamForAdopt.name)}</button>`
              : activeSceneCam
                ? `<span class="anim-cam-badge">Aktiv: ${escapeHtml(activeSceneCam.name)} · Maus bewegt diese Kamera</span>`
                : ''
          }
        </div>
      </div>
    `;

    // Bind subscene tabs
    hudTopEl.querySelectorAll('[data-sub-id]').forEach((el) => {
      const sid = el.dataset.subId;
      el.addEventListener('click', (e) => {
        if (e.target.closest('[data-sub-dup]') || e.target.closest('[data-sub-del]')) return;
        store.getState().switchAnimSubScene(win.id, sid);
      });
      el.addEventListener('dblclick', (e) => {
        if (e.target.closest('button')) return;
        editingSubSceneId = sid;
        renderHudTop(store.getState(), win, sub);
        const inp = hudTopEl.querySelector(`[data-sub-rename="${sid}"]`);
        inp?.focus();
        inp?.select();
      });
    });

    hudTopEl.querySelectorAll('[data-sub-rename]').forEach((inp) => {
      const commit = () => {
        const sid = inp.dataset.subRename;
        const val = inp.value.trim();
        editingSubSceneId = null;
        if (val) store.getState().renameAnimSubScene(win.id, sid, val);
        else renderHudTop(store.getState(), ...Object.values(getActiveContext()));
      };
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); commit(); }
        if (e.key === 'Escape') { editingSubSceneId = null; renderHudTop(store.getState(), win, sub); }
      });
      inp.addEventListener('blur', commit);
    });

    hudTopEl.querySelectorAll('[data-sub-dup]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        store.getState().duplicateAnimSubScene(win.id, btn.dataset.subDup);
      });
    });

    hudTopEl.querySelectorAll('[data-sub-del]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        store.getState().deleteAnimSubScene(win.id, btn.dataset.subDel);
      });
    });

    hudTopEl.querySelector('#anim-add-sub')?.addEventListener('click', () => {
      store.getState().addAnimSubScene(win.id);
    });

    hudTopEl.querySelectorAll('[data-cam-switch]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cid = btn.dataset.camSwitch;
        const patch = { activeViewCameraId: cid };
        if (cid !== 'view') {
          patch.selectedKind = 'camera';
          patch.selectedId = cid;
          patch.selectedBoneName = null;
        }
        store.getState().updateAnimWindow(win.id, patch);
      });
    });

    hudTopEl.querySelector('#anim-reset-view')?.addEventListener('click', () => {
      getAnimViewport()?.resetViewCamera();
    });

    hudTopEl.querySelector('#anim-quick-add-cam')?.addEventListener('click', () => {
      const vp = getAnimViewport();
      const pose = vp
        ? {
            position: [
              Number(vp.viewCamera.position.x.toFixed(2)),
              Number(vp.viewCamera.position.y.toFixed(2)),
              Number(vp.viewCamera.position.z.toFixed(2))
            ],
            target: [
              Number(vp._viewTarget.x.toFixed(2)),
              Number(vp._viewTarget.y.toFixed(2)),
              Number(vp._viewTarget.z.toFixed(2))
            ]
          }
        : null;
      store.getState().addAnimCamera(win.id, null, pose);
    });

    hudTopEl.querySelector('#anim-adopt-view')?.addEventListener('click', () => {
      if (targetCamForAdopt) {
        getAnimViewport()?.adoptViewToCamera(targetCamForAdopt.id);
      }
    });
  }

  // ---------------------------------------------------------------------------
  // 2. LEFT TOOLBAR: Animation Tools, Bone/Object Mode, Add Actors/Cams/Lights
  // ---------------------------------------------------------------------------
  function renderLeftToolbar(state, win) {
    const canUndo = (win.past?.length || 0) > 0;
    const canRedo = (win.future?.length || 0) > 0;

    leftToolbarEl.innerHTML = `
      <div class="panel-header">
        <h2 class="panel-title">Animation</h2>
        <span class="count-badge">SFM</span>
      </div>

      <div class="tool-section">
        <div class="anim-undo-row">
          <button type="button" id="anim-left-undo" class="btn btn-compact" ${!canUndo ? 'disabled' : ''} title="Rückgängig (Strg+Z)">↶ Undo</button>
          <button type="button" id="anim-left-redo" class="btn btn-compact" ${!canRedo ? 'disabled' : ''} title="Wiederherstellen (Strg+Y)">↷ Redo</button>
        </div>

        <div class="section-label" style="margin-top:8px;"><span>Bearbeitungs-Modus</span></div>
        <div class="segmented-toggle" style="width:100%;">
          <button type="button" class="seg-btn ${win.toolMode === 'object' ? 'active' : ''}" data-anim-mode="object" style="flex:1;" title="Ganze Objekte, Kameras &amp; Lichter bewegen">
            📦 Objekt
          </button>
          <button type="button" class="seg-btn ${win.toolMode === 'pose' ? 'active' : ''}" data-anim-mode="pose" style="flex:1;" title="Knochen (Bones) anklicken &amp; posieren (P)">
            🦴 Knochen
          </button>
        </div>

        <div class="section-label" style="margin-top:8px;"><span>Gizmo</span></div>
        <div class="tool-grid-3">
          <button type="button" class="tool-btn ${win.gizmoMode === 'translate' ? 'active' : ''}" data-anim-gizmo="translate" title="Bewegen (G)">
            <span>✥</span><span class="tool-label">Bewegen</span>
          </button>
          <button type="button" class="tool-btn ${win.gizmoMode === 'rotate' ? 'active' : ''}" data-anim-gizmo="rotate" title="Drehen (R)">
            <span>↻</span><span class="tool-label">Drehen</span>
          </button>
          <button type="button" class="tool-btn ${win.gizmoMode === 'scale' ? 'active' : ''}" data-anim-gizmo="scale" title="Skalieren (S)">
            <span>⤢</span><span class="tool-label">Skalieren</span>
          </button>
        </div>
      </div>

      <div class="tool-section">
        <div class="section-label"><span>Szene befüllen</span></div>
        <div class="anim-add-stack">
          <button type="button" id="anim-btn-from-model" class="btn btn-teal" style="width:100%;justify-content:flex-start;">
            📦 Aus Model-Szene holen
          </button>
          <button type="button" id="anim-btn-import-rig" class="btn btn-primary" style="width:100%;justify-content:flex-start;">
            🦴 3D-Figur / Rig importieren
          </button>
          <button type="button" id="anim-btn-add-cam" class="btn" style="width:100%;justify-content:flex-start;">
            🎥 Neue Kamera hinzufügen
          </button>
        </div>
        <div class="section-label" style="margin-top:8px;"><span>Lichtquellen</span></div>
        <div class="tool-grid-3">
          <button type="button" class="tool-btn" data-add-light="point" title="Punktlicht hinzufügen">
            <span>💡</span><span class="tool-label">Punkt</span>
          </button>
          <button type="button" class="tool-btn" data-add-light="spot" title="Spotlicht hinzufügen">
            <span>🔦</span><span class="tool-label">Spot</span>
          </button>
          <button type="button" class="tool-btn" data-add-light="directional" title="Sonnenlicht hinzufügen">
            <span>☀</span><span class="tool-label">Sonne</span>
          </button>
        </div>
      </div>

      <div class="tool-section">
        <div class="section-label"><span>Keyframes &amp; Ansicht</span></div>
        <button type="button" id="anim-btn-keyframe" class="btn btn-primary" style="width:100%;margin-bottom:6px;" title="Keyframe für aktuelle Auswahl setzen (K)">
          ◆ Keyframe setzen (K)
        </button>
        <div class="tool-grid-2">
          <button type="button" id="anim-toggle-autokey" class="toggle-chip ${win.autoKey ? 'active-danger' : ''}" title="Änderungen automatisch als Keyframe speichern">
            ● Auto-Key
          </button>
          <button type="button" id="anim-toggle-bones" class="toggle-chip ${win.showBones ? 'active' : ''}" title="3D-Knochen-Punkte ein-/ausblenden">
            🦴 Knochen
          </button>
          <button type="button" id="anim-toggle-grid" class="toggle-chip ${win.showGrid ? 'active' : ''}" title="Boden-Raster ein-/ausblenden">
            ⊞ Raster
          </button>
          <button type="button" id="anim-quick-skybox" class="toggle-chip ${win.rightTab === 'skybox' ? 'active' : ''}" title="Skybox &amp; Editor öffnen">
            🌌 Skybox
          </button>
        </div>
      </div>
    `;

    leftToolbarEl.querySelector('#anim-left-undo')?.addEventListener('click', () => {
      store.getState().undoAnim(win.id);
    });
    leftToolbarEl.querySelector('#anim-left-redo')?.addEventListener('click', () => {
      store.getState().redoAnim(win.id);
    });

    leftToolbarEl.querySelectorAll('[data-anim-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.animMode;
        store.getState().updateAnimWindow(win.id, { toolMode: nextMode });
      });
    });

    leftToolbarEl.querySelectorAll('[data-anim-gizmo]').forEach((btn) => {
      btn.addEventListener('click', () => {
        store.getState().updateAnimWindow(win.id, { gizmoMode: btn.dataset.animGizmo });
      });
    });

    leftToolbarEl.querySelector('#anim-btn-from-model')?.addEventListener('click', () => {
      store.getState().setActiveModal('anim-add-model');
    });

    leftToolbarEl.querySelector('#anim-btn-import-rig')?.addEventListener('click', () => {
      if (onTriggerRiggedImport) onTriggerRiggedImport();
    });

    leftToolbarEl.querySelector('#anim-btn-add-cam')?.addEventListener('click', () => {
      store.getState().addAnimCamera(win.id);
    });

    leftToolbarEl.querySelectorAll('[data-add-light]').forEach((btn) => {
      btn.addEventListener('click', () => {
        store.getState().addAnimLight(win.id, btn.dataset.addLight);
      });
    });

    leftToolbarEl.querySelector('#anim-btn-keyframe')?.addEventListener('click', () => {
      store.getState().recordSelectedKeyframe(win.id);
    });

    leftToolbarEl.querySelector('#anim-toggle-autokey')?.addEventListener('click', () => {
      store.getState().updateAnimWindow(win.id, { autoKey: !win.autoKey });
    });

    leftToolbarEl.querySelector('#anim-toggle-bones')?.addEventListener('click', () => {
      store.getState().updateAnimWindow(win.id, { showBones: !win.showBones });
    });

    leftToolbarEl.querySelector('#anim-toggle-grid')?.addEventListener('click', () => {
      store.getState().updateAnimWindow(win.id, { showGrid: !win.showGrid });
    });

    leftToolbarEl.querySelector('#anim-quick-skybox')?.addEventListener('click', () => {
      store.getState().updateAnimWindow(win.id, { rightTab: 'skybox' });
    });
  }

  // ---------------------------------------------------------------------------
  // 3. RIGHT TOP (OUTLINER): Akteure, Kameras, Lichter der Unterszene
  // ---------------------------------------------------------------------------
  function renderOutliner(state, win, sub) {
    const actors = sub.actors || [];
    const cameras = sub.cameras || [];
    const lights = sub.lights || [];

    outlinerEl.innerHTML = `
      <div class="panel-header">
        <h2 class="panel-title">Unterszene <span class="count-badge">${actors.length + cameras.length + lights.length}</span></h2>
      </div>
      <div class="outliner-list anim-outliner-list">
        <div class="anim-outliner-group-title">Akteure &amp; Objekte (${actors.length})</div>
        ${
          actors.length === 0
            ? `<div class="anim-empty-hint">Noch keine Objekte — links importieren oder aus Model-Szene holen.</div>`
            : actors
                .map((a) => {
                  const sel = win.selectedKind === 'actor' && win.selectedId === a.id;
                  return `
                    <div class="outliner-item ${sel ? 'selected' : ''}" data-sel-kind="actor" data-sel-id="${a.id}">
                      <button type="button" class="mini-icon-btn" data-actor-vis="${a.id}" title="Sichtbarkeit">${a.visible !== false ? '👁' : '◌'}</button>
                      <span class="outliner-name">${a.hasBones ? '🦴' : '📦'} ${escapeHtml(a.name)}</span>
                      ${a.hasBones ? `<span class="anim-mini-tag">${a.boneInfos.length}</span>` : ''}
                      <button type="button" class="mini-icon-btn danger" data-del-kind="actor" data-del-id="${a.id}" title="Entfernen">✕</button>
                    </div>
                  `;
                })
                .join('')
        }

        <div class="anim-outliner-group-title">Kameras (${cameras.length})</div>
        ${cameras
          .map((c) => {
            const sel = win.selectedKind === 'camera' && win.selectedId === c.id;
            const isViewing = win.activeViewCameraId === c.id;
            const isPhoto = c.captureMode === 'photo';
            return `
              <div class="outliner-item ${sel ? 'selected' : ''}" data-sel-kind="camera" data-sel-id="${c.id}">
                <span class="cam-dot" style="background:${c.color || '#e5a93c'};"></span>
                <span class="outliner-name">${escapeHtml(c.name)}</span>
                ${isPhoto ? `<span class="anim-mini-tag teal">Foto</span>` : ''}
                ${c.isMain ? `<span class="anim-mini-tag amber">Haupt</span>` : ''}
                <button type="button" class="mini-icon-btn ${isViewing ? 'active' : ''}" data-view-cam="${c.id}" title="Durch diese Kamera sehen">${isPhoto ? '📷' : '🎥'}</button>
                ${
                  !c.isMain
                    ? `<button type="button" class="mini-icon-btn danger" data-del-kind="camera" data-del-id="${c.id}" title="Kamera löschen">✕</button>`
                    : ''
                }
              </div>
            `;
          })
          .join('')}

        <div class="anim-outliner-group-title">Lichter (${lights.length})</div>
        ${
          lights.length === 0
            ? `<div class="anim-empty-hint">Nur globales Szenen-Licht aktiv.</div>`
            : lights
                .map((l) => {
                  const sel = win.selectedKind === 'light' && win.selectedId === l.id;
                  return `
                    <div class="outliner-item ${sel ? 'selected' : ''}" data-sel-kind="light" data-sel-id="${l.id}">
                      <button type="button" class="mini-icon-btn" data-light-toggle="${l.id}" title="An / Aus">${l.enabled !== false ? '💡' : '○'}</button>
                      <span class="cam-dot" style="background:${l.color};"></span>
                      <span class="outliner-name">${escapeHtml(l.name)}</span>
                      <button type="button" class="mini-icon-btn danger" data-del-kind="light" data-del-id="${l.id}" title="Licht löschen">✕</button>
                    </div>
                  `;
                })
                .join('')
        }
      </div>
    `;

    outlinerEl.querySelectorAll('[data-sel-kind]').forEach((row) => {
      row.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        const kind = row.dataset.selKind;
        const id = row.dataset.selId;
        const patch = { selectedKind: kind, selectedId: id, rightTab: 'inspector' };
        if (kind !== 'actor') {
          patch.selectedBoneName = null;
          patch.toolMode = 'object';
        }
        store.getState().updateAnimWindow(win.id, patch);
      });
    });

    outlinerEl.querySelectorAll('[data-actor-vis]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const aid = btn.dataset.actorVis;
        store.getState().updateActiveSubScene(
          win.id,
          (sc) => {
            const a = sc.actors.find((x) => x.id === aid);
            if (a) a.visible = a.visible === false;
          },
          { recordHistory: true }
        );
      });
    });

    outlinerEl.querySelectorAll('[data-view-cam]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const cid = btn.dataset.viewCam;
        const nextCam = win.activeViewCameraId === cid ? 'view' : cid;
        store.getState().updateAnimWindow(win.id, {
          activeViewCameraId: nextCam,
          selectedKind: 'camera',
          selectedId: cid
        });
      });
    });

    outlinerEl.querySelectorAll('[data-light-toggle]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const lid = btn.dataset.lightToggle;
        store.getState().updateActiveSubScene(
          win.id,
          (sc) => {
            const l = sc.lights.find((x) => x.id === lid);
            if (l) l.enabled = l.enabled === false;
          },
          { recordHistory: true }
        );
      });
    });

    outlinerEl.querySelectorAll('[data-del-kind]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        store.getState().deleteAnimItem(win.id, btn.dataset.delKind, btn.dataset.delId);
      });
    });
  }

  // ---------------------------------------------------------------------------
  // 4. RIGHT BOTTOM (INSPECTOR / SKYBOX-EDITOR / EFFEKTE)
  // ---------------------------------------------------------------------------
  function renderInspector(state, win, sub) {
    const tab = win.rightTab || 'inspector';

    let bodyHtml = '';
    if (tab === 'skybox') {
      bodyHtml = buildSkyboxInspectorHtml(sub.skybox);
    } else if (tab === 'effects') {
      bodyHtml = buildEffectsInspectorHtml(sub.effects);
    } else {
      bodyHtml = buildSelectionInspectorHtml(win, sub);
    }

    inspectorEl.innerHTML = `
      <div class="anim-insp-tabs">
        <button type="button" class="anim-tab-btn ${tab === 'inspector' ? 'active' : ''}" data-anim-rtab="inspector">Auswahl &amp; Licht</button>
        <button type="button" class="anim-tab-btn ${tab === 'skybox' ? 'active' : ''}" data-anim-rtab="skybox">🌌 Skybox</button>
        <button type="button" class="anim-tab-btn ${tab === 'effects' ? 'active' : ''}" data-anim-rtab="effects">✨ Effekte</button>
      </div>
      <div class="anim-insp-body">
        ${bodyHtml}
      </div>
    `;

    inspectorEl.querySelectorAll('[data-anim-rtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        store.getState().updateAnimWindow(win.id, { rightTab: btn.dataset.animRtab });
      });
    });

    if (tab === 'skybox') {
      wireSkyboxInspector(win, sub);
    } else if (tab === 'effects') {
      wireEffectsInspector(win, sub);
    } else {
      wireSelectionInspector(win, sub);
    }
  }

  function buildSelectionInspectorHtml(win, sub) {
    let selectedBlock = '';

    if (win.selectedKind === 'actor' && win.selectedId) {
      const actor = sub.actors.find((a) => a.id === win.selectedId);
      if (actor) {
        const boneSection = actor.hasBones
          ? (() => {
              const q = boneSearchFilter.trim().toLowerCase();
              const filteredBones = q
                ? actor.boneInfos.filter(
                    (b) =>
                      b.name.toLowerCase().includes(q) ||
                      getFriendlyBoneLabel(b.name).toLowerCase().includes(q)
                  )
                : actor.boneInfos;
              const selBone = win.selectedBoneName;
              const selBoneInfo = actor.boneInfos.find((b) => b.name === selBone) || null;
              const rawBonePose = selBone ? actor.bonePose?.[selBone] : null;
              const activeQuat =
                (Array.isArray(rawBonePose) ? rawBonePose : rawBonePose?.q) || selBoneInfo?.restQuat;
              const [bx, by, bz] = quatToEulerDeg(activeQuat);

              return `
                <div class="inspector-section">
                  <div class="inspector-section-title">
                    <span>🦴 Knochen &amp; Posen (${actor.boneInfos.length})</span>
                    <button type="button" id="anim-btn-pose-mode" class="banner-btn">${win.toolMode === 'pose' ? 'Pose aktiv' : 'Pose-Modus'}</button>
                  </div>

                  <div>
                    <div class="section-label"><span>Optionale Start-Posen</span></div>
                    <div class="pose-chip-grid">
                      ${STARTER_POSES.map(
                        (p) => `<button type="button" class="pose-chip" data-starter-pose="${p.id}">${escapeHtml(p.name)}</button>`
                      ).join('')}
                    </div>
                  </div>

                  ${
                    selBone
                      ? `
                    <div class="anim-bone-editor">
                      <div class="anim-bone-editor-head">
                        <strong>${escapeHtml(getFriendlyBoneLabel(selBone))}</strong>
                        <button type="button" id="anim-bone-reset" class="banner-btn" title="Knochen auf Ausgangsstellung zurücksetzen">↺ Reset</button>
                      </div>
                      <div class="control-row">
                        <span class="control-label">X-Drehung</span>
                        <div class="control-right">
                          <input type="range" class="range-slider" data-bone-axis="0" min="-180" max="180" step="1" value="${bx}" />
                          <span class="val-pill">${bx}°</span>
                        </div>
                      </div>
                      <div class="control-row">
                        <span class="control-label">Y-Drehung</span>
                        <div class="control-right">
                          <input type="range" class="range-slider" data-bone-axis="1" min="-180" max="180" step="1" value="${by}" />
                          <span class="val-pill">${by}°</span>
                        </div>
                      </div>
                      <div class="control-row">
                        <span class="control-label">Z-Drehung</span>
                        <div class="control-right">
                          <input type="range" class="range-slider" data-bone-axis="2" min="-180" max="180" step="1" value="${bz}" />
                          <span class="val-pill">${bz}°</span>
                        </div>
                      </div>
                    </div>
                  `
                      : `<p class="tool-options-hint" style="margin:6px 0;">Klicke einen Knochen direkt im 3D-Viewport an oder wähle ihn aus der Liste.</p>`
                  }

                  <input type="text" id="anim-bone-search" class="search-input" placeholder="Knochen suchen (z. B. Kopf, Arm, Hand)..." value="${escapeHtml(boneSearchFilter)}" style="margin-top:6px;" />
                  <div class="bone-list">
                    ${filteredBones
                      .slice(0, 80)
                      .map((b) => {
                        const isSel = b.name === selBone;
                        const isPosed = Boolean(actor.bonePose?.[b.name]);
                        return `
                          <button type="button" class="bone-list-item ${isSel ? 'selected' : ''}" data-bone-pick="${escapeHtml(b.name)}">
                            <span>${isPosed ? '◆ ' : ''}${escapeHtml(getFriendlyBoneLabel(b.name))}</span>
                          </button>
                        `;
                      })
                      .join('')}
                  </div>
                </div>
              `;
            })()
          : '';

        const meshCatalog = actor.meshCatalog || null;
        const hasMesh = meshCatalog ? meshCatalog.hasMesh !== false : true;
        const meshSection = hasMesh
          ? (() => {
              const parts = meshCatalog?.parts || [];
              const morphs = meshCatalog?.morphs || [];
              const presetMap = meshCatalog?.presetMap || {};
              const morphTrackKey = `actor:${actor.id}:morph`;
              const morphTrack = sub.timeline?.keyframes?.[morphTrackKey] || [];
              const curF = Math.round(sub.timeline?.currentFrame || 0);
              const morphHasLive = hasLiveTrackEdit(sub, morphTrackKey, curF);
              const evaluatedWeights =
                evaluateSubSceneAtFrame(sub, curF, { useLiveEdits: true }).actors?.[actor.id]?.morphWeights ||
                actor.morphWeights ||
                {};
              const hiddenParts = Array.isArray(actor.hiddenMeshParts) ? actor.hiddenMeshParts : [];
              const activeMorphCount = Object.values(evaluatedWeights).filter((v) => Number(v) > 0.005).length;

              const mouthPresets = MESH_EXPRESSION_PRESETS.filter((p) => p.group === 'mouth');
              const exprPresets = MESH_EXPRESSION_PRESETS.filter((p) => p.group === 'expression');

              // Determine active preset for the quick strength slider
              const validActivePreset =
                activeMeshPresetId && presetMap[activeMeshPresetId]
                  ? activeMeshPresetId
                  : MESH_EXPRESSION_PRESETS.find((p) => presetMap[p.id] && (Number(evaluatedWeights[presetMap[p.id]]) || 0) > 0.005)?.id ||
                    null;
              const activePresetObj = validActivePreset
                ? MESH_EXPRESSION_PRESETS.find((p) => p.id === validActivePreset)
                : null;
              const activePresetMorphKey = validActivePreset ? presetMap[validActivePreset] : null;
              const activePresetValPct = activePresetMorphKey
                ? Math.round((Number(evaluatedWeights[activePresetMorphKey]) || 0) * 100)
                : 0;

              const mq = morphSearchFilter.trim().toLowerCase();
              const filteredMorphs = morphs.filter((m) => {
                if (morphOnlyActive && (Number(evaluatedWeights[m.key]) || 0) <= 0.005) return false;
                if (mq && !m.label.toLowerCase().includes(mq) && !(m.vrmPreset || '').toLowerCase().includes(mq)) {
                  return false;
                }
                return true;
              });

              return `
                <div class="inspector-section" data-collapse-key="anim-actor-mesh">
                  <div class="inspector-section-title">
                    <span>🧩 Mesh${morphs.length > 0 ? ` (${morphs.length})` : ''}</span>
                    <div class="mesh-title-actions">
                      ${
                        morphs.length > 0
                          ? `
                        <button type="button" id="anim-mesh-reset" class="banner-btn" ${activeMorphCount === 0 ? 'disabled' : ''} title="Alle Mimik- &amp; Mund-Einstellungen auf Neutral (0%) zurücksetzen">↺ Neutral</button>
                        <button type="button" id="anim-mesh-key" class="banner-btn banner-btn-primary ${morphHasLive ? 'is-live-dirty' : ''}" title="${morphHasLive ? `Live-Änderungen bei Frame ${curF} als Keyframe speichern` : `Mimik / Blendshapes bei Frame ${curF} als Keyframe speichern`}">◆ Key${morphHasLive ? ' *' : morphTrack.length > 0 ? ` (${morphTrack.length})` : ''}</button>
                      `
                          : ''
                      }
                    </div>
                  </div>

                  ${
                    morphs.length > 0
                      ? `
                    <div class="section-label"><span>Mundformen (Lip-Sync)</span></div>
                    <div class="mesh-viseme-grid">
                      ${mouthPresets
                        .map((p) => {
                          const mKey = presetMap[p.id];
                          const pct = mKey ? Math.round((Number(evaluatedWeights[mKey]) || 0) * 100) : 0;
                          const isAct = pct > 0;
                          const isFocused = validActivePreset === p.id;
                          return `
                            <button
                              type="button"
                              class="mesh-preset-btn mesh-viseme-btn ${isAct ? 'active' : ''} ${isFocused ? 'focused' : ''}"
                              data-mesh-preset="${p.id}"
                              ${!mKey ? 'disabled' : ''}
                              title="${escapeHtml(mKey ? `${p.title} (${pct}%)` : `${p.title} — in dieser Datei nicht erkannt`)}"
                            >
                              <span class="mesh-preset-main">${escapeHtml(p.label)}</span>
                              ${isAct ? `<span class="mesh-preset-pct">${pct}%</span>` : ''}
                            </button>
                          `;
                        })
                        .join('')}
                    </div>

                    <div class="section-label" style="margin-top:8px;"><span>Mimik-Voreinstellungen</span></div>
                    <div class="mesh-preset-grid">
                      ${exprPresets
                        .map((p) => {
                          const mKey = presetMap[p.id];
                          const pct = mKey ? Math.round((Number(evaluatedWeights[mKey]) || 0) * 100) : 0;
                          const isAct = pct > 0;
                          const isFocused = validActivePreset === p.id;
                          return `
                            <button
                              type="button"
                              class="mesh-preset-btn ${isAct ? 'active' : ''} ${isFocused ? 'focused' : ''}"
                              data-mesh-preset="${p.id}"
                              ${!mKey ? 'disabled' : ''}
                              title="${escapeHtml(mKey ? `${p.title} (${pct}%)` : `${p.title} — in dieser Datei nicht erkannt`)}"
                            >
                              <span>${p.icon ? `${p.icon} ` : ''}${escapeHtml(p.label)}</span>
                              ${isAct ? `<span class="mesh-preset-pct">${pct}%</span>` : ''}
                            </button>
                          `;
                        })
                        .join('')}
                    </div>

                    ${
                      activePresetObj && activePresetMorphKey
                        ? `
                      <div class="mesh-preset-strength">
                        <div class="control-row" style="margin:0;">
                          <span class="control-label">Stärke: <strong>${escapeHtml(activePresetObj.label)}</strong></span>
                          <div class="control-right">
                            <input type="range" id="anim-mesh-preset-slider" class="range-slider" min="0" max="100" step="1" value="${activePresetValPct}" data-morph-key="${escapeHtml(activePresetMorphKey)}" />
                            <span class="val-pill">${activePresetValPct}%</span>
                          </div>
                        </div>
                      </div>
                    `
                        : ''
                    }

                    ${
                      morphTrack.length > 0 && !win.autoKey
                        ? `<p class="tool-options-hint" style="margin:6px 0 2px;">Mimik-Spur aktiv — nutze <strong>◆ Key</strong> oder <strong>● Auto-Key</strong>, um Änderungen bei Frame ${curF} festzuhalten.</p>`
                        : ''
                    }

                    <div class="section-label" style="margin-top:9px;">
                      <span>Eigene Blendshapes (${morphs.length})</span>
                      <button type="button" id="anim-morph-only-active" class="banner-btn ${morphOnlyActive ? 'banner-btn-primary' : ''}" title="Nur aktive Regler (> 0%) anzeigen">
                        Aktiv${activeMorphCount > 0 ? ` (${activeMorphCount})` : ''}
                      </button>
                    </div>
                    <input type="text" id="anim-morph-search" class="search-input" placeholder="Blendshape suchen (z. B. Eye, Brow, Mouth)..." value="${escapeHtml(morphSearchFilter)}" style="margin-bottom:6px;" />
                    <div class="mesh-morph-list">
                      ${
                        filteredMorphs.length === 0
                          ? `<div class="anim-empty-hint">${morphOnlyActive ? 'Keine aktiven Blendshapes.' : 'Keine passenden Blendshapes gefunden.'}</div>`
                          : filteredMorphs
                              .slice(0, 120)
                              .map((m) => {
                                const pct = Math.round((Number(evaluatedWeights[m.key]) || 0) * 100);
                                return `
                                  <div class="mesh-morph-row ${pct > 0 ? 'active' : ''}">
                                    <div class="mesh-morph-head">
                                      <span class="mesh-morph-name" title="${escapeHtml(m.label)}">${escapeHtml(m.label)}</span>
                                      ${m.kind === 'vrm' ? `<span class="anim-mini-tag teal">VRM</span>` : ''}
                                      <span class="val-pill mesh-morph-pill">${pct}%</span>
                                    </div>
                                    <input type="range" class="range-slider" data-morph-slider="${escapeHtml(m.key)}" min="0" max="100" step="1" value="${pct}" />
                                  </div>
                                `;
                              })
                              .join('')
                      }
                    </div>
                  `
                      : `<p class="tool-options-hint" style="margin:4px 0 6px;">Dieses Mesh enthält keine Blendshapes / Morph-Targets (z. B. .vrm oder .glb mit Mimik laden).</p>`
                  }

                  ${
                    parts.length > 0
                      ? `
                    <div class="section-label" style="margin-top:9px;">
                      <span>Mesh-Teile (${parts.length})</span>
                      ${
                        hiddenParts.length > 0
                          ? `<button type="button" id="anim-mesh-show-all" class="banner-btn">Alle anzeigen</button>`
                          : ''
                      }
                    </div>
                    <div class="mesh-part-list">
                      ${parts
                        .map((pt) => {
                          const isHidden = hiddenParts.includes(pt.key);
                          return `
                            <button type="button" class="mesh-part-row ${isHidden ? 'is-hidden' : ''}" data-mesh-part-toggle="${escapeHtml(pt.key)}" title="${isHidden ? 'Mesh-Teil einblenden' : 'Mesh-Teil ausblenden'}">
                              <span class="mesh-part-eye">${isHidden ? '◌' : '👁'}</span>
                              <span class="mesh-part-name">${escapeHtml(pt.label)}</span>
                            </button>
                          `;
                        })
                        .join('')}
                    </div>
                  `
                      : ''
                  }
                </div>
              `;
            })()
          : '';

        const actorHasLive =
          hasLiveTrackEdit(sub, `actor:${actor.id}:transform`) ||
          hasLiveTrackEdit(sub, `actor:${actor.id}:pose`) ||
          hasLiveTrackEdit(sub, `actor:${actor.id}:morph`);
        selectedBlock = `
          <div class="inspector-section">
            <div class="inspector-section-title">
              <span>${actor.hasBones ? '🦴 Figur' : '📦 Objekt'}</span>
              <button type="button" id="anim-insp-key" class="banner-btn banner-btn-primary ${actorHasLive ? 'is-live-dirty' : ''}" title="${actorHasLive ? 'Ungespeicherte Live-Änderung am aktuellen Frame als Keyframe sichern (K)' : 'Keyframe setzen (K)'}">◆ Keyframe${actorHasLive ? ' *' : ''}</button>
            </div>
            <div class="control-row">
              <span class="control-label">Name</span>
              <input type="text" id="anim-actor-name" class="text-input" style="flex:1;" value="${escapeHtml(actor.name)}" />
            </div>
            <div class="vec-label">Position (X / Y / Z)</div>
            <div class="vec3-row">
              ${[0, 1, 2].map((i) => `<input type="number" step="0.1" class="num-input" data-avec="position" data-idx="${i}" value="${Number(actor.position[i]).toFixed(2)}" />`).join('')}
            </div>
            <div class="vec-label">Rotation ° (X / Y / Z)</div>
            <div class="vec3-row">
              ${[0, 1, 2].map((i) => `<input type="number" step="5" class="num-input" data-avec="rotation" data-idx="${i}" value="${radToDeg(actor.rotation[i])}" />`).join('')}
            </div>
            <div class="vec-label">Skalierung (X / Y / Z)</div>
            <div class="vec3-row">
              ${[0, 1, 2].map((i) => `<input type="number" step="0.05" min="0.01" class="num-input" data-avec="scale" data-idx="${i}" value="${Number(actor.scale[i]).toFixed(2)}" />`).join('')}
            </div>
          </div>
          ${boneSection}
          ${meshSection}
        `;
      }
    } else if (win.selectedKind === 'camera' && win.selectedId) {
      const cam = sub.cameras.find((c) => c.id === win.selectedId);
      if (cam) {
        const viewing = win.activeViewCameraId === cam.id;
        const isPhoto = cam.captureMode === 'photo';
        const photo = createDefaultPhotoConfig(cam.photo || {});

        const photoSection = isPhoto
          ? `
            <div class="inspector-section anim-photo-card">
              <div class="inspector-section-title">
                <span>📷 Foto-Kamera &amp; Format</span>
                <button type="button" id="anim-photo-reset-fx" class="banner-btn" title="Foto-Effekte zurücksetzen">↺ FX</button>
              </div>
              <button type="button" id="anim-photo-capture" class="btn btn-primary" style="width:100%;margin-bottom:8px;">
                📸 Foto aufnehmen (${photo.format.toUpperCase()} · ${photo.width}×${photo.height})
              </button>
              <div class="control-row">
                <span class="control-label">Seitenverhältnis</span>
                <select id="anim-photo-ratio" class="select-input" style="flex:1;">
                  ${PHOTO_ASPECT_RATIOS.map(
                    (ar) => `<option value="${ar.id}" ${ar.id === photo.aspectRatio ? 'selected' : ''}>${escapeHtml(ar.label)}</option>`
                  ).join('')}
                </select>
              </div>
              <div class="control-row">
                <span class="control-label">Auflösung</span>
                <select id="anim-photo-tier" class="select-input" style="flex:1;">
                  ${PHOTO_RES_TIERS.map(
                    (rt) => `<option value="${rt.id}" ${rt.id === photo.resTier ? 'selected' : ''}>${escapeHtml(rt.label)}</option>`
                  ).join('')}
                </select>
              </div>
              <div class="control-row">
                <span class="control-label">Pixel (B × H)</span>
                <div style="display:flex;align-items:center;gap:4px;flex:1;">
                  <input type="number" id="anim-photo-w" class="num-input" min="64" max="7680" step="2" value="${photo.width}" />
                  <span style="font-size:11px;color:var(--text-muted);">×</span>
                  <input type="number" id="anim-photo-h" class="num-input" min="64" max="7680" step="2" value="${photo.height}" />
                </div>
              </div>
              <div class="control-row">
                <span class="control-label">Dateiformat</span>
                <div class="segmented-toggle" style="flex:1;">
                  <button type="button" class="seg-btn ${photo.format === 'png' ? 'active' : ''}" data-photo-fmt="png" style="flex:1;">PNG</button>
                  <button type="button" class="seg-btn ${photo.format === 'jpg' ? 'active' : ''}" data-photo-fmt="jpg" style="flex:1;">JPG</button>
                </div>
              </div>
              ${
                photo.format === 'jpg'
                  ? `
                <div class="control-row">
                  <span class="control-label">JPG-Qualität</span>
                  <div class="control-right">
                    <input type="range" id="anim-photo-jpgq" class="range-slider" min="60" max="100" step="1" value="${Math.round(photo.jpgQuality * 100)}" />
                    <span class="val-pill">${Math.round(photo.jpgQuality * 100)}%</span>
                  </div>
                </div>
              `
                  : ''
              }

              <div class="section-label" style="margin-top:8px;"><span>Foto-Effekte (zusätzlich zur Szene)</span></div>
              <div class="control-row">
                <span class="control-label">Belichtung</span>
                <div class="control-right">
                  <input type="range" id="anim-photo-exp" class="range-slider" min="0.3" max="2.2" step="0.05" value="${photo.exposure}" />
                  <span class="val-pill">${Number(photo.exposure).toFixed(2)}</span>
                </div>
              </div>
              <div class="control-row">
                <span class="control-label">Kontrast</span>
                <div class="control-right">
                  <input type="range" id="anim-photo-con" class="range-slider" min="0.5" max="2.0" step="0.05" value="${photo.contrast}" />
                  <span class="val-pill">${Number(photo.contrast).toFixed(2)}</span>
                </div>
              </div>
              <div class="control-row">
                <span class="control-label">Sättigung</span>
                <div class="control-right">
                  <input type="range" id="anim-photo-sat" class="range-slider" min="0" max="2.2" step="0.05" value="${photo.saturation}" />
                  <span class="val-pill">${Number(photo.saturation).toFixed(2)}</span>
                </div>
              </div>
              <div class="control-row">
                <span class="control-label">Weichzeichner</span>
                <div class="control-right">
                  <input type="range" id="anim-photo-soft" class="range-slider" min="0" max="1" step="0.05" value="${photo.softFocus}" />
                  <span class="val-pill">${Math.round(photo.softFocus * 100)}%</span>
                </div>
              </div>
              <div class="control-row">
                <span class="control-label">Filmkorn</span>
                <div class="control-right">
                  <input type="range" id="anim-photo-grain" class="range-slider" min="0" max="1" step="0.05" value="${photo.filmGrain}" />
                  <span class="val-pill">${Math.round(photo.filmGrain * 100)}%</span>
                </div>
              </div>
              <div class="control-row">
                <span class="control-label">Chrom. Aberr.</span>
                <div class="control-right">
                  <input type="range" id="anim-photo-ca" class="range-slider" min="0" max="1" step="0.05" value="${photo.chromaticAberration}" />
                  <span class="val-pill">${Math.round(photo.chromaticAberration * 100)}%</span>
                </div>
              </div>
            </div>
          `
          : '';

        const camHasLive = hasLiveTrackEdit(sub, `camera:${cam.id}`);
        selectedBlock = `
          <div class="inspector-section">
            <div class="inspector-section-title" data-collapse-key="anim-selected-cam">
              <span>${isPhoto ? '📷' : '🎥'} ${escapeHtml(cam.name)}</span>
              <button type="button" id="anim-insp-key" class="banner-btn banner-btn-primary ${camHasLive ? 'is-live-dirty' : ''}" title="${camHasLive ? 'Ungespeicherte Live-Änderung am aktuellen Frame als Keyframe sichern (K)' : 'Kamera-Keyframe setzen (K)'}">◆ Keyframe${camHasLive ? ' *' : ''}</button>
            </div>
            <div class="control-row">
              <span class="control-label">Name</span>
              <input type="text" id="anim-cam-name" class="text-input" style="flex:1;" value="${escapeHtml(cam.name)}" />
            </div>
            <div class="control-row">
              <span class="control-label">Kamera-Modus</span>
              <div class="segmented-toggle" style="flex:1;">
                <button type="button" class="seg-btn ${!isPhoto ? 'active' : ''}" data-cam-mode="video" style="flex:1;">🎥 Video</button>
                <button type="button" class="seg-btn ${isPhoto ? 'active' : ''}" data-cam-mode="photo" style="flex:1;">📷 Foto</button>
              </div>
            </div>
            <div class="anim-cam-btn-row">
              <button type="button" id="anim-cam-look" class="btn btn-compact ${viewing ? 'btn-primary' : 'btn-teal'}" style="flex:1;">
                ${viewing ? '🧭 Zur View-Kamera' : isPhoto ? '📷 Durch Sucher sehen' : '🎥 Durch Kamera sehen'}
              </button>
              <button type="button" id="anim-cam-adopt" class="btn btn-compact" title="Position der View-Kamera übernehmen">📍 View übernehmen</button>
            </div>
            ${
              !isPhoto
                ? `
              <button type="button" id="anim-cam-cut-here" class="btn btn-compact" style="width:100%;margin:6px 0;" title="Auf aktuellem Frame auf diese Kamera umschneiden">
                ✂ Kamera-Schnitt bei Frame ${Math.round(sub.timeline.currentFrame || 0)} setzen
              </button>
            `
                : ''
            }
            <div class="control-row">
              <span class="control-label">Brennweite (FOV)</span>
              <div class="control-right">
                <input type="range" id="anim-cam-fov" class="range-slider" min="16" max="110" step="1" value="${cam.fov}" />
                <span class="val-pill">${cam.fov}°</span>
              </div>
            </div>
            <div class="control-row">
              <span class="control-label">Kamera-Roll</span>
              <div class="control-right">
                <input type="range" id="anim-cam-roll" class="range-slider" min="-45" max="45" step="1" value="${cam.roll || 0}" />
                <span class="val-pill">${cam.roll || 0}°</span>
              </div>
            </div>
            <div class="vec-label">Position (X / Y / Z)</div>
            <div class="vec3-row">
              ${[0, 1, 2].map((i) => `<input type="number" step="0.1" class="num-input" data-cvec="position" data-idx="${i}" value="${Number(cam.position[i]).toFixed(2)}" />`).join('')}
            </div>
            <div class="vec-label">Blickziel (X / Y / Z)</div>
            <div class="vec3-row">
              ${[0, 1, 2].map((i) => `<input type="number" step="0.1" class="num-input" data-cvec="target" data-idx="${i}" value="${Number(cam.target[i]).toFixed(2)}" />`).join('')}
            </div>
          </div>
          ${photoSection}
        `;
      }
    } else if (win.selectedKind === 'light' && win.selectedId) {
      const lgt = sub.lights.find((l) => l.id === win.selectedId);
      if (lgt) {
        const lgtHasLive = hasLiveTrackEdit(sub, `light:${lgt.id}`);
        selectedBlock = `
          <div class="inspector-section">
            <div class="inspector-section-title">
              <span>💡 ${escapeHtml(lgt.name)}</span>
              <button type="button" id="anim-insp-key" class="banner-btn banner-btn-primary ${lgtHasLive ? 'is-live-dirty' : ''}">◆ Keyframe${lgtHasLive ? ' *' : ''}</button>
            </div>
            <div class="control-row">
              <span class="control-label">Name</span>
              <input type="text" id="anim-lgt-name" class="text-input" style="flex:1;" value="${escapeHtml(lgt.name)}" />
            </div>
            <div class="control-row">
              <span class="control-label">Farbe</span>
              <input type="color" id="anim-lgt-color" class="color-input" value="${lgt.color}" />
            </div>
            <div class="control-row">
              <span class="control-label">Intensität</span>
              <div class="control-right">
                <input type="range" id="anim-lgt-int" class="range-slider" min="0" max="10" step="0.1" value="${lgt.intensity}" />
                <span class="val-pill">${Number(lgt.intensity).toFixed(1)}</span>
              </div>
            </div>
            ${
              lgt.type !== 'directional'
                ? `
              <div class="control-row">
                <span class="control-label">Reichweite</span>
                <div class="control-right">
                  <input type="range" id="anim-lgt-dist" class="range-slider" min="2" max="60" step="1" value="${lgt.distance ?? 18}" />
                  <span class="val-pill">${lgt.distance ?? 18}</span>
                </div>
              </div>
            `
                : ''
            }
            ${
              lgt.type === 'spot'
                ? `
              <div class="control-row">
                <span class="control-label">Kegelwinkel</span>
                <div class="control-right">
                  <input type="range" id="anim-lgt-angle" class="range-slider" min="8" max="78" step="1" value="${lgt.angleDeg ?? 35}" />
                  <span class="val-pill">${lgt.angleDeg ?? 35}°</span>
                </div>
              </div>
            `
                : ''
            }
            <div class="vec-label">Position (X / Y / Z)</div>
            <div class="vec3-row">
              ${[0, 1, 2].map((i) => `<input type="number" step="0.1" class="num-input" data-lvec="position" data-idx="${i}" value="${Number(lgt.position[i]).toFixed(2)}" />`).join('')}
            </div>
          </div>
        `;
      }
    }

    const gl = sub.globalLight || {};
    const glOn = gl.enabled !== false;
    const glKeysCount = (sub.timeline?.keyframes?.globalLight || []).length;
    const globalLightBlock = `
      <div class="inspector-section">
        <div class="inspector-section-title">
          <span>☀ Gesamtlicht</span>
          <div style="display:flex;align-items:center;gap:6px;">
            <label class="switch-label" title="Gesamtlicht komplett ein- oder ausschalten">
              <input type="checkbox" id="anim-gl-enabled" ${glOn ? 'checked' : ''} />
              <span>${glOn ? 'An' : 'Aus'}</span>
            </label>
            <button type="button" id="anim-gl-keyframe" class="banner-btn banner-btn-primary" title="Gesamtlicht auf aktuellem Frame als Keyframe speichern">
              ◆ Key${glKeysCount > 0 ? ` (${glKeysCount})` : ''}
            </button>
          </div>
        </div>
        ${
          !glOn
            ? `<p class="tool-options-hint" style="margin:0 0 6px;">Gesamtlicht ist ausgeschaltet — es leuchten nur deine eigenen Lichtquellen.</p>`
            : ''
        }
        <div class="${glOn ? '' : 'anim-section-dimmed'}">
          <div class="control-row">
            <span class="control-label">Sonnenfarbe</span>
            <input type="color" id="anim-gl-color" class="color-input" value="${gl.sunColor || '#fff8ec'}" />
          </div>
          <div class="control-row">
            <span class="control-label">Sonnen-Stärke</span>
            <div class="control-right">
              <input type="range" id="anim-gl-int" class="range-slider" min="0" max="3" step="0.05" value="${gl.sunIntensity ?? 1.3}" />
              <span class="val-pill">${Number(gl.sunIntensity ?? 1.3).toFixed(2)}</span>
            </div>
          </div>
          <div class="control-row">
            <span class="control-label">Richtung (Azimut)</span>
            <div class="control-right">
              <input type="range" id="anim-gl-az" class="range-slider" min="0" max="360" step="2" value="${gl.sunAzimuth ?? 42}" />
              <span class="val-pill">${gl.sunAzimuth ?? 42}°</span>
            </div>
          </div>
          <div class="control-row">
            <span class="control-label">Sonnenhöhe</span>
            <div class="control-right">
              <input type="range" id="anim-gl-el" class="range-slider" min="5" max="88" step="1" value="${gl.sunElevation ?? 52}" />
              <span class="val-pill">${gl.sunElevation ?? 52}°</span>
            </div>
          </div>
          <div class="control-row">
            <span class="control-label">Umgebungslicht</span>
            <div class="control-right">
              <input type="range" id="anim-gl-amb" class="range-slider" min="0" max="1.6" step="0.04" value="${gl.ambientIntensity ?? 0.52}" />
              <span class="val-pill">${Number(gl.ambientIntensity ?? 0.52).toFixed(2)}</span>
            </div>
          </div>
          <div class="control-row">
            <span class="control-label">Himmel-Fill</span>
            <div class="control-right">
              <input type="range" id="anim-gl-hemi" class="range-slider" min="0" max="1.4" step="0.04" value="${gl.hemiIntensity ?? 0.42}" />
              <span class="val-pill">${Number(gl.hemiIntensity ?? 0.42).toFixed(2)}</span>
            </div>
          </div>
        </div>
      </div>
    `;

    return `${selectedBlock}${globalLightBlock}`;
  }

  function wireSelectionInspector(win, sub) {
    inspectorEl.querySelector('#anim-insp-key')?.addEventListener('click', () => {
      store.getState().recordSelectedKeyframe(win.id);
    });

    // Actor bindings
    if (win.selectedKind === 'actor' && win.selectedId) {
      const actorId = win.selectedId;
      inspectorEl.querySelector('#anim-actor-name')?.addEventListener('change', (e) => {
        const v = e.target.value.trim();
        if (v) {
          store.getState().updateActiveSubScene(
            win.id,
            (sc) => {
              const a = sc.actors.find((x) => x.id === actorId);
              if (a) a.name = v;
            },
            { recordHistory: true }
          );
        }
      });

      inspectorEl.querySelectorAll('[data-avec]').forEach((inp) => {
        inp.addEventListener('change', () => {
          const vecKey = inp.dataset.avec;
          const idx = Number(inp.dataset.idx);
          let val = Number(inp.value) || 0;
          if (vecKey === 'rotation') val = degToRad(val);
          if (vecKey === 'scale') val = Math.max(0.01, val);
          store.getState().updateActiveSubScene(
            win.id,
            (sc, w) => {
              const a = sc.actors.find((x) => x.id === actorId);
              if (!a) return;
              a[vecKey][idx] = Number(val.toFixed(4));
              const key = `actor:${a.id}:transform`;
              if (w.autoKey) {
                const f = Math.round(sc.timeline.currentFrame || 0);
                const list = (sc.timeline.keyframes[key] || []).filter((k) => k.frame !== f);
                list.push({ frame: f, value: { position: [...a.position], rotation: [...a.rotation], scale: [...a.scale] } });
                list.sort((x, y) => x.frame - y.frame);
                sc.timeline.keyframes[key] = list;
                clearTrackLiveEdit(sc, key);
              } else {
                markTrackLiveEdit(sc, key);
              }
            },
            { recordHistory: true }
          );
        });
      });

      inspectorEl.querySelector('#anim-btn-pose-mode')?.addEventListener('click', () => {
        store.getState().updateAnimWindow(win.id, {
          toolMode: win.toolMode === 'pose' ? 'object' : 'pose'
        });
      });

      inspectorEl.querySelectorAll('[data-starter-pose]').forEach((btn) => {
        btn.addEventListener('click', () => {
          store.getState().applyStarterPoseToActor(win.id, actorId, btn.dataset.starterPose);
        });
      });

      inspectorEl.querySelector('#anim-bone-search')?.addEventListener('input', (e) => {
        boneSearchFilter = e.target.value;
        const pos = e.target.selectionStart;
        renderInspector(store.getState(), win, store.getState().getActiveSubScene(win));
        const nextInp = inspectorEl.querySelector('#anim-bone-search');
        nextInp?.focus();
        if (pos !== null) nextInp?.setSelectionRange(pos, pos);
      });

      inspectorEl.querySelectorAll('[data-bone-pick]').forEach((btn) => {
        btn.addEventListener('click', () => {
          store.getState().updateAnimWindow(win.id, {
            selectedBoneName: btn.dataset.bonePick,
            toolMode: 'pose'
          });
        });
      });

      inspectorEl.querySelector('#anim-bone-reset')?.addEventListener('click', () => {
        if (win.selectedBoneName) {
          store.getState().pushAnimHistory(win.id);
          store.getState().setActorBoneRotation(win.id, actorId, win.selectedBoneName, null);
        }
      });

      const boneSliders = inspectorEl.querySelectorAll('[data-bone-axis]');
      boneSliders.forEach((sl) => {
        armSliderUndo(sl, win.id);
        sl.addEventListener('input', () => {
          const pill = sl.parentElement?.querySelector('.val-pill');
          if (pill) pill.textContent = `${sl.value}°`;
          const vals = [0, 1, 2].map((ax) => Number(inspectorEl.querySelector(`[data-bone-axis="${ax}"]`)?.value || 0));
          const qArr = eulerDegToQuatArray(vals[0], vals[1], vals[2]);
          if (win.selectedBoneName) {
            store.getState().setActorBoneRotation(win.id, actorId, win.selectedBoneName, qArr);
          }
        });
      });

      // --- Mesh & Blendshape bindings ---
      const applyMorphEditAtCurrentFrame = (morphKey, weight, opts = {}) => {
        store.getState().setActorMorphWeight(win.id, actorId, morphKey, weight, {
          recordHistory: Boolean(opts.recordHistory)
        });
      };

      inspectorEl.querySelector('#anim-mesh-key')?.addEventListener('click', () => {
        store.getState().recordActorMorphKeyframe(win.id, actorId);
      });

      inspectorEl.querySelector('#anim-mesh-reset')?.addEventListener('click', () => {
        activeMeshPresetId = null;
        store.getState().setActorMorphWeightsBatch(win.id, actorId, {}, { replaceAll: true });
      });

      inspectorEl.querySelectorAll('[data-mesh-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const presetId = btn.dataset.meshPreset;
          const s = store.getState();
          const curWin = s.windows.find((w) => w.id === win.id && w.kind === 'animation');
          const curSub = s.getActiveSubScene(curWin);
          const curActor = curSub?.actors.find((a) => a.id === actorId);
          const mKey = curActor?.meshCatalog?.presetMap?.[presetId];
          if (!mKey) return;
          const curF = Math.round(curSub.timeline?.currentFrame || 0);
          const curWeights =
            evaluateSubSceneAtFrame(curSub, curF, { useLiveEdits: true }).actors?.[actorId]?.morphWeights ||
            curActor.morphWeights ||
            {};
          const curVal = Number(curWeights[mKey]) || 0;
          const nextVal = curVal > 0.05 ? 0 : 1;
          activeMeshPresetId = nextVal > 0 ? presetId : activeMeshPresetId === presetId ? null : activeMeshPresetId;
          applyMorphEditAtCurrentFrame(mKey, nextVal, { recordHistory: true });
        });
      });

      const presetSlider = inspectorEl.querySelector('#anim-mesh-preset-slider');
      if (presetSlider) {
        armSliderUndo(presetSlider, win.id);
        presetSlider.addEventListener('input', () => {
          const pct = Number(presetSlider.value) || 0;
          const pill = presetSlider.parentElement?.querySelector('.val-pill');
          if (pill) pill.textContent = `${pct}%`;
          const mKey = presetSlider.dataset.morphKey;
          if (mKey) {
            applyMorphEditAtCurrentFrame(mKey, pct / 100, { recordHistory: false });
          }
        });
      }

      inspectorEl.querySelector('#anim-morph-only-active')?.addEventListener('click', () => {
        morphOnlyActive = !morphOnlyActive;
        const s = store.getState();
        const curWin = s.windows.find((w) => w.id === win.id && w.kind === 'animation');
        if (curWin) renderInspector(s, curWin, s.getActiveSubScene(curWin));
      });

      inspectorEl.querySelector('#anim-morph-search')?.addEventListener('input', (e) => {
        morphSearchFilter = e.target.value;
        const pos = e.target.selectionStart;
        const s = store.getState();
        const curWin = s.windows.find((w) => w.id === win.id && w.kind === 'animation');
        if (curWin) renderInspector(s, curWin, s.getActiveSubScene(curWin));
        const nextInp = inspectorEl.querySelector('#anim-morph-search');
        nextInp?.focus();
        if (pos !== null) nextInp?.setSelectionRange(pos, pos);
      });

      inspectorEl.querySelectorAll('[data-morph-slider]').forEach((sl) => {
        armSliderUndo(sl, win.id);
        sl.addEventListener('input', () => {
          const pct = Number(sl.value) || 0;
          const row = sl.closest('.mesh-morph-row');
          const pill = row?.querySelector('.mesh-morph-pill');
          if (pill) pill.textContent = `${pct}%`;
          if (row) row.classList.toggle('active', pct > 0);
          const mKey = sl.dataset.morphSlider;
          if (mKey) {
            applyMorphEditAtCurrentFrame(mKey, pct / 100, { recordHistory: false });
          }
        });
      });

      inspectorEl.querySelectorAll('[data-mesh-part-toggle]').forEach((btn) => {
        btn.addEventListener('click', () => {
          store.getState().toggleActorMeshPart(win.id, actorId, btn.dataset.meshPartToggle);
        });
      });

      inspectorEl.querySelector('#anim-mesh-show-all')?.addEventListener('click', () => {
        store.getState().showAllActorMeshParts(win.id, actorId);
      });
    }

    // Camera bindings
    if (win.selectedKind === 'camera' && win.selectedId) {
      const camId = win.selectedId;
      inspectorEl.querySelector('#anim-cam-name')?.addEventListener('change', (e) => {
        const v = e.target.value.trim();
        if (v) {
          store.getState().updateActiveSubScene(
            win.id,
            (sc) => {
              const c = sc.cameras.find((x) => x.id === camId);
              if (c) c.name = v;
            },
            { recordHistory: true }
          );
        }
      });

      inspectorEl.querySelectorAll('[data-cam-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextMode = btn.dataset.camMode === 'photo' ? 'photo' : 'video';
          store.getState().updateActiveSubScene(
            win.id,
            (sc) => {
              const c = sc.cameras.find((x) => x.id === camId);
              if (!c) return;
              c.captureMode = nextMode;
              if (!c.photo) c.photo = createDefaultPhotoConfig();
            },
            { recordHistory: true }
          );
        });
      });

      inspectorEl.querySelector('#anim-cam-look')?.addEventListener('click', () => {
        store.getState().updateAnimWindow(win.id, {
          activeViewCameraId: win.activeViewCameraId === camId ? 'view' : camId
        });
      });
      inspectorEl.querySelector('#anim-cam-adopt')?.addEventListener('click', () => {
        getAnimViewport()?.adoptViewToCamera(camId);
      });
      inspectorEl.querySelector('#anim-cam-cut-here')?.addEventListener('click', () => {
        const curSub = store.getState().getActiveSubScene(win);
        store.getState().addAnimCameraCut(win.id, curSub?.timeline?.currentFrame || 0, camId);
      });
      const commitCamAnimEdit = (sc, w, cam) => {
        const key = `camera:${cam.id}`;
        if (w.autoKey) {
          const f = Math.round(sc.timeline.currentFrame || 0);
          const list = (sc.timeline.keyframes[key] || []).filter((k) => k.frame !== f);
          list.push({
            frame: f,
            value: { position: [...cam.position], target: [...cam.target], fov: cam.fov, roll: cam.roll || 0 }
          });
          list.sort((a, b) => a.frame - b.frame);
          sc.timeline.keyframes[key] = list;
          clearTrackLiveEdit(sc, key);
        } else {
          markTrackLiveEdit(sc, key);
        }
      };

      const camFovEl = inspectorEl.querySelector('#anim-cam-fov');
      armSliderUndo(camFovEl, win.id);
      camFovEl?.addEventListener('input', (e) => {
        const v = Number(e.target.value);
        e.target.parentElement.querySelector('.val-pill').textContent = `${v}°`;
        store.getState().updateActiveSubScene(win.id, (sc, w) => {
          const c = sc.cameras.find((x) => x.id === camId);
          if (!c) return;
          c.fov = v;
          commitCamAnimEdit(sc, w, c);
        });
      });
      const camRollEl = inspectorEl.querySelector('#anim-cam-roll');
      armSliderUndo(camRollEl, win.id);
      camRollEl?.addEventListener('input', (e) => {
        const v = Number(e.target.value);
        e.target.parentElement.querySelector('.val-pill').textContent = `${v}°`;
        store.getState().updateActiveSubScene(win.id, (sc, w) => {
          const c = sc.cameras.find((x) => x.id === camId);
          if (!c) return;
          c.roll = v;
          commitCamAnimEdit(sc, w, c);
        });
      });
      inspectorEl.querySelectorAll('[data-cvec]').forEach((inp) => {
        inp.addEventListener('change', () => {
          const key = inp.dataset.cvec;
          const idx = Number(inp.dataset.idx);
          const val = Number(inp.value) || 0;
          store.getState().updateActiveSubScene(
            win.id,
            (sc, w) => {
              const c = sc.cameras.find((x) => x.id === camId);
              if (!c) return;
              c[key][idx] = Number(val.toFixed(3));
              commitCamAnimEdit(sc, w, c);
            },
            { recordHistory: true }
          );
        });
      });

      // Photo-mode specific bindings
      const updateCamPhoto = (fn, opts = {}) => {
        store.getState().updateActiveSubScene(
          win.id,
          (sc) => {
            const c = sc.cameras.find((x) => x.id === camId);
            if (!c) return;
            if (!c.photo) c.photo = createDefaultPhotoConfig();
            fn(c.photo);
          },
          opts
        );
      };

      inspectorEl.querySelector('#anim-photo-capture')?.addEventListener('click', () => {
        getAnimViewport()?.capturePhotoFromCamera(camId);
      });

      inspectorEl.querySelector('#anim-photo-ratio')?.addEventListener('change', (e) => {
        const ratioId = e.target.value;
        updateCamPhoto(
          (p) => {
            p.aspectRatio = ratioId;
            const tier = p.resTier === 'custom' ? 'fhd' : p.resTier || 'fhd';
            p.resTier = tier;
            const dims = computePhotoResolution(ratioId, tier);
            p.width = dims.width;
            p.height = dims.height;
          },
          { recordHistory: true }
        );
      });

      inspectorEl.querySelector('#anim-photo-tier')?.addEventListener('change', (e) => {
        const tier = e.target.value;
        updateCamPhoto(
          (p) => {
            p.resTier = tier;
            if (tier !== 'custom') {
              const dims = computePhotoResolution(p.aspectRatio, tier);
              p.width = dims.width;
              p.height = dims.height;
            }
          },
          { recordHistory: true }
        );
      });

      inspectorEl.querySelector('#anim-photo-w')?.addEventListener('change', (e) => {
        const w = Math.max(64, Math.min(7680, Math.round(Number(e.target.value) || 1920)));
        updateCamPhoto(
          (p) => {
            p.width = w;
            p.resTier = 'custom';
          },
          { recordHistory: true }
        );
      });

      inspectorEl.querySelector('#anim-photo-h')?.addEventListener('change', (e) => {
        const h = Math.max(64, Math.min(7680, Math.round(Number(e.target.value) || 1080)));
        updateCamPhoto(
          (p) => {
            p.height = h;
            p.resTier = 'custom';
          },
          { recordHistory: true }
        );
      });

      inspectorEl.querySelectorAll('[data-photo-fmt]').forEach((btn) => {
        btn.addEventListener('click', () => {
          updateCamPhoto(
            (p) => {
              p.format = btn.dataset.photoFmt === 'jpg' ? 'jpg' : 'png';
            },
            { recordHistory: true }
          );
        });
      });

      const photoJpgQEl = inspectorEl.querySelector('#anim-photo-jpgq');
      armSliderUndo(photoJpgQEl, win.id);
      photoJpgQEl?.addEventListener('input', (e) => {
        const v = Number(e.target.value);
        e.target.parentElement.querySelector('.val-pill').textContent = `${v}%`;
        updateCamPhoto((p) => {
          p.jpgQuality = Number((v / 100).toFixed(2));
        });
      });

      const bindPhotoFx = (sel, key, fmt) => {
        const el = inspectorEl.querySelector(sel);
        armSliderUndo(el, win.id);
        el?.addEventListener('input', () => {
          const v = Number(el.value);
          el.parentElement.querySelector('.val-pill').textContent = fmt(v);
          updateCamPhoto((p) => {
            p[key] = v;
          });
        });
      };
      bindPhotoFx('#anim-photo-exp', 'exposure', (v) => v.toFixed(2));
      bindPhotoFx('#anim-photo-con', 'contrast', (v) => v.toFixed(2));
      bindPhotoFx('#anim-photo-sat', 'saturation', (v) => v.toFixed(2));
      bindPhotoFx('#anim-photo-soft', 'softFocus', (v) => `${Math.round(v * 100)}%`);
      bindPhotoFx('#anim-photo-grain', 'filmGrain', (v) => `${Math.round(v * 100)}%`);
      bindPhotoFx('#anim-photo-ca', 'chromaticAberration', (v) => `${Math.round(v * 100)}%`);

      inspectorEl.querySelector('#anim-photo-reset-fx')?.addEventListener('click', () => {
        updateCamPhoto(
          (p) => {
            p.exposure = 1.0;
            p.contrast = 1.0;
            p.saturation = 1.0;
            p.softFocus = 0;
            p.filmGrain = 0;
            p.chromaticAberration = 0;
          },
          { recordHistory: true }
        );
      });
    }

    // Light bindings
    if (win.selectedKind === 'light' && win.selectedId) {
      const lgtId = win.selectedId;
      inspectorEl.querySelector('#anim-lgt-name')?.addEventListener('change', (e) => {
        const v = e.target.value.trim();
        if (v) {
          store.getState().updateActiveSubScene(
            win.id,
            (sc) => {
              const l = sc.lights.find((x) => x.id === lgtId);
              if (l) l.name = v;
            },
            { recordHistory: true }
          );
        }
      });
      const commitLightAnimEdit = (sc, w, lgt) => {
        const key = `light:${lgt.id}`;
        if (w.autoKey) {
          const f = Math.round(sc.timeline.currentFrame || 0);
          const list = (sc.timeline.keyframes[key] || []).filter((k) => k.frame !== f);
          list.push({
            frame: f,
            value: { position: [...lgt.position], target: [...lgt.target], intensity: lgt.intensity, color: lgt.color }
          });
          list.sort((a, b) => a.frame - b.frame);
          sc.timeline.keyframes[key] = list;
          clearTrackLiveEdit(sc, key);
        } else {
          markTrackLiveEdit(sc, key);
        }
      };
      const lgtColorEl = inspectorEl.querySelector('#anim-lgt-color');
      armSliderUndo(lgtColorEl, win.id);
      lgtColorEl?.addEventListener('input', (e) => {
        store.getState().updateActiveSubScene(win.id, (sc, w) => {
          const l = sc.lights.find((x) => x.id === lgtId);
          if (!l) return;
          l.color = e.target.value;
          commitLightAnimEdit(sc, w, l);
        });
      });
      const bindLgtRange = (sel, prop, fixed, suffix = '') => {
        const el = inspectorEl.querySelector(sel);
        armSliderUndo(el, win.id);
        el?.addEventListener('input', () => {
          const v = Number(el.value);
          el.parentElement.querySelector('.val-pill').textContent = (fixed ? v.toFixed(fixed) : v) + suffix;
          store.getState().updateActiveSubScene(win.id, (sc, w) => {
            const l = sc.lights.find((x) => x.id === lgtId);
            if (!l) return;
            l[prop] = v;
            if (prop === 'intensity') commitLightAnimEdit(sc, w, l);
          });
        });
      };
      bindLgtRange('#anim-lgt-int', 'intensity', 1);
      bindLgtRange('#anim-lgt-dist', 'distance', 0);
      bindLgtRange('#anim-lgt-angle', 'angleDeg', 0, '°');
      inspectorEl.querySelectorAll('[data-lvec]').forEach((inp) => {
        inp.addEventListener('change', () => {
          const key = inp.dataset.lvec;
          const idx = Number(inp.dataset.idx);
          const val = Number(inp.value) || 0;
          store.getState().updateActiveSubScene(
            win.id,
            (sc, w) => {
              const l = sc.lights.find((x) => x.id === lgtId);
              if (!l) return;
              l[key][idx] = Number(val.toFixed(3));
              commitLightAnimEdit(sc, w, l);
            },
            { recordHistory: true }
          );
        });
      });
    }

    // Global light bindings (with enabled toggle, optional keyframing & auto-key support)
    const updateGlobalLight = (fn, opts = {}) => {
      store.getState().updateActiveSubScene(
        win.id,
        (sc, w) => {
          fn(sc.globalLight);
          if (w.autoKey && (sc.timeline.keyframes?.globalLight?.length || 0) > 0) {
            const f = Math.round(sc.timeline.currentFrame || 0);
            const list = (sc.timeline.keyframes.globalLight || []).filter((k) => k.frame !== f);
            list.push({ frame: f, value: { ...sc.globalLight } });
            list.sort((a, b) => a.frame - b.frame);
            sc.timeline.keyframes.globalLight = list;
            clearTrackLiveEdit(sc, 'globalLight');
          } else {
            markTrackLiveEdit(sc, 'globalLight');
          }
        },
        opts
      );
    };

    inspectorEl.querySelector('#anim-gl-enabled')?.addEventListener('change', (e) => {
      updateGlobalLight((gl) => { gl.enabled = e.target.checked; }, { recordHistory: true });
    });

    inspectorEl.querySelector('#anim-gl-keyframe')?.addEventListener('click', () => {
      store.getState().recordGlobalLightKeyframe(win.id);
    });

    const glColorEl = inspectorEl.querySelector('#anim-gl-color');
    armSliderUndo(glColorEl, win.id);
    glColorEl?.addEventListener('input', (e) => {
      updateGlobalLight((gl) => { gl.sunColor = e.target.value; });
    });
    const bindGL = (sel, prop, fixed, suffix = '') => {
      const el = inspectorEl.querySelector(sel);
      armSliderUndo(el, win.id);
      el?.addEventListener('input', () => {
        const v = Number(el.value);
        el.parentElement.querySelector('.val-pill').textContent = (fixed ? v.toFixed(fixed) : v) + suffix;
        updateGlobalLight((gl) => { gl[prop] = v; });
      });
    };
    bindGL('#anim-gl-int', 'sunIntensity', 2);
    bindGL('#anim-gl-az', 'sunAzimuth', 0, '°');
    bindGL('#anim-gl-el', 'sunElevation', 0, '°');
    bindGL('#anim-gl-amb', 'ambientIntensity', 2);
    bindGL('#anim-gl-hemi', 'hemiIntensity', 2);
  }

  function buildSkyboxInspectorHtml(sb) {
    const p = sb?.params || {};
    return `
      <div class="inspector-section">
        <div class="inspector-section-title">
          <span>🌌 Skybox-Vorlagen</span>
          <button type="button" id="anim-sb-import" class="banner-btn">🖼 Bild laden</button>
        </div>
        <div class="skybox-preset-grid">
          ${SKYBOX_PRESETS.map((pr) => {
            const active = sb.mode !== 'image' && sb.presetId === pr.id;
            return `
              <button type="button" class="skybox-preset-btn ${active ? 'active' : ''}" data-sb-preset="${pr.id}">
                <span class="skybox-swatch" style="background:linear-gradient(180deg, ${pr.params.zenith}, ${pr.params.horizon} 62%, ${pr.params.ground});"></span>
                <span>${escapeHtml(pr.name)}</span>
              </button>
            `;
          }).join('')}
        </div>
        ${
          sb.mode === 'image' && sb.imageName
            ? `<div class="dir-linked-row" style="margin-top:6px;"><span>🖼 Panorama: <strong>${escapeHtml(sb.imageName)}</strong></span></div>`
            : ''
        }
        <div class="control-row" style="margin-top:8px;">
          <span class="control-label">Drehung</span>
          <div class="control-right">
            <input type="range" id="anim-sb-rot" class="range-slider" min="0" max="360" step="2" value="${sb.rotationY || 0}" />
            <span class="val-pill">${sb.rotationY || 0}°</span>
          </div>
        </div>
        <div class="control-row">
          <span class="control-label">Helligkeit</span>
          <div class="control-right">
            <input type="range" id="anim-sb-exp" class="range-slider" min="0.3" max="1.8" step="0.05" value="${sb.exposure ?? 1.0}" />
            <span class="val-pill">${Number(sb.exposure ?? 1.0).toFixed(2)}</span>
          </div>
        </div>
      </div>

      <div class="inspector-section">
        <div class="inspector-section-title">
          <span>🎨 Skybox-Editor</span>
          <span class="anim-mini-tag">Ausbaubar</span>
        </div>
        <canvas id="anim-skybox-preview" width="240" height="110" class="skybox-preview-canvas"></canvas>
        <div class="control-row">
          <span class="control-label">Zenit (Oben)</span>
          <input type="color" id="sb-p-zenith" class="color-input" value="${p.zenith || '#1d5bbf'}" />
        </div>
        <div class="control-row">
          <span class="control-label">Horizont</span>
          <input type="color" id="sb-p-horizon" class="color-input" value="${p.horizon || '#8ed2ff'}" />
        </div>
        <div class="control-row">
          <span class="control-label">Boden-Tiefe</span>
          <input type="color" id="sb-p-ground" class="color-input" value="${p.ground || '#3c5268'}" />
        </div>
        <div class="control-row">
          <span class="control-label">Sonne / Mond</span>
          <input type="color" id="sb-p-sunColor" class="color-input" value="${p.sunColor || '#fff6d6'}" />
        </div>
        <div class="control-row">
          <span class="control-label">Sonne Azimut</span>
          <div class="control-right">
            <input type="range" id="sb-p-sunAzimuth" class="range-slider" min="0" max="360" step="2" value="${p.sunAzimuth ?? 42}" />
            <span class="val-pill">${p.sunAzimuth ?? 42}°</span>
          </div>
        </div>
        <div class="control-row">
          <span class="control-label">Sonne Höhe</span>
          <div class="control-right">
            <input type="range" id="sb-p-sunElevation" class="range-slider" min="-10" max="85" step="1" value="${p.sunElevation ?? 48}" />
            <span class="val-pill">${p.sunElevation ?? 48}°</span>
          </div>
        </div>
        <div class="control-row">
          <span class="control-label">Sonnen-Größe</span>
          <div class="control-right">
            <input type="range" id="sb-p-sunSize" class="range-slider" min="0.02" max="0.16" step="0.005" value="${p.sunSize ?? 0.055}" />
            <span class="val-pill">${Math.round((p.sunSize ?? 0.055) * 100)}</span>
          </div>
        </div>
        <div class="control-row">
          <span class="control-label">Wolken-Dichte</span>
          <div class="control-right">
            <input type="range" id="sb-p-cloudDensity" class="range-slider" min="0" max="1" step="0.05" value="${p.cloudDensity ?? 0.55}" />
            <span class="val-pill">${Math.round((p.cloudDensity ?? 0.55) * 100)}%</span>
          </div>
        </div>
        <div class="control-row">
          <span class="control-label">Wolkenfarbe</span>
          <input type="color" id="sb-p-cloudColor" class="color-input" value="${p.cloudColor || '#ffffff'}" />
        </div>
        <div class="control-row">
          <span class="control-label">Sterne</span>
          <div class="control-right">
            <input type="range" id="sb-p-starDensity" class="range-slider" min="0" max="1" step="0.05" value="${p.starDensity ?? 0}" />
            <span class="val-pill">${Math.round((p.starDensity ?? 0) * 100)}%</span>
          </div>
        </div>
      </div>
    `;
  }

  function redrawSkyboxPreview(params) {
    const pv = inspectorEl.querySelector('#anim-skybox-preview');
    if (!pv) return;
    const src = renderProceduralSkyboxCanvas(params, 240, 110);
    const ctx = pv.getContext('2d');
    ctx.clearRect(0, 0, pv.width, pv.height);
    ctx.drawImage(src, 0, 0, pv.width, pv.height);
  }

  function wireSkyboxInspector(win, sub) {
    redrawSkyboxPreview(sub.skybox?.params || {});

    inspectorEl.querySelector('#anim-sb-import')?.addEventListener('click', () => {
      if (onTriggerSkyboxImport) onTriggerSkyboxImport();
    });

    inspectorEl.querySelectorAll('[data-sb-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pr = SKYBOX_PRESETS.find((x) => x.id === btn.dataset.sbPreset);
        if (!pr) return;
        store.getState().updateActiveSubScene(
          win.id,
          (sc) => {
            sc.skybox.mode = 'preset';
            sc.skybox.presetId = pr.id;
            sc.skybox.params = { ...pr.params };
          },
          { recordHistory: true }
        );
      });
    });

    const sbRotEl = inspectorEl.querySelector('#anim-sb-rot');
    armSliderUndo(sbRotEl, win.id);
    sbRotEl?.addEventListener('input', (e) => {
      const v = Number(e.target.value);
      e.target.parentElement.querySelector('.val-pill').textContent = `${v}°`;
      store.getState().updateActiveSubScene(win.id, (sc) => { sc.skybox.rotationY = v; });
    });

    const sbExpEl = inspectorEl.querySelector('#anim-sb-exp');
    armSliderUndo(sbExpEl, win.id);
    sbExpEl?.addEventListener('input', (e) => {
      const v = Number(e.target.value);
      e.target.parentElement.querySelector('.val-pill').textContent = v.toFixed(2);
      store.getState().updateActiveSubScene(win.id, (sc) => { sc.skybox.exposure = v; });
    });

    const colorKeys = ['zenith', 'horizon', 'ground', 'sunColor', 'cloudColor'];
    for (const k of colorKeys) {
      const cEl = inspectorEl.querySelector(`#sb-p-${k}`);
      armSliderUndo(cEl, win.id);
      cEl?.addEventListener('input', (e) => {
        store.getState().updateActiveSubScene(win.id, (sc) => {
          sc.skybox.mode = 'editor';
          sc.skybox.presetId = 'custom';
          sc.skybox.params[k] = e.target.value;
        });
        redrawSkyboxPreview(store.getState().getActiveSubScene(win)?.skybox?.params);
      });
    }

    const bindSbRange = (k, fmt) => {
      const el = inspectorEl.querySelector(`#sb-p-${k}`);
      armSliderUndo(el, win.id);
      el?.addEventListener('input', () => {
        const v = Number(el.value);
        el.parentElement.querySelector('.val-pill').textContent = fmt(v);
        store.getState().updateActiveSubScene(win.id, (sc) => {
          sc.skybox.mode = 'editor';
          sc.skybox.presetId = 'custom';
          sc.skybox.params[k] = v;
        });
        redrawSkyboxPreview(store.getState().getActiveSubScene(win)?.skybox?.params);
      });
    };
    bindSbRange('sunAzimuth', (v) => `${v}°`);
    bindSbRange('sunElevation', (v) => `${v}°`);
    bindSbRange('sunSize', (v) => `${Math.round(v * 100)}`);
    bindSbRange('cloudDensity', (v) => `${Math.round(v * 100)}%`);
    bindSbRange('starDensity', (v) => `${Math.round(v * 100)}%`);
  }

  function buildEffectsInspectorHtml(fx) {
    return `
      <div class="inspector-section">
        <div class="inspector-section-title">
          <span>🌫 Nebel &amp; Atmosphäre</span>
          <label class="switch-label"><input type="checkbox" id="fx-fog-on" ${fx.fogEnabled ? 'checked' : ''} /><span>An</span></label>
        </div>
        <div class="control-row">
          <span class="control-label">Nebel-Farbe</span>
          <input type="color" id="fx-fog-color" class="color-input" value="${fx.fogColor || '#9fbce0'}" />
        </div>
        <div class="control-row">
          <span class="control-label">Beginn (Nah)</span>
          <div class="control-right">
            <input type="range" id="fx-fog-near" class="range-slider" min="1" max="40" step="1" value="${fx.fogNear ?? 10}" />
            <span class="val-pill">${fx.fogNear ?? 10}</span>
          </div>
        </div>
        <div class="control-row">
          <span class="control-label">Dichte (Fern)</span>
          <div class="control-right">
            <input type="range" id="fx-fog-far" class="range-slider" min="10" max="120" step="2" value="${fx.fogFar ?? 46}" />
            <span class="val-pill">${fx.fogFar ?? 46}</span>
          </div>
        </div>
      </div>

      <div class="inspector-section">
        <div class="inspector-section-title">
          <span>✨ Anime-Glow &amp; Vignette</span>
        </div>
        <div class="control-row">
          <label class="switch-label"><input type="checkbox" id="fx-bloom-on" ${fx.bloomEnabled ? 'checked' : ''} /><span>Anime-Glow (Bloom)</span></label>
          <div class="control-right" style="width:110px;">
            <input type="range" id="fx-bloom-str" class="range-slider" min="0.05" max="1" step="0.05" value="${fx.bloomStrength ?? 0.45}" />
            <span class="val-pill">${Math.round((fx.bloomStrength ?? 0.45) * 100)}%</span>
          </div>
        </div>
        <div class="control-row">
          <label class="switch-label"><input type="checkbox" id="fx-vig-on" ${fx.vignetteEnabled ? 'checked' : ''} /><span>Kino-Vignette</span></label>
          <div class="control-right" style="width:110px;">
            <input type="range" id="fx-vig-str" class="range-slider" min="0.05" max="1" step="0.05" value="${fx.vignetteStrength ?? 0.38}" />
            <span class="val-pill">${Math.round((fx.vignetteStrength ?? 0.38) * 100)}%</span>
          </div>
        </div>
      </div>

      <div class="inspector-section">
        <div class="inspector-section-title"><span>🌸 Partikel &amp; Farbfilter</span></div>
        <div class="control-row">
          <span class="control-label">Partikel</span>
          <select id="fx-part-type" class="select-input" style="flex:1;">
            ${PARTICLE_TYPES.map((pt) => `<option value="${pt.id}" ${pt.id === fx.particlesType ? 'selected' : ''}>${escapeHtml(pt.name)}</option>`).join('')}
          </select>
        </div>
        <div class="control-row">
          <span class="control-label">Menge</span>
          <div class="control-right">
            <input type="range" id="fx-part-dens" class="range-slider" min="0.1" max="1" step="0.05" value="${fx.particlesDensity ?? 0.55}" />
            <span class="val-pill">${Math.round((fx.particlesDensity ?? 0.55) * 100)}%</span>
          </div>
        </div>
        <div class="control-row">
          <span class="control-label">Farbfilter</span>
          <select id="fx-color-filter" class="select-input" style="flex:1;">
            ${COLOR_FILTERS.map((cf) => `<option value="${cf.id}" ${cf.id === fx.colorFilter ? 'selected' : ''}>${escapeHtml(cf.name)}</option>`).join('')}
          </select>
        </div>
      </div>
    `;
  }

  function wireEffectsInspector(win) {
    const bindChk = (sel, key) => {
      inspectorEl.querySelector(sel)?.addEventListener('change', (e) => {
        store.getState().updateActiveSubScene(
          win.id,
          (sc) => { sc.effects[key] = e.target.checked; },
          { recordHistory: true }
        );
      });
    };
    const bindVal = (sel, key, fmt, isNum = true) => {
      const el = inspectorEl.querySelector(sel);
      if (!el) return;
      const isSelect = el.tagName === 'SELECT';
      if (!isSelect) armSliderUndo(el, win.id);
      el.addEventListener(isSelect ? 'change' : 'input', () => {
        const v = isNum ? Number(el.value) : el.value;
        const pill = el.parentElement?.querySelector('.val-pill');
        if (pill && fmt) pill.textContent = fmt(v);
        store.getState().updateActiveSubScene(
          win.id,
          (sc) => { sc.effects[key] = v; },
          { recordHistory: isSelect }
        );
      });
    };
    bindChk('#fx-fog-on', 'fogEnabled');
    bindVal('#fx-fog-color', 'fogColor', null, false);
    bindVal('#fx-fog-near', 'fogNear', (v) => String(v));
    bindVal('#fx-fog-far', 'fogFar', (v) => String(v));
    bindChk('#fx-bloom-on', 'bloomEnabled');
    bindVal('#fx-bloom-str', 'bloomStrength', (v) => `${Math.round(v * 100)}%`);
    bindChk('#fx-vig-on', 'vignetteEnabled');
    bindVal('#fx-vig-str', 'vignetteStrength', (v) => `${Math.round(v * 100)}%`);
    bindVal('#fx-part-type', 'particlesType', null, false);
    bindVal('#fx-part-dens', 'particlesDensity', (v) => `${Math.round(v * 100)}%`);
    bindVal('#fx-color-filter', 'colorFilter', null, false);
  }

  // ---------------------------------------------------------------------------
  // 5. BOTTOM SFM TIMELINE DOCK
  // ---------------------------------------------------------------------------
  function renderTimelineDock(state, win, sub) {
    if (!timelineDockEl) return;
    const tl = sub.timeline;
    const fps = Number(tl.fps || 24);
    const dur = Math.max(10, Number(tl.durationFrames || 120));
    const curF = Math.max(0, Math.min(dur, Math.round(tl.currentFrame || 0)));
    const pct = (curF / dur) * 100;
    const playing = state.animPlaying;

    // Build tracks list
    const tracks = [];
    for (const a of sub.actors || []) {
      tracks.push({
        key: `actor:${a.id}:transform`,
        label: `📦 ${a.name}`,
        kind: 'actor',
        id: a.id,
        color: '#38bdf8'
      });
      if (a.hasBones) {
        tracks.push({
          key: `actor:${a.id}:pose`,
          label: `🦴 ${a.name} (Pose)`,
          kind: 'actor',
          id: a.id,
          color: '#f59e0b'
        });
      }
      if ((a.meshCatalog?.morphs?.length || 0) > 0 || (tl.keyframes?.[`actor:${a.id}:morph`]?.length || 0) > 0) {
        tracks.push({
          key: `actor:${a.id}:morph`,
          label: `🎭 ${a.name} (Mimik)`,
          kind: 'actor',
          id: a.id,
          color: '#f472b6'
        });
      }
    }
    for (const c of sub.cameras || []) {
      tracks.push({
        key: `camera:${c.id}`,
        label: `${c.captureMode === 'photo' ? '📷' : '🎥'} ${c.name}`,
        kind: 'camera',
        id: c.id,
        color: c.color || '#e5a93c'
      });
    }
    for (const l of sub.lights || []) {
      tracks.push({
        key: `light:${l.id}`,
        label: `💡 ${l.name}`,
        kind: 'light',
        id: l.id,
        color: '#a78bfa'
      });
    }
    if ((tl.keyframes?.globalLight?.length || 0) > 0) {
      tracks.push({
        key: 'globalLight',
        label: '☀ Gesamtlicht',
        kind: 'globalLight',
        id: 'globalLight',
        color: '#fde047'
      });
    }

    // Build ruler ticks (approx 10–12 labeled marks)
    const tickStep = Math.max(1, Math.round(dur / 10));
    const ticks = [];
    for (let f = 0; f <= dur; f += tickStep) {
      ticks.push({ f, pct: (f / dur) * 100 });
    }
    if (ticks[ticks.length - 1]?.f !== dur) {
      ticks.push({ f: dur, pct: 100 });
    }

    // Camera cuts segments
    const sortedCuts = [...(tl.cameraCuts || [])].sort((a, b) => a.frame - b.frame);
    const camById = new Map((sub.cameras || []).map((c) => [c.id, c]));
    const cutBlocksHtml = sortedCuts
      .map((cut, idx) => {
        const nextFrame = idx < sortedCuts.length - 1 ? sortedCuts[idx + 1].frame : dur;
        const leftPct = Math.max(0, Math.min(100, (cut.frame / dur) * 100));
        const widthPct = Math.max(2, ((nextFrame - cut.frame) / dur) * 100);
        const cam = camById.get(cut.cameraId);
        return `
          <div class="tl-cut-block" style="left:${leftPct}%;width:${widthPct}%;border-color:${cam?.color || '#e5a93c'};background:${cam?.color || '#e5a93c'}2b;" data-cut-jump="${cut.frame}" title="${escapeHtml(cam?.name || 'Kamera')} ab Frame ${cut.frame}">
            <span>${escapeHtml(cam?.name || 'Kamera')}</span>
            ${cut.frame > 0 ? `<button type="button" class="tl-cut-del" data-cut-del="${cut.frame}" title="Kamera-Schnitt entfernen">×</button>` : ''}
          </div>
        `;
      })
      .join('');

    const presetFps = [12, 24, 30, 60];
    const isCustomFps = !presetFps.includes(fps);

    timelineDockEl.innerHTML = `
      <div class="tl-header">
        <div class="tl-transport">
          <button type="button" class="tl-btn" id="tl-start" title="Zum Anfang (Frame 0)">⏮</button>
          <button type="button" class="tl-btn" id="tl-prev" title="1 Frame zurück (←)">◀</button>
          <button type="button" class="tl-btn tl-btn-play ${playing ? 'playing' : ''}" id="tl-play" title="Abspielen / Pause (Leertaste)">${playing ? '⏸' : '▶'}</button>
          <button type="button" class="tl-btn" id="tl-next" title="1 Frame vor (→)">▶</button>
          <button type="button" class="tl-btn" id="tl-end" title="Zum Ende">⏭</button>
          <button type="button" class="tl-btn ${tl.loop !== false ? 'active' : ''}" id="tl-loop" title="Endlosschleife">🔁</button>
          <span id="anim-tl-timecode" class="tl-timecode">${formatTimecode(curF, fps)} · F ${curF} / ${dur}</span>
        </div>

        <div class="tl-controls">
          <label class="tl-inline-field" title="Bilder pro Sekunde">
            <span>FPS</span>
            <select id="tl-fps-sel" class="tl-select">
              <option value="12" ${fps === 12 ? 'selected' : ''}>12</option>
              <option value="24" ${fps === 24 ? 'selected' : ''}>24</option>
              <option value="30" ${fps === 30 ? 'selected' : ''}>30</option>
              <option value="60" ${fps === 60 ? 'selected' : ''}>60</option>
              <option value="custom" ${isCustomFps ? 'selected' : ''}>Eigene</option>
            </select>
            ${isCustomFps ? `<input type="number" id="tl-fps-custom" class="tl-num" min="1" max="120" value="${fps}" />` : ''}
          </label>

          <label class="tl-inline-field" title="Clip-Länge in Frames">
            <span>Frames</span>
            <input type="number" id="tl-dur" class="tl-num" min="12" max="2400" step="12" value="${dur}" />
          </label>

          <label class="tl-inline-field" title="Bewegungs-Übergang zwischen Keyframes">
            <span>Kurve</span>
            <select id="tl-interp" class="tl-select">
              <option value="smooth" ${tl.interpolation === 'smooth' ? 'selected' : ''}>Weich</option>
              <option value="linear" ${tl.interpolation === 'linear' ? 'selected' : ''}>Linear</option>
              <option value="step" ${tl.interpolation === 'step' ? 'selected' : ''}>Stufe</option>
            </select>
          </label>

          <button type="button" id="tl-add-key" class="btn btn-compact btn-primary" title="Keyframe auf aktuellem Frame setzen (K)">◆ + Key</button>
          <button type="button" id="tl-add-cut" class="btn btn-compact" title="Kamera-Schnitt für ausgewählte/aktive Kamera setzen">✂ + Cam-Cut</button>
        </div>
      </div>

      <div class="tl-body">
        <div class="tl-track-labels">
          <div class="tl-ruler-corner">Spuren</div>
          <div class="tl-label-row tl-label-cuts">🎥 Kamera-Schnitte</div>
          ${tracks
            .map((tr) => {
              const sel = win.selectedKind === tr.kind && win.selectedId === tr.id;
              return `<div class="tl-label-row ${sel ? 'selected' : ''}" data-tl-sel-kind="${tr.kind}" data-tl-sel-id="${tr.id}">${escapeHtml(tr.label)}</div>`;
            })
            .join('')}
        </div>

        <div class="tl-lanes-wrap" id="tl-lanes-wrap">
          <div class="tl-ruler" id="tl-ruler">
            ${ticks.map((t) => `<span class="tl-tick" style="left:${t.pct}%;">${t.f}</span>`).join('')}
          </div>

          <div class="tl-lane tl-lane-cuts">
            ${cutBlocksHtml}
          </div>

          ${tracks
            .map((tr) => {
              const keys = tl.keyframes?.[tr.key] || [];
              return `
                <div class="tl-lane" data-lane-key="${escapeHtml(tr.key)}">
                  ${keys
                    .map((k) => {
                      const lp = Math.max(0, Math.min(100, (k.frame / dur) * 100));
                      const atPlayhead = k.frame === curF;
                      return `
                        <button type="button" class="tl-diamond ${atPlayhead ? 'at-cur' : ''}"
                          style="left:${lp}%;--kf-col:${tr.color};"
                          data-kf-track="${escapeHtml(tr.key)}"
                          data-kf-frame="${k.frame}"
                          title="Frame ${k.frame} · Klick: Springen · Rechtsklick / Alt+Klick: Löschen">
                        </button>
                      `;
                    })
                    .join('')}
                </div>
              `;
            })
            .join('')}

          <div id="anim-playhead-needle" class="tl-playhead-needle" style="left:${pct}%;">
            <div class="tl-playhead-head"></div>
          </div>
        </div>
      </div>
    `;

    // Wire transport buttons
    timelineDockEl.querySelector('#tl-start')?.addEventListener('click', () => getAnimViewport()?.seekToFrame(0));
    timelineDockEl.querySelector('#tl-end')?.addEventListener('click', () => getAnimViewport()?.seekToFrame(dur));
    timelineDockEl.querySelector('#tl-prev')?.addEventListener('click', () => getAnimViewport()?.stepFrame(-1));
    timelineDockEl.querySelector('#tl-next')?.addEventListener('click', () => getAnimViewport()?.stepFrame(1));
    timelineDockEl.querySelector('#tl-play')?.addEventListener('click', () => getAnimViewport()?.togglePlayback());
    timelineDockEl.querySelector('#tl-loop')?.addEventListener('click', () => {
      store.getState().updateActiveSubScene(
        win.id,
        (sc) => { sc.timeline.loop = sc.timeline.loop === false; },
        { recordHistory: true }
      );
    });

    // FPS / Duration / Interp
    timelineDockEl.querySelector('#tl-fps-sel')?.addEventListener('change', (e) => {
      const val = e.target.value;
      const nextFps = val === 'custom' ? (isCustomFps ? fps : 18) : Number(val);
      store.getState().updateActiveSubScene(
        win.id,
        (sc) => { sc.timeline.fps = Math.max(1, Math.min(120, nextFps)); },
        { recordHistory: true }
      );
    });
    timelineDockEl.querySelector('#tl-fps-custom')?.addEventListener('change', (e) => {
      const v = Math.max(1, Math.min(120, Math.round(Number(e.target.value) || 24)));
      store.getState().updateActiveSubScene(win.id, (sc) => { sc.timeline.fps = v; }, { recordHistory: true });
    });
    timelineDockEl.querySelector('#tl-dur')?.addEventListener('change', (e) => {
      const v = Math.max(12, Math.min(2400, Math.round(Number(e.target.value) || 120)));
      store.getState().updateActiveSubScene(
        win.id,
        (sc) => {
          sc.timeline.durationFrames = v;
          if (sc.timeline.currentFrame > v) sc.timeline.currentFrame = v;
        },
        { recordHistory: true }
      );
    });
    timelineDockEl.querySelector('#tl-interp')?.addEventListener('change', (e) => {
      store.getState().updateActiveSubScene(
        win.id,
        (sc) => { sc.timeline.interpolation = e.target.value; },
        { recordHistory: true }
      );
    });

    timelineDockEl.querySelector('#tl-add-key')?.addEventListener('click', () => {
      store.getState().recordSelectedKeyframe(win.id);
    });

    timelineDockEl.querySelector('#tl-add-cut')?.addEventListener('click', () => {
      const targetCamId =
        win.activeViewCameraId !== 'view'
          ? win.activeViewCameraId
          : win.selectedKind === 'camera' && win.selectedId
            ? win.selectedId
            : sub.cameras[0]?.id;
      if (targetCamId) {
        store.getState().addAnimCameraCut(win.id, curF, targetCamId);
      }
    });

    // Track labels select item
    timelineDockEl.querySelectorAll('[data-tl-sel-kind]').forEach((el) => {
      el.addEventListener('click', () => {
        store.getState().updateAnimWindow(win.id, {
          selectedKind: el.dataset.tlSelKind,
          selectedId: el.dataset.tlSelId
        });
      });
    });

    // Camera cuts jump / delete
    timelineDockEl.querySelectorAll('[data-cut-jump]').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('[data-cut-del]')) return;
        getAnimViewport()?.seekToFrame(Number(el.dataset.cutJump));
      });
    });
    timelineDockEl.querySelectorAll('[data-cut-del]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        store.getState().removeAnimCameraCut(win.id, Number(btn.dataset.cutDel));
      });
    });

    // Keyframe diamonds jump / delete
    timelineDockEl.querySelectorAll('.tl-diamond').forEach((btn) => {
      const tk = btn.dataset.kfTrack;
      const fr = Number(btn.dataset.kfFrame);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (e.altKey) {
          store.getState().deleteAnimKeyframe(win.id, tk, fr);
        } else {
          getAnimViewport()?.seekToFrame(fr);
        }
      });
      btn.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        store.getState().deleteAnimKeyframe(win.id, tk, fr);
      });
    });

    // Interactive Playhead Scrubbing on Ruler & Lanes
    const lanesWrap = timelineDockEl.querySelector('#tl-lanes-wrap');
    const rulerEl = timelineDockEl.querySelector('#tl-ruler');
    const scrubAtClientX = (clientX) => {
      const rect = lanesWrap.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const f = Math.round(ratio * dur);
      getAnimViewport()?.seekToFrame(f);
    };

    if (rulerEl && lanesWrap) {
      rulerEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        if (store.getState().animPlaying) store.getState().setAnimPlaying(false);
        scrubAtClientX(e.clientX);
        const onMove = (me) => scrubAtClientX(me.clientX);
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 6. ANIMATION MODALS (Bring Model Objects + Render Clip Dialog)
  // ---------------------------------------------------------------------------
  function renderAnimModal(state, win, sub) {
    if (!state.activeModal || !state.activeModal.startsWith('anim-')) return;
    modalBackdropEl.classList.remove('hidden');

    if (state.activeModal === 'anim-add-model') {
      const modelWins = state.windows.filter((w) => w.kind === 'model');
      const allEntries = [];
      for (const mw of modelWins) {
        const objs = mw.id === state.activeWindowId ? state.objects : mw.objects || [];
        for (const o of objs) {
          allEntries.push({ winTitle: mw.title, obj: o });
        }
      }

      modalDialogEl.innerHTML = `
        <div class="modal-header">
          <h2 class="modal-title">Objekte aus Model-Szene in Animation holen</h2>
          <button type="button" id="modal-close" class="btn btn-icon-only">✕</button>
        </div>
        ${
          allEntries.length === 0
            ? `<p style="font-size:12.5px;color:var(--text-muted);margin:8px 0;">Keine Objekte in deinen Model-Fenstern gefunden.</p>`
            : `
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
            <span style="font-size:12px;color:var(--text-muted);">${allEntries.length} Objekt${allEntries.length === 1 ? '' : 'e'} verfügbar</span>
            <button type="button" id="anim-import-all-models" class="btn btn-primary btn-compact">Alle in Unterszene übernehmen</button>
          </div>
          <div class="anim-modal-list">
            ${allEntries
              .map(
                (item, idx) => `
              <div class="anim-modal-item">
                <div>
                  <strong>${escapeHtml(item.obj.name)}</strong>
                  <span class="anim-modal-sub">${escapeHtml(item.winTitle)}</span>
                </div>
                <button type="button" class="btn btn-teal btn-compact" data-pick-model-idx="${idx}">+ Hinzufügen</button>
              </div>
            `
              )
              .join('')}
          </div>
        `
        }
      `;

      modalDialogEl.querySelector('#modal-close')?.addEventListener('click', () => store.getState().setActiveModal(null));
      modalDialogEl.querySelectorAll('[data-pick-model-idx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const item = allEntries[Number(btn.dataset.pickModelIdx)];
          if (item) store.getState().addModelObjectToAnim(win.id, item.obj);
          store.getState().setActiveModal(null);
        });
      });
      modalDialogEl.querySelector('#anim-import-all-models')?.addEventListener('click', () => {
        for (const item of allEntries) {
          store.getState().addModelObjectToAnim(win.id, item.obj);
        }
        store.getState().setActiveModal(null);
      });
      return;
    }

    if (state.activeModal === 'anim-render-clip') {
      const fps = Math.max(1, Math.min(120, Math.round(Number(sub.timeline.fps) || 24)));
      const dur = Math.max(1, Math.round(Number(sub.timeline.durationFrames) || 120));
      const initFrames = dur + 1;
      const initSec = (initFrames / fps).toFixed(2);

      modalDialogEl.innerHTML = `
        <div class="modal-header">
          <h2 class="modal-title">🎬 Clip rendern</h2>
          <button type="button" id="modal-close" class="btn btn-icon-only">✕</button>
        </div>

        <div class="inspector-section">
          <div class="control-row">
            <span class="control-label">Clip-Name</span>
            <input type="text" id="rc-name" class="text-input" style="flex:1;" value="${escapeHtml(sub.title || 'AAPimation_Clip')}" />
          </div>

          <div class="control-row">
            <span class="control-label">Ausgabe-Format</span>
            <select id="rc-format" class="select-input" style="flex:1;">
              <option value="mp4" selected>MP4 — H.264 Video (.mp4, flüssig &amp; universell)</option>
              <option value="mov">MOV — QuickTime Video (.mov, Schnitt &amp; Studio)</option>
              <option value="png_zip">PNG-Sequenz (.zip, verlustfreie Einzelbilder)</option>
            </select>
          </div>

          <div class="control-row">
            <span class="control-label">Kamera</span>
            <select id="rc-cam" class="select-input" style="flex:1;">
              <option value="timeline">Timeline Kamera-Schnitte (Standard)</option>
              ${(sub.cameras || []).map((c) => `<option value="${c.id}">Nur ${escapeHtml(c.name)}</option>`).join('')}
            </select>
          </div>

          <div class="control-row">
            <span class="control-label">Frame-Bereich</span>
            <div class="rc-range-row">
              <span class="rc-range-lbl">Von</span>
              <input type="number" id="rc-start-frame" class="num-input rc-frame-inp" min="0" max="${dur}" step="1" value="0" />
              <span class="rc-range-lbl">bis</span>
              <input type="number" id="rc-end-frame" class="num-input rc-frame-inp" min="0" max="${dur}" step="1" value="${dur}" />
              <button type="button" id="rc-range-reset" class="btn btn-compact" title="Auf komplette Timeline (0 bis ${dur}) zurücksetzen">↺ Gesamtlänge</button>
            </div>
          </div>

          <div class="control-row">
            <span class="control-label">Auflösung</span>
            <select id="rc-res" class="select-input" style="flex:1;">
              <optgroup label="Querformat (16:9)">
                <option value="854x480">854 × 480 (480p Vorschau)</option>
                <option value="1280x720">1280 × 720 (HD 720p)</option>
                <option value="1920x1080" selected>1920 × 1080 (Full-HD 1080p)</option>
                <option value="3840x2160">3840 × 2160 (4K UHD)</option>
              </optgroup>
              <optgroup label="Hochformat (9:16 — Shorts / Reels)">
                <option value="720x1280">720 × 1280 (HD Hochformat)</option>
                <option value="1080x1920">1080 × 1920 (Full-HD Hochformat)</option>
                <option value="2160x3840">2160 × 3840 (4K Hochformat)</option>
              </optgroup>
              <optgroup label="Quadrat (1:1)">
                <option value="1080x1080">1080 × 1080 (Quadrat Full-HD)</option>
              </optgroup>
            </select>
          </div>

          <div class="control-row">
            <span class="control-label">Bildrate (FPS)</span>
            <div style="display:flex;gap:6px;flex:1;">
              <select id="rc-fps-sel" class="select-input" style="flex:1;">
                <option value="12" ${fps === 12 ? 'selected' : ''}>12 FPS (Anime-Stil)</option>
                <option value="24" ${fps === 24 ? 'selected' : ''}>24 FPS (Kino-Standard)</option>
                <option value="30" ${fps === 30 ? 'selected' : ''}>30 FPS (Flüssig)</option>
                <option value="60" ${fps === 60 ? 'selected' : ''}>60 FPS (Ultra-Flüssig)</option>
                <option value="custom" ${![12, 24, 30, 60].includes(fps) ? 'selected' : ''}>Eigene FPS</option>
              </select>
              <input type="number" id="rc-fps-num" class="num-input" style="width:68px;" min="1" max="120" value="${fps}" />
            </div>
          </div>

          <div class="control-row" id="rc-quality-row">
            <span class="control-label">Qualität</span>
            <select id="rc-quality" class="select-input" style="flex:1;">
              <option value="standard">Standard (kompakt &amp; schnell)</option>
              <option value="high" selected>Hoch (Empfohlen — scharf &amp; flüssig)</option>
              <option value="cinema">Kino / Maximal (minimale Kompression)</option>
            </select>
          </div>

          <div id="rc-summary-bar" class="rc-summary-bar">
            <span><strong>${initFrames}</strong> Frames (F0 – F${dur})</span>
            <span>·</span>
            <span><strong>${initSec} Sek.</strong> bei ${fps} FPS</span>
            <span>·</span>
            <span>Konstante Bildrate</span>
          </div>
        </div>

        <div id="rc-progress-wrap" class="rc-progress-wrap hidden">
          <div id="rc-progress-label" class="rc-progress-label">Vorbereitung...</div>
          <div class="rc-progress-track"><div id="rc-progress-bar" class="rc-progress-bar" style="width:0%;"></div></div>
        </div>

        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
          <button type="button" id="rc-cancel" class="btn">Abbrechen</button>
          <button type="button" id="rc-start" class="btn btn-primary">🎬 Rendern starten</button>
        </div>
      `;

      const fmtSel = modalDialogEl.querySelector('#rc-format');
      const qualRow = modalDialogEl.querySelector('#rc-quality-row');
      const fpsSel = modalDialogEl.querySelector('#rc-fps-sel');
      const fpsNum = modalDialogEl.querySelector('#rc-fps-num');
      const startInp = modalDialogEl.querySelector('#rc-start-frame');
      const endInp = modalDialogEl.querySelector('#rc-end-frame');
      const summaryEl = modalDialogEl.querySelector('#rc-summary-bar');

      const updateSummary = () => {
        const sF = Math.max(0, Math.min(dur, Math.round(Number(startInp?.value) || 0)));
        const eF = Math.max(sF, Math.min(dur, Math.round(Number(endInp?.value) || 0)));
        const curFps = Math.max(1, Math.min(120, Math.round(Number(fpsNum?.value) || 24)));
        const count = eF - sF + 1;
        const secStr = (count / curFps).toFixed(2);
        const isPng = fmtSel?.value === 'png_zip';
        if (qualRow) qualRow.style.display = isPng ? 'none' : '';
        if (summaryEl) {
          summaryEl.innerHTML = `
            <span><strong>${count}</strong> Frame${count === 1 ? '' : 's'} (F${sF} – F${eF})</span>
            <span>·</span>
            <span><strong>${secStr} Sek.</strong> bei ${curFps} FPS</span>
            <span>·</span>
            <span>${isPng ? 'Verlustfreie PNGs' : 'Konstante Bildrate'}</span>
          `;
        }
      };

      fmtSel?.addEventListener('change', updateSummary);
      fpsSel?.addEventListener('change', () => {
        if (fpsSel.value !== 'custom') fpsNum.value = fpsSel.value;
        updateSummary();
      });
      fpsNum?.addEventListener('input', () => {
        const v = Number(fpsNum.value);
        fpsSel.value = [12, 24, 30, 60].includes(v) ? String(v) : 'custom';
        updateSummary();
      });
      startInp?.addEventListener('input', updateSummary);
      endInp?.addEventListener('input', updateSummary);
      startInp?.addEventListener('change', () => {
        const sF = Math.max(0, Math.min(dur, Math.round(Number(startInp.value) || 0)));
        startInp.value = String(sF);
        if (Number(endInp.value) < sF) endInp.value = String(sF);
        updateSummary();
      });
      endInp?.addEventListener('change', () => {
        const sF = Math.max(0, Math.min(dur, Math.round(Number(startInp.value) || 0)));
        const eF = Math.max(sF, Math.min(dur, Math.round(Number(endInp.value) || 0)));
        endInp.value = String(eF);
        updateSummary();
      });
      modalDialogEl.querySelector('#rc-range-reset')?.addEventListener('click', () => {
        if (startInp) startInp.value = '0';
        if (endInp) endInp.value = String(dur);
        updateSummary();
      });

      const closeOrAbort = () => {
        if (isRenderingClip && renderAbortCtrl) {
          renderAbortCtrl.abort();
        } else {
          store.getState().setActiveModal(null);
        }
      };

      modalDialogEl.querySelector('#modal-close')?.addEventListener('click', closeOrAbort);
      modalDialogEl.querySelector('#rc-cancel')?.addEventListener('click', closeOrAbort);

      modalDialogEl.querySelector('#rc-start')?.addEventListener('click', async () => {
        if (isRenderingClip) return;
        const vp = getAnimViewport();
        if (!vp) return;
        const curState = store.getState();
        const curWin = curState.getActiveWindow();
        const curSub = curState.getActiveSubScene(curWin);
        if (!curSub) return;

        if (curState.animPlaying) curState.setAnimPlaying(false);

        const format = fmtSel.value;
        const [wStr, hStr] = modalDialogEl.querySelector('#rc-res').value.split('x');
        const renderFps = Math.max(1, Math.min(120, Math.round(Number(fpsNum.value) || 24)));
        const cameraSource = modalDialogEl.querySelector('#rc-cam').value;
        const quality = modalDialogEl.querySelector('#rc-quality')?.value || 'high';
        const clipName = modalDialogEl.querySelector('#rc-name').value.trim() || curSub.title;
        const startFrame = Math.max(0, Math.min(dur, Math.round(Number(startInp?.value) || 0)));
        const endFrame = Math.max(startFrame, Math.min(dur, Math.round(Number(endInp?.value) || dur)));

        const progWrap = modalDialogEl.querySelector('#rc-progress-wrap');
        const progLabel = modalDialogEl.querySelector('#rc-progress-label');
        const progBar = modalDialogEl.querySelector('#rc-progress-bar');
        const startBtn = modalDialogEl.querySelector('#rc-start');

        progWrap.classList.remove('hidden');
        startBtn.disabled = true;
        isRenderingClip = true;
        renderAbortCtrl = new AbortController();

        try {
          const res = await renderAnimationClip(
            vp,
            curSub,
            {
              format,
              fps: renderFps,
              width: Number(wStr) || 1920,
              height: Number(hStr) || 1080,
              quality,
              startFrame,
              endFrame,
              cameraSource,
              clipName,
              fileSettings: curState.fileSettings,
              signal: renderAbortCtrl.signal
            },
            (done, total, msg) => {
              const p = Math.round((done / Math.max(1, total)) * 100);
              if (progLabel) progLabel.textContent = `${msg} (${p}%)`;
              if (progBar) progBar.style.width = `${p}%`;
            }
          );

          if (res.cancelled) {
            store.getState().showToast('Rendern abgebrochen', 'info');
          } else {
            const sizeMb = res.bytes ? `, ${(res.bytes / (1024 * 1024)).toFixed(2)} MB` : '';
            store.getState().showToast(
              `Clip gerendert: ${res.location} (${res.frameCount} Frames, ${res.fps} FPS${sizeMb})`,
              'success'
            );
            store.getState().setActiveModal(null);
          }
        } catch (err) {
          store.getState().showToast(`Render-Fehler: ${err.message}`, 'error');
        } finally {
          isRenderingClip = false;
          renderAbortCtrl = null;
          if (startBtn) startBtn.disabled = false;
        }
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 7. STORE SUBSCRIPTION & SMART DIFF RENDERING
  // ---------------------------------------------------------------------------
  let prevHudSig = '';
  let prevLeftSig = '';
  let prevOutSig = '';
  let prevInspSig = '';
  let prevTlSig = '';
  let prevModalSig = '';

  function sync(state) {
    const { win, sub } = getActiveContext(state);
    if (!win || !sub) {
      prevHudSig = '';
      prevLeftSig = '';
      prevOutSig = '';
      prevInspSig = '';
      prevTlSig = '';
      prevModalSig = '';
      return;
    }

    const hudSig = JSON.stringify({
      wid: win.id,
      subId: sub.id,
      editingSubSceneId,
      subs: win.subScenes.map((s) => [s.id, s.title]),
      activeCam: win.activeViewCameraId,
      selCam: win.selectedKind === 'camera' ? win.selectedId : null,
      cams: sub.cameras.map((c) => [c.id, c.name, c.color, c.captureMode || 'video'])
    });
    if (hudSig !== prevHudSig) {
      prevHudSig = hudSig;
      renderHudTop(state, win, sub);
    }

    const leftSig = JSON.stringify({
      wid: win.id,
      toolMode: win.toolMode,
      gizmoMode: win.gizmoMode,
      autoKey: win.autoKey,
      showBones: win.showBones,
      showGrid: win.showGrid,
      rightTab: win.rightTab,
      pastLen: win.past?.length || 0,
      futureLen: win.future?.length || 0
    });
    if (leftSig !== prevLeftSig) {
      prevLeftSig = leftSig;
      renderLeftToolbar(state, win);
    }

    const outSig = JSON.stringify({
      wid: win.id,
      subId: sub.id,
      selKind: win.selectedKind,
      selId: win.selectedId,
      activeCam: win.activeViewCameraId,
      actors: sub.actors.map((a) => [a.id, a.name, a.visible, a.hasBones, a.boneInfos?.length || 0]),
      cams: sub.cameras.map((c) => [c.id, c.name, c.isMain, c.color, c.captureMode || 'video']),
      lights: sub.lights.map((l) => [l.id, l.name, l.enabled, l.color])
    });
    if (outSig !== prevOutSig) {
      prevOutSig = outSig;
      renderOutliner(state, win, sub);
    }

    // Bugfix: never let a clicked tab/button inside inspectorEl block tab or mode re-renders!
    // Only pause re-rendering while the user is actively typing/dragging inside an input field on the SAME tab.
    const activeEl = document.activeElement;
    const isEditingFieldInsideInsp =
      Boolean(activeEl) &&
      inspectorEl.contains(activeEl) &&
      (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA') &&
      activeEl.type !== 'checkbox' &&
      activeEl.type !== 'button';

    const selActor = win.selectedKind === 'actor' ? sub.actors.find((a) => a.id === win.selectedId) : null;
    const selCam = win.selectedKind === 'camera' ? sub.cameras.find((c) => c.id === win.selectedId) : null;
    const selLight = win.selectedKind === 'light' ? sub.lights.find((l) => l.id === win.selectedId) : null;
    const inspSig = JSON.stringify({
      wid: win.id,
      subId: sub.id,
      rightTab: win.rightTab,
      toolMode: win.toolMode,
      selKind: win.selectedKind,
      selId: win.selectedId,
      selBone: win.selectedBoneName,
      activeCam: win.activeViewCameraId,
      camMode: selCam?.captureMode || 'video',
      camVals: selCam ? [selCam.position, selCam.target, selCam.fov, selCam.roll] : null,
      camPhotoStruct: selCam?.photo
        ? [selCam.photo.aspectRatio, selCam.photo.resTier, selCam.photo.width, selCam.photo.height, selCam.photo.format]
        : null,
      lightVals: selLight ? [selLight.position, selLight.intensity, selLight.color] : null,
      glEnabled: sub.globalLight?.enabled !== false,
      glKeys: (sub.timeline?.keyframes?.globalLight || []).length,
      sbMode: sub.skybox?.mode,
      sbPreset: sub.skybox?.presetId,
      sbImg: sub.skybox?.imageName,
      fxFog: sub.effects?.fogEnabled,
      fxBloom: sub.effects?.bloomEnabled,
      fxVig: sub.effects?.vignetteEnabled,
      fxPart: sub.effects?.particlesType,
      fxCol: sub.effects?.colorFilter,
      actorPoseCount: selActor ? Object.keys(selActor.bonePose || {}).length : 0,
      actorPos: selActor ? selActor.position : null,
      actorRot: selActor ? selActor.rotation : null,
      actorScale: selActor ? selActor.scale : null,
      actorMeshPartsLen: selActor?.meshCatalog?.parts?.length || 0,
      actorMeshMorphsLen: selActor?.meshCatalog?.morphs?.length || 0,
      actorMorphWeights: selActor?.morphWeights || null,
      actorHiddenParts: selActor?.hiddenMeshParts || null,
      actorMorphKeys: selActor ? (sub.timeline?.keyframes?.[`actor:${selActor.id}:morph`] || []).length : 0,
      liveEdits: sub.timeline?.liveEdits || null,
      activeMeshPresetId,
      curFrame: Math.round(sub.timeline.currentFrame || 0),
      pastLen: win.past?.length || 0,
      futureLen: win.future?.length || 0
    });
    const tabChanged = prevInspSig && !prevInspSig.includes(`"rightTab":"${win.rightTab}"`);
    if (inspSig !== prevInspSig && (!isEditingFieldInsideInsp || tabChanged)) {
      prevInspSig = inspSig;
      renderInspector(state, win, sub);
    }

    const tlSig = JSON.stringify({
      wid: win.id,
      subId: sub.id,
      playing: state.animPlaying,
      fps: sub.timeline.fps,
      dur: sub.timeline.durationFrames,
      curF: Math.round(sub.timeline.currentFrame || 0),
      loop: sub.timeline.loop,
      interp: sub.timeline.interpolation,
      cuts: sub.timeline.cameraCuts,
      selKind: win.selectedKind,
      selId: win.selectedId,
      kfSig: Object.entries(sub.timeline.keyframes || {}).map(([k, arr]) => [k, arr.map((x) => x.frame)]),
      actors: sub.actors.map((a) => [a.id, a.name, a.hasBones, a.meshCatalog?.morphs?.length || 0]),
      cams: sub.cameras.map((c) => [c.id, c.name, c.color]),
      lights: sub.lights.map((l) => [l.id, l.name])
    });
    if (tlSig !== prevTlSig) {
      prevTlSig = tlSig;
      renderTimelineDock(state, win, sub);
    }

    const modalSig = `${state.activeModal || ''}|${win.id}|${sub.id}`;
    if (modalSig !== prevModalSig) {
      prevModalSig = modalSig;
      if (state.activeModal?.startsWith('anim-')) {
        renderAnimModal(state, win, sub);
      }
    }
  }

  sync(store.getState());
  const unsub = store.subscribe(sync);
  return {
    unsubscribe: unsub,
    updatePlayheadVisual
  };
}
