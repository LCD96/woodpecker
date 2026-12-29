// Análisis guiado de una partida, en pasos:
// 1. Sin motor: marcas momentos críticos, dudas y planes (gameNotes).
// 2. Motor: evaluaciones de Lichess si las hay; si no, Stockfish jugada a jugada (se guarda y se puede cancelar).
// 3. Comparar: gráfica, imprecisiones/errores/errores graves y si coincidieron con tus dudas.
// 4. Etiquetar tus errores (fase, tema, causa…) y mandarlos a Repaso o como candidatos al conjunto 2.

import { useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { AnalysisBoard } from "./AnalysisBoard";
import { Card, Progress } from "./charts";
import {
  CAUSES, NOTE_KINDS, PHASES, TAG_THEMES, analyseGame, bestMove, engineComplete, flaggedBy, gamePoints, hasLichessEvals,
  judge, mistakeFromGame, mistakeId, phaseOf, wasWinning, winChances, type Judged, type Point,
} from "../lib/analysis";
import { db, newId, type AnalysisStatus, type Game, type GameMistake, type MistakeCause, type NoteKind } from "../lib/db";
import { engine, fmtEval } from "../lib/engine";
import { moveNo } from "../lib/openings/chess";
import { mainline, type GameTree, type MoveNode } from "../lib/pgn/tree";
import { useGameTree, type GameTreeState } from "../lib/pgn/useGameTree";
import { useSettings } from "../lib/settings";
import { prettyTheme } from "../lib/stats";

type Step = "think" | "engine" | "compare" | "tag";
const STEPS: { id: Step; label: string; help: string }[] = [
  { id: "think", label: "1 · Think", help: "No engine yet. Go through the game and write down the critical moments, the moves you weren't sure about "
    + "and your plans. You'll compare them with the engine in the next steps. Moves you try on this board aren't saved; only the notes are." },
  { id: "engine", label: "2 · Engine", help: "Every move of the game gets an evaluation: Lichess's computer analysis if the game has it, "
    + "otherwise Stockfish runs here, move by move. It's saved, so it only runs once." },
  { id: "compare", label: "3 · Compare", help: "The graph and the list show your inaccuracies, mistakes and blunders, and whether you had flagged "
    + "them as a doubt or a critical moment before seeing the engine. Tap one to see it on the board." },
  { id: "tag", label: "4 · Tag", help: "Give each mistake and blunder a cause and a theme (the phase, the clock and whether you were winning are filled in). "
    + "Then choose whether to practise it in Review or make it a candidate for Woodpecker set 2." },
];
const ORDER: AnalysisStatus[] = ["pendiente", "propio", "motor", "terminado"];
const STEP_OF: Record<AnalysisStatus, Step> = { pendiente: "think", propio: "engine", motor: "compare", terminado: "tag" };
const JUDGMENT_GLYPH = { Inaccuracy: "?!", Mistake: "?", Blunder: "??" } as const;

/** El estado solo avanza: volver a un paso anterior no lo baja */
const advance = (g: Game, to: AnalysisStatus) => {
  if (ORDER.indexOf(to) > ORDER.indexOf(g.analysisStatus)) return db.games.update(g.id, { analysisStatus: to });
};

const moveLabel = (p: Point[], ply: number) => `${moveNo(p[ply - 1].fen)} ${p[ply].node!.san}`;

export function GuidedAnalysis({ game, gt, orientation, onFlip, caption }:
  { game: Game; gt: GameTreeState; orientation: "white" | "black"; onFlip: () => void; caption?: ReactNode }) {
  const [step, setStep] = useState<Step>(STEP_OF[game.analysisStatus]);
  const [help, setHelp] = useState(false);
  const cur = STEPS.find((s) => s.id === step)!;
  const notes = useLiveQuery(() => db.gameNotes.where("gameId").equals(game.id).sortBy("ply"), [game.id]);
  const points = useMemo(() => gamePoints(gt.tree, game.engineEvals), [gt.tree, game.engineEvals]);
  const judged = useMemo(() => judge(points), [points]);
  const mine = judged.filter((j) => j.color === game.myColor);
  const evalsReady = engineComplete(game.engineEvals, points.length - 1) || hasLichessEvals(gt.tree);
  const goToPly = (ply: number) => gt.goTo(points[ply]?.node?.id ?? "root");

  return (
    <>
      <div className="step-row">
        <div className="seg wide step-tabs">
          {STEPS.map((s) => (
            <button key={s.id} className={step === s.id ? "on" : ""} disabled={(s.id === "compare" || s.id === "tag") && !evalsReady}
                    onClick={() => setStep(s.id)}>{s.label}</button>
          ))}
        </div>
        <button className={`help-btn ${help ? "on" : ""}`} aria-label="What is this step for?" aria-expanded={help} onClick={() => setHelp(!help)}>?</button>
        {help && <>
          <div className="popover-scrim" onClick={() => setHelp(false)} />
          <div className="popover" role="dialog"><h3>{cur.label}</h3><p className="small">{cur.help}</p></div>
        </>}
      </div>

      {step === "think" && notes && <Think game={game} tree={gt.tree} notes={notes} orientation={orientation} onFlip={onFlip} caption={caption}
        onDone={async () => { await advance(game, "propio"); setStep(evalsReady ? "compare" : "engine"); }} />}

      {step === "engine" && <EngineStep game={game} tree={gt.tree} lichess={hasLichessEvals(gt.tree)}
        onDone={async () => { await advance(game, "motor"); setStep("compare"); }} />}

      {(step === "compare" || step === "tag") && notes && <>
        <EvalGraph points={points} judged={judged} myColor={game.myColor} cur={gt.node.ply && gt.isMain ? gt.node.ply : undefined} onPick={goToPly} />
        <AnalysisBoard gt={gt} orientation={orientation} onFlip={onFlip} engineAllowed={step === "compare"} caption={caption} />
      </>}

      {step === "compare" && notes && <Compare points={points} mine={mine} judged={judged} notes={notes} onPick={goToPly}
        onNext={async () => { await advance(game, "motor"); setStep("tag"); }} />}

      {step === "tag" && <TagStep game={game} points={points} mine={mine} notes={notes ?? []} onPick={goToPly}
        onFinish={() => advance(game, "terminado")} />}
    </>
  );
}

// ---------- 1. Sin motor ----------

/** Solo la línea principal y los relojes: ni evaluaciones, ni comentarios, ni las variantes de Lichess */
function cleanTree(t: GameTree): GameTree {
  const strip = (n: MoveNode): MoveNode => ({ id: n.id, ply: n.ply, san: n.san, uci: n.uci, fen: n.fen, clock: n.clock,
    children: n.children[0] ? [strip(n.children[0])] : [] });
  return { headers: t.headers, root: { id: "root", ply: 0, fen: t.root.fen, children: t.root.children[0] ? [strip(t.root.children[0])] : [] } };
}

function Think({ game, tree, notes, orientation, onFlip, onDone, caption }: {
  game: Game; tree: GameTree; notes: { id: string; ply: number; kind: NoteKind; text: string }[];
  orientation: "white" | "black"; onFlip: () => void; onDone: () => void; caption?: ReactNode;
}) {
  const tg = useGameTree(() => cleanTree(tree));
  const [kind, setKind] = useState<NoteKind>("duda");
  const [text, setText] = useState("");
  const main = useMemo(() => new Set(mainline(tg.tree).map((n) => n.id)), [tg.tree]);
  // Si te metes en una variante, la nota va a la jugada de la partida de la que sale
  let ply = 0;
  for (const n of tg.path) { if (main.has(n.id)) ply = n.ply; else break; }
  const nodes = mainline(tg.tree);
  const label = (p: number) => (p === 0 ? "Start" : `${moveNo(p === 1 ? tg.tree.root.fen : nodes[p - 2].fen)} ${nodes[p - 1].san}`);

  const add = async () => {
    if (!text.trim()) return;
    await db.gameNotes.add({ id: newId(), gameId: game.id, ply, kind, text: text.trim(), created: new Date().toISOString() });
    setText("");
  };

  return (
    <>
      <AnalysisBoard gt={tg} orientation={orientation} onFlip={onFlip} engineAllowed={false} caption={caption}>
        <div className="panel note-form">
          <div className="row between">
            <strong className="small">Note at {label(ply)}</strong>
            <div className="chips">
              {(Object.keys(NOTE_KINDS) as NoteKind[]).map((k) => <button key={k} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>{NOTE_KINDS[k]}</button>)}
            </div>
          </div>
          <textarea rows={2} value={text} placeholder={kind === "plan" ? "What was your plan here?" : kind === "duda" ? "What were you unsure about?" : "Why is this moment critical?"}
                    onChange={(e) => setText(e.target.value)} />
          <button className="btn small primary" disabled={!text.trim()} onClick={add}>Add note</button>
        </div>
      </AnalysisBoard>

      <Card title={`Your notes (${notes.length})`}>
        {!notes.length && <p className="small muted">No notes yet.</p>}
        <ul className="list notes">
          {notes.map((n) => (
            <li key={n.id} onClick={() => tg.goTo(n.ply ? nodes[n.ply - 1].id : "root")}>
              <div className="grow">
                <div className="list-title"><span className={`badge note-${n.kind}`}>{NOTE_KINDS[n.kind]}</span> {label(n.ply)}</div>
                <div className="list-sub">{n.text}</div>
              </div>
              <button className="btn ghost small" aria-label="Delete note" onClick={(e) => { e.stopPropagation(); db.gameNotes.delete(n.id); }}>✕</button>
            </li>
          ))}
        </ul>
      </Card>
      <button className="btn primary" onClick={onDone}>Done · check with the engine →</button>
    </>
  );
}

// ---------- 2. Motor ----------

function EngineStep({ game, tree, lichess, onDone }: { game: Game; tree: GameTree; lichess: boolean; onDone: () => void }) {
  const { analysisDepth } = useSettings();
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [running, setRunning] = useState(false);
  const cancelled = useRef(false);
  const moves = mainline(tree).length;
  const done = engineComplete(game.engineEvals, moves);
  const partial = !done && game.engineEvals?.some(Boolean) && game.engineDepth === analysisDepth;

  useEffect(() => () => { cancelled.current = true; engine.stop(); }, []);

  const run = async () => {
    cancelled.current = false;
    setRunning(true);
    const evals = await analyseGame(game, tree, analysisDepth, (d, t) => setProgress({ done: d, total: t }), () => cancelled.current);
    setRunning(false);
    if (!cancelled.current && evals.every(Boolean)) onDone();
  };
  const cancel = () => { cancelled.current = true; engine.stop(); };

  return (
    <Card title="Engine">
      {done && <p className="small">Stockfish analysis done (depth {game.engineDepth}).</p>}
      {!done && lichess && <p className="small">This game has Lichess's computer analysis, so it's used for the comparison.
        You can also run Stockfish here instead (it takes a while on the phone).</p>}
      {!done && !lichess && <p className="small">No Lichess analysis for this game. Stockfish will analyse it move by move
        at depth {analysisDepth} (change it in Settings). It's saved, so it only runs once; you can cancel and continue later.</p>}

      {running && progress && <Progress value={progress.done} max={progress.total} label={<span>Position {progress.done} of {progress.total}…</span>} />}

      <div className="row">
        {(done || lichess) && !running && <button className="btn primary" onClick={onDone}>Compare →</button>}
        {!done && !running && <button className={`btn ${lichess ? "" : "primary"}`} onClick={run}>
          {partial ? "Continue Stockfish analysis" : lichess ? "Analyse with Stockfish instead" : `Analyse with Stockfish`}</button>}
        {running && <button className="btn" onClick={cancel}>Cancel</button>}
      </div>
    </Card>
  );
}

// ---------- 3. Comparar ----------

function EvalGraph({ points, judged, myColor, cur, onPick }: {
  points: Point[]; judged: Judged[]; myColor: "white" | "black"; cur?: number; onPick: (ply: number) => void;
}) {
  const W = 300, H = 80, n = Math.max(1, points.length - 1);
  const x = (i: number) => (i / n) * W;
  const y = (i: number) => { const e = points[i].eval; return H / 2 - (e ? winChances(e) : 0) * (H / 2 - 2); };
  const known = points.map((_, i) => i).filter((i) => points[i].eval);
  const line = known.map((i) => `${x(i).toFixed(1)},${y(i).toFixed(1)}`).join(" ");
  const area = known.length ? `0,${H / 2} ${line} ${x(known.at(-1)!).toFixed(1)},${H / 2}` : "";

  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    onPick(Math.max(0, Math.min(n, Math.round(((e.clientX - r.left) / r.width) * n))));
  };

  return (
    <svg className="eval-graph" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" onPointerDown={pick} role="img" aria-label="Evaluation graph">
      <rect width={W} height={H} className="eg-bg" />
      <polygon points={area} className="eg-area" />
      <line x1={0} x2={W} y1={H / 2} y2={H / 2} className="eg-mid" />
      <polyline points={line} className="eg-line" />
      {cur !== undefined && <line x1={x(cur)} x2={x(cur)} y1={0} y2={H} className="eg-cur" />}
      {judged.filter((j) => j.judgment !== "Inaccuracy").map((j) => (
        <circle key={j.ply} cx={x(j.ply)} cy={y(j.ply)} r={j.color === myColor ? 3 : 2}
                className={`eg-dot ${j.judgment.toLowerCase()} ${j.color === myColor ? "mine" : ""}`} />
      ))}
    </svg>
  );
}

function Compare({ points, mine, judged, notes, onPick, onNext }: {
  points: Point[]; mine: Judged[]; judged: Judged[]; notes: { ply: number; kind: NoteKind; text: string }[];
  onPick: (ply: number) => void; onNext: () => void;
}) {
  const errors = mine.filter((j) => j.judgment !== "Inaccuracy");
  const caught = errors.filter((j) => flaggedBy(notes, j.ply)).length;
  const doubts = notes.filter((n) => n.kind !== "plan");
  // Dudas sin error tuyo cerca: o la jugada era buena, o el error fue del rival
  const unmatched = doubts.filter((n) => !judged.some((j) => j.ply === n.ply || j.ply === n.ply + 1));
  const count = (k: Judged["judgment"]) => mine.filter((j) => j.judgment === k).length;

  return (
    <Card title="Your moves" right={<button className="btn primary small" onClick={onNext}>Tag mistakes →</button>}>
      <p className="small">{count("Inaccuracy")} inaccuracies · {count("Mistake")} mistakes · {count("Blunder")} blunders</p>
      {errors.length > 0 && <p className="small muted">You flagged {caught} of the {errors.length} mistakes and blunders as a doubt or critical moment
        before seeing the engine.{unmatched.length ? ` ${unmatched.length} of your doubts weren't mistakes.` : ""}</p>}
      <ul className="list">
        {mine.map((j) => {
          const note = notes.find((n) => n.kind !== "plan" && (n.ply === j.ply || n.ply === j.ply - 1));
          return (
            <li key={j.ply} onClick={() => onPick(j.ply)}>
              <div className="grow">
                <div className="list-title"><span className={`nag ${j.judgment.toLowerCase()}`}>{JUDGMENT_GLYPH[j.judgment]}</span> {moveLabel(points, j.ply)}
                  <span className="muted small"> {fmtEval(j.before)} → {fmtEval(j.after)}</span></div>
                <div className="list-sub">{note ? <span className="good">✓ You flagged it: “{note.text}”</span> : j.judgment === "Inaccuracy" ? "" : "Not flagged"}</div>
              </div>
            </li>
          );
        })}
      </ul>
      {!mine.length && <p className="small muted">No inaccuracies, mistakes or blunders. Well played!</p>}
    </Card>
  );
}

// ---------- 4. Etiquetar ----------

function TagStep({ game, points, mine, notes, onPick, onFinish }: {
  game: Game; points: Point[]; mine: Judged[]; notes: { ply: number; kind: NoteKind }[]; onPick: (ply: number) => void; onFinish: () => void;
}) {
  const errors = mine.filter((j) => j.judgment !== "Inaccuracy" && j.ply >= 2);
  const saved = useLiveQuery(() => db.gameMistakes.bulkGet(errors.map((j) => mistakeId(game, j.ply))),
    [game.id, errors.map((j) => j.ply).join()]);
  if (!saved) return null;
  const tagged = saved.filter((m) => m?.cause).length;

  return (
    <>
      {!errors.length && <p className="small muted center">No mistakes or blunders to tag.</p>}
      {errors.map((j, i) => <TagForm key={j.ply} game={game} points={points} j={j} saved={saved[i]} flagged={flaggedBy(notes, j.ply)} onPick={onPick} />)}
      <div className="row">
        <button className="btn primary" disabled={tagged < errors.length && game.analysisStatus !== "terminado"} onClick={onFinish}>
          {game.analysisStatus === "terminado" ? "Analysis done ✓" : "Finish analysis"}</button>
        {tagged < errors.length && <span className="small muted">{errors.length - tagged} left to tag</span>}
      </div>
    </>
  );
}

function TagForm({ game, points, j, saved, flagged, onPick }: {
  game: Game; points: Point[]; j: Judged; saved?: GameMistake; flagged: boolean; onPick: (ply: number) => void;
}) {
  const { analysisDepth } = useSettings();
  const [theme, setTheme] = useState(saved?.theme ?? "");
  const [cause, setCause] = useState<MistakeCause | undefined>(saved?.cause);
  const [inReview, setInReview] = useState(saved?.inReview !== false);
  const [toSet, setToSet] = useState(!!saved?.toSet);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const changed = !saved?.cause || theme !== (saved.theme ?? "") || cause !== saved.cause || inReview !== (saved.inReview !== false) || toSet !== !!saved.toSet;

  const before = points[j.ply - 1];
  const auto = { phase: PHASES[phaseOf(before.fen)], clock: points[j.ply - 2]?.node?.clock };

  const save = async () => {
    setBusy(true); setErr(undefined);
    try {
      const best = saved?.moves[1] ?? await bestMove(points, j.ply, analysisDepth);
      const m = best && mistakeFromGame(game, points, j, best);
      if (!m) throw new Error("Couldn't find the best move in this position");
      // Lo que ya hubiera (p. ej. importado de Lichess) se conserva; las etiquetas se sustituyen
      await db.gameMistakes.put({ ...saved, ...m, theme: theme || undefined, cause, flagged, inReview, toSet });
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };

  return (
    <Card title={<span onClick={() => onPick(j.ply)} className="clickable">
      <span className={`nag ${j.judgment.toLowerCase()}`}>{JUDGMENT_GLYPH[j.judgment]}</span> {moveLabel(points, j.ply)} · {j.judgment}</span>}
      right={saved?.cause ? <span className="badge good">Tagged</span> : undefined}>
      <p className="small muted">{auto.phase}{auto.clock !== undefined ? ` · ${Math.floor(auto.clock / 60)}:${String(Math.floor(auto.clock % 60)).padStart(2, "0")} on the clock` : ""}
        {wasWinning(j.before, j.color) ? " · you were winning" : ""}
        {flagged ? " · you flagged it" : ""}{saved ? ` · best was ${saved.best}` : ""}</p>
      <p className="small">Cause</p>
      <div className="chips">
        {(Object.keys(CAUSES) as MistakeCause[]).map((c) => <button key={c} className={cause === c ? "on" : ""} onClick={() => setCause(c)}>{CAUSES[c]}</button>)}
      </div>
      <label className="field">Theme
        <select value={theme} onChange={(e) => setTheme(e.target.value)}>
          <option value="">—</option>
          {TAG_THEMES.map((t) => <option key={t} value={t}>{t === "positional" ? "Positional (no tactic)" : prettyTheme(t)}</option>)}
        </select>
      </label>
      <label className="field"><input type="checkbox" checked={inReview} onChange={(e) => setInReview(e.target.checked)} /> Practise it in Review</label>
      <label className="field"><input type="checkbox" checked={toSet} onChange={(e) => setToSet(e.target.checked)} /> Candidate for Woodpecker set 2</label>
      <button className="btn small primary" disabled={!cause || busy || !changed} onClick={save}>{busy ? "Saving…" : saved?.cause ? "Update" : "Save"}</button>
      {err && <p className="callout warn">{err}</p>}
    </Card>
  );
}
