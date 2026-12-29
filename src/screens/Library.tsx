// Biblioteca: puzzles libres de la bolsa y del conjunto 1, por temas, al azar o para calentar.
// Los fallados se repasan en Review (pestaña Library / Woodpecker).

import { useCallback, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { PuzzleSolver, type SolveResult } from "../components/PuzzleSolver";
import { Card, Ring } from "../components/charts";
import { db, type Puzzle } from "../lib/db";
import {
  estimateRating, libraryPuzzles, randomQueue, saveFreeAttempt, themeQueue, warmupQueue, warmupRange, type LibraryMode,
} from "../lib/library";
import type { Go } from "../lib/nav";
import { useSettings } from "../lib/settings";
import { CATEGORIES, fmtPct, prettyTheme, themeAccuracy } from "../lib/stats";
import { usePuzzleMap } from "../lib/puzzleSet";

const MODES: { id: LibraryMode; label: string }[] = [
  { id: "theme", label: "By theme" }, { id: "random", label: "Random" }, { id: "warmup", label: "Warm-up" }, { id: "failed", label: "Failed" },
];
const SIZES = [10, 20, 30];

interface Session { mode: LibraryMode; queue: Puzzle[]; idx: number; ok: number; done: number; }

export function Library({ go, initialMode = "theme" }: { go: Go; initialMode?: LibraryMode }) {
  const [mode, setMode] = useState<LibraryMode>(initialMode);
  const [session, setSession] = useState<Session>();
  const [msg, setMsg] = useState<string>();
  const [open, setOpen] = useState(false);

  const start = async (m: LibraryMode, q: Promise<Puzzle[]>) => {
    const queue = await q;
    setMsg(queue.length ? undefined : "No puzzles match. Try other themes or a wider range.");
    if (queue.length) setSession({ mode: m, queue, idx: 0, ok: 0, done: 0 });
  };

  const current = session?.queue[session.idx];
  const onResult = useCallback(async (r: SolveResult) => {
    if (!current) return;
    await saveFreeAttempt(current, r);
    setSession((s) => s && { ...s, ok: s.ok + (r.correct ? 1 : 0), done: s.done + 1 });
  }, [current]);

  if (session && current) {
    return (
      <div className="screen">
        <div className="train-head">
          <button className="btn ghost small" onClick={() => setSession(undefined)}>← Library</button>
          <span className="muted small ellipsis">{MODES.find((m) => m.id === session.mode)!.label} · ★ {current.rating}</span>
        </div>
        {open && <div className="popover-scrim" onClick={() => setOpen(false)} />}
        <PuzzleSolver key={`${current.id}-${session.idx}`} puzzle={current} onResult={onResult}
                      onNext={() => setSession({ ...session, idx: session.idx + 1 })}
                      progress={<SessionRing done={session.done} total={session.queue.length} ok={session.ok} open={open} onToggle={() => setOpen(!open)}
                                             title={`${MODES.find((m) => m.id === session.mode)!.label} session`} />} />
      </div>
    );
  }
  if (session) {
    return (
      <div className="screen">
        <div className="card center">
          <h2>{session.ok} of {session.done} solved</h2>
          <p className="muted">These count toward your theme stats and tactics time, not toward your Woodpecker cycle.</p>
          <div className="row center">
            <button className="btn" onClick={() => setSession(undefined)}>Back to library</button>
            {session.done > session.ok && <button className="btn" onClick={() => go("review")}>Review the misses</button>}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="screen">
      <div className="seg wide">
        {MODES.map((m) => <button key={m.id} className={mode === m.id ? "on" : ""} onClick={() => setMode(m.id)}>{m.label}</button>)}
      </div>
      {mode === "theme" && <ThemeMode onStart={(themes, n) => start("theme", themeQueue(themes, n))} />}
      {mode === "random" && <RandomMode onStart={(range, n) => start("random", randomQueue(range, n))} />}
      {mode === "warmup" && <WarmupMode onStart={(n) => start("warmup", warmupQueue(n))} go={go} />}
      {mode === "failed" && (
        <Card title="Failed puzzles">
          <p className="small muted">Every puzzle you've missed, in any Woodpecker set or here in the library, most-missed first.</p>
          <button className="btn primary" onClick={() => go("review")}>Open Review</button>
        </Card>
      )}
      {msg && <p className="callout warn">{msg}</p>}
      <p className="small muted center">Library puzzles come from a pool of 2500 Lichess puzzles plus set 1. They don't count toward your Woodpecker cycles.</p>
    </div>
  );
}

/** Anillo con los puzzles hechos de la sesión (biblioteca o repaso) */
export function SessionRing({ done, total, ok, title, open, onToggle }:
  { done: number; total: number; ok: number; title: string; open: boolean; onToggle: () => void }) {
  return (
    <Ring value={done} max={total} label={`${done}/${total}`} open={open} onToggle={onToggle}>
      <h3>{title}</h3>
      <p><strong>{done}</strong> of {total} puzzles done</p>
      <p className="small">Solved: <strong>{ok}</strong>{done ? ` · ${Math.round((ok / done) * 100)}%` : ""}</p>
    </Ring>
  );
}

function ThemeMode({ onStart }: { onStart: (themes: string[], n: number) => void }) {
  const data = useLiveQuery(async () => ({ attempts: await db.attempts.toArray(), puzzles: await libraryPuzzles() }), []);
  const byId = usePuzzleMap();
  const [picked, setPicked] = useState<string[]>();
  const [n, setN] = useState(20);

  const info = useMemo(() => {
    if (!data || !byId) return;
    const count = new Map<string, number>();
    for (const p of data.puzzles) for (const t of p.themes) count.set(t, (count.get(t) ?? 0) + 1);
    const acc = new Map(themeAccuracy(data.attempts, byId).map((t) => [t.name, t]));
    const weakest = [...acc.values()].filter((t) => t.attempts >= 10 && (count.get(t.name) ?? 0) >= 10)
      .sort((a, b) => a.accuracy - b.accuracy).slice(0, 3).map((t) => t.name);
    return { count, acc, weakest };
  }, [data, byId]);
  if (!info) return <p className="muted center">Loading…</p>;
  const sel = picked ?? info.weakest;
  const toggle = (t: string) => setPicked(sel.includes(t) ? sel.filter((x) => x !== t) : [...sel, t]);
  const available = sel.reduce((s, t) => s + (info.count.get(t) ?? 0), 0);

  return (
    <Card title="Themes" right={<button className="btn primary" disabled={!sel.length} onClick={() => onStart(sel, n)}>Start</button>}>
      <p className="small muted">{picked ? "" : "Your weakest themes are selected. "}Puzzles with any of the selected themes, the ones you've done least first.</p>
      {CATEGORIES.map((c) => {
        const ts = c.themes.filter((t) => (info.count.get(t) ?? 0) >= 5);
        if (!ts.length) return null;
        return (
          <div key={c.name}>
            <p className="small">{c.name}</p>
            <div className="chips">
              {ts.map((t) => {
                const a = info.acc.get(t);
                return <button key={t} className={sel.includes(t) ? "on" : ""} onClick={() => toggle(t)}>
                  {prettyTheme(t)}{a && a.attempts >= 10 ? <span className="muted"> {fmtPct(a.accuracy)}</span> : ""}</button>;
              })}
            </div>
          </div>
        );
      })}
      <SizePicker n={n} setN={setN} />
      {sel.length > 0 && <p className="small muted">About {available} puzzles available.</p>}
    </Card>
  );
}

function RandomMode({ onStart }: { onStart: (range: [number, number], n: number) => void }) {
  const [min, setMin] = useState(1400), [max, setMax] = useState(2200);
  const [n, setN] = useState(20);
  return (
    <Card title="Random" right={<button className="btn primary" disabled={min > max} onClick={() => onStart([min, max], n)}>Start</button>}>
      <p className="small muted">Random puzzles from the pool (1400–2200).</p>
      <RangeInputs min={min} max={max} setMin={setMin} setMax={setMax} />
      <SizePicker n={n} setN={setN} />
    </Card>
  );
}

function WarmupMode({ onStart, go }: { onStart: (n: number) => void; go: Go }) {
  const s = useSettings();
  const attempts = useLiveQuery(() => db.attempts.toArray(), []);
  const byId = usePuzzleMap();
  const [n, setN] = useState(8);
  if (!attempts || !byId) return <p className="muted center">Loading…</p>;
  const est = estimateRating(attempts, byId);
  const [lo, hi] = warmupRange(s, est);
  return (
    <Card title="Warm-up" right={<button className="btn primary" onClick={() => onStart(n)}>Start</button>}>
      <p className="small muted">A few easy puzzles to get your head into chess before a game or a training session.</p>
      <p className="small">Rating {lo}–{hi} · {s.warmupRange ? "fixed in Settings" : est ? `from your estimated rating ${est.rating}` : "default (not enough data to estimate your rating yet)"}
        {" "}<button className="link" onClick={() => go("settings")}>Change</button></p>
      <div className="chips">
        {[5, 8, 10].map((x) => <button key={x} className={n === x ? "on" : ""} onClick={() => setN(x)}>{x} puzzles</button>)}
      </div>
    </Card>
  );
}

function SizePicker({ n, setN }: { n: number; setN: (n: number) => void }) {
  return (
    <div className="chips">
      {SIZES.map((x) => <button key={x} className={n === x ? "on" : ""} onClick={() => setN(x)}>{x} puzzles</button>)}
    </div>
  );
}

export function RangeInputs({ min, max, setMin, setMax }: { min: number; max: number; setMin: (n: number) => void; setMax: (n: number) => void }) {
  return (
    <label className="field">Rating
      <input type="number" min={600} max={3000} step={50} value={min} onChange={(e) => setMin(+e.target.value)} />
      –
      <input type="number" min={600} max={3000} step={50} value={max} onChange={(e) => setMax(+e.target.value)} />
    </label>
  );
}
