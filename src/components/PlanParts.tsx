// Piezas del plan compartidas por Today, Week y las pantallas de entrenamiento: fila de tarea, cronómetro,
// progreso de hoy (anillo) y progreso semanal por bloque.

import { useEffect, useState, type ReactNode } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Progress, Ring } from "./charts";
import { db, newId, type Block, type Task } from "../lib/db";
import type { Go } from "../lib/nav";
import { startTask } from "../lib/planner";
import { dayGoal, useDayPlan, useFixedRingBlock } from "../lib/progress";
import { useSettings } from "../lib/settings";
import { WOODPECKER2 } from "../lib/puzzleBank";
import { BLOCKS, addDays, blockLabel, fmtDay, today, weekTargets } from "../lib/plan";
import {
  addManualTime, discardTimer, fmtMin, minutesBetween, pauseTimer, resumeTimer, startTimer, stopTimer, timerMs, useTimer,
} from "../lib/time";


const blocksLabel = (t: Task) => (t.split?.length ? t.split.map(blockLabel).join(" + ") : blockLabel(t.block));

/** `progress`: minutos hechos hoy en la tarea (solo en las de hoy) */
export function TaskRow({ task, go, hint, progress, children }:
  { task: Task; go: Go; hint?: ReactNode; progress?: number; children?: ReactNode }) {
  const [logging, setLogging] = useState(false);
  const isClass = !!task.split?.length;
  return (
    <li className={`task ${task.done ? "done" : ""}`}>
      <input type="checkbox" checked={task.done} aria-label="Done" onChange={(e) => db.tasks.update(task.id, { done: e.target.checked })} />
      <div className="grow">
        <div className="task-title"><BlockIcon block={task.block} /> {task.title}</div>
        <div className="list-sub">{blocksLabel(task)} · {progress !== undefined ? `${Math.round(progress)} of ` : ""}{task.minutes} min
          {task.source === "manual" ? " · added by you" : ""}{task.moved && task.from ? ` · from ${fmtDay(task.from)}` : ""}{hint ? <> · {hint}</> : null}</div>
        {progress !== undefined && <Progress value={progress} max={task.minutes} />}
        {logging && <SplitLog task={task} minutes={task.minutes} onDone={() => setLogging(false)} />}
        {children}
      </div>
      {!task.done && (
        <div className="task-actions">
          {/* Calentamiento antes de una partida lenta: unos puzzles fáciles de la biblioteca */}
          {task.refType === "game" && WOODPECKER2 && <button className="btn ghost small" onClick={() => go({ library: "warmup" })}>Warm up</button>}
          <button className="btn small" onClick={() => startTask(task, go)}>Start</button>
          {isClass && !logging && <button className="btn ghost small" onClick={() => setLogging(true)}>Log</button>}
        </div>
      )}
    </li>
  );
}

/**
 * Reparte el tiempo de una sesión fija entre sus bloques (p. ej. 60 min de estrategia y 30 de análisis)
 * y la marca como hecha. `started`: inicio real, si viene del cronómetro.
 */
export function SplitLog({ task, minutes, started, onDone }: { task: Task; minutes: number; started?: string; onDone: (saved: boolean) => void }) {
  const blocks = task.split?.length ? task.split : [task.block];
  const even = Math.floor(minutes / blocks.length);
  const [m, setM] = useState<number[]>(() => blocks.map((_, i) => (i === 0 ? minutes - even * (blocks.length - 1) : even)));
  const sum = m.reduce((s, x) => s + x, 0);
  const save = async () => {
    const start = started ?? new Date().toISOString(), end = new Date().toISOString();
    const source = started ? "timer" as const : "manual" as const;
    await db.transaction("rw", db.timeLogs, db.tasks, async () => {
      await db.timeLogs.bulkAdd(blocks.flatMap((b, i) => (m[i] >= 1
        ? [{ id: newId(), start, end, minutes: m[i], block: b, refType: "task", refId: task.id, source }] : [])));
      await db.tasks.update(task.id, { done: true });
    });
    onDone(true);
  };
  return (
    <div className="split-log">
      <p className="small">How were the {sum} min split?</p>
      {blocks.map((b, i) => (
        <label key={b} className="field"><BlockIcon block={b} /> {blockLabel(b)}
          <input type="number" min={0} max={600} value={m[i]}
                 onChange={(e) => setM(m.map((x, j) => (j === i ? Math.max(0, +e.target.value) : x)))} /> min
        </label>
      ))}
      <div className="row">
        <button className="btn small primary" disabled={!sum} onClick={save}>Save</button>
        <button className="btn ghost small" onClick={() => onDone(false)}>Cancel</button>
      </div>
    </div>
  );
}

/**
 * Anillo con el tiempo de hoy en un bloque frente a lo planeado para él; al pulsarlo, todas las tareas de hoy.
 * Sin bloque, o sin tareas de ese bloque hoy, muestra el día entero. El bloque fijado con useRingBlock manda.
 */
export function TodayRing({ block: fallback }: { block?: Block }) {
  const plan = useDayPlan();
  const { dailyGoalMin } = useSettings();
  const [open, setOpen] = useState(false);
  const fixed = useFixedRingBlock();
  if (!plan) return null;
  const block = fixed ?? fallback;
  const planned = block ? plan.planned[block] ?? 0 : 0, done = block ? plan.actual[block] ?? 0 : 0;
  const [value, max, label] = planned > 0
    ? [done, planned, `${Math.round(done)}/${Math.round(planned)}m`]
    : [plan.actualTotal, dayGoal(plan, dailyGoalMin), "today"];
  return (
    <>
      <Ring value={value} max={max} label={label} open={open} onToggle={() => setOpen(!open)}>
        <TodayDetail />
      </Ring>
      {open && <div className="popover-scrim" onClick={() => setOpen(false)} />}
    </>
  );
}

/** Tareas de hoy con su progreso, y el total frente al objetivo */
export function TodayDetail() {
  const plan = useDayPlan();
  const { dailyGoalMin } = useSettings();
  if (!plan) return null;
  const goal = dayGoal(plan, dailyGoalMin);
  return (
    <>
      <h3>Today</h3>
      <p><strong>{fmtMin(plan.actualTotal)}</strong> of {fmtMin(goal)} {plan.tasks.length ? "planned" : "(daily goal)"}</p>
      {plan.tasks.map(({ task, minutes }) => (
        <Progress key={task.id} value={minutes} max={task.minutes}
                  label={<><span><BlockIcon block={task.block} /> {task.title}{task.done ? " ✓" : ""}</span><span>{Math.round(minutes)}/{task.minutes}m</span></>} />
      ))}
      {!plan.tasks.length && <p className="small muted">Nothing planned for today.</p>}
      <p className="tiny muted">Puzzles, reviews and cards count by solving time; the rest by the timer or by active time on the screen.</p>
    </>
  );
}

const fmtClock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return `${h ? `${h}:` : ""}${String(m).padStart(h ? 2 : 1, "0")}:${String(s % 60).padStart(2, "0")}`;
};

/** Barra fija sobre las pestañas mientras hay un cronómetro (en marcha o en pausa) */
export function TimerBar() {
  const t = useTimer();
  const task = useLiveQuery(async () => (t?.taskId ? db.tasks.get(t.taskId) : undefined), [t?.taskId]);
  const [splitting, setSplitting] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!t?.runningSince) return;
    const i = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(i);
  }, [t?.runningSince]);
  if (!t) return null;
  // Una clase: al terminar, el tiempo se reparte entre sus bloques
  if (splitting && task) {
    return (
      <div className="timerbar column">
        <SplitLog task={task} minutes={Math.max(1, Math.round(timerMs(t) / 60000))} started={t.started}
                  onDone={(saved) => { setSplitting(false); if (saved) discardTimer(); }} />
      </div>
    );
  }
  const finish = async () => {
    if (task?.split?.length) { await pauseTimer(); setSplitting(true); } else await stopTimer(true);
  };
  return (
    <div className="timerbar">
      <span className="grow"><BlockIcon block={t.block} /> {t.title}</span>
      <strong className={`clock ${t.runningSince ? "running" : ""}`}>{fmtClock(timerMs(t, now))}</strong>
      {t.runningSince
        ? <button className="btn small" onClick={pauseTimer}>Pause</button>
        : <button className="btn small" onClick={resumeTimer}>Resume</button>}
      {t.taskId
        ? <button className="btn small primary" onClick={finish}>Done</button>
        : <button className="btn small primary" onClick={() => stopTimer()}>Stop</button>}
      <button className="btn ghost small" title="Discard" onClick={() => { if (confirm("Discard this time without saving it?")) discardTimer(); }}>✕</button>
    </div>
  );
}

const TIMED = BLOCKS.filter((b) => b.id !== "tactica" && b.id !== "aperturas");

/** Cronómetro libre y minutos a mano, para lo que no es una tarea (una partida del club, un rato con el tablero) */
export function TimerStart() {
  const [block, setBlock] = useState<Block>("partidas");
  const [min, setMin] = useState(30);
  const [day, setDay] = useState(today());
  const [msg, setMsg] = useState<string>();
  return (
    <>
      <div className="chips">
        {TIMED.map((b) => <button key={b.id} className={block === b.id ? "on" : ""} onClick={() => setBlock(b.id)}><BlockIcon block={b.id} /> {b.label}</button>)}
      </div>
      <div className="row">
        <button className="btn primary" onClick={() => startTimer(block, blockLabel(block))}>Start timer</button>
      </div>
      <details className="small">
        <summary className="muted">Add time you didn't time</summary>
        <form className="row" onSubmit={async (e) => {
          e.preventDefault();
          await addManualTime(block, min, day);
          setMsg(`Added ${min} min of ${blockLabel(block).toLowerCase()}`);
        }}>
          <input type="number" min={1} max={600} value={min} onChange={(e) => setMin(+e.target.value)} /> min
          <input type="date" value={day} max={today()} min={addDays(today(), -30)} onChange={(e) => setDay(e.target.value)} />
          <button className="btn">Add</button>
        </form>
        {msg && <p className="small good">{msg}</p>}
      </details>
    </>
  );
}

/** Minutos reales de la semana por bloque frente al objetivo de la fase */
export function WeekBlocks({ start }: { start: string }) {
  const data = useLiveQuery(async () => ({
    targets: weekTargets(await db.phases.toArray(), start),
    actual: await minutesBetween(start, addDays(start, 6)),
  }), [start]);
  if (!data) return null;
  const rows = BLOCKS.filter((b) => (data.targets[b.id] ?? 0) > 0 || (data.actual[b.id] ?? 0) >= 1);
  if (!rows.length) return <p className="small muted">No time logged this week, and no phase is active.</p>;
  return (
    <div className="week-blocks">
      {rows.map((b) => {
        const t = Math.round(data.targets[b.id] ?? 0), a = data.actual[b.id] ?? 0;
        return <Progress key={b.id} value={a} max={t || a}
                         label={<><span><BlockIcon block={b.id} /> {b.label}</span><span>{fmtMin(a)}{t ? ` / ${fmtMin(t)}` : ""}</span></>} />;
      })}
    </div>
  );
}

const SVG_ICONS: Partial<Record<Block, string>> = {
  analisis: "M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13M15.3 15.3L20 20",
  lectura: "M12 6.5C8.5 4.6 5.5 4.4 3 5.5v13c2.5-1.1 5.5-.9 9 1M12 6.5c3.5-1.9 6.5-2.1 9-1v13c-2.5-1.1-5.5-.9-9 1M12 6.5v13",
};

/** Icono del bloque, de un solo color como el texto */
export function BlockIcon({ block }: { block: Block }) {
  const path = SVG_ICONS[block];
  if (path) return <svg className="block-icon" viewBox="0 0 24 24" aria-hidden><path d={path} /></svg>;
  return <span aria-hidden>{BLOCKS.find((b) => b.id === block)?.icon}</span>;
}
