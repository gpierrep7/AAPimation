import { store } from './store.js';
import { Viewport3D } from './viewport/Viewport3D.js';
import { PaintViewport3D } from './viewport/PaintViewport3D.js';
import { initTopBar } from './ui/TopBar.js';
import { initWindowTabBar } from './ui/WindowTabBar.js';
import { initLeftToolbar } from './ui/LeftToolbar.js';
import { initRightSidebar } from './ui/RightSidebar.js';
import { initPaintUI } from './ui/PaintUI.js';
import { initCollapsibleSections } from './ui/collapsibleSections.js';
import { importModelFile } from './import/modelImporter.js';
import { exportSceneObjects } from './export/modelExporter.js';
import { restoreSavedDirectoryNames } from './export/fileIO.js';
import { loadStickerFileToDataUrl } from './paint/presetStickers.js';

function loadTextureImageFileToDataUrl(file, maxSize = 2048) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const w = img.naturalWidth || img.width || 512;
        const h = img.naturalHeight || img.height || 512;
        const scale = Math.min(1, maxSize / Math.max(w, h));
        const cw = Math.max(1, Math.round(w * scale));
        const ch = Math.max(1, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, cw, ch);
        resolve({
          name: (file.name || 'Textur').replace(/\.[^.]+$/, ''),
          dataUrl: canvas.toDataURL('image/png')
        });
      };
      img.onerror = () => reject(new Error('Bilddatei konnte nicht dekodiert werden'));
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error('Datei konnte nicht gelesen werden'));
    reader.readAsDataURL(file);
  });
}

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
  restoreSavedDirectoryNames().then((dirs) => {
    const cur = store.getState().fileSettings || {};
    if (
      dirs.saveDirName !== cur.saveDirName ||
      dirs.exportDirName !== cur.exportDirName ||
      dirs.photoDirName !== cur.photoDirName
    ) {
      store.getState().setFileSettings({
        saveDirName: dirs.saveDirName || '',
        exportDirName: dirs.exportDirName || '',
        photoDirName: dirs.photoDirName || ''
      });
    }
  });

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
  const stickerFileInputEl = document.getElementById('sticker-file-input');
  const textureFileInputEl = document.getElementById('texture-file-input');
  const modalOpBanner = document.getElementById('modal-op-banner');
  const toolModeBanner = document.getElementById('tool-mode-banner');
  const paintToolBanner = document.getElementById('paint-tool-banner');
  const statsEl = document.getElementById('viewport-stats');
  const toastContainer = document.getElementById('toast-container');

  const modelHudTop = document.getElementById('model-hud-top');
  const modelHudBottom = document.getElementById('model-hud-bottom');
  const paintHudTop = document.getElementById('paint-hud-top');
  const paintHudBottom = document.getElementById('paint-hud-bottom');

  const animStageEl = document.getElementById('anim-workspace-stage');
  const animViewportContainer = document.getElementById('anim-viewport-container');
  const animHudTop = document.getElementById('anim-hud-top');
  const animTimelineDock = document.getElementById('anim-timeline-dock');
  const animRigFileInputEl = document.getElementById('anim-rig-file-input');
  const animSkyboxFileInputEl = document.getElementById('anim-skybox-file-input');

  const modelViewport = new Viewport3D(viewportContainer);
  const paintViewport = new PaintViewport3D(paintViewportContainer);

  // Lazy Animation Studio state (remains null until user opens an Animation window!)
  let animViewport = null;
  let animUIHandle = null;
  let animLoadingPromise = null;

  function triggerAnimRigImport() {
    if (!animRigFileInputEl) return;
    animRigFileInputEl.value = '';
    animRigFileInputEl.click();
  }

  function triggerAnimSkyboxImport() {
    if (!animSkyboxFileInputEl) return;
    animSkyboxFileInputEl.value = '';
    animSkyboxFileInputEl.click();
  }

  async function ensureAnimStudioReady() {
    if (animViewport && animUIHandle) return;
    if (animLoadingPromise) {
      await animLoadingPromise;
      return;
    }
    animLoadingPromise = (async () => {
      const [{ AnimViewport3D }, { initAnimUI }] = await Promise.all([
        import('./anim/AnimViewport3D.js'),
        import('./anim/AnimUI.js')
      ]);

      // Guard in case user closed the animation tab while loading
      const curState = store.getState();
      if (!curState.windows.some((w) => w.kind === 'animation')) return;

      if (!animUIHandle) {
        animUIHandle = initAnimUI(
          {
            leftToolbarEl,
            outlinerEl,
            inspectorEl,
            hudTopEl: animHudTop,
            timelineDockEl: animTimelineDock,
            modalBackdropEl,
            modalDialogEl
          },
          {
            getAnimViewport: () => animViewport,
            onTriggerRiggedImport: triggerAnimRigImport,
            onTriggerSkyboxImport: triggerAnimSkyboxImport
          }
        );
      }

      if (!animViewport) {
        animViewport = new AnimViewport3D(animViewportContainer, {
          onPlaybackTick: (frame, fps, dur) => {
            animUIHandle?.updatePlayheadVisual(frame, fps, dur);
          }
        });
      }
    })();

    try {
      await animLoadingPromise;
    } finally {
      animLoadingPromise = null;
    }
  }

  function disposeAnimStudioIfUnused(state) {
    const hasAnyAnimWin = state.windows.some((w) => w.kind === 'animation');
    if (!hasAnyAnimWin) {
      if (animViewport) {
        animViewport.dispose();
        animViewport = null;
      }
      if (animUIHandle) {
        animUIHandle.unsubscribe();
        animUIHandle = null;
      }
    }
  }

  animRigFileInputEl?.addEventListener('change', async () => {
    const file = animRigFileInputEl.files?.[0];
    if (!file) return;
    const s = store.getState();
    const win = s.getActiveWindow();
    if (!win || win.kind !== 'animation') return;
    try {
      s.showToast(`Lade 3D-Figur / Rig „${file.name}“...`, 'info');
      const { loadRiggedActorFile } = await import('./anim/riggedLoader.js');
      const rigInfo = await loadRiggedActorFile(file);
      store.getState().addRiggedActorToAnim(win.id, rigInfo);
    } catch (err) {
      store.getState().showToast(`Rig-Import fehlgeschlagen: ${err.message}`, 'error');
    }
  });

  animSkyboxFileInputEl?.addEventListener('change', async () => {
    const file = animSkyboxFileInputEl.files?.[0];
    if (!file) return;
    const s = store.getState();
    const win = s.getActiveWindow();
    if (!win || win.kind !== 'animation') return;
    try {
      const { loadSkyboxImageFile } = await import('./anim/skyboxEngine.js');
      const res = await loadSkyboxImageFile(file);
      store.getState().updateActiveSubScene(
        win.id,
        (sc) => {
          sc.skybox.mode = 'image';
          sc.skybox.imageDataUrl = res.dataUrl;
          sc.skybox.imageName = res.name;
        },
        { recordHistory: true }
      );
      store.getState().showToast(`Skybox-Bild „${res.name}“ geladen`, 'success');
    } catch (err) {
      store.getState().showToast(`Skybox-Fehler: ${err.message}`, 'error');
    }
  });

  let pendingImportDest = 'model'; // 'model' | 'paint'
  function triggerModelImport(dest = 'model') {
    if (dest === 'animation') {
      triggerAnimRigImport();
      return;
    }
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
      const s = store.getState();
      const safe = (obj.name || 'Objekt').replace(/[^\w\-äöüÄÖÜß]/g, '_');
      const res = await exportSceneObjects([obj], safe, s.fileSettings);
      if (!res.cancelled) {
        const texInfo = res.textureCount > 0 ? `, ${res.textureCount} Textur${res.textureCount === 1 ? '' : 'en'}` : '';
        s.showToast(`Exportiert: ${res.location} (${Math.round(res.bytes / 1024)} KB${texInfo})`, 'success');
      }
    } catch (err) {
      store.getState().showToast(`Export-Fehler: ${err.message}`, 'error');
    }
  }

  function triggerStickerUpload() {
    if (!stickerFileInputEl) return;
    stickerFileInputEl.value = '';
    stickerFileInputEl.click();
  }

  stickerFileInputEl?.addEventListener('change', async () => {
    const file = stickerFileInputEl.files?.[0];
    if (!file) return;
    try {
      const res = await loadStickerFileToDataUrl(file);
      store.getState().saveCustomSticker(res.name, res.dataUrl, res.width, res.height);
    } catch (err) {
      store.getState().showToast(`Sticker-Fehler: ${err.message}`, 'error');
    }
  });

  let pendingTextureDest = 'model'; // 'model' | 'paint'
  function triggerTextureUpload(dest = 'model') {
    if (!textureFileInputEl) return;
    pendingTextureDest = dest;
    textureFileInputEl.value = '';
    textureFileInputEl.click();
  }

  textureFileInputEl?.addEventListener('change', async () => {
    const file = textureFileInputEl.files?.[0];
    if (!file) return;
    try {
      if (pendingTextureDest === 'paint') {
        paintViewport.importImageFileToCanvas(file);
      } else {
        const s = store.getState();
        const selId = s.selectedId;
        if (!selId) {
          s.showToast('Bitte zuerst ein 3D-Objekt auswählen', 'error');
          return;
        }
        const res = await loadTextureImageFileToDataUrl(file);
        s.updateObject(selId, { textureDataUrl: res.dataUrl, texturePresetId: null }, true);
        s.showToast(`Textur „${res.name}“ geladen`, 'success');
      }
    } catch (err) {
      store.getState().showToast(`Textur-Fehler: ${err.message}`, 'error');
    }
  });

  initTopBar(topbarEl, modalBackdropEl, modalDialogEl, fileInputEl, triggerModelImport);
  initWindowTabBar(windowTabBarEl);
  initLeftToolbar(leftToolbarEl, triggerModelImport);
  initRightSidebar(outlinerEl, inspectorEl, triggerTextureUpload);
  initPaintUI(
    leftToolbarEl,
    outlinerEl,
    inspectorEl,
    paintViewport,
    handleExportSingleObject,
    triggerStickerUpload,
    paintToolBanner,
    triggerTextureUpload
  );
  initCollapsibleSections([leftToolbarEl, outlinerEl, inspectorEl]);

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
    disposeAnimStudioIfUnused(state);

    const activeWin = state.getActiveWindow();
    const kind = activeWin?.kind || 'model';
    if (kind !== lastWinKind) {
      lastWinKind = kind;
      if (kind === 'paint') {
        viewportContainer.classList.add('hidden');
        modelHudTop.classList.add('hidden');
        modelHudBottom.classList.add('hidden');
        animStageEl?.classList.add('hidden');
        paintViewportContainer.classList.remove('hidden');
        paintHudTop.classList.remove('hidden');
        paintHudBottom.classList.remove('hidden');
        modelViewport.setActive(false);
        animViewport?.setActive(false);
        paintViewport.setActive(true);
      } else if (kind === 'animation') {
        viewportContainer.classList.add('hidden');
        modelHudTop.classList.add('hidden');
        modelHudBottom.classList.add('hidden');
        paintViewportContainer.classList.add('hidden');
        paintHudTop.classList.add('hidden');
        paintHudBottom.classList.add('hidden');
        animStageEl?.classList.remove('hidden');
        modelViewport.setActive(false);
        paintViewport.setActive(false);
        ensureAnimStudioReady().then(() => {
          const curWin = store.getState().getActiveWindow();
          if (curWin?.kind === 'animation') {
            animViewport?.setActive(true);
          }
        });
      } else {
        paintViewportContainer.classList.add('hidden');
        paintHudTop.classList.add('hidden');
        paintHudBottom.classList.add('hidden');
        animStageEl?.classList.add('hidden');
        viewportContainer.classList.remove('hidden');
        modelHudTop.classList.remove('hidden');
        modelHudBottom.classList.remove('hidden');
        paintViewport.setActive(false);
        animViewport?.setActive(false);
        modelViewport.setActive(true);
      }
    }
  }

  let lastToolBannerSig = '';

  function syncToolModeBanner(state) {
    if (!toolModeBanner) return;
    if (state.modalOp) {
      toolModeBanner.classList.add('hidden');
      lastToolBannerSig = 'HIDDEN_MODAL';
      return;
    }

    const mode = state.transformMode;
    if (mode !== 'cut' && mode !== 'fuse') {
      toolModeBanner.classList.add('hidden');
      lastToolBannerSig = 'HIDDEN';
      return;
    }

    const selObj = state.objects.find((o) => o.id === state.selectedId);
    const validFuseCount = state.fuseSelectedIds.filter((id) => state.objects.some((o) => o.id === id)).length;
    const sig = `${mode}|${state.cutCapEnabled}|${selObj?.name || ''}|${validFuseCount}`;
    if (sig === lastToolBannerSig) return;
    lastToolBannerSig = sig;

    toolModeBanner.classList.remove('hidden');
    if (mode === 'cut') {
      toolModeBanner.className = 'tool-mode-banner mode-cut';
      toolModeBanner.innerHTML = selObj
        ? `<span>✂ Schneiden: Linie über „<strong>${selObj.name.replace(/</g, '&lt;')}</strong>“ ziehen (${state.cutCapEnabled ? 'Massiv' : 'Offen'}) · <kbd>Shift</kbd> 45°</span>
           <button type="button" class="banner-btn" data-banner-cancel>Fertig</button>`
        : `<span>✂ Schneiden: Bitte zuerst ein 3D-Objekt auswählen</span>
           <button type="button" class="banner-btn" data-banner-cancel>Beenden</button>`;
    } else {
      toolModeBanner.className = 'tool-mode-banner mode-fuse';
      toolModeBanner.innerHTML = `
        <span>⊕ Fusionieren: <strong>${validFuseCount}</strong> Objekt${validFuseCount === 1 ? '' : 'e'} gewählt · Objekte nacheinander anklicken</span>
        <button type="button" class="banner-btn banner-btn-primary" data-banner-fuse ${validFuseCount < 2 ? 'disabled' : ''}>Fusionieren</button>
        <button type="button" class="banner-btn" data-banner-cancel>Abbrechen</button>
      `;
    }

    toolModeBanner.querySelector('[data-banner-fuse]')?.addEventListener('click', () => {
      store.getState().fuseSelectedObjects();
    });
    toolModeBanner.querySelector('[data-banner-cancel]')?.addEventListener('click', () => {
      store.getState().setTransformMode('translate');
    });
  }

  syncWorkspaceMode(store.getState());
  syncToolModeBanner(store.getState());

  store.subscribe((state) => {
    syncWorkspaceMode(state);
    syncToolModeBanner(state);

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
