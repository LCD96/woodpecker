// Semana: tareas por día (mover de día, añadir, borrar, regenerar) y minutos reales por día y bloque.

import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { BarChart, Card } from "../components/charts";
import { TaskRow, WeekBlocks } from "../components/PlanParts";
import { db, type Block } from "../lib/db";
import type { Go } from "../lib/nav";
import { BLOCKS, WEEKDAYS, addDays, fmtDay, today, weekDays, weekStart, weekday } from "../lib/plan";
import { MAX_TASKS_PER_DAY, addTask, generateWeek } from "../lib/planner";
import { useSettings } from "../lib/settings";
import { fmtMin, minutesByDay, sumMinutes } from "../lib/time";

export function Week({ go }: { go: Go }) {
  const [start, setStart] = useState(() => weekStart(today()));
  const { planDays, maxMinutesPerDay } = useSettings();
  const days = weekDays(start);
  const [msg, setMsg] = useState<string>();
  const data = useLiveQuery(async () => ({
    tasks: await db.tasks.where("date").between(start, days[6], true, true).toArray(),
    minutes: await minutesByDay(start, days[6]),
  }), [start]);

  const regenerate = async () => {
    if (!confirm("Rebuild this week's automatic tasks from today on? Done tasks and the ones you added stay.")) return;
    const r = await generateWeek(start);
    setMsg(r.unplaced.length ? `Didn't fit (max ${MAX_TASKS_PER_DAY} tasks and ${maxMinutesPerDay} min a day): ${r.unplaced.join(", ")}.` : undefined);
  };

  if (!data) return <p className="muted center">Loading…</p>;
  const past = days[6] < today();

  return (
    <>
      <div className="row between week-nav">
        <button className="btn ghost" onClick={() => setStart(addDays(start, -7))}>‹</button>
        <strong>{fmtDay(days[0], { day: "numeric", month: "short" })} – {fmtDay(days[6], { day: "numeric", month: "short" })}</strong>
        <button className="btn ghost" onClick={() => setStart(addDays(start, 7))}>›</button>
      </div>

      {days.map((d) => {
        const ts = data.tasks.filter((t) => t.date === d).sort((a, b) => Number(a.done) - Number(b.done));
        const off = !planDays.includes(weekday(d));
        const planned = ts.reduce((s, t) => s + t.minutes, 0);
        return (
          <Card key={d} title={<span className={d === today() ? "accent" : off ? "muted" : ""}>{fmtDay(d, { weekday: "long", day: "numeric", month: "short" })}</span>}
                right={<span className="small muted">{off ? "rest day · " : ""}{planned ? `${planned} min planned` : ""}</span>}>
            {ts.length > 0 && (
              <ul className="list tasks">
                {ts.map((t) => (
                  <TaskRow key={t.id} task={t} go={go}>
                    {!t.done && (
                      <div className="row task-actions">
                        <select value={t.date} aria-label="Move to day" onChange={(e) => db.tasks.update(t.id, { date: e.target.value })}>
                          {[...days, addDays(days[6], 1)].map((x) => <option key={x} value={x}>{x === addDays(days[6], 1) ? "Next week" : fmtDay(x)}</option>)}
                        </select>
                        <button className="btn ghost small" onClick={() => db.tasks.delete(t.id)}>Delete</button>
                      </div>
                    )}
                  </TaskRow>
                ))}
              </ul>
            )}
          </Card>
        );
      })}

      {!past && (
        <Card title="Add a task">
          <AddTask key={start} days={days.filter((d) => d >= today())} />
          <div className="row between">
            <button className="btn" onClick={regenerate}>Regenerate week</button>
            <span className="small muted">Keeps done tasks and yours</span>
          </div>
          {msg && <p className="callout warn">{msg}</p>}
        </Card>
      )}

      <Card title="Time this week">
        <BarChart data={days.map((d, i) => {
          const m = sumMinutes(data.minutes.get(d) ?? {});
          return { label: WEEKDAYS[i], value: m, display: fmtMin(m) };
        })} goal={maxMinutesPerDay} goalLabel={`max ${maxMinutesPerDay} min/day`} />
        <WeekBlocks start={start} />
      </Card>
    </>
  );
}

function AddTask({ days }: { days: string[] }) {
  const [block, setBlock] = useState<Block>("estrategia");
  const [title, setTitle] = useState("");
  const [minutes, setMinutes] = useState(30);
  const [date, setDate] = useState(days[0]);
  return (
    <form className="add-task" onSubmit={async (e) => {
      e.preventDefault();
      await addTask({ date: date ?? days[0], block, title: title.trim() || BLOCKS.find((b) => b.id === block)!.label, minutes });
      setTitle("");
    }}>
      <input placeholder="What (e.g. Club game vs Juan)" value={title} onChange={(e) => setTitle(e.target.value)} />
      <div className="row">
        <select value={block} onChange={(e) => setBlock(e.target.value as Block)}>
          {BLOCKS.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
        </select>
        <select value={date} onChange={(e) => setDate(e.target.value)}>
          {days.map((d) => <option key={d} value={d}>{fmtDay(d)}</option>)}
        </select>
        <input type="number" min={5} max={300} step={5} value={minutes} onChange={(e) => setMinutes(+e.target.value)} /> min
        <button className="btn primary">Add</button>
      </div>
    </form>
  );
}
