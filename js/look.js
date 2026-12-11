import { state } from "./state.js";
import { DIFFS } from "./constants.js";
import { $, stopTimer } from "./util.js";
import { showScreen } from "./ui.js";
import { buildBoard } from "./board.js";
import { openWritePhase } from "./note.js";

export function openLookReady() {
  buildBoard();
  state.note = "";
  $("lookReadyWarn").textContent = "";
  $("lookReadyWarn").classList.add("hide");
  showScreen("scrLookReady");
}

export function lookTick() {
  const cfg = DIFFS[state.diff];
  const left = Math.max(0, (state.lookEndsAt - Date.now()) / 1000);
  $("lookTimer").textContent = `${Math.ceil(left)}s`;
  $("lookBar").style.width = `${(left / cfg.seconds) * 100}%`;
  if (left <= 0) {
    openWritePhase();
  }
}

export function startLookTimer() {
  const cfg = DIFFS[state.diff];
  renderLookGrid();
  showScreen("scrLook");

  $("lookTimer").textContent = `${cfg.seconds}s`;
  $("lookBar").style.width = "100%";

  state.lookEndsAt = Date.now() + cfg.seconds * 1000;
  state.timerId = setInterval(lookTick, 80);
}

export function renderLookGrid() {
  const grid = $("lookGrid");
  grid.innerHTML = "";
  state.tiles.forEach((t, idx) => {
    const el = document.createElement("div");
    el.className = "tile";
    el.innerHTML = `
      <span class="tile-num">${idx + 1}</span>
      <div class="symbol ${t.cls}">${t.sym}</div>
      <div class="sym-label">${t.label}</div>
    `;
    grid.appendChild(el);
  });
}

export function pauseLookTimer() {
  if (state.currentScreen === "scrLook" && state.timerId && !state.helpPausedLook) {
    state.lookRemainingMs = Math.max(0, state.lookEndsAt - Date.now());
    stopTimer();
    state.helpPausedLook = true;
  }
}

export function resumeLookTimer() {
  if (state.helpPausedLook) {
    state.helpPausedLook = false;
    state.lookEndsAt = Date.now() + (state.lookRemainingMs || 0);
    if (state.currentScreen === "scrLook") {
      state.timerId = setInterval(lookTick, 80);
    }
  }
}
