import * as THREE from 'three';

function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Modular, extensible procedural Equirectangular Skybox generator.
 * Designed with clean layer stages so future Skybox Editor layers (e.g. aurora,
 * horizon rings, animated clouds, custom decals) can plug straight in.
 */
export function renderProceduralSkyboxCanvas(params = {}, width = 1024, height = 512) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  const zenith = params.zenith || '#1d5bbf';
  const horizon = params.horizon || '#8ed2ff';
  const ground = params.ground || '#3c5268';
  const sunAz = ((Number(params.sunAzimuth ?? 42) % 360) + 360) % 360;
  const sunEl = Math.max(-15, Math.min(88, Number(params.sunElevation ?? 48)));
  const sunColor = params.sunColor || '#fff6d6';
  const sunSize = Math.max(0.015, Math.min(0.18, Number(params.sunSize ?? 0.055)));
  const cloudDensity = Math.max(0, Math.min(1, Number(params.cloudDensity ?? 0.5)));
  const cloudColor = params.cloudColor || '#ffffff';
  const starDensity = Math.max(0, Math.min(1, Number(params.starDensity ?? 0)));

  // Layer 1: Sky -> Horizon -> Ground vertical gradient
  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0.0, zenith);
  grad.addColorStop(0.46, horizon);
  grad.addColorStop(0.515, horizon);
  grad.addColorStop(0.56, ground);
  grad.addColorStop(1.0, ground);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle horizon atmospheric glow band
  const hazeGrad = ctx.createLinearGradient(0, height * 0.36, 0, height * 0.62);
  hazeGrad.addColorStop(0, 'rgba(255,255,255,0)');
  hazeGrad.addColorStop(0.5, 'rgba(255,255,255,0.14)');
  hazeGrad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = hazeGrad;
  ctx.fillRect(0, height * 0.36, width, height * 0.26);

  // Layer 2: Deterministic Starfield (upper hemisphere)
  if (starDensity > 0.01) {
    const rand = seededRand(90210);
    const starCount = Math.round(starDensity * 650);
    for (let i = 0; i < starCount; i++) {
      const x = rand() * width;
      const y = rand() * height * 0.48;
      const r = 0.55 + rand() * 1.35;
      const alpha = (0.3 + rand() * 0.7) * Math.min(1, (0.49 - y / height) * 4);
      ctx.fillStyle = `rgba(240, 248, 255, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Layer 3: Sun / Moon Disc + Atmospheric Halo (wraps seamlessly across 0/360 seam)
  const sunX = (sunAz / 360) * width;
  const sunY = (0.5 - sunEl / 180) * height;
  const haloR = sunSize * height * 3.8;
  const discR = sunSize * height * 0.58;

  for (const offset of [-width, 0, width]) {
    const cx = sunX + offset;
    if (cx + haloR < 0 || cx - haloR > width) continue;

    const halo = ctx.createRadialGradient(cx, sunY, discR * 0.2, cx, sunY, haloR);
    halo.addColorStop(0, sunColor);
    halo.addColorStop(0.22, `${sunColor}bb`);
    halo.addColorStop(0.55, `${sunColor}33`);
    halo.addColorStop(1, `${sunColor}00`);
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, sunY, haloR, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = sunColor;
    ctx.beginPath();
    ctx.arc(cx, sunY, discR, 0, Math.PI * 2);
    ctx.fill();
  }

  // Layer 4: Stylized Anime Clouds (wrapped horizontally for seamless 360 dome)
  if (cloudDensity > 0.02) {
    const rand = seededRand(424242);
    const groupCount = Math.round(6 + cloudDensity * 22);
    const col = new THREE.Color(cloudColor);
    const cr = Math.round(col.r * 255);
    const cg = Math.round(col.g * 255);
    const cb = Math.round(col.b * 255);

    for (let g = 0; g < groupCount; g++) {
      const gx = rand() * width;
      const gy = height * (0.14 + rand() * 0.29);
      const scale = 0.65 + rand() * 1.25;
      const puffs = 4 + Math.floor(rand() * 5);
      const baseAlpha = 0.22 + cloudDensity * 0.42;

      for (let p = 0; p < puffs; p++) {
        const px = gx + (p - puffs * 0.5) * 26 * scale + (rand() - 0.5) * 18;
        const py = gy + (rand() - 0.5) * 14 * scale;
        const rx = (22 + rand() * 34) * scale;
        const ry = (9 + rand() * 14) * scale;

        for (const offset of [-width, 0, width]) {
          const cx = px + offset;
          if (cx + rx < 0 || cx - rx > width) continue;
          const cgGrad = ctx.createRadialGradient(cx, py - ry * 0.2, ry * 0.15, cx, py, rx);
          cgGrad.addColorStop(0, `rgba(${cr},${cg},${cb},${baseAlpha.toFixed(3)})`);
          cgGrad.addColorStop(0.65, `rgba(${cr},${cg},${cb},${(baseAlpha * 0.55).toFixed(3)})`);
          cgGrad.addColorStop(1, `rgba(${cr},${cg},${cb},0)`);
          ctx.fillStyle = cgGrad;
          ctx.beginPath();
          ctx.ellipse(cx, py, rx, ry, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }

  return canvas;
}

export function loadSkyboxImageFile(file, maxWidth = 2048) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const w = img.naturalWidth || img.width || 1024;
        const h = img.naturalHeight || img.height || 512;
        const scale = Math.min(1, maxWidth / Math.max(w, h));
        const cw = Math.max(2, Math.round(w * scale));
        const ch = Math.max(2, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, cw, ch);
        resolve({
          name: (file.name || 'Skybox').replace(/\.[^.]+$/, ''),
          dataUrl: canvas.toDataURL('image/jpeg', 0.92)
        });
      };
      img.onerror = () => reject(new Error('Skybox-Bild konnte nicht geladen werden'));
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error('Datei konnte nicht gelesen werden'));
    reader.readAsDataURL(file);
  });
}

/**
 * Manages the 3D Skybox Dome mesh inside AnimViewport3D with automatic texture cleanup.
 */
export class SkyboxDomeController {
  constructor(scene) {
    this.scene = scene;
    this.geo = new THREE.SphereGeometry(140, 40, 24);
    this.mat = new THREE.MeshBasicMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      color: '#ffffff'
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.renderOrder = -100;
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
    this.texture = null;
    this.lastSig = '';
  }

  update(skyboxConfig) {
    const cfg = skyboxConfig || {};
    this.mesh.rotation.y = THREE.MathUtils.degToRad(Number(cfg.rotationY || 0));
    const exp = Math.max(0.2, Math.min(2.0, Number(cfg.exposure ?? 1.0)));
    this.mat.color.setRGB(exp, exp, exp);

    const sig = JSON.stringify({
      mode: cfg.mode,
      presetId: cfg.presetId,
      imgLen: cfg.imageDataUrl ? cfg.imageDataUrl.length : 0,
      imgHead: cfg.imageDataUrl ? cfg.imageDataUrl.slice(0, 48) : '',
      params: cfg.params
    });
    if (sig === this.lastSig) return;
    this.lastSig = sig;

    if (cfg.mode === 'image' && cfg.imageDataUrl) {
      const img = new Image();
      img.onload = () => {
        if (this.texture) this.texture.dispose();
        const tex = new THREE.Texture(img);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.needsUpdate = true;
        this.texture = tex;
        this.mat.map = tex;
        this.mat.needsUpdate = true;
      };
      img.src = cfg.imageDataUrl;
    } else {
      const canvas = renderProceduralSkyboxCanvas(cfg.params || {}, 1024, 512);
      if (this.texture) this.texture.dispose();
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.needsUpdate = true;
      this.texture = tex;
      this.mat.map = tex;
      this.mat.needsUpdate = true;
    }
  }

  dispose() {
    this.scene.remove(this.mesh);
    if (this.texture) {
      this.texture.dispose();
      this.texture = null;
    }
    this.geo.dispose();
    this.mat.dispose();
  }
}
