import { state } from "./state.js";
import { $, escapeHtml, storageGet, typedName, stopTimer } from "./util.js";
import { DIFFS } from "./constants.js";
import { sanitizeRoomCode } from "./rooms.js";
import { getFbInitState } from "./firebase-client.js";

let helpOnOpen = null;
let helpOnClose = null;

export function setHelpPauseHandlers(onOpen, onClose) {
  helpOnOpen = onOpen;
  helpOnClose = onClose;
}

export function setFbStatus(text, kind) {
  const el = $("fbStatus");
  if (!el) return;
  el.textContent = `Firebase: ${text}`;
  el.className = "fb-status " + (kind || "wait");
}

export function refreshFbStatus() {
  if (state.fbReady) setFbStatus("connected (Realtime Database)", "ok");
  else if (getFbInitState() === "loading") setFbStatus("connecting…", "wait");
  else setFbStatus("unavailable — Share Link / manual fallback still works", "bad");
}

export function syncDiffUI() {
  $("diffSeg").querySelectorAll("button").forEach((b) =>
    b.classList.toggle("active", b.dataset.diff === state.diff)
  );
}

export function showHandoffResult(v) {
  const hits = Number.isInteger(v.hits) ? v.hits : "?";
  const picks = Array.isArray(v.picks) ? v.picks.map((i) => i + 1).join(", ") : "?";
  $("handoffResultText").textContent = `${hits} / 3 found (picks: ${picks})`;
  $("handoffResult").classList.remove("hide");
}

export function renderPlayerLists() {
  const players = Object.entries(state.lobbyPlayers || {})
    .map(([id, p]) => ({ id, name: (p && p.name) || "Player", role: (p && p.role) || "" }))
    .sort((a, b) => {
      const rank = (r) => (r === "looker" ? 0 : r === "picker" ? 1 : 2);
      return rank(a.role) - rank(b.role) || a.name.localeCompare(b.name);
    });
  const html = players.length
    ? players.map((p) => {
        const roleLabel = p.role === "looker" ? "Player 1 · Looker" : p.role === "picker" ? "Player 2 · Picker" : "in lobby";
        const you = p.id === state.clientId ? " (you)" : "";
        return `<div>🟢 <strong>${escapeHtml(p.name)}</strong>${escapeHtml(you)} — ${escapeHtml(roleLabel)}</div>`;
      }).join("")
    : `<div style="color:var(--muted);">No one here yet — create or join a lobby above.</div>`;
  document.querySelectorAll(".player-list").forEach((el) => { el.innerHTML = html; });
  updateWaitingDiagnostics();
}

export function updateWaitingDiagnostics() {
  const el = $("waitingRoomState");
  if (!el) return;
  const v = state.lastRoomVal;
  const players = Object.values(state.lobbyPlayers || {});
  const looker = players.find((p) => p && p.role === "looker");
  if (!v || typeof v !== "object") {
    el.textContent = looker
      ? `Room ${sanitizeRoomCode(state.room)}: ${looker.name} (Looker) is in the lobby but hasn't started the round yet.`
      : `Room ${sanitizeRoomCode(state.room)}: no game started yet, and no Looker in the lobby.`;
  } else if (v.status === "waiting") {
    el.textContent = `Room found · Round ${v.round} · ${DIFFS[v.diff]?.label || v.diff} · ${looker ? looker.name : "Player 1"} is looking / writing their note…`;
  } else if (v.status === "picking") {
    el.textContent = `Note received · Round ${v.round}`;
  } else {
    el.textContent = `Round ${v.round} finished`;
  }
}

export function updateLobbyUI() {
  $("lobbyNotIn").classList.toggle("hide", state.inLobby);
  $("lobbyIn").classList.toggle("hide", !state.inLobby);
  $("lobbyCode").textContent = sanitizeRoomCode(state.room) || "—";
  const saved = storageGet("shortnote.name");
  if (saved && !typedName()) $("nameInput").value = saved;
  renderPlayerLists();
}

export function showScreen(screenId) {
  stopTimer();
  if (state.waitTimerId) {
    clearTimeout(state.waitTimerId);
    state.waitTimerId = null;
  }
  if (screenId === "scrWaiting") {
    $("waitingHint").classList.add("hide");
    state.waitTimerId = setTimeout(() => {
      if (state.currentScreen === "scrWaiting") $("waitingHint").classList.remove("hide");
    }, 25000);
  }
  state.currentScreen = screenId;
  ["scrHome", "scrMulti", "scrLookReady", "scrLook", "scrWrite", "scrPass", "scrWaiting", "scrHandoff", "scrPick"]
    .forEach((id) => $(id).classList.toggle("hide", id !== screenId));
  if (screenId === "scrMulti") refreshFbStatus();

  const onHome = screenId === "scrHome";
  $("topBar").classList.toggle("hide", onHome);

  $("pillRound").textContent = `ROUND ${state.round}`;
  $("pillScore").textContent = `SCORE ${state.totalScore}/${state.totalPossible}`;
  $("pillScore").classList.toggle("hide", state.mode === "multi" && state.totalPossible === 0);
  $("pillRoom").textContent = state.room;
  $("pillRoom").classList.toggle("hide", state.mode !== "multi" || !sanitizeRoomCode(state.room));
}

export function openHelp() {
  helpOnOpen?.();
  $("helpModal").classList.remove("hide");
  document.documentElement.style.overflow = "hidden";
  $("btnCloseHelp").focus();
}

export function closeHelp() {
  $("helpModal").classList.add("hide");
  document.documentElement.style.overflow = "";
  helpOnClose?.();
}
