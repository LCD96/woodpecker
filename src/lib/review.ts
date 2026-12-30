// Panel de revisión: compara dos periodos (una fase con la anterior, o con todo lo de antes de la primera fase,
// que hace de punto de partida sin tener que apuntarlo). Partidas, errores, aperturas, táctica y el plan.

import { db, type Block, type Game, type GameMistake, type Phase, type Task } from "./db";
import { myScore } from "./games";
import { mistakeGameId } from "./analysis";
import { START, buildGraph, type Graph } from "./openings/repertoire";
import { posKey } from "./openings/chess";
import { mainline, parsePgnTree } from "./pgn/tree";
import { addDays, conceptsAt, phaseOn, today } from "./plan";
import { dayKey } from "./stats";
import { isCycleAttempt } from "./cycles";
import { minutesBetween, type Minutes } from "./time";

export interface Period { id: string; label: string; from: string; to: string; phase?: Phase; }

const EPOCH = "2000-01-01";

/** Fases empezadas (la más reciente primero) y, al final, todo lo anterior a la primera */
export function periods(phases: Phase[], day = today()): Period[] {
  const started = phases.filter((p) => p.start <= day).sort((a, b) => b.start.localeCompare(a.start));
  const out: Period[] = started.map((p) => ({ id: p.id, label: p.name, from: p.start, to: p.end && p.end < day ? p.end : day, phase: p }));
  const first = [...phases].sort((a, b) => a.start.localeCompare(b.start))[0];
  if (first) out.push({ id: "before", label: `Before ${first.name} (baseline)`, from: EPOCH, to: addDays(first.start, -1) });
  return out;
}

export type SpeedFilter = "all" | "slow" | "bullet" | "blitz" | "rapid" | "classical" | "club";
export const SPEED_FILTERS: { id: SpeedFilter; label: string }[] = [
  { id: "all", label: "All" }, { id: "slow", label: "Rapid + classical" }, { id: "rapid", label: "Rapid" }, { id: "classical", label: "Classical" },
  { id: "club", label: "Club" }, { id: "blitz", label: "Blitz" }, { id: "bullet", label: "Bullet" },
];

const gameDay = (g: Game) => (g.date.includes("T") ? dayKey(g.date) : g.date.slice(0, 10));
const matches = (g: Game, f: SpeedFilter) =>
  f === "all" || (f === "club" ? g.source === "club" : f === "slow" ? g.speed === "rapid" || g.speed === "classical" || g.source === "club" : g.speed === f);

/** Analizada: con evaluaciones (de Lichess o de Stockfish en la app) o con el análisis guiado empezado */
export const isAnalysed = (g: Game) => g.hasEvals || !!g.engineEvals?.some(Boolean) || g.analysisStatus !== "pendiente";

// Repertorio de cada partida: el que sigue más jugadas desde el inicio. Se guarda por partida, el PGN no cambia la apertura.
const bookDepthCache = new Map<string, string[]>();
function positions(g: Game) {
  let keys = bookDepthCache.get(g.id);
  if (!keys) {
    const { tree } = parsePgnTree(g.pgn);
    keys = [posKey(tree.root.fen), ...mainline(tree).slice(0, 40).map((n) => posKey(n.fen))];
    bookDepthCache.set(g.id, keys);
  }
  return keys;
}
function repertoireOf(g: Game, graphs: Graph[]) {
  const keys = positions(g);
  if (keys[0] !== START) return undefined;
  let best: { graph: Graph; depth: number } | undefined;
  for (const graph of graphs) {
    if (graph.rep.color !== g.myColor) continue;
    let d = 0;
    while (d + 1 < keys.length && graph.byFrom.get(keys[d])?.some((m) => m.to === keys[d + 1])) d++;
    if (d >= 2 && (!best || d > best.depth)) best = { graph, depth: d };
  }
  return best;
}

export interface ScoreLine { n: number; score: number; wins: number; draws: number; losses: number; }
const scoreOf = (gs: Game[]): ScoreLine => {
  const s: number[] = gs.map(myScore).filter((x) => x !== undefined);
  return { n: s.length, score: s.length ? s.reduce((a, b) => a + b, 0) / s.length : NaN,
    wins: s.filter((x) => x === 1).length, draws: s.filter((x) => x === 0.5).length, losses: s.filter((x) => x === 0).length };
};

const countBy = <T,>(xs: T[], key: (x: T) => string | undefined) => {
  const m = new Map<string, number>();
  for (const x of xs) { const k = key(x); if (k) m.set(k, (m.get(k) ?? 0) + 1); }
  return [...m].sort((a, b) => b[1] - a[1]);
};

export interface PeriodStats {
  games: { all: ScoreLine; white: ScoreLine; black: ScoreLine };
  analysed: number;
  blundersPerGame: number;
  mistakesPerGame: number;
  causes: [string, number][];
  themes: [string, number][];
  gamePhases: [string, number][];
  repertoires: { name: string; color: string; line: ScoreLine; avgBookMoves: number }[];
  outOfBook: ScoreLine;
  puzzles: { n: number; accuracy: number; avgSec: number; cycleN: number; cycleAccuracy: number };
  cycles: { finished: number; onTime: number };
  minutes: Minutes;
  targets: Minutes;
  tasks: { planned: number; done: number };
  /** Solo en una fase con conceptos: hasta dónde se llegó */
  concepts?: { reached: string[]; notReached: string[] };
}

export async function loadReviewData() {
  const [games, mistakes, attempts, cycles, tasks, repertoires, repMoves] = await Promise.all([
    db.games.toArray(), db.gameMistakes.toArray(), db.attempts.toArray(), db.cycles.toArray(), db.tasks.toArray(),
    db.repertoires.toArray(), db.repMoves.toArray(),
  ]);
  const graphs = repertoires.map((r) => buildGraph(r, repMoves.filter((m) => m.repId === r.id)));
  return { games, mistakes, attempts, cycles, tasks, graphs };
}
export type ReviewData = Awaited<ReturnType<typeof loadReviewData>>;

export async function periodStats(d: ReviewData, phases: Phase[], p: Period, speed: SpeedFilter, color: "all" | "white" | "black"): Promise<PeriodStats> {
  const inP = (day: string) => day >= p.from && day <= p.to;
  const games = d.games.filter((g) => inP(gameDay(g)) && matches(g, speed) && (color === "all" || g.myColor === color));
  const analysed = games.filter(isAnalysed);
  const ids = new Set(analysed.map(mistakeGameId));
  const ms: GameMistake[] = d.mistakes.filter((m) => ids.has(m.gameId));
  const per = (j: GameMistake["judgment"]) => (analysed.length ? ms.filter((m) => m.judgment === j).length / analysed.length : NaN);

  // Aperturas por repertorio
  const byRep = new Map<string, { name: string; color: string; games: Game[]; depth: number }>();
  const out: Game[] = [];
  for (const g of games) {
    const r = repertoireOf(g, d.graphs);
    if (!r) { out.push(g); continue; }
    const x = byRep.get(r.graph.rep.id) ?? { name: r.graph.rep.name, color: r.graph.rep.color, games: [], depth: 0 };
    x.games.push(g); x.depth += r.depth;
    byRep.set(r.graph.rep.id, x);
  }

  const atts = d.attempts.filter((a) => inP(dayKey(a.date)));
  const cyc = atts.filter(isCycleAttempt);
  const finished = d.cycles.filter((c) => c.end && inP(dayKey(c.end)));
  const onTime = finished.filter((c) => (+new Date(c.end!) - +new Date(c.start)) / 86400000 <= c.targetDays + 0.5);

  // Objetivo de minutos: lo de la fase de cada día (antes de la primera fase no hay)
  const targets: Minutes = {};
  for (let day = p.from < "2026-01-01" ? "2026-01-01" : p.from; day <= p.to; day = addDays(day, 1)) {
    for (const b of phaseOn(phases, day)?.blocks ?? []) targets[b.block as Block] = (targets[b.block] ?? 0) + b.minutesPerWeek / 7;
  }
  const tasks = d.tasks.filter((t: Task) => inP(t.date) && t.refType !== "class");

  let concepts: PeriodStats["concepts"];
  if (p.phase?.concepts?.length) {
    const ph = p.phase;
    const reached = new Set(d.tasks.filter((t) => t.done && t.stream?.startsWith(`${ph.id}:`))
      .flatMap((t) => (t.stream === `${ph.id}:concept` ? [t.item] : [t.topicItem])).filter((x): x is number => x !== undefined));
    const all = ph.concepts!.map((_, i) => i);
    const names = (is: number[]) => is.flatMap((i) => conceptsAt(ph, i)).filter((n) => n.toLowerCase() !== "review");
    const last = reached.size ? Math.max(...reached) : -1;
    concepts = { reached: names(all.filter((i) => reached.has(i))), notReached: names(all.filter((i) => i > last)) };
  }

  return {
    games: { all: scoreOf(games), white: scoreOf(games.filter((g) => g.myColor === "white")), black: scoreOf(games.filter((g) => g.myColor === "black")) },
    analysed: analysed.length,
    blundersPerGame: per("Blunder"),
    mistakesPerGame: per("Mistake"),
    causes: countBy(ms, (m) => m.cause),
    themes: countBy(ms, (m) => m.theme).slice(0, 6),
    gamePhases: countBy(ms, (m) => m.phase),
    repertoires: [...byRep.values()].map((x) => ({ name: x.name, color: x.color, line: scoreOf(x.games), avgBookMoves: x.depth / x.games.length / 2 }))
      .sort((a, b) => b.line.n - a.line.n),
    outOfBook: scoreOf(out),
    puzzles: {
      n: atts.length, accuracy: atts.length ? atts.filter((a) => a.correct).length / atts.length : NaN,
      avgSec: atts.length ? atts.reduce((s, a) => s + a.timeMs, 0) / atts.length / 1000 : NaN,
      cycleN: cyc.length, cycleAccuracy: cyc.length ? cyc.filter((a) => a.correct).length / cyc.length : NaN,
    },
    cycles: { finished: finished.length, onTime: onTime.length },
    minutes: await minutesBetween(p.from, p.to),
    targets,
    tasks: { planned: tasks.length, done: tasks.filter((t) => t.done).length },
    concepts,
  };
}
