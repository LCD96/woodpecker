// Fases del plan: fechas, minutos y sesiones por bloque, conceptos de cada semana y notas. Todo editable.

import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Card } from "../components/charts";
import { BlockIcon } from "../components/PlanParts";
import { db, type Phase } from "../lib/db";
import { BLOCKS, addDays, fmtDay, nextPhaseId, phaseOn, today } from "../lib/plan";
import { fmtMin } from "../lib/time";

export function Phases() {
  const phases = useLiveQuery(() => db.phases.orderBy("start").toArray(), []);
  const [editing, setEditing] = useState<string>();
  if (!phases) return <p className="muted center">Loading…</p>;
  const active = phaseOn(phases, today());

  const add = async () => {
    const last = phases.at(-1);
    const start = last?.end ? addDays(last.end, 2) : today();
    const id = await nextPhaseId();
    await db.phases.add({ id, name: "New phase", start, blocks: last?.blocks ?? [] });
    setEditing(id);
  };

  return (
    <>
      {phases.map((p) => editing === p.id
        ? <PhaseForm key={p.id} phase={p} onDone={() => setEditing(undefined)} />
        : (
          <Card key={p.id} title={<>{p.name}{p === active && <span className="pill">Now</span>}</>}
                right={<button className="btn small" onClick={() => setEditing(p.id)}>Edit</button>}>
            <p className="small muted">{fmtDay(p.start)} → {p.end ? fmtDay(p.end) : "open-ended"}{p.reviewDate ? ` · review ${fmtDay(p.reviewDate)}` : ""}</p>
            <p className="small">{p.blocks.filter((b) => b.minutesPerWeek).map((b) =>
              `${BLOCKS.find((x) => x.id === b.block)?.label} ${fmtMin(b.minutesPerWeek)}`).join(" · ") || "No blocks yet"}</p>
            {p.concepts?.length ? <p className="small muted">Concepts: {p.concepts.filter(Boolean).join(" · ")}</p> : null}
            {p.notes && <p className="small note">{p.notes}</p>}
          </Card>
        ))}
      <button className="btn" onClick={add}>Add phase</button>
      <p className="small muted">The weekly plan uses the phase active on each day. Changes apply when the week is regenerated.</p>
    </>
  );
}

function PhaseForm({ phase, onDone }: { phase: Phase; onDone: () => void }) {
  const [p, setP] = useState(phase);
  const [concepts, setConcepts] = useState((phase.concepts ?? []).join("\n"));
  const minutes = (id: string) => p.blocks.find((b) => b.block === id);
  const setBlock = (id: (typeof BLOCKS)[number]["id"], patch: { minutesPerWeek?: number; sessions?: number }) => {
    const cur = minutes(id) ?? { block: id, minutesPerWeek: 0 };
    const next = { ...cur, ...patch };
    setP({ ...p, blocks: [...p.blocks.filter((b) => b.block !== id), next].filter((b) => b.minutesPerWeek > 0) });
  };

  const save = async () => {
    // Una línea por semana: las vacías se quedan para no mover las siguientes
    const cs = concepts.split("\n").map((c) => c.trim());
    while (cs.length && !cs.at(-1)) cs.pop();
    // Orden fijo de bloques para que la lista se lea igual en todas las fases
    const blocks = BLOCKS.flatMap((b) => p.blocks.filter((x) => x.block === b.id));
    await db.phases.put({ ...p, blocks, concepts: cs.length ? cs : undefined, end: p.end || undefined, reviewDate: p.reviewDate || undefined });
    onDone();
  };

  return (
    <Card title="Edit phase">
      <input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} aria-label="Name" />
      <div className="phase-dates">
        <label>Start <input type="date" value={p.start} onChange={(e) => setP({ ...p, start: e.target.value })} /></label>
        <label>End <input type="date" value={p.end ?? ""} onChange={(e) => setP({ ...p, end: e.target.value })} /></label>
        <label>Review <input type="date" value={p.reviewDate ?? ""} onChange={(e) => setP({ ...p, reviewDate: e.target.value })} /></label>
      </div>
      <table className="phase-blocks">
        <thead><tr><th>Block</th><th>Min/week</th><th>Sessions</th></tr></thead>
        <tbody>
          {BLOCKS.map((b) => (
            <tr key={b.id}>
              <td><BlockIcon block={b.id} /> {b.label}</td>
              <td><input type="number" min={0} max={1200} step={15} value={minutes(b.id)?.minutesPerWeek ?? 0}
                         onChange={(e) => setBlock(b.id, { minutesPerWeek: +e.target.value })} /></td>
              <td><input type="number" min={0} max={14} placeholder="auto" value={minutes(b.id)?.sessions ?? ""}
                         disabled={!minutes(b.id)}
                         onChange={(e) => setBlock(b.id, { sessions: e.target.value === "" ? undefined : +e.target.value })} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="tiny muted">Tactics with a Woodpecker cycle in progress get one task a day with the cycle's quota instead.</p>
      <label className="small">Concepts, one per week
        <textarea rows={4} value={concepts} onChange={(e) => setConcepts(e.target.value)} />
      </label>
      <label className="small">Notes
        <textarea rows={2} value={p.notes ?? ""} onChange={(e) => setP({ ...p, notes: e.target.value || undefined })} />
      </label>
      <div className="row between">
        <div className="row">
          <button className="btn primary" disabled={!p.name.trim() || !p.start || (!!p.end && p.end < p.start)} onClick={save}>Save</button>
          <button className="btn ghost" onClick={onDone}>Cancel</button>
        </div>
        <button className="btn ghost small" onClick={async () => { if (confirm(`Delete "${phase.name}"?`)) { await db.phases.delete(phase.id); onDone(); } }}>Delete</button>
      </div>
    </Card>
  );
}
