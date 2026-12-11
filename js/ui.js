import { state } from "./state.js";
import { $, escapeHtml, stopTimer, isFreshPlayer, censorText } from "./util.js";
import { DIFFS } from "./constants.js";
import { sanitizeRoomCode } from "./rooms.js";
let helpOnOpen = null;
let helpOnClose = null;
export function setHelpPauseHandlers(onOpen, onClose) {
  helpOnOpen = onOpen;
  helpOnClose = onClose;
}
export function syncModeUI() {
  const mode = (state.inLobby && state.lobbySettings?.mode) || state.lobbySettingsMode || "classic";
  const classicRoundActive = state.classicRoundActive || (state.lastRoomVal && (state.lastRoomVal.status === "waiting" || state.lastRoomVal.status === "picking"));
  const relayRoundActive = state.relayActive && state.relay && state.relay.phase !== "reveal";
  const modeLocked = !!(classicRoundActive || relayRoundActive);
  document.querySelectorAll(".mode-seg button[data-mode]").forEach((b) => {
    b.classList.toggle("active", b.dataset.mode === mode);
    b.disabled = modeLocked;
  });
  $("maxPlayersWrap")?.classList.toggle("hide", mode !== "relay");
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
    .map(([code, s]) => ({ code, hostName: censorText((s && s.hostName) || "Player"), diff: (s && s.diff) || "normal", round: (s && s.round) || 1 }))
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
    .map(([id, p]) => ({ id, name: censorText((p && p.name) || "Player") }))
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
  const el = $("waitingDesc");
  if (!el) return;
  const v = state.lastRoomVal;
  const players = Object.values(state.lobbyPlayers || {}).filter((p) => isFreshPlayer(p));
  const looker = players.find((p) => p && p.role === "looker");
  if (!v || typeof v !== "object") {
    el.textContent = looker
      ? `${censorText(looker.name)} (Looker) is in the lobby but hasn't started the round yet.`
      : `Waiting for Player 1 to join the lobby…`;
  } else if (v.status === "waiting") {
    el.textContent = `${looker ? censorText(looker.name) : "Player 1"} is looking / writing their note…`;
  } else if (v.status === "picking") {
    el.textContent = looker ? `Note received` : `Player 1 left the lobby. Waiting for them to return…`;
  } else {
    el.textContent = `Round finished`;
  }
}
export function updatePills() {
  const inRound = state.currentScreen !== "scrHome" && state.currentScreen !== "scrMulti";
  $("pillRound").textContent = `ROUND ${state.round}`;
  $("pillRound").classList.toggle("hide", !inRound);
  $("pillScore").textContent = `SCORE ${state.totalScore}/${state.totalPossible}`;
  $("pillScore").classList.toggle("hide", state.mode === "multi" && state.totalPossible === 0);
  $("pillRoom").textContent = state.room;
  $("pillRoom").classList.toggle("hide", !(state.mode === "multi" && state.inLobby && sanitizeRoomCode(state.room)));
}
export function updateRoleUI() {
  const players = Object.entries(state.lobbyPlayers || {}).filter(([, p]) => isFreshPlayer(p));
  const mine = players.find(([id]) => id === state.clientId);
  const presenceRole = (mine && mine[1]?.role) || "";
  if (state.inLobby && (presenceRole === "looker" || presenceRole === "picker")) {
    state.fbRole = presenceRole;
  }
  const takenByOther = (role) => players.some(([id, p]) => id !== state.clientId && p?.role === role);
  $("btnMultiLooker").classList.toggle("hide", takenByOther("looker"));
  $("btnMultiPicker").classList.toggle("hide", takenByOther("picker"));
  $("btnMultiLooker").classList.toggle("active", presenceRole === "looker");
  $("btnMultiPicker").classList.toggle("active", presenceRole === "picker");
  const roleEntries = players
    .filter(([, p]) => p?.role === "looker" || p?.role === "picker")
    .sort((a, b) => (a[1].role === b[1].role ? 0 : a[1].role === "looker" ? -1 : 1));
  const bothTaken = roleEntries.some(([, p]) => p.role === "looker") && roleEntries.some(([, p]) => p.role === "picker");
  const statusEl = $("roleStatus");
  if (roleEntries.length) {
    statusEl.innerHTML = roleEntries.map(([id, p]) => {
      const label = id === state.clientId ? "You" : censorText(p.name || "Player");
      const style = id === state.clientId ? ' style="color:var(--good)"' : "";
      return `<span${style}>${escapeHtml(label)}</span>: ${p.role === "looker" ? "Looker" : "Picker"}`;
    }).join(" · ") + (bothTaken && !state.isHost && state.lobbySettings?.mode !== "relay" ? " · Waiting for host to start" : "");
    statusEl.classList.remove("hide");
  } else {
    statusEl.innerHTML = "";
    statusEl.classList.add("hide");
  }
  const showClassicStart = !!(state.inLobby && state.isHost && state.lobbySettings?.mode !== "relay" && bothTaken);
  document.querySelectorAll(".btn-classic-start").forEach((b) => b.classList.toggle("hide", !showClassicStart));
  const counterpart = players.find(([id, p]) =>
    id !== state.clientId && ((presenceRole === "looker" && p?.role === "picker") || (presenceRole === "picker" && p?.role === "looker")));
  const swapVisible = !!(state.inLobby && presenceRole && counterpart);
  document.querySelectorAll(".btn-swap-roles").forEach((b) => b.classList.toggle("hide", !swapVisible));
}
export function renderChat() {
  const wrap = $("chatMessages");
  if (!wrap) return;
  const msgs = Object.entries(state.chatMessages || {}).sort(([a], [b]) => a.localeCompare(b)).slice(-100);
  wrap.innerHTML = msgs.map(([, m]) => {
    const self = m?.byId && m.byId === state.clientId;
    const style = self ? ' style="color:var(--good); font-weight:800;"' : "";
    return `<div><strong${style}>${escapeHtml(censorText(m?.name || "Player"))}</strong> ${escapeHtml(censorText(m?.text || ""))}</div>`;
  }).join("");
  wrap.scrollTop = wrap.scrollHeight;
}

export function updateChatVisibility() {
  const allowedScreens = ["scrMulti", "scrWaiting", "scrHandoff", "scrLookReady"];
  const inReveal = state.currentScreen === "scrPick" &&
    (state.relay?.phase === "reveal" || (state.mode === "multi" && state.picks && state.picks.length >= 3));
  const show = !!state.inLobby && (allowedScreens.includes(state.currentScreen) || inReveal);
  $("lobbyChat")?.classList.toggle("hide", !show);
  if (show) renderChat();
}

export function updateLobbyUI() {
  $("lobbyNotIn").classList.toggle("hide", state.inLobby);
  $("lobbyIn").classList.toggle("hide", !state.inLobby);
  $("btnLobbySettings").classList.toggle("hide", !(state.inLobby && state.isHost));
  $("settingsReadonly").classList.toggle("hide", !state.inLobby || state.isHost);
  const relayMode = state.lobbySettings?.mode === "relay";
  $("settingsReadonlyText").textContent = `${relayMode ? "Relay" : "Classic"} · ${DIFFS[state.diff]?.label || state.diff} · Round ${state.round} · Max ${relayMode ? (state.maxPlayers || 8) : 2}`;
  $("lobbyRoles").classList.toggle("hide", !state.inLobby || relayMode);
  $("btnRelayStart").classList.toggle("hide", !(state.inLobby && relayMode && state.isHost));
  syncVisibilityUI();
  syncModeUI();
  renderPlayerLists();
  updatePills();
  updateRoleUI();
  updateChatVisibility();
}
export function showScreen(screenId) {
  stopTimer();
  state.currentScreen = screenId;
  ["scrHome", "scrMulti", "scrLookReady", "scrLook", "scrWrite", "scrPass", "scrWaiting", "scrHandoff", "scrPick"]
    .forEach((id) => $(id).classList.toggle("hide", id !== screenId));
  const onHome = screenId === "scrHome";
  $("topBar").classList.toggle("hide", onHome);
  updatePills();
  updateChatVisibility();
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
