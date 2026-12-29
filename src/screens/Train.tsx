// Flujo:
// 1. Carga el ciclo actual y el siguiente puzzle con nextPuzzleId()
// 2. <PuzzleSolver> juega el puzzle y devuelve el resultado
// 3. Guardamos el intento y, con "Next", cargamos el siguiente

import { useCallback, useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { PuzzleSolver, type SolveResult } from "../components/PuzzleSolver";
import { Ring } from "../components/charts";
import { TodayRing } from "../components/PlanParts";
import { db, newId, type Cycle, type Puzzle } from "../lib/db";
import { useSync } from "../lib/sync";
import { PLAZOS, SET_NAMES, currentCycle, finishCycle, getPuzzle, nextPuzzleId, ritmo, setOf, startNextCycle, type CycleSet } from "../lib/cycles";
import { WOODPECKER2 } from "../lib/puzzleBank";
import { useSettings } from "../lib/settings";

export function Train() {
  const { activeSet, s2Deadlines } = useSettings();
  const set: CycleSet = WOODPECKER2 ? activeSet : "s1";
  const cycle = useLiveQuery(async () => (await currentCycle(set)) ?? null, [set]);
  const [puzzle, setPuzzle] = useState<Puzzle>();
  const [done, setDone] = useState(false);
  const [pace, setPace] = useState<Awaited<ReturnType<typeof ritmo>>>();
  const sync = useSync();
  const [error, setError] = useState<string>();
  const start = () => { setError(undefined); startNextCycle(set).catch((e: Error) => setError(e.message)); };
  // En el conjunto 2 se dice siempre; en el 1, como hasta ahora
  const setLabel = set === "s2" ? `${SET_NAMES[set]} · ` : "";
  const [open, setOpen] = useState(false);

  const loadNext = useCallback(async (c: Cycle) => {
    setPace(await ritmo(c));
    const id = await nextPuzzleId(c);
    const p = id ? await getPuzzle(id) : undefined;
    setPuzzle(p);
    setDone(!p);
    if (!id) await finishCycle(c);
  }, []);

  // Solo al cambiar de ciclo (no en cada actualización del objeto): si no, se saltaría el puzzle en curso
  const cycleKey = cycle ? `${cycle.id}|${cycle.start}` : cycle;
  useEffect(() => {
    let cancelled = false;
    (async () => { if (cycle && !cancelled) await loadNext(cycle); })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cycleKey, loadNext]);

  const onResult = useCallback(async (r: SolveResult) => {
    if (!puzzle || !cycle) return;
    await db.attempts.add({ id: newId(), puzzleId: puzzle.id, cycle: cycle.n, ...(setOf(cycle) === "s2" ? { setId: "s2" as const } : {}),
      mode: "cycle", ...r, date: new Date().toISOString() });
    setPace(await ritmo(cycle));
  }, [puzzle, cycle]);

  if (cycle === null) {
    return (
      <div className="screen">
        <div className="card center">
          <h2>Ready for {setLabel}cycle 1?</h2>
          <p className="muted">Your first cycle has {set === "s2" ? s2Deadlines[0] : PLAZOS[0]} days. The clock starts when you press the button.</p>
          {sync.waitingFirstSync && <p className="callout info">Downloading your progress from the cloud…</p>}
          {sync.enabled && !sync.user && <p className="small muted">Already training on another device? Sign in on the Sync tab first so this device continues that cycle.</p>}
          <button className="btn primary" disabled={sync.waitingFirstSync} onClick={start}>Start {setLabel}cycle 1</button>
          {error && <p className="callout warn">{error}</p>}
        </div>
      </div>
    );
  }

  const total = pace ? pace.hechos + pace.restantes : 0;

  return (
    <div className="screen train">
      <div className="train-head">
        <span className="pill">{setLabel}Cycle {cycle?.n ?? "…"}</span>
        {puzzle && <span className="muted small">★ {puzzle.rating}</span>}
        <span className="grow" />
        {pace && cycle && (
          <Ring value={pace.hechos} max={total} label={`${pace.hechos}/${total}`} open={open} onToggle={() => setOpen(!open)}>
            <CycleInfo cycle={cycle} pace={pace} />
          </Ring>
        )}
        <TodayRing block="tactica" />
      </div>
      {open && <div className="popover-scrim" onClick={() => setOpen(false)} />}

      {puzzle && cycle && (
        <PuzzleSolver key={`${cycle.n}-${puzzle.id}`} puzzle={puzzle} onResult={onResult} onNext={() => loadNext(cycle)} />
      )}
      {done && (
        <div className="card center">
          <h2>{setLabel}Cycle {cycle?.n} complete 🎉</h2>
          <p className="muted">Check the Stats tab to compare it with your earlier cycles. Take a break if you like: the next cycle's clock starts when you press the button.</p>
          <button className="btn primary" onClick={start}>Start cycle {(cycle?.n ?? 0) + 1}</button>
          {error && <p className="callout warn">{error}</p>}
        </div>
      )}
      {!puzzle && !done && <p className="muted center">Loading…</p>}
    </div>
  );
}

const fmtDate = (t: number) => new Date(t).toLocaleDateString("en-US", { weekday: "short", day: "numeric", month: "short" });

function CycleInfo({ cycle, pace }: { cycle: Cycle; pace: Awaited<ReturnType<typeof ritmo>> }) {
  const total = pace.hechos + pace.restantes;
  const late = pace.finEstimado !== undefined && pace.finEstimado > pace.fin;
  const daysLate = pace.finEstimado !== undefined ? Math.ceil((pace.finEstimado - pace.fin) / 86400000) : 0;
  return (
    <>
      <h3>{cycle.setId ? `${SET_NAMES.s2} · ` : ""}Cycle {cycle.n}</h3>
      <p><strong>{pace.hechos}</strong> of {total} puzzles · <strong>{Math.round((pace.hechos / (total || 1)) * 100)}%</strong></p>
      {pace.acierto !== undefined && <p className="small">First-try accuracy: <strong>{Math.round(pace.acierto * 100)}%</strong></p>}
      <p className="small">Deadline {fmtDate(pace.fin)} · {pace.diasRestantes} day{pace.diasRestantes === 1 ? "" : "s"} left</p>
      <p className="small">Needed from now: <strong>~{pace.porDia}</strong> puzzles/day</p>
      <p className="small">Your pace so far: <strong>{pace.ritmoReal.toFixed(1)}</strong> puzzles/day</p>
      {pace.restantes > 0 && pace.hechos >= 10 && pace.finEstimado !== undefined && (
        <p className={`small ${late ? "warn" : "good"}`}>
          At this pace you'll finish on {fmtDate(pace.finEstimado)}{late ? `, ${daysLate} day${daysLate === 1 ? "" : "s"} after the deadline.` : ", in time."}
        </p>
      )}
    </>
  );
}
