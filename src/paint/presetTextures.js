import { ATLAS_COLS, ATLAS_ROWS } from '../geometry/uvAtlas.js';

function makeCanvas(size = 512) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  return c;
}

function seeded(n) {
  let s = n * 9301 + 49297;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

const generators = {
  plaster(ctx, s) {
    const r = seeded(1);
    ctx.fillStyle = '#e6dfd3';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 420; i++) {
      ctx.fillStyle = r() > 0.5 ? 'rgba(255,255,255,0.22)' : 'rgba(120,105,90,0.12)';
      ctx.beginPath();
      ctx.arc(r() * s, r() * s, 2 + r() * 10, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(130,115,98,0.16)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 12; i++) {
      const y = r() * s;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(s, y + (r() - 0.5) * 24);
      ctx.stroke();
    }
  },

  brick(ctx, s) {
    const r = seeded(2);
    ctx.fillStyle = '#6c6662';
    ctx.fillRect(0, 0, s, s);
    const rows = 8;
    const cols = 4;
    const bh = s / rows;
    const bw = s / cols;
    const tones = ['#a94a3c', '#984034', '#b85644', '#8e3a30', '#b25e4a'];
    for (let row = 0; row < rows; row++) {
      const offset = (row % 2) * (bw * 0.5);
      for (let col = -1; col <= cols; col++) {
        ctx.fillStyle = tones[Math.floor(r() * tones.length)];
        const x = col * bw + offset + 3;
        const y = row * bh + 3;
        ctx.fillRect(x, y, bw - 6, bh - 6);
        ctx.fillStyle = 'rgba(255,225,205,0.18)';
        ctx.fillRect(x, y, bw - 6, 4);
      }
    }
  },

  kawara(ctx, s) {
    ctx.fillStyle = '#334663';
    ctx.fillRect(0, 0, s, s);
    const rows = 7;
    const cols = 6;
    const rh = s / rows;
    const cw = s / cols;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = c * cw;
        const y = r * rh;
        ctx.fillStyle = (r + c) % 2 === 0 ? '#3e5476' : '#374c6b';
        ctx.fillRect(x + 2, y + 2, cw - 4, rh - 5);
        ctx.fillStyle = 'rgba(180, 210, 255, 0.22)';
        ctx.beginPath();
        ctx.arc(x + cw / 2, y + rh - 6, cw * 0.42, Math.PI, 0);
        ctx.fill();
        ctx.strokeStyle = '#1b2638';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(x, y + rh - 2);
        ctx.lineTo(x + cw, y + rh - 2);
        ctx.stroke();
      }
    }
  },

  wood(ctx, s) {
    const r = seeded(4);
    ctx.fillStyle = '#a87449';
    ctx.fillRect(0, 0, s, s);
    const planks = 6;
    const pw = s / planks;
    for (let i = 0; i < planks; i++) {
      const x = i * pw;
      ctx.fillStyle = i % 2 === 0 ? '#b27c50' : '#9c6941';
      ctx.fillRect(x + 1, 0, pw - 2, s);
      ctx.strokeStyle = 'rgba(65,36,15,0.28)';
      ctx.lineWidth = 2;
      for (let g = 0; g < 6; g++) {
        const gx = x + 6 + r() * (pw - 12);
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.bezierCurveTo(gx + 8, s * 0.33, gx - 8, s * 0.66, gx, s);
        ctx.stroke();
      }
      ctx.fillStyle = '#4e311a';
      ctx.fillRect(x, 0, 3, s);
    }
  },

  concrete(ctx, s) {
    const r = seeded(5);
    ctx.fillStyle = '#5c6370';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 650; i++) {
      ctx.fillStyle = r() > 0.5 ? 'rgba(255,255,255,0.08)' : 'rgba(15,18,24,0.14)';
      ctx.fillRect(r() * s, r() * s, 2 + r() * 6, 2 + r() * 6);
    }
    ctx.strokeStyle = 'rgba(25,30,38,0.35)';
    ctx.lineWidth = 3;
    ctx.strokeRect(2, 2, s - 4, s / 2 - 4);
    ctx.strokeRect(2, s / 2 + 2, s - 4, s / 2 - 4);
  },

  grass(ctx, s) {
    const r = seeded(6);
    ctx.fillStyle = '#4fa14b';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 160; i++) {
      ctx.fillStyle = r() > 0.45 ? '#66bc59' : '#3d863d';
      const x = r() * s;
      const y = r() * s;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - 6, y + 18);
      ctx.lineTo(x + 6, y + 18);
      ctx.closePath();
      ctx.fill();
    }
  },

  stone(ctx, s) {
    const r = seeded(7);
    ctx.fillStyle = '#6f7887';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 42; i++) {
      const cx = r() * s;
      const cy = r() * s;
      const rad = 24 + r() * 48;
      ctx.fillStyle = r() > 0.5 ? '#848e9e' : '#5b6372';
      ctx.strokeStyle = '#313742';
      ctx.lineWidth = 4;
      ctx.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        const rr = rad * (0.75 + r() * 0.35);
        const px = cx + Math.cos(a) * rr;
        const py = cy + Math.sin(a) * rr;
        if (k === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  },

  tiles(ctx, s) {
    ctx.fillStyle = '#cfd7e3';
    ctx.fillRect(0, 0, s, s);
    const n = 6;
    const cell = s / n;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        ctx.fillStyle = (x + y) % 2 === 0 ? '#eef3f9' : '#dfe7f2';
        ctx.fillRect(x * cell + 3, y * cell + 3, cell - 6, cell - 6);
        ctx.fillStyle = 'rgba(255,255,255,0.6)';
        ctx.fillRect(x * cell + 4, y * cell + 4, cell - 8, 5);
      }
    }
  },

  metal(ctx, s) {
    const grad = ctx.createLinearGradient(0, 0, s, s);
    grad.addColorStop(0, '#7c8798');
    grad.addColorStop(0.5, '#9ca8ba');
    grad.addColorStop(1, '#667080');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = 'rgba(20,25,33,0.45)';
    ctx.lineWidth = 4;
    ctx.strokeRect(8, 8, s - 16, s - 16);
    ctx.beginPath();
    ctx.moveTo(0, s / 2);
    ctx.lineTo(s, s / 2);
    ctx.stroke();
    // Rivets
    ctx.fillStyle = '#333b48';
    for (const px of [24, s - 24]) {
      for (const py of [24, s / 2 - 20, s / 2 + 20, s - 24]) {
        ctx.beginPath();
        ctx.arc(px, py, 6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  },

  sakura(ctx, s) {
    const r = seeded(10);
    ctx.fillStyle = '#f9c7d9';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 40; i++) {
      const cx = r() * s;
      const cy = r() * s;
      const rad = 12 + r() * 14;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(r() * Math.PI);
      ctx.fillStyle = r() > 0.4 ? '#ff8fb8' : '#ffe3ee';
      for (let p = 0; p < 5; p++) {
        ctx.rotate((Math.PI * 2) / 5);
        ctx.beginPath();
        ctx.ellipse(0, -rad * 0.55, rad * 0.35, rad * 0.55, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.arc(0, 0, rad * 0.18, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
};

const PRESET_DEFS = [
  { id: 'plaster', name: 'Anime-Putz' },
  { id: 'brick', name: 'Backstein' },
  { id: 'kawara', name: 'Dachziegel' },
  { id: 'wood', name: 'Holzplanken' },
  { id: 'concrete', name: 'Beton / Asphalt' },
  { id: 'grass', name: 'Anime-Gras' },
  { id: 'stone', name: 'Fels-Struktur' },
  { id: 'tiles', name: 'Schul-Fliesen' },
  { id: 'metal', name: 'Metall-Blech' },
  { id: 'sakura', name: 'Sakura-Muster' }
];

let builtCache = null;

export function getPresetTextures() {
  if (builtCache) return builtCache;
  builtCache = PRESET_DEFS.map((def) => {
    const canvas = makeCanvas(512);
    const ctx = canvas.getContext('2d');
    generators[def.id](ctx, 512);
    return {
      id: def.id,
      name: def.name,
      canvas,
      thumbDataUrl: canvas.toDataURL('image/png')
    };
  });
  return builtCache;
}

export function getPresetTextureById(id) {
  return getPresetTextures().find((p) => p.id === id) || null;
}

/**
 * Draws a preset or custom texture image/canvas onto a target Paint canvas.
 * If `isAtlas` is true, tiles it cleanly into all 6 (3x2) UV atlas cells.
 */
export function drawTextureOntoPaintCanvas(ctx, sourceImgOrCanvas, canvasSize, isAtlas) {
  if (!ctx || !sourceImgOrCanvas) return;
  if (!isAtlas) {
    ctx.drawImage(sourceImgOrCanvas, 0, 0, canvasSize, canvasSize);
    return;
  }

  const tileW = canvasSize / ATLAS_COLS;
  const tileH = canvasSize / ATLAS_ROWS;
  for (let r = 0; r < ATLAS_ROWS; r++) {
    for (let c = 0; c < ATLAS_COLS; c++) {
      ctx.drawImage(sourceImgOrCanvas, c * tileW, r * tileH, tileW, tileH);
    }
  }
}
