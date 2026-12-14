import { state } from "./state.js";
import { DIFFS } from "./constants.js";
import { $, storageGet, storageSet, storageRemove, typedName, isFreshPlayer, censorText } from "./util.js";
import { syncDiffUI, syncVisibilityUI, syncModeUI, renderPublicLobbies, renderChat, showHandoffResult, updateWaitingDiagnostics, updateLobbyUI, showScreen, setHelpPauseHandlers, openHelp, closeHelp } from "./ui.js";
import { sanitizeRoomCode, fbUpdateRoom, fbUnsubscribe, subscribeRoom, joinLobby, leaveLobby, getClientId, displayNameFor, lobbyPath, generateUniqueCode, randomRoomCode, setLobbySettings, subscribePublicLobbies, syncPublicLobby, autoSwapRoles, advanceRoundAfterFinish, sendChatMessage } from "./rooms.js";
import { initFirebase, fbReadyWithTimeout, fbUpdate } from "./firebase-client.js";
import { buildBoard } from "./board.js";
import { openLookReady, startLookTimer, pauseLookTimer, resumeLookTimer } from "./look.js";
import { openWritePhase, updateCharCount, lockNote } from "./note.js";
import { openPickPhase } from "./pick.js";
import { ensureRelaySubscription, stopRelay, startRelayRound, submitRelayNote, enterRelayWriteEarly } from "./party.js";
import { initTutorial } from "./tutorial.js";
function maybeEnterPickPhase() {
  if (state.fbRole !== "picker") return false;
  const v = state.lastRoomVal;
  if (!v || v.status !== "picking" || !v.note) return false;
  if (state.lastFinishedRound === v.round) return false;
  if (state.lobbySettings?.round && v.round < state.lobbySettings.round) return false;
  const lookerPresent = Object.values(state.lobbyPlayers || {}).some((p) => p?.role === "looker" && isFreshPlayer(p));
  if (!lookerPresent) return false;
  if (state.currentScreen === "scrPick" && state.note === String(v.note) && state.picks.length < 3) return true;
  state.note = String(v.note);
  buildBoard();
  openPickPhase();
  return true;
}
function maybeAdvanceFormerLooker() {
  if (state.currentScreen !== "scrHandoff" || state.fbRole !== "picker") return;
  const v = state.lastRoomVal;
  if (!v || v.status !== "done") return;
  if (state.formerLookerAdvanceTimer) return;
  state.formerLookerAdvanceTimer = setTimeout(() => {
    state.formerLookerAdvanceTimer = null;
    if (state.currentScreen === "scrHandoff" && state.fbRole === "picker") enterPickerWaiting();
  }, 2500);
}
function onRoomSnapshot(v) {
  if (!v || typeof v !== "object") {
    state.lastRoomVal = null;
    updateWaitingDiagnostics();
    return;
  }
  state.lastRoomVal = v;
  updateWaitingDiagnostics();
  syncModeUI();
  const round = Number(v.round) || state.round;
  const diff = DIFFS[v.diff] ? v.diff : state.diff;
  const key = `${round}|${v.status || ""}|${v.note || ""}|${v.hits ?? ""}`;
  if (key === state.fbLastKey) return;
  state.fbLastKey = key;
  if (state.fbRole === "picker") {
    if (v.status === "waiting" || v.status === "picking") state.classicRoundActive = true;
    state.round = Math.max(state.round || 0, round);
    state.diff = diff;
    syncDiffUI();
    if (v.status === "picking" && v.note) {
      state.note = String(v.note);
      if (!maybeEnterPickPhase() && (state.currentScreen === "scrMulti" || state.currentScreen === "scrWaiting")) {
        $("waitingDesc").textContent = "Player 1 left the lobby. Waiting for them to return…";
        showScreen("scrWaiting");
      }
    } else if (v.status === "done" && v.note) {
      return;
    } else {
      if (state.currentScreen === "scrMulti") showScreen("scrWaiting");
    }
  } else if (state.fbRole === "looker") {
    if (v.status === "waiting" && (state.currentScreen === "scrMulti" || state.currentScreen === "scrWaiting")) {
      const pickerPresent = Object.values(state.lobbyPlayers || {}).some((p) => p?.role === "picker" && isFreshPlayer(p));
      if (pickerPresent) startAsLooker();
    }
    if (v.status === "done" && v.note) {
      showHandoffResult(v);
      state.classicRoundActive = false;
      state.lastFinishedRound = round;
      advanceRoundAfterFinish();
      maybeAdvanceFormerLooker();
    }
  }
}
const subscribeOpts = {
  onSnapshot: onRoomSnapshot,
  onError: (err) => {
    console.warn("[firebase] room listener error:", err);
    if (state.fbRole === "picker" && state.currentScreen === "scrWaiting") {
      $("waitingDesc").textContent =
        "Couldn't connect to this lobby. Go back and try again.";
    }
  }
};
function handleLobbyPlayers() {
  updateLobbyUI();
  maybeEnterPickPhase();
  maybeAdvanceFormerLooker();
  const presenceRoleNow = state.lobbyPlayers?.[state.clientId]?.role || "";
  if (state.prevPresenceRole === "picker" && presenceRoleNow === "looker" && state.currentScreen === "scrWaiting") {
    startAsLooker();
  }
  state.prevPresenceRole = presenceRoleNow;
}
function handleChat() {
  renderChat();
}
async function handleSendChat() {
  const inp = $("chatInput");
  const raw = inp.value.trim();
  if (!raw || !state.inLobby) return;
  inp.value = "";
  const ok = await sendChatMessage(raw);
  const err = $("chatError");
  if (ok) {
    err.textContent = "";
    err.classList.add("hide");
  } else {
    err.textContent = "Couldn't send message.";
    err.classList.remove("hide");
  }
}
function handleLobbySettings() {
  const s = state.lobbySettings;
  if (!s) return;
  if (DIFFS[s.diff]) state.diff = s.diff;
  if (s.round) state.round = s.round;
  if (s.visibility === "public" || s.visibility === "private") state.lobbyVisibility = s.visibility;
  if (s.mode === "classic") state.maxPlayers = s.maxPlayers || 2;
  else if (s.maxPlayers) state.maxPlayers = s.maxPlayers;
  if (s.mode === "relay" || s.mode === "classic") state.lobbySettingsMode = s.mode;
  $("roundInput").value = state.round;
  syncDiffUI();
  updateLobbyUI();
  if (state.lobbySettingsMode === "classic" && s.roundStartedAt && s.roundStartedAt !== state.lastClassicStartAt) {
    state.lastClassicStartAt = s.roundStartedAt;
    if (state.fbRole === "looker") startAsLooker();
    else if (state.fbRole === "picker" && state.currentScreen === "scrMulti") enterPickerWaiting();
  }
  if (state.lobbySettingsMode === "relay") ensureRelaySubscription();
  else if (state.relayActive) stopRelay();
}
async function joinLobbyUI(role, opts = {}) {
  const ok = await joinLobby(role, {
    onPlayers: handleLobbyPlayers,
    onSettings: handleLobbySettings,
    onChat: handleChat,
    host: !!opts.host,
    visibility: opts.visibility || "private",
    mode: opts.mode || state.lobbySettingsMode || "classic",
    maxPlayers: opts.maxPlayers || state.maxPlayers || 8
  });
  updateLobbyUI();
  return ok;
}
document.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-diff]");
  if (!btn) return;
  state.diff = btn.dataset.diff;
  syncDiffUI();
  if (state.inLobby && state.isHost) setLobbySettings({ diff: state.diff });
});
document.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-vis]");
  if (!btn) return;
  state.lobbyVisibility = btn.dataset.vis;
  syncVisibilityUI();
  if (state.inLobby && state.isHost) {
    setLobbySettings({ visibility: state.lobbyVisibility }).then(() => syncPublicLobby());
  }
});
document.addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-join-code]");
  if (!btn) return;
  const code = sanitizeRoomCode(btn.dataset.joinCode);
  if (!code) return;
  state.room = code;
  $("roomInput").value = code;
  $("lobbyMsg").textContent = "";
  const joined = await joinLobbyUI("");
  if (!joined) $("lobbyMsg").textContent = "Lobby is full.";
});
document.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-mode]");
  if (!btn) return;
  state.lobbySettingsMode = btn.dataset.mode;
  if (state.lobbySettingsMode === "classic") state.maxPlayers = 2;
  syncModeUI();
  if (state.inLobby && state.isHost) {
    setLobbySettings({
      mode: state.lobbySettingsMode,
      maxPlayers: state.lobbySettingsMode === "classic" ? 2 : (state.maxPlayers || 8)
    });
  }
});
$("btnRelayStart").addEventListener("click", async () => {
  await ensureRelaySubscription();
  const started = await startRelayRound();
  if (!started) $("lobbyMsg").textContent = "Waiting for another player to join…";
});
$("roundInput").addEventListener("change", () => {
  state.round = Math.max(1, parseInt($("roundInput").value, 10) || 1);
  $("roundInput").value = state.round;
  if (state.inLobby && state.isHost) setLobbySettings({ round: state.round });
});
$("btnPassPlay").addEventListener("click", () => {
  state.mode = "pass";
  state.room = randomRoomCode();
  state.round = 1;
  state.totalScore = 0;
  state.totalPossible = 0;
  openLookReady();
});
$("btnMultiSetup").addEventListener("click", () => {
  state.mode = "multi";
  $("roomInput").value = state.room;
  $("roundInput").value = state.round;
  const savedName = storageGet("shortnote.name");
  if (savedName && !typedName()) $("nameInput").value = savedName;
  showScreen("scrMulti");
  updateLobbyUI();
});
$("nameInput").addEventListener("input", () => {
  const n = typedName();
  if (n) storageSet("shortnote.name", n);
  else storageRemove("shortnote.name");
  if (state.inLobby && state.fbReady) {
    state.myName = displayNameFor(state.fbRole);
    fbUpdate(`${lobbyPath()}/${getClientId()}`, { name: state.myName, updatedAt: Date.now() }).catch(() => {});
  }
});
$("nameInput").addEventListener("change", () => {
  $("nameInput").value = censorText($("nameInput").value);
  if (state.inLobby && state.isHost) {
    setLobbySettings({ hostName: displayNameFor(state.fbRole) }).then(() => syncPublicLobby());
  }
});
let settingsPopupContext = "create";
function openSettingsPopup(context) {
  settingsPopupContext = context;
  $("settingsTitle").textContent = context === "create" ? "Create Lobby" : "Lobby Settings";
  $("btnSettingsConfirm").textContent = context === "create" ? "Create Lobby" : "Save";
  $("settingsEditOnly").classList.toggle("hide", context !== "edit");
  if (context === "edit") {
    $("roundInput").value = state.round;
    $("maxPlayersSelect").value = String(state.maxPlayers || 8);
  }
  syncModeUI();
  syncVisibilityUI();
  $("settingsModal").classList.remove("hide");
  document.documentElement.style.overflow = "hidden";
}
function closeSettingsPopup() {
  $("settingsModal").classList.add("hide");
  document.documentElement.style.overflow = "";
}
$("btnCreateLobby").addEventListener("click", () => openSettingsPopup("create"));
$("btnLobbySettings").addEventListener("click", () => openSettingsPopup("edit"));
$("btnSettingsClose").addEventListener("click", closeSettingsPopup);
$("settingsModal").addEventListener("click", (e) => {
  if (e.target === $("settingsModal")) closeSettingsPopup();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("settingsModal").classList.contains("hide")) closeSettingsPopup();
});
$("btnSettingsConfirm").addEventListener("click", async () => {
  const maxPlayers = state.lobbySettingsMode === "classic" ? 2 : (parseInt($("maxPlayersSelect").value, 10) || 8);
  state.maxPlayers = maxPlayers;
  if (settingsPopupContext === "create") {
    closeSettingsPopup();
    await fbReadyWithTimeout(4000);
    const code = await generateUniqueCode();
    state.room = code;
    $("roomInput").value = code;
    $("lobbyMsg").textContent = "";
    await joinLobbyUI("", { host: true, visibility: state.lobbyVisibility, mode: state.lobbySettingsMode, maxPlayers });
    updateLobbyUI();
  } else {
    state.round = Math.max(1, parseInt($("roundInput").value, 10) || 1);
    $("roundInput").value = state.round;
    closeSettingsPopup();
    if (state.inLobby && state.isHost) {
      await setLobbySettings({ diff: state.diff, round: state.round, visibility: state.lobbyVisibility, mode: state.lobbySettingsMode, maxPlayers });
    }
    updateLobbyUI();
  }
});
$("btnJoinLobby").addEventListener("click", async () => {
  const code = sanitizeRoomCode($("roomInput").value);
  if (!code) {
    $("lobbyMsg").textContent = "Enter the lobby code Player 1 gave you first.";
    return;
  }
  state.room = code;
  $("roomInput").value = code;
  $("lobbyMsg").textContent = "";
  const joined = await joinLobbyUI("");
  if (!joined) $("lobbyMsg").textContent = "Lobby is full.";
  updateLobbyUI();
});
$("btnLeaveLobby").addEventListener("click", async () => {
  stopRelay();
  await leaveLobby();
      updateLobbyUI();
  $("lobbyMsg").textContent = "Left the lobby.";
});
async function startAsLooker() {
  if (state.startingLooker) return;
  state.startingLooker = true;
  state.mode = "multi";
  state.room = sanitizeRoomCode($("roomInput").value) || (await generateUniqueCode());
  $("roomInput").value = state.room;
  if (state.isHost) {
    state.round = Math.max(1, parseInt($("roundInput").value, 10) || 1);
    setLobbySettings({ round: state.round });
  } else if (state.lobbySettings?.round) {
    state.round = state.lobbySettings.round;
    $("roundInput").value = state.round;
  }
  fbUnsubscribe();
  state.fbRole = "looker";
  await joinLobbyUI("looker");
  let pickerPresent = Object.values(state.lobbyPlayers || {}).some((p) => p?.role === "picker" && isFreshPlayer(p));
  for (let attempt = 0; attempt < 3 && !pickerPresent; attempt++) {
    await new Promise((r) => setTimeout(r, 700));
    pickerPresent = Object.values(state.lobbyPlayers || {}).some((p) => p?.role === "picker" && isFreshPlayer(p));
  }
  if (!pickerPresent) {
    $("lobbyMsg").textContent = "Waiting for the other player…";
    state.startingLooker = false;
    showScreen("scrMulti");
    updateLobbyUI();
    return false;
  }
  await fbReadyWithTimeout(4000);
  if (state.fbReady) {
    await fbUpdateRoom({
      round: state.round,
      diff: state.diff,
      status: "waiting",
      note: null,
      picks: null,
      hits: null
    });
  }
  state.startingLooker = false;
  state.classicRoundActive = true;
  openLookReady();
  return true;
}
async function claimLookerRole() {
  state.mode = "multi";
  state.room = sanitizeRoomCode($("roomInput").value) || (await generateUniqueCode());
  $("roomInput").value = state.room;
  if (state.isHost) {
    state.round = Math.max(1, parseInt($("roundInput").value, 10) || 1);
    setLobbySettings({ round: state.round });
  } else if (state.lobbySettings?.round) {
    state.round = state.lobbySettings.round;
    $("roundInput").value = state.round;
  }
  fbUnsubscribe();
  state.fbRole = "looker";
  await joinLobbyUI("looker");
  await subscribeRoom(subscribeOpts);
  updateLobbyUI();
}
$("btnMultiLooker").addEventListener("click", claimLookerRole);
document.addEventListener("click", async (e) => {
  if (!e.target.closest(".btn-swap-roles")) return;
  const myRole = state.lobbyPlayers?.[state.clientId]?.role || state.fbRole || "";
  if (!myRole) return;
  await autoSwapRoles(myRole);
  if (state.fbRole === "picker") await enterPickerWaiting();
  else if (state.fbRole === "looker") {
    showScreen("scrMulti");
    updateLobbyUI();
  }
});
$("btnSendChat").addEventListener("click", handleSendChat);
$("chatInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") handleSendChat();
});
document.addEventListener("click", async (e) => {
  if (!e.target.closest(".btn-classic-start")) return;
  if (!state.isHost || !state.inLobby) return;
  await setLobbySettings({ roundStartedAt: Date.now(), round: state.round });
  await fbUpdateRoom({
    round: state.round,
    diff: state.diff,
    status: "waiting",
    note: null,
    picks: null,
    hits: null
  });
  if (state.fbRole === "looker") await startAsLooker();
  else if (state.fbRole === "picker") await enterPickerWaiting();
});
$("btnMultiPicker").addEventListener("click", async () => {
  const code = sanitizeRoomCode($("roomInput").value);
  if (!code) {
    $("lobbyMsg").textContent = "Create a lobby (Player 1) or enter Player 1's lobby code and tap Join first.";
    return;
  }
  state.mode = "multi";
  state.room = code;
  $("roomInput").value = code;
  state.round = Math.max(1, parseInt($("roundInput").value, 10) || 1);
  state.note = "";
  state.fbRole = "picker";
  state.lastRoomVal = null;
  await joinLobbyUI("picker");
  await subscribeRoom(subscribeOpts);
  updateLobbyUI();
});
async function enterPickerWaiting() {
  $("btnWaitingBack").classList.remove("hide");
  state.fbRole = "picker";
  await joinLobbyUI("picker");
  state.lastRoomVal = null;
  $("waitingDesc").textContent = `Connecting…`;
  showScreen("scrWaiting");
  updateLobbyUI();
  const subscribed = await subscribeRoom(subscribeOpts);
  if (!subscribed && state.currentScreen === "scrWaiting") {
    $("waitingDesc").textContent = "Couldn't connect to this lobby. Go back and try again.";
  }
}
$("btnWaitingBack").addEventListener("click", async () => {
  fbUnsubscribe();
  state.fbRole = null;
  state.lastRoomVal = null;
  await joinLobbyUI("");
  showScreen("scrMulti");
  updateLobbyUI();
});
$("btnStartLook").addEventListener("click", startLookTimer);
$("btnHideEarly").addEventListener("click", () => {
  if (state.relayActive) enterRelayWriteEarly();
  else openWritePhase();
});
function handleLockNote() {
  if (state.relayActive) submitRelayNote();
  else lockNote(() => subscribeRoom(subscribeOpts));
}
$("noteInput").addEventListener("input", updateCharCount);
$("noteInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") handleLockNote();
});
$("btnLockNote").addEventListener("click", handleLockNote);
$("btnStartPick").addEventListener("click", () => openPickPhase(true));
$("btnNextRound").addEventListener("click", async () => {
  if (state.relayActive) {
    const started = await startRelayRound((state.relay?.round || state.round) + 1);
    if (!started) $("picksLeft").textContent = "Waiting for another player…";
    return;
  }
  if (state.mode === "pass") {
    state.round += 1;
    openLookReady();
    return;
  }
  await autoSwapRoles("picker");
  await advanceRoundAfterFinish();
  if (state.fbRole === "looker") {
    await startAsLooker();
  } else {
    await enterPickerWaiting();
  }
});
document.querySelectorAll(".btn-help").forEach((btn) =>
  btn.addEventListener("click", openHelp)
);
setHelpPauseHandlers(pauseLookTimer, resumeLookTimer);
$("btnCloseHelp").addEventListener("click", closeHelp);
$("helpModal").addEventListener("click", (e) => {
  if (e.target === $("helpModal")) closeHelp();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("helpModal").classList.contains("hide")) closeHelp();
});
$("btnHome").addEventListener("click", async () => {
  if (state.formerLookerAdvanceTimer) {
    clearTimeout(state.formerLookerAdvanceTimer);
    state.formerLookerAdvanceTimer = null;
  }
  fbUnsubscribe();
  state.fbRole = null;
  state.lastRoomVal = null;
  stopRelay();
  await leaveLobby();
  state.room = "";
  $("roomInput").value = "";
  state.round = 1;
  $("roundInput").value = state.round;
  state.totalScore = 0;
  state.totalPossible = 0;
  if (window.location.hash) {
    history.replaceState(null, "", window.location.pathname);
  }
  showScreen("scrHome");
  updateLobbyUI();
});
const fbInitPromise = initFirebase();
fbInitPromise.then(() => {
  if (state.fbReady) subscribePublicLobbies(renderPublicLobbies);
  if (state.fbReady && state.fbRole === "picker" && !state.fbUnsub && state.currentScreen === "scrWaiting") {
    subscribeRoom(subscribeOpts);
  }
  if (state.fbReady && state.inLobby && (!state.lobbyUnsub || !state.lobbySettingsUnsub)) {
    joinLobbyUI(state.fbRole || "");
  }
});
initTutorial();
getClientId();
const savedBootName = storageGet("shortnote.name");
if (savedBootName) $("nameInput").value = savedBootName;
