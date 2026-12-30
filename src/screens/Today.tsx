// Pantalla de inicio: la fase en curso, las tareas de hoy con un botón para empezar cada una,
// el objetivo diario y el progreso de la semana por bloque.
// Al abrirla crea las fases iniciales, arrastra las pendientes y genera la semana si aún no tiene tareas.
// Avisos: tareas atrasadas, copia de seguridad antes de una revisión y el día de la revisión.

import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Card, Progress } from "../components/charts";
import { BlockIcon, TaskRow, TimerStart, WeekBlocks } from "../components/PlanParts";
import { db, type Phase, type Task } from "../lib/db";
import { currentCycle, ritmo } from "../lib/cycles";
import type { Go } from "../lib/nav";
import {
  addDays, blockLabel, conceptBlockOf, ensurePhases, fmtDay, parseDay, phaseOn, phaseWeek, phaseWeeks, themeOn, today, weekStart,
} from "../lib/plan";
import { MAX_ANALYSIS_MOVES, ensureWeek, lateTasks, rollover, weekContent } from "../lib/planner";
import { repertoireSummaries } from "../lib/openings/repertoire";
import { useSettings } from "../lib/settings";
import { pendingReviews, todayBreakdown } from "../lib/stats";
import { dayGoal, planStreak, useDayPlan } from "../lib/progress";
import { fmtMin } from "../lib/time";
import { useSync } from "../lib/sync";
import { useTimer } from "../lib/time";
import { ensureConcept, isReview } from "../lib/concepts";

const greeting = () => {
  const h = new Date().getHours();
  return h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 19 ? "Good afternoon" : "Good evening";
};

const daysBetween = (a: string, b: string) => Math.round((+parseDay(b) - +parseDay(a)) / 86400000);

export function Today({ go }: { go: Go }) {
  const { dailyGoalMin, newCardsPerDay } = useSettings();
  const sync = useSync();
  const timer = useTimer();
  const day = today();
  const plan = useDayPlan(day);

  // Con sesión pero sin la primera descarga, esperar: lo que se cree ahora chocaría con lo de la nube
  useEffect(() => {
    if (sync.waitingFirstSync) return;
    // Primero lo pendiente de días pasados: un lunes, lo que quedó de la semana anterior ocupa su sitio en esta
    (async () => { await ensurePhases(); await rollover(); await ensureWeek(); })()
      .catch((e) => console.warn("Planner", e));
  }, [sync.waitingFirstSync]);

  const data = useLiveQuery(async () => {
    const [phases, tasks, attempts, reviews, logs, mistakes, cycle, late] = await Promise.all([
      db.phases.orderBy("start").toArray(), db.tasks.where("date").equals(day).toArray(),
      db.attempts.toArray(), db.reviews.toArray(), db.timeLogs.toArray(), db.gameMistakes.toArray(), currentCycle(), lateTasks(),
    ]);
    const reps = await repertoireSummaries(newCardsPerDay);
    const phase = phaseOn(phases, day);
    return {
      phases, phase, late,
      content: phase ? await weekContent(phase, day) : undefined,
      tasks: tasks.sort((a, b) => Number(a.done) - Number(b.done)),
      today: todayBreakdown(attempts, reviews, logs),
      streak: await planStreak(),
      pending: pendingReviews(attempts, reviews, mistakes),
      pace: cycle && !cycle.end ? await ritmo(cycle) : undefined,
      cards: reps.reduce((n, r) => n + r.due + r.fresh, 0),
    };
  }, [day, dailyGoalMin, newCardsPerDay]);

  if (!data || !plan) return <p className="muted center">Loading…</p>;
  const { phases, phase, content, late, tasks, today: t, streak, pending, pace, cards } = data;
  const progress = new Map(plan.tasks.map((x) => [x.task.id, x.minutes]));
  const goal = dayGoal(plan, dailyGoalMin);
  const next = phases.find((p) => p.start > day);
  const weeks = phase && phaseWeeks(phase);
  const theme = phase && themeOn(phase, day);
  const toReview = pending.puzzles + pending.games;

  const hint = (refType?: string) =>
    refType === "woodpecker" ? (pace ? `${t.puzzlesCount} solved today · ~${pace.porDia}/day` : `${t.puzzlesCount} solved today`)
    : refType === "cards" || refType === "opening" ? (cards ? `${cards} due` : <span className="good">all caught up</span>)
    : undefined;

  const openConcept = async (name: string) => go({ concept: (await ensureConcept(name, phase ? conceptBlockOf(phase) : "estrategia")).id });

  return (
    <div className="screen home">
      <header className="home-hero">
        <div>
          <h1>{greeting()}</h1>
          <p className="muted small">{new Date().toLocaleDateString("en-US", { weekday: "long", day: "numeric", month: "long" })}</p>
        </div>
        {streak > 0 && <span className="streak" title="Days in a row doing what was planned (rest days don't break it)">🔥 {streak} day{streak > 1 ? "s" : ""}</span>}
      </header>

      <ReviewReminders phases={phases} day={day} go={go} />

      <Card title={phase ? <>Phase · {phase.name}</> : "Training plan"}
            right={<button className="btn ghost small" onClick={() => go("phases")}>Edit</button>}>
        {phase ? <>
          <p className="small">Week <strong>{phaseWeek(phase, day) + 1}</strong>{weeks ? ` of ${weeks}` : ""}
            {phase.end ? <> · until {fmtDay(phase.end)}</> : null}</p>
          {theme && <p className="small">Master of the month: <strong>{theme.name}</strong>{theme.focus ? <span className="muted"> · {theme.focus}</span> : null}</p>}
          {content && content.concepts.length > 0 && (
            <p className="small">Concept{content.concepts.length > 1 ? "s" : ""} of the week: {content.concepts.map((c, i) => (
              <span key={c}>{i > 0 && " · "}{isReview(c)
                ? <strong>Review</strong>
                : <button className="link" onClick={() => openConcept(c)}><strong>{c}</strong></button>}</span>
            ))}
              {content.late > 0 && <span className="warn"> · {content.late} week{content.late > 1 ? "s" : ""} behind</span>}</p>
          )}
          {content?.notes.map((n) => (
            <p key={n.block} className="small"><BlockIcon block={n.block} /> {blockLabel(n.block)}: {n.note}
              {n.late > 0 && <span className="warn"> · {n.late} week{n.late > 1 ? "s" : ""} behind</span>}</p>
          ))}
          {phase.reviewDate && phase.reviewDate >= day && <p className="small muted">Review day: {fmtDay(phase.reviewDate)}</p>}
        </> : next
          ? <p className="small muted">Next phase, <strong>{next.name}</strong>, starts on {fmtDay(next.start)}.</p>
          : <p className="small muted">No phase planned. Add one to get a weekly plan.</p>}
      </Card>

      {late.length > 0 && <LateTasks tasks={late} day={day} go={go} />}

      <Card title="Today" right={<button className="btn ghost small" onClick={() => go("week")}>Week plan →</button>}>
        {tasks.length ? (
          <ul className="list tasks">
            {tasks.map((task) => <TaskRow key={task.id} task={task} go={go} hint={hint(task.refType)} progress={progress.get(task.id) ?? 0} />)}
          </ul>
        ) : <p className="small muted">Nothing planned for today. Add a task from the week plan, or time something below.</p>}
        <Progress value={plan.actualTotal} max={goal}
                  label={<><span>{fmtMin(plan.actualTotal)} of {fmtMin(goal)} {tasks.length ? "planned" : "(daily goal)"}</span>
                    <span>{plan.actualTotal >= goal - 0.5 ? <span className="good">Done for today ✓</span> : `${fmtMin(Math.ceil(goal - plan.actualTotal))} to go`}</span></>} />
      </Card>

      {!timer && <Card title="Timer"><TimerStart /></Card>}

      <Card title="This week" right={<button className="btn ghost small" onClick={() => go("week")}>Details →</button>}>
        <WeekBlocks start={weekStart(day)} />
      </Card>

      {toReview > 0 && (
        <p className="small center"><strong>{pending.puzzles}</strong> missed puzzle{pending.puzzles === 1 ? "" : "s"}
          {pending.games ? <> · <strong>{pending.games}</strong> game mistake{pending.games === 1 ? "" : "s"}</> : null} to review ·{" "}
          <button className="link" onClick={() => go("review")}>Review</button></p>
      )}
      {sync.enabled && !sync.user && (
        <p className="small muted center">Your progress is only on this device. <button className="link" onClick={() => go("data")}>Sign in to sync it</button></p>
      )}
    </div>
  );
}

/** Lo que no se ha podido pasar a otro día: análisis que ya agotó sus dos días, o sin más días de entrenamiento esta semana */
function LateTasks({ tasks, day, go }: { tasks: Task[]; day: string; go: Go }) {
  return (
    <Card title={<span className="warn">Behind</span>}>
      <ul className="list tasks">
        {tasks.map((task) => {
          const n = daysBetween(task.from ?? task.date, day);
          const why = task.block === "analisis" && (task.moved ?? 0) >= MAX_ANALYSIS_MOVES
            ? `${n} days late: analyse it while you still remember the game`
            : "no training day left this week: it moves to Monday";
          return (
            <TaskRow key={task.id} task={task} go={go} hint={<span className="warn">{why}</span>}>
              <div className="row task-actions">
                <button className="btn ghost small" onClick={() => db.tasks.update(task.id, { date: day })}>Do today</button>
                <button className="btn ghost small" onClick={() => { if (confirm(`Drop "${task.title}"?`)) db.tasks.delete(task.id); }}>Drop</button>
              </div>
            </TaskRow>
          );
        })}
      </ul>
    </Card>
  );
}

/**
 * Antes de una revisión, exportar una copia; el día de la revisión, el panel. En una fase sin final,
 * tras la revisión pide la fecha de la siguiente.
 */
function ReviewReminders({ phases, day, go }: { phases: Phase[]; day: string; go: Go }) {
  const [nextDate, setNextDate] = useState(() => addDays(day, 91));
  const soon = phases.find((p) => p.reviewDate && p.reviewDate > day && daysBetween(day, p.reviewDate) <= 2);
  const due = phases.find((p) => p.reviewDate === day);
  // Fase sin final con la revisión ya pasada: hay que fijar la siguiente
  const open = phases.find((p) => !p.end && p.start <= day && p.reviewDate && p.reviewDate < day);
  if (!soon && !due && !open) return null;
  return (
    <>
      {soon && (
        <Card title="Review coming up">
          <p className="small">{soon.name} review on {fmtDay(soon.reviewDate!)}. Export a backup before it.</p>
          <button className="btn small" onClick={() => go("data")}>Export a backup</button>
        </Card>
      )}
      {due && (
        <Card title={`Review day · ${due.name}`}>
          <p className="small">Compare this phase with the one before: games, mistakes, puzzles and time per block.</p>
          <div className="row">
            <button className="btn small primary" onClick={() => go("phaseReview")}>Open the review</button>
            <button className="btn ghost small" onClick={() => go("data")}>Export a backup</button>
          </div>
        </Card>
      )}
      {open && (
        <Card title={`${open.name} · next review`}>
          <p className="small">The review of {fmtDay(open.reviewDate!)} has passed. When is the next one?</p>
          <div className="row">
            <input type="date" value={nextDate} min={addDays(day, 1)} onChange={(e) => setNextDate(e.target.value)} />
            <button className="btn small primary" disabled={!nextDate || nextDate <= day} onClick={() => db.phases.update(open.id, { reviewDate: nextDate })}>Set</button>
            <button className="btn ghost small" onClick={() => go("phaseReview")}>Open the review</button>
          </div>
        </Card>
      )}
    </>
  );
}
