import { useCallback, useState, type ReactNode } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { PuzzleSolver, type SolveResult } from "../components/PuzzleSolver";
import { Card } from "../components/charts";
import { CAUSES, PHASES } from "../lib/analysis";
import { SET_NAMES, cycleAttempts, type CycleSet } from "../lib/cycles";
import { db, newId, type Attempt, type GameMistake, type Puzzle, type Review as ReviewRow } from "../lib/db";
import { lichessGameId } from "../lib/games";
import { syncGames } from "../lib/lichess";
import type { Go } from "../lib/nav";
import { useSettings } from "../lib/settings";
import { fmtSec, prettyTheme } from "../lib/stats";
import { usePuzzleMap } from "../lib/puzzleSet";
import { SessionRing } from "./Library";

// Repaso de errores por origen: Woodpecker (puzzles fallados en los ciclos, por conjunto), biblioteca y partidas.
// Los que has fallado más de una vez se resaltan y van primero.

interface Item {
  key: string;
  puzzle: Puzzle;
  title: string;
  sub: string;
  cleared: boolean;          // resuelto en un repaso posterior al último fallo
  /** Fallos en total: en los ciclos y en los repasos */
  misses: number;
  last: string;
  hint?: ReactNode;
}

type Tab = "puzzle" | "library" | "game";
const FAST = new Set(["ultraBullet", "bullet", "blitz"]);
const GENERIC = new Set(["short", "long", "veryLong", "advantage", "crushing", "middlegame", "endgame", "master", "opening", "oneMove"]);

/** ¿Hay un repaso correcto posterior a `since`? */
const clearedSince = (reviews: ReviewRow[], since: string) => reviews.some((r) => r.correct && r.date > since);

/** Pendientes primero; luego los más fallados y los más recientes */
const byPriority = (a: Item, b: Item) => Number(a.cleared) - Number(b.cleared) || b.misses - a.misses || b.last.localeCompare(a.last);

function groupReviews(reviews: ReviewRow[], kind: ReviewRow["kind"]) {
  const out = new Map<string, ReviewRow[]>();
  for (const r of reviews) if (r.kind === kind) out.set(r.refId, [...(out.get(r.refId) ?? []), r]);
  return out;
}

function puzzleItems(attempts: Attempt[], reviews: ReviewRow[], byId: Map<string, Puzzle>, inCycles: boolean): Item[] {
  const byPuzzle = new Map<string, Attempt[]>();
  for (const a of attempts) byPuzzle.set(a.puzzleId, [...(byPuzzle.get(a.puzzleId) ?? []), a]);
  const revs = groupReviews(reviews, "puzzle");

  return [...byPuzzle].flatMap(([id, as]) => {
    const fails = as.filter((a) => !a.correct);
    const p = byId.get(id);
    if (!fails.length || !p) return [];
    const rs = revs.get(id) ?? [];
    const lastFail = [...fails.map((a) => a.date), ...rs.filter((r) => !r.correct).map((r) => r.date)].sort().at(-1)!;
    const failedCycles = new Set(fails.map((a) => a.cycle)).size;
    return [{
      key: id, puzzle: p,
      title: p.themes.filter((t) => !GENERIC.has(t)).slice(0, 3).map(prettyTheme).join(", ") || "Puzzle",
      sub: `${p.rating ? `★${p.rating} · ` : "From your games · "}${inCycles ? `missed in ${failedCycles} cycle${failedCycles === 1 ? "" : "s"} (${fails.length}/${as.length} tries)` : `missed ${fails.length}/${as.length} tries`} · last ${new Date(lastFail).toLocaleDateString("en-US")}`,
      cleared: clearedSince(rs, lastFail),
      misses: fails.length + rs.filter((r) => !r.correct).length,
      last: lastFail,
    }];
  }).sort(byPriority);
}

function gameItems(mistakes: GameMistake[], reviews: ReviewRow[], inApp: Set<string>, go: Go): Item[] {
  const revs = groupReviews(reviews, "game");
  return mistakes.filter((m) => m.inReview !== false).map((m) => {
    const rs = revs.get(m.id) ?? [];
    const gameId = m.gameRef ?? (inApp.has(lichessGameId(m.gameId)) ? lichessGameId(m.gameId) : undefined);
    const tags = [m.phase && PHASES[m.phase], m.cause && CAUSES[m.cause], m.theme && (m.theme === "positional" ? "Positional" : prettyTheme(m.theme))].filter(Boolean);
    const fails = rs.filter((r) => !r.correct).map((r) => r.date).sort();
    return {
      key: m.id,
      puzzle: { id: m.id, fen: m.fen, moves: m.moves, rating: 0, themes: [] },
      title: `${m.judgment === "Blunder" ? "?? Blunder" : "? Mistake"} · move ${Math.floor(m.ply / 2) + 1} vs ${m.opponent}`,
      sub: [m.speed, m.opening, new Date(m.date).toLocaleDateString("en-US"), ...tags].filter(Boolean).join(" · "),
      cleared: clearedSince(rs, fails.at(-1) ?? ""),
      misses: fails.length,
      last: fails.at(-1) ?? m.date,
      hint: <>
        In the game you played <strong>{m.played}</strong>; best was <strong>{m.best}</strong>.{" "}
        {gameId
          ? <button className="link" onClick={() => go({ game: gameId })}>Open game</button>
          : /^\w{8}$/.test(m.gameId) && <a href={`https://lichess.org/${m.gameId}#${m.ply + 1}`} target="_blank" rel="noreferrer">Open game ↗</a>}
      </>,
    };
  }).sort(byPriority);
}

interface GameFilters { pace?: "slow" | "fast"; judgment?: GameMistake["judgment"]; }

export function Review({ go }: { go: Go }) {
  const [tab, setTab] = useState<Tab>("puzzle");
  const { activeSet } = useSettings();
  const [set, setSet] = useState<CycleSet>();
  const [repeatOnly, setRepeatOnly] = useState(false);
  const [gf, setGf] = useState<GameFilters>({});
  const data = useLiveQuery(async () => ({
    attempts: await db.attempts.toArray(),
    reviews: await db.reviews.toArray(),
    mistakes: await db.gameMistakes.toArray(),
    games: new Set(await db.games.toCollection().primaryKeys()),
  }), []);
  const [queue, setQueue] = useState<Item[]>();
  const [idx, setIdx] = useState(0);
  const [limit, setLimit] = useState(25);
  const [score, setScore] = useState({ ok: 0, done: 0, from: 0 });
  const [open, setOpen] = useState(false);
  const byId = usePuzzleMap();

  const current = queue?.[idx];
  const onResult = useCallback(async (r: SolveResult) => {
    if (!current) return;
    await db.reviews.add({ id: newId(), kind: tab === "game" ? "game" : "puzzle", refId: current.key, correct: r.correct, timeMs: r.timeMs, date: new Date().toISOString() });
    setScore((x) => ({ ...x, ok: x.ok + (r.correct ? 1 : 0), done: x.done + 1 }));
  }, [current, tab]);

  if (!data || !byId) return <div className="screen"><p className="muted center">Loading…</p></div>;
  const mistakes = data.mistakes.filter((m) => (!gf.pace || FAST.has(m.speed) === (gf.pace === "fast")) && (!gf.judgment || m.judgment === gf.judgment));
  const free = data.attempts.filter((a) => a.mode === "free");
  const hasSet2 = data.attempts.some((a) => a.setId === "s2" && a.mode !== "free");
  const curSet = set ?? (hasSet2 ? activeSet : "s1");
  const all = tab === "puzzle" ? puzzleItems(cycleAttempts(data.attempts, curSet), data.reviews, byId, true)
    : tab === "library" ? puzzleItems(free, data.reviews, byId, false)
    : gameItems(mistakes, data.reviews, data.games, go);
  const items = repeatOnly ? all.filter((i) => i.misses > 1) : all;
  const pending = items.filter((i) => !i.cleared);
  const repeats = all.filter((i) => i.misses > 1 && !i.cleared).length;

  const start = (list: Item[], at = 0) => { setQueue(list); setIdx(at); setScore({ ok: 0, done: 0, from: at }); };
  const switchTab = (t: Tab) => { setTab(t); setLimit(25); };

  if (queue && current) {
    return (
      <div className="screen">
        <div className="train-head">
          <button className="btn ghost small" onClick={() => setQueue(undefined)}>← Back</button>
          <span className="muted small ellipsis">{current.title}{current.misses > 1 ? ` · missed ${current.misses}×` : ""}</span>
        </div>
        {open && <div className="popover-scrim" onClick={() => setOpen(false)} />}
        <PuzzleSolver key={current.key + idx} puzzle={current.puzzle} onResult={onResult} failHint={current.hint}
                      onNext={() => idx + 1 < queue.length ? setIdx(idx + 1) : setQueue(undefined)}
                      progress={<SessionRing done={score.done} total={queue.length - score.from} ok={score.ok} title="Review"
                                             open={open} onToggle={() => setOpen(!open)} />} />
      </div>
    );
  }

  const gchip = <K extends keyof GameFilters>(k: K, v: GameFilters[K], label: string) => (
    <button key={`${k}-${v}`} className={gf[k] === v ? "on" : ""} onClick={() => setGf({ ...gf, [k]: gf[k] === v ? undefined : v })}>{label}</button>
  );

  return (
    <div className="screen">
      <div className="seg wide">
        <button className={tab === "puzzle" ? "on" : ""} onClick={() => switchTab("puzzle")}>Woodpecker</button>
        {free.length > 0 && <button className={tab === "library" ? "on" : ""} onClick={() => switchTab("library")}>Library</button>}
        <button className={tab === "game" ? "on" : ""} onClick={() => switchTab("game")}>Games</button>
      </div>

      {tab === "game" && <GameSync />}

      <Card title={`${pending.length} to review`} right={pending.length > 0 &&
        <button className="btn primary" onClick={() => start(pending)}>Review all</button>}>
        <div className="chips">
          {tab === "puzzle" && hasSet2 && (["s1", "s2"] as const).map((s) =>
            <button key={s} className={curSet === s ? "on" : ""} onClick={() => setSet(s)}>{SET_NAMES[s]}</button>)}
          <button className={repeatOnly ? "on" : ""} onClick={() => setRepeatOnly(!repeatOnly)}>Missed 2+ times{repeats ? ` (${repeats})` : ""}</button>
          {tab === "game" && <>
            {gchip("pace", "slow", "Slow games")}{gchip("pace", "fast", "Blitz & bullet")}
            {gchip("judgment", "Blunder", "Blunders")}{gchip("judgment", "Mistake", "Mistakes")}
          </>}
        </div>
        {!items.length && <p className="muted small">
          {repeatOnly ? "Nothing missed more than once here." : tab !== "game" ? "No missed puzzles yet. Nice!"
            : "No game mistakes yet. Run the guided analysis on a game, or import them from Lichess above."}
        </p>}
        <ul className="list">
          {items.slice(0, limit).map((it, i) => (
            <li key={it.key} onClick={() => start(items, i)} className={`${it.cleared ? "cleared" : ""} ${it.misses > 1 ? "repeat" : ""}`}>
              <div className="grow">
                <div className="list-title">{it.cleared && <span className="good">✓ </span>}{it.title}</div>
                <div className="list-sub">{it.sub}</div>
              </div>
              {it.misses > 1 && <span className="badge bad" title={`Missed ${it.misses} times`}>×{it.misses}</span>}
              <span className="chev">›</span>
            </li>
          ))}
        </ul>
        {items.length > limit && <button className="btn ghost" onClick={() => setLimit(limit + 50)}>Show more ({items.length - limit})</button>}
      </Card>
      {tab === "puzzle" && data.reviews.some((r) => r.kind === "puzzle") && (
        <p className="small muted center">Review time counts toward your daily goal · avg {fmtSec(
          data.reviews.filter((r) => r.kind === "puzzle").reduce((s, r) => s + r.timeMs, 0) / data.reviews.filter((r) => r.kind === "puzzle").length)}</p>
      )}
    </div>
  );
}

function GameSync() {
  const { lichessUser } = useSettings();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string>();

  if (!lichessUser) return <Card><p className="muted small">Connect your Lichess account in <strong>Settings</strong> to import the mistakes from your games.</p></Card>;

  const sync = async () => {
    setBusy(true); setMsg(undefined);
    try {
      const r = await syncGames();
      setMsg(`Checked ${r.games} analysed games · ${r.mistakes} mistakes found`);
    } catch (e) { setMsg((e as Error).message); }
    setBusy(false);
  };

  return (
    <Card title={<>Lichess · {lichessUser}</>} right={<button className="btn" disabled={busy} onClick={sync}>{busy ? "Syncing…" : "Quick import"}</button>}>
      <p className="small muted">Takes the mistakes and blunders straight from your last 50 games with Lichess analysis, without tagging them.
        For the full analysis (your notes, causes, themes), open the game in Games.</p>
      {msg && <p className="small">{msg}</p>}
    </Card>
  );
}
