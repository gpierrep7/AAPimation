import { zipSync } from '../../vendor/three/jsm/libs/fflate.module.js';
import { saveBlobWithSettings } from '../export/fileIO.js';

function canvasToBlob(canvas, mimeType = 'image/png', quality = undefined) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob || null), mimeType, quality);
  });
}

function canvasToPngUint8(canvas) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        resolve(new Uint8Array(0));
        return;
      }
      blob.arrayBuffer().then((buf) => resolve(new Uint8Array(buf)));
    }, 'image/png');
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function sanitizeBaseName(name) {
  const clean = String(name || 'AAPimation_Clip')
    .replace(/[^\w\-äöüÄÖÜß]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  return clean || 'AAPimation_Clip';
}

async function readErrorMessage(res, fallback) {
  try {
    const data = await res.json();
    if (data?.error) return data.error;
  } catch {
    // ignore non-JSON body
  }
  return fallback;
}

/**
 * Deterministic frame-by-frame Clip Renderer.
 * Supports:
 *   - 'mp4': Server-side FFmpeg CFR H.264 (.mp4) — smooth exact-FPS playback
 *   - 'mov': Server-side FFmpeg CFR H.264 QuickTime (.mov)
 *   - 'png_zip': Lossless PNG frame sequence bundled into a .zip archive
 */
export async function renderAnimationClip(animViewport, subScene, options = {}, onProgress = null) {
  const maxDur = Math.max(1, Math.round(Number(subScene?.timeline?.durationFrames) || 120));
  const rawFormat = String(options.format || 'mp4').toLowerCase();
  const format = ['mp4', 'mov', 'png_zip'].includes(rawFormat) ? rawFormat : 'mp4';
  const fps = Math.max(1, Math.min(120, Math.round(Number(options.fps) || Number(subScene?.timeline?.fps) || 24)));
  const width = Math.max(128, Math.min(3840, Math.round(Number(options.width) || 1280)));
  const height = Math.max(128, Math.min(3840, Math.round(Number(options.height) || 720)));
  const quality = ['standard', 'high', 'cinema'].includes(options.quality) ? options.quality : 'high';
  const cameraSource = options.cameraSource || 'timeline';
  const clipName = options.clipName || subScene?.title || 'AAPimation_Clip';
  const fileSettings = options.fileSettings || {};
  const signal = options.signal || null;

  const startFrame = Math.max(0, Math.min(maxDur, Math.round(Number(options.startFrame ?? 0))));
  const endFrame = Math.max(startFrame, Math.min(maxDur, Math.round(Number(options.endFrame ?? maxDur))));
  const frameCount = endFrame - startFrame + 1;
  const safeName = sanitizeBaseName(clipName);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = width;
  outCanvas.height = height;

  // --- Mode 1: Lossless PNG sequence (.zip) ---
  if (format === 'png_zip') {
    const zipEntries = {};
    for (let i = 0; i < frameCount; i++) {
      if (signal?.aborted) {
        return { cancelled: true };
      }
      const timelineFrame = startFrame + i;
      animViewport.renderDeterministicFrameToCanvas(subScene, timelineFrame, cameraSource, outCanvas);
      const pngBytes = await canvasToPngUint8(outCanvas);
      const fname = `frames/${safeName}_F${String(timelineFrame).padStart(4, '0')}.png`;
      zipEntries[fname] = [pngBytes, { level: 0 }];
      if (onProgress) {
        onProgress(i + 1, frameCount + 1, `Rendere PNG ${i + 1} / ${frameCount} (Frame ${timelineFrame})...`);
      }
      await sleep(0);
    }

    if (onProgress) {
      onProgress(frameCount + 1, frameCount + 1, 'Packe PNG-Sequenz (.zip)...');
    }
    const zipped = zipSync(zipEntries, { level: 0 });
    const blob = new Blob([zipped], { type: 'application/zip' });
    const saveRes = await saveBlobWithSettings(blob, {
      kind: 'export',
      fileSettings,
      overrideFileName: `${safeName}_${fps}fps_F${startFrame}-${endFrame}_PNG.zip`,
      extension: '.zip',
      mimeType: 'application/zip',
      description: 'PNG-Sequenz (.zip)'
    });
    return {
      cancelled: saveRes.cancelled,
      location: saveRes.location,
      bytes: blob.size,
      frameCount,
      fps,
      format: 'png_zip',
      ext: '.zip'
    };
  }

  // --- Mode 2: Deterministic Server-Side FFmpeg Video (.mp4 / .mov, exact CFR) ---
  const is4K = Math.max(width, height) >= 2160;
  const usePngUpload = quality === 'cinema' || !is4K;
  const imageExt = usePngUpload ? 'png' : 'jpg';
  const uploadMime = usePngUpload ? 'image/png' : 'image/jpeg';
  const uploadJpgQuality = usePngUpload ? undefined : 0.96;

  let jobId = null;
  const cancelServerJob = async () => {
    if (!jobId) return;
    const id = jobId;
    jobId = null;
    try {
      await fetch(`/api/render/cancel/${encodeURIComponent(id)}`, { method: 'POST' });
    } catch {
      // ignore network error during cancel
    }
  };

  try {
    if (onProgress) {
      onProgress(0, 100, `Starte ${format.toUpperCase()}-Encoder (${width}×${height}, ${fps} FPS)...`);
    }

    const startRes = await fetch('/api/render/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        format,
        fps,
        quality,
        width,
        height,
        totalFrames: frameCount,
        imageExt
      }),
      signal
    });

    if (!startRes.ok) {
      const msg = await readErrorMessage(startRes, 'Video-Encoder konnte nicht gestartet werden.');
      throw new Error(msg);
    }
    const startData = await startRes.json();
    jobId = startData.jobId;

    // Render and stream every deterministic frame sequentially
    for (let i = 0; i < frameCount; i++) {
      if (signal?.aborted) {
        await cancelServerJob();
        return { cancelled: true };
      }

      const timelineFrame = startFrame + i;
      animViewport.renderDeterministicFrameToCanvas(subScene, timelineFrame, cameraSource, outCanvas);
      const frameBlob = await canvasToBlob(outCanvas, uploadMime, uploadJpgQuality);
      if (!frameBlob) {
        throw new Error(`Frame ${timelineFrame} konnte nicht erstellt werden.`);
      }

      const frameRes = await fetch(`/api/render/frame/${encodeURIComponent(jobId)}/${i}`, {
        method: 'POST',
        headers: { 'Content-Type': uploadMime },
        body: frameBlob,
        signal
      });
      if (!frameRes.ok) {
        const msg = await readErrorMessage(frameRes, `Frame ${i + 1} Upload fehlgeschlagen.`);
        throw new Error(msg);
      }

      if (onProgress) {
        const pct = Math.max(1, Math.min(88, Math.round(((i + 1) / frameCount) * 88)));
        onProgress(pct, 100, `Rendere Frame ${i + 1} / ${frameCount} (Timeline F${timelineFrame})...`);
      }
      await sleep(0);
    }

    if (signal?.aborted) {
      await cancelServerJob();
      return { cancelled: true };
    }

    if (onProgress) {
      onProgress(92, 100, `Encodiere flüssiges ${format.toUpperCase()} (${fps} FPS, H.264)...`);
    }

    const finishRes = await fetch(`/api/render/finish/${encodeURIComponent(jobId)}`, {
      method: 'POST',
      signal
    });
    if (!finishRes.ok) {
      const msg = await readErrorMessage(finishRes, `${format.toUpperCase()}-Encoding fehlgeschlagen.`);
      throw new Error(msg);
    }

    const videoBlob = await finishRes.blob();
    jobId = null; // server cleans up automatically on finish

    if (onProgress) {
      onProgress(100, 100, 'Speichere Video...');
    }

    const ext = format === 'mov' ? '.mov' : '.mp4';
    const mimeType = format === 'mov' ? 'video/quicktime' : 'video/mp4';
    const rangeTag = startFrame === 0 && endFrame === maxDur ? '' : `_F${startFrame}-${endFrame}`;
    const saveRes = await saveBlobWithSettings(videoBlob, {
      kind: 'export',
      fileSettings,
      overrideFileName: `${safeName}_${fps}fps${rangeTag}${ext}`,
      extension: ext,
      mimeType,
      description: `Animations-Video (${ext.toUpperCase()})`
    });

    return {
      cancelled: saveRes.cancelled,
      location: saveRes.location,
      bytes: videoBlob.size,
      frameCount,
      fps,
      format,
      ext
    };
  } catch (err) {
    await cancelServerJob();
    if (err?.name === 'AbortError' || signal?.aborted) {
      return { cancelled: true };
    }
    throw err;
  }
}
