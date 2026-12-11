import { state } from "./state.js";
import { $, isFreshPlayer } from "./util.js";
import { showScreen, updateChatVisibility } from "./ui.js";
import { fbUpdateRoom, autoSwapRoles, advanceRoundAfterFinish } from "./rooms.js";
export function openPickPhase() {
  $("btnNextRound").textContent = "Next Round (Swap Roles) →";
  $("resultBanner").classList.add("hide");
  $("roundDoneBar").classList.add("hide");
  $("pickerNoteWrap").classList.remove("hide");
  $("pickerNoteText").textContent = state.note;
  renderPickUI();
  showScreen("scrPick");
}
export function finishRound(publish = true) {
  state.classicRoundActive = false;
  const hits = state.picks.filter((i) => state.targets.includes(i)).length;
  state.totalScore += hits;
  state.totalPossible += 3;
  $("pillScore").textContent = `SCORE ${state.totalScore}/${state.totalPossible}`;
  $("pillScore").classList.remove("hide");
  const banner = $("resultBanner");
  banner.className = "score-banner " + (hits === 3 ? "great" : hits === 2 ? "ok" : "low");
  $("resultText").textContent =
    hits === 3 ? "Perfect! 3 for 3!" :
    hits === 2 ? "Nice teamwork!" :
    hits === 1 ? "Close — 1 found!" : "Tough round — 0 found!";
  $("resultPts").textContent = `${hits} / 3`;
  banner.classList.remove("hide");
  $("roundDoneBar").classList.remove("hide");
  updateChatVisibility();
  if (publish && state.mode === "multi") {
    state.lastFinishedRound = state.round;
    fbUpdateRoom({
      round: state.round,
      diff: state.diff,
      status: "done",
      note: state.note,
      picks: [...state.picks],
      hits
    }).then(async (ok) => {
      if (!ok) console.warn("[firebase] result not confirmed delivered to Player 1");
      await autoSwapRoles("picker");
      await advanceRoundAfterFinish();
    });
  }
  return hits;
}
export function handlePick(idx) {
  if (state.mode === "multi" && state.lastFinishedRound === state.round) return;
  if (state.mode === "multi" && state.inLobby) {
    const lookerPresent = Object.values(state.lobbyPlayers || {}).some((p) => p?.role === "looker" && isFreshPlayer(p));
    if (!lookerPresent) return;
  }
  if (state.picks.length >= 3 || state.picks.includes(idx)) return;
  state.picks.push(idx);
  if (state.picks.length === 3) finishRound(true);
  renderPickUI();
}
export function renderPickUI() {
  const done = state.picks.length >= 3;
  const left = 3 - state.picks.length;
  $("picksLeft").textContent = done ? "Round complete" : `${left} pick${left === 1 ? "" : "s"} left`;
  const tList = $("targetsList");
  tList.innerHTML = "";
  state.targets.forEach((tIdx) => {
    const t = state.tiles[tIdx];
    const found = state.picks.includes(tIdx);
    const chip = document.createElement("div");
    chip.className = "target-chip" + (found ? " found" : "");
    chip.innerHTML = `<span class="${t.cls}" style="font-size:1.15rem;">${t.sym}</span><span>${t.label}</span>`;
    tList.appendChild(chip);
  });
  const grid = $("pickGrid");
  grid.innerHTML = "";
  state.tiles.forEach((t, idx) => {
    const picked = state.picks.includes(idx);
    const isTarget = state.targets.includes(idx);
    const showFace = picked || done;
    const el = document.createElement("div");
    el.className = "tile";
    if (!showFace) {
      el.classList.add("clickable");
      el.innerHTML = `<div class="tile-hidden-num">${idx + 1}</div>`;
      el.addEventListener("click", () => handlePick(idx));
    } else {
      if (picked && isTarget) el.classList.add("hit");
      else if (picked && !isTarget) el.classList.add("miss");
      else if (!picked && isTarget && done) el.classList.add("missed-target");
      el.innerHTML = `
        <span class="tile-num">${idx + 1}</span>
        <div class="symbol ${t.cls}">${t.sym}</div>
        <div class="sym-label">${t.label}</div>
      `;
    }
    grid.appendChild(el);
  });
}
