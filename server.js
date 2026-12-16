import express from 'express';
import path from 'node:path';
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
