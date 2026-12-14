import { state } from "./state.js";
import { DIFFS } from "./constants.js";
import { $, withTimeout, isFreshPlayer } from "./util.js";
import { showScreen, syncDiffUI, updateChatVisibility } from "./ui.js";
import { buildBoard } from "./board.js";
import { renderLookGrid } from "./look.js";
import { openWritePhase, updateCharCount } from "./note.js";
import { sanitizeRoomCode, setLobbySettings, getClientId } from "./rooms.js";
import { fbReadyWithTimeout, fbGetSnapshot, fbSet, fbUpdate, fbRemove, fbOnValue } from "./firebase-client.js";

const WRITE_MS = 45000;
const TURN_MS = 20000;
const REVEAL_MS = 30000;

function code() {
  return sanitizeRoomCode(state.room) || "NOTE-42";
}
function relayPath() {
  return `relayRooms/${code()}`;
}
function notesPath() {
  return `relayNotes/${code()}`;
}
function notePath() {
  return `relayNotes/${code()}/${getClientId()}`;
}
function scorePath() {
  return `relayScores/${code()}/${getClientId()}`;
}
function levelForHits(hits) {
  return Math.min(5, 1 + Math.floor((hits || 0) / 3));
}
function lookSecondsForLevel(level, diffKey) {
  return Math.max(4, (DIFFS[diffKey] || DIFFS.normal).seconds - (level - 1));
}
function charLimitForLevel(level, diffKey) {
  return Math.max(12, (DIFFS[diffKey] || DIFFS.normal).chars - (level - 1) * 3);
}
function myLevel() {
  return levelForHits(state.myRelayScore?.hits || 0);
}
function freshLobbyEntries() {
  return Object.entries(state.lobbyPlayers || {}).filter(([, p]) => isFreshPlayer(p));
}
function nameOf(id) {
  return state.lobbyPlayers?.[id]?.name || "Player";
}

async function loadMyScore() {
  try {
    const snap = await withTimeout(fbGetSnapshot(scorePath()), 3000, null);
    state.myRelayScore = snap?.exists()
      ? snap.val()
      : { name: state.myName || "Player", score: 0, level: 1, hits: 0, streak: 0 };
  } catch {
    state.myRelayScore = state.myRelayScore || { name: state.myName || "Player", score: 0, level: 1, hits: 0, streak: 0 };
  }
}

export async function ensureRelaySubscription() {
  if (state.lobbySettings?.mode !== "relay" || !state.inLobby) {
    if (state.relayActive) stopRelay();
    return;
  }
  if (state.relayUnsub) return;
  if (!state.fbReady) await fbReadyWithTimeout(4000);
  if (!state.fbReady) return;
  state.relayActive = true;
  await loadMyScore();
  try {
    state.relayNotesUnsub = fbOnValue(notesPath(), (snap) => {
      state.relayNotes = snap.val() || {};
      if (state.currentScreen === "scrWaiting") renderRelayWaitingStatus();
    }, (err) => console.warn("[firebase] relay notes listener error:", err));
    state.relayUnsub = fbOnValue(relayPath(), (snap) => {
      handleRelaySnapshot(snap.val());
    }, (err) => console.warn("[firebase] relay listener error:", err));
  } catch (err) {
    console.warn("[firebase] relay subscribe failed:", err);
  }
  startRelayTick();
}

export function stopRelay() {
  if (state.relayUnsub) {
    try { state.relayUnsub(); } catch {  }
    state.relayUnsub = null;
  }
  if (state.relayNotesUnsub) {
    try { state.relayNotesUnsub(); } catch {  }
    state.relayNotesUnsub = null;
  }
  if (state.relayTimerId) {
    clearInterval(state.relayTimerId);
    state.relayTimerId = null;
  }
  state.relayActive = false;
  state.relay = null;
  state.relayNotes = {};
  state.relayNoteSubmittedFor = null;
  state.relayScoreRecordedFor = null;
  state.relayLookRound = null;
  state.relayGridBlanked = false;
  $("btnWaitingBack")?.classList.remove("hide");
}

function startRelayTick() {
  if (state.relayTimerId) clearInterval(state.relayTimerId);
  state.relayTimerId = setInterval(relayTick, 200);
}

function relayTick() {
  const r = state.relay;
  if (!r) return;
  const now = Date.now();
  if (r.phase === "look" && state.currentScreen === "scrLook") {
    const base = DIFFS[r.diff] || DIFFS.normal;
    const left = Math.max(0, Math.ceil((r.phaseEndsAt - now) / 1000));
    $("lookTimer").textContent = `${left}s`;
    $("lookBar").style.width = `${(left / base.seconds) * 100}%`;
    if (now >= state.relayLookEndsAt && !state.relayGridBlanked) {
      state.relayGridBlanked = true;
      renderRelayHiddenGrid();
    }
  }
  if (!state.isHost || state.relayAdvancing) return;
  const submitted = new Set(Object.keys(state.relayNotes || {}));
  const allSubmitted = (r.turnOrder || []).length > 0 && (r.turnOrder || []).every((id) => submitted.has(id));
  if (r.phase === "look" && (now >= r.phaseEndsAt || allSubmitted)) {
    advanceRelayPhase();
  } else if (r.phase === "write" && (now >= r.phaseEndsAt || allSubmitted)) {
    advanceRelayPhase();
  } else if (r.phase === "pick") {
    const turnId = (r.turnOrder || [])[r.currentTurnIndex];
    const turnPlayer = state.lobbyPlayers?.[turnId];
    const turnAbsent = !turnPlayer || !isFreshPlayer(turnPlayer);
    if (turnAbsent && (r.turnOrder || []).length <= 2) {
      if (state.relayWaitingTurnId !== turnId) {
        state.relayWaitingTurnId = turnId;
        fbUpdate(relayPath(), { phaseEndsAt: now + TURN_MS, updatedAt: now }).catch(() => {});
      }
    } else {
      if (state.relayWaitingTurnId === turnId) {
        state.relayWaitingTurnId = null;
        fbUpdate(relayPath(), { phaseEndsAt: now + TURN_MS, updatedAt: now }).catch(() => {});
      } else if (now >= r.phaseEndsAt || turnAbsent) {
        advanceRelayPhase();
      }
    }
  } else if (r.phase === "reveal" && now >= r.phaseEndsAt) {
    state.relayAdvancing = true;
    startRelayRound(r.round + 1).finally(() => { state.relayAdvancing = false; });
  }
}

async function advanceRelayPhase() {
  if (state.relayAdvancing) return;
  state.relayAdvancing = true;
  try {
    const r = state.relay;
    if (!r || !state.isHost) return;
    const now = Date.now();
    if (r.phase === "look") {
      await fbUpdate(relayPath(), { phase: "write", phaseEndsAt: now + WRITE_MS, updatedAt: now });
    } else if (r.phase === "write") {
      await fbUpdate(relayPath(), { phase: "pick", currentTurnIndex: r.startIndex || 0, phaseEndsAt: now + TURN_MS, updatedAt: now });
    } else if (r.phase === "pick") {
      await advanceTurnOrReveal();
    }
  } catch (err) {
    console.warn("[firebase] relay phase advance failed:", err);
  } finally {
    state.relayAdvancing = false;
  }
}

function nextTurnIndex(order, current) {
  if (!order.length) return null;
  let next = ((current || 0) + 1) % order.length;
  let guard = 0;
  while (guard++ < order.length) {
    const p = state.lobbyPlayers?.[order[next]];
    if (p && isFreshPlayer(p)) return next;
    if (order.length <= 2) return null;
    next = (next + 1) % order.length;
  }
  return null;
}
async function advanceTurnOrReveal() {
  const r = state.relay;
  if (!r) return;
  const order = r.turnOrder || [];
  if (!order.length) return;
  const picksArr = Object.values(r.picks || {});
  const now = Date.now();
  if ((r.targetsFound || 0) >= 3 || picksArr.length >= order.length * 2) {
    await fbUpdate(relayPath(), { phase: "reveal", phaseEndsAt: now + REVEAL_MS, updatedAt: now });
    return;
  }
  const next = nextTurnIndex(order, r.currentTurnIndex || 0);
  if (next === null) return;
  await fbUpdate(relayPath(), { currentTurnIndex: next, phaseEndsAt: now + TURN_MS, updatedAt: now });
}

function handleRelaySnapshot(v) {
  if (!v || typeof v !== "object") return;
  state.relay = v;
  if (v.round) state.round = v.round;
  if (v.diff && DIFFS[v.diff]) {
    state.diff = v.diff;
    syncDiffUI();
  }
  if (v.phase === "look") {
    if (state.relayNoteSubmittedFor === v.round) showRelayWaiting();
    else enterRelayLook(v);
  } else if (v.phase === "write") {
    if (state.relayNoteSubmittedFor === v.round) showRelayWaiting();
    else enterRelayWrite(v);
  } else if (v.phase === "pick") {
    if (state.relayNoteSubmittedFor !== v.round) enterRelayWrite(v);
    else renderRelayPick(v, false);
  } else if (v.phase === "reveal") {
    enterRelayReveal(v);
  }
  updateChatVisibility();
}

function enterRelayLook(v) {
  if (state.currentScreen === "scrLook" && state.relayLookRound === v.round) return;
  buildBoard();
  state.relayLookRound = v.round;
  state.relayGridBlanked = false;
  state.relayLastPickedSlot = null;
  state.relayWaitingTurnId = null;
  const base = DIFFS[v.diff] || DIFFS.normal;
  const phaseStart = v.phaseEndsAt - base.seconds * 1000;
  state.relayLookEndsAt = phaseStart + lookSecondsForLevel(myLevel(), v.diff) * 1000;
  renderLookGrid();
  showScreen("scrLook");
}

function renderRelayHiddenGrid() {
  const grid = $("lookGrid");
  grid.innerHTML = "";
  state.tiles.forEach((t, idx) => {
    const el = document.createElement("div");
    el.className = "tile";
    el.innerHTML = `<div class="tile-hidden-num">${idx + 1}</div>`;
    grid.appendChild(el);
  });
}

function enterRelayWrite(v) {
  if (state.currentScreen === "scrWrite") return;
  openWritePhase();
  const chars = charLimitForLevel(myLevel(), v.diff);
  state.relayCharLimit = chars;
  const inp = $("noteInput");
  inp.maxLength = chars;
  updateCharCount();
}

export function enterRelayWriteEarly() {
  if (state.relay) enterRelayWrite(state.relay);
}

export async function submitRelayNote() {
  const round = state.relay?.round || state.round;
  state.note = $("noteInput").value.trim() || "(no note left!)";
  try {
    await withTimeout(fbSet(notePath(), { note: state.note, updatedAt: Date.now() }), 4000, null);
  } catch (err) {
    console.warn("[firebase] relay note write failed:", err);
  }
  state.relayNoteSubmittedFor = round;
  showRelayWaiting();
}

function showRelayWaiting() {
  $("waitingDesc").textContent = state.relay?.phase === "pick" ? "Waiting for your turn…" : "Waiting for everyone to write…";
  showScreen("scrWaiting");
  renderRelayWaitingStatus();
}

function renderRelayWaitingStatus() {
  const r = state.relay;
  if (!r || r.phase !== "write") return;
  const order = r.turnOrder || [];
  const submitted = new Set(Object.keys(state.relayNotes || {}));
  const readyCount = order.filter((id) => submitted.has(id)).length;
  $("waitingDesc").textContent = `Waiting for everyone to write… ${readyCount}/${order.length || "?"}`;
}

function picksArray(v) {
  return Object.values((v && v.picks) || {});
}

function renderRelayPick(v, final) {
  if (state.relayBoardRound !== v.round) {
    buildBoard();
    state.relayBoardRound = v.round;
  }
  const picksArr = picksArray(v);
  const order = v.turnOrder || [];
  const turnId = order[v.currentTurnIndex];
  const myTurn = !final && v.phase === "pick" && turnId === getClientId();
  const alreadyPicked = myTurn && state.relayLastPickedSlot === picksArr.length;
  $("pickerNoteWrap").classList.remove("hide");
  $("pickerNoteText").textContent = state.note || "(no note)";
  if (!final) {
    $("resultBanner").classList.add("hide");
    $("roundDoneBar").classList.add("hide");
  }
  $("picksLeft").textContent = final
    ? "Round complete"
    : alreadyPicked
      ? "Waiting for the other player…"
      : myTurn
        ? "Your turn — pick a tile"
        : `${nameOf(turnId)}'s turn`;
  const tList = $("targetsList");
  tList.innerHTML = "";
  state.targets.forEach((tIdx) => {
    const t = state.tiles[tIdx];
    const found = picksArr.some((p) => p.tile === tIdx && p.hit);
    const chip = document.createElement("div");
    chip.className = "target-chip" + (found ? " found" : "");
    chip.innerHTML = `<span class="${t.cls}" style="font-size:1.15rem;">${t.sym}</span><span>${t.label}</span>`;
    tList.appendChild(chip);
  });
  const grid = $("pickGrid");
  grid.innerHTML = "";
  state.tiles.forEach((t, idx) => {
    const entry = picksArr.find((p) => p.tile === idx);
    const el = document.createElement("div");
    el.className = "tile";
    if (entry || final) {
      if (entry) el.classList.add(entry.hit ? "hit" : "miss");
      else if (state.targets.includes(idx)) el.classList.add("missed-target");
      el.innerHTML = `
        <span class="tile-num">${idx + 1}</span>
        <div class="symbol ${t.cls}">${t.sym}</div>
        <div class="sym-label">${t.label}</div>
      `;
    } else {
      el.innerHTML = `<div class="tile-hidden-num">${idx + 1}</div>`;
      if (myTurn && !alreadyPicked) {
        el.classList.add("clickable");
        el.addEventListener("click", () => handleRelayPick(idx));
      }
    }
    grid.appendChild(el);
  });
  showScreen("scrPick");
}

async function handleRelayPick(idx) {
  const r = state.relay;
  if (!r || r.phase !== "pick") return;
  const order = r.turnOrder || [];
  if (order[r.currentTurnIndex] !== getClientId()) return;
  const picksArr = picksArray(r);
  if (state.relayLastPickedSlot === picksArr.length) return;
  if (picksArr.some((p) => p.tile === idx)) return;
  const hit = state.targets.includes(idx);
  const newIndex = picksArr.length;
  const targetsFound = (r.targetsFound || 0) + (hit ? 1 : 0);
  const now = Date.now();
  const patch = {
    [`picks/${newIndex}`]: { byId: getClientId(), byName: state.myName || "Player", tile: idx, hit },
    targetsFound,
    updatedAt: now
  };
  if (targetsFound >= 3 || newIndex + 1 >= order.length * 2) {
    patch.phase = "reveal";
    patch.phaseEndsAt = now + REVEAL_MS;
  } else {
    const next = nextTurnIndex(order, r.currentTurnIndex || 0);
    if (next !== null) patch.currentTurnIndex = next;
    patch.phaseEndsAt = now + TURN_MS;
  }
  state.relayLastPickedSlot = newIndex;
  try {
    await fbUpdate(relayPath(), patch);
  } catch (err) {
    console.warn("[firebase] relay pick write failed:", err);
  }
}

function enterRelayReveal(v) {
  renderRelayPick(v, true);
  const picksArr = picksArray(v);
  const mine = picksArr.filter((p) => p.byId === getClientId());
  const myHits = mine.filter((p) => p.hit).length;
  const banner = $("resultBanner");
  banner.className = "score-banner " + (myHits > 0 ? "great" : (v.targetsFound || 0) > 0 ? "ok" : "low");
  $("resultText").textContent = `Team found ${v.targetsFound || 0} / 3`;
  $("resultPts").textContent = `You: ${myHits}`;
  banner.classList.remove("hide");
  $("btnNextRound").textContent = "Next Round →";
  $("roundDoneBar").classList.remove("hide");
  showScreen("scrPick");
  recordRelayScore(v, myHits);
}

function recordRelayScore(v, myHits) {
  if (state.relayScoreRecordedFor === v.round) return;
  if (!(v.turnOrder || []).includes(getClientId())) return;
  state.relayScoreRecordedFor = v.round;
  const prev = state.myRelayScore || { score: 0, hits: 0, streak: 0 };
  const totalHits = (prev.hits || 0) + myHits;
  const updated = {
    name: state.myName || prev.name || "Player",
    score: (prev.score || 0) + myHits,
    level: levelForHits(totalHits),
    hits: totalHits,
    streak: myHits > 0 ? (prev.streak || 0) + 1 : 0,
    updatedAt: Date.now()
  };
  state.myRelayScore = updated;
  fbSet(scorePath(), updated).catch(() => {});
}

export async function startRelayRound(nextRound) {
  if (state.relayStarting) return false;
  state.relayStarting = true;
  try {
    if (!state.fbReady) await fbReadyWithTimeout(4000);
    if (!state.fbReady) return false;
    if (nextRound) {
      const snap = await withTimeout(fbGetSnapshot(relayPath()), 3000, null);
      const cur = snap?.exists() ? snap.val() : null;
      if (!cur || cur.phase !== "reveal") return false;
    }
    const order = freshLobbyEntries()
      .sort(([idA, a], [idB, b]) =>
        ((a?.joinedAt || a?.updatedAt || Infinity) - (b?.joinedAt || b?.updatedAt || Infinity)) ||
        idA.localeCompare(idB))
      .map(([id]) => id);
    if (order.length < 2) return false;
    const round = nextRound || state.lobbySettings?.round || state.round || 1;
    const diff = state.lobbySettings?.diff || state.diff || "normal";
    const startIndex = (round - 1) % order.length;
    const now = Date.now();
    for (const pid of order) {
      try { await withTimeout(fbRemove(`${notesPath()}/${pid}`), 3000, null); } catch {  }
    }
    await fbSet(relayPath(), {
      round,
      diff,
      phase: "look",
      phaseEndsAt: now + (DIFFS[diff] || DIFFS.normal).seconds * 1000,
      turnOrder: order,
      startIndex,
      currentTurnIndex: startIndex,
      picks: {},
      targetsFound: 0,
      updatedAt: now
    });
    state.round = round;
    state.diff = diff;
    if (state.isHost) await setLobbySettings({ round });
    return true;
  } catch (err) {
    console.warn("[firebase] start relay round failed:", err);
  } finally {
    state.relayStarting = false;
  }
}
