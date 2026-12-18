// Super jump craters (neel_design_superjump.txt): where a super jump lands hard, a scorched, cracked bowl with a raised
// broken rim, laid on the ground as potholes.js lays its patches (the ground itself isn't reshaped). One instanced mesh,
// so every crater is one draw; at most MAX at once, the oldest going first, each sinking away after LIFE seconds.
import * as THREE from 'three/webgpu';
import { groundHeight, groundTilt, drawOver } from './terrain.js';
import { ROAD_LAYER_PULL } from './ground-lifts.js';

const MAX = 10;
const LIFE = 30; // seconds a crater lies before it starts to go
const FADE = 3; // seconds it takes to sink away

// A crater of radius 1: rings out from a dark scorched middle, up a bowl to a broken rim of dusty earth, down to the
// ground's own level at the edge, with cracks running out past it. Normals lean in, so the light reads a hollow.
function craterGeometry() {
  const N = 36;
  // [radius, height, colour] from the middle out
  const RINGS = [
    [0, 0.0, 0x1f1b18], [0.22, 0.01, 0x2a2420], [0.5, 0.04, 0x3d342c], [0.74, 0.1, 0x5a4e40],
    [0.88, 0.16, 0x857661], [0.96, 0.09, 0x6f6252], [1.0, 0.0, 0x5c5246]
  ];
  const pos = [], col = [], idx = [];
  const c = new THREE.Color();
  // each spoke's own reach, so the rim is broken rather than round
  const jag = Array.from({ length: N }, (_, i) => 0.9 + 0.2 * Math.abs(Math.sin(i * 12.9898) * 43758.5453 % 1));
  for (let r = 0; r < RINGS.length; r++) {
    const [rad, h, hex] = RINGS[r];
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2, k = r === 0 ? 0 : rad * (r >= 3 ? jag[i] : 1);
      pos.push(Math.cos(a) * k, h, Math.sin(a) * k);
      c.setHex(hex).multiplyScalar(0.9 + 0.2 * ((i * 7) % 5) / 4);
      col.push(c.r, c.g, c.b);
    }
  }
  for (let r = 0; r + 1 < RINGS.length; r++) {
    for (let i = 0; i < N; i++) {
      const a = r * N + i, b = r * N + (i + 1) % N, d = (r + 1) * N + i, e = (r + 1) * N + (i + 1) % N;
      idx.push(a, d, b, b, d, e);
    }
  }
  // cracks: thin dark wedges out across the ground from the rim
  for (let s = 0; s < 9; s++) {
    const a = s * 2.399 + 0.4, len = 1.35 + (s % 3) * 0.25, w = 0.05;
    const ux = Math.cos(a), uz = Math.sin(a), vx = -uz, vz = ux;
    const base = pos.length / 3;
    pos.push(ux * 0.92 + vx * w, 0.012, uz * 0.92 + vz * w, ux * 0.92 - vx * w, 0.012, uz * 0.92 - vz * w, ux * len, 0.012, uz * len);
    c.setHex(0x221d19);
    for (let k = 0; k < 3; k++) col.push(c.r, c.g, c.b);
    idx.push(base, base + 2, base + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function createCraters(scene) {
  const mat = drawOver(new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 }), ROAD_LAYER_PULL.patch);
  const mesh = new THREE.InstancedMesh(craterGeometry(), mat, MAX);
  mesh.name = 'SuperJumpCraters';
  mesh.receiveShadow = true;
  mesh.frustumCulled = false; // (a handful near the player; the bounds would change with every one)
  mesh.count = 0;
  scene.add(mesh);
  const craters = []; // { x, y, z, r, q, age }, oldest first
  const m = new THREE.Matrix4(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3();

  function write() {
    craters.forEach((c, i) => {
      const k = c.age > LIFE ? Math.max(0, 1 - (c.age - LIFE) / FADE) : 1;
      p.set(c.x, c.y, c.z);
      s.set(c.r * k, k, c.r * k);
      mesh.setMatrixAt(i, m.compose(p, c.q, s));
    });
    mesh.count = craters.length;
    mesh.instanceMatrix.needsUpdate = true;
  }

  return {
    // a crater at (x, y, z), the harder the landing (m/s) the bigger; `y` the surface landed on (a roof is kept flat)
    add(x, y, z, speed) {
      if (craters.length >= MAX) craters.shift();
      const r = Math.min(2.4, 1.3 + Math.max(0, speed - 15) * 0.08);
      const yaw = Math.random() * Math.PI * 2;
      const onGround = Math.abs(y - groundHeight(x, z)) < 0.5;
      const [pitch, roll] = onGround ? groundTilt(x, z, yaw, r * 2, r * 2) : [0, 0];
      e.set(-pitch, yaw, -roll, 'YXZ');
      craters.push({ x, y: y + 0.012, z, r, q: new THREE.Quaternion().setFromEuler(e), age: 0 });
      write();
    },
    update(dt) {
      if (!craters.length) return;
      for (const c of craters) c.age += dt;
      while (craters.length && craters[0].age > LIFE + FADE) craters.shift();
      write();
    },
    get count() { return craters.length; },
    dispose() { mesh.removeFromParent(); mesh.geometry.dispose(); mat.dispose(); }
  };
}
