// Play together: the other players, drawn with what the game already has (neel_design.txt 10-12). On foot, each is a
// person of the crowd's kind, all of them in one crowd drawn at once as the town's walkers are (pedestrians.js); in
// something, a copy of the player's own car, bike, helicopter or kayak (sharing its shapes and materials, so nothing
// new is compiled), with a rider posed on the bike and in the kayak. A name over each.
import * as THREE from 'three/webgpu';
import { PersonCrowd, PersonRig } from './pedestrians.js';
import { MAX_PLAYERS } from './net-protocol.js';

const KAYAK_HANDS = [new THREE.Vector3(0.62, 0.42, -0.08), new THREE.Vector3(0.02, 0.62, 0.24)];
const ground = (owner, x, z) => owner.personFloor(x, z);
const _v = new THREE.Vector3();

// The child of a copy that stands where `node` stands in what it was copied from
function pathTo(root, node) {
  const path = [];
  for (let n = node; n && n !== root; n = n.parent) path.unshift(n.parent.children.indexOf(n));
  return path;
}
const follow = (root, path) => path.reduce((n, i) => n?.children[i], root);

export function createRemotePlayers({ scene, cm }) {
  const crowd = new PersonCrowd(MAX_PLAYERS, { farDistance: 60 });
  crowd.meshes.forEach((m) => scene.add(m));
  const players = new Map(); // id -> { rig, mode, copies: {mode: {root, ...}}, label, crank, lastX, lastZ, seen }
  const tags = document.createElement('div');
  tags.className = 'net-tags';
  document.body.append(tags);

  // A copy of the player's own vehicle of this kind, with its lamps left out (a light more would rebuild shaders)
  function copyOf(mode) {
    const own = cm.entities[mode];
    if (!own?.mesh) return null;
    const root = own.mesh.clone();
    const copy = { root };
    if (mode === 'cyclist' && own.leanPivot) copy.lean = follow(root, pathTo(own.mesh, own.leanPivot));
    if (mode === 'kayak' && own.tiltPivot) copy.tilt = follow(root, pathTo(own.mesh, own.tiltPivot));
    if (mode === 'helicopter') {
      if (own.mainRotorPivot) copy.main = follow(root, pathTo(own.mesh, own.mainRotorPivot));
      if (own.tailRotorPivot) copy.tail = follow(root, pathTo(own.mesh, own.tailRotorPivot));
    }
    const lamps = [];
    root.traverse((o) => { if (o.isLight) lamps.push(o); });
    for (const l of lamps) { l.removeFromParent(); l.target?.removeFromParent(); }
    root.visible = false;
    scene.add(root);
    return copy;
  }

  function playerFor(id) {
    let p = players.get(id);
    if (p) return p;
    const label = document.createElement('div');
    label.className = 'net-tag';
    tags.append(label);
    p = { rig: new PersonRig({ seed: id * 7919, female: id % 2 === 0, hair: 0.2 + (id % 5) * 0.15 }), mode: '', copies: {}, label, crank: 0, lastX: NaN, lastZ: NaN };
    players.set(id, p);
    return p;
  }

  function drop(id) {
    const p = players.get(id);
    if (!p) return;
    for (const c of Object.values(p.copies)) c?.root.removeFromParent();
    p.label.remove();
    players.delete(id);
  }

  const seen = new Set();
  function update(dt, poses, camera, canvas) {
    seen.clear();
    crowd.begin();
    const rect = canvas.getBoundingClientRect();
    for (const s of poses) {
      seen.add(s.id);
      const p = playerFor(s.id);
      if (s.mode !== p.mode) {
        // into something else: the last one put away, the body placed afresh where they are now
        if (p.copies[p.mode]) p.copies[p.mode].root.visible = false;
        p.mode = s.mode;
        p.rig.placed = false;
        p.lastX = NaN;
      }
      const moved = Number.isFinite(p.lastX) ? Math.hypot(s.x - p.lastX, s.z - p.lastZ) : 0;
      p.lastX = s.x; p.lastZ = s.z;
      const dist = camera.position.distanceTo(_v.set(s.x, s.y, s.z));

      if (s.mode === 'person') {
        const floor = cm.personFloor(s.x, s.z);
        p.rig.update(dt, s.x, s.z, s.yaw, ground, cm, Math.max(0, s.y - floor));
        crowd.add(p.rig, dist);
      } else {
        const c = (p.copies[s.mode] ??= copyOf(s.mode));
        if (c) {
          c.root.visible = true;
          c.root.position.set(s.x, s.y, s.z);
          c.root.rotation.set(s.pitch, s.yaw, s.roll, 'YXZ');
          if (c.main) c.main.rotation.y += dt * 40;
          if (c.tail) c.tail.rotation.x += dt * 60;
          // (the scene doesn't place what's in it each frame, main.js matrixWorldAutoUpdate: what moves places itself)
          c.root.updateMatrixWorld();
          if (s.mode === 'cyclist' && c.lean) {
            p.crank += moved * 1.4;
            p.rig.ride(c.lean, p.crank, cm.entities.cyclist.bikeFrame);
            crowd.add(p.rig, dist);
          } else if (s.mode === 'kayak' && c.tilt) {
            p.rig.paddle(c.tilt, cm.entities.kayak.seat, KAYAK_HANDS, 0);
            crowd.add(p.rig, dist);
          }
        }
      }

      // their name, over them on screen
      _v.set(s.x, s.y + (s.mode === 'helicopter' ? 4.5 : s.mode === 'car' ? 2.4 : 2.1), s.z).project(camera);
      const on = _v.z < 1 && dist < 300 && Math.abs(_v.x) < 1.1 && Math.abs(_v.y) < 1.1;
      p.label.hidden = !on;
      if (on) {
        if (p.label.textContent !== s.name) p.label.textContent = s.name;
        p.label.style.transform = `translate(${rect.left + (_v.x + 1) * 0.5 * rect.width}px, ${rect.top + (1 - _v.y) * 0.5 * rect.height}px) translate(-50%, -100%)`;
      }
    }
    crowd.end();
    for (const id of players.keys()) if (!seen.has(id)) drop(id);
  }

  return {
    update,
    get count() { return players.size; },
    dispose() {
      for (const id of [...players.keys()]) drop(id);
      crowd.meshes.forEach((m) => m.removeFromParent());
      tags.remove();
    }
  };
}
