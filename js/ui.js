import { state } from "./state.js";
import { $, escapeHtml, storageGet, typedName, stopTimer, isFreshPlayer } from "./util.js";
import { DIFFS } from "./constants.js";
import { sanitizeRoomCode } from "./rooms.js";

let helpOnOpen = null;
let helpOnClose = null;

export function setHelpPauseHandlers(onOpen, onClose) {
  helpOnOpen = onOpen;
  helpOnClose = onClose;
}

export function syncVisibilityUI() {
  const vis = (state.inLobby && state.lobbySettings?.visibility) || state.lobbyVisibility;
  document.querySelectorAll(".vis-seg button[data-vis]").forEach((b) =>
    b.classList.toggle("active", b.dataset.vis === vis)
  );
}

export function renderPublicLobbies() {
  const wrap = $("publicLobbiesList");
  if (!wrap) return;
  const entries = Object.entries(state.publicLobbies || {})
    .filter(([code]) => code !== sanitizeRoomCode(state.room))
    .map(([code, s]) => ({ code, hostName: (s && s.hostName) || "Player", diff: (s && s.diff) || "normal", round: (s && s.round) || 1 }))
    .sort((a, b) => a.hostName.localeCompare(b.hostName) || a.code.localeCompare(b.code));
  if (!entries.length) {
    wrap.innerHTML = `<div style="color:var(--muted); font-size:0.9rem; margin-bottom:12px;">No public lobbies yet.</div>`;
    return;
  }
  wrap.innerHTML = entries.map((e) => `
    <div class="public-row">
      <div>
        <div><strong>${escapeHtml(e.hostName)}</strong></div>
        <div class="meta">${escapeHtml(DIFFS[e.diff]?.label || e.diff)} · Round ${escapeHtml(e.round)}</div>
      </div>
      <button class="btn btn-ghost btn-join-public" type="button" data-join-code="${escapeHtml(e.code)}" style="padding:7px 12px;">Join</button>
    </div>`).join("");
}

export function syncDiffUI() {
  document.querySelectorAll(".diff-seg button[data-diff]").forEach((b) =>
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
    .filter(([, p]) => isFreshPlayer(p))
    .map(([id, p]) => ({ id, name: (p && p.name) || "Player" }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const html = players.length
    ? players.map((p) => {
        const selfStyle = p.id === state.clientId ? ' style="color:var(--good); font-weight:800;"' : "";
        return `<div${selfStyle}>${escapeHtml(p.name)}</div>`;
      }).join("")
    : `<div style="color:var(--muted);">No one here yet — create or join a lobby above.</div>`;
  document.querySelectorAll(".player-list").forEach((el) => { el.innerHTML = html; });
  updateWaitingDiagnostics();
}

export function updateWaitingDiagnostics() {
  const el = $("waitingRoomState");
  if (!el) return;
  const v = state.lastRoomVal;
  const players = Object.values(state.lobbyPlayers || {}).filter((p) => isFreshPlayer(p));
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

// Top-bar pills: room code only while joined to a lobby, round only
// while on an in-round screen (not home/lobby).
export function updatePills() {
  const inRound = state.currentScreen !== "scrHome" && state.currentScreen !== "scrMulti";
  $("pillRound").textContent = `ROUND ${state.round}`;
  $("pillRound").classList.toggle("hide", !inRound);
  $("pillScore").textContent = `SCORE ${state.totalScore}/${state.totalPossible}`;
  $("pillScore").classList.toggle("hide", state.mode === "multi" && state.totalPossible === 0);
  $("pillRoom").textContent = state.room;
  $("pillRoom").classList.toggle("hide", !(state.mode === "multi" && state.inLobby && sanitizeRoomCode(state.room)));
}

// Role buttons: a role taken by anyone is hidden for everyone else, and
// once you hold a role only yours remains (changing means a consensual
// swap). The swap button/banner reflect any pending request.
export function updateRoleUI() {
  const players = Object.entries(state.lobbyPlayers || {}).filter(([, p]) => isFreshPlayer(p));
  const mine = players.find(([id]) => id === state.clientId);
  const myRole = (mine && mine[1]?.role) || (state.inLobby ? state.fbRole : null) || "";
  const takenByOther = (role) => players.some(([id, p]) => id !== state.clientId && p?.role === role);

  $("btnMultiLooker").classList.toggle("hide", myRole === "picker" || takenByOther("looker"));
  $("btnMultiPicker").classList.toggle("hide", myRole === "looker" || takenByOther("picker"));

  const counterpart = players.find(([id, p]) =>
    id !== state.clientId && ((myRole === "looker" && p?.role === "picker") || (myRole === "picker" && p?.role === "looker")));
  state.swapTargetId = counterpart ? counterpart[0] : null;

  const rs = state.roleSwap;
  const swapPending = !!rs;
  $("btnSwapRequest").classList.toggle("hide", !(state.inLobby && myRole && counterpart) || swapPending);

  const banner = $("swapBanner");
  if (rs && rs.toId === state.clientId) {
    $("swapText").textContent = `${rs.fromName || "Another player"} wants to swap roles`;
    $("btnSwapAccept").classList.remove("hide");
    $("btnSwapDecline").classList.remove("hide");
    $("btnSwapCancel").classList.add("hide");
    banner.classList.remove("hide");
  } else if (rs && rs.fromId === state.clientId) {
    const target = players.find(([id]) => id === rs.toId);
    $("swapText").textContent = `Swap requested — waiting for ${target?.[1]?.name || "the other player"}…`;
    $("btnSwapAccept").classList.add("hide");
    $("btnSwapDecline").classList.add("hide");
    $("btnSwapCancel").classList.remove("hide");
    banner.classList.remove("hide");
  } else {
    banner.classList.add("hide");
  }
}

export function updateLobbyUI() {
  $("lobbyNotIn").classList.toggle("hide", state.inLobby);
  $("lobbyIn").classList.toggle("hide", !state.inLobby);
  $("hostSettings").classList.toggle("hide", !(state.inLobby && state.isHost));
  $("settingsReadonly").classList.toggle("hide", !state.inLobby || state.isHost);
  $("settingsReadonlyText").textContent = `${DIFFS[state.diff]?.label || state.diff} · Round ${state.round}`;
  $("lobbyRoles").classList.toggle("hide", !state.inLobby);
  syncVisibilityUI();
  $("lobbyCode").textContent = sanitizeRoomCode(state.room) || "—";
  const saved = storageGet("shortnote.name");
  if (saved && !typedName()) $("nameInput").value = saved;
  renderPlayerLists();
  updatePills();
  updateRoleUI();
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

  const onHome = screenId === "scrHome";
  $("topBar").classList.toggle("hide", onHome);

  updatePills();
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
