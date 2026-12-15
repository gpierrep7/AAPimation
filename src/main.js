import { store } from './store.js';
import { Viewport3D } from './viewport/Viewport3D.js';
import { PaintViewport3D } from './viewport/PaintViewport3D.js';
import { initTopBar } from './ui/TopBar.js';
import { initWindowTabBar } from './ui/WindowTabBar.js';
import { initLeftToolbar } from './ui/LeftToolbar.js';
import { initRightSidebar } from './ui/RightSidebar.js';
import { initPaintUI } from './ui/PaintUI.js';
import { importModelFile } from './import/modelImporter.js';
import { exportToGLB } from './export/glbExporter.js';

function applyThemeToDOM(theme) {
  const root = document.documentElement.style;
  root.setProperty('--grad-start', theme.gradStart);
  root.setProperty('--grad-mid', theme.gradMid);
  root.setProperty('--grad-end', theme.gradEnd);
  root.setProperty('--grad-angle', `${theme.gradAngle}deg`);
  root.setProperty('--viewport-bg', theme.viewportBg);
}

function boot() {
  applyThemeToDOM(store.getState().theme);

  const viewportContainer = document.getElementById('viewport-container');
  const paintViewportContainer = document.getElementById('paint-viewport-container');
  const topbarEl = document.getElementById('topbar');
  const windowTabBarEl = document.getElementById('window-tab-bar');
  const leftToolbarEl = document.getElementById('left-toolbar');
  const outlinerEl = document.getElementById('outliner-panel');
  const inspectorEl = document.getElementById('inspector-panel');
  const modalBackdropEl = document.getElementById('modal-backdrop');
  const modalDialogEl = document.getElementById('modal-dialog');
  const fileInputEl = document.getElementById('project-file-input');
  const modelFileInputEl = document.getElementById('model-file-input');
  const modalOpBanner = document.getElementById('modal-op-banner');
  const statsEl = document.getElementById('viewport-stats');
  const toastContainer = document.getElementById('toast-container');

  const modelHudTop = document.getElementById('model-hud-top');
  const modelHudBottom = document.getElementById('model-hud-bottom');
  const paintHudTop = document.getElementById('paint-hud-top');
  const paintHudBottom = document.getElementById('paint-hud-bottom');

  const modelViewport = new Viewport3D(viewportContainer);
  const paintViewport = new PaintViewport3D(paintViewportContainer);

  let pendingImportDest = 'model'; // 'model' | 'paint'
  function triggerModelImport(dest = 'model') {
    pendingImportDest = dest;
    modelFileInputEl.value = '';
    modelFileInputEl.click();
  }

  modelFileInputEl.addEventListener('change', async () => {
    const file = modelFileInputEl.files?.[0];
    if (!file) return;
    try {
      store.getState().showToast(`Importiere ${file.name}...`, 'info');
      const assetInfo = await importModelFile(file);
      if (pendingImportDest === 'paint') {
        store.getState().openImportedInPaintMode(assetInfo);
      } else {
        store.getState().addImportedObject(assetInfo);
      }
    } catch (err) {
      store.getState().showToast(`Import-Fehler: ${err.message}`, 'error');
    }
  });

  async function handleExportSingleObject(obj) {
    try {
      const safe = (obj.name || 'Objekt').replace(/[^\w\-äöüÄÖÜß]/g, '_');
      const res = await exportToGLB([obj], `${safe}.glb`);
      store.getState().showToast(`Exportiert: ${res.filename} (${Math.round(res.bytes / 1024)} KB)`, 'success');
    } catch (err) {
      store.getState().showToast(`Export-Fehler: ${err.message}`, 'error');
    }
  }

  initTopBar(topbarEl, modalBackdropEl, modalDialogEl, fileInputEl, triggerModelImport);
  initWindowTabBar(windowTabBarEl);
  initLeftToolbar(leftToolbarEl, triggerModelImport);
  initRightSidebar(outlinerEl, inspectorEl);
  initPaintUI(leftToolbarEl, outlinerEl, inspectorEl, paintViewport, handleExportSingleObject);

  // Camera view pills (Model)
  document.querySelectorAll('#camera-view-pills [data-view]').forEach((btn) => {
    btn.addEventListener('click', () => modelViewport.setCameraView(btn.dataset.view));
  });

  // Camera side pills (Paint)
  document.querySelectorAll('#paint-camera-pills [data-pview]').forEach((btn) => {
    btn.addEventListener('click', () => paintViewport.setCameraSide(btn.dataset.pview));
  });

  let lastThemeJson = '';
  let lastToastId = null;
  let toastTimer = null;
  let lastWinKind = '';

  function syncWorkspaceMode(state) {
    const activeWin = state.getActiveWindow();
    const kind = activeWin?.kind || 'model';
    if (kind !== lastWinKind) {
      lastWinKind = kind;
      if (kind === 'paint') {
        viewportContainer.classList.add('hidden');
        modelHudTop.classList.add('hidden');
        modelHudBottom.classList.add('hidden');
        paintViewportContainer.classList.remove('hidden');
        paintHudTop.classList.remove('hidden');
        paintHudBottom.classList.remove('hidden');
        modelViewport.setActive(false);
        paintViewport.setActive(true);
      } else {
        paintViewportContainer.classList.add('hidden');
        paintHudTop.classList.add('hidden');
        paintHudBottom.classList.add('hidden');
        viewportContainer.classList.remove('hidden');
        modelHudTop.classList.remove('hidden');
        modelHudBottom.classList.remove('hidden');
        paintViewport.setActive(false);
        modelViewport.setActive(true);
      }
    }
  }

  syncWorkspaceMode(store.getState());

  store.subscribe((state) => {
    syncWorkspaceMode(state);

    const themeJson = JSON.stringify(state.theme);
    if (themeJson !== lastThemeJson) {
      lastThemeJson = themeJson;
      applyThemeToDOM(state.theme);
    }

    if (state.modalOp) {
      const modeNames = { translate: 'Bewegen (G)', rotate: 'Drehen (R)', scale: 'Skalieren (S)' };
      const axisText = state.modalOp.axis ? ` · Achse: ${state.modalOp.axis.toUpperCase()}` : ' · X/Y/Z für Achse';
      modalOpBanner.textContent = `${modeNames[state.modalOp.mode]}${axisText} · LMT/Enter = OK · RMT/Esc = Abbruch`;
      modalOpBanner.classList.remove('hidden');
    } else {
      modalOpBanner.classList.add('hidden');
    }

    if (statsEl) {
      statsEl.textContent = `${state.fps} FPS · ${state.triCount.toLocaleString('de-DE')} Tris`;
    }

    if (state.toast && state.toast.id !== lastToastId) {
      lastToastId = state.toast.id;
      toastContainer.innerHTML = `<div class="toast ${state.toast.kind}">${state.toast.message}</div>`;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        toastContainer.innerHTML = '';
        store.getState().clearToast();
      }, 2800);
    }
  });
}

boot();
