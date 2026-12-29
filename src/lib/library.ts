// Biblioteca de puzzles: modos libres sobre la bolsa y el conjunto 1 (el 2 nunca sale aquí).
// Sus intentos llevan mode "free": no cuentan para los ciclos, sí para los temas y el tiempo de táctica.

import { db, newId, type Attempt, type Puzzle } from "./db";
import { setOf } from "./cycles";
import { getSettings, type Settings } from "./settings";

export type LibraryMode = "theme" | "random" | "warmup" | "failed";

const barajar = <T,>(a: T[]) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/** Puzzles de la biblioteca: bolsa + conjunto 1 */
export async function libraryPuzzles() {
  return (await db.puzzles.toArray()).filter((p) => setOf(p) === "s1" || setOf(p) === "pool");
}

/**
 * Rating que mejor explica tus primeros intentos de cada puzzle (los repetidos de los ciclos ya los conoces):
 * el R con el que la suma de 1 / (1 + 10^((puzzle − R) / 400)) iguala los aciertos.
 */
export function estimateRating(attempts: Attempt[], byId: Map<string, Puzzle>) {
  const first = new Map<string, Attempt>();
  for (const a of [...attempts].sort((x, y) => x.date.localeCompare(y.date))) if (!first.has(a.puzzleId)) first.set(a.puzzleId, a);
  const xs = [...first.values()].flatMap((a) => { const r = byId.get(a.puzzleId)?.rating; return r ? [{ r, s: a.correct ? 1 : 0 }] : []; });
  if (xs.length < 30) return;
  const wins = xs.reduce((s, x) => s + x.s, 0);
  const expected = (R: number) => xs.reduce((s, x) => s + 1 / (1 + 10 ** ((x.r - R) / 400)), 0);
  let lo = 600, hi = 3200;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (expected(mid) < wins) lo = mid; else hi = mid; }
  return { rating: Math.round((lo + hi) / 2), from: xs.length };
}

/** Calentamiento: el rango fijo de Ajustes o, si no, 400–200 puntos por debajo de tu rating estimado */
export function warmupRange(s: Pick<Settings, "warmupRange">, est?: { rating: number }): [number, number] {
  if (s.warmupRange) return s.warmupRange;
  if (!est) return [1300, 1500];
  const r = (x: number) => Math.round(x / 50) * 50;
  return [r(est.rating - 400), r(est.rating - 200)];
}

/** Elige `n` al azar, primero los que menos has hecho */
function pick(ps: Puzzle[], attempts: Attempt[], n: number) {
  const seen = new Map<string, number>();
  for (const a of attempts) seen.set(a.puzzleId, (seen.get(a.puzzleId) ?? 0) + 1);
  return barajar(ps).sort((a, b) => (seen.get(a.id) ?? 0) - (seen.get(b.id) ?? 0)).slice(0, n);
}

export async function themeQueue(themes: string[], n = 20) {
  const ps = (await libraryPuzzles()).filter((p) => p.themes.some((t) => themes.includes(t)));
  return pick(ps, await db.attempts.toArray(), n);
}

/** Al azar de la bolsa, en un rango de rating */
export async function randomQueue([min, max]: [number, number], n = 20) {
  const ps = (await db.puzzles.where("setId").equals("pool").toArray()).filter((p) => p.rating >= min && p.rating <= max);
  return pick(ps, await db.attempts.toArray(), n);
}

/**
 * 5–10 puzzles fáciles para entrar en calor antes de jugar o entrenar.
 * Punto de entrada para el planificador (p. ej. antes de una partida lenta).
 */
export async function warmupQueue(n = 8) {
  const s = await getSettings();
  const attempts = await db.attempts.toArray();
  const all = await libraryPuzzles();
  const range = warmupRange(s, estimateRating(attempts, new Map((await db.puzzles.toArray()).map((p) => [p.id, p]))));
  return pick(all.filter((p) => p.rating >= range[0] && p.rating <= range[1]), attempts, Math.max(5, Math.min(10, n)));
}

export function saveFreeAttempt(p: Puzzle, r: Omit<Attempt, "id" | "puzzleId" | "cycle" | "date" | "setId" | "mode">) {
  return db.attempts.add({ id: newId(), puzzleId: p.id, cycle: 0, setId: p.setId ?? "s1", mode: "free", ...r, date: new Date().toISOString() });
}
