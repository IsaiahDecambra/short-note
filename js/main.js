import { state } from "./state.js";
import { DIFFS } from "./constants.js";
import { $, storageGet, storageSet, typedName, isFreshPlayer } from "./util.js";
import { syncDiffUI, syncVisibilityUI, syncModeUI, renderPublicLobbies, showHandoffResult, updateWaitingDiagnostics, updateLobbyUI, showScreen, setHelpPauseHandlers, openHelp, closeHelp } from "./ui.js";
import { sanitizeRoomCode, fbUpdateRoom, fbUnsubscribe, subscribeRoom, joinLobby, leaveLobby, getClientId, displayNameFor, lobbyPath, generateUniqueCode, randomRoomCode, setLobbySettings, subscribePublicLobbies, syncPublicLobby, autoSwapRoles, advanceRoundAfterFinish } from "./rooms.js";
import { initFirebase, fbReadyWithTimeout, fbUpdate } from "./firebase-client.js";
import { buildBoard } from "./board.js";
import { openLookReady, startLookTimer, pauseLookTimer, resumeLookTimer } from "./look.js";
import { openWritePhase, updateCharCount, lockNote, buildShareURL } from "./note.js";
import { openPickPhase, finishRound, renderPickUI } from "./pick.js";
import { ensureRelaySubscription, stopRelay, startRelayRound, submitRelayNote, enterRelayWriteEarly } from "./party.js";
function onRoomSnapshot(v) {
  if (!v || typeof v !== "object") {
    state.lastRoomVal = null;
    updateWaitingDiagnostics();
    if (state.fbRole === "picker" && state.currentScreen === "scrWaiting") {
      $("waitingDesc").textContent =
        `No Player 1 game yet in room ${sanitizeRoomCode(state.room)}. Make sure Player 1 chose the same room code and clicked "Player 1: Looker".`;
    }
    return;
  }
  state.lastRoomVal = v;
  updateWaitingDiagnostics();
  const round = Number(v.round) || state.round;
  const diff = DIFFS[v.diff] ? v.diff : state.diff;
  const key = `${round}|${v.status || ""}|${v.note || ""}|${v.hits ?? ""}`;
  if (key === state.fbLastKey) return;
  state.fbLastKey = key;
  if (state.fbRole === "picker") {
    state.round = round;
    state.diff = diff;
    syncDiffUI();
    if (v.status === "picking" && v.note) {
      if (state.currentScreen === "scrPick" && state.note === String(v.note) && state.picks.length < 3) return;
      state.note = String(v.note);
      buildBoard();
      openPickPhase(true);
    } else if (v.status === "done" && v.note) {
      if (state.currentScreen === "scrPick" && state.picks.length >= 3) return;
      state.note = String(v.note);
      buildBoard();
      openPickPhase(true);
      if (Array.isArray(v.picks) && v.picks.length) {
        state.picks = v.picks.filter((i) => Number.isInteger(i) && i >= 0 && i < 9).slice(0, 3);
        if (state.picks.length === 3) finishRound(false);
        renderPickUI();
      }
    } else {
      $("waitingDesc").textContent =
        `Room ${sanitizeRoomCode(state.room)} · Round ${round} (${DIFFS[diff].label}) — Player 1 is memorizing / writing. Their note will appear here automatically.`;
      if (state.currentScreen === "scrMulti") showScreen("scrWaiting");
    }
  } else if (state.fbRole === "looker") {
    if (v.status === "done" && v.note) {
      showHandoffResult(v);
      state.lastFinishedRound = round;
      advanceRoundAfterFinish();
    }
  }
}
const subscribeOpts = {
  onSnapshot: onRoomSnapshot,
  onError: (err) => {
    console.warn("[firebase] room listener error:", err);
    if (state.fbRole === "picker" && state.currentScreen === "scrWaiting") {
      $("waitingDesc").textContent =
        "Couldn't connect to this lobby. Go back and try again, or Player 1 can read the note out loud.";
    }
  }
};
function handleLobbyPlayers() {
  updateLobbyUI();
  if (state.fbRole === "looker" && state.currentScreen === "scrMulti" && !state.startingLooker) {
    const pickerPresent = Object.values(state.lobbyPlayers || {}).some((p) => p?.role === "picker" && isFreshPlayer(p));
    if (pickerPresent) startAsLooker();
  }
}
function handleLobbySettings() {
  const s = state.lobbySettings;
  if (!s) return;
  if (DIFFS[s.diff]) state.diff = s.diff;
  if (s.round) state.round = s.round;
  if (s.visibility === "public" || s.visibility === "private") state.lobbyVisibility = s.visibility;
  if (s.mode === "relay" || s.mode === "classic") state.lobbySettingsMode = s.mode;
  $("roundInput").value = state.round;
  syncDiffUI();
  updateLobbyUI();
  if (state.lobbySettingsMode === "relay") ensureRelaySubscription();
  else if (state.relayActive) stopRelay();
}
async function joinLobbyUI(role, opts = {}) {
  const ok = await joinLobby(role, {
    onPlayers: handleLobbyPlayers,
    onSettings: handleLobbySettings,
    host: !!opts.host,
    visibility: opts.visibility || "private",
    mode: opts.mode || state.lobbySettingsMode || "classic"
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
  if (!joined) $("lobbyMsg").textContent = "Lobby is full (8 players).";
});
document.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-mode]");
  if (!btn) return;
  state.lobbySettingsMode = btn.dataset.mode;
  syncModeUI();
  if (state.inLobby && state.isHost) setLobbySettings({ mode: state.lobbySettingsMode });
});
$("btnRelayStart").addEventListener("click", async () => {
  await ensureRelaySubscription();
  await startRelayRound();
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
  if (state.inLobby && state.fbReady) {
    state.myName = displayNameFor(state.fbRole);
    fbUpdate(`${lobbyPath()}/${getClientId()}`, { name: state.myName, updatedAt: Date.now() }).catch(() => {});
  }
});
$("nameInput").addEventListener("change", () => {
  if (state.inLobby && state.isHost) {
    setLobbySettings({ hostName: displayNameFor(state.fbRole) }).then(() => syncPublicLobby());
  }
});
$("btnCreateLobby").addEventListener("click", async () => {
  await fbReadyWithTimeout(4000);
  const code = await generateUniqueCode();
  state.room = code;
  $("roomInput").value = code;
  $("lobbyMsg").textContent = "";
  await joinLobbyUI("", { host: true, visibility: state.lobbyVisibility });
  updateLobbyUI();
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
  if (!joined) $("lobbyMsg").textContent = "Lobby is full (8 players).";
  updateLobbyUI();
});
$("btnLeaveLobby").addEventListener("click", async () => {
  stopRelay();
  await leaveLobby();
      updateLobbyUI();
  $("lobbyMsg").textContent = "Left the lobby.";
});
async function startAsLooker(fromLobby = false) {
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
  state.joinedViaLink = false;
  await joinLobbyUI("looker");
  if (fromLobby) {
    const pickerPresent = Object.values(state.lobbyPlayers || {}).some((p) => p?.role === "picker" && isFreshPlayer(p));
    if (!pickerPresent) {
      $("lobbyMsg").textContent = "Waiting for Player 2 to join and tap Picker…";
      state.startingLooker = false;
      return;
    }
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
  openLookReady();
}
$("btnMultiLooker").addEventListener("click", () => startAsLooker(true));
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
  state.joinedViaLink = false;
  state.lastRoomVal = null;
  await enterPickerWaiting();
});
async function enterPickerWaiting() {
  $("btnWaitingManual").classList.remove("hide");
  $("btnWaitingBack").classList.remove("hide");
  state.fbRole = "picker";
  await joinLobbyUI("picker");
  state.lastRoomVal = null;
  $("waitingDesc").textContent = `Connecting to room ${state.room}…`;
  showScreen("scrWaiting");
  updateLobbyUI();
  const subscribed = await subscribeRoom(subscribeOpts);
  if (!subscribed && state.currentScreen === "scrWaiting") {
    buildBoard();
    openPickPhase(false);
  }
}
$("btnWaitingManual").addEventListener("click", () => {
  fbUnsubscribe();
  state.fbRole = null;
  buildBoard();
  openPickPhase(false);
});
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
$("btnCopyLink").addEventListener("click", async () => {
  const url = buildShareURL();
  try {
    await navigator.clipboard.writeText(url);
  } catch {
    const tmp = document.createElement("input");
    tmp.value = url;
    document.body.appendChild(tmp);
    tmp.select();
    document.execCommand("copy");
    document.body.removeChild(tmp);
  }
  $("copyMsg").classList.remove("hide");
});
$("btnHandoffNext").addEventListener("click", async () => {
  await autoSwapRoles("looker");
  await advanceRoundAfterFinish();
  if (state.fbRole === "looker") {
    await startAsLooker();
  } else {
    await enterPickerWaiting();
  }
});
$("btnNextRound").addEventListener("click", async () => {
  if (state.relayActive) {
    await startRelayRound((state.relay?.round || state.round) + 1);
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
  fbUnsubscribe();
  state.fbRole = null;
  state.joinedViaLink = false;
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
function checkShareLink() {
  if (!window.location.hash || window.location.hash.length < 2) return;
  const params = new URLSearchParams(window.location.hash.slice(1));
  const room = params.get("room");
  if (!room) return;
  state.mode = "multi";
  state.room = sanitizeRoomCode(room);
  state.round = Math.max(1, parseInt(params.get("round"), 10) || 1);
  state.diff = DIFFS[params.get("diff")] ? params.get("diff") : "normal";
  state.note = params.get("note") || "";
  state.fbRole = "picker";
  state.joinedViaLink = true;
  syncDiffUI();
  if (state.note) {
    buildBoard();
    openPickPhase(true);
    fbInitPromise.then(() => {
      if (state.fbReady && state.joinedViaLink && state.currentScreen === "scrPick") subscribeRoom(subscribeOpts);
    });
  } else {
    $("waitingDesc").textContent = `Connecting to room ${state.room}…`;
    showScreen("scrWaiting");
    subscribeRoom(subscribeOpts).then((subscribed) => {
      if (!subscribed && state.currentScreen === "scrWaiting") {
        buildBoard();
        openPickPhase(false);
      }
    });
  }
}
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
getClientId();
const savedBootName = storageGet("shortnote.name");
if (savedBootName) $("nameInput").value = savedBootName;
checkShareLink();
