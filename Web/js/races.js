// Races in a room (neel_design_races.txt): the host picks a finish and starts one from where they are; everyone in the
// room is put in their car, lined up two by two behind the start, held for 3, 2, 1 and let go together. A tall maize
// beam stands at the finish and the map's route leads to it; within FINISH_RADIUS of it this game tells the server,
// which keeps the clock and sends everyone the results as they come in.
import * as THREE from 'three/webgpu';
import { TELEPORT_LOCATIONS } from './city-config.js';
import { groundHeight } from './terrain.js';

// The finishes the host can pick: [teleport place, name]
export const RACE_FINISHES = [
  ['stadium', 'Michigan Stadium'], ['diag', 'the Diag'], ['mainst', 'Main Street'], ['kerrytown', 'Kerrytown'],
  ['gallup', 'Gallup Park'], ['crisler', 'Crisler Center'], ['amtrak', 'the Amtrak station'], ['arb', 'the Arb']
].filter(([key]) => TELEPORT_LOCATIONS[key]);

const FINISH_RADIUS = 25; // m from the finish that counts as in
const SHOW_AFTER = 30; // s the results stay up after this player finishes
const now = () => performance.now() / 1000;
const clock = (s) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const far = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);
const place = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function createRaces({ scene, cm, net, teleport, selectMode, setWaypoint, mapOpen = () => false, notice = () => {}, log = () => {} }) {
  // the finish: a tall see-through column of maize light, seen over the rooftops from across town
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(4, 4, 360, 24, 1, true),
    new THREE.MeshBasicNodeMaterial({ color: 0xffcb05, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide })
  );
  beam.name = 'RaceFinish';
  beam.visible = false;
  scene.add(beam);

  const hud = document.createElement('div');
  hud.className = 'race-hud';
  hud.hidden = true;
  hud.innerHTML = '<div class="race-count"></div><div class="race-line"></div><ol class="race-results"></ol>';
  document.body.append(hud);
  const countEl = hud.querySelector('.race-count'), lineEl = hud.querySelector('.race-line'), listEl = hud.querySelector('.race-results');

  let race = null; // { id, finish, goAt, held, done, doneAt, results }
  let lastCount = '';

  function lineUp(msg) {
    const slot = Math.max(0, msg.grid.indexOf(net.state.myId));
    const { x, z, heading: h } = msg.start;
    // two by two behind the start: left and right of its line, a car length and a gap back for each row
    const side = slot % 2 ? 1 : -1, row = Math.floor(slot / 2);
    const rx = -Math.cos(h), rz = Math.sin(h);
    if (cm.activeMode !== 'car') selectMode('car');
    teleport(x + rx * side * 2.6 - Math.sin(h) * row * 7, z + rz * side * 2.6 - Math.cos(h) * row * 7, h);
  }

  function onMessage(msg) {
    if (msg.t === 'race') {
      race = { id: msg.id, finish: msg.finish, goAt: now() + msg.in / 1000, held: true, done: false, doneAt: 0, results: [] };
      lineUp(msg);
      cm.resetInput();
      cm.keysSuspended = true;
      beam.position.set(msg.finish.x, groundHeight(msg.finish.x, msg.finish.z) + 175, msg.finish.z);
      beam.updateMatrixWorld(); // (the scene doesn't place what's in it each frame: main.js matrixWorldAutoUpdate)
      beam.visible = true;
      setWaypoint({ x: msg.finish.x, z: msg.finish.z, name: msg.finish.name });
      hud.hidden = false;
      listEl.innerHTML = '';
      log(`[race] ${msg.id}: to ${msg.finish.name}, ${msg.grid.length} racing, GO in ${(msg.in / 1000).toFixed(1)} s`);
    } else if (msg.t === 'results' && race && msg.id === race.id) {
      race.results = msg.results;
      listEl.innerHTML = msg.results.map((r) => `<li${r.id === net.state.myId ? ' class="me"' : ''}>${esc(r.name)} <span>${clock(r.time / 1000)}</span></li>`).join('');
      const last = msg.results[msg.results.length - 1];
      log(`[race] ${place(msg.results.length)}: ${last.name} in ${clock(last.time / 1000)}`);
    }
  }

  function update() {
    if (!race) return;
    const t = now(), e = cm.getActiveEntity();
    if (race.held) {
      // held at the line: nothing moves till GO
      if (e) { e.speed = 0; e.vx = e.vz = 0; }
      const left = race.goAt - t;
      const count = left > 3 ? 'Get ready' : String(Math.ceil(left));
      if (count !== lastCount) { countEl.textContent = lastCount = count; countEl.classList.remove('pop'); void countEl.offsetWidth; countEl.classList.add('pop'); }
      lineEl.textContent = `Race to ${race.finish.name}`;
      if (left <= 0) {
        race.held = false;
        cm.keysSuspended = mapOpen();
        countEl.textContent = lastCount = 'GO!';
        log(`[race] ${race.id}: GO`);
      }
      return;
    }
    if (t - race.goAt > 1.2 && lastCount === 'GO!') { countEl.textContent = lastCount = ''; }
    const p = e?.position;
    const d = p ? Math.hypot(p.x - race.finish.x, p.z - race.finish.z) : Infinity;
    if (!race.done) {
      lineEl.textContent = `Race to ${race.finish.name} · ${far(d)} · ${clock(t - race.goAt)}`;
      if (d < FINISH_RADIUS) {
        race.done = true;
        race.doneAt = t;
        net.finishRace(race.id);
        beam.visible = false;
        setWaypoint(null);
        notice('Finish!', 2);
        lineEl.textContent = `You finished · ${clock(t - race.goAt)}`;
      }
    } else if (t - race.doneAt > SHOW_AFTER) {
      hud.hidden = true;
      race = null;
    }
  }

  return {
    onMessage,
    update,
    // the host: a race from where they are now to one of RACE_FINISHES
    start(key) {
      const loc = TELEPORT_LOCATIONS[key], name = RACE_FINISHES.find(([k]) => k === key)?.[1];
      const e = cm.getActiveEntity();
      if (!loc || !name || !e) return;
      net.startRace({ x: e.position.x, z: e.position.z, heading: e.heading }, { x: loc.x, z: loc.z, name });
    },
    get racing() { return !!race && !race.done; },
    dispose() {
      beam.removeFromParent(); beam.geometry.dispose(); beam.material.dispose();
      hud.remove();
    }
  };
}
