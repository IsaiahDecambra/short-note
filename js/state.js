export const state = {
  mode: "pass",
  diff: "normal",
  room: "",
  round: 1,
  totalScore: 0,
  totalPossible: 0,
  tiles: [],
  targets: [],
  picks: [],
  note: "",
  timerId: null,
  // Firebase multiplayer (optional: pass-and-play + share link work without it)
  fbReady: false,
  fbRole: null, // "looker" | "picker" | null
  fbUnsub: null,
  currentScreen: "scrHome",
  joinedViaLink: false,
  fbLastKey: "",
  helpPausedLook: false,
  lookEndsAt: 0,
  lookRemainingMs: 0,
  // Lobby / presence
  clientId: "",
  myName: "",
  inLobby: false,
  lobbyUnsub: null,
  lobbyPlayers: {},
  heartbeatId: null,
  lastRoomVal: null,
  waitTimerId: null
};
