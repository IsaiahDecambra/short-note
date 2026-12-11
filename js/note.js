import { state } from "./state.js";
import { DIFFS } from "./constants.js";
import { $ } from "./util.js";
import { showScreen } from "./ui.js";
import { fbUpdateRoom } from "./rooms.js";

export function openWritePhase() {
  const cfg = DIFFS[state.diff];
  const inp = $("noteInput");
  inp.value = "";
  inp.maxLength = cfg.chars;
  updateCharCount();
  showScreen("scrWrite");
  setTimeout(() => inp.focus(), 50);
}

export function updateCharCount() {
  const cfg = DIFFS[state.diff];
  $("charCount").textContent = `${$("noteInput").value.length} / ${cfg.chars}`;
}

export function lockNote(subscribeFn) {
  state.note = $("noteInput").value.trim() || "(no note left!)";
  if (state.mode === "pass") {
    showScreen("scrPass");
  } else {
    $("handoffMeta").textContent = `Room ${state.room} · Round ${state.round} (${DIFFS[state.diff].label})`;
    $("handoffNote").textContent = state.note;
    $("copyMsg").classList.add("hide");
    $("handoffResult").classList.add("hide");
    showScreen("scrHandoff");

    // Publish to Firebase so Player 2 (same Room Code) gets it live.
    // Fire-and-forget: the share link below remains the fallback.
    state.fbRole = "looker";
    if (typeof subscribeFn === "function") subscribeFn();
    const msg = $("fbSyncMsg");
    if (state.fbReady) {
      msg.textContent = "Sending your note to Player 2 via Firebase…";
      msg.className = "fb-status wait";
    } else {
      msg.textContent = "Connecting to Firebase to send your note… (Share Link below works regardless)";
      msg.className = "fb-status wait";
    }
    fbUpdateRoom({
      round: state.round,
      diff: state.diff,
      status: "picking",
      note: state.note,
      picks: null,
      hits: null
    }).then((ok) => {
      if (state.currentScreen !== "scrHandoff") return;
      if (ok) {
        msg.textContent = "Note sent! Player 2 will see it automatically. This screen shows their result when they're done.";
        msg.className = "fb-status ok";
      } else {
        msg.textContent = "Couldn't confirm delivery via Firebase — use Copy Share Link or read the note out loud.";
        msg.className = "fb-status bad";
      }
    });
  }
}

export function buildShareURL() {
  const params = new URLSearchParams({
    room: state.room,
    round: String(state.round),
    diff: state.diff,
    note: state.note
  });
  return `${window.location.origin}${window.location.pathname}#${params.toString()}`;
}
