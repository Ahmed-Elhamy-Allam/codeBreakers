# MAUIPOWERUP 🟢 `>_`

A high-energy, real-time multiplayer **code-cracking party game**. Each player
cracks their own secret code for their **team**, racing a shared clock (or a
shared pool of tries) across **3 rounds**. Crack it first to earn tactical
**boosters and destroyers**. Built fully in TypeScript.

- **Frontend:** Vue 3 (`<script setup lang="ts">`) + Vite
- **Styling:** Tailwind CSS — "Arcade Vault" game theme (chunky 3D buttons, team mascots, ring timer, power-up cards)
- **State:** Pinia (strongly typed)
- **Real-time:** Ably (pub/sub + presence) via serverless token auth
- **Backend:** Vercel Serverless Functions (TypeScript) + Upstash Redis
- **Audio:** fully synthesized Web Audio API (no asset files)
- **Anti-cheat:** secret codes live only in Redis + are validated server-side.
  The plaintext code is **never** sent to the browser.

---

## 1. Prerequisites

- Node.js **18+**
- An [Ably](https://ably.com) account (free tier)
- A Vercel account + the Vercel CLI: `npm i -g vercel`
- An **Upstash for Redis** store connected to your Vercel project

## 2. Install

```bash
npm install
```

## 3. Environment variables

Copy `.env.example` to `.env.local` and fill it in:

```bash
cp .env.example .env.local   # (PowerShell: Copy-Item .env.example .env.local)
```

| Variable | Scope | Purpose |
|---|---|---|
| `ABLY_API_KEY` | server only | Mint Ably tokens in `/api/auth-ably`. **Never** prefix with `VITE_`. |
| `KV_REST_API_URL` | server only | Upstash Redis REST URL (auto-injected by Vercel). |
| `KV_REST_API_TOKEN` | server only | Upstash Redis REST token (auto-injected by Vercel). |
| `VITE_ABLY_CLIENT_ID` | client | Optional presence client id. |

> The Redis helper also accepts the native Upstash names
> `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`.

### Getting the Ably key
1. Sign up at https://ably.com, create an app named `mauipowerup`.
2. Open the app → **API Keys** → copy the root key (`xxxx.yyyy:zzzz`).
3. Put it in `.env.local` as `ABLY_API_KEY=...`.

### Getting the Redis store (same Vercel project as your app)
1. In the Vercel dashboard → your project → **Storage** → **Create Database**.
2. Under **Marketplace Database Providers** expand **Upstash** and pick
   **Upstash for Redis**.
3. Choose the **free** plan + a region, name it `mauipowerup-kv`.
4. **Connect** it to your project for Production + Preview + Development.
5. Sync the injected vars locally:
   ```bash
   vercel link
   vercel env pull .env.local
   ```

## 4. Run locally

```bash
npm run dev            # http://localhost:5173
```

**Why `/api` used to 404:** `npm run dev` starts only Vite, the frontend
server. The `/api/*` routes are Vercel serverless functions that Vite can't
run, so `POST /api/auth-ably` returned 404. Without that token the browser
can't connect to Ably, and Ably is what carries players to each other.

**Now:** the dev server forwards `/api/*` to the deployed app
(`https://code-breakers-flax.vercel.app`, set in `vite.config.ts`). Your local
frontend uses the real Ably + Redis, so real multiplayer works with no keys on
your machine.

| Command | What runs locally | Backend |
|---|---|---|
| `npm run dev` | frontend | deployed `/api` (Ably + Redis) |
| `npm run dev:lan` | same, reachable on your network | lets friends on your Wi-Fi open `http://<your-ip>:5173` |
| `npm run dev:vercel` | frontend **and** `/api` | your own `.env.local` keys |
| `npm run dev:offline` | everything, in the browser | none; tabs play each other |

Use another deployment (e.g. a Vercel preview) with
`VITE_API_PROXY=https://… npm run dev`, or turn the proxy off with
`VITE_API_PROXY=off`.

> ⚠️ **Everyone in a room must run the same version of the game.** The
> redesign changed the realtime messages, so a player on the old deployed site
> can't share a room with someone running this branch. Either everyone runs
> this branch (`npm run dev` / `dev:lan`), or deploy it (a Vercel preview of
> the `redesign` branch works) and share that URL. Also deploy the branch's
> `/api` changes: they fix the Mercy-in-hard-mode code bug on the server.

## Tests

```bash
npm test               # 178 tests: rules engine, API handlers, multiplayer sims, UI
npm run test:coverage
```

- `tests/integration/multiplayer.test.ts` runs whole games with several
  simulated players. They talk over an in-memory Ably stand-in, and every
  guess, hint and resize goes through the **real** serverless handlers backed
  by in-memory Redis. It covers boosters, races, disconnects, host migration,
  rejoin, missed messages, clock skew, and tries and time limits.
- `tests/unit/engine.test.ts` covers the pure rules in `src/game/engine.ts`.
- `tests/api/*` covers code generation, scoring and every endpoint.
- `tests/components/*` covers the views and components.

## 5. Build / deploy

```bash
npm run build          # type-checks (vue-tsc) then builds to dist/
vercel deploy          # or push to the connected GitHub repo
```

Add the same env vars to Vercel:

```bash
vercel env add ABLY_API_KEY
# Redis vars are added automatically when you connect the Upstash store.
```

---

## How to play

1. **Host** creates a room and configures it in the lobby:
   - Mode: **Time-Limited** (default 10 shared min) or **Tries-Limited**.
   - Hint cost, number of teams (2–4), and **Hard Mode** (unique digits).
2. Players join with the room code and pick a team. The host can drag players
   between teams.
3. Each round, every player cracks their own code (default 4 digits):
   - 🟩 **green** = right digit, right place → permanently locked.
   - 🟨 **yellow count** = right digit, wrong place.
   - ⬛ absent = not in the code.
4. Crack it and you're dealt **3 random power-up cards** (common / rare / epic)
   from an 11-card deck — keep one:
   - ⚡ **Team Boost**, 🛡️ **Shield** (blocks the next attack), ✖️2 **Double Down**
   - 💣 **Sabotage**, 🧊 **Freeze** (8s), 🌫️ **Fog** (12s), 🔀 **Keypad Scramble** (15s),
     🦹 **Steal** (from the leading team), 🔥 **Difficulty Up**
   - 🕊️ **Mercy** (−1 digit for a teammate), 🔍 **X-Ray** (reveals a teammate's digit)
5. Hints cost from the shared pool and give math or position clues (never a
   digit). They never repeat and get cheaper the longer you've been guessing.
6. 🔥 Two or more improving guesses in a row put you **on fire** for bonus points.
   Everyone sees each player's live progress, and a ⚠️ alert fires when a rival
   is one digit away. Fling 😂 🔥 💀 emotes at any time.
7. At the end the podium shows scores, **awards** (Sniper, Saboteur, Clutch, Big
   Brain, On Fire, Turtle), XP earned, a **share card**, and a host **Rematch** button.

**Game types:** Classic · 🤝 Relay (one code per team, take turns) · 🐉 Boss Vault
(the whole room vs one giant code) · ⚡ Blitz (1-minute rounds) — plus an optional
⚔️ **sudden-death finale** (same code for everyone, first crack wins +1500).

**Also:** 🗓️ **Daily Vault** (solo daily code with a global leaderboard,
`POST /api/daily`), 📺 **TV mode** (watch a room on a big screen), and local
**XP / levels / tile skins**. The ✨ *What's new* button in the header lists it all.

---

## Project structure

```
api/                     Vercel serverless (TypeScript)
  auth-ably.ts           mints scoped Ably tokens
  create-code.ts         generates + stores a secret code in Redis
  validate-guess.ts      authoritative Mastermind scoring
  resize-code.ts         Difficulty Up / Mercy digit resizing
  hint.ts                math-puzzle hints
  _lib/                  kv (Redis), http helpers, code gen/scoring
src/
  types/game.ts          all domain models + Ably event contracts
  services/              ably.ts, api.ts, SoundService.ts
  game/engine.ts         pure game rules (pools, scoring, merging, round flow)
  stores/gameStore.ts    the game loop on top of the engine (Pinia)
  dev/offline.ts         dev-only offline transport + API
  router/                vue-router routes
  views/                 HomeView, LobbyView, GameRoom
  components/            CodeInput, GuessHistory, PoolMeter,
                         TeamScoreboard, BoosterModal, Leaderboard, SoundToggle
```

## Security notes

- The secret code never appears in any client payload, Pinia state, or Ably
  message — only per-slot feedback (`correct`/`present`/`absent`) is broadcast.
- Guesses are validated in `/api/validate-guess` against the Redis-stored code.
- ⚠️ **Rotate your Ably key before going public** if it was ever shared in
  plaintext (e.g. in chat). Delete it in the Ably dashboard, create a fresh one,
  and update `.env.local` + Vercel env.
```
