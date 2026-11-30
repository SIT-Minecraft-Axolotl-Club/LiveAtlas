// Local preview server for the integrated map.sitmc.club site.
// Serves a built LiveAtlas dist directory, mocks the Dynmap backend files from
// map.sitmc.club (standalone/* + marker sets), proxies map tiles to the live
// server, and serves the pixel-campus real-scene app at /campus/.
//
// Usage:
//   node preview/server.mjs
//   PREVIEW_ROOT=dist CAMPUS_DIR=pixel-campus PORT=8123 node preview/server.mjs
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const root = path.resolve(process.env.PREVIEW_ROOT || path.join(repo, 'dist'));
const campus = path.resolve(process.env.CAMPUS_DIR || path.join(repo, 'pixel-campus'));
const port = Number(process.env.PORT || 8123);
const mapOrigin = (process.env.MAP_ORIGIN || 'https://map.sitmc.club').replace(/\/+$/, '');
const cacheDir = path.join(here, 'cache');

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.gz': 'application/gzip',
  '.bin': 'application/octet-stream',
  '.webmanifest': 'application/manifest+json',
};

function typeOf(file) {
  return types[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

async function sendFile(res, file, req) {
  let stat;
  try {
    stat = await fsp.stat(file);
  } catch {
    return false;
  }
  if (!stat.isFile()) return false;
  res.writeHead(200, {
    'Content-Type': typeOf(file),
    'Content-Length': stat.size,
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
  });
  if (req.method === 'HEAD') {
    res.end();
    return true;
  }
  fs.createReadStream(file).pipe(res);
  return true;
}

function safeJoin(base, relative) {
  const resolved = path.resolve(base, '.' + path.posix.normalize('/' + relative));
  return resolved.startsWith(path.resolve(base)) ? resolved : null;
}

async function proxyTile(req, res, pathname) {
  const cached = safeJoin(cacheDir, pathname);
  if (cached && await sendFile(res, cached, req)) return;
  try {
    const upstream = await fetch(mapOrigin + pathname, {headers: {accept: '*/*'}});
    if (!upstream.ok) {
      res.writeHead(upstream.status, {'Content-Type': 'text/plain'});
      res.end('upstream ' + upstream.status);
      return;
    }
    const buffer = Buffer.from(await upstream.arrayBuffer());
    if (cached) {
      await fsp.mkdir(path.dirname(cached), {recursive: true});
      await fsp.writeFile(cached, buffer);
    }
    res.writeHead(200, {
      'Content-Type': upstream.headers.get('content-type') || typeOf(pathname),
      'Content-Length': buffer.length,
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(req.method === 'HEAD' ? undefined : buffer);
  } catch (error) {
    res.writeHead(502, {'Content-Type': 'text/plain; charset=utf-8'});
    res.end('tile proxy failed: ' + error.message);
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    pathname = url.pathname;
  }

  if (pathname === '/__health') {
    res.writeHead(200, {'Content-Type': 'application/json'});
    res.end(JSON.stringify({root, campus, ok: fs.existsSync(root)}));
    return;
  }

  try {
    // Dynmap backend files fetched from the live site, stored under preview/.
    if (pathname === '/standalone/config.js') {
      if (await sendFile(res, path.join(here, 'standalone', 'config.js'), req)) return;
    }
    if (pathname.startsWith('/standalone/')) {
      const file = safeJoin(path.join(here, 'standalone'), pathname.slice('/standalone/'.length));
      if (file && await sendFile(res, file, req)) return;
    }
    if (pathname === '/tiles/_markers_/marker_world.json') {
      const file = path.join(here, 'tiles', '_markers_', 'marker_world.json');
      if (await sendFile(res, file, req)) return;
    }

    // Map tile requests: proxy to the live map (cached on disk).
    if (pathname.startsWith('/tiles/')) {
      await proxyTile(req, res, pathname);
      return;
    }

    // Pixel campus real-scene app.
    if (pathname === '/campus') {
      res.writeHead(301, {Location: '/campus/'});
      res.end();
      return;
    }
    if (pathname.startsWith('/campus/')) {
      const relative = pathname.slice('/campus/'.length);
      const file = safeJoin(campus, relative || 'index.html');
      if (file && await sendFile(res, file, req)) return;
      // SPA fallback only for extension-less routes; missing assets must 404 loudly.
      if (!path.extname(relative) && file) {
        if (await sendFile(res, path.join(campus, 'index.html'), req)) return;
      }
    }

    // Built LiveAtlas frontend.
    const relative = pathname === '/' ? 'index.html' : pathname.slice(1);
    const file = safeJoin(root, relative);
    if (file && await sendFile(res, file, req)) return;
    res.writeHead(404, {'Content-Type': 'text/plain; charset=utf-8'});
    res.end('not found: ' + pathname);
  } catch (error) {
    res.writeHead(500, {'Content-Type': 'text/plain; charset=utf-8'});
    res.end('preview server error: ' + (error && error.stack || error));
  }
});

const host = process.env.HOST || '0.0.0.0';
server.listen(port, host, () => {
  const nets = obj => Object.values(obj).flat().filter(item => item && item.family === 'IPv4' && !item.internal).map(item => item.address);
  const lan = nets(os.networkInterfaces());
  console.log(`preview: http://127.0.0.1:${port}`);
  if (lan.length) console.log(`  phone  = http://${lan[0]}:${port}`);
  console.log(`  root   = ${root}`);
  console.log(`  campus = ${campus}`);
  console.log(`  tiles  = ${mapOrigin} (cached in ${cacheDir})`);
});
