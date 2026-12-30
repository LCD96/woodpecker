// Conceptos: el plan por semanas de cada fase, la biblioteca por bloque y familia, y la ficha de cada concepto
// con tu resumen de ideas clave y lo que sacaste de cada fuente (vídeos, capítulos, la clase).

import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Card } from "../components/charts";
import { BlockIcon } from "../components/PlanParts";
import { useRingBlock } from "../lib/progress";
import {
  addConcept, conceptMinutes, ensureConcepts, isReview, namesOf, planWeek, plannedIn, renameConcept,
} from "../lib/concepts";
import { db, newId, type Block, type Concept, type Phase } from "../lib/db";
import { BLOCKS, blockLabel, conceptBlockOf, fmtDay, phaseOn, phaseWeek, phaseWeekStart, phaseWeeks, today } from "../lib/plan";
import { useSync } from "../lib/sync";
import { fmtMin, startTimer, useTimer } from "../lib/time";

const key = (s: string) => s.trim().toLowerCase();

export function Concepts({ initialOpen }: { initialOpen?: string }) {
  const sync = useSync();
  const [open, setOpen] = useState(initialOpen);
  const [tab, setTab] = useState<"plan" | "library">("plan");
  const data = useLiveQuery(async () => ({
    concepts: await db.concepts.toArray(),
    phases: await db.phases.orderBy("start").toArray(),
    notes: await db.conceptNotes.toArray(),
  }), []);
  const minutes = useLiveQuery(conceptMinutes, [], new Map<string, number>());

  useEffect(() => { if (!sync.waitingFirstSync) ensureConcepts().catch((e) => console.warn("Concepts", e)); }, [sync.waitingFirstSync]);

  const noteCount = useMemo(() => {
    const n = new Map<string, number>();
    for (const x of data?.notes ?? []) n.set(x.conceptId, (n.get(x.conceptId) ?? 0) + 1);
    return n;
  }, [data?.notes]);

  if (!data) return <p className="muted center">Loading…</p>;
  const current = open && data.concepts.find((c) => c.id === open);
  if (current) return <ConceptView key={current.id} concept={current} phases={data.phases} minutes={minutes.get(current.id) ?? 0} onClose={() => setOpen(undefined)} />;

  const info = (c: Concept) => [noteCount.get(c.id) && `${noteCount.get(c.id)} note${noteCount.get(c.id) === 1 ? "" : "s"}`,
    (minutes.get(c.id) ?? 0) >= 1 && fmtMin(minutes.get(c.id)!), c.summary && "summary"].filter(Boolean).join(" · ");

  return (
    <>
      <div className="seg wide">
        <button className={tab === "plan" ? "on" : ""} onClick={() => setTab("plan")}>Plan by phase</button>
        <button className={tab === "library" ? "on" : ""} onClick={() => setTab("library")}>Library</button>
      </div>
      {tab === "plan"
        ? <PhasePlan phases={data.phases} concepts={data.concepts} info={info} onOpen={setOpen} />
        : <Library concepts={data.concepts} info={info} onOpen={setOpen} />}
    </>
  );
}

// ---------- Plan por semanas ----------

function PhasePlan({ phases, concepts, info, onOpen }: {
  phases: Phase[]; concepts: Concept[]; info: (c: Concept) => string; onOpen: (id: string) => void;
}) {
  const day = today();
  const [phaseId, setPhaseId] = useState(() => (phaseOn(phases, day) ?? phases.find((p) => p.start > day) ?? phases[0])?.id);
  const p = phases.find((x) => x.id === phaseId);
  if (!p) return <p className="small muted">No phases yet.</p>;
  const weeks = Math.max(phaseWeeks(p) ?? 12, p.concepts?.length ?? 0);
  const nowWeek = phaseOn(phases, day)?.id === p.id ? phaseWeek(p, day) : -1;
  const byName = new Map(concepts.map((c) => [key(c.name), c]));
  // Primero los del bloque de conceptos de la fase (estrategia o finales)
  const focus = conceptBlockOf(p);
  const options = [...concepts].sort((a, b) => Number(b.block === focus) - Number(a.block === focus) || a.block.localeCompare(b.block) || a.name.localeCompare(b.name));

  return (
    <Card title={<select value={p.id} onChange={(e) => setPhaseId(e.target.value)} aria-label="Phase">
      {phases.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}>
      <p className="small muted">Weeks run Monday to Sunday. One concept a week, or two that go together. The planner names its {blockLabel(focus).toLowerCase()} sessions
        after them; if a session isn't done by Sunday, the rest of the plan moves back a week.</p>
      <ul className="list plan-weeks">
        {Array.from({ length: weeks }, (_, w) => {
          const names = namesOf(p.concepts?.[w]);
          const set = (i: number, v: string) => planWeek(p, w, v ? names.map((x, j) => (j === i ? v : x)).concat(i >= names.length ? [v] : []) : names.filter((_, j) => j !== i));
          return (
            <li key={w} className={w === nowWeek ? "on" : ""}>
              <div className="week-no small">
                <strong>Week {w + 1}</strong>
                <span className="muted">{fmtDay(phaseWeekStart(p, w), { day: "numeric", month: "short" })}</span>
              </div>
              <div className="grow">
                {[...names, ...(names.length < 2 && !(names.length === 1 && isReview(names[0])) ? [""] : [])].map((name, i) => {
                  const c = name && byName.get(key(name));
                  // La segunda casilla vacía es para añadir otro concepto a la semana
                  if (i > 0 && !name) return (
                    <select key={i} className="add-concept" value="" onChange={(e) => set(i, e.target.value)} aria-label={`Add to week ${w + 1}`}>
                      <option value="">+ another concept</option>
                      {options.filter((o) => !names.includes(o.name)).map((o) => <option key={o.id} value={o.name}>{o.name}</option>)}
                    </select>
                  );
                  return (
                    <div key={i} className="row">
                      <select className="grow" value={c ? c.name : isReview(name) ? "Review" : name} onChange={(e) => set(i, e.target.value)} aria-label={`Week ${w + 1}`}>
                        <option value="">—</option>
                        {i === 0 && <option value="Review">Review (go over earlier weeks)</option>}
                        {name && !c && !isReview(name) && <option value={name}>{name}</option>}
                        {options.map((o) => <option key={o.id} value={o.name}>{o.name}</option>)}
                      </select>
                      {c && <button className="btn ghost small" onClick={() => onOpen(c.id)}>Open</button>}
                      {c && info(c) && <div className="list-sub">{info(c)}</div>}
                    </div>
                  );
                })}
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

// ---------- Biblioteca ----------

function Library({ concepts, info, onOpen }: { concepts: Concept[]; info: (c: Concept) => string; onOpen: (id: string) => void }) {
  const [q, setQ] = useState("");
  const [block, setBlock] = useState<Block>();
  const [adding, setAdding] = useState({ name: "", block: "estrategia" as Block, category: "" });
  const [err, setErr] = useState<string>();
  const shown = concepts.filter((c) => (!block || c.block === block) && (!q || `${c.name} ${c.category} ${c.summary ?? ""}`.toLowerCase().includes(q.toLowerCase())));
  const blocks = BLOCKS.filter((b) => concepts.some((c) => c.block === b.id));
  const categories = [...new Set(concepts.map((c) => c.category))];

  return (
    <>
      <Card>
        <input placeholder="Search concepts and your notes…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="chips">
          {blocks.map((b) => <button key={b.id} className={block === b.id ? "on" : ""} onClick={() => setBlock(block === b.id ? undefined : b.id)}>
            <BlockIcon block={b.id} /> {b.label}</button>)}
        </div>
      </Card>
      {blocks.filter((b) => !block || b.id === block).map((b) => {
        const mine = shown.filter((c) => c.block === b.id);
        if (!mine.length) return null;
        const cats = [...new Set(mine.map((c) => c.category))];
        return (
          <Card key={b.id} title={<><BlockIcon block={b.id} /> {b.label}</>}>
            {cats.map((cat) => (
              <div key={cat}>
                <p className="small muted">{cat}</p>
                <ul className="list">
                  {mine.filter((c) => c.category === cat).sort((x, y) => x.name.localeCompare(y.name)).map((c) => (
                    <li key={c.id} onClick={() => onOpen(c.id)}>
                      <div className="grow">
                        <div className="list-title">{c.name}</div>
                        {info(c) && <div className="list-sub">{info(c)}</div>}
                      </div>
                      <span className="chev">›</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </Card>
        );
      })}
      <Card title="Add a concept">
        <div className="header-form">
          <label className="span2">Name <input value={adding.name} onChange={(e) => setAdding({ ...adding, name: e.target.value })} /></label>
          <label>Block
            <select value={adding.block} onChange={(e) => setAdding({ ...adding, block: e.target.value as Block })}>
              {BLOCKS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
            </select>
          </label>
          <label>Category <input list="concept-cats" value={adding.category} placeholder="e.g. Pawn structure"
                                 onChange={(e) => setAdding({ ...adding, category: e.target.value })} /></label>
          <datalist id="concept-cats">{categories.map((c) => <option key={c} value={c} />)}</datalist>
        </div>
        <button className="btn primary" disabled={!adding.name.trim()} onClick={async () => {
          setErr(undefined);
          try { await addConcept(adding); setAdding({ ...adding, name: "" }); } catch (e) { setErr((e as Error).message); }
        }}>Add</button>
        {err && <p className="callout warn">{err}</p>}
      </Card>
    </>
  );
}

// ---------- Ficha ----------

function ConceptView({ concept, phases, minutes, onClose }: { concept: Concept; phases: Phase[]; minutes: number; onClose: () => void }) {
  const notes = useLiveQuery(async () => (await db.conceptNotes.where("conceptId").equals(concept.id).toArray())
    .sort((a, b) => b.created.localeCompare(a.created)), [concept.id]);
  const timer = useTimer();
  const [note, setNote] = useState({ source: "", url: "", text: "" });
  const [err, setErr] = useState<string>();
  const planned = plannedIn(phases, concept.name);
  const timing = timer?.ref?.id === concept.id;
  useRingBlock(concept.block);

  const addNote = async () => {
    const url = note.url.trim();
    await db.conceptNotes.add({ id: newId(), conceptId: concept.id, text: note.text.trim(), created: new Date().toISOString(),
      ...(note.source.trim() ? { source: note.source.trim() } : {}), ...(url ? { url: /^https?:\/\//.test(url) ? url : `https://${url}` } : {}) });
    setNote({ source: "", url: "", text: "" });
  };

  return (
    <>
      <div className="ring-row">
        <button className="btn ghost small" onClick={onClose}>‹ Concepts</button>
        <strong className="grow center ellipsis">{concept.name}</strong>
      </div>
      <p className="small muted center"><BlockIcon block={concept.block} /> {blockLabel(concept.block)} · {concept.category}
        {planned.length ? ` · ${planned.map((x) => `${x.phase.name}, week ${x.week + 1}`).join(" · ")}` : " · not planned yet"}
        {minutes >= 1 ? ` · ${fmtMin(minutes)} studied` : ""}</p>

      <div className="row">
        {timing
          ? <span className="small good">Timer running (see the bar below)</span>
          : <button className="btn primary" onClick={() => startTimer(concept.block, `Concept: ${concept.name}`, undefined, { type: "concept", id: concept.id })}>Start timer</button>}
        <span className="small muted">For a video or reading outside the app.</span>
      </div>

      <Card title="Key ideas">
        <textarea key={concept.updated ?? concept.id} rows={6} defaultValue={concept.summary ?? ""}
                  placeholder="Your summary of the concept: the ideas, plans and patterns worth remembering."
                  onBlur={(e) => { const v = e.target.value.trim(); if (v !== (concept.summary ?? "")) db.concepts.update(concept.id, { summary: v || undefined, updated: new Date().toISOString() }); }} />
        <p className="tiny muted">Saved when you leave the box.</p>
      </Card>

      <Card title={`Notes by source (${notes?.length ?? 0})`}>
        <div className="note-form">
          <div className="header-form">
            <label>Source <input value={note.source} placeholder="e.g. Video by…, Simple Chess ch. 3" onChange={(e) => setNote({ ...note, source: e.target.value })} /></label>
            <label>Link <input value={note.url} placeholder="optional" inputMode="url" onChange={(e) => setNote({ ...note, url: e.target.value })} /></label>
          </div>
          <textarea rows={4} value={note.text} placeholder="What you learnt from it" onChange={(e) => setNote({ ...note, text: e.target.value })} />
          <button className="btn small primary" disabled={!note.text.trim()} onClick={addNote}>Add note</button>
        </div>
        <ul className="list notes">
          {notes?.map((n) => (
            <li key={n.id}>
              <div className="grow">
                <div className="list-title">{n.url ? <a href={n.url} target="_blank" rel="noreferrer">{n.source || n.url} ↗</a> : n.source || "Note"}
                  <span className="muted small"> · {new Date(n.created).toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric" })}</span></div>
                <div className="note-text">{n.text}</div>
              </div>
              <button className="btn ghost small" aria-label="Delete note" onClick={() => { if (confirm("Delete this note?")) db.conceptNotes.delete(n.id); }}>✕</button>
            </li>
          ))}
        </ul>
      </Card>

      <details className="small">
        <summary className="muted">Edit concept</summary>
        <div className="header-form">
          <label className="span2">Name <input defaultValue={concept.name} onBlur={async (e) => {
            setErr(undefined);
            try { await renameConcept(concept, e.target.value); } catch (x) { setErr((x as Error).message); e.target.value = concept.name; }
          }} /></label>
          <label>Block
            <select value={concept.block} onChange={(e) => db.concepts.update(concept.id, { block: e.target.value as Block })}>
              {BLOCKS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
            </select>
          </label>
          <label>Category <input defaultValue={concept.category} onBlur={(e) => db.concepts.update(concept.id, { category: e.target.value.trim() || "Other" })} /></label>
        </div>
        {err && <p className="callout warn">{err}</p>}
        <button className="btn ghost small" onClick={async () => {
          if (!confirm(`Delete "${concept.name}" and its notes? Weeks planned with it keep the name.`)) return;
          await db.conceptNotes.where("conceptId").equals(concept.id).delete();
          await db.concepts.delete(concept.id);
          onClose();
        }}>Delete concept</button>
      </details>
    </>
  );
}
