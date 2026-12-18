// Play together: the one fixed layout every player's game and the room server read and write (neel_design.txt).
// Positions go as small binary packets with their shape fixed here, not as JSON, protobuf or gzip: nothing to look up
// or unpack on arrival, 22 bytes a player. The rare room messages (join, start, who's here) go as JSON text.

// The ways of getting around, by number: what a packet's mode byte means (the "vehicle-number -> vehicle" map)
export const MODES = ['person', 'car', 'cyclist', 'helicopter', 'kayak'];

export const MSG_STATE = 1; // a player to the server: where they are
export const MSG_PEER = 2; // the server to a player: where another player is
export const STATE_BYTES = 22; // [type u8][mode u8][seq u16][x f32][y f32][z f32][yaw i16][pitch i16][roll i16]
export const PEER_BYTES = 23; // [type u8][id u8][the same 21 bytes from mode on]

export const SEND_EVERY = 0.1; // seconds between a player's packets: 10 a second
export const RANGE = 100; // metres: a player's packets go only to the players this near them
export const MAX_PLAYERS = 16;

const ANGLE = 32767 / Math.PI; // an angle in -π..π as a whole number in -32767..32767

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// One player's packet, written into `out` (a reused 22-byte buffer)
export function writeState(out, s) {
  const v = new DataView(out.buffer, out.byteOffset, STATE_BYTES);
  v.setUint8(0, MSG_STATE);
  v.setUint8(1, s.mode);
  v.setUint16(2, s.seq & 0xffff, true);
  v.setFloat32(4, s.x, true);
  v.setFloat32(8, s.y, true);
  v.setFloat32(12, s.z, true);
  v.setInt16(16, Math.round(wrap(s.yaw) * ANGLE), true);
  v.setInt16(18, Math.round(wrap(s.pitch) * ANGLE), true);
  v.setInt16(20, Math.round(wrap(s.roll) * ANGLE), true);
  return out;
}

// Another player's packet, from the server: the bytes after the type and the id are the sender's own
export function readPeer(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    id: v.getUint8(1),
    mode: v.getUint8(2),
    seq: v.getUint16(3, true),
    x: v.getFloat32(5, true),
    y: v.getFloat32(9, true),
    z: v.getFloat32(13, true),
    yaw: v.getInt16(17, true) / ANGLE,
    pitch: v.getInt16(19, true) / ANGLE,
    roll: v.getInt16(21, true) / ANGLE
  };
}

// Room codes: five letters with nothing that reads as another (no I, L, O, 0 or 1)
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function makeRoomCode(random = Math.random) {
  let code = '';
  for (let i = 0; i < 5; i++) code += CODE_LETTERS[Math.floor(random() * CODE_LETTERS.length)];
  return code;
}
export const cleanRoomCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
