import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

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
