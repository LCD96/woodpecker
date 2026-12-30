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
| Fixed sessions | Weekly fixed sessions in Settings (none by default). The club class is time outside the app: its day is simply not a training day. A fixed session, if you add one, shows on its day as extra time: it doesn't count toward the daily maximum and doesn't take minutes from any block. When finished (timer or "Log"), you split the real minutes between its blocks. Not rolled over if missed. |
| Manual tasks | Everything kept when regenerating (done tasks, manual tasks, tasks moved from another day) counts toward its block's weekly minutes, so a manual club game replaces a planned slow game. Kept games without an analysis still get one. |
| Books | `books` table (synced; in backups without PDFs). Seeded with the plan's 5 books (English titles, stable `#bk-…` ids). The status (Reading, Up next, Reference, Finished) is only your label: several books can be active in a block. Which books a phase uses, and how much, is set in the phase's block sources; a finished book stops getting sessions and its share goes to the others. Reading time isn't stored on the book: it's the `timeLogs` with `refType: "book"`. Book tasks open their own book (old tasks without one open the first book being read in the block). |
| PDFs | Stored per device in OPFS (`books/`), never synced or exported. Where OPFS can't be written (no `createWritable`), they go to a local, unsynced `bookFiles` table instead. Reader: `pdfjs-dist` 6.5, loaded only when a book opens and precached for offline use. |
| Concepts | `concepts` library (seeded with ~65 concepts grouped by block and category, stable `#cn-…` ids; "Pawn races" added later and also created in existing libraries) and `conceptNotes` (one note per source). Phases plan concepts by name per content week: one, or two that go together (`phase.concepts[week]` is a name or a list; empty weeks kept). `conceptBlock` says which block they go to (Strategy by default, Endgames in phase 2). "Concept: X" tasks open the concept with the task timer running. |
| Lichess game time | On import (and refresh), slow games (rapid, classical) log their duration, first to last move, as Games time. Only from the week of the first planner task; never blitz, bullet or correspondence; skipped if a Games timer entry overlaps. Stable id per game, so it's never duplicated. |
| Lichess import | Speeds configurable in Settings, rapid + classical by default. |
| PGN | Own parser/writer (`src/lib/pgn/tree.ts`) instead of `@mliebelt/pgn-parser`: variations, comments, NAGs, `[%clk]`, `[%eval]`, `[%cal]`/`[%csl]`, round-trips its own output. No new dependency. |
| Lichess export | Needs the OAuth login: Lichess refuses anonymous game exports. |
| `gameMistakes` | Kept and extended, not duplicated. Same id (`{gameId}-{ply}`, gameId = Lichess id or the game's own id), so a mistake found by the quick Lichess import and by the guided analysis is one record. New optional fields: `gameRef`, `phase`, `theme`, `cause`, `clock`, `winning`, `flagged`, `inReview`, `toSet`. The quick import never overwrites existing records. |
| Guided analysis | 4 steps in the game view: Think (no engine, `gameNotes`) · Engine (Lichess evals if present, else Stockfish per move at the depth in Settings, saved on the game as `engineEvals`, resumable) · Compare (eval graph, Lichess thresholds 0.1/0.2/0.3 on win chances, match with your doubts) · Tag (cause, theme; auto phase, clock, winning; Review and set-2 candidate). Analysis status advances with the steps. |
| Review | Tabs Woodpecker (set chips once set 2 has attempts) · Library (once there are free attempts) · Games. "Missed 2+ times" filter and highlight; misses count cycle fails plus failed reviews. Games filter slow / blitz & bullet and judgment. |
| Weeks | Phase weeks are calendar weeks, Monday to Sunday; week 1 is the (possibly short) week containing the start date. |
| Sources | Each block of a phase can list sources with a weight: the concept of the week, a book, or the master of the month (phase themes with dates). The week's sessions are split by weight and evened out across weeks (2 sessions at 2:1 give 2+0 one week and 1+1 the next), alternating sources. When the concepts block has no concept source (phase 3), the week's concept is the topic of its book sessions. Books and blocks carry one note per week ("Games 1–2", "Albin: 4.Nf3 and 5.g3"); in openings the first session of the week is the new content and the rest are cards; "Card review only" weeks have none. Without sources the concepts block gets concept sessions and the rest generic ones. |
| Missed work | Unfinished tasks move to the next training day but never past Sunday (they may go over the 3-task limit). Woodpecker, cards and fixed sessions are dropped instead. An analysis is planned the same day as its game, moves at most twice, then stays and Today shows it under "Behind"; the analysis of an unplayed game moves with the game. On Monday, what's left of last week moves into the new week before it's planned and takes its place, so the load doesn't double. Content moves with it: every source (concept, each book, opening notes) keeps its own position, so an unfinished concept is repeated the next week and everything after it slides one week. Review and "card review only" weeks absorb the slack; what passes the phase end is listed as not reached in the review. A source with no sessions yet starts at its first entry. Tasks record `stream`, `item`, `topicItem`, `moved`, `from`, `after` (optional, no new Dexie version). |
| Warm-up | Slow-game tasks have a "Warm up" button that opens the Library warm-up (only where the Library is enabled). |
| Reminders | Today shows "Export a backup" in the 2 days before a review date, a review-day card that opens the phase review, and, in a phase without an end, a prompt to set the next review date once the last one has passed. |
| Phase review | More → Phase review compares two periods: by default the latest started phase with the one before, or with everything before the first phase (the automatic baseline). Filters by speed (rapid + classical, club, blitz…) and colour. Games and score by colour; blunders and mistakes per analysed game (with evaluations or guided analysis), by cause, game phase and theme; results by repertoire (the one the game follows furthest from move 1) and out of book; puzzles first try, cycle accuracy, time, cycles finished on time; minutes per block against the phase target, tasks done, concepts reached and not reached. |
| Default phases | `DEFAULT_PHASES` holds the full plan (blocks, sessions, sources, concepts, weekly notes, phase-4 monthly masters). Phase 1 starts on Monday 2027-01-04 together with Woodpecker set 2 cycle 1 (set 1 cycles 4–5 are done before, on the previous production version); then 2027-03-02, 2027-05-04 and 2027-07-06, each review on the Monday after its phase ends, and phase 4 first review on 2027-10-04. It is only used on a fresh install; existing phases are edited by hand in Phases. |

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
| `phases` | `id, start` | yes | Seeded with the 4 phases of the plan (fresh installs only); optional `conceptBlock`, `themes`, and per block `sources` and `notes` |
| `tasks` | `id, date` | yes | `source: auto \| manual`, max 3 per day; optional fields for moving and sliding content (`stream`, `item`, `topicItem`, `moved`, `from`, `after`) |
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
