# Implementation plan

Companion to `PLAN_APP.md`: it records the decisions taken on top of that plan and the order of work.
Where the two disagree, this file wins.

## Decisions

| Topic | Decision |
|---|---|
| Language | UI stays in **English** (code comments in Spanish, as now). Block ids stay as in the plan: `tactica`, `partidas`, `analisis`, `estrategia`, `finales`, `aperturas`, `lectura`; the UI shows English labels. |
| Commits | The user reviews and commits. Each phase ends with build + lint clean and a short summary, then stop. |
| Release | Progressive: each finished phase is merged to `main` and deployed. Woodpecker 2 (set 2 + library) is behind a build flag: always on in dev, on in production only when the build has `VITE_WOODPECKER2=1`. Even then, set 2 is chosen by hand in Settings once set 1 cycles 4–5 are done. |
| Local testing | Dev builds never sync: the Dexie Cloud URL is ignored unless `import.meta.env.PROD`. A "DEV · local data" badge shows in the header. Real data is loaded locally by importing an exported backup. |
| Backup | Current format is already `version: 4`; the new one is `version: 5`. Import keeps accepting 1–4. PDFs are never included. |
| Navigation | 5 tabs: **Today** · **Train** (Woodpecker, Library, Review, Openings, Endgames) · **Games** (store + analysis) · **Study** (Books, Concepts, Guess the move) · **More** (Stats, Review panel, Sync, Settings). |
| Time per block | Puzzle and card time is already stored in `attempts.timeMs` / `reviews.timeMs`; it is read from there, **not** duplicated in `timeLogs`. `timeLogs` holds everything else (timer, reading, analysis, endgames). Daily goal and streak keep working. |
| Daily goal | The day's goal is the minutes of its planned tasks. The fixed goal in Settings only applies to days with nothing planned; rest days (not in the planner days) never break the streak. A day is met when the planned minutes are reached or every task is ticked. |
| Progress | The app header shows a ring with today's time in the open screen's block (Woodpecker, Library, Review → Tactics; Openings; Games → Analysis; a book or concept → its block) against what's planned for that block, or the whole day elsewhere; tapping it lists today's tasks with their progress. A task's time is what was timed with it, then its block's time that day, filled in task order (`src/lib/progress.ts`). |
| Fixed sessions | Weekly fixed sessions in Settings (default: Club class, Tuesday, 90 min, Strategy + Analysis). Placed first on their day and not counted toward the daily maximum (3 tasks / max minutes), since it's time away from home study; their minutes come out of their blocks' weekly time, split evenly. When finished (timer or "Log"), you split the real minutes between the blocks. Not rolled over if missed. |
| Manual tasks | Everything kept when regenerating (done tasks, manual tasks, fixed sessions) counts toward its block's weekly minutes, so a manual club game replaces a planned slow game. Kept games without an analysis still get one the same or the next day. |
| Books | `books` table (synced; in backups without PDFs). Seeded with the plan's 5 books (English titles, stable `#bk-…` ids): Chernev active in Strategy; Stean and Fischer queued in Strategy; Silman queued in Endgames; Soltis as reference. One active book per block; finishing it activates the next queued one in that block. Reading time isn't stored on the book: it's the `timeLogs` with `refType: "book"` (active time with the PDF open, or the paper-reading timer). "Reading" and "Model game / book" tasks open the block's active book. |
| PDFs | Stored per device in OPFS (`books/`), never synced or exported. Where OPFS can't be written (no `createWritable`), they go to a local, unsynced `bookFiles` table instead. Reader: `pdfjs-dist` 6.5, loaded only when a book opens and precached for offline use. |
| Concepts | `concepts` library (seeded with ~65 concepts grouped by block and category, stable `#cn-…` ids) and `conceptNotes` (one note per source: video, chapter, class). Each concept has a "key ideas" summary. Phases still plan concepts by name, one per week (`phase.concepts[week]`, empty weeks kept); the Concepts screen edits that plan with the library. "Concept: X" tasks open the concept with the task timer running; endgame phases get concept sessions too. |
| Lichess game time | On import (and refresh), slow games (rapid, classical) log their duration, first to last move, as Games time. Only from the week of the first planner task; never blitz, bullet or correspondence; skipped if a Games timer entry overlaps. Stable id per game, so it's never duplicated. |
| Lichess import | Speeds configurable in Settings, rapid + classical by default. |
| PGN | Own parser/writer (`src/lib/pgn/tree.ts`) instead of `@mliebelt/pgn-parser`: variations, comments, NAGs, `[%clk]`, `[%eval]`, `[%cal]`/`[%csl]`, round-trips its own output. No new dependency. |
| Lichess export | Needs the OAuth login: Lichess refuses anonymous game exports. |
| `gameMistakes` | Kept and extended, not duplicated. Same id (`{gameId}-{ply}`, gameId = Lichess id or the game's own id), so a mistake found by the quick Lichess import and by the guided analysis is one record. New optional fields: `gameRef`, `phase`, `theme`, `cause`, `clock`, `winning`, `flagged`, `inReview`, `toSet`. The quick import never overwrites existing records. |
| Guided analysis | 4 steps in the game view: Think (no engine, `gameNotes`) · Engine (Lichess evals if present, else Stockfish per move at the depth in Settings, saved on the game as `engineEvals`, resumable) · Compare (eval graph, Lichess thresholds 0.1/0.2/0.3 on win chances, match with your doubts) · Tag (cause, theme; auto phase, clock, winning; Review and set-2 candidate). Analysis status advances with the steps. |
| Review | Tabs Woodpecker (set chips once set 2 has attempts) · Library (once there are free attempts) · Games. "Missed 2+ times" filter and highlight; misses count cycle fails plus failed reviews. Games filter slow / blitz & bullet and judgment. |

## Woodpecker 2, pool and puzzle library

- **Set 1** = the current 500 puzzles (`puzzles.json` untouched). Records without `setId` belong to set 1. It is never deleted; after set 2 is activated it stays in the library with its full history.
- **Set 2** = ~300 puzzles, rating 1700–2100, ~40 % weak themes, excluding set 1. Default deadlines **28 → 21 → 14 → 10 → 7 → 5** days, editable per set.
- **Pool** = 2000–3000 puzzles, rating 1400–2200, excluding set 1 and set 2. Generated by the same script as set 2.
- Generated once by `node scripts/build-set2.mjs` into `src/data/set2.json` and `src/data/pool.json` (pool: 2500, ~313 per 100-point band). **Don't regenerate after set 2 has started**: cycles store puzzle ids.
- Both ship as separate chunks (precached for offline), loaded into the local `puzzles` table at startup (`ensureBank`, versioned) only when the flag is on. Backups include set 2 but not the pool (it comes with the app).
- Game mistakes marked as set-2 candidates join set 2 when a set-2 cycle starts, as `gm:{mistakeId}` (read from the synced `gameMistakes`, so they work on every device).
- **Attempts** get `mode: "free" | "cycle"` (missing = `"cycle"`) and `setId`. Free attempts don't count for cycle stats, but do count for stats by theme and for tactics time.
- **Library modes** (draw from **pool + set 1**; set 2 never appears in free modes):
  - *By theme*: one or more themes, preselected with the weakest ones from stats.
  - *Random*: from the pool, configurable rating range.
  - *Warm-up*: 5–10 easier puzzles. Default range comes from a rating estimated from app stats (shown in Settings); can be overridden with a fixed range. Entry point kept so the planner can later propose a warm-up before a slow game.
  - *Failed*: opens Review (below).
- **Review** (one screen, tabs/filters by source): Woodpecker (per set) · Library · Games (slow / fast, filterable). Puzzles missed more than once are highlighted everywhere, sorted by misses then date. Old `reviews` records are kept and still count in history.

## Data model (`db.version(2)`–`version(5)`, additive only)

Rules from `db.ts` apply: text ids, private ids prefixed `#`, no `upgrade()`.

| Table | Indexes | Synced | Notes |
|---|---|---|---|
| `phases` | `id, start` | yes | Seeded with the 4 phases of the plan + weekly concepts of phase 1 |
| `tasks` | `id, date` | yes | `source: auto \| manual`, max 3 per day |
| `timeLogs` | `id, start, block` | yes | `source: auto \| timer` |
| `games` | `id, lichessId, date, analysisStatus` | yes | Engine evals stored on the game so they aren't recomputed (`version(3)`) |
| `gameNotes` | `id, gameId` | yes | `critico \| duda \| plan`, ply on the mainline (`version(4)`) |
| `books` | `id, status` | yes | PDF file lives in OPFS, per device (`version(6)`) |
| `bookFiles` | `id` | local | Only where OPFS can't be written; never exported |
| `bookStudies` | `id, bookId` | yes | Board studies done while reading: title, page, PGN with variations/comments/arrows (`version(7)`); in backups; deleted with their book |
| `concepts`, `conceptNotes` | `id, block`, `id, conceptId` | yes | Concept library and notes by source (`version(8)`) |
| `guessAttempts` | `id, conceptId` | yes | Module 6, not built |
| `endgames`, `endgameAttempts` | `id`, `id, endgameId` | yes | Module 8 |
| `attempts` | — | yes | New optional fields `setId`, `mode` (free attempts have `cycle: 0`); filtered in memory, no new index |
| `cycles` | — | yes | New optional `setId: "s2"`; set 2 cycle ids `#s2c{n}`, numbered from 1; set 1 keeps `#c{n}` |
| `puzzles` | + `setId` (`version(5)`) | local | `s2 \| pool`; set 1 has none |

New settings: available days, max minutes per day, Lichess speeds, analysis depth, active set, set-2 deadlines, warm-up range (auto/fixed).
Sets are not a table: there are only two, defined in code (`cycles.ts`), with the active set and set-2 deadlines in settings.

## Phases

| # | Scope | Target |
|---|---|---|
| 1 | Dev isolation + badge · 5-tab navigation · `phases`, `tasks`, `timeLogs` · seed phases · weekly planner · Today screen · manual timer · weekly panel (minutes per block vs target) · backup v5 | 30 Dec 2026 |
| 2 | Reusable analysis board (variation tree, comments, NAGs, arrows, PGN read/write, position editor) · games store · Lichess import (incremental, configurable speeds) · club games (PGN paste/upload, move-by-move entry with headers) · games list with filters | Early Jan |
| 3 | Guided analysis (no-engine notes → Stockfish/Lichess evals → compare → tag errors → send to cards/set) · unified Review screen with source tabs and repeat-miss highlight | Jan |
| 4 | Sets + per-set deadlines and stats · set 2 + pool generation script · Library (theme, random, warm-up, failed) · attempt `mode`/`setId` · manual activation (hidden in prod until then) | End of Jan |
| 5 | Books + PDF reader (OPFS, pdfjs-dist) | Feb |
| 6 | Concepts, guess the move, review panel | Before 22 Feb 2027 |
| 7 | Endgames vs Stockfish | Before Mar 2027 |
