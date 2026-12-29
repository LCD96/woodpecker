// Progreso del plan: minutos hechos en cada tarea del día frente a los planeados.
// El tiempo de una tarea es el cronometrado con ella (timeLogs con refId) y, después, el de su bloque ese día
// (puzzles, repasos, análisis…), repartido entre las tareas del bloque por orden hasta llenarlas.
// El objetivo diario es lo planeado; sin nada planeado, el objetivo fijo de Ajustes (los días de descanso no cuentan).

import { useEffect, useSyncExternalStore } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, type Block, type Task } from "./db";
import { getSettings } from "./settings";
import { dayKey } from "./stats";
import { minutesByDay, type Minutes } from "./time";
import { addDays, today, weekday } from "./plan";

/** Minutos de la tarea por bloque: una clase del club se reparte entre sus bloques */
export function taskBlocks(t: Pick<Task, "block" | "minutes" | "split">): Minutes {
  const bs = t.split?.length ? t.split : [t.block];
  return Object.fromEntries(bs.map((b) => [b, t.minutes / bs.length]));
}

export interface TaskProgress { task: Task; minutes: number; }

export interface DayPlan {
  day: string;
  tasks: TaskProgress[];
  planned: Minutes;
  actual: Minutes;
  plannedTotal: number;
  actualTotal: number;
}

const add = (m: Minutes, b: Block, v: number) => { m[b] = (m[b] ?? 0) + v; };
const total = (m: Minutes) => Object.values(m).reduce((s, v) => s + (v ?? 0), 0);

function allocate(day: string, tasks: Task[], actual: Minutes, direct: Map<string, Minutes>): DayPlan {
  // Lo cronometrado con una tarea es suyo; el resto del bloque queda libre para las demás
  const pool: Minutes = { ...actual };
  for (const m of direct.values()) for (const [b, v] of Object.entries(m)) add(pool, b as Block, -(v ?? 0));
  const planned: Minutes = {};
  const ordered = [...tasks].sort((a, b) => Number(b.done) - Number(a.done));
  const progress = ordered.map((task) => {
    const want = taskBlocks(task);
    const own = direct.get(task.id) ?? {};
    let minutes = total(own);
    for (const [b, v] of Object.entries(want) as [Block, number][]) {
      add(planned, b, v);
      const need = Math.max(0, v - (own[b] ?? 0));
      const take = Math.max(0, Math.min(need, pool[b] ?? 0));
      pool[b] = (pool[b] ?? 0) - take;
      minutes += take;
    }
    return { task, minutes };
  });
  return { day, tasks: progress, planned, actual, plannedTotal: total(planned), actualTotal: total(actual) };
}

async function directMinutes(from: string, to: string) {
  const logs = await db.timeLogs.where("start").between(addDays(from, -1), addDays(to, 2)).toArray();
  const out = new Map<string, Minutes>();
  for (const l of logs) {
    if (l.refType !== "task" || !l.refId) continue;
    const k = dayKey(l.start);
    if (k < from || k > to) continue;
    const m = out.get(l.refId) ?? {};
    add(m, l.block, l.minutes);
    out.set(l.refId, m);
  }
  return out;
}

export async function dayPlan(day = today()): Promise<DayPlan> {
  const [tasks, byDay, direct] = await Promise.all([
    db.tasks.where("date").equals(day).toArray(), minutesByDay(day, day), directMinutes(day, day),
  ]);
  return allocate(day, tasks, byDay.get(day) ?? {}, direct);
}

export const useDayPlan = (day = today()) => useLiveQuery(() => dayPlan(day), [day]);

/** ¿Se cumplió el día? Lo planeado (o todas sus tareas hechas); sin plan, el objetivo fijo. undefined = descanso */
function dayMet(p: DayPlan, goalMin: number, planDays: number[]) {
  if (p.tasks.length) return p.actualTotal >= p.plannedTotal - 0.5 || p.tasks.every((t) => t.task.done);
  if (!planDays.includes(weekday(p.day))) return p.actualTotal >= goalMin ? true : undefined;
  return p.actualTotal >= goalMin;
}

/** El objetivo de hoy: lo planeado o, sin plan, el fijo de Ajustes */
export const dayGoal = (p: DayPlan, goalMin: number) => (p.tasks.length ? p.plannedTotal : goalMin);

/** Días seguidos cumpliendo el plan (hasta hoy, o ayer si hoy aún no); los de descanso no la cortan */
export async function planStreak(maxDays = 365) {
  const { dailyGoalMin, planDays } = await getSettings();
  const to = today(), from = addDays(to, -maxDays);
  const [tasks, byDay, direct] = await Promise.all([
    db.tasks.where("date").between(from, to, true, true).toArray(), minutesByDay(from, to), directMinutes(from, to),
  ]);
  const tasksOn = new Map<string, Task[]>();
  for (const t of tasks) tasksOn.set(t.date, [...(tasksOn.get(t.date) ?? []), t]);
  const met = (d: string) => dayMet(allocate(d, tasksOn.get(d) ?? [], byDay.get(d) ?? {}, direct), dailyGoalMin, planDays);
  let d = to, streak = 0;
  if (!met(d)) d = addDays(d, -1);
  for (; d >= from; d = addDays(d, -1)) {
    const m = met(d);
    if (m === false) break;
    if (m) streak++;
  }
  return streak;
}

export const usePlanStreak = () => useLiveQuery(() => planStreak(), [], 0);

// Bloque que fija la pantalla abierta (un libro, un concepto) para el anillo de la cabecera
let ringBlock: Block | undefined;
const ringSubs = new Set<() => void>();
const setRingBlock = (b: Block | undefined) => { ringBlock = b; ringSubs.forEach((f) => f()); };
const subscribeRing = (f: () => void) => { ringSubs.add(f); return () => { ringSubs.delete(f); }; };

/** Mientras la pantalla que lo llama está abierta, el anillo de la cabecera muestra `block` */
export function useRingBlock(block: Block | undefined) {
  useEffect(() => { setRingBlock(block); return () => setRingBlock(undefined); }, [block]);
}

export const useFixedRingBlock = () => useSyncExternalStore(subscribeRing, () => ringBlock);
