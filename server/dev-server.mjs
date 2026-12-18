// The local test server: serves the game from Web/ and runs its rooms at /room/<CODE>, on one port, with nothing to
// install (Node 18+). On Cloudflare the rooms run in cloudflare/worker.js instead.
//   node server/dev-server.mjs            (then open http://localhost:8000)
//   PORT=9000 node server/dev-server.mjs
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Room, connectPlayer } from './room.js';
import { cleanRoomCode } from '../Web/js/net-protocol.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../Web');
const PORT = Number(process.env.PORT) || 8000;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.gz': 'application/gzip', '.bin': 'application/octet-stream' };

const rooms = new Map();
const roomFor = (code) => {
  let r = rooms.get(code);
  if (!r) { r = new Room(code, () => rooms.delete(code)); rooms.set(code, r); }
  return r;
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let file = path.normalize(path.join(ROOT, decodeURIComponent(url.pathname)));
  if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
  if (url.pathname.endsWith('/')) file = path.join(file, 'index.html');
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404).end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Content-Length': st.size });
    fs.createReadStream(file).pipe(res);
  });
});

// WebSocket, by hand: the handshake, then frames in and out (RFC 6455; browsers send small, masked, whole frames)
server.on('upgrade', (req, socket) => {
  const m = /^\/room\/([^/?]+)/.exec(req.url || '');
  const key = req.headers['sec-websocket-key'];
  if (!m || !key) { socket.destroy(); return; }
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.setNoDelay(true); // each packet out at once, not held back to be joined with the next

  const send = (data) => {
    if (socket.destroyed) return;
    const text = typeof data === 'string';
    const body = text ? Buffer.from(data) : Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    const n = body.length;
    const head = n < 126 ? Buffer.from([text ? 0x81 : 0x82, n])
      : n < 65536 ? Buffer.from([text ? 0x81 : 0x82, 126, n >> 8, n & 255])
      : null;
    if (!head) return; // nothing this big is ever sent
    socket.write(Buffer.concat([head, body]));
  };
  const conn = connectPlayer(roomFor(cleanRoomCode(m[1])), send);

  let buf = Buffer.alloc(0), closed = false;
  const close = () => { if (closed) return; closed = true; conn.close(); socket.destroy(); };
  socket.on('data', (chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    while (buf.length >= 2) {
      const op = buf[0] & 0x0f, masked = buf[1] & 0x80;
      let len = buf[1] & 0x7f, at = 2;
      if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); at = 4; }
      else if (len === 127) { close(); return; }
      if (!masked) { close(); return; }
      if (buf.length < at + 4 + len) return;
      const mask = buf.subarray(at, at + 4);
      const body = Buffer.from(buf.subarray(at + 4, at + 4 + len));
      for (let i = 0; i < len; i++) body[i] ^= mask[i & 3];
      buf = buf.subarray(at + 4 + len);
      if (op === 1) conn.text(body.toString('utf8'));
      else if (op === 2) conn.binary(new Uint8Array(body.buffer, body.byteOffset, body.length));
      else if (op === 8) { close(); return; }
      else if (op === 9) socket.write(Buffer.concat([Buffer.from([0x8a, body.length]), body])); // ping: pong
    }
  });
  socket.on('close', close);
  socket.on('error', close);
});

server.listen(PORT, () => console.log(`Go To Ann Arbor on http://localhost:${PORT} (rooms at ws://localhost:${PORT}/room/<CODE>)`));
