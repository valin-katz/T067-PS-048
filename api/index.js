import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApiRequest, sendJson } from '../src/http-handlers.js';
import { DEFAULT_CONFIG } from '../src/config.js';
import { loadInputsFromDir, runEngine } from '../src/engine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INPUT_DIR = path.resolve(__dirname, '..', 'sample-data', 'T067-PS-048-sample-data');
const inputs = loadInputsFromDir(INPUT_DIR);
const defaultConfig = { ...DEFAULT_CONFIG };
const defaultResult = runEngine(inputs, defaultConfig);

const context = {
  inputs,
  inputDir: 'sample-data/T067-PS-048-sample-data',
  outputDir: 'browser-download',
  allowDiskExport: false,
  getConfig: () => defaultConfig,
  getResult: () => defaultResult,
  setState: null,
};

export default async function handler(req, res) {
  try {
    const url = new URL(req.url || '/', `https://${req.headers.host || 'localhost'}`);
    const handled = await handleApiRequest(req, res, url.pathname, url, context);
    if (handled === false) {
      sendJson(res, 404, { error: 'Not found' });
    }
  } catch (err) {
    console.error(err);
    sendJson(res, 500, { error: err.message || 'Internal server error' });
  }
}
