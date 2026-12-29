// Tablero de análisis reutilizable (partidas, libros, conceptos, finales): árbol de variantes, comentarios,
// NAG, flechas y Stockfish. El estado vive en useGameTree; este componente solo lo muestra y lo edita.
// Flechas: clic derecho en el PC, o en el móvil el modo flecha (tocar casilla de origen y de destino; la misma = círculo).

import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Board, type DrawShape } from "./Board";
import { FloatingBoard } from "./FloatingBoard";
import { engine, evalToBar, fmtEval, type EngineLine } from "../lib/engine";
import { boardUci, dests as legalDests, lineSan, moveNo, turnOf } from "../lib/openings/chess";
import { NAGS, nagGlyph, type Brush, type MoveNode, type Shape, type TreeNode } from "../lib/pgn/tree";
import type { GameTreeState } from "../lib/pgn/useGameTree";

interface Props {
  gt: GameTreeState;
  orientation: "white" | "black";
  onFlip?: () => void;
  /** false: sin motor (p. ej. el paso de análisis propio) */
  engineAllowed?: boolean;
  /** Bajo el tablero, antes de la lista de jugadas */
  children?: ReactNode;
  /** Justo debajo del tablero, p. ej. el nombre de la apertura */
  caption?: ReactNode;
  /** El tablero flota encima de la pantalla (libros en el móvil); los controles se quedan en su sitio */
  floating?: boolean;
}

const BRUSHES: Brush[] = ["green", "red", "blue", "yellow"];
const NAG_CLASS: Record<number, string> = { 1: "good-move", 2: "mistake", 3: "brilliant", 4: "blunder", 5: "interesting", 6: "inaccuracy" };

const fmtClock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function AnalysisBoard({ gt, orientation, onFlip, engineAllowed = true, children, caption, floating }: Props) {
  const { node } = gt;
  const [engineOn, setEngineOn] = useState(false);
  const [arrowMode, setArrowMode] = useState(false);
  const [brush, setBrush] = useState<Brush>("green");
  const [pending, setPending] = useState<string>();
  const [analysis, setAnalysis] = useState<{ fen: string; lines: EngineLine[] }>();
  const showEngine = engineAllowed && engineOn;

  useEffect(() => {
    if (!showEngine) return;
    engine.analyse(node.fen, (f, ls) => { if (f === node.fen) setAnalysis({ fen: f, lines: [...ls] }); });
    return () => engine.stop();
  }, [showEngine, node.fen]);
  const lines = useMemo(() => (showEngine && analysis?.fen === node.fen ? analysis.lines : []), [showEngine, analysis, node.fen]);

  const { next, prev } = gt;
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea")) return;
      if (e.key === "ArrowLeft") prev();
      if (e.key === "ArrowRight") next();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [next, prev]);

  const dests = useMemo(() => (arrowMode ? new Map<string, string[]>() : legalDests(node.fen)), [node.fen, arrowMode]);
  const move = node.id === "root" ? undefined : (node as MoveNode);
  const userShapes = useMemo<DrawShape[]>(() => (node.shapes ?? []).map((s) => ({ orig: s.orig, dest: s.dest, brush: s.brush }) as DrawShape), [node.shapes]);
  const autoShapes = useMemo<DrawShape[]>(() => {
    const out: DrawShape[] = [];
    const best = lines[0]?.pv[0];
    if (best) out.push({ orig: best.slice(0, 2), dest: best.slice(2, 4), brush: "paleBlue" } as DrawShape);
    if (pending) out.push({ orig: pending, brush } as DrawShape);
    return out;
  }, [lines, pending, brush]);

  const { play, setShapes } = gt;
  const onMove = useCallback((from: string, to: string) => play(boardUci(node.fen, from, to)), [play, node.fen]);
  const onUserShapes = useCallback((shapes: DrawShape[]) => {
    setShapes(shapes.map((s) => ({ orig: s.orig, dest: s.dest, brush: (BRUSHES.includes(s.brush as Brush) ? s.brush : "green") as Brush })));
  }, [setShapes]);
  const onSelect = useCallback((sq: string) => {
    if (!arrowMode) return;
    if (!pending) { setPending(sq); return; }
    const shape: Shape = { orig: pending, dest: sq === pending ? undefined : sq, brush };
    const cur = node.shapes ?? [];
    const same = (s: Shape) => s.orig === shape.orig && s.dest === shape.dest;
    setShapes(cur.some(same) ? cur.filter((s) => !same(s)) : [...cur, shape]);
    setPending(undefined);
  }, [arrowMode, pending, brush, node.shapes, setShapes]);

  const board = (
    <Board fen={node.fen} orientation={orientation} turnColor={turnOf(node.fen)} dests={dests}
           lastMove={move ? [move.uci.slice(0, 2), move.uci.slice(2, 4)] : undefined}
           onMove={onMove} movableColor="both" shapes={autoShapes}
           userShapes={userShapes} onUserShapes={onUserShapes} onSelect={onSelect} />
  );

  return (
    <div className="analysis">
      {showEngine && (
        <div className="evalbar" title="Stockfish evaluation">
          <div className="evalbar-white" style={{ width: `${evalToBar(lines[0]) * 100}%` }} />
          <span>{fmtEval(lines[0])}</span>
        </div>
      )}
      {floating ? <FloatingBoard>{board}</FloatingBoard> : board}
      {caption}

      <div className="nav">
        <button className="btn" onClick={gt.first} aria-label="First">⏮</button>
        <button className="btn" onClick={gt.prev} aria-label="Previous">◀</button>
        <button className="btn" onClick={gt.next} aria-label="Next move">▶</button>
        <button className="btn" onClick={gt.last} aria-label="Last">⏭</button>
        {onFlip && <button className="btn" onClick={onFlip} aria-label="Flip board" title="Flip board">⇅</button>}
      </div>
      <div className="row analysis-tools">
        <button className={`btn small ${arrowMode ? "on" : ""}`} onClick={() => { setArrowMode(!arrowMode); setPending(undefined); }}
                title="Tap two squares to draw an arrow, the same square twice for a circle">↗ Arrows</button>
        {arrowMode && BRUSHES.map((b) => (
          <button key={b} className={`swatch ${b} ${brush === b ? "on" : ""}`} aria-label={b} onClick={() => setBrush(b)} />
        ))}
        <span className="grow" />
        {engineAllowed && <button className={`btn small ${engineOn ? "on" : ""}`} onClick={() => setEngineOn(!engineOn)}>{engineOn ? "Stop engine" : "Engine"}</button>}
      </div>

      {children}

      <MoveTree gt={gt} />

      {move && (
        <div className="panel node-panel">
          <div className="row">
            <strong>{moveNo(gt.parent!.fen)} {move.san}</strong>
            {move.clock !== undefined && <span className="small muted">⏱ {fmtClock(move.clock)} left</span>}
            {move.eval && engineAllowed && <span className="small muted">Lichess {fmtEval(move.eval)}</span>}
          </div>
          <div className="chips">
            {NAGS.map((n) => (
              <button key={n.code} title={n.name} className={move.nags?.includes(n.code) ? "on" : ""} onClick={() => gt.toggleNag(n.code)}>{n.glyph}</button>
            ))}
          </div>
          <textarea key={move.id} rows={2} placeholder="Comment on this move…" defaultValue={move.comment ?? ""}
                    onBlur={(e) => { if (e.target.value.trim() !== (move.comment ?? "")) gt.comment(e.target.value); }} />
          <div className="row">
            {!gt.isMain && <button className="btn small" onClick={gt.promote}>Promote variation</button>}
            <button className="btn ghost small" onClick={() => { if (!move.children.length || confirm("Delete this move and everything after it?")) gt.remove(); }}>Delete from here</button>
          </div>
        </div>
      )}

      {showEngine && (
        <div className="engine">
          {lines.length ? lines.map((l) => (
            <button key={l.multipv} className="pv" onClick={() => l.pv[0] && gt.play(l.pv[0])}>
              <strong>{fmtEval(l)}</strong> {lineSan(node.fen, l.pv, 10).join(" ")}
            </button>
          )) : <span className="small muted">Thinking…</span>}
          {lines[0] && <span className="tiny muted">Depth {lines[0].depth}</span>}
        </div>
      )}
    </div>
  );
}

/** Jugadas como en lichess: la principal seguida, las variantes entre paréntesis y los comentarios en línea */
export function MoveTree({ gt }: { gt: GameTreeState }) {
  const { tree, cur, goTo } = gt;

  const moveEl = (n: MoveNode, from: TreeNode, force: boolean) => (
    <button key={n.id} className={`mv ${n.id === cur ? "on" : ""}`} onClick={() => goTo(n.id)}>
      {(turnOf(from.fen) === "white" || force) && <span className="mv-no">{moveNo(from.fen)}</span>}
      {n.san}
      {n.nags?.map((x) => <span key={x} className={`nag ${NAG_CLASS[x] ?? ""}`}>{nagGlyph(x)}</span>)}
    </button>
  );
  const commentEl = (n: TreeNode) => n.comment ? <span key={`${n.id}-c`} className="mv-comment">{n.comment}</span> : null;

  // Desde `from`: su jugada principal, las alternativas entre paréntesis y luego sigue la principal
  const line = (from: TreeNode, force: boolean, depth: number): ReactNode[] => {
    const out: ReactNode[] = [];
    let p = from, f = force;
    while (p.children.length) {
      const [main, ...alts] = p.children;
      out.push(moveEl(main, p, f), commentEl(main));
      for (const a of alts) {
        out.push(
          <span key={`${a.id}-v`} className={`variation d${Math.min(depth, 3)}`}>
            ({moveEl(a, p, true)}{commentEl(a)}{line(a, !!a.comment, depth + 1)})
          </span>,
        );
      }
      f = alts.length > 0 || !!main.comment;
      p = main;
    }
    return out;
  };

  if (!tree.root.children.length) return <div className="movelist tree muted small">Make a move on the board to start.</div>;
  return (
    <div className="movelist tree">
      {commentEl(tree.root)}
      {line(tree.root, true, 0).map((x, i) => <Fragment key={i}>{x}</Fragment>)}
    </div>
  );
}
