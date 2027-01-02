import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, normalize as normalizePath, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import QRCode from 'qrcode';
import { Room, rooms, sweep } from './room.js';
import { QUESTIONS } from './questions.js';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg' };
const HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:; frame-ancestors 'none'",
};

// Safari přehraje zvuk jen ze serveru, který umí poslat část souboru.
function sendAudio(req, res, body) {
  const headers = { ...HEADERS, 'Content-Type': TYPES['.mp3'], 'Cache-Control': 'public, max-age=86400', 'Accept-Ranges': 'bytes' };
  const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '') ?? [];
  if (!from && !to) { res.writeHead(200, { ...headers, 'Content-Length': body.length }); return res.end(body); }
  const start = from ? Number(from) : Math.max(0, body.length - Number(to));
  const end = from && to ? Math.min(Number(to), body.length - 1) : body.length - 1;
  if (start > end) { res.writeHead(416, { ...headers, 'Content-Range': `bytes */${body.length}` }); return res.end(); }
  const part = body.subarray(start, end + 1);
  res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${body.length}`, 'Content-Length': part.length });
  return res.end(part);
}

const server = http.createServer(async (req, res) => {
  const send = (status, body, type = 'text/plain; charset=utf-8', cache = 'no-cache') => {
    res.writeHead(status, { ...HEADERS, 'Content-Type': type, 'Cache-Control': cache });
    res.end(body);
  };
  try {
    const url = new URL(req.url, 'http://localhost');
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'Nepovolená metoda');
    if (url.pathname === '/zdravi') return send(200, 'ok');
    if (url.pathname === '/qr.svg') {
      const text = url.searchParams.get('t') ?? '';
      if (!/^https?:\/\/.{1,200}$/.test(text)) return send(400, 'Chybná adresa');
      return send(200, await QRCode.toString(text, { type: 'svg', margin: 1 }), 'image/svg+xml');
    }
    const path = normalizePath(decodeURIComponent(url.pathname)).replace(/^[/\\]+/, '') || 'index.html';
    if (path.startsWith('..') || !TYPES[extname(path)]) return send(404, 'Nenalezeno');
    const body = await readFile(join(PUBLIC, path));
    if (extname(path) === '.mp3') return sendAudio(req, res, body);
    return send(200, body, TYPES[extname(path)], extname(path) === '.woff2' ? 'public, max-age=31536000, immutable' : 'no-cache');
  } catch (err) {
    if (err instanceof URIError || err.code === 'ERR_INVALID_URL') return send(400, 'Chybná adresa');
    if (err.code !== 'ENOENT' && err.code !== 'EISDIR' && err.code !== 'ERR_INVALID_ARG_VALUE') console.error(err);
    return send(404, 'Nenalezeno');
  }
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 32 * 1024 });

wss.on('connection', (socket) => {
  socket.alive = true;
  socket.room = null;
  let created = 0; // nejvýš 10 založených místností za 10 sekund
  let budget = 120; // ochrana proti zahlcení: nejvýš 120 zpráv za 10 sekund
  const refill = setInterval(() => { budget = 120; created = 0; }, 10_000);
  const fail = (code, message) => socket.send(JSON.stringify({ type: 'error', code, message }));

  socket.on('pong', () => { socket.alive = true; });
  socket.on('error', () => {});
  socket.on('message', (data) => {
    if (--budget < 0) return socket.close(4008, 'Příliš mnoho zpráv');
    let msg;
    try { msg = JSON.parse(data); } catch { return undefined; }
    // Vadná zpráva jednoho klienta nesmí shodit server a s ním všechny hry.
    try { return receive(msg); } catch (err) { console.error('Vadná zpráva:', err.message); return undefined; }
  });
  function receive(msg) {
    if (!msg || typeof msg !== 'object') return undefined;
    if (msg.type === 'ping') return undefined;
    if (msg.type === 'create' || msg.type === 'join') {
      if (msg.type === 'create' && ++created > 10) return fail('full', 'Server je teď plný, zkuste to za chvíli.');
      if (socket.room) socket.room.leave(socket, false, msg.type === 'create');
      const room = msg.type === 'create' ? Room.create(msg) : rooms.get(typeof msg.code === 'string' ? msg.code.toUpperCase() : '');
      if (!room) return msg.type === 'create' ? fail('full', 'Server je teď plný, zkuste to za chvíli.') : fail('missing', 'Místnost s tímto kódem neexistuje nebo už skončila.');
      const problem = room.join(socket, msg);
      return problem ? fail('crowded', problem) : undefined;
    }
    if (msg.type === 'leave') return socket.room?.leave(socket, true);
    return socket.room?.handle(socket, msg);
  }
  socket.on('close', () => {
    clearInterval(refill);
    socket.room?.leave(socket);
  });
});

setInterval(() => {
  for (const socket of wss.clients) {
    if (!socket.alive) { socket.terminate(); continue; }
    socket.alive = false;
    socket.ping();
  }
  sweep();
}, 25_000).unref();

const port = Number(process.env.PORT) || 3000;
server.listen(port, '0.0.0.0', () => console.log(`Hra běží na http://localhost:${port} (${Object.entries(QUESTIONS).map(([lang, q]) => `${lang}: ${q.OPEN.length} otázek, ${q.YESNO.length} ano/ne`).join('; ')})`));
