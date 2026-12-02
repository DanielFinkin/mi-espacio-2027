/**
 * Mi Espacio 2027 - Servidor Web Estático Nativo (Node.js)
 * Cero dependencias externas. Sirve el App Shell, módulos ES y recursos PWA (public/).
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');

const PORT = process.env.PORT || 3000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
};

function resolveStaticFile(reqUrl) {
  const safeRelative = reqUrl.replace(/^\/+/, '');
  const rootCandidate = path.resolve(__dirname, safeRelative);
  if (rootCandidate.startsWith(__dirname) && fs.existsSync(rootCandidate) && fs.statSync(rootCandidate).isFile()) {
    return rootCandidate;
  }

  const publicCandidate = path.resolve(PUBLIC_DIR, safeRelative);
  if (publicCandidate.startsWith(PUBLIC_DIR) && fs.existsSync(publicCandidate) && fs.statSync(publicCandidate).isFile()) {
    return publicCandidate;
  }

  return null;
}

const server = http.createServer((req, res) => {
  // Endpoint para recibir resultados de auditorías desde el navegador
  if (req.method === 'POST' && req.url === '/api/audit-result') {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      const outputPath = path.join(__dirname, 'tests', 'audit-output.json');
      fs.writeFileSync(outputPath, body, 'utf-8');
      console.log('[Mi Espacio 2027] Resultados de auditoría guardados en tests/audit-output.json');
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ received: true }));
    });
    return;
  }

  let reqUrl = (req.url || '/').split('?')[0];
  if (reqUrl === '/') {
    reqUrl = '/index.html';
  }

  const filePath = resolveStaticFile(reqUrl);
  if (!filePath) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(`404 Not Found: ${reqUrl}`);
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';

  const headers = {
    'Content-Type': contentType,
    'Cache-Control': 'no-cache',
    'Access-Control-Allow-Origin': '*'
  };
  if (reqUrl === '/sw.js') {
    headers['Service-Worker-Allowed'] = '/';
  }

  res.writeHead(200, headers);
  const stream = fs.createReadStream(filePath);
  stream.pipe(res);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[Mi Espacio 2027] App Web y PWA disponible en: http://localhost:${PORT}`);
  console.log(`[Mi Espacio 2027] Presiona Ctrl+C para detener.`);
});
