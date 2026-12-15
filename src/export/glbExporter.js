import * as THREE from 'three';
import { GLTFExporter } from '../../vendor/three/GLTFExporter.js';
import { mergeGeometries } from '../../vendor/three/jsm/utils/BufferGeometryUtils.js';
import { buildObjectGeometries } from '../geometry/templates.js';
import { createInvertedHullGeometry } from '../geometry/outlineGeometry.js';
import { mergeParts, normalizeGeometry } from '../geometry/modifiers.js';

function loadImageTextureAsync(dataUrl) {
  return new Promise((resolve) => {
    if (!dataUrl) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.onload = () => {
      const tex = new THREE.Texture(img);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.flipY = true;
      tex.needsUpdate = true;
      resolve(tex);
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

/**
 * Exports an array of AAPimation objects as a clean binary .glb file for Blender.
 * Preserves painted/preset/imported textures AND separate material slots:
 *   Slot 0..N: Base / Accent (or imported part materials)
 *   Last Slot (if outline enabled): <Name>_Outline (inverted-hull winding, FrontSide)
 */
export async function exportToGLB(objectsToExport, filename = 'AAPimation_Szene.glb') {
  const visibleObjs = (objectsToExport || []).filter((o) => o && o.visible !== false);
  if (visibleObjs.length === 0) {
    throw new Error('Keine sichtbaren Objekte zum Exportieren vorhanden.');
  }

  const exportScene = new THREE.Scene();
  exportScene.name = 'AAPimation_Export';

  const tempGeos = [];
  const tempMats = [];
  const tempTexs = [];

  try {
    for (const obj of visibleObjs) {
      const safeName = (obj.name || 'Objekt').replace(/[^\w\-\säöüÄÖÜß]/g, '_').trim() || 'Objekt';
      const built = buildObjectGeometries(obj);
      const { primaryGeo, accentGeo, importedParts } = built;

      const slotGeos = [];
      const slotMats = [];

      const customTex = obj.textureDataUrl ? await loadImageTextureAsync(obj.textureDataUrl) : null;
      if (customTex) tempTexs.push(customTex);

      const useImportedParts =
        obj.type === 'imported' &&
        importedParts &&
        importedParts.length > 0 &&
        obj.params?.useOriginalMaterials !== false &&
        !customTex;

      if (useImportedParts) {
        for (let i = 0; i < importedParts.length; i++) {
          const part = importedParts[i];
          const norm = normalizeGeometry(part.geo);
          if (!norm || norm.attributes.position.count === 0) continue;
          slotGeos.push(norm);
          tempGeos.push(norm);

          const partTex = part.mapDataUrl ? await loadImageTextureAsync(part.mapDataUrl) : null;
          if (partTex) tempTexs.push(partTex);

          const mat = new THREE.MeshStandardMaterial({
            name: `${safeName}_Part${i + 1}`,
            color: new THREE.Color(partTex ? '#ffffff' : (part.color || '#ffffff')),
            map: partTex || null,
            roughness: 0.9,
            metalness: 0.0,
            side: THREE.FrontSide
          });
          slotMats.push(mat);
          tempMats.push(mat);
        }
      } else {
        if (primaryGeo && primaryGeo.attributes?.position?.count > 0) {
          const normPrimary = normalizeGeometry(primaryGeo);
          slotGeos.push(normPrimary);
          tempGeos.push(normPrimary);

          const baseMat = new THREE.MeshStandardMaterial({
            name: `${safeName}_Base`,
            color: new THREE.Color(customTex ? '#ffffff' : (obj.material?.color || '#d9dde6')),
            map: customTex || null,
            roughness: 0.92,
            metalness: 0.0,
            side: THREE.FrontSide
          });
          slotMats.push(baseMat);
          tempMats.push(baseMat);
        }

        if (accentGeo && accentGeo.attributes?.position?.count > 0) {
          const normAccent = normalizeGeometry(accentGeo);
          slotGeos.push(normAccent);
          tempGeos.push(normAccent);

          const accentMat = new THREE.MeshStandardMaterial({
            name: `${safeName}_Accent`,
            color: new THREE.Color(customTex ? '#ffffff' : (obj.material?.accentColor || '#4b6c8b')),
            map: customTex || null,
            roughness: 0.88,
            metalness: 0.0,
            side: THREE.FrontSide
          });
          slotMats.push(accentMat);
          tempMats.push(accentMat);
        }
      }

      const outlineEnabled = obj.outline?.enabled !== false && Number(obj.outline?.thickness || 0) > 0.0005;
      if (outlineEnabled && slotGeos.length > 0) {
        const combinedSurface = mergeParts(slotGeos);
        if (combinedSurface) {
          const hull = createInvertedHullGeometry(combinedSurface, Number(obj.outline.thickness));
          combinedSurface.dispose();
          const normHull = normalizeGeometry(hull);
          hull.dispose();

          if (normHull && normHull.attributes?.position?.count > 0) {
            slotGeos.push(normHull);
            tempGeos.push(normHull);

            const outlineMat = new THREE.MeshStandardMaterial({
              name: `${safeName}_Outline`,
              color: new THREE.Color(obj.outline?.color || '#0b0c10'),
              roughness: 1.0,
              metalness: 0.0,
              side: THREE.FrontSide
            });
            slotMats.push(outlineMat);
            tempMats.push(outlineMat);
          }
        }
      }

      if (primaryGeo) primaryGeo.dispose();
      if (accentGeo) accentGeo.dispose();

      if (slotGeos.length === 0) continue;

      const mergedMeshGeo = mergeGeometries(slotGeos, true);
      tempGeos.push(mergedMeshGeo);

      const mesh = new THREE.Mesh(
        mergedMeshGeo,
        slotMats.length === 1 ? slotMats[0] : slotMats
      );
      mesh.name = safeName;
      mesh.position.set(obj.position[0], obj.position[1], obj.position[2]);
      mesh.rotation.set(obj.rotation[0], obj.rotation[1], obj.rotation[2]);
      mesh.scale.set(obj.scale[0], obj.scale[1], obj.scale[2]);
      exportScene.add(mesh);
    }

    return await new Promise((resolve, reject) => {
      const exporter = new GLTFExporter();
      exporter.parse(
        exportScene,
        (result) => {
          const blob =
            result instanceof ArrayBuffer
              ? new Blob([result], { type: 'model/gltf-binary' })
              : new Blob([JSON.stringify(result)], { type: 'application/json' });

          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = filename;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1500);

          for (const g of tempGeos) g.dispose();
          for (const m of tempMats) m.dispose();
          for (const t of tempTexs) t.dispose();
          resolve({ bytes: blob.size, objectCount: exportScene.children.length, filename });
        },
        (err) => {
          for (const g of tempGeos) g.dispose();
          for (const m of tempMats) m.dispose();
          for (const t of tempTexs) t.dispose();
          reject(err instanceof Error ? err : new Error(String(err)));
        },
        { binary: true }
      );
    });
  } catch (err) {
    for (const g of tempGeos) g.dispose();
    for (const m of tempMats) m.dispose();
    for (const t of tempTexs) t.dispose();
    throw err;
  }
}
