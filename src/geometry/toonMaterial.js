import * as THREE from 'three';

const gradientCache = new Map();
const textureCache = new Map();

/**
 * Creates a 1D DataTexture for Cel-Shading.
 * - Classic sharp cel look for low steps (2..5) with smoothness = 0 (NearestFilter)
 * - Supports raising steps up to 64+ and/or smoothness up to 1.0 for soft, non-classic shading.
 */
export function createToonGradientMap(
  steps = 3,
  shadowStrength = 0.55,
  smoothness = 0,
  contrast = 0.9
) {
  const clampedSteps = Math.max(2, Math.min(128, Math.round(Number(steps) || 3)));
  const clampedShadow = Math.max(0.0, Math.min(0.95, Number(shadowStrength ?? 0.55)));
  const clampedSmooth = Math.max(0.0, Math.min(1.0, Number(smoothness ?? 0)));
  const clampedContrast = Math.max(0.25, Math.min(2.5, Number(contrast ?? 0.9)));
  const key = `${clampedSteps}_${clampedShadow.toFixed(2)}_${clampedSmooth.toFixed(2)}_${clampedContrast.toFixed(2)}`;

  if (gradientCache.has(key)) {
    return gradientCache.get(key);
  }

  const minLum = 1 - clampedShadow;
  const useHighRes = clampedSmooth > 0.005 || clampedSteps > 16;

  let texture;
  if (!useHighRes) {
    const data = new Uint8Array(clampedSteps * 4);
    for (let i = 0; i < clampedSteps; i++) {
      const t = clampedSteps === 1 ? 1 : i / (clampedSteps - 1);
      const lum = minLum + (1 - minLum) * Math.pow(t, clampedContrast);
      const v = Math.max(12, Math.min(255, Math.round(lum * 255)));
      const idx = i * 4;
      data[idx] = v;
      data[idx + 1] = v;
      data[idx + 2] = v;
      data[idx + 3] = 255;
    }
    texture = new THREE.DataTexture(data, clampedSteps, 1, THREE.RGBAFormat);
    texture.minFilter = THREE.NearestFilter;
    texture.magFilter = THREE.NearestFilter;
  } else {
    const width = 256;
    const data = new Uint8Array(width * 4);
    for (let i = 0; i < width; i++) {
      const u = i / (width - 1);
      const stepIdx = Math.min(clampedSteps - 1, Math.floor(u * clampedSteps));
      const quantT = clampedSteps === 1 ? 1 : stepIdx / (clampedSteps - 1);
      const blendedT = quantT * (1 - clampedSmooth) + u * clampedSmooth;
      const lum = minLum + (1 - minLum) * Math.pow(blendedT, clampedContrast);
      const v = Math.max(12, Math.min(255, Math.round(lum * 255)));
      const idx = i * 4;
      data[idx] = v;
      data[idx + 1] = v;
      data[idx + 2] = v;
      data[idx + 3] = 255;
    }
    texture = new THREE.DataTexture(data, width, 1, THREE.RGBAFormat);
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
  }

  texture.generateMipmaps = false;
  texture.needsUpdate = true;

  if (gradientCache.size > 160) {
    const firstKey = gradientCache.keys().next().value;
    const oldTex = gradientCache.get(firstKey);
    oldTex?.dispose();
    gradientCache.delete(firstKey);
  }
  gradientCache.set(key, texture);
  return texture;
}

/**
 * Loads and caches a Texture from a Data URL with sRGB color space, mipmaps,
 * anisotropic filtering, and optional RepeatWrapping (essential for imported VRM/GLB UVs).
 */
export function getTextureFromDataUrl(dataUrl, options = {}) {
  if (!dataUrl) return null;
  const repeat = Boolean(options.repeat);
  const anisotropy = Math.max(1, Math.min(16, Number(options.anisotropy) || 8));
  const cacheKey = `${repeat ? 'R' : 'C'}|${dataUrl}`;

  if (textureCache.has(cacheKey)) {
    const cached = textureCache.get(cacheKey);
    if (cached.anisotropy < anisotropy) {
      cached.anisotropy = anisotropy;
      cached.needsUpdate = true;
    }
    return cached;
  }

  const img = new Image();
  const tex = new THREE.Texture(img);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = true;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = anisotropy;

  img.onload = () => {
    tex.needsUpdate = true;
  };
  img.src = dataUrl;

  if (img.complete && img.naturalWidth > 0) {
    tex.needsUpdate = true;
  }

  if (textureCache.size > 200) {
    const firstKey = textureCache.keys().next().value;
    textureCache.delete(firstKey);
  }
  textureCache.set(cacheKey, tex);
  return tex;
}

/**
 * Creates either a Cel-Shaded MeshToonMaterial or smooth MeshStandardMaterial,
 * accurately respecting VRM / GLB transparency, alphaTest cutout, DoubleSide,
 * emissive accents, and baseColor tinting so transparent overlays never render black.
 */
export function createAnimeToonMaterial(
  hexColor,
  celSteps = 3,
  shadowStrength = 0.55,
  mapTexture = null,
  extraOpts = {}
) {
  const celEnabled = extraOpts.celEnabled !== false;
  const tintWithColor = Boolean(extraOpts.tintWithColor);
  const effectiveHex = mapTexture && !tintWithColor ? '#ffffff' : (hexColor || '#ffffff');
  const color = new THREE.Color(effectiveHex);

  const transparent = Boolean(extraOpts.transparent);
  const opacity = typeof extraOpts.opacity === 'number' ? Math.max(0.02, Math.min(1, extraOpts.opacity)) : 1;
  const alphaTest = typeof extraOpts.alphaTest === 'number' && extraOpts.alphaTest > 0 ? extraOpts.alphaTest : 0;
  const side = extraOpts.doubleSide || transparent || alphaTest > 0 ? THREE.DoubleSide : THREE.FrontSide;
  const depthWrite = !(transparent && alphaTest <= 0);

  const common = {
    color,
    side,
    transparent,
    opacity,
    alphaTest,
    depthWrite
  };

  if (mapTexture) {
    common.map = mapTexture;
  }

  if (extraOpts.emissive) {
    common.emissive = new THREE.Color(extraOpts.emissive);
    common.emissiveIntensity = 0.35;
  }

  if (!celEnabled) {
    return new THREE.MeshStandardMaterial({
      ...common,
      roughness: Math.max(0.05, Math.min(1.0, Number(extraOpts.roughness ?? 0.82))),
      metalness: 0.0
    });
  }

  return new THREE.MeshToonMaterial({
    ...common,
    gradientMap: createToonGradientMap(
      celSteps,
      shadowStrength,
      extraOpts.celSmoothness ?? 0,
      extraOpts.celContrast ?? 0.9
    )
  });
}

export function createOutlineMaterial(hexColor = '#0b0c10') {
  return new THREE.MeshBasicMaterial({
    color: new THREE.Color(hexColor),
    side: THREE.FrontSide
  });
}
