import { zipSync } from '../../vendor/three/jsm/libs/fflate.module.js';
import { saveBlobWithSettings } from '../export/fileIO.js';

function pickSupportedVideoMime() {
  if (typeof MediaRecorder === 'undefined') return null;
  const candidates = [
    { mime: 'video/mp4;codecs=avc1.42E01E', ext: '.mp4' },
    { mime: 'video/mp4', ext: '.mp4' },
    { mime: 'video/webm;codecs=vp9', ext: '.webm' },
    { mime: 'video/webm;codecs=vp8', ext: '.webm' },
    { mime: 'video/webm', ext: '.webm' }
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mime)) return c;
  }
  return { mime: 'video/webm', ext: '.webm' };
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

/**
 * Deterministic frame-by-frame Clip Renderer.
 * Supports:
 *   - 'video': WebM / MP4 via MediaRecorder with exact frame timing
 *   - 'png_zip': Lossless PNG frame sequence bundled into a .zip archive
 */
export async function renderAnimationClip(animViewport, subScene, options = {}, onProgress = null) {
  const {
    format = 'video', // 'video' | 'png_zip'
    fps = Math.max(1, Number(subScene?.timeline?.fps) || 24),
    width = 1280,
    height = 720,
    cameraSource = 'timeline', // 'timeline' | cameraId
    clipName = subScene?.title || 'AAPimation_Clip',
    fileSettings = {},
    signal = null
  } = options;

  const totalFrames = Math.max(1, Math.round(Number(subScene?.timeline?.durationFrames) || 120));
  const safeName = sanitizeBaseName(clipName);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = width;
  outCanvas.height = height;

  if (format === 'png_zip') {
    const zipEntries = {};
    for (let f = 0; f <= totalFrames; f++) {
      if (signal?.aborted) {
        return { cancelled: true };
      }
      animViewport.renderDeterministicFrameToCanvas(subScene, f, cameraSource, outCanvas);
      const pngBytes = await canvasToPngUint8(outCanvas);
      const fname = `frames/${safeName}_${String(f + 1).padStart(4, '0')}.png`;
      zipEntries[fname] = [pngBytes, { level: 0 }];
      if (onProgress) {
        onProgress(f + 1, totalFrames + 1, `Rendere Frame ${f + 1} / ${totalFrames + 1}...`);
      }
      // Yield briefly to keep UI responsive
      await sleep(0);
    }

    if (onProgress) {
      onProgress(totalFrames + 1, totalFrames + 1, 'Packe PNG-Sequenz (.zip)...');
    }
    const zipped = zipSync(zipEntries, { level: 0 });
    const blob = new Blob([zipped], { type: 'application/zip' });
    const saveRes = await saveBlobWithSettings(blob, {
      kind: 'export',
      fileSettings,
      overrideFileName: `${safeName}_${fps}fps_PNG.zip`,
      extension: '.zip',
      mimeType: 'application/zip',
      description: 'PNG-Sequenz (.zip)'
    });
    return {
      cancelled: saveRes.cancelled,
      location: saveRes.location,
      bytes: blob.size,
      frameCount: totalFrames + 1,
      fps,
      format: 'png_zip'
    };
  }

  // Video rendering via MediaRecorder
  const codec = pickSupportedVideoMime();
  if (!codec || typeof outCanvas.captureStream !== 'function') {
    throw new Error('Video-Aufnahme wird von diesem Browser nicht unterstützt — bitte PNG-Sequenz (.zip) wählen.');
  }

  const stream = outCanvas.captureStream(fps);
  const videoTrack = stream.getVideoTracks()[0];
  const chunks = [];
  const recorder = new MediaRecorder(stream, {
    mimeType: codec.mime,
    videoBitsPerSecond: width >= 1920 ? 8_000_000 : 5_000_000
  });

  const donePromise = new Promise((resolve, reject) => {
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };
    recorder.onerror = (ev) => reject(ev.error || new Error('Video-Encoding fehlgeschlagen'));
    recorder.onstop = () => resolve(new Blob(chunks, { type: codec.mime.split(';')[0] }));
  });

  const frameDelayMs = Math.max(12, Math.round(1000 / Math.max(1, fps)));
  recorder.start();

  try {
    for (let f = 0; f <= totalFrames; f++) {
      if (signal?.aborted) {
        recorder.stop();
        return { cancelled: true };
      }
      animViewport.renderDeterministicFrameToCanvas(subScene, f, cameraSource, outCanvas);
      if (videoTrack && typeof videoTrack.requestFrame === 'function') {
        videoTrack.requestFrame();
      }
      if (onProgress) {
        onProgress(f + 1, totalFrames + 1, `Rendere Video ${f + 1} / ${totalFrames + 1} (${fps} FPS)...`);
      }
      await sleep(frameDelayMs);
    }
  } finally {
    if (recorder.state !== 'inactive') {
      recorder.stop();
    }
    stream.getTracks().forEach((t) => t.stop());
  }

  const videoBlob = await donePromise;
  const saveRes = await saveBlobWithSettings(videoBlob, {
    kind: 'export',
    fileSettings,
    overrideFileName: `${safeName}_${fps}fps${codec.ext}`,
    extension: codec.ext,
    mimeType: codec.mime.split(';')[0],
    description: `Animations-Video (${codec.ext})`
  });

  return {
    cancelled: saveRes.cancelled,
    location: saveRes.location,
    bytes: videoBlob.size,
    frameCount: totalFrames + 1,
    fps,
    format: 'video',
    ext: codec.ext
  };
}
