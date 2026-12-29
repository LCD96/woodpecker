// Pantalla de inicio: la fase en curso, las tareas de hoy con un botón para empezar cada una,
// el objetivo diario y el progreso de la semana por bloque.
// Al abrirla crea las fases iniciales, genera la semana si aún no tiene tareas y arrastra las pendientes.

import { useEffect } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Card, Progress } from "../components/charts";
import { TaskRow, TimerStart, WeekBlocks } from "../components/PlanParts";
import { db } from "../lib/db";
import { currentCycle, ritmo } from "../lib/cycles";
import type { Go } from "../lib/nav";
import { conceptOn, ensurePhases, fmtDay, phaseOn, phaseWeek, phaseWeeks, today, weekStart } from "../lib/plan";
import { ensureWeek, rollover } from "../lib/planner";
import { repertoireSummaries } from "../lib/openings/repertoire";
import { useSettings } from "../lib/settings";
import { pendingReviews, todayBreakdown } from "../lib/stats";
import { dayGoal, planStreak, useDayPlan } from "../lib/progress";
import { fmtMin } from "../lib/time";
import { useSync } from "../lib/sync";
import { useTimer } from "../lib/time";
import { WOODPECKER2 } from "../lib/puzzleBank";
import { ensureConcept, isReview } from "../lib/concepts";

const greeting = () => {
  const h = new Date().getHours();
  return h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 19 ? "Good afternoon" : "Good evening";
};

export function Today({ go }: { go: Go }) {
  const { dailyGoalMin, newCardsPerDay } = useSettings();
  const sync = useSync();
  const timer = useTimer();
  const day = today();
  const plan = useDayPlan(day);

  // Con sesión pero sin la primera descarga, esperar: lo que se cree ahora chocaría con lo de la nube
  useEffect(() => {
    if (sync.waitingFirstSync) return;
    (async () => { await ensurePhases(); await ensureWeek(); await rollover(); })()
      .catch((e) => console.warn("Planner", e));
  }, [sync.waitingFirstSync]);

  const data = useLiveQuery(async () => {
    const [phases, tasks, attempts, reviews, logs, mistakes, cycle] = await Promise.all([
      db.phases.orderBy("start").toArray(), db.tasks.where("date").equals(day).toArray(),
      db.attempts.toArray(), db.reviews.toArray(), db.timeLogs.toArray(), db.gameMistakes.toArray(), currentCycle(),
    ]);
    const reps = await repertoireSummaries(newCardsPerDay);
    return {
      phases, tasks: tasks.sort((a, b) => Number(a.done) - Number(b.done)),
      today: todayBreakdown(attempts, reviews, logs),
      streak: await planStreak(),
      pending: pendingReviews(attempts, reviews, mistakes),
      pace: cycle && !cycle.end ? await ritmo(cycle) : undefined,
      cards: reps.reduce((n, r) => n + r.due + r.fresh, 0),
    };
  }, [day, dailyGoalMin, newCardsPerDay]);

  if (!data || !plan) return <p className="muted center">Loading…</p>;
  const { phases, tasks, today: t, streak, pending, pace, cards } = data;
  const progress = new Map(plan.tasks.map((x) => [x.task.id, x.minutes]));
  const goal = dayGoal(plan, dailyGoalMin);
  const phase = phaseOn(phases, day);
  const next = phases.find((p) => p.start > day);
  const concept = phase && conceptOn(phase, day);
  const weeks = phase && phaseWeeks(phase);
  const toReview = pending.puzzles + pending.games;

  const hint = (refType?: string) =>
    refType === "woodpecker" ? (pace ? `${t.puzzlesCount} solved today · ~${pace.porDia}/day` : `${t.puzzlesCount} solved today`)
    : refType === "cards" ? (cards ? `${cards} due` : <span className="good">all caught up</span>)
    // Calentamiento antes de jugar: el planificador podrá proponerlo como tarea propia
    : refType === "game" && WOODPECKER2 ? <button className="link" onClick={(e) => { e.stopPropagation(); go({ library: "warmup" }); }}>warm up first</button>
    : undefined;

  return (
    <div className="screen home">
      <header className="home-hero">
        <div>
          <h1>{greeting()}</h1>
          <p className="muted small">{new Date().toLocaleDateString("en-US", { weekday: "long", day: "numeric", month: "long" })}</p>
        </div>
        {streak > 0 && <span className="streak" title="Days in a row doing what was planned (rest days don't break it)">🔥 {streak} day{streak > 1 ? "s" : ""}</span>}
      </header>

      <Card title={phase ? <>Phase · {phase.name}</> : "Training plan"}
            right={<button className="btn ghost small" onClick={() => go("phases")}>Edit</button>}>
        {phase ? <>
          <p className="small">Week <strong>{phaseWeek(phase, day) + 1}</strong>{weeks ? ` of ${weeks}` : ""}
            {phase.end ? <> · until {fmtDay(phase.end)}</> : null}</p>
          {concept && <p className="small">Concept of the week: {isReview(concept)
            ? <strong>Review</strong>
            : <button className="link" onClick={async () => go({ concept: (await ensureConcept(concept, "estrategia")).id })}><strong>{concept}</strong></button>}</p>}
          {phase.reviewDate && <p className="small muted">Review day: {fmtDay(phase.reviewDate)}</p>}
        </> : next
          ? <p className="small muted">Next phase, <strong>{next.name}</strong>, starts on {fmtDay(next.start)}.</p>
          : <p className="small muted">No phase planned. Add one to get a weekly plan.</p>}
      </Card>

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
