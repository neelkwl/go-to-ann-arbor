// The game and its rooms on Cloudflare. The game's own files come from Web/ (wrangler.toml [assets]); each room code
// is one Durable Object, a small server of its own that lives while anyone is in it (the host's "mini-server"), with
// the same room rules as the local test server (../room.js).
//   cd server/cloudflare && npx wrangler deploy
import { Room, connectPlayer } from '../room.js';
import { cleanRoomCode } from '../../Web/js/net-protocol.js';

export default {
  async fetch(req, env) {
    const m = /^\/room\/([^/?]+)/.exec(new URL(req.url).pathname);
    if (!m) return env.ASSETS.fetch(req);
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    const code = cleanRoomCode(m[1]);
    return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(req);
  }
};

export class RoomObject {
  constructor(state) {
    this.state = state;
    this.room = null;
  }

  async fetch(req) {
    const code = cleanRoomCode(/^\/room\/([^/?]+)/.exec(new URL(req.url).pathname)?.[1]);
    this.room ??= new Room(code);
    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    const conn = connectPlayer(this.room, (data) => { try { server.send(data); } catch { /* already gone */ } });
    server.addEventListener('message', (e) => {
      if (typeof e.data === 'string') conn.text(e.data);
      else conn.binary(new Uint8Array(e.data));
    });
    server.addEventListener('close', () => conn.close());
    server.addEventListener('error', () => conn.close());
    return new Response(null, { status: 101, webSocket: client });
  }
}
