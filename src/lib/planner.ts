// Planificador semanal: reparte las sesiones de la plantilla de la fase activa entre los días disponibles.
// - Como máximo 3 tareas y `maxMinutesPerDay` por día.
// - Cada partida lleva su análisis el mismo día (o el siguiente si no cabe).
// - Woodpecker: una tarea diaria con la cuota del ciclo en curso; sin ciclo, unas sesiones de mantenimiento.
// - Las sesiones fijas (la clase del club) van en su día, pero son tiempo aparte: no cuentan para el máximo diario
//   ni se descuentan de los bloques.
// - Las sesiones de un bloque salen de sus fuentes (concepto de la semana, libros, el maestro del mes) según su peso.
// - Contenido que avanza por semanas (conceptos, notas de un libro, aperturas): cada fuente lleva su propia cuenta.
//   Una sesión sin hacer pasa al día siguiente hasta el domingo; si llega el lunes sin hacer, pasa a esa semana
//   y el contenido de la fuente se desplaza una semana (las de repaso absorben el retraso).
// - Al regenerar se conservan las tareas hechas, las manuales y las que vienen de otro día;
//   solo se rehacen las automáticas pendientes desde hoy. Todo lo conservado cuenta para el objetivo de su bloque.

import { db, newId, type Block, type Book, type Phase, type PhaseBlock, type PhaseSource, type Task } from "./db";
import { currentCycle, ritmo } from "./cycles";
import type { Go } from "./nav";
import { getSettings } from "./settings";
import { startTimer } from "./time";
import {
  addDays, blockLabel, blockNote, conceptBlockOf, conceptsAt, fmtDay, isCardsOnly, phaseOn, phaseWeek, themeOn,
  today, weekDays, weekStart, weekday,
} from "./plan";
import { taskBlocks } from "./progress";
import { activeBook, shortTitle } from "./books";
import { ensureConcept, isReview } from "./concepts";

export const MAX_TASKS_PER_DAY = 3;
/** Un análisis pasa al día siguiente como mucho dos veces; después se queda y Today avisa */
export const MAX_ANALYSIS_MOVES = 2;
/** Tareas diarias que no se arrastran al día siguiente: la cuota del día ya no vale */
const DAILY = new Set(["woodpecker", "cards", "class"]);
export const isDaily = (t: Pick<Task, "refType">) => DAILY.has(t.refType ?? "");

type Draft = Omit<Task, "id" | "date" | "done" | "source">;

/** Minutos estimados por puzzle del ciclo (pensar + ver la solución), por tus últimos intentos */
async function minutesPerPuzzle() {
  const last = await db.attempts.orderBy("date").reverse().limit(200).toArray();
  if (!last.length) return 1;
  return (last.reduce((s, a) => s + a.timeMs, 0) / last.length / 60000) * 1.3;
}

async function woodpeckerDraft(maxMin: number): Promise<Draft | undefined> {
  const c = await currentCycle();
  if (!c || c.end) return;
  const pace = await ritmo(c);
  if (!pace.restantes) return;
  const minutes = Math.min(maxMin, Math.max(10, Math.round(pace.porDia * await minutesPerPuzzle())));
  return { block: "tactica", title: `Woodpecker · ${c.setId ? "set 2 · " : ""}cycle ${c.n} · ${pace.porDia} puzzles`, minutes, refType: "woodpecker" };
}

/** Sesiones de ~45 min; táctica en ratos cortos de ~15 */
const defaultSessions = (b: Block, minutes: number) => Math.max(1, Math.round(minutes / (b === "tactica" ? 15 : 45)));

/** Sesiones de un bloque sin fuentes ni notas (y las partidas y análisis, que se emparejan aparte) */
function plainDraft(block: Block, minutes: number): Draft {
  switch (block) {
    case "estrategia": return { block, title: "Strategy study", minutes, refType: "concept" };
    case "aperturas": return { block, title: "Opening cards", minutes, refType: "cards" };
    case "tactica": return { block, title: "Puzzles (maintenance)", minutes, refType: "woodpecker" };
    case "finales": return { block, title: "Endgame practice", minutes, refType: "endgame" };
    case "lectura": return { block, title: "Reading", minutes, refType: "book" };
    case "partidas": return { block, title: "Play a slow game", minutes, refType: "game" };
    case "analisis": return { block, title: "Analyse your game", minutes, refType: "analysis" };
  }
}

/**
 * Reparto por pesos de `perWeek` sesiones en la semana `week` de la fase, compensado entre semanas:
 * con 2 sesiones y pesos 2:1 salen 2+0 una semana y 1+1 la siguiente.
 */
export function allocate(weights: number[], perWeek: number, week: number) {
  const total = weights.reduce((s, w) => s + w, 0) || 1;
  const upTo = (k: number) => {
    const exact = weights.map((w) => (k * perWeek * w) / total);
    const out = exact.map(Math.floor);
    let left = k * perWeek - out.reduce((s, x) => s + x, 0);
    for (const i of weights.map((_, i) => i).sort((a, b) => exact[b] % 1 - exact[a] % 1 || a - b)) if (left-- > 0) out[i]++;
    return out;
  };
  const a = upTo(week + 1), b = upTo(week);
  return a.map((x, i) => Math.max(0, x - b[i]));
}

// ---------- Fuentes y contenido por semanas ----------

interface Src {
  key: string;
  kind: PhaseSource["kind"];
  weight: number;
  book?: Book;
  notes?: string[];
}

const conceptKey = (p: Phase) => `${p.id}:concept`;
const notesKey = (p: Phase, b: Block) => `${p.id}:${b}:notes`;

/** Fuentes que dan sesiones: los libros terminados (o borrados) dejan su parte a las demás */
function sourcesOf(p: Phase, pb: PhaseBlock, books: Map<string, Book>): Src[] {
  const isConceptBlock = pb.block === conceptBlockOf(p) && !!p.concepts?.length;
  const usable = (pb.sources ?? []).filter((s) => s.weight > 0
    && (s.kind === "concept" ? isConceptBlock : s.kind === "book" ? !!s.bookId && books.get(s.bookId)?.status !== "terminado" && books.has(s.bookId) : true));
  const list: PhaseSource[] = usable.length ? usable : isConceptBlock ? [{ kind: "concept", weight: 1 }] : [];
  return list.map((s) => ({
    key: s.kind === "concept" ? conceptKey(p) : `${p.id}:${pb.block}:${s.kind === "book" ? s.bookId : "theme"}`,
    kind: s.kind, weight: s.weight, book: s.bookId ? books.get(s.bookId) : undefined, notes: s.notes,
  }));
}

/** Entrada de una fuente que lleva una tarea: la suya o, en las de libro, el concepto como tema */
const itemGetter = (key: string, ck: string) => (t: Task) =>
  t.stream === key ? t.item : key === ck && t.stream?.startsWith(ck.replace(/concept$/, "")) ? t.topicItem : undefined;

/**
 * Entrada del contenido que toca en la semana `cw` (que empieza en `ws`): la de una tarea ya de esta semana,
 * la que se quedó sin hacer, o la siguiente a la última hecha (sin adelantarse al calendario ni saltarse ninguna).
 * Con retraso, las entradas que se pueden saltar (repasos, "solo tarjetas") lo absorben.
 */
function streamItem(phaseTasks: Task[], weekTasks: Task[], ws: string, cw: number, get: (t: Task) => number | undefined, skip: (i: number) => boolean) {
  const items = (ts: Task[]) => ts.map(get).filter((x): x is number => x !== undefined);
  const now = items(weekTasks);
  if (now.length) return Math.min(...now);
  // Para una semana futura, lo pendiente de esta se da por hecho: aún hay tiempo
  const thisWeek = weekStart(today());
  const before = phaseTasks.filter((t) => t.date < ws);
  const undone = items(before.filter((t) => !t.done && t.date < thisWeek));
  if (undone.length) return Math.min(...undone);
  const done = items(before.filter((t) => t.done || t.date >= thisWeek));
  // Sin nada aún, desde la primera entrada: nada se salta aunque una semana no haya tenido sesión de esa fuente
  let i = done.length ? Math.min(cw, Math.max(...done) + 1) : 0;
  while (i < cw && skip(i)) i++;
  return i;
}

const conceptSkip = (p: Phase) => (i: number) => { const n = conceptsAt(p, i); return !n.length || (n.length === 1 && isReview(n[0])); };

/** Texto de los conceptos de una entrada; "review" si es de repaso */
const conceptLabel = (names: string[]) => (names.length === 1 && isReview(names[0]) ? "review" : names.join(" · "));

function conceptDraft(p: Phase, block: Block, item: number, minutes: number): Draft {
  const names = conceptsAt(p, item);
  const base = { block, minutes, stream: conceptKey(p), item };
  if (!names.length) return { ...plainDraft(block, minutes), ...base };
  if (names.length === 1 && isReview(names[0])) return { ...base, title: "Review earlier concepts", refType: "concepts" };
  return { ...base, title: `Concept: ${names.join(" · ")}`, refType: "concept", topics: names };
}

function bookDraft(s: Src, block: Block, item: number, minutes: number, topic?: { item: number; names: string[] }): Draft {
  const note = s.notes?.[item]?.trim();
  // Notas acabadas (Chernev terminado a mitad de fase): partidas modelo del concepto, adivinando la jugada
  const what = note ? `: ${note}` : s.notes?.length ? ": model game (guess the move)" : "";
  const about = topic?.names.length ? ` · ${conceptLabel(topic.names)}` : "";
  return {
    block, minutes, title: `${shortTitle(s.book!)}${what}${about}`, refType: "book", refId: s.book!.id,
    stream: s.key, item, ...(topic ? { topicItem: topic.item, topics: topic.names.filter((n) => !isReview(n)) } : {}),
  };
}

function themeDraft(p: Phase, s: Src, block: Block, day: string, minutes: number): Draft {
  const th = themeOn(p, day);
  return th
    ? { block, minutes, title: `Master games: ${th.name}`, refType: th.bookId ? "book" : "model", refId: th.bookId, stream: s.key }
    : { block, minutes, title: "Master game of your choice", refType: "model", stream: s.key };
}

/** Lo que toca esta semana de cada fuente (para Today y el plan): conceptos y notas, con su retraso */
export async function weekContent(p: Phase, day = today()) {
  const ws = weekStart(day), cw = phaseWeek(p, day);
  const tasks = (await db.tasks.toArray()).filter((t) => t.stream?.startsWith(`${p.id}:`));
  const week = tasks.filter((t) => t.date >= ws && t.date <= addDays(ws, 6));
  const ck = conceptKey(p);
  const get = itemGetter(ck, ck);
  const item = streamItem(tasks, week.filter((t) => get(t) !== undefined), ws, cw, get, conceptSkip(p));
  const notes: { block: Block; note: string; late: number }[] = [];
  for (const pb of p.blocks) {
    if (!pb.notes?.length) continue;
    if (pb.block === "tactica") { const n = blockNote(p, "tactica", cw); if (n) notes.push({ block: "tactica", note: n, late: 0 }); continue; }
    const key = notesKey(p, pb.block), g = itemGetter(key, ck);
    const i = streamItem(tasks, week.filter((t) => t.stream === key), ws, cw, g, (k) => isCardsOnly(pb.notes?.[k]));
    const n = blockNote(p, pb.block, i);
    if (n) notes.push({ block: pb.block, note: n, late: cw - i });
  }
  return { concepts: conceptsAt(p, item), conceptItem: item, late: cw - item, notes };
}

// ---------- Semana ----------

export async function generateWeek(start = weekStart(today())) {
  const { planDays, maxMinutesPerDay, fixedSessions } = await getSettings();
  const phases = await db.phases.toArray();
  const books = new Map((await db.books.toArray()).map((b) => [b.id, b]));
  const allTasks = await db.tasks.toArray();
  const from = start > today() ? start : today();
  const days = weekDays(start);
  const end = days[6];

  const existing = allTasks.filter((t) => t.date >= start && t.date <= end);
  // Lo que llegó de otro día (moved) se conserva: es trabajo pendiente, no plan
  const stale = existing.filter((t) => t.source === "auto" && !t.done && t.date >= from && !t.moved);
  const kept = existing.filter((t) => !stale.includes(t));

  const load = new Map(days.map((d) => [d, { count: 0, minutes: 0 }]));
  const counts = (t: Pick<Task, "refType">) => t.refType !== "class";
  for (const t of kept) { if (!counts(t)) continue; const l = load.get(t.date)!; l.count++; l.minutes += t.minutes; }
  const fits = (d: string, m: number) => {
    const l = load.get(d)!;
    return l.count < MAX_TASKS_PER_DAY && (l.count === 0 || l.minutes + m <= maxMinutesPerDay);
  };
  const out: Task[] = [];
  const put = (d: string, x: Draft) => {
    const l = load.get(d)!;
    if (counts(x)) { l.count++; l.minutes += x.minutes; }
    const t: Task = { ...x, id: newId(), date: d, done: false, source: "auto" };
    out.push(t);
    return t;
  };
  /** Lo que no cupo, para decir qué es */
  const unplaced: string[] = [];

  // Las fases pueden cambiar a mitad de semana: cada tramo reparte su parte de la plantilla
  const groups = new Map<Phase, string[]>();
  for (const d of days) { const p = phaseOn(phases, d); if (p) groups.set(p, [...(groups.get(p) ?? []), d]); }
  const wp = await woodpeckerDraft(maxMinutesPerDay);

  for (const [p, phaseDays] of groups) {
    const share = phaseDays.length / 7;
    const avail = phaseDays.filter((d) => d >= from && planDays.includes(weekday(d)));
    const cw = phaseWeek(p, phaseDays[0]);
    const ws = phaseDays[0];
    const inPhase = (t: Task) => phaseDays.includes(t.date);
    const phaseTasks = allTasks.filter((t) => t.stream?.startsWith(`${p.id}:`) && !stale.includes(t));
    const keptHere = kept.filter(inPhase);

    // Sesiones fijas: en su día aunque no sea de entrenamiento. Tiempo aparte: no se descuenta de nada
    for (const f of fixedSessions) {
      const d = phaseDays.find((x) => x >= from && weekday(x) === f.weekday);
      if (!d || !f.blocks.length || kept.some((t) => t.date === d && t.refType === "class" && t.title === f.title)) continue;
      put(d, { block: f.blocks[0], title: f.title, minutes: f.minutes, refType: "class", split: f.blocks });
    }
    if (!avail.length) continue;

    // Minutos ya cubiertos en esta parte de la semana: lo conservado (hecho, añadido a mano o que viene de otro día)
    const covered = (b: Block) => [...kept, ...out].filter((t) => inPhase(t) && t.refType !== "class")
      .reduce((s, t) => s + (taskBlocks(t)[b] ?? 0), 0);
    const target = (b: Block) => {
      const pb = p.blocks.find((x) => x.block === b);
      if (!pb?.minutesPerWeek) return { n: 0, minutes: 0, perWeek: 0 };
      const perWeek = Math.max(1, pb.sessions ?? defaultSessions(b, pb.minutesPerWeek));
      const minutes = Math.max(5, Math.round(pb.minutesPerWeek / perWeek));
      const left = pb.minutesPerWeek * share - covered(b);
      return { n: Math.max(0, Math.round(left / minutes)), minutes, perWeek };
    };

    // Reparte n sesiones por los días: prueba el día ideal y luego los más cercanos, mejor sin otra del mismo bloque.
    // Si solo cabe en un día que ya tiene la misma sesión genérica (dos "Puzzles (maintenance)"), se juntan en una.
    const spread = (xs: Draft[]) => xs.map((x, i) => {
      const ideal = Math.min(avail.length - 1, Math.round(((i + 0.5) * avail.length) / xs.length - 0.5));
      const sameBlock = (d: string) => [...kept, ...out].some((t) => t.date === d && t.block === x.block);
      const cost = (k: number) => Math.abs(k - ideal) + (sameBlock(avail[k]) ? avail.length : 0);
      const order = [...avail.keys()].sort((a, b) => cost(a) - cost(b) || a - b).map((k) => avail[k]);
      // Partidas y análisis no se juntan: cada uno es una partida
      const twinOn = (d: string) => (x.stream || x.block === "partidas" || x.block === "analisis" ? undefined
        : out.find((t) => t.date === d && !t.stream && t.title === x.title && t.refType === x.refType));
      const d = order.find((d) => fits(d, x.minutes) && !twinOn(d));
      if (d) return put(d, x);
      const twin = order.map(twinOn).find((t) => t && load.get(t.date)!.minutes + x.minutes <= maxMinutesPerDay);
      if (twin) {
        twin.minutes += x.minutes;
        load.get(twin.date)!.minutes += x.minutes;
        return twin;
      }
      unplaced.push(x.title);
      return undefined;
    });

    // Woodpecker primero: el ciclo tiene plazo fijo y el resto se coloca alrededor
    if (wp) {
      for (const d of avail) {
        if (kept.some((t) => t.date === d && t.refType === "woodpecker")) continue;
        if (fits(d, wp.minutes)) put(d, wp); else unplaced.push(`${wp.title} (${fmtDay(d)})`);
      }
    }

    // Partidas y su análisis el mismo día (si no cabe, uno o dos días después)
    const games = target("partidas"), analyses = target("analisis");
    const planned = spread(Array.from({ length: games.n }, () => plainDraft("partidas", games.minutes)));
    const analysed = (g: Task) => [...kept, ...out].some((t) => t.block === "analisis" && (t.after === g.id || (!t.after && t.date === g.date)));
    // También las partidas que ya estaban (una del club añadida a mano, una que viene de otro día)
    const keptGames = keptHere.filter((t) => t.block === "partidas" && t.date >= addDays(from, -1) && !analysed(t));
    const gameTasks = [...keptGames, ...planned.filter((t): t is Task => !!t)].sort((a, b) => a.date.localeCompare(b.date));
    const loose: Draft[] = [];
    for (let i = 0; i < analyses.n; i++) {
      const a = plainDraft("analisis", analyses.minutes);
      const g = gameTasks[i];
      if (!g) { loose.push(a); continue; }
      const d = [g.date, ...avail.filter((x) => x > g.date)].slice(0, 3).find((d) => d >= from && fits(d, a.minutes));
      if (d) put(d, { ...a, after: g.id }); else loose.push(a);
    }
    spread(loose);

    // Bloques de estudio: fuentes por peso, cada una con su contenido de la semana
    for (const b of ["estrategia", "finales", "lectura", "aperturas"] as Block[]) {
      const pb = p.blocks.find((x) => x.block === b);
      const t = target(b);
      if (!pb || !t.n) continue;
      const srcs = sourcesOf(p, pb, books);
      const drafts: Draft[] = [];
      const ck = conceptKey(p);
      const weekOf = (key: string) => keptHere.filter((x) => itemGetter(key, ck)(x) !== undefined);
      const conceptItem = () => streamItem(phaseTasks, weekOf(ck), ws, cw, itemGetter(ck, ck), conceptSkip(p));

      if (srcs.length) {
        // El concepto sin sesión propia es el tema de las sesiones de libro de su bloque
        const topicHere = b === conceptBlockOf(p) && !!p.concepts?.length && !srcs.some((s) => s.kind === "concept");
        const topic = topicHere ? (() => { const item = conceptItem(); return { item, names: conceptsAt(p, item) }; })() : undefined;
        const alloc = allocate(srcs.map((s) => s.weight), t.perWeek, cw);
        const queues = srcs.map((s, i) => {
          const have = keptHere.filter((x) => x.stream === s.key).length;
          const n = Math.max(0, alloc[i] - have);
          const item = s.kind === "theme" ? 0
            : s.kind === "concept" ? conceptItem()
            : streamItem(phaseTasks, weekOf(s.key), ws, cw, itemGetter(s.key, ck), (k) => !s.notes?.[k]?.trim() && k < (s.notes?.length ?? 0));
          return Array.from({ length: n }, (): Draft => s.kind === "concept" ? conceptDraft(p, b, item, t.minutes)
            : s.kind === "book" ? bookDraft(s, b, item, t.minutes, topic)
            : themeDraft(p, s, b, avail[0], t.minutes));
        });
        // Alternando fuentes: A, B, A, B…
        for (let r = 0; queues.some((q) => q.length > r); r++) for (const q of queues) if (q[r]) drafts.push(q[r]);
      } else if (pb.notes?.length) {
        // Notas por semana (aperturas): la primera sesión es el contenido nuevo; el resto, tarjetas
        const key = notesKey(p, b);
        const item = streamItem(phaseTasks, weekOf(key), ws, cw, itemGetter(key, ck), (k) => isCardsOnly(pb.notes?.[k]));
        const note = blockNote(p, b, item);
        if (!isCardsOnly(note) && !weekOf(key).length) {
          drafts.push(b === "aperturas"
            ? { block: b, title: `Openings: ${note}`, minutes: t.minutes, refType: "opening", stream: key, item }
            : { block: b, title: `${blockLabel(b)}: ${note}`, minutes: t.minutes, refType: "study", stream: key, item });
        }
      }
      while (drafts.length < t.n) drafts.push(plainDraft(b, t.minutes));
      spread(drafts.slice(0, t.n));
    }

    // Sin ciclo en curso: mantenimiento con los minutos de táctica de la fase
    if (!wp) {
      const t = target("tactica");
      spread(Array.from({ length: t.n }, () => plainDraft("tactica", t.minutes)));
    }
  }

  await db.transaction("rw", db.tasks, async () => {
    await db.tasks.bulkDelete(stale.map((t) => t.id));
    await db.tasks.bulkAdd(out);
  });
  return { added: out.length, unplaced };
}

/** Genera la semana si aún no tiene tareas automáticas planeadas para ella (no cuentan las que llegan de la anterior) */
export async function ensureWeek(start = weekStart(today())) {
  const end = addDays(start, 6);
  const auto = await db.tasks.filter((t) => t.source === "auto" && (t.from ?? t.date) >= start && (t.from ?? t.date) <= end).count();
  if (!auto) await generateWeek(start);
}

/**
 * Las tareas pendientes de días pasados pasan al siguiente día de entrenamiento de esta semana (las diarias no).
 * Un lunes, lo que quedó de la semana anterior entra en esta, antes de planearla, y ocupa su sitio.
 * Los análisis, como mucho dos días; el de una partida aún sin jugar va con ella.
 */
export async function rollover() {
  const t0 = today(), end = addDays(weekStart(t0), 6);
  const late = (await db.tasks.where("date").below(t0).toArray()).filter((t) => !t.done && !isDaily(t));
  if (!late.length) return;
  const { planDays } = await getSettings();
  const counts = new Map<string, number>();
  for (const t of await db.tasks.where("date").aboveOrEqual(t0).toArray()) if (t.refType !== "class") counts.set(t.date, (counts.get(t.date) ?? 0) + 1);
  const days = Array.from({ length: 7 }, (_, i) => addDays(t0, i)).filter((d) => d <= end && planDays.includes(weekday(d)));
  const lateIds = new Set(late.map((t) => t.id));
  const movedTo = new Map<string, string>();
  for (const t of late.sort((a, b) => a.date.localeCompare(b.date))) {
    if (t.after && lateIds.has(t.after)) continue;           // va con su partida, abajo
    if (t.block === "analisis" && (t.moved ?? 0) >= MAX_ANALYSIS_MOVES) continue;
    // Puede pasarse del máximo de tareas del día: es trabajo que ya estaba planeado
    const d = days.find((d) => (counts.get(d) ?? 0) < MAX_TASKS_PER_DAY) ?? days[0];
    if (!d) continue;                                         // no quedan días esta semana: espera al lunes
    counts.set(d, (counts.get(d) ?? 0) + 1);
    movedTo.set(t.id, d);
    await db.tasks.update(t.id, { date: d, moved: (t.moved ?? 0) + 1, from: t.from ?? t.date });
  }
  // Análisis de partidas que se han movido: el mismo día que la partida, sin gastar sus dos días
  if (!movedTo.size) return;
  const followers = await db.tasks.filter((t) => !t.done && !!t.after && movedTo.has(t.after)).toArray();
  for (const a of followers) {
    const d = movedTo.get(a.after!)!;
    if (a.date < d) await db.tasks.update(a.id, { date: d, from: a.from ?? a.date });
  }
}

/** Pendientes de días pasados que no se han podido mover (análisis que ya agotó sus dos días, semana sin más días) */
export async function lateTasks() {
  return (await db.tasks.where("date").below(today()).toArray()).filter((t) => !t.done && !isDaily(t)).sort((a, b) => a.date.localeCompare(b.date));
}

export async function addTask(t: Omit<Task, "id" | "done" | "source">) {
  await db.tasks.add({ ...t, id: newId(), done: false, source: "manual" });
}

/** Puzzles, tarjetas, partidas y libros llevan su propio tiempo; el resto se cronometra */
export async function startTask(t: Task, go: Go) {
  // Un libro concreto, o el que estás leyendo en ese bloque (tareas antiguas sin libro)
  const bookId = t.refType === "book" ? t.refId ?? (await activeBook(t.block))?.id
    : t.refType === "model" && !t.stream ? (await activeBook(t.block))?.id : undefined;
  const concept = t.refType === "concept" ? t.topics?.[0] ?? (t.title.startsWith("Concept: ") ? t.title.slice("Concept: ".length) : undefined) : undefined;
  if (bookId) go({ book: bookId });
  else if (t.refType === "book") go("books");
  else if (t.refType === "concepts") go("concepts");
  else if (concept) {
    // La ficha del concepto, con el cronómetro de la tarea en marcha (para un vídeo o lectura fuera de la app)
    const c = await ensureConcept(concept, t.block);
    await startTimer(t.block, t.title, t.id);
    go({ concept: c.id });
  }
  else if (t.refType === "woodpecker") go("woodpecker");
  else if (t.refType === "cards" || t.refType === "opening") go("openings");
  else if (t.refType === "analysis") go("games");      // el tiempo lo cuenta la pantalla de la partida
  // La clase se cronometra entera y al terminar se reparte entre sus bloques (ver TimerBar)
  else startTimer(t.block, t.title, t.id);
}
