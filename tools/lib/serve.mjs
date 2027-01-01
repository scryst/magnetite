// What the site checks share besides pixels: finding Playwright, and serving a folder the
// way a browser needs it (tools/flickercheck.mjs, tools/tilecheck.mjs).
import { createServer } from 'node:http';
import { existsSync, statSync, createReadStream } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve, extname, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

// Playwright, wherever it lives, or null. Set PLAYWRIGHT_DIR to any folder with playwright
// installed.
export async function loadPlaywright() {
  const roots = [process.env.PLAYWRIGHT_DIR, process.cwd(), HERE].filter(Boolean);
  const require = createRequire(import.meta.url);
  for (const r of roots) {
    try { return require(require.resolve('playwright', { paths: [r] })); } catch { /* next */ }
  }
  try { return await import('playwright'); } catch { /* none */ }
  return null;
}

// A small static server: Range for video, no caching. `overrides` maps a path to HTML served
// in place of any file.
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.webm': 'video/webm', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.txt': 'text/plain' };
export function serve(root, overrides = {}) {
  const base = resolve(root);
  const server = createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (overrides[p] !== undefined) { res.writeHead(200, { 'content-type': TYPES['.html'], 'cache-control': 'no-store' }); return res.end(overrides[p]); }
    if (p.endsWith('/')) p += 'index.html';
    const file = normalize(join(base, p));
    if (file !== base && !file.startsWith(base + sep)) { res.writeHead(403); return res.end(); }
    if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); return res.end('not found'); }
    const size = statSync(file).size, type = TYPES[extname(file)] || 'application/octet-stream';
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    const head = { 'content-type': type, 'cache-control': 'no-store', 'accept-ranges': 'bytes' };
    if (range && (range[1] || range[2])) {
      const start = range[1] ? +range[1] : Math.max(0, size - +range[2]);
      const end = range[1] && range[2] ? Math.min(+range[2], size - 1) : size - 1;
      res.writeHead(206, { ...head, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
      return createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { ...head, 'content-length': size });
    createReadStream(file).pipe(res);
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, url: `http://127.0.0.1:${server.address().port}/` })));
}
