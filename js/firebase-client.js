// Firebase connection only: config, lazy SDK load, and raw Realtime
// Database primitives. Game/room semantics live in rooms.js.
//
// Loaded via dynamic import so a blocked CDN / offline device doesn't
// break pass-and-play or the share-link flow.
// Web config is not a secret (it's the project identifier); access is
// controlled by the database rules in database.rules.json — deploy them.
// Analytics is intentionally omitted: multiplayer doesn't need it, and
// getAnalytics() can throw in unsupported contexts.
import { state } from "./state.js";
import { withTimeout } from "./util.js";

const FB_VERSION = "13.5.0"; // matches the `firebase` version in package.json
const firebaseConfig = {
  apiKey: "AIzaSyAluURrzUfrTLkqLgcQZYgVkPhMG8NTwY4",
  authDomain: "short-note-60450.firebaseapp.com",
  databaseURL: "https://short-note-60450-default-rtdb.firebaseio.com",
  projectId: "short-note-60450",
  storageBucket: "short-note-60450.firebasestorage.app",
  messagingSenderId: "398698114975",
  appId: "1:398698114975:web:90115616a297ec3799d7aa",
  measurementId: "G-ETP0H4T42P"
};

let fbDb = null;
let fbApi = null; // firebase/database module, loaded lazily
let fbInitPromise = null;
let fbInitState = "idle"; // idle | loading | ready | failed

export function getFbInitPromise() {
  return fbInitPromise;
}

export function getFbInitState() {
  return fbInitState;
}

export function initFirebase() {
  if (fbInitPromise) return fbInitPromise;
  fbInitState = "loading";
  fbInitPromise = (async () => {
    try {
      const appMod = await import(`https://www.gstatic.com/firebasejs/${FB_VERSION}/firebase-app.js`);
      const dbMod = await import(`https://www.gstatic.com/firebasejs/${FB_VERSION}/firebase-database.js`);
      const app = appMod.initializeApp(firebaseConfig);
      fbDb = dbMod.getDatabase(app);
      fbApi = dbMod;
      state.fbReady = true;
      fbInitState = "ready";
      console.info("[firebase] connected to", firebaseConfig.projectId);
    } catch (err) {
      state.fbReady = false;
      fbInitState = "failed";
      console.warn("[firebase] unavailable, using fallbacks:", err);
    }
  })();
  return fbInitPromise;
}

export async function fbReadyWithTimeout(ms = 4000) {
  if (state.fbReady) return true;
  if (!fbInitPromise) return false;
  return withTimeout(fbInitPromise.then(() => state.fbReady), ms, false);
}

function fbRef(path) {
  return fbApi.ref(fbDb, path);
}

export async function fbGetSnapshot(path) {
  return fbApi.get(fbRef(path));
}

export async function fbSet(path, value) {
  return fbApi.set(fbRef(path), value);
}

export async function fbUpdate(path, value) {
  return fbApi.update(fbRef(path), value);
}

export async function fbRemove(path) {
  return fbApi.remove(fbRef(path));
}

// Returns the unsubscribe function.
export function fbOnValue(path, onSnapshot, onError) {
  return fbApi.onValue(fbRef(path), onSnapshot, onError);
}

export function fbOnDisconnectRemove(path) {
  return fbApi.onDisconnect(fbRef(path)).remove();
}

export function fbOnDisconnectCancel(path) {
  return fbApi.onDisconnect(fbRef(path)).cancel();
}
