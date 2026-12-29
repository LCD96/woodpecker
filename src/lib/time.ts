// Tiempo por bloque. Los puzzles y las tarjetas ya guardan su tiempo (attempts/reviews.timeMs) y se leen de ahí;
// timeLogs guarda el resto (cronómetro, minutos añadidos a mano, tiempo activo en pantallas) para no contar dos veces.
// El cronómetro vive en localSettings: sobrevive a recargar la app y a pasarla a segundo plano.

import { useEffect } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, newId, type Block, type Review } from "./db";
import { dayKey } from "./stats";
import { addDays } from "./plan";

export type Minutes = Partial<Record<Block, number>>;

const reviewBlock = (r: Review): Block => (r.kind === "opening" ? "aperturas" : "tactica");

/** Minutos por día (YYYY-MM-DD) y bloque entre `from` y `to` incluidos */
export async function minutesByDay(from: string, to: string) {
  // Las fechas guardadas son ISO en UTC: se amplía el rango y se filtra luego por día local
  const lo = addDays(from, -1), hi = addDays(to, 2);
  const [attempts, reviews, logs] = await Promise.all([
    db.attempts.where("date").between(lo, hi).toArray(),
    db.reviews.where("date").between(lo, hi).toArray(),
    db.timeLogs.where("start").between(lo, hi).toArray(),
  ]);
  const out = new Map<string, Minutes>();
  const add = (iso: string, b: Block, min: number) => {
    const k = dayKey(iso);
    if (k < from || k > to) return;
    const m = out.get(k) ?? {};
    m[b] = (m[b] ?? 0) + min;
    out.set(k, m);
  };
  for (const a of attempts) add(a.date, "tactica", a.timeMs / 60000);
  for (const r of reviews) add(r.date, reviewBlock(r), r.timeMs / 60000);
  for (const l of logs) add(l.start, l.block, l.minutes);
  return out;
}

export async function minutesBetween(from: string, to: string) {
  const total: Minutes = {};
  for (const m of (await minutesByDay(from, to)).values()) {
    for (const [b, v] of Object.entries(m)) total[b as Block] = (total[b as Block] ?? 0) + v;
  }
  return total;
}

export const sumMinutes = (m: Minutes) => Object.values(m).reduce((s, v) => s + (v ?? 0), 0);

export const fmtMin = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${String(Math.round(m % 60)).padStart(2, "0")}` : `${Math.round(m)} min`);

// ---------- Cronómetro ----------

export interface Timer {
  block: Block;
  title: string;
  taskId?: string;
  /** A qué se apunta el tiempo si no es una tarea (p. ej. un libro en papel) */
  ref?: { type: string; id: string };
  /** Inicio de la primera vuelta (ISO) */
  started: string;
  /** Tiempo acumulado en vueltas anteriores */
  accMs: number;
  /** Inicio de la vuelta actual; sin él está en pausa */
  runningSince?: number;
}

const TIMER = "timer";

export const useTimer = () => useLiveQuery(async () => (await db.localSettings.get(TIMER))?.value as Timer | undefined);

export const timerMs = (t: Timer, now = Date.now()) => t.accMs + (t.runningSince ? Math.max(0, now - t.runningSince) : 0);

/** Si ya hay uno en marcha se guarda antes de empezar el nuevo */
export async function startTimer(block: Block, title: string, taskId?: string, ref?: Timer["ref"]) {
  await stopTimer();
  const t: Timer = { block, title, taskId, ref, started: new Date().toISOString(), accMs: 0, runningSince: Date.now() };
  await db.localSettings.put({ key: TIMER, value: t });
}

export async function pauseTimer() {
  const t = (await db.localSettings.get(TIMER))?.value as Timer | undefined;
  if (!t?.runningSince) return;
  await db.localSettings.put({ key: TIMER, value: { ...t, accMs: timerMs(t), runningSince: undefined } });
}

export async function resumeTimer() {
  const t = (await db.localSettings.get(TIMER))?.value as Timer | undefined;
  if (!t || t.runningSince) return;
  await db.localSettings.put({ key: TIMER, value: { ...t, runningSince: Date.now() } });
}

/** Guarda el tiempo (si llega a un minuto) y, con `done`, marca la tarea como hecha */
export async function stopTimer(done = false) {
  const t = (await db.localSettings.get(TIMER))?.value as Timer | undefined;
  if (!t) return;
  const minutes = Math.round(timerMs(t) / 60000);
  await db.transaction("rw", [db.localSettings, db.timeLogs, db.tasks], async () => {
    await db.localSettings.delete(TIMER);
    if (minutes >= 1) {
      await db.timeLogs.add({
        id: newId(), start: t.started, end: new Date().toISOString(), minutes, block: t.block, source: "timer",
        ...(t.taskId ? { refType: "task", refId: t.taskId } : t.ref ? { refType: t.ref.type, refId: t.ref.id } : {}),
      });
    }
    if (done && t.taskId) await db.tasks.update(t.taskId, { done: true });
  });
}

export const discardTimer = () => db.localSettings.delete(TIMER);

/** Para lo que no se cronometró (una partida del club, un rato con el tablero) */
export async function addManualTime(block: Block, minutes: number, day: string) {
  const start = new Date(`${day}T12:00:00`).toISOString();
  await db.timeLogs.add({ id: newId(), start, end: start, minutes, block, source: "manual" });
}

// ---------- Tiempo activo en una pantalla ----------

/** Sin tocar la pantalla en este tiempo, deja de contar (el móvil encendido encima de la mesa no es estudio) */
const IDLE_MS = 3 * 60000;

/**
 * Cuenta el tiempo que la pantalla está a la vista y en uso, y lo guarda como timeLog "auto" al salir de ella
 * o al pasar la app a segundo plano (si llega a un minuto).
 */
export function useActiveTime(block: Block, refType?: string, refId?: string, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    let acc = 0, segStart: number | undefined, lastInput = Date.now(), started = new Date().toISOString();
    const visible = () => document.visibilityState === "visible";
    const close = (at: number) => { if (segStart !== undefined) { acc += Math.max(0, at - segStart); segStart = undefined; } };
    const flush = () => {
      close(Date.now());
      const minutes = Math.round(acc / 60000);
      if (minutes >= 1) {
        db.timeLogs.add({ id: newId(), start: started, end: new Date().toISOString(), minutes, block, refType, refId, source: "auto" })
          .catch((e) => console.warn("Time log", e));
      }
      acc = 0; started = new Date().toISOString();
    };
    const onInput = () => { lastInput = Date.now(); if (segStart === undefined && visible()) segStart = lastInput; };
    const onVisibility = () => { if (visible()) onInput(); else flush(); };
    const tick = setInterval(() => { if (Date.now() - lastInput > IDLE_MS) close(lastInput + IDLE_MS); }, 30000);
    if (visible()) segStart = Date.now();
    const events = ["pointerdown", "keydown", "wheel"] as const;
    for (const e of events) window.addEventListener(e, onInput, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(tick);
      for (const e of events) window.removeEventListener(e, onInput);
      document.removeEventListener("visibilitychange", onVisibility);
      flush();
    };
  }, [block, refType, refId, enabled]);
}
