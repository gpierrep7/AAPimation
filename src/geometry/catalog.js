// Shared catalog & metadata for primitives and anime environment templates

export const TEMPLATE_CATALOG = [
  // Grundformen
  {
    type: 'box',
    label: 'Würfel',
    category: 'Grundformen',
    hasAccent: false,
    defaultColor: '#d9dde6',
    defaultAccent: '#6b7280',
    defaultParams: { width: 1.4, height: 1.4, depth: 1.4 },
    paramDefs: [
      { key: 'width', label: 'Breite', min: 0.2, max: 12, step: 0.1 },
      { key: 'height', label: 'Höhe', min: 0.2, max: 12, step: 0.1 },
      { key: 'depth', label: 'Tiefe', min: 0.2, max: 12, step: 0.1 }
    ]
  },
  {
    type: 'cylinder',
    label: 'Zylinder',
    category: 'Grundformen',
    hasAccent: false,
    defaultColor: '#a7c4e0',
    defaultAccent: '#475569',
    defaultParams: { radiusTop: 0.65, radiusBottom: 0.65, height: 1.8, radialSegments: 18 },
    paramDefs: [
      { key: 'radiusTop', label: 'Radius Oben', min: 0.05, max: 5, step: 0.05 },
      { key: 'radiusBottom', label: 'Radius Unten', min: 0.05, max: 5, step: 0.05 },
      { key: 'height', label: 'Höhe', min: 0.2, max: 10, step: 0.1 },
      { key: 'radialSegments', label: 'Segmente', min: 6, max: 32, step: 1 }
    ]
  },
  {
    type: 'sphere',
    label: 'Kugel',
    category: 'Grundformen',
    hasAccent: false,
    defaultColor: '#e8a898',
    defaultAccent: '#6b7280',
    defaultParams: { radius: 0.85, detail: 2 },
    paramDefs: [
      { key: 'radius', label: 'Radius', min: 0.2, max: 5, step: 0.05 },
      { key: 'detail', label: 'Unterteilung', min: 1, max: 4, step: 1 }
    ]
  },
  {
    type: 'plane',
    label: 'Boden',
    category: 'Grundformen',
    hasAccent: false,
    defaultColor: '#3f4754',
    defaultAccent: '#2b313c',
    defaultParams: { width: 10, depth: 10, thickness: 0.16 },
    paramDefs: [
      { key: 'width', label: 'Breite', min: 1, max: 30, step: 0.5 },
      { key: 'depth', label: 'Tiefe', min: 1, max: 30, step: 0.5 },
      { key: 'thickness', label: 'Dicke', min: 0.05, max: 1.5, step: 0.02 }
    ]
  },
  {
    type: 'extrude',
    label: 'Extrude-Form',
    category: 'Grundformen',
    hasAccent: false,
    defaultColor: '#d4b483',
    defaultAccent: '#8c6b43',
    defaultParams: { width: 1.8, height: 1.6 },
    paramDefs: [
      { key: 'width', label: 'Profil-Breite', min: 0.4, max: 6, step: 0.1 },
      { key: 'height', label: 'Profil-Höhe', min: 0.4, max: 6, step: 0.1 }
    ]
  },

  // Anime-Umgebung Vorlagen
  {
    type: 'building',
    label: 'Gebäudeblock',
    category: 'Anime-Umgebung',
    hasAccent: true,
    defaultColor: '#d9d3c7',
    defaultAccent: '#4b6c8b',
    defaultParams: { width: 3.6, depth: 3.2, floors: 3, floorHeight: 1.25 },
    paramDefs: [
      { key: 'width', label: 'Breite', min: 1.6, max: 10, step: 0.2 },
      { key: 'depth', label: 'Tiefe', min: 1.6, max: 10, step: 0.2 },
      { key: 'floors', label: 'Etagen', min: 1, max: 8, step: 1 },
      { key: 'floorHeight', label: 'Etagenhöhe', min: 0.8, max: 2.2, step: 0.05 }
    ]
  },
  {
    type: 'roof',
    label: 'Schrägdach',
    category: 'Anime-Umgebung',
    hasAccent: true,
    defaultColor: '#455b7a',
    defaultAccent: '#cbd5e1',
    defaultParams: { width: 4.0, depth: 3.6, pitchHeight: 1.4, overhang: 0.35 },
    paramDefs: [
      { key: 'width', label: 'Breite', min: 1.4, max: 10, step: 0.2 },
      { key: 'depth', label: 'Tiefe', min: 1.4, max: 10, step: 0.2 },
      { key: 'pitchHeight', label: 'Firsthöhe', min: 0.4, max: 3.5, step: 0.1 },
      { key: 'overhang', label: 'Überstand', min: 0.05, max: 0.8, step: 0.05 }
    ]
  },
  {
    type: 'stairs',
    label: 'Treppe',
    category: 'Anime-Umgebung',
    hasAccent: true,
    defaultColor: '#bfc6d1',
    defaultAccent: '#647082',
    defaultParams: { width: 1.8, height: 1.5, depth: 2.4, steps: 7 },
    paramDefs: [
      { key: 'width', label: 'Breite', min: 0.6, max: 5, step: 0.1 },
      { key: 'height', label: 'Gesamthöhe', min: 0.4, max: 5, step: 0.1 },
      { key: 'depth', label: 'Tiefe', min: 0.8, max: 6, step: 0.1 },
      { key: 'steps', label: 'Stufen', min: 2, max: 18, step: 1 }
    ]
  },
  {
    type: 'chair',
    label: 'Stuhl',
    category: 'Anime-Umgebung',
    hasAccent: true,
    defaultColor: '#c98e5b',
    defaultAccent: '#384152',
    defaultParams: { width: 0.56, seatHeight: 0.48, backHeight: 0.52 },
    paramDefs: [
      { key: 'width', label: 'Breite', min: 0.35, max: 1.2, step: 0.02 },
      { key: 'seatHeight', label: 'Sitzhöhe', min: 0.25, max: 0.8, step: 0.02 },
      { key: 'backHeight', label: 'Lehnenhöhe', min: 0.25, max: 0.9, step: 0.02 }
    ]
  },
  {
    type: 'tree',
    label: 'Baum',
    category: 'Anime-Umgebung',
    hasAccent: true,
    defaultColor: '#5ea85b',
    defaultAccent: '#6e4e37',
    defaultParams: { height: 3.4, crownRadius: 1.25, seed: 7 },
    paramDefs: [
      { key: 'height', label: 'Höhe', min: 1.5, max: 7, step: 0.1 },
      { key: 'crownRadius', label: 'Kronengröße', min: 0.6, max: 3, step: 0.05 },
      { key: 'seed', label: 'Form-Seed', min: 1, max: 50, step: 1 }
    ]
  },
  {
    type: 'utility_pole',
    label: 'Jap. Strommast',
    category: 'Anime-Umgebung',
    hasAccent: true,
    defaultColor: '#9aa3ad',
    defaultAccent: '#4e5966',
    defaultParams: { height: 6.2, armWidth: 1.9, hasTransformer: 1 },
    paramDefs: [
      { key: 'height', label: 'Masthöhe', min: 3.0, max: 10.0, step: 0.2 },
      { key: 'armWidth', label: 'Armbreite', min: 1.0, max: 3.2, step: 0.1 },
      { key: 'hasTransformer', label: 'Trafo (0/1)', min: 0, max: 1, step: 1 }
    ]
  },
  {
    type: 'rock',
    label: 'Stilisierter Fels',
    category: 'Anime-Umgebung',
    hasAccent: false,
    defaultColor: '#7a8494',
    defaultAccent: '#546458',
    defaultParams: { radius: 1.0, detail: 1, roughness: 0.32, seed: 12 },
    paramDefs: [
      { key: 'radius', label: 'Größe', min: 0.3, max: 4.0, step: 0.05 },
      { key: 'detail', label: 'Facetten', min: 1, max: 2, step: 1 },
      { key: 'roughness', label: 'Kantigkeit', min: 0.05, max: 0.55, step: 0.02 },
      { key: 'seed', label: 'Form-Seed', min: 1, max: 99, step: 1 }
    ]
  },
  {
    type: 'imported',
    label: 'Importiertes Modell',
    category: 'Import',
    hideFromPalette: true,
    hasAccent: false,
    defaultColor: '#ffffff',
    defaultAccent: '#64748b',
    defaultParams: { assetId: '', fileName: '', format: '', useOriginalMaterials: true },
    paramDefs: []
  }
];

export const TEMPLATE_MAP = Object.fromEntries(TEMPLATE_CATALOG.map((t) => [t.type, t]));
