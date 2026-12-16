// Universal collapsible section controller for all AAPimation sidebars & panels
// Automatically enhances .section-label, .inspector-section-title, .anim-outliner-group-title,
// and #outliner-panel > .panel-header across Model, Paint, and Animation modes.

const STORAGE_KEY = 'aapimation_collapsed_sections_v1';
const HEADER_SELECTOR = '.section-label, .inspector-section-title, .anim-outliner-group-title';
const STOP_SELECTOR = '.section-label, .inspector-section-title, .anim-outliner-group-title, [data-collapse-stop]';

const CHEVRON_SVG =
  '<svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4.25L6 7.75L9.5 4.25"/></svg>';

function loadCollapsedSet() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.filter((x) => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function saveCollapsedSet(set) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...set]));
  } catch {
    // ignore storage restrictions
  }
}

function getSectionSiblings(header) {
  const siblings = [];
  let el = header.nextElementSibling;
  while (el) {
    if (el.matches(STOP_SELECTOR)) break;
    siblings.push(el);
    el = el.nextElementSibling;
  }
  return siblings;
}

function getCollapseKey(header, root) {
  const explicit = header.getAttribute('data-collapse-key');
  if (explicit) return `${root.id}::${explicit}`;

  const sourceNode = header.firstElementChild || header;
  const clone = sourceNode.cloneNode(true);
  clone
    .querySelectorAll('.collapse-chevron, .count-badge, .anim-mini-tag, button, input, label, select')
    .forEach((n) => n.remove());

  const normalized = (clone.textContent || '')
    .replace(/\(\s*\d+\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

  return `${root.id}::${normalized || 'section'}`;
}

function applyCollapseState(header, collapsed) {
  const siblings = getSectionSiblings(header);
  header.classList.toggle('is-collapsed', collapsed);
  header.setAttribute('aria-expanded', collapsed ? 'false' : 'true');

  for (const sib of siblings) {
    sib.classList.toggle('collapsible-body-hidden', collapsed);
  }

  const parent = header.parentElement;
  if (parent) {
    if (parent.classList.contains('inspector-section') && header.classList.contains('inspector-section-title')) {
      parent.classList.toggle('is-collapsed', collapsed);
    }
    if (parent.classList.contains('outliner-panel') && header.classList.contains('panel-header')) {
      parent.classList.toggle('is-collapsed', collapsed);
    }
  }
}

export function initCollapsibleSections(roots) {
  const collapsedSet = loadCollapsedSet();
  const validRoots = (roots || []).filter(Boolean);
  const observers = [];

  for (const root of validRoots) {
    let isEnhancing = false;

    const enhanceRoot = () => {
      if (isEnhancing) return;
      isEnhancing = true;
      try {
        const candidates = [...root.querySelectorAll(HEADER_SELECTOR)];
        if (root.classList.contains('outliner-panel')) {
          const panelHead = root.querySelector(':scope > .panel-header');
          if (panelHead) candidates.unshift(panelHead);
        }

        for (const header of candidates) {
          if (header.hasAttribute('data-no-collapse')) continue;
          const siblings = getSectionSiblings(header);
          if (siblings.length === 0) continue;

          const key = getCollapseKey(header, root);
          header.dataset.collapseResolvedKey = key;

          if (!header.classList.contains('collapsible-header')) {
            header.classList.add('collapsible-header');
            if (!header.getAttribute('title')) {
              header.setAttribute('title', 'Klicken zum Ein- oder Ausklappen');
            }
          }

          if (!header.querySelector(':scope > .collapse-chevron, :scope > .collapsible-title-inner > .collapse-chevron')) {
            const chev = document.createElement('span');
            chev.className = 'collapse-chevron';
            chev.setAttribute('aria-hidden', 'true');
            chev.innerHTML = CHEVRON_SVG;

            const first = header.firstElementChild;
            if (first && (first.tagName === 'SPAN' || first.tagName === 'H2')) {
              first.classList.add('collapsible-title-inner');
              first.prepend(chev);
            } else {
              header.classList.add('collapsible-title-inner');
              header.prepend(chev);
            }
          }

          applyCollapseState(header, collapsedSet.has(key));
        }
      } finally {
        isEnhancing = false;
      }
    };

    root.addEventListener('click', (e) => {
      const header = e.target.closest('.collapsible-header');
      if (!header || !root.contains(header)) return;
      // Do not toggle when clicking interactive controls embedded inside the header (checkboxes, buttons, etc.)
      if (e.target.closest('button, input, label, select, textarea, a, .tex-action-group')) return;

      const key = header.dataset.collapseResolvedKey || getCollapseKey(header, root);
      const nextCollapsed = !collapsedSet.has(key);
      if (nextCollapsed) {
        collapsedSet.add(key);
      } else {
        collapsedSet.delete(key);
      }
      saveCollapsedSet(collapsedSet);

      isEnhancing = true;
      try {
        applyCollapseState(header, nextCollapsed);
      } finally {
        isEnhancing = false;
      }
    });

    enhanceRoot();

    const observer = new MutationObserver(() => {
      if (!isEnhancing) enhanceRoot();
    });
    observer.observe(root, { childList: true, subtree: true });
    observers.push(observer);
  }

  return () => {
    observers.forEach((o) => o.disconnect());
  };
}
