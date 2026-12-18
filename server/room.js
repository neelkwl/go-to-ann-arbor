// One room: the host's "mini-server" (neel_design.txt). It knows nothing of how its players are connected: the local
// test server (dev-server.mjs) and Cloudflare (cloudflare/worker.js) each hand it players with a `send(data)`.
import { MSG_STATE, STATE_BYTES, PEER_BYTES, MSG_PEER, RANGE, MAX_PLAYERS } from '../Web/js/net-protocol.js';

const RANGE2 = RANGE * RANGE;
const RACE_COUNTDOWN = 4000; // ms from a race being started to GO: a moment to line up, then 3, 2, 1

export class Room {
  constructor(code, onEmpty = () => {}) {
    this.code = code;
    this.seed = null; // set by the host when they create the room
    this.started = false;
    this.hostId = 0;
    this.players = new Map(); // id -> { id, name, send, x, z, placed }
    this.onEmpty = onEmpty;
    this.out = new Uint8Array(PEER_BYTES); // reused for every packet passed on
  }

  // A new connection's first message, { t: 'join', name, create, seed }. Returns the player, or null after telling
  // them why not.
  join(send, msg) {
    const no = (why) => { send(JSON.stringify({ t: 'error', why })); return null; };
    if (msg.create) {
      if (this.seed !== null) return no('That room code is taken. Try hosting again.');
      if (!Number.isInteger(msg.seed)) return no('No world seed was given.');
      this.seed = msg.seed >>> 0;
    } else {
      if (this.seed === null) return no('There is no room with that code.');
      if (this.started) return no('That game has already started. Ask the host to make a new room.');
    }
    if (this.players.size >= MAX_PLAYERS) return no('That room is full.');
    let id = 1;
    while (this.players.has(id)) id++;
    const name = String(msg.name || '').trim().slice(0, 20) || `Player ${id}`;
    const p = { id, name, send, x: 0, z: 0, placed: false };
    this.players.set(id, p);
    if (!this.hostId) this.hostId = id;
    send(JSON.stringify({ t: 'hello', id, seed: this.seed, code: this.code }));
    this.tellEveryone();
    return p;
  }

  // Text from a joined player
  onText(p, msg) {
    if (msg.t === 'start' && p.id === this.hostId && !this.started) {
      this.started = true;
      this.tellEveryone();
    } else if (msg.t === 'race' && p.id === this.hostId) {
      this.startRace(msg);
    } else if (msg.t === 'finish') {
      this.finishRace(p, msg);
    }
  }

  // Races (neel_design_races.txt): the host names a finish and where the start is; everyone is told, lined up, and let
  // go together. The clock is the server's: GO is when it says, and each time is from then to when it heard the finish.
  startRace(msg) {
    const s = msg.start, f = msg.finish;
    const ok = (v) => Number.isFinite(v) && Math.abs(v) < 1e5;
    if (!s || !f || ![s.x, s.z, s.heading, f.x, f.z].every(ok)) return;
    const now = Date.now();
    this.race = {
      id: (this.race?.id || 0) + 1,
      goAt: now + RACE_COUNTDOWN,
      start: { x: s.x, z: s.z, heading: s.heading },
      finish: { x: f.x, z: f.z, name: String(f.name || 'the finish').slice(0, 40) },
      grid: [...this.players.keys()], // the order they line up in
      results: []
    };
    const r = this.race;
    const msgOut = JSON.stringify({ t: 'race', id: r.id, in: RACE_COUNTDOWN, start: r.start, finish: r.finish, grid: r.grid });
    for (const q of this.players.values()) q.send(msgOut);
  }

  finishRace(p, msg) {
    const r = this.race;
    if (!r || msg.id !== r.id || r.results.some((e) => e.id === p.id)) return;
    const time = Date.now() - r.goAt;
    if (time < 0) return;
    r.results.push({ id: p.id, name: p.name, time });
    const out = JSON.stringify({ t: 'results', id: r.id, results: r.results });
    for (const q of this.players.values()) q.send(out);
  }

  // A position packet: kept as where they are, and passed on as it came to everyone within RANGE of them
  onBinary(p, bytes) {
    if (bytes.byteLength !== STATE_BYTES || bytes[0] !== MSG_STATE) return;
    const v = new DataView(bytes.buffer, bytes.byteOffset, STATE_BYTES);
    const x = v.getFloat32(4, true), z = v.getFloat32(12, true);
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    p.x = x; p.z = z; p.placed = true;
    const out = this.out;
    out[0] = MSG_PEER;
    out[1] = p.id;
    out.set(bytes.subarray(1), 2);
    for (const q of this.players.values()) {
      if (q === p || !q.placed) continue;
      const dx = q.x - x, dz = q.z - z;
      if (dx * dx + dz * dz <= RANGE2) q.send(out);
    }
  }

  leave(p) {
    if (!p || !this.players.delete(p.id)) return;
    if (this.hostId === p.id) this.hostId = this.players.keys().next().value ?? 0;
    if (this.players.size === 0) {
      this.seed = null;
      this.started = false;
      this.hostId = 0;
      this.race = null;
      this.onEmpty();
      return;
    }
    this.tellEveryone();
  }

  tellEveryone() {
    const msg = JSON.stringify({
      t: 'room',
      host: this.hostId,
      started: this.started,
      players: [...this.players.values()].map((q) => ({ id: q.id, name: q.name }))
    });
    for (const q of this.players.values()) q.send(msg);
  }
}

// The text and binary messages of one connection, in the order they come, for a room
export function connectPlayer(room, send) {
  let player = null;
  return {
    text(raw) {
      let msg;
      try { msg = JSON.parse(raw); } catch { return; }
      if (!player) { if (msg?.t === 'join') player = room.join(send, msg); return; }
      room.onText(player, msg);
    },
    binary(bytes) { if (player) room.onBinary(player, bytes); },
    close() { room.leave(player); player = null; }
  };
}
