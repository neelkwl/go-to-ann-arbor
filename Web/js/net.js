// Play together (neel_design.txt): a room on a small server, joined by code; each player's game sends where they are
// 10 times a second and shows the other players near them, smoothed. The room's world seed is put in place before
// any game code runs (net-seed.js); this is the rest.
import { MODES, MSG_PEER, PEER_BYTES, STATE_BYTES, SEND_EVERY, writeState, readPeer, makeRoomCode, cleanRoomCode } from './net-protocol.js';

const DELAY = 0.1; // seconds others are shown behind: one packet's gap, so the next is always already here
const MAX_DELAY = 0.6; // (more for a player whose packets come further apart, up to this)
const HOLD = 0.25; // past the newest packet, keep them moving this long on their last heading, then stop
const GONE = 1.5; // no packet this long (out of range, or left): stop drawing them
const params = new URLSearchParams(location.search);
const now = () => performance.now() / 1000;
const lerpAngle = (a, b, t) => a + Math.atan2(Math.sin(b - a), Math.cos(b - a)) * t;

// Where the rooms are: ?server=wss://... (Cloudflare), else the server the page came from (server/dev-server.mjs)
function roomUrl(code) {
  const given = params.get('server');
  const base = given ? given.replace(/\/$/, '') : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
  return `${base}/room/${code}`;
}

// The page again, with the room in its address: the seed has to be in place before the game's code runs
function reloadInto(code, seed, host) {
  const p = new URLSearchParams(location.search);
  p.set('room', code);
  if (seed != null) p.set('seed', String(seed)); else p.delete('seed');
  if (host) p.set('host', '1'); else p.delete('host');
  location.search = p.toString();
}
function leaveRoom() {
  const p = new URLSearchParams(location.search);
  for (const k of ['room', 'seed', 'host']) p.delete(k);
  location.search = p.toString();
}

export function createNet({ log = () => {}, onRoom = () => {}, onRace = () => {} } = {}) {
  const code = cleanRoomCode(params.get('room'));
  const host = params.get('host') === '1';
  const seed = params.has('seed') ? Number(params.get('seed')) >>> 0 : null;
  const name = (() => { try { return localStorage.getItem('aa-net-name') || ''; } catch { return ''; } })();
  const state = { code, host, myId: 0, hostId: 0, started: false, players: [], status: code ? 'connecting' : 'off', error: '' };
  const peers = new Map(); // id -> { samples: [{t, mode, x, y, z, yaw, pitch, roll}], base, lastSeq, seen }
  const out = new Uint8Array(STATE_BYTES);
  const mine = { mode: 0, seq: 0, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };
  let ws = null, sent = 0, got = 0, reportIn = 10, lastTick = -1;
  const startedAt = now();

  const changed = () => onRoom({ ...state });

  if (code) {
    ws = new WebSocket(roomUrl(code));
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => ws.send(JSON.stringify({ t: 'join', name, create: host, seed }));
    ws.onmessage = (e) => {
      if (typeof e.data !== 'string') { receive(new Uint8Array(e.data)); return; }
      const msg = JSON.parse(e.data);
      if (msg.t === 'hello') {
        // a friend who joined by code alone gets the room's seed, and starts again with it
        if (msg.seed !== seed) { reloadInto(code, msg.seed, false); return; }
        state.myId = msg.id;
        state.status = 'in';
        log(`[net] in room ${code} as player ${msg.id}, world seed ${msg.seed}`);
      } else if (msg.t === 'room') {
        log(`[net] room ${code}: ${msg.players.map((p) => p.name).join(', ')}${msg.started ? ' (started)' : ''}`);
        state.hostId = msg.host;
        state.started = msg.started;
        state.players = msg.players;
        for (const id of peers.keys()) if (!msg.players.some((p) => p.id === id)) peers.delete(id);
      } else if (msg.t === 'race' || msg.t === 'results') {
        onRace(msg); // (races.js)
        return;
      } else if (msg.t === 'error') {
        state.status = 'error';
        state.error = msg.why;
        log(`[net] ${msg.why}`);
      }
      changed();
    };
    ws.onclose = () => {
      if (state.status !== 'error') { state.status = 'error'; state.error = 'Lost the connection to the room.'; }
      log(`[net] room closed: ${state.error}`);
      changed();
    };
  }

  function receive(bytes) {
    if (bytes.byteLength !== PEER_BYTES || bytes[0] !== MSG_PEER) return;
    const s = readPeer(bytes);
    if (s.id === state.myId || !MODES[s.mode]) return;
    const t = now();
    let p = peers.get(s.id);
    if (!p) { p = { samples: [], base: t - s.seq * SEND_EVERY, lastSeq: s.seq, seq: s.seq, seen: t }; peers.set(s.id, p); }
    // the sender's own clock: packet n was sent at n × 0.1 s (its sequence number unwrapped past 65535); `base` is
    // when that clock's zero was here, eased toward each arrival so it follows the network's own pace
    let step = (s.seq - p.lastSeq) & 0xffff;
    if (step > 0x8000 || (step === 0 && p.samples.length)) return; // older than one already here, or the same one
    p.seq += step;
    p.lastSeq = s.seq;
    const sentAt = p.seq * SEND_EVERY;
    const arrivedAt = t - sentAt;
    p.base += (arrivedAt < p.base ? 0.5 : 0.05) * (arrivedAt - p.base);
    s.t = sentAt;
    // how far apart this player's packets come (a slow game sends fewer than 10 a second): they're shown that far back
    const last = p.samples[p.samples.length - 1];
    if (last) p.gap = p.gap ? p.gap * 0.8 + (sentAt - last.t) * 0.2 : sentAt - last.t;
    p.samples.push(s);
    if (p.samples.length > 8) p.samples.shift();
    p.seen = t;
    got++;
  }

  // Each frame: send where this player is (10 a second), and say where everyone else is to be drawn. A packet's number
  // is the tenth of a second it's sent in, by the real clock (not the game's, which runs slow when frames do), so the
  // others place it in time rightly even when this game can't keep up 10 a second.
  function update(dt, me) {
    if (ws?.readyState === WebSocket.OPEN && state.myId && me) {
      const tick = Math.floor((now() - startedAt) / SEND_EVERY) & 0xffff;
      if (tick !== lastTick) {
        lastTick = tick;
        Object.assign(mine, me);
        mine.seq = tick;
        ws.send(writeState(out, mine));
        sent++;
      }
    }
    if ((reportIn -= dt) <= 0) {
      reportIn = 10;
      if (ws) log(`[net] last 10 s: ${sent} packets out (${sent * STATE_BYTES} bytes), ${got} in, ${peers.size} players near`);
      sent = got = 0;
    }
  }

  // Where each other player near enough is now: 0.1 s behind their newest packet, slid between the two around then
  const shown = [];
  function others() {
    shown.length = 0;
    const t = now();
    for (const [id, p] of peers) {
      if (t - p.seen > GONE) continue;
      // (how far back eases toward what their packets' spacing asks, at most 0.2 s a second: shown time never runs back)
      const want = Math.min(MAX_DELAY, Math.max(DELAY, (p.gap || DELAY) + 0.04));
      const step = 0.2 * Math.min(0.1, t - (p.shownAt ?? t));
      p.delay = (p.delay ?? want) + Math.max(-step, Math.min(step, want - (p.delay ?? want)));
      p.shownAt = t;
      const at = t - p.base - p.delay, list = p.samples;
      let a = list[0], b = list[0];
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i].t <= at) { a = list[i]; b = list[i + 1] || list[i]; break; }
      }
      const pose = { id, name: state.players.find((q) => q.id === id)?.name || '', mode: MODES[b.mode], x: b.x, y: b.y, z: b.z, yaw: b.yaw, pitch: b.pitch, roll: b.roll };
      if (a !== b && a.mode === b.mode) {
        const k = Math.min(1, Math.max(0, (at - a.t) / (b.t - a.t)));
        pose.x = a.x + (b.x - a.x) * k; pose.y = a.y + (b.y - a.y) * k; pose.z = a.z + (b.z - a.z) * k;
        pose.yaw = lerpAngle(a.yaw, b.yaw, k); pose.pitch = lerpAngle(a.pitch, b.pitch, k); pose.roll = lerpAngle(a.roll, b.roll, k);
      } else if (a === b && list.length > 1) {
        // past the newest (a late packet): on as they were going, for a moment
        const c = list[list.length - 2];
        if (c.mode === b.mode && b.t > c.t) {
          const k = Math.min(HOLD, at - b.t) / (b.t - c.t);
          if (k > 0) { pose.x += (b.x - c.x) * k; pose.y += (b.y - c.y) * k; pose.z += (b.z - c.z) * k; }
        }
      }
      shown.push(pose);
    }
    return shown;
  }

  return {
    state,
    update,
    others,
    host() {
      // (true randomness here: Math.random is the room's seeded one when already in a room, and would give the same code)
      const r = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
      reloadInto(makeRoomCode(r), crypto.getRandomValues(new Uint32Array(1))[0], true);
    },
    join(c) { c = cleanRoomCode(c); if (c) reloadInto(c, null, false); },
    start() { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'start' })); },
    // races (races.js): the host starts one from where they are to a finish; anyone tells the server they're in
    startRace(start, finish) { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'race', start, finish })); },
    finishRace(id) { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'finish', id })); },
    leave: leaveRoom,
    setName(n) { try { localStorage.setItem('aa-net-name', String(n).slice(0, 20)); } catch { /* private window */ } },
    name,
    dispose() { if (ws) { ws.onclose = null; ws.close(); } }
  };
}
