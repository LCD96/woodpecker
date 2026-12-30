// Bloques de entrenamiento, fechas de la semana y fases del plan.

import { db, type Block, type Phase } from "./db";
import { dayKey } from "./stats";

/** `icon`: pieza de ajedrez como texto; análisis y lectura no tienen pieza y se dibujan en SVG (BlockIcon) */
export const BLOCKS: { id: Block; label: string; icon?: string }[] = [
  { id: "tactica", label: "Tactics", icon: "♞" },
  { id: "partidas", label: "Games", icon: "♟" },
  { id: "analisis", label: "Analysis", icon: "🔍" },
  { id: "estrategia", label: "Strategy", icon: "♜" },
  { id: "finales", label: "Endgames", icon: "♚" },
  { id: "aperturas", label: "Openings", icon: "♝" },
  { id: "lectura", label: "Reading", icon: "📖" },
];
export const blockLabel = (b: Block) => BLOCKS.find((x) => x.id === b)?.label ?? b;

// ---------- Fechas (YYYY-MM-DD, hora local) ----------

export const parseDay = (k: string) => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); };
export const addDays = (k: string, n: number) => { const d = parseDay(k); d.setDate(d.getDate() + n); return dayKey(d); };
export const today = () => dayKey(new Date());
/** 0 = lunes … 6 = domingo */
export const weekday = (k: string) => (parseDay(k).getDay() + 6) % 7;
export const weekStart = (k: string) => addDays(k, -weekday(k));
export const weekDays = (start: string) => Array.from({ length: 7 }, (_, i) => addDays(start, i));
export const fmtDay = (k: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" }) =>
  parseDay(k).toLocaleDateString("en-US", opts);
export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

// ---------- Fases ----------

const CHERNEV = "#bk-chernev", STEAN = "#bk-stean", SILMAN = "#bk-silman", FISCHER = "#bk-fischer";
const CARDS_ONLY = "Card review only";

/**
 * Plan inicial. Solo se crea en una instalación nueva (ensurePhases): en una base que ya tiene fases
 * se editan a mano en Phases. Los conceptos usan los nombres de la biblioteca (concepts.ts).
 */
export const DEFAULT_PHASES: Phase[] = [
  {
    id: "#ph1", name: "Slow games", start: "2027-01-04", end: "2027-02-28", reviewDate: "2027-03-01",
    blocks: [
      { block: "tactica", minutesPerWeek: 90,
        // Empieza con el conjunto 2: los ciclos 4 y 5 del conjunto 1 se hacen antes, con la versión anterior de la app
        notes: ["Start Woodpecker set 2, cycle 1 (28 days)", "Set 2 cycle 1", "Set 2 cycle 1", "Set 2 cycle 1",
          "Set 2 cycle 2 (21 days)", "Set 2 cycle 2", "Set 2 cycle 2", "Set 2 cycle 3 (14 days)"] },
      { block: "partidas", minutesPerWeek: 120, sessions: 3 },
      { block: "analisis", minutesPerWeek: 60, sessions: 3 },
      { block: "estrategia", minutesPerWeek: 90, sessions: 2, sources: [
        { kind: "concept", weight: 1 },
        { kind: "book", bookId: CHERNEV, weight: 1, notes: ["Games 1–2", "Games 3–4", "Games 5–6", "Games 7–8", "Games 9–10",
          "Games 11–12", "Games 13–14", "Games 15–16 (and prepare the review)"] },
      ] },
      { block: "aperturas", minutesPerWeek: 45, sessions: 3,
        notes: ["Albin Countergambit: main idea and Lasker trap", "Albin: 4.Nf3 and 5.g3", "Albin: 5.a3 and review", CARDS_ONLY,
          "Petrov Defence: golden rule (3.Nxe5 d6) and 5.d4", "Petrov: 5.Nc3 and 5.Qe2", "Petrov: Steinitz 3.d4, 3.Bc4 and 3.Nc3", CARDS_ONLY] },
    ],
    concepts: ["Pawn chains", "Outposts and weak squares", "Isolated queen's pawn", "Open files, 7th rank and minority attack",
      "Opposite-side castling and king attack", "Passed pawns and majorities", "Review", "Review"],
    notes: "3 games a week at 15+10 or slower (Lichess or club), each with the guided analysis. "
      + "Session A = concept of the week, session B = Chernev games (guess the move when possible). "
      + "Review week 7: the concepts that came up most in your games.",
  },
  {
    id: "#ph2", name: "Endgames", start: "2027-03-02", end: "2027-05-02", reviewDate: "2027-05-03", conceptBlock: "finales",
    blocks: [
      { block: "tactica", minutesPerWeek: 60 },
      { block: "partidas", minutesPerWeek: 120, sessions: 3 },
      { block: "analisis", minutesPerWeek: 60, sessions: 3 },
      { block: "estrategia", minutesPerWeek: 45, sessions: 1, sources: [
        { kind: "book", bookId: CHERNEV, weight: 1, notes: Array.from({ length: 9 }, (_, i) => `Game ${17 + i}`) },
      ] },
      { block: "finales", minutesPerWeek: 90, sessions: 2, sources: [
        { kind: "concept", weight: 1 },
        { kind: "book", bookId: SILMAN, weight: 1 },
      ] },
      { block: "aperturas", minutesPerWeek: 45, sessions: 3,
        notes: ["Vienna Gambit", "Vienna Gambit", CARDS_ONLY, "Caro-Kann: Advance Variation", "Caro-Kann: Advance Variation", CARDS_ONLY,
          "Sicilian: Grand Prix Attack", "Sicilian: Grand Prix Attack", CARDS_ONLY] },
    ],
    // Una o dos ideas por semana, las que van juntas; el zugzwang sale con la triangulación
    concepts: [["Opposition", "Rule of the square"], ["Key squares", "Triangulation"], "Lucena position", "Philidor position",
      ["Active rook", "Rook behind the passed pawn"], ["Pawn races", "Outside passed pawn"],
      ["Bishop vs knight endings", "Wrong-coloured bishop"], "Queen vs pawn on the 7th", "Review"],
    notes: "Endgame sessions: the Class B and Class A sections of Silman, then practise the key positions against Stockfish. "
      + "Review week: the endgames that came up in your own games.",
  },
  {
    id: "#ph3", name: "Strategy", start: "2027-05-04", end: "2027-07-04", reviewDate: "2027-07-05",
    blocks: [
      { block: "tactica", minutesPerWeek: 60 },
      { block: "partidas", minutesPerWeek: 120, sessions: 3 },
      { block: "analisis", minutesPerWeek: 60, sessions: 3 },
      // Sin sesión propia del concepto: es el tema de las dos (capítulo de Stean y partida de Chernev)
      { block: "estrategia", minutesPerWeek: 90, sessions: 2, sources: [
        { kind: "book", bookId: STEAN, weight: 1 },
        { kind: "book", bookId: CHERNEV, weight: 1, notes: Array.from({ length: 8 }, (_, i) => `Game ${26 + i}`) },
      ] },
      { block: "finales", minutesPerWeek: 45, sessions: 1, sources: [{ kind: "book", bookId: SILMAN, weight: 1 }] },
      { block: "aperturas", minutesPerWeek: 30, sessions: 3 },
    ],
    concepts: ["Good and bad bishops", "The bishop pair", "Space advantage", "Prophylaxis", "When to exchange pieces",
      "Converting an advantage", ["Doubled pawns", "Backward pawns"], "Review", "Review"],
    notes: "Weeks 5 and 6 target converting winning positions. After Chernev, session B is guess the move with model games of the week's concept. "
      + "Openings: card review; maybe add the Sicilian Dragon or the King's Indian.",
  },
  {
    id: "#ph4", name: "Master games", start: "2027-07-06", reviewDate: "2027-10-04",
    blocks: [
      { block: "tactica", minutesPerWeek: 60 },
      { block: "partidas", minutesPerWeek: 120, sessions: 3 },
      { block: "analisis", minutesPerWeek: 60, sessions: 3 },
      { block: "estrategia", minutesPerWeek: 90, sessions: 2, sources: [{ kind: "theme", weight: 1 }] },
      { block: "finales", minutesPerWeek: 30, sessions: 1 },
      { block: "aperturas", minutesPerWeek: 30, sessions: 3 },
    ],
    themes: [
      { start: "2027-07-06", end: "2027-07-31", name: "Paul Morphy", focus: "Development and open games (fits my 1.e4 e5 play)" },
      { start: "2027-08-01", end: "2027-08-31", name: "José Raúl Capablanca", focus: "Simplicity, exchanges and endgames" },
      { start: "2027-09-01", end: "2027-09-30", name: "Mikhail Tal", focus: "Attack and sacrifices: when they work and when they don't" },
      { start: "2027-10-01", end: "2027-10-31", name: "Tigran Petrosian / Anatoly Karpov", focus: "Prophylaxis and positional play" },
      { start: "2027-11-01", end: "2027-11-30", name: "Bobby Fischer", focus: "Clarity: My 60 Memorable Games", bookId: FISCHER },
    ],
    notes: "Two games of the month's master a week, guess the move. Endgames: maintenance practice against Stockfish. "
      + "A review every 2–3 months.",
  },
];

/**
 * Crea las fases iniciales si no hay ninguna. Ids fijos: si otro dispositivo ya las creó,
 * la sincronización las une en lugar de duplicarlas.
 */
export async function ensurePhases() {
  if (await db.phases.count()) return;
  await db.phases.bulkPut(DEFAULT_PHASES);
}

export const phaseOn = (phases: Phase[], day: string) =>
  phases.find((p) => p.start <= day && (!p.end || day <= p.end));

/** Semana de la fase (0 = la primera): semanas de lunes a domingo, la primera es la que contiene el inicio */
export const phaseWeek = (p: Phase, day: string) =>
  Math.round((+parseDay(weekStart(day)) - +parseDay(weekStart(p.start))) / (7 * 86400000));

export const phaseWeeks = (p: Phase) => p.end ? phaseWeek(p, p.end) + 1 : undefined;

/** Primer día de la semana `w` de la fase (la primera empieza el día de inicio) */
export const phaseWeekStart = (p: Phase, w: number) => (w ? addDays(weekStart(p.start), w * 7) : p.start);

export const conceptBlockOf = (p: Phase): Block => p.conceptBlock ?? "estrategia";

/** Conceptos de una entrada del plan de la fase (una semana de contenido) */
export const conceptsAt = (p: Phase, item: number): string[] => {
  const x = p.concepts?.[item];
  return (Array.isArray(x) ? x : x ? [x] : []).map((s) => s.trim()).filter(Boolean);
};

/** Conceptos de la semana del calendario, sin retrasos (los retrasos los sabe planner.weekContent) */
export const conceptOn = (p: Phase, day: string) => conceptsAt(p, phaseWeek(p, day));

export const themeOn = (p: Phase, day: string) => p.themes?.find((t) => t.start <= day && (!t.end || day <= t.end));

export const blockNote = (p: Phase, block: Block, item: number) =>
  p.blocks.find((b) => b.block === block)?.notes?.[item]?.trim() || undefined;

/** Semana de "solo repasar tarjetas": no hay contenido nuevo de aperturas */
export const isCardsOnly = (note?: string) => !note || /^card review only$/i.test(note.trim());

/** Minutos objetivo de la semana por bloque; si cambia de fase a mitad de semana, cada una aporta su parte */
export function weekTargets(phases: Phase[], start: string) {
  const out: Partial<Record<Block, number>> = {};
  for (const d of weekDays(start)) {
    for (const b of phaseOn(phases, d)?.blocks ?? []) out[b.block] = (out[b.block] ?? 0) + b.minutesPerWeek / 7;
  }
  return out;
}

export async function nextPhaseId() {
  const ns = (await db.phases.toCollection().primaryKeys()).map((k) => Number(String(k).replace("#ph", "")) || 0);
  return `#ph${Math.max(0, ...ns) + 1}`;
}
