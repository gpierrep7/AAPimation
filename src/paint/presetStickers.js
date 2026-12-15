const STICKER_SIZE = 512;

let cachedPresetStickers = null;

function makeStickerCanvas(drawFn) {
  const c = document.createElement('canvas');
  c.width = STICKER_SIZE;
  c.height = STICKER_SIZE;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, STICKER_SIZE, STICKER_SIZE);
  drawFn(ctx, STICKER_SIZE);
  return c;
}

function drawRoundedRectPath(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function createRoofTilesSticker() {
  return makeStickerCanvas((ctx, s) => {
    const pad = 28;
    const w = s - pad * 2;
    const h = s - pad * 2;
    const rows = 5;
    const cols = 4;
    const tileW = w / cols;
    const tileH = h / rows;

    ctx.save();
    drawRoundedRectPath(ctx, pad, pad, w, h, 24);
    ctx.clip();

    // Base dark under-roof
    ctx.fillStyle = '#1f2d42';
    ctx.fillRect(pad, pad, w, h);

    for (let r = 0; r < rows; r++) {
      const y = pad + r * tileH;
      const offsetX = r % 2 === 1 ? tileW * 0.5 : 0;
      for (let c = -1; c <= cols; c++) {
        const x = pad + c * tileW + offsetX;
        const grad = ctx.createLinearGradient(x, y, x, y + tileH);
        grad.addColorStop(0, '#4f6d94');
        grad.addColorStop(0.55, '#3a5375');
        grad.addColorStop(1, '#263954');

        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(x + 2, y);
        ctx.lineTo(x + tileW - 2, y);
        ctx.lineTo(x + tileW - 2, y + tileH * 0.72);
        ctx.quadraticCurveTo(x + tileW * 0.5, y + tileH * 1.12, x + 2, y + tileH * 0.72);
        ctx.closePath();
        ctx.fill();

        // Top anime sheen highlight
        ctx.strokeStyle = 'rgba(186, 218, 255, 0.32)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(x + 12, y + tileH * 0.22);
        ctx.lineTo(x + tileW - 12, y + tileH * 0.22);
        ctx.stroke();

        // Crisp ink border
        ctx.strokeStyle = '#141e2e';
        ctx.lineWidth = 4;
        ctx.stroke();
      }
    }

    // Subtle ridge bar at top
    ctx.fillStyle = '#2d415e';
    ctx.fillRect(pad, pad, w, 24);
    ctx.strokeStyle = '#101824';
    ctx.lineWidth = 4;
    ctx.strokeRect(pad, pad, w, 24);
    ctx.restore();

    // Outer frame stroke
    drawRoundedRectPath(ctx, pad, pad, w, h, 24);
    ctx.strokeStyle = '#0e1522';
    ctx.lineWidth = 6;
    ctx.stroke();
  });
}

function createBrickSticker() {
  return makeStickerCanvas((ctx, s) => {
    const pad = 28;
    const w = s - pad * 2;
    const h = s - pad * 2;
    const rows = 6;
    const cols = 3;
    const mortar = 8;
    const rowH = (h - mortar * (rows + 1)) / rows;
    const colW = (w - mortar * (cols + 1)) / cols;

    // Mortar base
    ctx.save();
    drawRoundedRectPath(ctx, pad, pad, w, h, 20);
    ctx.clip();
    ctx.fillStyle = '#b9afa2';
    ctx.fillRect(pad, pad, w, h);

    const palette = ['#b8503c', '#c65c46', '#a44332', '#cf6850', '#9f4030'];
    let idx = 0;

    for (let r = 0; r < rows; r++) {
      const y = pad + mortar + r * (rowH + mortar);
      const stagger = r % 2 === 1 ? (colW + mortar) * 0.5 : 0;
      for (let c = -1; c <= cols; c++) {
        const x = pad + mortar + c * (colW + mortar) - stagger;
        const baseColor = palette[(idx++ * 3 + r) % palette.length];
        drawRoundedRectPath(ctx, x, y, colW, rowH, 6);
        ctx.fillStyle = baseColor;
        ctx.fill();

        // Bottom cel shadow strip
        ctx.fillStyle = 'rgba(42, 14, 10, 0.28)';
        ctx.fillRect(x + 3, y + rowH - 12, colW - 6, 9);

        // Top highlight strip
        ctx.fillStyle = 'rgba(255, 224, 198, 0.24)';
        ctx.fillRect(x + 6, y + 4, colW - 12, 6);

        // Anime ink contour
        drawRoundedRectPath(ctx, x, y, colW, rowH, 6);
        ctx.strokeStyle = '#2b1614';
        ctx.lineWidth = 3.2;
        ctx.stroke();
      }
    }
    ctx.restore();

    drawRoundedRectPath(ctx, pad, pad, w, h, 20);
    ctx.strokeStyle = '#251412';
    ctx.lineWidth = 6;
    ctx.stroke();
  });
}

function createWoodSticker() {
  return makeStickerCanvas((ctx, s) => {
    const pad = 28;
    const w = s - pad * 2;
    const h = s - pad * 2;
    const planks = 4;
    const plankH = h / planks;

    ctx.save();
    drawRoundedRectPath(ctx, pad, pad, w, h, 18);
    ctx.clip();

    const tones = ['#a46f43', '#966339', '#b07a4c', '#8d5b33'];
    for (let i = 0; i < planks; i++) {
      const y = pad + i * plankH;
      const grad = ctx.createLinearGradient(pad, y, pad, y + plankH);
      grad.addColorStop(0, tones[i % tones.length]);
      grad.addColorStop(1, '#784b28');
      ctx.fillStyle = grad;
      ctx.fillRect(pad, y, w, plankH);

      // Stylized wood grain waves
      ctx.strokeStyle = 'rgba(52, 28, 12, 0.34)';
      ctx.lineWidth = 3;
      for (let g = 0; g < 4; g++) {
        const gy = y + 18 + g * (plankH / 4.4);
        ctx.beginPath();
        ctx.moveTo(pad, gy);
        ctx.bezierCurveTo(
          pad + w * 0.32,
          gy + ((i + g) % 2 === 0 ? 10 : -10),
          pad + w * 0.68,
          gy + ((i + g) % 2 === 0 ? -9 : 9),
          pad + w,
          gy + 2
        );
        ctx.stroke();
      }

      // Highlight edge along top of plank
      ctx.fillStyle = 'rgba(255, 224, 184, 0.22)';
      ctx.fillRect(pad, y + 3, w, 5);

      // Nail heads at left & right
      const nailY = y + plankH * 0.5;
      for (const nx of [pad + 26, pad + w - 26]) {
        ctx.beginPath();
        ctx.arc(nx, nailY, 7, 0, Math.PI * 2);
        ctx.fillStyle = '#3b3532';
        ctx.fill();
        ctx.strokeStyle = '#181412';
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(nx - 2, nailY - 2, 2, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.fill();
      }

      // Plank divider seam
      if (i > 0) {
        ctx.strokeStyle = '#2c170b';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(pad, y);
        ctx.lineTo(pad + w, y);
        ctx.stroke();
      }
    }
    ctx.restore();

    drawRoundedRectPath(ctx, pad, pad, w, h, 18);
    ctx.strokeStyle = '#241309';
    ctx.lineWidth = 6;
    ctx.stroke();
  });
}

function createWindowSticker() {
  return makeStickerCanvas((ctx, s) => {
    const fx = 54;
    const fy = 36;
    const fw = s - 108;
    const fh = s - 96;
    const border = 26;

    // Subtle drop shadow under sill
    ctx.fillStyle = 'rgba(10, 16, 28, 0.34)';
    drawRoundedRectPath(ctx, fx - 14, fy + fh - 2, fw + 28, 36, 10);
    ctx.fill();

    // Outer window frame
    drawRoundedRectPath(ctx, fx, fy, fw, fh, 14);
    const frameGrad = ctx.createLinearGradient(fx, fy, fx + fw, fy + fh);
    frameGrad.addColorStop(0, '#5a4334');
    frameGrad.addColorStop(1, '#3b2a20');
    ctx.fillStyle = frameGrad;
    ctx.fill();
    ctx.strokeStyle = '#141114';
    ctx.lineWidth = 7;
    ctx.stroke();

    // Inner glass pane area
    const gx = fx + border;
    const gy = fy + border;
    const gw = fw - border * 2;
    const gh = fh - border * 2;

    ctx.save();
    drawRoundedRectPath(ctx, gx, gy, gw, gh, 6);
    ctx.clip();

    // Anime sky reflection gradient
    const skyGrad = ctx.createLinearGradient(gx, gy, gx, gy + gh);
    skyGrad.addColorStop(0, '#6bc5f8');
    skyGrad.addColorStop(0.55, '#9ce0ff');
    skyGrad.addColorStop(1, '#e1f4ff');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(gx, gy, gw, gh);

    // Stylized diagonal glass glare stripes
    ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
    ctx.beginPath();
    ctx.moveTo(gx - 20, gy + gh * 0.52);
    ctx.lineTo(gx + gw * 0.62, gy - 20);
    ctx.lineTo(gx + gw * 0.86, gy - 20);
    ctx.lineTo(gx - 20, gy + gh * 0.78);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.26)';
    ctx.beginPath();
    ctx.moveTo(gx + gw * 0.14, gy + gh + 10);
    ctx.lineTo(gx + gw + 20, gy + gh * 0.16);
    ctx.lineTo(gx + gw + 20, gy + gh * 0.28);
    ctx.lineTo(gx + gw * 0.28, gy + gh + 10);
    ctx.closePath();
    ctx.fill();

    // Subtle lower curtain/interior tint
    ctx.fillStyle = 'rgba(30, 58, 95, 0.16)';
    ctx.fillRect(gx, gy + gh * 0.65, gw, gh * 0.35);

    ctx.restore();

    // Inner frame stroke
    drawRoundedRectPath(ctx, gx, gy, gw, gh, 6);
    ctx.strokeStyle = '#181418';
    ctx.lineWidth = 5;
    ctx.stroke();

    // Cross muntin bars (4 panes)
    const barW = 16;
    ctx.fillStyle = '#4c382c';
    ctx.strokeStyle = '#141114';
    ctx.lineWidth = 4;

    ctx.fillRect(gx + gw * 0.5 - barW * 0.5, gy, barW, gh);
    ctx.strokeRect(gx + gw * 0.5 - barW * 0.5, gy, barW, gh);

    ctx.fillRect(gx, gy + gh * 0.48 - barW * 0.5, gw, barW);
    ctx.strokeRect(gx, gy + gh * 0.48 - barW * 0.5, gw, barW);

    // Window sill at bottom
    drawRoundedRectPath(ctx, fx - 18, fy + fh - 16, fw + 36, 32, 9);
    const sillGrad = ctx.createLinearGradient(0, fy + fh - 16, 0, fy + fh + 16);
    sillGrad.addColorStop(0, '#785c48');
    sillGrad.addColorStop(1, '#443125');
    ctx.fillStyle = sillGrad;
    ctx.fill();
    ctx.strokeStyle = '#141114';
    ctx.lineWidth = 6;
    ctx.stroke();
  });
}

export function getPresetStickers() {
  if (cachedPresetStickers) return cachedPresetStickers;

  const defs = [
    { id: 'roof_tiles', name: 'Dachziegel', build: createRoofTilesSticker },
    { id: 'brick', name: 'Backstein', build: createBrickSticker },
    { id: 'wood', name: 'Holz', build: createWoodSticker },
    { id: 'window', name: 'Fenster', build: createWindowSticker }
  ];

  cachedPresetStickers = defs.map((d) => {
    const canvas = d.build();
    return {
      id: d.id,
      name: d.name,
      canvas,
      width: canvas.width,
      height: canvas.height,
      thumbDataUrl: canvas.toDataURL('image/png')
    };
  });

  return cachedPresetStickers;
}

export function getPresetStickerById(id) {
  return getPresetStickers().find((s) => s.id === id) || null;
}

export function loadStickerFileToDataUrl(file, maxSize = 384) {
  return new Promise((resolve, reject) => {
    if (!file) {
      reject(new Error('Keine Datei gewählt'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Bild konnte nicht gelesen werden'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Ungültiges Bildformat (.png oder .jpg verwenden)'));
      img.onload = () => {
        const srcW = img.naturalWidth || img.width || 256;
        const srcH = img.naturalHeight || img.height || 256;
        const scale = Math.min(1, maxSize / Math.max(srcW, srcH));
        const w = Math.max(16, Math.round(srcW * scale));
        const h = Math.max(16, Math.round(srcH * scale));

        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);

        const isJpeg = /jpe?g$/i.test(file.name) || file.type === 'image/jpeg';
        const dataUrl = isJpeg ? c.toDataURL('image/jpeg', 0.88) : c.toDataURL('image/png');
        const cleanName = (file.name || 'Sticker').replace(/\.[^.]+$/, '').slice(0, 28) || 'Sticker';
        resolve({ name: cleanName, dataUrl, width: w, height: h });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
