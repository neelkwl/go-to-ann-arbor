// Play together: the room's world seed (?seed= in the address, net.js puts it there) makes Math.random give the same
// numbers in the same order on every player's game, from before any of the game's code runs. Loaded as a plain script
// at the top of index.html. Without a seed, Math.random is left as it is.
(() => {
  const seed = new URLSearchParams(location.search).get('seed');
  if (seed === null || !/^\d+$/.test(seed)) return;
  let a = Number(seed) >>> 0;
  // mulberry32, as trees.js grows its trees
  Math.random = function seededRandom() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  window.__worldSeed = Number(seed) >>> 0;
})();
