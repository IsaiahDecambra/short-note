import { state } from "./state.js";

export const $ = (id) => document.getElementById(id);

export function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

export function storageGet(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
export function storageSet(key, val) {
  try { localStorage.setItem(key, val); } catch { /* private mode */ }
}

export function typedName() {
  const el = $("nameInput");
  return el ? el.value.trim().slice(0, 24) : "";
}

export function withTimeout(promise, ms, fallback) {
  return Promise.race([
    Promise.resolve(promise),
    new Promise((resolve) => setTimeout(() => resolve(fallback), ms))
  ]);
}

// Presence freshness: heartbeat writes land every ~15s while a tab is
// alive, so anything not updated within this window counts as departed
// (covers missed onDisconnect cleanups as a fallback).
export const PLAYER_STALE_MS = 45000;
export function isFreshPlayer(player) {
  const ts = player?.updatedAt;
  return !ts || (Date.now() - ts <= PLAYER_STALE_MS);
}

export function stopTimer() {
  if (state.timerId) {
    clearInterval(state.timerId);
    state.timerId = null;
  }
}
