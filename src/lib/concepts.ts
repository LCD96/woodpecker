// Biblioteca de conceptos: una lista inicial (editable) por bloque y familia, notas por fuente y el plan por semanas.
// Las fases guardan los conceptos por nombre (phase.concepts[semana], uno o varios); aquí se enlazan con su ficha por el nombre.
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
  ["finales", "King and pawn", ["Opposition", "Rule of the square", "Key squares", "Triangulation", "Pawn races", "Outside passed pawn", "Pawn breakthrough"]],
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

// Ids fijos para que dos dispositivos no creen la lista dos veces
const fromCatalog = (name: string): Concept | undefined => {
  const row = CATALOG.find(([, , names]) => names.includes(name));
  return row && { id: `#cn-${slug(name)}`, name, block: row[0], category: row[1], created: "2026-12-30T00:00:00.000Z" };
};
/** Añadidos a la lista después de la primera versión: llegan también a las bases que ya la tenían */
const ADDED_LATER = ["Pawn races"];

export async function ensureConcepts() {
  if (!(await db.concepts.count())) {
    await db.concepts.bulkPut(CATALOG.flatMap(([, , names]) => names.map((n) => fromCatalog(n)!)));
    return;
  }
  for (const name of ADDED_LATER) if (!(await conceptByName(name))) await db.concepts.put(fromCatalog(name)!);
}

export async function conceptByName(name: string) {
  return (await db.concepts.toArray()).find((c) => key(c.name) === key(name));
}

/** El concepto de una tarea o de un plan: si aún no existe en la biblioteca, se crea (con su familia si es de la lista) */
export async function ensureConcept(name: string, block: Block) {
  const c = await conceptByName(name);
  if (c) return c;
  const known = fromCatalog(name.trim());
  if (known) { await db.concepts.put(known); return known; }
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
    const same = (x: string) => key(x) === key(c.name);
    for (const p of await db.phases.toArray()) {
      if (p.concepts?.some((x) => (Array.isArray(x) ? x.some(same) : same(x)))) {
        await db.phases.update(p.id, { concepts: p.concepts.map((x) => (Array.isArray(x) ? x.map((y) => (same(y) ? n : y)) : same(x) ? n : x)) });
      }
    }
  });
}

/** Nombres de una entrada del plan, sea uno o varios */
export const namesOf = (x: string | string[] | undefined) => (Array.isArray(x) ? x : x ? [x] : []).filter((s) => s.trim());

/** Semanas de las fases en las que está planeado (0 = la primera) */
export const plannedIn = (phases: Phase[], name: string) =>
  phases.flatMap((p) => (p.concepts ?? []).flatMap((x, w) => (namesOf(x).some((y) => key(y) === key(name)) ? [{ phase: p, week: w }] : [])));

/** Pone los conceptos de una semana de la fase (ninguno la deja vacía) */
export async function planWeek(p: Phase, week: number, names: string[]) {
  const cs = [...(p.concepts ?? [])];
  while (cs.length <= week) cs.push("");
  const ns = names.map((s) => s.trim()).filter(Boolean);
  cs[week] = ns.length > 1 ? ns : ns[0] ?? "";
  while (cs.length && !namesOf(cs.at(-1)).length) cs.pop();
  await db.phases.update(p.id, { concepts: cs.length ? cs : undefined });
}

/** Minutos por concepto: cronómetro desde su ficha (o desde su tarea) */
export async function conceptMinutes() {
  const tasks = new Map((await db.tasks.toArray()).map((t) => [t.id, t]));
  const byName = new Map((await db.concepts.toArray()).map((c) => [key(c.name), c.id]));
  const out = new Map<string, number>();
  const add = (id: string | undefined, m: number) => { if (id) out.set(id, (out.get(id) ?? 0) + m); };
  for (const l of await db.timeLogs.toArray()) {
    if (l.refType === "concept") { add(l.refId, l.minutes); continue; }
    const t = l.refType === "task" && l.refId ? tasks.get(l.refId) : undefined;
    if (!t || t.refType !== "concept") continue;
    // Una sesión de dos conceptos reparte su tiempo entre los dos; las antiguas solo tienen el título ("Concept: X")
    const names = t.topics?.length ? t.topics : [t.title.replace(/^[^:]+:\s*/, "")];
    for (const n of names) add(byName.get(key(n)), l.minutes / names.length);
  }
  return out;
}
