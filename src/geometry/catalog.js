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
    defaultParams: { width: 1.4, height: 1.4, depth: 1.4, taperTop: 1.0, roundness: 0 },
    paramDefs: [
      { key: 'width', label: 'Breite', min: 0.01, max: 20, step: 0.01, hardMin: 0.005, hardMax: 200 },
      { key: 'height', label: 'Höhe', min: 0.01, max: 20, step: 0.01, hardMin: 0.005, hardMax: 200 },
      { key: 'depth', label: 'Tiefe', min: 0.01, max: 20, step: 0.01, hardMin: 0.005, hardMax: 200 },
      { key: 'taperTop', label: 'Oben verjüngen', min: 0.05, max: 2.5, step: 0.01, hardMin: 0.01, hardMax: 10 },
      { key: 'roundness', label: 'Kanten-Rundung', min: 0, max: 0.45, step: 0.01, hardMin: 0, hardMax: 0.48 }
    ]
  },
  {
    type: 'cylinder',
    label: 'Zylinder',
    category: 'Grundformen',
    hasAccent: false,
    defaultColor: '#a7c4e0',
    defaultAccent: '#475569',
    defaultParams: { radiusTop: 0.65, radiusBottom: 0.65, height: 1.8, radialSegments: 32, arcDeg: 360 },
    paramDefs: [
      { key: 'radiusTop', label: 'Radius Oben', min: 0, max: 10, step: 0.01, hardMin: 0, hardMax: 100 },
      { key: 'radiusBottom', label: 'Radius Unten', min: 0.01, max: 10, step: 0.01, hardMin: 0.005, hardMax: 100 },
      { key: 'height', label: 'Höhe', min: 0.01, max: 20, step: 0.01, hardMin: 0.005, hardMax: 200 },
      { key: 'radialSegments', label: 'Segmente', min: 3, max: 64, step: 1, hardMin: 3, hardMax: 96 },
      { key: 'arcDeg', label: 'Bogenwinkel °', min: 15, max: 360, step: 5, hardMin: 5, hardMax: 360 }
    ]
  },
  {
    type: 'sphere',
    label: 'Kugel',
    category: 'Grundformen',
    hasAccent: false,
    defaultColor: '#e8a898',
    defaultAccent: '#6b7280',
    defaultParams: { radius: 0.85, detail: 3, squashY: 1.0, squashZ: 1.0 },
    paramDefs: [
      { key: 'radius', label: 'Radius', min: 0.01, max: 10, step: 0.01, hardMin: 0.005, hardMax: 100 },
      { key: 'detail', label: 'Detailgrad', min: 0, max: 5, step: 1, hardMin: 0, hardMax: 5 },
      { key: 'squashY', label: 'Höhen-Faktor Y', min: 0.05, max: 3.0, step: 0.01, hardMin: 0.01, hardMax: 20 },
      { key: 'squashZ', label: 'Tiefen-Faktor Z', min: 0.05, max: 3.0, step: 0.01, hardMin: 0.01, hardMax: 20 }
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
      { key: 'width', label: 'Breite', min: 0.05, max: 50, step: 0.05, hardMin: 0.01, hardMax: 500 },
      { key: 'depth', label: 'Tiefe', min: 0.05, max: 50, step: 0.05, hardMin: 0.01, hardMax: 500 },
      { key: 'thickness', label: 'Dicke', min: 0.005, max: 5, step: 0.005, hardMin: 0.002, hardMax: 50 }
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
      { key: 'width', label: 'Profil-Breite', min: 0.02, max: 15, step: 0.01, hardMin: 0.01, hardMax: 200 },
      { key: 'height', label: 'Profil-Höhe', min: 0.02, max: 15, step: 0.01, hardMin: 0.01, hardMax: 200 }
    ]
  },

  // Vorfertigungen
  {
    type: 'building',
    label: 'Gebäudeblock',
    category: 'Vorfertigungen',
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
    category: 'Vorfertigungen',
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
    category: 'Vorfertigungen',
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
    category: 'Vorfertigungen',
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
    category: 'Vorfertigungen',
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
    label: 'Strommast',
    category: 'Vorfertigungen',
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
    type: 'streetlamp',
    label: 'Straßenlaterne',
    category: 'Vorfertigungen',
    hasAccent: true,
    defaultColor: '#3f4959',
    defaultAccent: '#fde68a',
    defaultParams: { height: 4.4, armLength: 1.05, lampStyle: 1 },
    paramDefs: [
      { key: 'height', label: 'Höhe', min: 2.0, max: 8.5, step: 0.1 },
      { key: 'armLength', label: 'Armlänge', min: 0.35, max: 2.2, step: 0.05 },
      { key: 'lampStyle', label: 'Stil (1=Arm, 2=Laterne)', min: 1, max: 2, step: 1 }
    ]
  },
  {
    type: 'rock',
    label: 'Stilisierter Fels',
    category: 'Vorfertigungen',
    hasAccent: false,
    defaultColor: '#7a8494',
    defaultAccent: '#546458',
    defaultParams: { radius: 1.0, detail: 1, roughness: 0.32, seed: 12 },
    paramDefs: [
      { key: 'radius', label: 'Größe', min: 0.3, max: 4.0, step: 0.05 },
      { key: 'detail', label: 'Facetten', min: 1, max: 3, step: 1 },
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
  },
  {
    type: 'custom_mesh',
    label: 'Bearbeitetes Mesh',
    category: 'Bearbeitet',
    hideFromPalette: true,
    hasAccent: false,
    defaultColor: '#d9dde6',
    defaultAccent: '#64748b',
    defaultParams: { assetId: '', useOriginalMaterials: false, meshOrigin: 'cut' },
    paramDefs: []
  }
];

export const TEMPLATE_MAP = Object.fromEntries(TEMPLATE_CATALOG.map((t) => [t.type, t]));
