import { state } from "./state.js";
import { withTimeout, storageGet, storageSet, typedName, isFreshPlayer, censorText } from "./util.js";
import { fbReadyWithTimeout, fbGetSnapshot, fbSet, fbUpdate, fbRemove, fbOnValue, fbOnDisconnectRemove, fbOnDisconnectCancel } from "./firebase-client.js";
let lobbyPlayersCallback = null;
export function sanitizeRoomCode(code) {
  const clean = String(code || "").toUpperCase().replace(/[^A-Z0-9-]/g, "-").replace(/^-+|-+$/g, "");
  return clean.slice(0, 14);
}
export function fbRoomPath() {
  return `rooms/${sanitizeRoomCode(state.room) || "NOTE-42"}`;
}
export function lobbyPath() {
  return `lobbies/${sanitizeRoomCode(state.room) || "NOTE-42"}`;
}
export function lobbySettingsPath() {
  return `lobbySettings/${sanitizeRoomCode(state.room) || "NOTE-42"}`;
}
let lobbySettingsCallback = null;
export function unsubscribeLobbySettings() {
  if (state.lobbySettingsUnsub) {
    try { state.lobbySettingsUnsub(); } catch {  }
    state.lobbySettingsUnsub = null;
  }
}
export function subscribeLobbySettings(onSettings) {
  unsubscribeLobbySettings();
  if (!state.fbReady) return;
  if (onSettings) lobbySettingsCallback = onSettings;
  try {
    state.lobbySettingsUnsub = fbOnValue(lobbySettingsPath(), (snap) => {
      state.lobbySettings = snap.val() || null;
      state.isHost = !!state.lobbySettings && state.lobbySettings.hostId === state.clientId;
      lobbySettingsCallback?.();
      syncPublicLobby();
    }, (err) => console.warn("[firebase] lobby settings listener error:", err));
  } catch (err) {
    console.warn("[firebase] subscribeLobbySettings failed:", err);
  }
}
export async function setLobbySettings(partial) {
  if (!state.fbReady) await fbReadyWithTimeout(3000);
  if (!state.fbReady) return false;
  try {
    const ok = await withTimeout(
      fbUpdate(lobbySettingsPath(), { ...partial, hostId: state.clientId, updatedAt: Date.now() }),
      4000,
      false
    );
    return ok !== false;
  } catch (err) {
    console.warn("[firebase] lobby settings update failed:", err);
    return false;
  }
}
export function publicLobbyPath() {
  return `publicLobbies/${sanitizeRoomCode(state.room) || "NOTE-42"}`;
}
export async function syncPublicLobby() {
  if (!state.fbReady || !state.isHost) return;
  try {
    if (state.lobbySettings?.visibility === "public") {
      const res = await withTimeout(
        fbSet(publicLobbyPath(), {
          hostName: state.lobbySettings.hostName || state.myName || "Player",
          diff: state.diff,
          round: state.round,
          updatedAt: Date.now()
        }),
        4000,
        null
      );
      if (res !== null) fbOnDisconnectRemove(publicLobbyPath()).catch(() => {});
    } else {
      await withTimeout(fbRemove(publicLobbyPath()), 3000, null);
    }
  } catch {  }
}
let lastPublicGcAt = 0;
async function garbageCollectPublicLobbies() {
  const now = Date.now();
  if (now - lastPublicGcAt < 10000) return;
  lastPublicGcAt = now;
  const myCode = sanitizeRoomCode(state.room);
  for (const [code, entry] of Object.entries(state.publicLobbies || {})) {
    if (code === myCode) continue;
    if (entry?.updatedAt && now - entry.updatedAt < 60000) continue;
    try {
      const snap = await withTimeout(fbGetSnapshot(`lobbies/${code}`), 3000, null);
      const playersHere = snap?.exists() ? snap.val() : {};
      const freshCount = Object.values(playersHere || {}).filter((p) => isFreshPlayer(p)).length;
      if (freshCount > 0) continue;
      await withTimeout(fbRemove(`publicLobbies/${code}`), 3000, null);
      await withTimeout(fbRemove(`lobbySettings/${code}`), 3000, null);
      await withTimeout(fbRemove(`chats/${code}`), 3000, null);
    } catch {  }
  }
}
export function subscribePublicLobbies(onChange) {
  if (state.publicUnsub) {
    try { state.publicUnsub(); } catch {  }
    state.publicUnsub = null;
  }
  if (!state.fbReady) return;
  try {
    state.publicUnsub = fbOnValue("publicLobbies", (snap) => {
      state.publicLobbies = snap.val() || {};
      onChange?.();
      garbageCollectPublicLobbies();
    }, (err) => console.warn("[firebase] public lobbies listener error:", err));
  } catch (err) {
    console.warn("[firebase] subscribePublicLobbies failed:", err);
  }
}
export function chatsPath() {
  return `chats/${sanitizeRoomCode(state.room) || "NOTE-42"}`;
}

let chatCallback = null;
export function unsubscribeChat() {
  if (state.chatUnsub) {
    try { state.chatUnsub(); } catch {  }
    state.chatUnsub = null;
  }
}
export function subscribeChat(onChat) {
  unsubscribeChat();
  if (!state.fbReady) return;
  if (onChat) chatCallback = onChat;
  try {
    state.chatUnsub = fbOnValue(chatsPath(), (snap) => {
      state.chatMessages = snap.val() || {};
      chatCallback?.();
    }, (err) => console.warn("[firebase] chat listener error:", err));
  } catch (err) {
    console.warn("[firebase] subscribeChat failed:", err);
  }
}
export async function sendChatMessage(rawText) {
  const text = censorText((rawText || "").trim().slice(0, 200));
  if (!text || !state.fbReady || !state.inLobby) return false;
  const id = `${Date.now().toString(36)}-${state.clientId.slice(0, 6)}-${Math.random().toString(36).slice(2, 7)}`;
  try {
    const res = await withTimeout(
      fbSet(`${chatsPath()}/${id}`, { name: censorText(state.myName || "Player"), text, byId: state.clientId, ts: Date.now() }),
      4000,
      null
    );
    return res !== null;
  } catch (err) {
    console.warn("[firebase] chat send failed:", err);
    return false;
  }
}
export async function autoSwapRoles(fromRole) {
  if (!state.fbReady || !state.inLobby) return state.fbRole || "";
  let players = state.lobbyPlayers || {};
  try {
    const snap = await withTimeout(fbGetSnapshot(lobbyPath()), 3000, null);
    if (snap?.exists()) players = snap.val() || players;
  } catch {  }
  const myRole = players[state.clientId]?.role || state.fbRole || "";
  if (myRole !== fromRole) {
    if (myRole) state.fbRole = myRole;
    return myRole;
  }
  const otherEntry = Object.entries(players).find(([id, p]) =>
    id !== state.clientId && isFreshPlayer(p) && p?.role && p.role !== myRole);
  if (!otherEntry) return myRole;
  const [otherId, other] = otherEntry;
  const theirRole = other.role;
  try {
    const now = Date.now();
    await withTimeout(fbUpdate(lobbyPath(), {
      [`${state.clientId}/role`]: theirRole,
      [`${state.clientId}/updatedAt`]: now,
      [`${otherId}/role`]: myRole,
      [`${otherId}/updatedAt`]: now
    }), 4000, null);
    state.fbRole = theirRole;
    return theirRole;
  } catch (err) {
    console.warn("[firebase] auto swap roles failed:", err);
    return myRole;
  }
}
export async function advanceRoundAfterFinish() {
  const finished = state.lastFinishedRound;
  if (!finished || !state.isHost || !state.inLobby) return;
  if (state.lobbySettings?.round && state.lobbySettings.round !== finished) return;
  state.round = finished + 1;
  const roundInput = document.getElementById("roundInput");
  if (roundInput) roundInput.value = state.round;
  await setLobbySettings({ round: state.round });
}
export function getClientId() {
  if (state.clientId) return state.clientId;
  let id = storageGet("shortnote.clientId");
  if (!id) {
    id = (crypto.randomUUID ? crypto.randomUUID() : `c-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
    storageSet("shortnote.clientId", id);
  }
  state.clientId = id;
  return id;
}
export function displayNameFor(role) {
  const n = typedName();
  if (n) return censorText(n);
  if (role === "looker") return "Player 1";
  if (role === "picker") return "Player 2";
  return "Player";
}
export async function fbUpdateRoom(partial) {
  if (!state.fbReady) await fbReadyWithTimeout(3000);
  if (!state.fbReady) return false;
  try {
    const ok = await withTimeout(
      fbUpdate(fbRoomPath(), { ...partial, updatedAt: Date.now() }),
      4000,
      false
    );
    return ok !== false;
  } catch (err) {
    console.warn("[firebase] room update failed:", err);
    return false;
  }
}
export function fbUnsubscribe() {
  if (state.fbUnsub) {
    try { state.fbUnsub(); } catch {  }
    state.fbUnsub = null;
  }
  state.fbLastKey = "";
}
export async function subscribeRoom({ onSnapshot, onError } = {}) {
  fbUnsubscribe();
  if (!state.fbReady) {
    const ready = await fbReadyWithTimeout(5000);
    if (!ready) return false;
  }
  try {
    state.fbUnsub = fbOnValue(fbRoomPath(), (snap) => onSnapshot(snap.val()), onError);
    return true;
  } catch (err) {
    console.warn("[firebase] subscribe failed:", err);
    return false;
  }
}
export function stopHeartbeat() {
  if (state.heartbeatId) {
    clearInterval(state.heartbeatId);
    state.heartbeatId = null;
  }
}
export function startHeartbeat() {
  stopHeartbeat();
  state.heartbeatId = setInterval(() => {
    if (state.inLobby && state.fbReady) {
      fbUpdate(`${lobbyPath()}/${getClientId()}`, { updatedAt: Date.now() }).catch(() => {});
    }
  }, 15000);
}
export function unsubscribeLobby() {
  if (state.lobbyUnsub) {
    try { state.lobbyUnsub(); } catch {  }
    state.lobbyUnsub = null;
  }
}
export async function joinLobby(role, { onPlayers, onSettings, onChat, host = false, visibility = "private", mode = "classic", maxPlayers = 8 } = {}) {
  const code = sanitizeRoomCode(state.room);
  if (!code) return false;
  state.room = code;
  getClientId();
  state.myName = displayNameFor(role || state.fbRole);
  if (typedName()) storageSet("shortnote.name", typedName());
  state.inLobby = true;
  await fbReadyWithTimeout(4000);
  if (state.fbReady && !host) {
    try {
      const settingsSnap = await withTimeout(fbGetSnapshot(lobbySettingsPath()), 3000, null);
      const sv = settingsSnap?.exists() ? settingsSnap.val() : null;
      const limit = sv?.mode === "classic" ? 2 : (sv?.maxPlayers || (sv?.mode === "relay" ? 8 : null));
      if (limit) {
        const lobbySnap = await withTimeout(fbGetSnapshot(lobbyPath()), 3000, null);
        const playersHere = lobbySnap?.val() || {};
        const freshCount = Object.entries(playersHere).filter(([id, p]) => id !== state.clientId && isFreshPlayer(p)).length;
        if (freshCount >= limit) {
          state.inLobby = false;
          return false;
        }
      }
    } catch {  }
  }
  if (state.fbReady) {
    try {
      const playerPath = `${lobbyPath()}/${state.clientId}`;
      fbOnDisconnectRemove(playerPath).catch(() => {});
      let joinedAt = Date.now();
      try {
        const existing = await withTimeout(fbGetSnapshot(playerPath), 3000, null);
        if (existing?.exists()) joinedAt = existing.val()?.joinedAt || joinedAt;
      } catch {  }
      const ok = await withTimeout(
        fbSet(playerPath, { name: state.myName, role: role || "", updatedAt: Date.now(), joinedAt }),
        4000,
        false
      );
      if (ok === false) console.warn("[firebase] presence write not confirmed");
      subscribeLobby(onPlayers);
      subscribeLobbySettings(onSettings);
      subscribeChat(onChat);
      if (host) {
        state.isHost = true;
        await setLobbySettings({ diff: state.diff, round: state.round, visibility, hostName: state.myName, mode, maxPlayers });
      }
      startHeartbeat();
      startHostWatchdog();
    } catch (err) {
      console.warn("[firebase] joinLobby failed:", err);
    }
  }
  return true;
}
export function subscribeLobby(onPlayers) {
  unsubscribeLobby();
  if (!state.fbReady) return;
  if (onPlayers) lobbyPlayersCallback = onPlayers;
  try {
    state.lobbyUnsub = fbOnValue(lobbyPath(), (snap) => {
      state.lobbyPlayers = snap.val() || {};
      lobbyPlayersCallback?.();
    }, (err) => console.warn("[firebase] lobby listener error:", err));
  } catch (err) {
    console.warn("[firebase] subscribeLobby failed:", err);
  }
}
export function pickSuccessor(excludeId = null) {
  const candidates = Object.entries(state.lobbyPlayers || {})
    .filter(([id, p]) => id !== excludeId && isFreshPlayer(p))
    .sort(([idA, a], [idB, b]) =>
      ((a?.joinedAt || a?.updatedAt || Infinity) - (b?.joinedAt || b?.updatedAt || Infinity)) ||
      idA.localeCompare(idB));
  return candidates[0] || null;
}
export async function maybeTakeOverHost() {
  if (!state.inLobby || !state.fbReady || !state.clientId) return;
  const s = state.lobbySettings;
  if (!s?.hostId) {
    if (s) return;
    const successor = pickSuccessor();
    if (successor && successor[0] === state.clientId) {
      state.isHost = true;
      await setLobbySettings({
        diff: state.diff,
        round: state.round,
        visibility: state.lobbyVisibility || "private",
        hostName: state.myName || "Player",
        mode: state.lobbySettingsMode || "classic",
        maxPlayers: state.maxPlayers || 8
      });
    }
    return;
  }
  if (s.hostId === state.clientId) return;
  const hostEntry = state.lobbyPlayers?.[s.hostId];
  if (hostEntry && isFreshPlayer(hostEntry)) return;
  const successor = pickSuccessor();
  if (!successor || successor[0] !== state.clientId) return;
  console.info("[firebase] host departed — claiming host for this lobby");
  state.isHost = true;
  await setLobbySettings({ hostName: state.myName || "Player" });
}
export function startHostWatchdog() {
  stopHostWatchdog();
  state.hostWatchId = setInterval(() => {
    maybeTakeOverHost();
    lobbyPlayersCallback?.();
  }, 5000);
}
export function stopHostWatchdog() {
  if (state.hostWatchId) {
    clearInterval(state.hostWatchId);
    state.hostWatchId = null;
  }
}
export async function leaveLobby() {
  stopHeartbeat();
  stopHostWatchdog();
  unsubscribeLobby();
  unsubscribeChat();
  const wasHost = state.isHost;
  unsubscribeLobbySettings();
  if (state.fbReady && state.inLobby) {
    try {
      const playerPath = `${lobbyPath()}/${getClientId()}`;
      await withTimeout(fbOnDisconnectCancel(playerPath), 2000, null);
      await withTimeout(fbRemove(playerPath), 3000, null);
      if (wasHost) {
        const successor = pickSuccessor(state.clientId);
        if (successor) {
          await withTimeout(
            fbUpdate(lobbySettingsPath(), { hostId: successor[0], hostName: successor[1]?.name || "Player", updatedAt: Date.now() }),
            4000,
            null
          );
        } else {
          await withTimeout(fbRemove(lobbySettingsPath()), 3000, null);
          await withTimeout(fbRemove(publicLobbyPath()), 3000, null);
        }
      }
      if (!pickSuccessor(state.clientId)) {
        await withTimeout(fbRemove(chatsPath()), 3000, null);
      }
    } catch {  }
  }
  state.inLobby = false;
  state.lobbyPlayers = {};
  state.chatMessages = {};
  state.lobbySettings = null;
  state.isHost = false;
  state.classicRoundActive = false;
  state.fbRole = null;
}
export function randomRoomCode() {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return code;
}
export async function generateUniqueCode() {
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = randomRoomCode();
    if (!state.fbReady) return code;
    try {
      const lobbySnap = await withTimeout(fbGetSnapshot(`lobbies/${code}`), 3000, null);
      if (lobbySnap && lobbySnap.exists()) continue;
      const roomSnap = await withTimeout(fbGetSnapshot(`rooms/${code}`), 3000, null);
      if (roomSnap && roomSnap.exists()) continue;
      return code;
    } catch {
      return code;
    }
  }
  return randomRoomCode();
}
