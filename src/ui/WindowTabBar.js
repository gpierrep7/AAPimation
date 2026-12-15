import { store } from '../store.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function initWindowTabBar(barEl) {
  let editingWinId = null;

  function render(state) {
    const collapsed = state.windowBarCollapsed;
    const modelCount = state.windows.filter((w) => w.kind === 'model').length;
    const activeWin = state.getActiveWindow();

    if (collapsed) {
      barEl.classList.add('collapsed');
      barEl.innerHTML = `
        <div class="window-bar-collapsed-row">
          <span class="window-collapsed-label">
            Aktives Fenster: <strong>${escapeHtml(activeWin?.title || 'Model')}</strong>
            <span class="count-badge">${state.windows.length}</span>
          </span>
          <button type="button" id="wb-toggle-collapse" class="btn btn-compact" title="Fensterleiste ausklappen">
            ▼ Fensterleiste (${state.windows.length})
          </button>
        </div>
      `;
      barEl.querySelector('#wb-toggle-collapse')?.addEventListener('click', () => {
        store.getState().toggleWindowBarCollapsed();
      });
      return;
    }

    barEl.classList.remove('collapsed');

    barEl.innerHTML = `
      <div class="window-tabs-scroll">
        ${state.windows
          .map((w) => {
            const isActive = w.id === state.activeWindowId;
            const icon =
              w.kind === 'model'
                ? '🧊'
                : w.kind === 'animation'
                  ? '🎬'
                  : w.paintTarget === 'bubble'
                    ? '🫧'
                    : '🎨';
            const canClose = w.kind === 'paint' || w.kind === 'animation' || modelCount > 1;
            const kindClass =
              w.kind === 'paint' ? 'kind-paint' : w.kind === 'animation' ? 'kind-anim' : '';

            if (editingWinId === w.id) {
              return `
                <div class="window-tab ${isActive ? 'active' : ''} ${kindClass}" data-wid="${w.id}">
                  <span class="window-tab-icon">${icon}</span>
                  <input type="text" class="window-tab-rename-input" data-rename-input="${w.id}" value="${escapeHtml(w.title)}" />
                </div>
              `;
            }

            return `
              <div class="window-tab ${isActive ? 'active' : ''} ${kindClass}" data-wid="${w.id}" title="Klicken zum Wechseln · Doppelklick zum Umbenennen">
                <span class="window-tab-icon">${icon}</span>
                <span class="window-tab-title">${escapeHtml(w.title)}</span>
                <button type="button" class="window-tab-mini" data-rename-btn="${w.id}" title="Fenster umbenennen">✎</button>
                ${
                  canClose
                    ? `<button type="button" class="window-tab-close" data-close-win="${w.id}" title="Fenster schließen">×</button>`
                    : ''
                }
              </div>
            `;
          })
          .join('')}
      </div>

      <div class="window-bar-actions">
        <button type="button" id="wb-add-model" class="btn btn-compact" title="Neues Model-Fenster hinzufügen">+ Model</button>
        <button type="button" id="wb-add-paint" class="btn btn-compact btn-teal" title="Zeichen-Fenster oder Texturblase hinzufügen">+ Zeichnen</button>
        <button type="button" id="wb-add-anim" class="btn btn-compact btn-anim" title="Separates Animations-Fenster öffnen (verbraucht im Hintergrund keine Leistung)">+ Animation</button>
        <button type="button" id="wb-toggle-collapse" class="btn btn-compact" title="Fensterleiste einklappen">▲ Einklappen</button>
      </div>
    `;

    // Wire tab switching & renaming
    barEl.querySelectorAll('.window-tab').forEach((tab) => {
      const wid = tab.dataset.wid;
      tab.addEventListener('click', (e) => {
        if (e.target.closest('[data-close-win]') || e.target.closest('[data-rename-btn]') || e.target.closest('[data-rename-input]')) {
          return;
        }
        store.getState().switchWindow(wid);
      });

      tab.addEventListener('dblclick', (e) => {
        if (e.target.closest('[data-close-win]')) return;
        e.stopPropagation();
        editingWinId = wid;
        render(store.getState());
        const inp = barEl.querySelector(`[data-rename-input="${wid}"]`);
        inp?.focus();
        inp?.select();
      });
    });

    barEl.querySelectorAll('[data-rename-btn]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const wid = btn.dataset.renameBtn;
        editingWinId = wid;
        render(store.getState());
        const inp = barEl.querySelector(`[data-rename-input="${wid}"]`);
        inp?.focus();
        inp?.select();
      });
    });

    barEl.querySelectorAll('[data-rename-input]').forEach((inp) => {
      const commit = () => {
        const wid = inp.dataset.renameInput;
        const val = inp.value.trim();
        editingWinId = null;
        if (val) store.getState().renameWindow(wid, val);
        else render(store.getState());
      };
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape') {
          editingWinId = null;
          render(store.getState());
        }
      });
      inp.addEventListener('blur', commit);
    });

    barEl.querySelectorAll('[data-close-win]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        store.getState().closeWindow(btn.dataset.closeWin);
      });
    });

    barEl.querySelector('#wb-add-model')?.addEventListener('click', () => {
      store.getState().addModelWindow();
    });

    barEl.querySelector('#wb-add-paint')?.addEventListener('click', () => {
      store.getState().setActiveModal('new-paint-window');
    });

    barEl.querySelector('#wb-add-anim')?.addEventListener('click', () => {
      store.getState().addAnimationWindow();
    });

    barEl.querySelector('#wb-toggle-collapse')?.addEventListener('click', () => {
      store.getState().toggleWindowBarCollapsed();
    });
  }

  let prevSig = '';
  const sync = (state) => {
    const sig = JSON.stringify({
      activeWindowId: state.activeWindowId,
      collapsed: state.windowBarCollapsed,
      editingWinId,
      windows: state.windows.map((w) => [w.id, w.kind, w.paintTarget, w.title])
    });
    if (sig !== prevSig) {
      prevSig = sig;
      render(state);
    }
  };

  sync(store.getState());
  return store.subscribe(sync);
}
