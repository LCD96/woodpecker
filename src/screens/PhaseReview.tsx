// Panel de revisión de fase: dos periodos lado a lado (por defecto la última fase empezada y la anterior,
// o todo lo de antes del plan como punto de partida), con filtros de ritmo y color.

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Card } from "../components/charts";
import { BlockIcon } from "../components/PlanParts";
import { db } from "../lib/db";
import { CAUSES, PHASES } from "../lib/analysis";
import { BLOCKS } from "../lib/plan";
import { SPEED_FILTERS, loadReviewData, periodStats, periods, type PeriodStats, type SpeedFilter } from "../lib/review";
import { fmtPct, prettyTheme } from "../lib/stats";
import { fmtMin } from "../lib/time";

const fmtN = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : "—");
const pct = (x: number) => (Number.isFinite(x) ? fmtPct(x) : "—");

/** Diferencia con su color: `better` dice si subir es bueno */
function Delta({ a, b, better, fmt }: { a: number; b: number; better: "up" | "down"; fmt: (x: number) => string }) {
  if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(a - b) < 1e-9) return <span className="muted">·</span>;
  const good = (a > b) === (better === "up");
  return <span className={good ? "good" : "bad"}>{a > b ? "▲" : "▼"} {fmt(Math.abs(a - b))}</span>;
}

export function PhaseReview() {
  const phases = useLiveQuery(() => db.phases.orderBy("start").toArray(), []);
  const data = useLiveQuery(loadReviewData, []);
  const list = useMemo(() => (phases ? periods(phases) : []), [phases]);
  const [aId, setA] = useState<string>();
  const [bId, setB] = useState<string>();
  const [speed, setSpeed] = useState<SpeedFilter>("all");
  const [color, setColor] = useState<"all" | "white" | "black">("all");
  const [stats, setStats] = useState<{ a: PeriodStats; b: PeriodStats; key: string }>();

  const a = list.find((p) => p.id === aId) ?? list[0];
  const b = list.find((p) => p.id === bId) ?? list[list.indexOf(a) + 1] ?? list.at(-1);
  const key = `${a?.id}|${b?.id}|${speed}|${color}`;

  useEffect(() => {
    if (!data || !phases || !a || !b) return;
    let cancelled = false;
    Promise.all([periodStats(data, phases, a, speed, color), periodStats(data, phases, b, speed, color)])
      .then(([x, y]) => { if (!cancelled) setStats({ a: x, b: y, key }); });
    return () => { cancelled = true; };
  }, [data, phases, a, b, speed, color, key]);

  if (!phases || !data) return <p className="muted center">Loading…</p>;
  if (!a || !b) return <Card title="Phase review"><p className="small muted">No phase has started yet.</p></Card>;

  const s = stats?.key === key ? stats : undefined;
  const row = (label: ReactNode, x: number, y: number, fmt: (v: number) => string, better?: "up" | "down") => (
    <tr><td>{label}</td><td>{fmt(x)}</td><td className="muted">{fmt(y)}</td><td>{better ? <Delta a={x} b={y} better={better} fmt={fmt} /> : null}</td></tr>
  );
  const head = <thead><tr><th /><th>{a.label}</th><th className="muted">{b.label}</th><th /></tr></thead>;

  return (
    <>
      <Card title="Compare">
        <div className="phase-dates">
          <label>This <select value={a.id} onChange={(e) => setA(e.target.value)}>{list.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
          <label>With <select value={b.id} onChange={(e) => setB(e.target.value)}>{list.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
        </div>
        <div className="chips">
          {SPEED_FILTERS.map((f) => <button key={f.id} className={speed === f.id ? "on" : ""} onClick={() => setSpeed(f.id)}>{f.label}</button>)}
        </div>
        <div className="seg">
          {(["all", "white", "black"] as const).map((c) => <button key={c} className={color === c ? "on" : ""} onClick={() => setColor(c)}>{c === "all" ? "Both colours" : c === "white" ? "White" : "Black"}</button>)}
        </div>
        <p className="tiny muted">Game filters apply to games, mistakes and openings. Analysed = with evaluations (Lichess or Stockfish) or with the guided analysis started.</p>
      </Card>

      {!s ? <p className="muted center small">Calculating…</p> : <>
        <Card title="Games">
          <table className="review-table">{head}<tbody>
            {row("Games", s.a.games.all.n, s.b.games.all.n, (v) => String(v))}
            {row("Score", s.a.games.all.score, s.b.games.all.score, pct, "up")}
            {row("Score with White", s.a.games.white.score, s.b.games.white.score, pct, "up")}
            {row("Score with Black", s.a.games.black.score, s.b.games.black.score, pct, "up")}
          </tbody></table>
          <p className="tiny muted">Wins / draws / losses: {s.a.games.all.wins}/{s.a.games.all.draws}/{s.a.games.all.losses} vs {s.b.games.all.wins}/{s.b.games.all.draws}/{s.b.games.all.losses}</p>
        </Card>

        <Card title="Mistakes">
          <table className="review-table">{head}<tbody>
            {row("Analysed games", s.a.analysed, s.b.analysed, (v) => String(v))}
            {row("Blunders per game", s.a.blundersPerGame, s.b.blundersPerGame, (v) => fmtN(v), "down")}
            {row("Mistakes per game", s.a.mistakesPerGame, s.b.mistakesPerGame, (v) => fmtN(v), "down")}
          </tbody></table>
          <Counts title="Cause" a={s.a.causes} b={s.b.causes} name={(k) => CAUSES[k as keyof typeof CAUSES] ?? k} />
          <Counts title="Game phase" a={s.a.gamePhases} b={s.b.gamePhases} name={(k) => PHASES[k as keyof typeof PHASES] ?? k} />
          <Counts title="Theme" a={s.a.themes} b={s.b.themes} name={prettyTheme} />
          {!s.a.causes.length && <p className="tiny muted">Causes and themes come from tagging mistakes in the guided analysis.</p>}
        </Card>

        <Card title="Openings by repertoire">
          <table className="review-table">
            <thead><tr><th /><th>{a.label}</th><th className="muted">{b.label}</th><th /></tr></thead>
            <tbody>
              {[...new Set([...s.a.repertoires, ...s.b.repertoires].map((r) => r.name))].map((name) => {
                const x = s.a.repertoires.find((r) => r.name === name), y = s.b.repertoires.find((r) => r.name === name);
                return (
                  <tr key={name}>
                    <td>{name}{x || y ? <span className="tiny muted"> · ~{fmtN((x ?? y)!.avgBookMoves, 0)} moves in book</span> : null}</td>
                    <td>{x ? `${pct(x.line.score)} · ${x.line.n}` : "—"}</td>
                    <td className="muted">{y ? `${pct(y.line.score)} · ${y.line.n}` : "—"}</td>
                    <td>{x && y ? <Delta a={x.line.score} b={y.line.score} better="up" fmt={pct} /> : null}</td>
                  </tr>
                );
              })}
              <tr><td>Out of repertoire</td><td>{s.a.outOfBook.n ? `${pct(s.a.outOfBook.score)} · ${s.a.outOfBook.n}` : "—"}</td>
                <td className="muted">{s.b.outOfBook.n ? `${pct(s.b.outOfBook.score)} · ${s.b.outOfBook.n}` : "—"}</td><td /></tr>
            </tbody>
          </table>
          <p className="tiny muted">Score · games. A game counts for the repertoire it follows furthest from the first move.</p>
        </Card>

        <Card title="Tactics">
          <table className="review-table">{head}<tbody>
            {row("Puzzles", s.a.puzzles.n, s.b.puzzles.n, (v) => String(v))}
            {row("Solved first try", s.a.puzzles.accuracy, s.b.puzzles.accuracy, pct, "up")}
            {row("Woodpecker cycles, first try", s.a.puzzles.cycleAccuracy, s.b.puzzles.cycleAccuracy, pct, "up")}
            {row("Average time", s.a.puzzles.avgSec, s.b.puzzles.avgSec, (v) => (Number.isFinite(v) ? `${v.toFixed(1)}s` : "—"), "down")}
            {row("Cycles finished (on time)", s.a.cycles.finished, s.b.cycles.finished, (v) => String(v))}
          </tbody></table>
          <p className="tiny muted">On time: {s.a.cycles.onTime} of {s.a.cycles.finished} vs {s.b.cycles.onTime} of {s.b.cycles.finished}.</p>
        </Card>

        <Card title="Plan">
          <table className="review-table">
            <thead><tr><th /><th>{a.label}</th><th className="muted">{b.label}</th><th /></tr></thead>
            <tbody>
              {BLOCKS.filter((x) => (s.a.minutes[x.id] ?? 0) >= 1 || (s.b.minutes[x.id] ?? 0) >= 1 || (s.a.targets[x.id] ?? 0) > 0).map((x) => (
                <tr key={x.id}>
                  <td><BlockIcon block={x.id} /> {x.label}</td>
                  <td>{fmtMin(s.a.minutes[x.id] ?? 0)}{s.a.targets[x.id] ? <span className="tiny muted"> / {fmtMin(s.a.targets[x.id]!)}</span> : null}</td>
                  <td className="muted">{fmtMin(s.b.minutes[x.id] ?? 0)}</td>
                  <td />
                </tr>
              ))}
              {row("Tasks done", s.a.tasks.planned ? s.a.tasks.done / s.a.tasks.planned : NaN, s.b.tasks.planned ? s.b.tasks.done / s.b.tasks.planned : NaN, pct, "up")}
            </tbody>
          </table>
          {s.a.concepts && <>
            <p className="small">Concepts reached: {s.a.concepts.reached.join(" · ") || "none yet"}</p>
            {s.a.concepts.notReached.length > 0 && <p className="small warn">Not reached: {s.a.concepts.notReached.join(" · ")}</p>}
          </>}
        </Card>
      </>}
    </>
  );
}

/** Recuento por categoría en los dos periodos */
function Counts({ title, a, b, name }: { title: string; a: [string, number][]; b: [string, number][]; name: (k: string) => string }) {
  const keys = [...new Set([...a, ...b].map(([k]) => k))];
  if (!keys.length) return null;
  const get = (xs: [string, number][], k: string) => xs.find(([x]) => x === k)?.[1] ?? 0;
  return (
    <table className="review-table">
      <thead><tr><th>{title}</th><th /><th /><th /></tr></thead>
      <tbody>{keys.map((k) => <tr key={k}><td>{name(k)}</td><td>{get(a, k)}</td><td className="muted">{get(b, k)}</td><td /></tr>)}</tbody>
    </table>
  );
}
