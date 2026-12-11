import { state } from "./state.js";
import { DIFFS } from "./constants.js";
import { $, storageGet, storageSet, typedName } from "./util.js";
import { syncDiffUI, syncVisibilityUI, renderPublicLobbies, showHandoffResult, updateWaitingDiagnostics, updateLobbyUI, updateRoleUI, showScreen, setHelpPauseHandlers, openHelp, closeHelp } from "./ui.js";
import { sanitizeRoomCode, fbUpdateRoom, fbUnsubscribe, subscribeRoom, joinLobby, leaveLobby, getClientId, displayNameFor, lobbyPath, generateUniqueCode, randomRoomCode, setLobbySettings, subscribePublicLobbies, syncPublicLobby, requestRoleSwap, acceptRoleSwap, clearRoleSwap } from "./rooms.js";
import { initFirebase, fbReadyWithTimeout, fbUpdate } from "./firebase-client.js";
import { buildBoard } from "./board.js";
import { openLookReady, startLookTimer, pauseLookTimer, resumeLookTimer } from "./look.js";
import { openWritePhase, updateCharCount, lockNote, buildShareURL } from "./note.js";
import { openPickPhase, finishRound, renderPickUI } from "./pick.js";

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
    // Player 1 is authoritative for round + difficulty, so both
    // Chromebooks derive the identical board from the same seed.
    state.round = round;
    state.diff = diff;
    syncDiffUI();

    if (v.status === "picking" && v.note) {
      // Already picking this exact note (e.g. arrived via share link)? Don't reset.
      if (state.currentScreen === "scrPick" && state.note === String(v.note) && state.picks.length < 3) return;
      state.note = String(v.note);
      buildBoard();
      openPickPhase(true);
    } else if (v.status === "done" && v.note) {
      if (state.currentScreen === "scrPick" && state.picks.length >= 3) return; // our own result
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
      if (state.currentScreen !== "scrWaiting") showScreen("scrWaiting");
    }
  } else if (state.fbRole === "looker") {
    if (v.status === "done" && v.note) showHandoffResult(v);
  }
}

const subscribeOpts = {
  onSnapshot: onRoomSnapshot,
  onError: (err) => {
    console.warn("[firebase] room listener error:", err);
    if (state.fbRole === "picker" && state.currentScreen === "scrWaiting") {
      $("waitingDesc").textContent =
        "Couldn't listen to Firebase for this room (check database.rules.json is deployed). Use the manual button below, or go Back and use a Share Link.";
    }
  }
};

function handleLobbyPlayers() {
  updateLobbyUI();
}

function handleRoleSwap() {
  updateLobbyUI();
}

function handleLobbySettings() {
  const s = state.lobbySettings;
  if (!s) return;
  if (DIFFS[s.diff]) state.diff = s.diff;
  if (s.round) state.round = s.round;
  if (s.visibility === "public" || s.visibility === "private") state.lobbyVisibility = s.visibility;
  $("roundInput").value = state.round;
  syncDiffUI();
  updateLobbyUI();
}

async function joinLobbyUI(role, opts = {}) {
  const ok = await joinLobby(role, {
    onPlayers: handleLobbyPlayers,
    onSettings: handleLobbySettings,
    onRoleSwap: handleRoleSwap,
    host: !!opts.host,
    visibility: opts.visibility || "private"
  });
  updateLobbyUI();
  return ok;
}

// Difficulty buttons exist on the home screen (pass-and-play) and in the
// lobby host-settings panel; both groups stay in sync. In a lobby only
// the host's change is published as the shared setting.
document.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-diff]");
  if (!btn) return;
  state.diff = btn.dataset.diff;
  syncDiffUI();
  if (state.inLobby && state.isHost) setLobbySettings({ diff: state.diff });
});

// Visibility buttons: pre-create choice in the not-in-lobby panel, and
// the host's toggle in host settings. Only the host publishes changes.
document.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-vis]");
  if (!btn) return;
  state.lobbyVisibility = btn.dataset.vis;
  syncVisibilityUI();
  if (state.inLobby && state.isHost) {
    setLobbySettings({ visibility: state.lobbyVisibility }).then(() => syncPublicLobby());
  }
});

// Joining a public lobby from the browsable list.
document.addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-join-code]");
  if (!btn) return;
  const code = sanitizeRoomCode(btn.dataset.joinCode);
  if (!code) return;
  state.room = code;
  $("roomInput").value = code;
  $("lobbyMsg").textContent = "";
  await joinLobbyUI("");
});

$("btnSwapRequest").addEventListener("click", async () => {
  if (state.swapTargetId) await requestRoleSwap(state.swapTargetId);
});

$("btnSwapAccept").addEventListener("click", async () => {
  await acceptRoleSwap();
  updateLobbyUI();
});

$("btnSwapDecline").addEventListener("click", async () => {
  await clearRoleSwap();
  updateLobbyUI();
});

$("btnSwapCancel").addEventListener("click", async () => {
  await clearRoleSwap();
  updateLobbyUI();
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

// Host name changes also update the public listing label.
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
  await joinLobbyUI("");
  updateLobbyUI();
});

$("btnLeaveLobby").addEventListener("click", async () => {
  await leaveLobby();
      updateLobbyUI();
  $("lobbyMsg").textContent = "Left the lobby.";
});

$("btnCopyInvite").addEventListener("click", async () => {
  const url = `${window.location.origin}${window.location.pathname}#join=${sanitizeRoomCode(state.room)}`;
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
  $("lobbyMsg").textContent = "Invite link copied! Send it to Player 2.";
});

$("btnMultiLooker").addEventListener("click", async () => {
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

  // Show up in the lobby as Looker, then claim the room with this
  // round/difficulty (clears any old note/picks) so a waiting
  // Player 2 syncs to the same board and sees "waiting".
  await joinLobbyUI("looker");

  await fbReadyWithTimeout(4000);
  let claimOk = false;
  if (state.fbReady) {
    claimOk = await fbUpdateRoom({
      round: state.round,
      diff: state.diff,
      status: "waiting",
      note: null,
      picks: null,
      hits: null
    });
  }
  openLookReady();
  if (!claimOk) {
    const warn = $("lookReadyWarn");
    warn.textContent =
      "⚠️ Firebase room claim FAILED (is database.rules.json deployed? Is this device online?) — Player 2 won't sync; you'll need the Share Link fallback.";
    warn.classList.remove("hide");
  }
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
  // Tentative only — Firebase (Player 1) is authoritative once connected.
  state.round = Math.max(1, parseInt($("roundInput").value, 10) || 1);
  state.note = "";
  state.fbRole = "picker";
  state.joinedViaLink = false;
  state.lastRoomVal = null;

  // Show up in the lobby as Picker so Player 1 can see us.
  await joinLobbyUI("picker");

  $("waitingDesc").textContent = `Connecting to room ${state.room}…`;
  showScreen("scrWaiting");
  updateLobbyUI();
  const subscribed = await subscribeRoom(subscribeOpts);
  if (!subscribed && state.currentScreen === "scrWaiting") {
    // Firebase unreachable: fall back to typing the note in manually.
    buildBoard();
    openPickPhase(false);
  }
  // Otherwise onRoomSnapshot drives the UI: waiting → picking → done.
});

$("btnWaitingManual").addEventListener("click", () => {
  fbUnsubscribe();
  state.fbRole = null;
  buildBoard();
  openPickPhase(false);
});

$("btnWaitingBack").addEventListener("click", () => {
  fbUnsubscribe();
  state.fbRole = null;
  showScreen("scrMulti");
});

$("btnStartLook").addEventListener("click", startLookTimer);
$("btnHideEarly").addEventListener("click", openWritePhase);
$("noteInput").addEventListener("input", updateCharCount);
$("noteInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") lockNote(() => subscribeRoom(subscribeOpts));
});
$("btnLockNote").addEventListener("click", () => lockNote(() => subscribeRoom(subscribeOpts)));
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

$("btnHandoffNext").addEventListener("click", () => {
  fbUnsubscribe();
  state.fbRole = null;
  if (state.inLobby) joinLobbyUI("");
  state.lastRoomVal = null;
  if (state.isHost) {
    state.round += 1;
    $("roundInput").value = state.round;
    setLobbySettings({ round: state.round });
  } else if (state.lobbySettings?.round) {
    state.round = state.lobbySettings.round;
    $("roundInput").value = state.round;
  }
  showScreen("scrMulti");
});

$("btnNextRound").addEventListener("click", () => {
  fbUnsubscribe();
  state.fbRole = null;
  state.joinedViaLink = false;
  if (state.inLobby) joinLobbyUI("");
  state.lastRoomVal = null;
  if (state.mode === "pass") {
    state.round += 1;
    openLookReady();
  } else {
    if (state.isHost) {
      state.round += 1;
      setLobbySettings({ round: state.round });
    } else if (state.lobbySettings?.round) {
      state.round = state.lobbySettings.round;
    }
    $("roundInput").value = state.round;
    showScreen("scrMulti");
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

$("btnHome").addEventListener("click", () => {
  fbUnsubscribe();
  state.fbRole = null;
  state.joinedViaLink = false;
  if (window.location.hash) {
    history.replaceState(null, "", window.location.pathname);
  }
  showScreen("scrHome");
});

function checkShareLink() {
  if (!window.location.hash || window.location.hash.length < 2) return;
  const params = new URLSearchParams(window.location.hash.slice(1));

  // Lobby invite link: #join=<CODE> — land in the lobby for that code.
  const joinCode = sanitizeRoomCode(params.get("join") || "");
  if (joinCode && !params.get("room")) {
    state.mode = "multi";
    state.room = joinCode;
    $("roomInput").value = joinCode;
    const savedName = storageGet("shortnote.name");
    if (savedName && !typedName()) $("nameInput").value = savedName;
    showScreen("scrMulti");
    fbInitPromise.then(() => { if (state.fbReady) joinLobbyUI(""); });
    return;
  }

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
    // Link already carries the note: playable even if Firebase fails.
    // Subscribe once ready so the result syncs back to Player 1 live.
    buildBoard();
    openPickPhase(true);
    fbInitPromise.then(() => {
      if (state.fbReady && state.joinedViaLink && state.currentScreen === "scrPick") subscribeRoom(subscribeOpts);
    });
  } else {
    // No note in the link: wait for Player 1 to publish it via Firebase.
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
// If we joined as Picker before Firebase finished loading (waiting
// screen), subscribe automatically once it's ready.
fbInitPromise.then(() => {
  if (state.fbReady) subscribePublicLobbies(renderPublicLobbies);
  if (state.fbReady && state.fbRole === "picker" && !state.fbUnsub && state.currentScreen === "scrWaiting") {
    subscribeRoom(subscribeOpts);
  }
  // If we joined a lobby before Firebase finished loading, (re)join presence.
  if (state.fbReady && state.inLobby && (!state.lobbyUnsub || !state.lobbySettingsUnsub)) {
    joinLobbyUI(state.fbRole || "");
  }
});
getClientId();
const savedBootName = storageGet("shortnote.name");
if (savedBootName) $("nameInput").value = savedBootName;
checkShareLink();
