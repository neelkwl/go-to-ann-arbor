// A check of the rooms with fake players over real WebSockets: node server/test-room.mjs (starts its own server)
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { writeState, readPeer, STATE_BYTES, PEER_BYTES } from '../Web/js/net-protocol.js';

const PORT = 8765;
const srv = spawn(process.execPath, [fileURLToPath(new URL('./dev-server.mjs', import.meta.url))], { env: { ...process.env, PORT: String(PORT) }, stdio: 'pipe' });
await new Promise((r) => srv.stdout.once('data', r));

let failed = 0;
const ok = (cond, what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) failed++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function player(code, join) {
  const ws = new WebSocket(`ws://localhost:${PORT}/room/${code}`);
  ws.binaryType = 'arraybuffer';
  const p = { ws, texts: [], peers: [], hello: null, room: null, error: null };
  ws.onopen = () => ws.send(JSON.stringify({ t: 'join', ...join }));
  ws.onmessage = (e) => {
    if (typeof e.data !== 'string') { p.peers.push(new Uint8Array(e.data)); return; }
    const m = JSON.parse(e.data);
    if (m.t === 'hello') p.hello = m; else if (m.t === 'room') p.room = m; else if (m.t === 'error') p.error = m.why;
    else if (m.t === 'race') p.race = m; else if (m.t === 'results') p.results = m;
  };
  p.at = (x, z, seq = 1) => ws.send(writeState(new Uint8Array(STATE_BYTES), { mode: 1, seq, x, y: 2, z, yaw: 1, pitch: 0.1, roll: -0.1 }));
  return p;
}

try {
  const host = player('TEST1', { name: 'Host', create: true, seed: 12345 });
  await wait(150);
  ok(host.hello?.id === 1 && host.hello.seed === 12345, 'host makes the room and gets its seed');
  const friend = player('TEST1', { name: 'Friend' });
  await wait(150);
  ok(friend.hello?.seed === 12345, 'a friend joining by code gets the same seed');
  ok(host.room?.players.length === 2, 'both see two players');
  const nobody = player('NOPE9', { name: 'Lost' });
  await wait(150);
  ok(nobody.error?.includes('no room'), 'a wrong code is turned away');
  const taken = player('TEST1', { name: 'Again', create: true, seed: 1 });
  await wait(150);
  ok(taken.error?.includes('taken'), 'a code in use cannot be hosted again');

  // near: 50 m apart
  host.at(0, 0); friend.at(50, 0);
  await wait(100);
  host.at(1, 0, 2);
  await wait(150);
  const last = friend.peers.at(-1);
  ok(last?.byteLength === PEER_BYTES, `packets are ${PEER_BYTES} bytes (sent ${STATE_BYTES})`);
  const s = last && readPeer(last);
  ok(s && s.id === 1 && s.mode === 1 && s.x === 1 && Math.abs(s.yaw - 1) < 1e-3, 'a near player gets the position as sent');

  // far: 500 m apart
  friend.at(500, 0, 2);
  await wait(100);
  const before = friend.peers.length;
  host.at(2, 0, 3);
  await wait(150);
  ok(friend.peers.length === before, 'a player 500 m away gets nothing');
  friend.at(60, 0, 3);
  await wait(100);
  host.at(3, 0, 4);
  await wait(150);
  ok(friend.peers.length === before + 1, 'and starts getting it again once within 100 m');

  // start: no one joins after
  friend.ws.send(JSON.stringify({ t: 'start' }));
  await wait(100);
  ok(!host.room.started, 'only the host can start');
  host.ws.send(JSON.stringify({ t: 'start' }));
  await wait(150);
  ok(host.room.started && friend.room.started, 'the host starts it');
  const late = player('TEST1', { name: 'Late' });
  await wait(150);
  ok(late.error?.includes('already started'), 'no one can join once started');

  // races: only the host starts one; everyone hears it; no finishing before GO; times and places from the server
  const race = { start: { x: 0, z: 0, heading: 0 }, finish: { x: 500, z: 0, name: 'the Diag' } };
  friend.ws.send(JSON.stringify({ t: 'race', ...race }));
  await wait(150);
  ok(!friend.race, 'only the host can start a race');
  host.ws.send(JSON.stringify({ t: 'race', ...race }));
  await wait(150);
  ok(host.race?.in === 4000 && friend.race?.finish.name === 'the Diag' && friend.race.grid.length === 2, 'everyone is told about the race and the grid');
  friend.ws.send(JSON.stringify({ t: 'finish', id: friend.race.id }));
  await wait(150);
  ok(!friend.results, 'a finish before GO does not count');
  await wait(4000);
  friend.ws.send(JSON.stringify({ t: 'finish', id: friend.race.id }));
  await wait(300);
  host.ws.send(JSON.stringify({ t: 'finish', id: host.race.id }));
  friend.ws.send(JSON.stringify({ t: 'finish', id: friend.race.id }));
  await wait(200);
  const res = host.results?.results;
  ok(res?.length === 2 && res[0].name === 'Friend' && res[1].name === 'Host' && res[1].time > res[0].time, 'results come in order with server times, each player once');

  host.ws.close();
  await wait(150);
  ok(friend.room.host === 2 && friend.room.players.length === 1, 'the host leaving hands the room on');
  for (const p of [friend, nobody, taken, late]) p.ws.close();
} finally {
  srv.kill();
}
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
