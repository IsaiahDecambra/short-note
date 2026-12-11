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
  const limit = state.relayActive && state.relayCharLimit ? state.relayCharLimit : cfg.chars;
  $("charCount").textContent = `${$("noteInput").value.length} / ${limit}`;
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
    state.fbRole = "looker";
    if (typeof subscribeFn === "function") subscribeFn();
    const msg = $("fbSyncMsg");
    msg.textContent = "Sending your note…";
    msg.className = "fb-status wait";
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
        msg.textContent = "";
        msg.classList.add("hide");
      } else {
        msg.textContent = "Couldn't send your note. Use Copy Share Link or read the note out loud.";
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
