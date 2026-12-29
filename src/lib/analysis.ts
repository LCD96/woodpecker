// Análisis guiado de una partida: evaluaciones (Lichess o Stockfish), clasificación de las jugadas
// con el criterio de Lichess (pérdida de probabilidad de ganar) y conversión de tus errores en puzzles.

import { Chess } from "chess.js";
import { db, type EvalPoint, type Game, type GameMistake, type GameNote, type GamePhase, type MistakeCause } from "./db";
import { engine } from "./engine";
import { normalizeCastling } from "./lichess";
import { parseUci } from "./openings/chess";
import { mainline, type GameTree, type MoveNode } from "./pgn/tree";

export type Judgment = "Inaccuracy" | "Mistake" | "Blunder";

export interface Point {
  ply: number;                   // 0 = posición inicial
  fen: string;
  node?: MoveNode;               // la jugada que lleva a esta posición
  eval?: EvalPoint;
}

export interface Judged {
  ply: number;
  node: MoveNode;
  color: "white" | "black";
  judgment: Judgment;
  /** Probabilidad de ganar perdida (escala −1..1 de Lichess) desde el bando que movía */
  loss: number;
  before: EvalPoint;
  after: EvalPoint;
}

/** Igual que Lichess: el cp se limita a ±1000 y un mate cuenta como mucho */
const cpOf = (e: EvalPoint) => e.mate !== undefined
  ? Math.sign(e.mate || 1) * (21 - Math.min(10, Math.abs(e.mate))) * 100
  : Math.max(-1000, Math.min(1000, e.cp ?? 0));

/** −1..1 desde las blancas */
export const winChances = (e: EvalPoint) => 2 / (1 + Math.exp(-0.00368208 * cpOf(e))) - 1;

const JUDGMENTS: [number, Judgment][] = [[0.3, "Blunder"], [0.2, "Mistake"], [0.1, "Inaccuracy"]];

/** Tras jaque mate o ahogado no hay evaluación: la ponemos nosotros */
function terminal(fen: string): EvalPoint | undefined {
  const c = new Chess(fen);
  if (c.isCheckmate()) return { cp: c.turn() === "w" ? -1000 : 1000 };
  if (c.isStalemate() || c.isInsufficientMaterial()) return { cp: 0 };
}

/** Puntos de la línea principal con su evaluación: las de Stockfish si están completas, si no las de Lichess */
export function gamePoints(tree: GameTree, engineEvals?: (EvalPoint | null)[]): Point[] {
  const nodes = mainline(tree);
  const useEngine = engineComplete(engineEvals, nodes.length);
  const pts: Point[] = [{ ply: 0, fen: tree.root.fen, eval: useEngine ? engineEvals![0]! : { cp: 20 } }];
  nodes.forEach((n, i) => {
    const ev = useEngine ? engineEvals![i + 1]! : n.eval ?? terminal(n.fen);
    pts.push({ ply: i + 1, fen: n.fen, node: n, eval: ev });
  });
  return pts;
}

export const engineComplete = (ev: (EvalPoint | null)[] | undefined, moves: number) =>
  !!ev && ev.length === moves + 1 && ev.every(Boolean);

/** ¿Trae la partida evaluaciones de Lichess en casi todas las jugadas? */
export function hasLichessEvals(tree: GameTree) {
  const nodes = mainline(tree);
  return nodes.length > 0 && nodes.filter((n) => n.eval || terminal(n.fen)).length >= nodes.length - 1;
}

export function judge(points: Point[]): Judged[] {
  const out: Judged[] = [];
  for (let i = 1; i < points.length; i++) {
    const b = points[i - 1].eval, a = points[i].eval, node = points[i].node!;
    if (!a || !b) continue;
    const color = points[i - 1].fen.split(" ")[1] === "w" ? "white" : "black";
    const sign = color === "white" ? 1 : -1;
    const loss = sign * (winChances(b) - winChances(a));
    const j = JUDGMENTS.find(([t]) => loss >= t)?.[1];
    if (j) out.push({ ply: i, node, color, judgment: j, loss, before: b, after: a });
  }
  return out;
}

/** Fase por número de jugada: apertura ≤ 12, medio juego 13–35, final 36+ */
export function phaseOf(fenBefore: string): GamePhase {
  const n = Number(fenBefore.split(" ")[5] ?? 1);
  return n <= 12 ? "apertura" : n <= 35 ? "medio" : "final";
}

/** Desde el bando que mueve: ¿estaba ganando (≈ +2 o más)? */
export const wasWinning = (e: EvalPoint, color: "white" | "black") => (color === "white" ? 1 : -1) * winChances(e) >= 0.35;

/** ¿Lo marcaste como duda o momento crítico (en esa jugada o en la posición de antes)? */
export const flaggedBy = (notes: Pick<GameNote, "ply" | "kind">[], ply: number) =>
  notes.some((n) => n.kind !== "plan" && (n.ply === ply || n.ply === ply - 1));

// ---------- Stockfish jugada a jugada ----------

/**
 * Analiza las posiciones que falten y va guardando cada pocas, para poder cancelar y seguir luego.
 * `cancelled()` se consulta entre posición y posición.
 */
export async function analyseGame(game: Game, tree: GameTree, depth: number,
                                  onProgress: (done: number, total: number) => void, cancelled: () => boolean) {
  const fens = [tree.root.fen, ...mainline(tree).map((n) => n.fen)];
  const keep = game.engineDepth === depth && game.engineEvals?.length === fens.length;
  const evals: (EvalPoint | null)[] = keep ? [...game.engineEvals!] : fens.map(() => null);
  const save = () => db.games.update(game.id, { engineEvals: evals, engineDepth: depth });
  let done = evals.filter(Boolean).length;
  onProgress(done, fens.length);
  for (let i = 0; i < fens.length; i++) {
    if (evals[i]) continue;
    if (cancelled()) break;
    const t = terminal(fens[i]);
    if (t) evals[i] = t;
    else {
      const [l] = await engine.evaluate(fens[i], depth, 1);
      if (cancelled() || !l) break;
      evals[i] = { cp: l.cp, mate: l.mate, best: l.pv[0] };
    }
    onProgress(++done, fens.length);
    if (done % 8 === 0) await save();
  }
  await save();
  return evals;
}

// ---------- Errores → puzzles ----------

/** id de la partida en gameMistakes: el de Lichess si lo tiene (igual que la importación de errores) */
export const mistakeGameId = (g: Game) => g.lichessId ?? g.id;

export const mistakeId = (g: Game, ply: number) => `${mistakeGameId(g)}-${ply - 1}`;

/**
 * Mejor jugada antes del error: la del análisis de Stockfish o, con las evaluaciones de Lichess, una búsqueda rápida
 * (las variantes del PGN pueden ser tuyas, así que no se usan).
 */
export async function bestMove(points: Point[], ply: number, depth: number) {
  const before = points[ply - 1];
  if (before.eval?.best) return normalizeCastling(before.fen, before.eval.best);
  const [l] = await engine.evaluate(before.fen, depth, 1);
  return l?.pv[0] ? normalizeCastling(before.fen, l.pv[0]) : undefined;
}

/** El puzzle empieza en la jugada previa del rival, como los errores importados de Lichess */
export function mistakeFromGame(game: Game, points: Point[], j: Judged, bestUci: string): GameMistake | undefined {
  if (j.ply < 2 || j.judgment === "Inaccuracy") return;
  const before = points[j.ply - 1], prev = points[j.ply - 2];
  const best = new Chess(before.fen).move(parseUci(bestUci));
  const clock = points[j.ply - 2].node?.clock;
  return {
    id: mistakeId(game, j.ply), gameId: mistakeGameId(game), gameRef: game.id, ply: j.ply - 1,
    fen: prev.fen, moves: [before.node!.uci, best.from + best.to + (best.promotion ?? "")],
    played: j.node.san, best: best.san, judgment: j.judgment, color: j.color,
    opponent: game.myColor === "white" ? game.black : game.white, speed: game.speed, opening: game.opening, date: game.date,
    phase: phaseOf(before.fen), clock, winning: wasWinning(j.before, j.color),
  };
}

// ---------- Etiquetas ----------

export const NOTE_KINDS: Record<GameNote["kind"], string> = { critico: "Critical moment", duda: "Doubt", plan: "Plan" };

export const PHASES: Record<GamePhase, string> = { apertura: "Opening", medio: "Middlegame", final: "Endgame" };

export const CAUSES: Record<MistakeCause, string> = {
  "no-vi-la-amenaza": "Missed the threat", calculo: "Calculation", plan: "Wrong plan",
  tiempo: "Time trouble", apertura: "Opening prep", otro: "Other",
};

/** Temas de los puzzles de Lichess que más salen en partidas; "positional" si no hubo táctica */
export const TAG_THEMES = [
  "hangingPiece", "fork", "pin", "skewer", "discoveredAttack", "deflection", "attraction", "capturingDefender",
  "overloading", "trappedPiece", "backRankMate", "mate", "exposedKing", "advancedPawn", "quietMove", "defensiveMove",
  "intermezzo", "zugzwang", "positional",
];
