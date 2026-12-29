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

const SLOW_GAMES: Phase["blocks"] = [
  { block: "partidas", minutesPerWeek: 120, sessions: 3 },
  { block: "analisis", minutesPerWeek: 60, sessions: 3 },
  { block: "estrategia", minutesPerWeek: 90, sessions: 2 },
  { block: "tactica", minutesPerWeek: 60 },
  { block: "aperturas", minutesPerWeek: 30, sessions: 3 },
];

/** Plan inicial (PLAN_APP.md). Solo la fase 1 trae minutos del plan; las demás son un punto de partida editable. */
export const DEFAULT_PHASES: Phase[] = [
  {
    id: "#ph1", name: "Slow games", start: "2026-12-30", end: "2027-02-21", reviewDate: "2027-02-22",
    blocks: SLOW_GAMES,
    concepts: ["Pawn chains", "Outposts and weak squares", "Isolated queen's pawn",
      "Open files, 7th rank and minority attack", "Opposite-side castling and king attack",
      "Passed pawns and majorities", "Review", "Review"],
  },
  {
    id: "#ph2", name: "Endgames", start: "2027-02-23", end: "2027-04-25", reviewDate: "2027-04-26",
    blocks: [
      { block: "partidas", minutesPerWeek: 120, sessions: 3 },
      { block: "analisis", minutesPerWeek: 60, sessions: 3 },
      { block: "finales", minutesPerWeek: 90, sessions: 2 },
      { block: "tactica", minutesPerWeek: 60 },
      { block: "aperturas", minutesPerWeek: 30, sessions: 3 },
    ],
  },
  {
    id: "#ph3", name: "Strategy", start: "2027-04-27", end: "2027-06-27", reviewDate: "2027-06-28",
    blocks: SLOW_GAMES,
  },
  {
    id: "#ph4", name: "Master games", start: "2027-06-29",
    blocks: SLOW_GAMES,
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

/** Semana de la fase (0 = la primera) */
export const phaseWeek = (p: Phase, day: string) =>
  Math.floor((+parseDay(day) - +parseDay(p.start)) / (7 * 86400000));

export const phaseWeeks = (p: Phase) => p.end ? phaseWeek(p, p.end) + 1 : undefined;

export const conceptOn = (p: Phase, day: string) => p.concepts?.[phaseWeek(p, day)];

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
