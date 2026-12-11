import fs from 'fs';
import path from 'path';

export const settings = {
  dataDir: path.resolve(process.cwd(), 'data'),
  dbPath: path.resolve(process.cwd(), 'data', 'eporner_studio.db'),
  exportsDir: path.resolve(process.cwd(), 'exports'),
  uploadsDir: path.resolve(process.cwd(), 'uploads'),
  undoDir: path.resolve(process.cwd(), 'data', 'undo'),
  epornerApiBaseUrl: 'https://www.eporner.com/api/v2',
  epornerFeedsPageUrl: 'https://www.eporner.com/api/v2/feeds/',
  apiMinDelayMs: 350,
  apiTimeoutMs: 25_000,
  feedTimeoutMs: 120_000,
  apiMaxRetries: 5,
  port: process.env.NODE_ENV === 'production' ? Number(process.env.PORT || 3000) : 3000,
};

export function ensureDirectories(): void {
  fs.mkdirSync(settings.dataDir, {recursive: true});
  fs.mkdirSync(settings.exportsDir, {recursive: true});
  fs.mkdirSync(settings.uploadsDir, {recursive: true});
  fs.mkdirSync(settings.undoDir, {recursive: true});
}

ensureDirectories();
