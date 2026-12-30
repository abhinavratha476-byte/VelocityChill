import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin } from 'vite';

const require = createRequire(import.meta.url);
const { searchYouTubeAudio, resolveAudioStream, proxyAudioStream, fetchSyncedLyrics, fetchYouTubeOembed } = require('./electron/musicSearch.cjs') as {
  searchYouTubeAudio: (query: string, targetDurSec?: number) => Promise<Array<{ videoId: string }>>;
  resolveAudioStream: (videoId: string) => Promise<{
    videoId: string;
    title?: string;
    author?: string;
    durationSec?: number;
  } | null>;
  proxyAudioStream: (
    videoId: string,
    req: IncomingMessage,
    res: ServerResponse,
    opts?: { title?: string; artist?: string; fallbackQuery?: string; targetDurSec?: number }
  ) => Promise<void>;
  fetchSyncedLyrics: (q: {
    videoId?: string;
    title?: string;
    artist?: string;
    durationSec?: number;
  }) => Promise<{ lines: unknown[]; source: string }>;
  fetchYouTubeOembed: (videoId: string) => Promise<{ title: string; author: string } | null>;
};

function attachMusicApiMiddleware(middlewares: {
  use: (path: string, handler: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void;
}) {
  middlewares.use('/api/music/search', async (req, res) => {
    try {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');
      const q = (parsed.searchParams.get('q') || '').trim();
      const targetDur = Number(parsed.searchParams.get('targetDur') || '0') || 0;
      if (!q) {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ results: [], error: 'Missing query' }));
        return;
      }
      const results = await searchYouTubeAudio(q, targetDur);
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ results }));
    } catch (err) {
      res.statusCode = 502;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ results: [], error: (err as Error).message }));
    }
  });

  middlewares.use('/api/music/stream', async (req, res) => {
    try {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');
      const vid = (parsed.searchParams.get('v') || '').trim();
      const title = (parsed.searchParams.get('title') || '').trim();
      const artist = (parsed.searchParams.get('artist') || '').trim();
      const q = (parsed.searchParams.get('q') || '').trim();
      const dur = Number(parsed.searchParams.get('dur') || '0') || 0;
      if (!/^[a-zA-Z0-9_-]{11}$/.test(vid)) {
        res.statusCode = 400;
        res.end('Invalid videoId');
        return;
      }
      await proxyAudioStream(vid, req, res, { title, artist, fallbackQuery: q, targetDurSec: dur });
    } catch (err) {
      if (!res.headersSent) {
        res.statusCode = 502;
        res.end((err as Error).message);
      }
    }
  });

  middlewares.use('/api/music/lyrics', async (req, res) => {
    try {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');
      const data = await fetchSyncedLyrics({
        videoId: parsed.searchParams.get('v') || '',
        title: parsed.searchParams.get('title') || '',
        artist: parsed.searchParams.get('artist') || '',
        durationSec: Number(parsed.searchParams.get('dur') || '0') || 0,
      });
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(data));
    } catch (err) {
      res.statusCode = 502;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ lines: [], source: 'None', error: (err as Error).message }));
    }
  });

  middlewares.use('/api/music/meta', async (req, res) => {
    try {
      const parsed = new URL(req.url || '/', 'http://127.0.0.1');
      const vid = (parsed.searchParams.get('v') || '').trim();
      if (!/^[a-zA-Z0-9_-]{11}$/.test(vid)) {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: 'Invalid videoId' }));
        return;
      }
      const oem = await fetchYouTubeOembed(vid);
      if (oem) {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ videoId: vid, title: oem.title, artist: oem.author, durationSec: 200 }));
        return;
      }
      const entry = await resolveAudioStream(vid);
      if (!entry) {
        res.statusCode = 404;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: 'Track unavailable' }));
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          videoId: entry.videoId,
          title: entry.title || '',
          artist: entry.author || '',
          durationSec: entry.durationSec || 200,
        })
      );
    } catch (err) {
      res.statusCode = 502;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: (err as Error).message }));
    }
  });
}

function scanCarsRecursive(dir: string, baseDir: string, out: string[]) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      scanCarsRecursive(full, baseDir, out);
    } else if (/\.(glb|gltf)$/i.test(entry.name)) {
      out.push(path.relative(baseDir, full).replace(/\\/g, '/'));
    }
  }
}

function carModelsManifestPlugin(): Plugin {
  const virtualId = 'virtual:car-models';
  const resolvedVirtualId = '\0' + virtualId;

  return {
    name: 'velocity-chill-car-models',
    resolveId(id) {
      if (id === virtualId) return resolvedVirtualId;
      return null;
    },
    load(id) {
      if (id !== resolvedVirtualId) return null;
      const carsDir = path.resolve(__dirname, 'public/models/cars');
      const files: string[] = [];
      scanCarsRecursive(carsDir, carsDir, files);
      files.sort();
      return `export default ${JSON.stringify(files)};`;
    },
    configureServer(server) {
      attachMusicApiMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachMusicApiMiddleware(server.middlewares);
    },
  };
}

export default defineConfig({
  base: './',
  clearScreen: false,
  plugins: [carModelsManifestPlugin()],
  server: {
    port: 5173,
    strictPort: true,
    watch: {
      ignored: ['**/public/models/**', '**/release/**'],
    },
  },
  build: {
    target: ['es2022', 'chrome105'],
    minify: 'esbuild',
    sourcemap: false,
  },
});
