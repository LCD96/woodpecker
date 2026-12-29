// Biblioteca de conceptos: una lista inicial (editable) por bloque y familia, notas por fuente y el plan por semanas.
// Las fases guardan los conceptos por nombre (phase.concepts[semana]); aquí se enlazan con su ficha por el nombre.
// Lista inicial: ideas de medio juego de Stean (Simple Chess), Silman (desequilibrios) y Soltis (estructuras),
// temas clásicos de finales, principios de apertura y método de cálculo.

import { db, newId, type Block, type Concept, type Phase } from "./db";

const CATALOG: [Block, string, string[]][] = [
  ["estrategia", "Pawn structure", ["Pawn chains", "Isolated queen's pawn", "Hanging pawns", "Doubled pawns", "Backward pawns",
    "Passed pawns and majorities", "Pawn breaks", "Carlsbad structure and minority attack", "Maroczy bind", "Hedgehog",
    "Stonewall", "Closed centre"]],
  ["estrategia", "Squares and files", ["Outposts and weak squares", "Open files, 7th rank and minority attack", "Colour complexes", "Space advantage"]],
  ["estrategia", "Pieces", ["Good and bad bishops", "The bishop pair", "Bishop vs knight", "Rook activity", "Improving the worst piece", "Exchange sacrifice"]],
  ["estrategia", "Planning", ["Imbalances", "Making a plan", "Prophylaxis", "Initiative and lead in development", "When to exchange pieces",
    "Converting an advantage", "Defending worse positions"]],
  ["estrategia", "King", ["Opposite-side castling and king attack", "Attacking the castled king", "King in the centre"]],
  ["finales", "King and pawn", ["Opposition", "Rule of the square", "Key squares", "Triangulation", "Outside passed pawn", "Pawn breakthrough"]],
  ["finales", "Rook endings", ["Lucena position", "Philidor position", "Vancura position", "Rook behind the passed pawn", "Cutting off the king", "Active rook"]],
  ["finales", "Minor pieces", ["Bishop vs knight endings", "Wrong-coloured bishop", "Opposite-coloured bishops", "Knight vs pawns"]],
  ["finales", "Queen endings", ["Queen vs pawn on the 7th"]],
  ["finales", "Principles", ["King activity in the endgame", "Principle of two weaknesses", "Fortresses", "Zugzwang"]],
  ["aperturas", "Opening principles", ["Development and tempo", "Fighting for the centre", "King safety and castling", "Gambits and compensation",
    "From opening to middlegame", "Typical plans in my repertoire"]],
  ["tactica", "Thinking process", ["Candidate moves", "Checks, captures and threats", "Blunder check", "Visualisation and calculation", "Defensive resources"]],
];

const slug = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const key = (s: string) => s.trim().toLowerCase();

/** "Review" en una semana del plan no es un concepto: es repaso de lo anterior */
export const isReview = (name: string) => key(name) === "review";

export async function ensureConcepts() {
  if (await db.concepts.count()) return;
  const created = "2026-12-30T00:00:00.000Z";
  // Ids fijos para que dos dispositivos no creen la lista dos veces
  await db.concepts.bulkPut(CATALOG.flatMap(([block, category, names]) =>
    names.map((name): Concept => ({ id: `#cn-${slug(name)}`, name, block, category, created }))));
}

export async function conceptByName(name: string) {
  return (await db.concepts.toArray()).find((c) => key(c.name) === key(name));
}

/** El concepto de una tarea o de un plan: si aún no existe en la biblioteca, se crea */
export async function ensureConcept(name: string, block: Block) {
  const c = await conceptByName(name);
  if (c) return c;
  const n: Concept = { id: newId(), name: name.trim(), block, category: "Other", created: new Date().toISOString() };
  await db.concepts.add(n);
  return n;
}

export async function addConcept(c: Pick<Concept, "name" | "block" | "category">) {
  if (await conceptByName(c.name)) throw new Error(`"${c.name}" is already in the library`);
  await db.concepts.add({ ...c, name: c.name.trim(), category: c.category.trim() || "Other", id: newId(), created: new Date().toISOString() });
}

/** Al renombrar, el plan de las fases sigue apuntando al concepto */
export async function renameConcept(c: Concept, name: string) {
  const n = name.trim();
  if (!n || n === c.name) return;
  if (await conceptByName(n)) throw new Error(`"${n}" is already in the library`);
  await db.transaction("rw", db.concepts, db.phases, async () => {
    await db.concepts.update(c.id, { name: n, updated: new Date().toISOString() });
    for (const p of await db.phases.toArray()) {
      if (p.concepts?.some((x) => key(x) === key(c.name))) {
        await db.phases.update(p.id, { concepts: p.concepts.map((x) => (key(x) === key(c.name) ? n : x)) });
      }
    }
  });
}

/** Semanas de las fases en las que está planeado (0 = la primera) */
export const plannedIn = (phases: Phase[], name: string) =>
  phases.flatMap((p) => (p.concepts ?? []).flatMap((x, w) => (key(x) === key(name) ? [{ phase: p, week: w }] : [])));

/** Pone (o quita, con undefined) el concepto de una semana de la fase */
export async function planWeek(p: Phase, week: number, name?: string) {
  const cs = [...(p.concepts ?? [])];
  while (cs.length <= week) cs.push("");
  cs[week] = name ?? "";
  while (cs.length && !cs.at(-1)) cs.pop();
  await db.phases.update(p.id, { concepts: cs.length ? cs : undefined });
}

/** Minutos por concepto: cronómetro desde su ficha (o desde su tarea) */
export async function conceptMinutes() {
  const tasks = new Map((await db.tasks.toArray()).map((t) => [t.id, t]));
  const byName = new Map((await db.concepts.toArray()).map((c) => [key(c.name), c.id]));
  const out = new Map<string, number>();
  for (const l of await db.timeLogs.toArray()) {
    const id = l.refType === "concept" ? l.refId
      : l.refType === "task" && l.refId ? byName.get(key((tasks.get(l.refId)?.title ?? "").replace(/^[^:]+:\s*/, ""))) : undefined;
    if (id) out.set(id, (out.get(id) ?? 0) + l.minutes);
  }
  return out;
}
