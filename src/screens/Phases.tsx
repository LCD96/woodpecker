// Fases del plan: fechas, minutos y sesiones por bloque, de dónde salen las sesiones (concepto, libros, maestro del mes)
// y qué toca cada semana, conceptos y notas. Todo editable.

import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Card } from "../components/charts";
import { BlockIcon } from "../components/PlanParts";
import { db, type Block, type Book, type Phase, type PhaseBlock, type PhaseSource, type PhaseTheme } from "../lib/db";
import { BLOCKS, addDays, blockLabel, conceptBlockOf, fmtDay, nextPhaseId, phaseOn, today } from "../lib/plan";
import { namesOf } from "../lib/concepts";
import { shortTitle } from "../lib/books";
import { fmtMin } from "../lib/time";

const KINDS: { id: PhaseSource["kind"]; label: string }[] = [
  { id: "concept", label: "Concept of the week" }, { id: "book", label: "Book" }, { id: "theme", label: "Master of the month" },
];

/** Una línea por semana; las vacías se quedan para no mover las siguientes */
const toLines = (xs?: string[]) => (xs ?? []).join("\n");
const fromLines = (s: string) => {
  const xs = s.split("\n").map((x) => x.trim());
  while (xs.length && !xs.at(-1)) xs.pop();
  return xs.length ? xs : undefined;
};

const sourceLabel = (s: PhaseSource, books: Book[]) =>
  s.kind === "book" ? shortTitle(books.find((b) => b.id === s.bookId) ?? { title: "Book" }) : KINDS.find((k) => k.id === s.kind)!.label;

export function Phases() {
  const phases = useLiveQuery(() => db.phases.orderBy("start").toArray(), []);
  const books = useLiveQuery(() => db.books.orderBy("id").toArray(), [], []);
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
        ? <PhaseForm key={p.id} phase={p} books={books} onDone={() => setEditing(undefined)} />
        : (
          <Card key={p.id} title={<>{p.name}{p === active && <span className="pill">Now</span>}</>}
                right={<button className="btn small" onClick={() => setEditing(p.id)}>Edit</button>}>
            <p className="small muted">{fmtDay(p.start)} → {p.end ? fmtDay(p.end) : "open-ended"}{p.reviewDate ? ` · review ${fmtDay(p.reviewDate)}` : ""}</p>
            <p className="small">{p.blocks.filter((b) => b.minutesPerWeek).map((b) =>
              `${blockLabel(b.block)} ${fmtMin(b.minutesPerWeek)}${b.sessions ? `/${b.sessions}` : ""}${b.sources?.length ? ` (${b.sources.map((s) => sourceLabel(s, books)).join(" + ")})` : ""}`).join(" · ") || "No blocks yet"}</p>
            {p.concepts?.length ? <p className="small muted">{blockLabel(conceptBlockOf(p))} concepts: {p.concepts.map((x) => namesOf(x).join(" + ")).filter(Boolean).join(" · ")}</p> : null}
            {p.themes?.length ? <p className="small muted">Themes: {p.themes.map((t) => t.name).join(" · ")}</p> : null}
            {p.notes && <p className="small note">{p.notes}</p>}
          </Card>
        ))}
      <button className="btn" onClick={add}>Add phase</button>
      <p className="small muted">The weekly plan uses the phase active on each day. Changes apply when the week is regenerated.</p>
    </>
  );
}

function PhaseForm({ phase, books, onDone }: { phase: Phase; books: Book[]; onDone: () => void }) {
  const [p, setP] = useState(phase);
  // Una semana por línea; dos conceptos de la misma semana, separados con " + "
  const [concepts, setConcepts] = useState((phase.concepts ?? []).map((x) => namesOf(x).join(" + ")).join("\n"));
  const [open, setOpen] = useState<Block>();
  const blockOf = (id: Block) => p.blocks.find((b) => b.block === id);
  const setBlock = (id: Block, patch: Partial<PhaseBlock>) => {
    const next = { ...(blockOf(id) ?? { block: id, minutesPerWeek: 0 }), ...patch };
    setP({ ...p, blocks: [...p.blocks.filter((b) => b.block !== id), next].filter((b) => b.minutesPerWeek > 0) });
  };
  const setThemes = (themes: PhaseTheme[]) => setP({ ...p, themes: themes.length ? themes : undefined });

  const save = async () => {
    const cs = concepts.split("\n").map((line) => {
      const ns = line.split("+").map((x) => x.trim()).filter(Boolean);
      return ns.length > 1 ? ns : ns[0] ?? "";
    });
    while (cs.length && !namesOf(cs.at(-1)).length) cs.pop();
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
        <thead><tr><th>Block</th><th>Min/week</th><th>Sessions</th><th /></tr></thead>
        <tbody>
          {BLOCKS.map((b) => {
            const pb = blockOf(b.id);
            return (
              <tr key={b.id}>
                <td><BlockIcon block={b.id} /> {b.label}</td>
                <td><input type="number" min={0} max={1200} step={15} value={pb?.minutesPerWeek ?? 0}
                           onChange={(e) => setBlock(b.id, { minutesPerWeek: +e.target.value })} /></td>
                <td><input type="number" min={0} max={14} placeholder="auto" value={pb?.sessions ?? ""} disabled={!pb}
                           onChange={(e) => setBlock(b.id, { sessions: e.target.value === "" ? undefined : +e.target.value })} /></td>
                <td><button className={`btn ghost small ${open === b.id ? "on" : ""}`} disabled={!pb} aria-label={`${b.label}: sources and weekly notes`}
                            onClick={() => setOpen(open === b.id ? undefined : b.id)}>{pb?.sources?.length || pb?.notes?.length ? "●" : "⋯"}</button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {open && blockOf(open) && <BlockDetail key={open} pb={blockOf(open)!} books={books} onChange={(patch) => setBlock(open, patch)} />}
      <p className="tiny muted">⋯ sets where a block's sessions come from and what each week covers. Tactics with a Woodpecker cycle in progress
        get one task a day with the cycle's quota instead.</p>

      <label className="small">Concepts go to
        <select value={conceptBlockOf(p)} onChange={(e) => setP({ ...p, conceptBlock: e.target.value as Block })}>
          {BLOCKS.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
        </select>
      </label>
      <label className="small">Concepts, one week per line (Monday to Sunday; week 1 contains the start). Two in the same week: "Opposition + Rule of the square"
        <textarea rows={5} value={concepts} onChange={(e) => setConcepts(e.target.value)} />
      </label>

      <Themes themes={p.themes ?? []} books={books} start={p.start} onChange={setThemes} />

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

/** Fuentes con su peso y notas por semana de un bloque */
function BlockDetail({ pb, books, onChange }: { pb: PhaseBlock; books: Book[]; onChange: (patch: Partial<PhaseBlock>) => void }) {
  const sources = pb.sources ?? [];
  const set = (xs: PhaseSource[]) => onChange({ sources: xs.length ? xs : undefined });
  const edit = (i: number, patch: Partial<PhaseSource>) => set(sources.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const total = sources.reduce((s, x) => s + x.weight, 0) || 1;
  return (
    <div className="panel block-detail">
      <p className="small"><BlockIcon block={pb.block} /> <strong>{blockLabel(pb.block)}</strong>: sessions come from</p>
      {sources.map((s, i) => (
        <div key={i} className="source-row">
          <div className="row">
            <select value={s.kind} aria-label="Source" onChange={(e) => edit(i, { kind: e.target.value as PhaseSource["kind"], bookId: undefined })}>
              {KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
            </select>
            {s.kind === "book" && (
              <select className="grow" value={s.bookId ?? ""} aria-label="Book" onChange={(e) => edit(i, { bookId: e.target.value || undefined })}>
                <option value="">Choose a book…</option>
                {books.map((b) => <option key={b.id} value={b.id}>{shortTitle(b)}{b.status === "terminado" ? " (finished)" : ""}</option>)}
              </select>
            )}
            <label className="small">Weight <input type="number" min={0} max={10} value={s.weight} onChange={(e) => edit(i, { weight: Math.max(0, +e.target.value) })} /></label>
            <span className="tiny muted">{Math.round((s.weight / total) * 100)}%</span>
            <button className="btn ghost small" aria-label="Remove" onClick={() => set(sources.filter((_, j) => j !== i))}>✕</button>
          </div>
          {s.kind === "book" && (
            <label className="tiny muted">What to cover each week, one line per week (e.g. "Games 1–2")
              <textarea rows={3} defaultValue={toLines(s.notes)} onBlur={(e) => edit(i, { notes: fromLines(e.target.value) })} />
            </label>
          )}
        </div>
      ))}
      <button className="btn small" onClick={() => set([...sources, { kind: sources.some((s) => s.kind === "concept") ? "book" : "concept", weight: 1 }])}>Add source</button>
      <p className="tiny muted">Sessions are split by weight and evened out over the weeks. A finished book gives its share to the others.
        Without sources, the concepts block gets concept sessions and the rest generic ones.</p>
      {!sources.length && (
        <label className="tiny muted">Weekly notes, one line per week (openings: the first session of the week is this, the rest are cards; "Card review only" for none)
          <textarea rows={4} defaultValue={toLines(pb.notes)} onBlur={(e) => onChange({ notes: fromLines(e.target.value) })} />
        </label>
      )}
    </div>
  );
}

/** Temas por fechas (un maestro al mes) para las fuentes "Master of the month" */
function Themes({ themes, books, start, onChange }: { themes: PhaseTheme[]; books: Book[]; start: string; onChange: (t: PhaseTheme[]) => void }) {
  const edit = (i: number, patch: Partial<PhaseTheme>) => onChange(themes.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  const last = themes.at(-1);
  return (
    <div className="small">
      <p>Themes by date (for "Master of the month")</p>
      {themes.map((t, i) => (
        <div key={i} className="panel theme-row">
          <div className="row">
            <input className="grow" value={t.name} placeholder="Name" aria-label="Name" onChange={(e) => edit(i, { name: e.target.value })} />
            <button className="btn ghost small" aria-label="Remove" onClick={() => onChange(themes.filter((_, j) => j !== i))}>✕</button>
          </div>
          <div className="phase-dates">
            <label>From <input type="date" value={t.start} onChange={(e) => edit(i, { start: e.target.value })} /></label>
            <label>To <input type="date" value={t.end ?? ""} onChange={(e) => edit(i, { end: e.target.value || undefined })} /></label>
          </div>
          <input value={t.focus ?? ""} placeholder="Focus" aria-label="Focus" onChange={(e) => edit(i, { focus: e.target.value || undefined })} />
          <select value={t.bookId ?? ""} aria-label="Book" onChange={(e) => edit(i, { bookId: e.target.value || undefined })}>
            <option value="">No book</option>
            {books.map((b) => <option key={b.id} value={b.id}>{shortTitle(b)}</option>)}
          </select>
        </div>
      ))}
      <button className="btn small" onClick={() => {
        const from = last?.end ? addDays(last.end, 1) : start;
        onChange([...themes, { start: from, end: addDays(from, 30), name: "" }]);
      }}>Add theme</button>
    </div>
  );
}
