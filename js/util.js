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
  try { localStorage.setItem(key, val); } catch {  }
}
export function storageRemove(key) {
  try { localStorage.removeItem(key); } catch {  }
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
export const PLAYER_STALE_MS = 45000;
export function isFreshPlayer(player) {
  const ts = player?.updatedAt;
  return !ts || (Date.now() - ts <= PLAYER_STALE_MS);
}
const BAD_WORDS = [
  "fuck", "fucker", "fuckers", "fucking", "fucked", "motherfucker", "shit", "shitty", "bullshit", "dipshit", "shithead",
  "bitch", "bitches", "asshole", "assholes", "jackass", "bastard", "dick", "dickhead", "cock", "pussy", "cunt",
  "whore", "slut", "retard", "retarded", "nigger", "nigga", "faggot", "fag", "kike", "spic", "chink", "tranny",
  "sex", "porn", "cum", "tit", "tits", "ass", "arse", "wanker", "twat", "damn", "goddamn", "hell"
];
const SEVERE_WORDS = ["fuck", "motherfucker", "shit", "bullshit", "bitch", "cunt", "whore", "asshole", "nigger", "nigga", "faggot"];
const BAD_SET = new Set(BAD_WORDS);
const BAD_COLLAPSED = new Set(BAD_WORDS.map((w) => w.replace(/(.)\1+/g, "$1")).filter((w) => w.length >= 3 && w !== "as"));
const LEET = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "@": "a", "$": "s" };
function normalizeWord(word) {
  return word.toLowerCase().replace(/[0134578@$]/g, (c) => LEET[c] || c).replace(/[^a-z]/g, "");
}
function isBadWord(norm) {
  const collapsed = norm.replace(/(.)\1+/g, "$1");
  if (BAD_SET.has(norm) || BAD_COLLAPSED.has(collapsed)) return true;
  return SEVERE_WORDS.some((w) => norm.includes(w) || collapsed.includes(w));
}
export function censorText(text) {
  if (!text) return text || "";
  let result = String(text);
  result = result.replace(/[A-Za-z0-9]+(?:[.\-_*!][A-Za-z0-9]+)+/g, (span) =>
    isBadWord(normalizeWord(span)) ? "*".repeat(span.length) : span);
  result = result.replace(/[A-Za-z0-9@$]+/g, (token) =>
    isBadWord(normalizeWord(token)) ? "*".repeat(token.length) : token);
  return result;
}

export function stopTimer() {
  if (state.timerId) {
    clearInterval(state.timerId);
    state.timerId = null;
  }
}
