// Planificador semanal: reparte las sesiones de la plantilla de la fase activa entre los días disponibles.
// - Como máximo 3 tareas y `maxMinutesPerDay` por día.
// - Cada partida lleva su análisis el mismo día o el siguiente.
// - Woodpecker: una tarea diaria con la cuota del ciclo en curso; sin ciclo, unas sesiones de mantenimiento.
// - Las sesiones fijas (la clase del club) van primero, en su día, y se descuentan de sus bloques.
//   No cuentan para el máximo diario: es tiempo fuera de casa, no estudio que haya que encajar.
// - Al regenerar se conservan las tareas hechas y las manuales; solo se rehacen las automáticas pendientes desde hoy.
//   Todo lo que se conserva cuenta para el objetivo semanal de su bloque, por minutos.

import { db, newId, type Block, type Phase, type Task } from "./db";
import { currentCycle, ritmo } from "./cycles";
import type { Go } from "./nav";
import { getSettings } from "./settings";
import { startTimer } from "./time";
import { addDays, conceptOn, fmtDay, phaseOn, today, weekDays, weekStart, weekday } from "./plan";
import { taskBlocks } from "./progress";
import { activeBook } from "./books";
import { ensureConcept, isReview } from "./concepts";

export const MAX_TASKS_PER_DAY = 3;
/** Tareas diarias que no se arrastran al día siguiente: la cuota del día ya no vale */
const DAILY = new Set(["woodpecker", "cards", "class"]);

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

/** Sesiones de un bloque, sin contar las partidas y sus análisis (se emparejan aparte) */
function drafts(p: Phase, block: Block, minutes: number, n: number, day: string): Draft[] {
  const each = Math.max(5, Math.round(minutes / Math.max(1, n)));
  const concept = conceptOn(p, day);
  return Array.from({ length: n }, (_, i): Draft => {
    switch (block) {
      case "estrategia":
        if (!concept) return { block, title: "Strategy study", minutes: each, refType: "concept" };
        if (isReview(concept)) return { block, title: "Review earlier concepts", minutes: each, refType: "concepts" };
        return i % 2 === 0
          ? { block, title: `Concept: ${concept}`, minutes: each, refType: "concept" }
          : { block, title: `Model game / book: ${concept}`, minutes: each, refType: "model" };
      case "aperturas": return { block, title: "Opening cards", minutes: each, refType: "cards" };
      case "tactica": return { block, title: "Puzzles (maintenance)", minutes: each, refType: "woodpecker" };
      case "finales":
        return concept && !isReview(concept) && i % 2 === 0
          ? { block, title: `Concept: ${concept}`, minutes: each, refType: "concept" }
          : { block, title: "Endgame practice", minutes: each, refType: "endgame" };
      case "lectura": return { block, title: "Reading", minutes: each, refType: "book" };
      case "partidas": return { block, title: "Play a slow game", minutes: each, refType: "game" };
      case "analisis": return { block, title: "Analyse a game", minutes: each, refType: "analysis" };
    }
  });
}

export async function generateWeek(start = weekStart(today())) {
  const { planDays, maxMinutesPerDay, fixedSessions } = await getSettings();
  const phases = await db.phases.toArray();
  const from = start > today() ? start : today();
  const days = weekDays(start);
  const end = days[6];

  const existing = await db.tasks.where("date").between(start, end, true, true).toArray();
  const stale = existing.filter((t) => t.source === "auto" && !t.done && t.date >= from);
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
    out.push({ ...x, id: newId(), date: d, done: false, source: "auto" });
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

    // Sesiones fijas: en su día aunque no sea de entrenamiento y aunque se pase del máximo
    for (const f of fixedSessions) {
      const d = phaseDays.find((x) => x >= from && weekday(x) === f.weekday);
      if (!d || !f.blocks.length || kept.some((t) => t.date === d && t.refType === "class" && t.title === f.title)) continue;
      put(d, { block: f.blocks[0], title: f.title, minutes: f.minutes, refType: "class", split: f.blocks });
    }
    if (!avail.length) continue;

    // Minutos ya cubiertos en esta parte de la semana: lo conservado (hecho o añadido a mano) y las sesiones fijas
    const covered = (b: Block) => [...kept, ...out].filter((t) => phaseDays.includes(t.date))
      .reduce((s, t) => s + (taskBlocks(t)[b] ?? 0), 0);
    const target = (b: Block) => {
      const pb = p.blocks.find((x) => x.block === b);
      if (!pb?.minutesPerWeek) return { n: 0, minutes: 0 };
      const minutes = pb.minutesPerWeek / Math.max(1, pb.sessions ?? defaultSessions(b, pb.minutesPerWeek));
      const left = pb.minutesPerWeek * share - covered(b);
      return { n: Math.max(0, Math.round(left / minutes)), minutes };
    };

    // Reparte n sesiones repartidas por los días: prueba el día ideal y luego los más cercanos
    const spread = (xs: Draft[]) => xs.map((x, i) => {
      const ideal = Math.min(avail.length - 1, Math.round(((i + 0.5) * avail.length) / xs.length - 0.5));
      const order = [...avail.keys()].sort((a, b) => Math.abs(a - ideal) - Math.abs(b - ideal) || a - b);
      const d = order.map((k) => avail[k]).find((d) => fits(d, x.minutes));
      if (d) put(d, x); else unplaced.push(x.title);
      return d;
    });

    // Woodpecker primero: el ciclo tiene plazo fijo y el resto se coloca alrededor
    if (wp) {
      for (const d of avail) {
        if (kept.some((t) => t.date === d && t.refType === "woodpecker")) continue;
        if (fits(d, wp.minutes)) put(d, wp); else unplaced.push(`${wp.title} (${fmtDay(d)})`);
      }
    }

    const games = target("partidas"), analyses = target("analisis");
    const planned = spread(drafts(p, "partidas", games.minutes * games.n, games.n, avail[0]));
    // También las partidas que ya estaban (p. ej. una del club añadida a mano) llevan su análisis,
    // salvo si ya tienen uno ese día o el siguiente
    const analysedOn = (g: string) => kept.some((t) => t.block === "analisis" && (t.date === g || t.date === addDays(g, 1)));
    const keptGames = kept.filter((t) => t.block === "partidas" && phaseDays.includes(t.date) && t.date >= addDays(from, -1))
      .map((t) => t.date).filter((g) => !analysedOn(g));
    const gameDays = [...keptGames, ...planned.filter((d): d is string => !!d)].sort();
    const analysisDrafts = drafts(p, "analisis", analyses.minutes * analyses.n, analyses.n, avail[0]);
    // Análisis emparejados con cada partida: mismo día o el siguiente disponible
    const loose: Draft[] = [];
    analysisDrafts.forEach((a, i) => {
      const g = gameDays[i];
      if (!g) { loose.push(a); return; }
      const d = [g, ...avail.filter((x) => x > g)].slice(0, 2).find((d) => d >= from && fits(d, a.minutes));
      if (d) put(d, { ...a, title: "Analyse your last game" }); else loose.push(a);
    });
    spread(loose);

    for (const b of ["estrategia", "finales", "lectura"] as Block[]) {
      const t = target(b);
      spread(drafts(p, b, t.minutes * t.n, t.n, avail[0]));
    }

    // Sin ciclo en curso: mantenimiento con los minutos de táctica de la fase
    if (!wp) {
      const t = target("tactica");
      spread(drafts(p, "tactica", t.minutes * t.n, t.n, avail[0]));
    }

    const cards = target("aperturas");
    spread(drafts(p, "aperturas", cards.minutes * cards.n, cards.n, avail[0]));
  }

  await db.transaction("rw", db.tasks, async () => {
    await db.tasks.bulkDelete(stale.map((t) => t.id));
    await db.tasks.bulkAdd(out);
  });
  return { added: out.length, unplaced };
}

/** Genera la semana si aún no tiene tareas automáticas */
export async function ensureWeek(start = weekStart(today())) {
  const auto = await db.tasks.where("date").between(start, addDays(start, 6), true, true).filter((t) => t.source === "auto").count();
  if (!auto) await generateWeek(start);
}

/** Las tareas pendientes de días pasados pasan al siguiente día disponible con hueco (las diarias no) */
export async function rollover() {
  const t0 = today();
  const late = await db.tasks.where("date").below(t0).filter((t) => !t.done && !DAILY.has(t.refType ?? "")).toArray();
  if (!late.length) return;
  const { planDays } = await getSettings();
  const counts = new Map<string, number>();
  for (const t of await db.tasks.where("date").aboveOrEqual(t0).toArray()) counts.set(t.date, (counts.get(t.date) ?? 0) + 1);
  const candidates = Array.from({ length: 14 }, (_, i) => addDays(t0, i)).filter((d) => planDays.includes(weekday(d)));
  for (const t of late.sort((a, b) => a.date.localeCompare(b.date))) {
    const d = candidates.find((d) => (counts.get(d) ?? 0) < MAX_TASKS_PER_DAY) ?? candidates[0] ?? t0;
    counts.set(d, (counts.get(d) ?? 0) + 1);
    await db.tasks.update(t.id, { date: d });
  }
}

export async function addTask(t: Omit<Task, "id" | "done" | "source">) {
  await db.tasks.add({ ...t, id: newId(), done: false, source: "manual" });
}

/** Puzzles, tarjetas, partidas y libros llevan su propio tiempo; el resto se cronometra */
export async function startTask(t: Task, go: Go) {
  // Lectura o partida modelo: el libro activo de ese bloque, si lo hay (p. ej. Chernev en estrategia)
  const book = t.refType === "book" || t.refType === "model" ? await activeBook(t.block) : undefined;
  if (book) go({ book: book.id });
  else if (t.refType === "book") go("books");
  else if (t.refType === "concepts") go("concepts");
  else if (t.refType === "concept" && t.title.startsWith("Concept: ")) {
    // La ficha del concepto, con el cronómetro de la tarea en marcha (para un vídeo o lectura fuera de la app)
    const c = await ensureConcept(t.title.slice("Concept: ".length), t.block);
    await startTimer(t.block, t.title, t.id);
    go({ concept: c.id });
  }
  else if (t.refType === "woodpecker") go("woodpecker");
  else if (t.refType === "cards") go("openings");
  else if (t.refType === "analysis") go("games");      // el tiempo lo cuenta la pantalla de la partida
  // La clase se cronometra entera y al terminar se reparte entre sus bloques (ver TimerBar)
  else startTimer(t.block, t.title, t.id);
}
