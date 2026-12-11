import { state } from "./state.js";
import { COLORS, SHAPES } from "./constants.js";

function makeRNG(seedStr) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let a = h >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(arr, rng) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function buildBoard() {
  const seed = `${state.room.toUpperCase()}::R${state.round}::${state.diff}`;
  const rng = makeRNG(seed);

  const deck = [];
  for (const c of COLORS) {
    for (const s of SHAPES) {
      deck.push({
        color: c.name,
        cls: c.cls,
        shape: s.name,
        sym: s.sym,
        label: `${c.name} ${s.name}`
      });
    }
  }

  state.tiles = shuffle(deck, rng).slice(0, 9);
  state.targets = shuffle([0, 1, 2, 3, 4, 5, 6, 7, 8], rng).slice(0, 3);
  state.picks = [];
}
