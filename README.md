# Short Note

Pass-and-play or separate-Chromebook multiplayer game. Player 1 (Looker)
memorizes a 3×3 grid, writes a short note, and Player 2 (Picker) uses only
that note to find 3 target tiles.

## Running locally

Firebase is loaded from the CDN, so the page must be served over HTTP(S)
(module imports don't work reliably from `file://`):

```sh
python3 -m http.server 8000
# then open http://localhost:8000 in the browser
```

Or deploy `index.html` to any static host (e.g. GitHub Pages). The
`firebase` npm package in `package.json` pins the same SDK version
(13.5.0) that the page loads from the Firebase CDN — no build step.

## Project structure

Each file has a single purpose; `js/main.js` wires them together.

| File | Purpose |
|---|---|
| `index.html` | Page markup/screens only |
| `styles/base.css` | Theme tokens, reset, layout, cards/top bar |
| `styles/components.css` | Buttons, inputs, tiles, notes, banners |
| `styles/help.css` | How-to-Play overlay |
| `js/constants.js` | Difficulties, colors, shapes |
| `js/state.js` | Shared mutable game state |
| `js/util.js` | DOM/storage/timeout helpers |
| `js/firebase-client.js` | Firebase config, lazy SDK load, raw RTDB primitives |
| `js/rooms.js` | Room sync + lobby presence/code generation |
| `js/board.js` | Seeded RNG and board generation |
| `js/ui.js` | Screen navigation, lobby/help rendering |
| `js/look.js` | Looker ready/look phase and its timer |
| `js/note.js` | Write-note phase |
| `js/pick.js` | Picker phase, picks, scoring |
| `js/party.js` | Relay mode (3–8 players): shared board, private notes, turn picks, personal levels/scores |
| `js/tutorial.js` | Guided step-by-step tutorial (static example grid/answers) from the main menu |
| `js/main.js` | Entry point: event wiring, boot, room-snapshot routing |

## Firebase setup (Realtime Database)

The web config in `index.html` already points at project
`short-note-60450`. The config values (`apiKey`, `appId`, …) are **not
secrets** — they're identifiers; access control is done with database
rules.

1. In the [Firebase console](https://console.firebase.google.com/project/short-note-60450)
   go to **Build → Realtime Database → Create database**. If you start in
   "test mode", its rules **expire after 30 days** — deploy the real rules
   below so multiplayer keeps working.
2. Deploy `database.rules.json` either:
   - **Console:** Realtime Database → Rules tab → paste the contents of
     `database.rules.json` → Publish, or
   - **CLI:** `npx firebase-tools login && npx firebase-tools deploy --only database`
     (uses `firebase.json` in this repo).

The rules allow anyone who can reach the database to read/write a room
node, but validate its shape (round/difficulty/status/note/picks/hits).
That is fine for a classroom game where the room code is the "password",
but anyone with the database URL could write junk rooms — tighten later
(e.g. require Firebase Anonymous Auth) if the project is ever public.

## Lobbies & presence

Players pick a name, then one taps **Create Lobby** (generates a unique
code like `XCZYWA` — 6 random letters, checked against existing
lobbies/rooms so a code in use is never re-issued; there is no shared
default code) and the other
enters that code and taps **Join**. Presence lives at `lobbies/<CODE>/<clientId>` as
`{name, role, updatedAt}`, is removed automatically when a tab closes
(`onDisconnect`), and is shown as a live player list in the lobby and on
the waiting screen, so both players can confirm they're connected to the
same lobby before a round starts. The player who created the lobby is
its host: creating a lobby opens a settings popup (visibility,
mode, max players), and the host can reopen it anytime with the
Settings button to change difficulty/start round/visibility/mode/
max players; those sync live to the other players via
`lobbySettings/<CODE>` (non-hosts see them read-only, and joining
is rejected once the max player count is reached). The host also
chooses whether the lobby is **public** (listed under Public Lobbies
for anyone to join, via the separate `publicLobbies/<CODE>` directory)
or **private** (joinable only with its code, never listed). Once a
player takes Looker or Picker that role button hides for everyone;
roles swap automatically when a round finishes (triggered by the
Picker's finishing picks), and tapping Next Round goes straight
into your new role. The host can instead set the lobby to **Relay**
mode (3–8 players, capped at join): everyone memorizes the same
grid, writes a private note, then picks one tile each in turn on
the shared board (`relayRooms/<CODE>`, `relayNotes/<CODE>`,
`relayScores/<CODE>`), with personal score/level progression.
Lobby chat (`chats/<CODE>`) is available in the lobby and while
waiting/handoff, but hidden during look/write/pick phases; message
text and usernames are censored client-side before sending.

## How multiplayer syncs

Room codes map to `rooms/<CODE>` in the Realtime Database:

```json
{
  "round": 1,
  "diff": "normal",
  "status": "waiting | picking | done",
  "note": "1RS 2BT 3GC",
  "picks": [0, 4, 8],
  "hits": 2,
  "updatedAt": 1700000000000
}
```

- **Player 1 (Looker)** claims the room (`status: "waiting"`, clears any
  old note) when starting a round — this also fixes the round/difficulty
  on both devices, so both derive the identical board.
- On locking the note, Player 1 publishes it (`status: "picking"`).
- **Player 2 (Picker)** joins with the same room code and waits on a
  "Waiting for Player 1…" screen; the note appears automatically.
- When Player 2 finishes picking, the result (`status: "done"`) is
  published and Player 1's handoff screen shows the score live.

Rounds are gated on both players being present: a Looker cannot start
until a Picker is in the lobby, and a Picker cannot enter the pick
phase until the Looker is present, so neither player can continue a
round alone. Pass-and-play never needs Firebase.
