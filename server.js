import express from 'express';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

app.use(express.json({ limit: '2mb' }));

let sharedAiClient = null;
function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  if (!sharedAiClient) {
    sharedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }
    });
  }
  return sharedAiClient;
}

function describeStyleLevel(styleLevel) {
  const s = Math.max(0, Math.min(100, Number(styleLevel) || 0));
  if (s <= 18) {
    return 'bold anime / comic cel-shaded 2D illustration style, crisp graphic shapes, clean flat color blocks, stylized ink outlines, vibrant game art texture';
  }
  if (s <= 42) {
    return 'stylized hand-painted anime and comic game texture, expressive brushwork, clear readable shapes, soft cel-inspired color separation';
  }
  if (s <= 68) {
    return 'semi-realistic painterly PBR game art texture, rich surface detail with balanced stylized readability and natural material depth';
  }
  if (s <= 88) {
    return 'detailed realistic material surface texture, fine natural grain, subtle micro-detail, authentic physical material appearance';
  }
  return 'photorealistic high-detail PBR albedo surface texture, crisp micro-surface realism, authentic real-world material photography look';
}

app.post('/api/textures/generate', async (req, res) => {
  try {
    const rawPrompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    if (!rawPrompt) {
      return res.status(400).json({ error: 'Bitte gib einen Textur-Prompt ein.' });
    }
    if (rawPrompt.length > 600) {
      return res.status(400).json({ error: 'Der Prompt ist zu lang (maximal 600 Zeichen).' });
    }

    const ai = getGeminiClient();
    if (!ai) {
      return res.status(503).json({
        error: 'Kein GEMINI_API_KEY konfiguriert. Bitte wähle unter Settings > Secrets einen API-Key aus.'
      });
    }

    const styleLevel = Math.max(0, Math.min(100, Number(req.body?.styleLevel ?? 30)));
    const seamless = req.body?.seamless !== false;
    const styleDesc = describeStyleLevel(styleLevel);

    const tilingInstruction = seamless
      ? 'Strictly seamless tileable repeating texture pattern where left connects cleanly to right and top connects cleanly to bottom with zero visible borders or seams.'
      : 'Full-frame edge-to-edge surface material texture filling the entire square canvas without borders, frames, or empty margins.';

    const fullPrompt = [
      `Create a flat 2D square surface texture map for 3D modeling: ${rawPrompt}.`,
      `Visual style (${styleLevel}/100 comic-to-realistic): ${styleDesc}.`,
      tilingInstruction,
      'Orthographic top-down flat surface view, even diffuse lighting, no perspective distortion, no 3D spheres or mockups, no text, no watermarks, no frames.'
    ].join(' ');

    const interaction = await ai.interactions.create({
      model: 'gemini-3.1-flash-lite-image',
      input: fullPrompt,
      response_format: {
        type: 'image',
        aspect_ratio: '1:1'
      },
      store: false
    });

    let imgData = interaction?.output_image?.data || null;
    let mimeType = interaction?.output_image?.mime_type || 'image/png';

    if (!imgData && Array.isArray(interaction?.steps)) {
      for (const step of interaction.steps) {
        if (step?.type === 'model_output' && Array.isArray(step.content)) {
          for (const block of step.content) {
            if (block?.type === 'image' && block.data) {
              imgData = block.data;
              mimeType = block.mime_type || 'image/png';
              break;
            }
          }
        }
        if (imgData) break;
      }
    }

    if (!imgData) {
      return res.status(502).json({
        error: 'Das Modell hat kein Bild zurückgegeben. Bitte formuliere den Prompt etwas genauer.'
      });
    }

    return res.json({
      dataUrl: `data:${mimeType};base64,${imgData}`,
      mimeType
    });
  } catch (err) {
    const status = Number(err?.status || err?.statusCode) || 500;
    const msg = String(err?.message || err || 'Unbekannter Fehler');
    if (status === 403 || /PERMISSION_DENIED|API_KEY_INVALID/i.test(msg)) {
      return res.status(403).json({
        error: 'API-Key ungültig oder fehlende Berechtigung. Bitte prüfe deinen Key unter Settings > Secrets.'
      });
    }
    if (status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(msg)) {
      return res.status(429).json({
        error: 'API-Kontingent erreicht (429). Bitte warte kurz oder prüfe den API-Key unter Settings > Secrets.'
      });
    }
    return res.status(status >= 400 && status < 600 ? status : 500).json({
      error: `Textur-Generierung fehlgeschlagen: ${msg}`
    });
  }
});

// ---------------------------------------------------------------------------
// Deterministic Server-Side FFmpeg Video Encoder (MP4 / MOV, exact CFR)
// ---------------------------------------------------------------------------
const RENDER_TMP_ROOT = path.resolve(os.tmpdir(), 'aapimation-render-jobs');
const RENDER_JOB_TTL_MS = 15 * 60 * 1000;
const MAX_ACTIVE_RENDER_JOBS = 8;
const MAX_RENDER_FRAMES = 3600;
const ALLOWED_RENDER_FORMATS = new Set(['mp4', 'mov']);
const ALLOWED_RENDER_QUALITIES = new Set(['standard', 'high', 'cinema']);
const ALLOWED_IMAGE_EXTS = new Set(['png', 'jpg']);
const activeRenderJobs = new Map();

async function cleanupRenderJob(jobId) {
  const job = activeRenderJobs.get(jobId);
  if (!job) return;
  activeRenderJobs.delete(jobId);
  if (job.ffmpegProc && !job.ffmpegProc.killed) {
    try {
      job.ffmpegProc.kill('SIGKILL');
    } catch {
      // ignore
    }
  }
  if (job.dir && job.dir.startsWith(RENDER_TMP_ROOT + path.sep)) {
    try {
      await fs.rm(job.dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
}

const renderCleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [jobId, job] of activeRenderJobs.entries()) {
    if (now - job.lastActivity > RENDER_JOB_TTL_MS) {
      cleanupRenderJob(jobId);
    }
  }
}, 60 * 1000);
if (typeof renderCleanupTimer.unref === 'function') {
  renderCleanupTimer.unref();
}

function getValidatedRenderJob(jobId) {
  if (typeof jobId !== 'string' || !/^[0-9a-f-]{36}$/i.test(jobId)) return null;
  const job = activeRenderJobs.get(jobId);
  if (!job) return null;
  job.lastActivity = Date.now();
  return job;
}

app.post('/api/render/start', async (req, res) => {
  try {
    const format = String(req.body?.format || 'mp4').toLowerCase();
    const quality = String(req.body?.quality || 'high').toLowerCase();
    const imageExt = String(req.body?.imageExt || 'png').toLowerCase();
    const fps = Math.round(Number(req.body?.fps) || 24);
    const width = Math.round(Number(req.body?.width) || 1280);
    const height = Math.round(Number(req.body?.height) || 720);
    const totalFrames = Math.round(Number(req.body?.totalFrames) || 0);

    if (!ALLOWED_RENDER_FORMATS.has(format)) {
      return res.status(400).json({ error: 'Ungültiges Video-Format (erlaubt: mp4, mov).' });
    }
    if (!ALLOWED_RENDER_QUALITIES.has(quality)) {
      return res.status(400).json({ error: 'Ungültige Qualitätsstufe.' });
    }
    if (!ALLOWED_IMAGE_EXTS.has(imageExt)) {
      return res.status(400).json({ error: 'Ungültiges Einzelbild-Format.' });
    }
    if (!Number.isFinite(fps) || fps < 1 || fps > 120) {
      return res.status(400).json({ error: 'Ungültige Bildrate (1–120 FPS).' });
    }
    if (!Number.isFinite(width) || !Number.isFinite(height) || width < 128 || height < 128 || width > 3840 || height > 3840) {
      return res.status(400).json({ error: 'Ungültige Auflösung (128–3840 px).' });
    }
    if (!Number.isFinite(totalFrames) || totalFrames < 1 || totalFrames > MAX_RENDER_FRAMES) {
      return res.status(400).json({ error: `Ungültige Frame-Anzahl (1–${MAX_RENDER_FRAMES} Frames).` });
    }

    if (activeRenderJobs.size >= MAX_ACTIVE_RENDER_JOBS) {
      // Evict oldest inactive job if needed
      const oldest = [...activeRenderJobs.entries()].sort((a, b) => a[1].lastActivity - b[1].lastActivity)[0];
      if (oldest) await cleanupRenderJob(oldest[0]);
    }

    const jobId = crypto.randomUUID();
    await fs.mkdir(RENDER_TMP_ROOT, { recursive: true });
    const jobDir = path.resolve(RENDER_TMP_ROOT, jobId);
    if (!jobDir.startsWith(RENDER_TMP_ROOT + path.sep)) {
      return res.status(500).json({ error: 'Temp-Verzeichnis konnte nicht isoliert werden.' });
    }
    await fs.mkdir(jobDir, { recursive: true });

    activeRenderJobs.set(jobId, {
      id: jobId,
      dir: jobDir,
      format,
      quality,
      imageExt,
      fps,
      width,
      height,
      totalFrames,
      receivedFrames: 0,
      finishing: false,
      createdAt: Date.now(),
      lastActivity: Date.now(),
      ffmpegProc: null
    });

    return res.json({ jobId, format, fps, totalFrames });
  } catch (err) {
    console.error('[render/start]', err);
    return res.status(500).json({ error: 'Render-Start fehlgeschlagen.' });
  }
});

function hasValidImageMagicBytes(buf, ext) {
  if (!Buffer.isBuffer(buf) || buf.length < 32) return false;
  if (ext === 'png') {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (ext === 'jpg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  return false;
}

app.post(
  '/api/render/frame/:jobId/:frameIndex',
  express.raw({ type: ['application/octet-stream', 'image/png', 'image/jpeg'], limit: '24mb' }),
  async (req, res) => {
    try {
      const job = getValidatedRenderJob(req.params.jobId);
      if (!job || job.finishing) {
        return res.status(404).json({ error: 'Render-Auftrag nicht gefunden oder abgelaufen.' });
      }
      const idx = Number(req.params.frameIndex);
      if (!Number.isInteger(idx) || idx < 0 || idx >= job.totalFrames) {
        return res.status(400).json({ error: 'Ungültiger Frame-Index.' });
      }
      if (!hasValidImageMagicBytes(req.body, job.imageExt)) {
        return res.status(400).json({ error: 'Ungültige oder beschädigte Bilddaten.' });
      }

      const fileName = `frame_${String(idx + 1).padStart(6, '0')}.${job.imageExt}`;
      const framePath = path.resolve(job.dir, fileName);
      if (!framePath.startsWith(job.dir + path.sep)) {
        return res.status(400).json({ error: 'Ungültiger Dateipfad.' });
      }

      await fs.writeFile(framePath, req.body);
      job.receivedFrames += 1;
      return res.json({ ok: true, frameIndex: idx });
    } catch (err) {
      console.error('[render/frame]', err);
      return res.status(500).json({ error: 'Frame konnte nicht gespeichert werden.' });
    }
  }
);

app.post('/api/render/finish/:jobId', async (req, res) => {
  const jobId = req.params.jobId;
  const job = getValidatedRenderJob(jobId);
  if (!job) {
    return res.status(404).json({ error: 'Render-Auftrag nicht gefunden oder abgelaufen.' });
  }
  if (job.finishing) {
    return res.status(409).json({ error: 'Video wird bereits verarbeitet.' });
  }
  if (job.receivedFrames < 1) {
    await cleanupRenderJob(jobId);
    return res.status(400).json({ error: 'Keine Frames zum Encodieren vorhanden.' });
  }
  job.finishing = true;

  const inputPattern = path.resolve(job.dir, `frame_%06d.${job.imageExt}`);
  const outExt = job.format === 'mov' ? 'mov' : 'mp4';
  const outPath = path.resolve(job.dir, `output.${outExt}`);
  if (!outPath.startsWith(job.dir + path.sep) || !inputPattern.startsWith(job.dir + path.sep)) {
    await cleanupRenderJob(jobId);
    return res.status(500).json({ error: 'Ungültiger Ausgabepfad.' });
  }

  const is4K = Math.max(job.width, job.height) >= 2160;
  const crfMap = { standard: '22', high: '17', cinema: '13' };
  const presetMap = {
    standard: 'fast',
    high: is4K ? 'fast' : 'medium',
    cinema: is4K ? 'medium' : 'slow'
  };
  const crf = crfMap[job.quality] || '17';
  const preset = presetMap[job.quality] || 'medium';

  const args = [
    '-y',
    '-framerate',
    String(job.fps),
    '-start_number',
    '1',
    '-i',
    inputPattern,
    '-vf',
    'pad=ceil(iw/2)*2:ceil(ih/2)*2',
    '-c:v',
    'libx264',
    '-preset',
    preset,
    '-crf',
    crf,
    '-pix_fmt',
    'yuv420p',
    '-r',
    String(job.fps),
    '-vsync',
    'cfr',
    '-movflags',
    '+faststart',
    '-f',
    outExt === 'mov' ? 'mov' : 'mp4',
    outPath
  ];

  try {
    await new Promise((resolve, reject) => {
      const proc = spawn('ffmpeg', args, { shell: false, stdio: ['ignore', 'ignore', 'pipe'] });
      job.ffmpegProc = proc;
      let stderrTail = '';
      const encodeTimeout = setTimeout(() => {
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore
        }
        reject(new Error('Zeitüberschreitung beim Video-Encoding.'));
      }, 10 * 60 * 1000);
      proc.stderr.on('data', (chunk) => {
        stderrTail = (stderrTail + chunk.toString('utf8')).slice(-1200);
      });
      proc.on('error', (err) => {
        clearTimeout(encodeTimeout);
        console.error('[render/finish] ffmpeg spawn error:', err);
        reject(new Error('Video-Encoder konnte nicht gestartet werden.'));
      });
      proc.on('close', (code) => {
        clearTimeout(encodeTimeout);
        job.ffmpegProc = null;
        if (code === 0) resolve();
        else {
          console.error('[render/finish] ffmpeg failed:', code, stderrTail);
          reject(new Error(`Video-Encoding fehlgeschlagen (Code ${code}).`));
        }
      });
    });

    const stat = await fs.stat(outPath);
    res.setHeader('Content-Type', outExt === 'mov' ? 'video/quicktime' : 'video/mp4');
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Cache-Control', 'no-store');

    const stream = createReadStream(outPath);
    let cleaned = false;
    const finishCleanup = () => {
      if (cleaned) return;
      cleaned = true;
      cleanupRenderJob(jobId);
    };
    res.on('finish', finishCleanup);
    res.on('close', finishCleanup);
    stream.on('error', (err) => {
      console.error('[render/finish] stream error:', err);
      finishCleanup();
      if (!res.headersSent) {
        res.status(500).json({ error: 'Video-Download fehlgeschlagen.' });
      }
    });
    stream.pipe(res);
  } catch (err) {
    await cleanupRenderJob(jobId);
    if (!res.headersSent) {
      return res.status(500).json({ error: err.message || 'Video-Encoding fehlgeschlagen.' });
    }
  }
});

app.post('/api/render/cancel/:jobId', async (req, res) => {
  const jobId = req.params.jobId;
  if (typeof jobId === 'string' && /^[0-9a-f-]{36}$/i.test(jobId)) {
    await cleanupRenderJob(jobId);
  }
  return res.json({ ok: true });
});

const staticOptions = {
  dotfiles: 'deny',
  setHeaders(res, filePath) {
    res.setHeader('Cache-Control', 'no-cache');
    if (filePath.endsWith('.glb') || filePath.endsWith('.vrm')) {
      res.setHeader('Content-Type', 'model/gltf-binary');
    } else if (filePath.endsWith('.wasm')) {
      res.setHeader('Content-Type', 'application/wasm');
    }
  },
};

app.use('/css', express.static(path.join(__dirname, 'css'), staticOptions));
app.use('/src', express.static(path.join(__dirname, 'src'), staticOptions));
app.use('/vendor', express.static(path.join(__dirname, 'vendor'), staticOptions));

app.get(['/', '/index.html'], (_req, res) => {
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`AAPimation Server running at http://${HOST}:${PORT}/`);
});
