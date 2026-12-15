import * as THREE from 'three';

const gradientCache = new Map();
const textureCache = new Map();

/**
 * Creates a crisp nearest-neighbor 1D DataTexture for Anime Cel-Shading.
 * Cached by (steps, shadowStrength).
 */
export function createToonGradientMap(steps = 3, shadowStrength = 0.55) {
  const clampedSteps = Math.max(2, Math.min(5, Math.round(steps)));
  const clampedShadow = Math.max(0.15, Math.min(0.92, Number(shadowStrength) || 0.55));
  const key = `${clampedSteps}_${clampedShadow.toFixed(2)}`;

  if (gradientCache.has(key)) {
    return gradientCache.get(key);
  }

  const data = new Uint8Array(clampedSteps * 4);
  const minLum = 1 - clampedShadow;

  for (let i = 0; i < clampedSteps; i++) {
    const t = clampedSteps === 1 ? 1 : i / (clampedSteps - 1);
    const lum = minLum + (1 - minLum) * Math.pow(t, 0.9);
    const v = Math.max(18, Math.min(255, Math.round(lum * 255)));
    const idx = i * 4;
    data[idx] = v;
    data[idx + 1] = v;
    data[idx + 2] = v;
    data[idx + 3] = 255;
  }

  const texture = new THREE.DataTexture(data, clampedSteps, 1, THREE.RGBAFormat);
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;

  gradientCache.set(key, texture);
  return texture;
}

export function getTextureFromDataUrl(dataUrl) {
  if (!dataUrl) return null;
  if (textureCache.has(dataUrl)) {
    return textureCache.get(dataUrl);
  }

  const img = new Image();
  const tex = new THREE.Texture(img);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = true;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;

  img.onload = () => {
    tex.needsUpdate = true;
  };
  img.src = dataUrl;

  if (img.complete && img.naturalWidth > 0) {
    tex.needsUpdate = true;
  }

  // Keep cache bounded
  if (textureCache.size > 60) {
    const firstKey = textureCache.keys().next().value;
    textureCache.delete(firstKey);
  }
  textureCache.set(dataUrl, tex);
  return tex;
}

export function createAnimeToonMaterial(hexColor, celSteps = 3, shadowStrength = 0.55, mapTexture = null) {
  const opts = {
    color: new THREE.Color(mapTexture ? '#ffffff' : (hexColor || '#ffffff')),
    gradientMap: createToonGradientMap(celSteps, shadowStrength)
  };
  if (mapTexture) {
    opts.map = mapTexture;
  }
  return new THREE.MeshToonMaterial(opts);
}

export function createOutlineMaterial(hexColor = '#0b0c10') {
  return new THREE.MeshBasicMaterial({
    color: new THREE.Color(hexColor),
    side: THREE.FrontSide
  });
}
