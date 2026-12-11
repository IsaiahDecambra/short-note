import { state } from "./state.js";
import { withTimeout, storageGet, storageSet, typedName, isFreshPlayer } from "./util.js";
import { fbReadyWithTimeout, fbGetSnapshot, fbSet, fbUpdate, fbRemove, fbOnValue, fbOnDisconnectRemove, fbOnDisconnectCancel } from "./firebase-client.js";

let lobbyPlayersCallback = null;

export function sanitizeRoomCode(code) {
  const clean = String(code || "").toUpperCase().replace(/[^A-Z0-9-]/g, "-").replace(/^-+|-+$/g, "");
  return clean.slice(0, 14);
}

export function fbRoomPath() {
  // RTDB keys cannot contain . # $ [ ] /
  return `rooms/${sanitizeRoomCode(state.room) || "NOTE-42"}`;
}

export function lobbyPath() {
  return `lobbies/${sanitizeRoomCode(state.room) || "NOTE-42"}`;
}

// Host-owned game settings for a lobby (difficulty + start round).
// Only the host writes these; everyone in the lobby subscribes.
export function lobbySettingsPath() {
  return `lobbySettings/${sanitizeRoomCode(state.room) || "NOTE-42"}`;
}

let lobbySettingsCallback = null;

export function unsubscribeLobbySettings() {
  if (state.lobbySettingsUnsub) {
    try { state.lobbySettingsUnsub(); } catch { /* already gone */ }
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

// Public-lobby directory: only lobbies the host marked public appear
// here, so private codes stay out of the browsable list. Only the host
// client maintains its own entry (on settings changes and on leave).
export function publicLobbyPath() {
  return `publicLobbies/${sanitizeRoomCode(state.room) || "NOTE-42"}`;
}

export async function syncPublicLobby() {
  if (!state.fbReady || !state.isHost) return;
  try {
    if (state.lobbySettings?.visibility === "public") {
      await withTimeout(
        fbSet(publicLobbyPath(), {
          hostName: state.lobbySettings.hostName || state.myName || "Player",
          diff: state.diff,
          round: state.round,
          updatedAt: Date.now()
        }),
        4000,
        null
      );
    } else {
      await withTimeout(fbRemove(publicLobbyPath()), 3000, null);
    }
  } catch { /* already gone */ }
}

export function subscribePublicLobbies(onChange) {
  if (state.publicUnsub) {
    try { state.publicUnsub(); } catch { /* already gone */ }
    state.publicUnsub = null;
  }
  if (!state.fbReady) return;
  try {
    state.publicUnsub = fbOnValue("publicLobbies", (snap) => {
      state.publicLobbies = snap.val() || {};
      onChange?.();
    }, (err) => console.warn("[firebase] public lobbies listener error:", err));
  } catch (err) {
    console.warn("[firebase] subscribePublicLobbies failed:", err);
  }
}

// Consensual role swap between the two players who have taken roles.
// Stored separately from presence so player entries stay clean.
export function roleSwapPath() {
  return `roleSwaps/${sanitizeRoomCode(state.room) || "NOTE-42"}`;
}

let roleSwapCallback = null;

export function unsubscribeRoleSwap() {
  if (state.roleSwapUnsub) {
    try { state.roleSwapUnsub(); } catch { /* already gone */ }
    state.roleSwapUnsub = null;
  }
}

export function subscribeRoleSwap(onRoleSwap) {
  unsubscribeRoleSwap();
  if (!state.fbReady) return;
  if (onRoleSwap) roleSwapCallback = onRoleSwap;
  try {
    state.roleSwapUnsub = fbOnValue(roleSwapPath(), (snap) => {
      state.roleSwap = snap.val() || null;
      roleSwapCallback?.();
    }, (err) => console.warn("[firebase] role swap listener error:", err));
  } catch (err) {
    console.warn("[firebase] subscribeRoleSwap failed:", err);
  }
}

export async function requestRoleSwap(toId) {
  if (!state.fbReady || !toId) return false;
  try {
    await withTimeout(
      fbSet(roleSwapPath(), { fromId: state.clientId, fromName: state.myName || "Player", toId, updatedAt: Date.now() }),
      4000,
      null
    );
    return true;
  } catch (err) {
    console.warn("[firebase] role swap request failed:", err);
    return false;
  }
}

export async function clearRoleSwap() {
  if (!state.fbReady) { state.roleSwap = null; return; }
  try {
    await withTimeout(fbRemove(roleSwapPath()), 3000, null);
  } catch { /* already gone */ }
  state.roleSwap = null;
}

export async function acceptRoleSwap() {
  const rs = state.roleSwap;
  if (!rs || !state.fbReady) return false;
  const players = state.lobbyPlayers || {};
  const myRole = players[state.clientId]?.role || state.fbRole || "";
  const theirRole = players[rs.fromId]?.role || "";
  if (!players[rs.fromId] || !myRole || !theirRole || myRole === theirRole) {
    await clearRoleSwap();
    return false;
  }
  try {
    await withTimeout(fbUpdate(`${lobbyPath()}/${state.clientId}`, { role: theirRole, updatedAt: Date.now() }), 4000, null);
    await withTimeout(fbUpdate(`${lobbyPath()}/${rs.fromId}`, { role: myRole, updatedAt: Date.now() }), 4000, null);
    state.fbRole = theirRole;
  } catch (err) {
    console.warn("[firebase] accept role swap failed:", err);
  }
  await clearRoleSwap();
  return true;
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
  const n = typedName() || state.myName;
  if (n) return n;
  if (role === "looker") return "Player 1";
  if (role === "picker") return "Player 2";
  return "Player";
}

// Returns true if the write was acknowledged within a few seconds.
// If it times out the write may still land when the connection recovers.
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
    try { state.fbUnsub(); } catch { /* already gone */ }
    state.fbUnsub = null;
  }
  state.fbLastKey = "";
}

// Subscribe to this room's node. Resolves false if Firebase never became
// ready in time, so callers can fall back to the manual flow.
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
    try { state.lobbyUnsub(); } catch { /* already gone */ }
    state.lobbyUnsub = null;
  }
}

export async function joinLobby(role, { onPlayers, onSettings, onRoleSwap, host = false, visibility = "private" } = {}) {
  const code = sanitizeRoomCode(state.room);
  if (!code) return false;
  state.room = code;
  getClientId();
  state.myName = displayNameFor(role || state.fbRole);
  storageSet("shortnote.name", typedName() || state.myName);
  state.inLobby = true;

  await fbReadyWithTimeout(4000);
  if (state.fbReady) {
    try {
      const playerPath = `${lobbyPath()}/${state.clientId}`;
      // Remove our presence automatically if this tab closes/crashes.
      fbOnDisconnectRemove(playerPath).catch(() => {});
      // Preserve original joinedAt across rejoins/role changes so host
      // succession seniority is stable.
      let joinedAt = Date.now();
      try {
        const existing = await withTimeout(fbGetSnapshot(playerPath), 3000, null);
        if (existing?.exists()) joinedAt = existing.val()?.joinedAt || joinedAt;
      } catch { /* new player */ }
      const ok = await withTimeout(
        fbSet(playerPath, { name: state.myName, role: role || "", updatedAt: Date.now(), joinedAt }),
        4000,
        false
      );
      if (ok === false) console.warn("[firebase] presence write not confirmed — check database.rules.json is deployed");
      subscribeLobby(onPlayers);
      subscribeLobbySettings(onSettings);
      subscribeRoleSwap(onRoleSwap);
      if (host) {
        state.isHost = true;
        await setLobbySettings({ diff: state.diff, round: state.round, visibility, hostName: state.myName });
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

// ---- Host succession ----------------------------------------------------
// The host is whoever lobbySettings.hostId names. If that player is
// gone (presence removed by onDisconnect/explicit leave, or stale past
// the heartbeat window), the senior-most remaining player (earliest
// joinedAt, tie-broken by client id) claims hosting. Every client runs
// the same election, so only the successor acts.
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
  if (!s?.hostId || s.hostId === state.clientId) return;
  const hostEntry = state.lobbyPlayers?.[s.hostId];
  if (hostEntry && isFreshPlayer(hostEntry)) return; // host still here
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
  const wasHost = state.isHost;
  unsubscribeLobbySettings();
  unsubscribeRoleSwap();
  const swapInvolvedMe = state.roleSwap && (state.roleSwap.fromId === state.clientId || state.roleSwap.toId === state.clientId);
  if (state.fbReady && state.inLobby) {
    try {
      const playerPath = `${lobbyPath()}/${getClientId()}`;
      await withTimeout(fbOnDisconnectCancel(playerPath), 2000, null);
      await withTimeout(fbRemove(playerPath), 3000, null);
      if (wasHost) {
        const successor = pickSuccessor(state.clientId);
        if (successor) {
          // Hand hosting over before we disappear; settings and any
          // public listing survive under the new host.
          await withTimeout(
            fbUpdate(lobbySettingsPath(), { hostId: successor[0], hostName: successor[1]?.name || "Player", updatedAt: Date.now() }),
            4000,
            null
          );
        } else {
          // Nobody left to host: clean up settings + listing.
          await withTimeout(fbRemove(lobbySettingsPath()), 3000, null);
          await withTimeout(fbRemove(publicLobbyPath()), 3000, null);
        }
      }
      if (swapInvolvedMe) {
        await withTimeout(fbRemove(roleSwapPath()), 3000, null);
      }
    } catch { /* already gone */ }
  }
  state.inLobby = false;
  state.lobbyPlayers = {};
  state.lobbySettings = null;
  state.isHost = false;
  state.roleSwap = null;
  state.swapTargetId = null;
  state.fbRole = null;
}

// 6 random letters (e.g. XCZYWA): letters-only so they're easy to say,
// hear, and type — no digit/letter lookalikes to confuse.
// 26^6 ≈ 308M combinations, and generateUniqueCode() also checks the
// database, so an in-use code is never re-issued.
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
