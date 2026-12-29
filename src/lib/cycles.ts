import { cycleId, db, type Attempt, type Cycle, type Puzzle } from "./db";
import { WOODPECKER2 } from "./puzzleBank";
import { getSettings } from "./settings";

// Ciclos por conjunto: el 1 (los 500 originales, registros sin setId) y el 2 (Woodpecker 2).
// Cada conjunto numera sus ciclos desde 1. Los intentos libres de la biblioteca no cuentan aquí.

export type CycleSet = "s1" | "s2";
export const SET_NAMES: Record<CycleSet, string> = { s1: "Set 1", s2: "Set 2" };

export const PLAZOS = [28, 14, 7, 4, 2, 1];   // días por ciclo
export const PLAZOS_S2 = [28, 21, 14, 10, 7, 5];

/** Conjunto de un puzzle, intento o ciclo; sin setId es el conjunto 1 */
export const setOf = (x: { setId?: string }) => (x.setId ?? "s1") as CycleSet | "pool";
export const isCycleAttempt = (a: Attempt) => a.mode !== "free";
/** Intentos de ciclo de un conjunto */
export const cycleAttempts = (as: Attempt[], set: CycleSet) => as.filter((a) => isCycleAttempt(a) && setOf(a) === set);

/** Los errores de tus partidas marcados para el conjunto 2 entran como puzzles con este prefijo */
export const MISTAKE_PREFIX = "gm:";

const barajar = <T,>(a: T[]) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

export async function activeSet(): Promise<CycleSet> {
  return WOODPECKER2 ? (await getSettings()).activeSet : "s1";
}

export async function deadlines(set: CycleSet) {
  return set === "s2" ? (await getSettings()).s2Deadlines : PLAZOS;
}

export async function currentCycle(set?: CycleSet): Promise<Cycle | undefined> {
  const s = set ?? await activeSet();
  return (await db.cycles.toArray()).filter((c) => setOf(c) === s).sort((a, b) => a.n - b.n).at(-1);
}

/** Puzzles de un ciclo nuevo: los del conjunto y, en el 2, los errores de partidas marcados como candidatos */
async function setPuzzleIds(set: CycleSet) {
  if (set === "s1") return (await db.puzzles.toArray()).filter((p) => !p.setId).map((p) => p.id);
  const own = (await db.gameMistakes.toArray()).filter((m) => m.toSet).map((m) => MISTAKE_PREFIX + m.id);
  return [...(await db.puzzles.where("setId").equals("s2").primaryKeys()) as string[], ...own];
}

/** Cierra el ciclo actual del conjunto (si lo hay) y empieza el siguiente */
export async function startNextCycle(set?: CycleSet) {
  const s = set ?? await activeSet();
  const last = await currentCycle(s);
  const n = (last?.n ?? 0) + 1;
  const now = new Date().toISOString();
  const plazos = await deadlines(s);
  const order = barajar(await setPuzzleIds(s));
  if (!order.length) throw new Error(`${SET_NAMES[s]} has no puzzles on this device yet. Reload the app and try again.`);
  if (last && !last.end) await db.cycles.update(last.id, { end: now });
  await db.cycles.put({
    id: cycleId(n, s === "s2" ? "s2" : undefined),
    n,
    ...(s === "s2" ? { setId: "s2" as const } : {}),
    start: now,
    targetDays: plazos[Math.min(n - 1, plazos.length - 1)],
    order,
  });
}

/** Marca el ciclo como terminado al resolver su último puzzle (no al empezar el siguiente) */
export async function finishCycle(c: Cycle) {
  if (!c.end) await db.cycles.update(c.id, { end: new Date().toISOString() });
}

const attemptsOf = async (c: Cycle) =>
  (await db.attempts.where("cycle").equals(c.n).toArray()).filter((a) => isCycleAttempt(a) && setOf(a) === setOf(c));

export async function nextPuzzleId(c: Cycle) {
  const hechos = new Set((await attemptsOf(c)).map((a) => a.puzzleId));
  return c.order.find((id) => !hechos.has(id));          // undefined = ciclo terminado
}

/** Un puzzle del conjunto, o un error de partida convertido en puzzle */
export async function getPuzzle(id: string): Promise<Puzzle | undefined> {
  if (!id.startsWith(MISTAKE_PREFIX)) return db.puzzles.get(id);
  const m = await db.gameMistakes.get(id.slice(MISTAKE_PREFIX.length));
  return m && { id, fen: m.fen, moves: m.moves, rating: 0, themes: m.theme ? [m.theme] : [], setId: "s2" };
}

export async function ritmo(c: Cycle) {
  const intentos = await attemptsOf(c);
  const primeros = new Map<string, boolean>();
  for (const a of intentos) if (!primeros.has(a.puzzleId)) primeros.set(a.puzzleId, a.correct);
  const hechos = primeros.size;
  const restantes = c.order.length - hechos;
  const inicio = new Date(c.start).getTime();
  const fin = inicio + c.targetDays * 86400000;
  const diasRestantes = Math.max(1, Math.ceil((fin - Date.now()) / 86400000));
  // Ritmo real: puzzles por día desde que empezó el ciclo (el primer día cuenta entero)
  const diasPasados = Math.max(1, (Date.now() - inicio) / 86400000);
  const ritmoReal = hechos / diasPasados;
  const finEstimado = ritmoReal > 0 ? Date.now() + (restantes / ritmoReal) * 86400000 : undefined;
  return {
    hechos, restantes, diasRestantes, porDia: Math.ceil(restantes / diasRestantes),
    ritmoReal, finEstimado, fin,
    acierto: hechos ? [...primeros.values()].filter(Boolean).length / hechos : undefined,
  };
}
