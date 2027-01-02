import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const assets = new Map(await Promise.all([
  ['/', 'index.html', 'text/html; charset=utf-8'],
  ['/styles.css', 'styles.css', 'text/css; charset=utf-8'],
  ['/app.js', 'app.js', 'text/javascript; charset=utf-8'],
  ['/studio.js', 'studio.js', 'text/javascript; charset=utf-8'],
  ['/sw.js', 'sw.js', 'text/javascript; charset=utf-8'],
  ['/manifest.webmanifest', 'manifest.webmanifest', 'application/manifest+json'],
  ['/crab.svg', 'crab.svg', 'image/svg+xml'],
  ['/media.bundle.js', 'media.bundle.js', 'text/javascript; charset=utf-8'],
  ['/nunito.woff2', 'nunito.woff2', 'font/woff2'],
  ['/nunito-license.txt', 'nunito-license.txt', 'text/plain'],
].map(async ([route, file, type]) => {
  const content = await readFile(new URL(`./public/${file}`, import.meta.url));
  const etag = `"${createHash('sha256').update(content).digest('hex')}"`;
  return [route, { type, content, etag }];
})));

const server = createServer((req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' https://*.ytimg.com https://*.twimg.com https://*.redd.it https://*.pinimg.com; media-src 'self' blob:; connect-src http://127.0.0.1:3001; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  res.setHeader('Referrer-Policy', 'no-referrer');
  const path = new URL(req.url, 'http://localhost').pathname;
  const asset = assets.get(path);
  if (!asset || !['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('Page not found.');
    return;
  }
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('ETag', asset.etag);
  if (req.headers['if-none-match'] === asset.etag) {
    res.writeHead(304);
    res.end();
    return;
  }
  res.writeHead(200, { 'Content-Type': asset.type, 'Content-Length': asset.content.length });
  res.end(req.method === 'HEAD' ? undefined : asset.content);
});

server.listen(PORT, HOST, () => console.log(`Video downloader website is running at http://${HOST}:${PORT}`));
