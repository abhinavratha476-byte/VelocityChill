const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, shell } = require('electron');
const { searchYouTubeAudio, resolveAudioStream, proxyAudioStream, fetchSyncedLyrics, fetchYouTubeOembed } = require('./musicSearch.cjs');

// Ensure WebGL2 GPU acceleration and instant music playback without autoplay lockouts
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-webgl');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

let mainWindow = null;
let loopbackServer = null;

function createLoopbackServer(distDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        const parsed = new URL(req.url || '/', 'http://127.0.0.1');

        if (parsed.pathname === '/api/music/search') {
          const q = (parsed.searchParams.get('q') || '').trim();
          const targetDur = Number(parsed.searchParams.get('targetDur') || '0') || 0;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          if (!q) {
            res.statusCode = 400;
            res.end(JSON.stringify({ results: [], error: 'Missing query' }));
            return;
          }
          try {
            const results = await searchYouTubeAudio(q, targetDur);
            res.statusCode = 200;
            res.end(JSON.stringify({ results }));
          } catch (err) {
            res.statusCode = 502;
            res.end(JSON.stringify({ results: [], error: err.message }));
          }
          return;
        }

        if (parsed.pathname === '/api/music/stream') {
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
          return;
        }

        if (parsed.pathname === '/api/music/meta') {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          const vid = (parsed.searchParams.get('v') || '').trim();
          if (!/^[a-zA-Z0-9_-]{11}$/.test(vid)) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: 'Invalid videoId' }));
            return;
          }
          const oem = await fetchYouTubeOembed(vid);
          if (oem) {
            res.statusCode = 200;
            res.end(JSON.stringify({ videoId: vid, title: oem.title, artist: oem.author, durationSec: 200 }));
            return;
          }
          const entry = await resolveAudioStream(vid);
          if (!entry) {
            res.statusCode = 404;
            res.end(JSON.stringify({ error: 'Track unavailable' }));
            return;
          }
          res.statusCode = 200;
          res.end(JSON.stringify({ videoId: entry.videoId, title: entry.title || '', artist: entry.author || '', durationSec: entry.durationSec || 200 }));
          return;
        }

        if (parsed.pathname === '/api/music/lyrics') {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          const data = await fetchSyncedLyrics({
            videoId: parsed.searchParams.get('v') || '',
            title: parsed.searchParams.get('title') || '',
            artist: parsed.searchParams.get('artist') || '',
            durationSec: Number(parsed.searchParams.get('dur') || '0') || 0,
          });
          res.statusCode = 200;
          res.end(JSON.stringify(data));
          return;
        }

        let relPath = decodeURIComponent(parsed.pathname);
        if (relPath === '/' || relPath === '') relPath = '/index.html';
        const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '').replace(/^[/\\]+/, '');
        let filePath = path.join(distDir, safePath);
        if (!filePath.startsWith(distDir)) {
          res.statusCode = 403;
          res.end('Forbidden');
          return;
        }

        if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
          filePath = path.join(distDir, 'index.html');
        }

        const stat = fs.statSync(filePath);
        const ext = path.extname(filePath).toLowerCase();
        res.statusCode = 200;
        res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
        res.setHeader('Content-Length', String(stat.size));
        res.setHeader('Accept-Ranges', 'bytes');

        const stream = fs.createReadStream(filePath);
        stream.on('error', () => {
          if (!res.headersSent) {
            res.statusCode = 500;
            res.end('Read error');
          }
        });
        stream.pipe(res);
      } catch (err) {
        if (!res.headersSent) {
          res.statusCode = 500;
          res.end(String(err));
        }
      }
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

async function createWindow() {
  const distDir = path.resolve(__dirname, '../dist');
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  let targetUrl = devUrl;

  if (!targetUrl) {
    const started = await createLoopbackServer(distDir);
    loopbackServer = started.server;
    targetUrl = `http://127.0.0.1:${started.port}/`;
  }

  const iconPath = path.resolve(__dirname, '../build/icon.ico');
  const win = new BrowserWindow({
    width: 1366,
    height: 768,
    minWidth: 960,
    minHeight: 540,
    title: 'Velocity Chill',
    backgroundColor: '#000000',
    autoHideMenuBar: true,
    show: false,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  win.setMenuBarVisibility(false);
  win.once('ready-to-show', () => win.show());

  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') {
      event.preventDefault();
      win.setFullScreen(!win.isFullScreen());
    } else if (input.key === 'Escape' && win.isFullScreen()) {
      event.preventDefault();
      win.setFullScreen(false);
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow = win;
  await win.loadURL(targetUrl);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => void createWindow());

  app.on('window-all-closed', () => {
    if (loopbackServer) {
      loopbackServer.close();
      loopbackServer = null;
    }
    app.quit();
  });
}
