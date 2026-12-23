import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApiRequest, sendJson } from './http-handlers.js';
import { DEFAULT_CONFIG } from './config.js';
import { loadInputsFromDir, runEngine } from './engine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const DEFAULT_INPUT_DIR = path.join(ROOT_DIR, 'sample-data', 'T067-PS-048-sample-data');
const DEFAULT_OUTPUT_DIR = path.join(ROOT_DIR, 'outputs');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.csv': 'text/csv; charset=utf-8',
};

function parseArgs(argv) {
  let port = Number(process.env.PORT || 3048);
  let input = DEFAULT_INPUT_DIR;
  let output = DEFAULT_OUTPUT_DIR;
  for (let i = 0; i < argv.length; i++) {
    if ((argv[i] === '--port' || argv[i] === '-p') && argv[i + 1]) {
      port = Number(argv[++i]);
    } else if ((argv[i] === '--input' || argv[i] === '-i') && argv[i + 1]) {
      input = path.resolve(argv[++i]);
    } else if ((argv[i] === '--output' || argv[i] === '-o') && argv[i + 1]) {
      output = path.resolve(argv[++i]);
    }
  }
  return { port, input, output };
}

const { port, input: inputDir, output: outputDir } = parseArgs(process.argv.slice(2));
const inputs = loadInputsFromDir(inputDir);
let currentConfig = { ...DEFAULT_CONFIG };
let currentResult = runEngine(inputs, currentConfig);

const context = {
  inputs,
  inputDir,
  outputDir,
  allowDiskExport: true,
  getConfig: () => currentConfig,
  getResult: () => currentResult,
  setState: (cfg, res) => {
    currentConfig = cfg;
    currentResult = res;
  },
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    const pathname = url.pathname;

    if (pathname.startsWith('/api/')) {
      const handled = await handleApiRequest(req, res, pathname, url, context);
      if (handled !== false) return;
      return sendJson(res, 404, { error: 'Not found' });
    }

    const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const resolved = path.resolve(PUBLIC_DIR, relPath);
    if (!resolved.startsWith(PUBLIC_DIR + path.sep) && resolved !== path.join(PUBLIC_DIR, 'index.html')) {
      res.writeHead(403);
      return res.end('Forbidden');
    }
    if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
      const ext = path.extname(resolved).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store',
      });
      return fs.createReadStream(resolved).pipe(res);
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  } catch (err) {
    console.error(err);
    sendJson(res, 500, { error: err.message || 'Internal server error' });
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`PS-048 Engine Console running at http://127.0.0.1:${port}`);
  console.log(`Input pack:  ${inputDir}`);
  console.log(`Output dir:  ${outputDir}`);
});
