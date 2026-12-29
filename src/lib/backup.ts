import {
  db, type Attempt, type Cycle, type GameMistake, type OpeningCard, type Phase, type Puzzle, type Repertoire, type RepMove, type Review,
  type Book, type BookStudy, type Concept, type ConceptNote, type Game, type GameNote, type Setting, type Task, type TimeLog,
} from "./db";
import { MISTAKE_PREFIX } from "./cycles";
import { normalize, writeAll, type RawData } from "./migrate";
import { ensureBank } from "./puzzleBank";

navigator.storage?.persist?.();

export interface Backup {
  version: 1 | 2 | 3 | 4 | 5;
  exportedAt: string;
  attempts: Attempt[];
  cycles: Cycle[];
  reviews?: Review[];
  gameMistakes?: GameMistake[];
  settings?: Setting[];
  puzzles?: Puzzle[];          // v3: el set de puzzles, para que el ciclo sea el mismo en el otro dispositivo
  repertoires?: Repertoire[];  // v4: aperturas
  repMoves?: RepMove[];
  cards?: OpeningCard[];
  phases?: Phase[];            // v5: plan de entrenamiento
  tasks?: Task[];
  timeLogs?: TimeLog[];
  games?: Game[];              // v5: partidas (PGN)
  gameNotes?: GameNote[];
  books?: Book[];              // sin los PDF: se quedan en cada dispositivo
  bookStudies?: BookStudy[];
  concepts?: Concept[];
  conceptNotes?: ConceptNote[];
}

export interface BackupSummary {
  cycle?: number;
  cycleSet?: "s2";
  cycleDone: number;
  cycleTotal: number;
  attempts: number;
  reviews: number;
  gameMistakes: number;
  puzzles?: number;
  repMoves?: number;
  tasks?: number;
  timeLogs?: number;
  games?: number;
  lastActivity?: string;
}

export function summarizeBackup(b: Omit<Backup, "version" | "exportedAt">): BackupSummary {
  // El último ciclo empezado, de cualquier conjunto
  const cur = [...b.cycles].sort((x, y) => x.start.localeCompare(y.start)).at(-1);
  const dates = [...b.attempts, ...(b.reviews ?? [])].map((x) => x.date).sort();
  return {
    cycle: cur?.n,
    cycleSet: cur?.setId,
    cycleDone: cur ? new Set(b.attempts.filter((a) => a.cycle === cur.n && a.mode !== "free" && a.setId === cur.setId).map((a) => a.puzzleId)).size : 0,
    cycleTotal: cur?.order.length ?? 0,
    attempts: b.attempts.length,
    reviews: b.reviews?.length ?? 0,
    gameMistakes: b.gameMistakes?.length ?? 0,
    puzzles: b.puzzles?.length,
    repMoves: b.repMoves?.length,
    tasks: b.tasks?.length,
    timeLogs: b.timeLogs?.length,
    games: b.games?.length,
    lastActivity: dates.at(-1),
  };
}

export async function localBackup(): Promise<Backup> {
  return {
    version: 5,
    exportedAt: new Date().toISOString(),
    attempts: await db.attempts.toArray(),
    cycles: await db.cycles.toArray(),
    reviews: await db.reviews.toArray(),
    gameMistakes: await db.gameMistakes.toArray(),
    // El token de Lichess está en localSettings y no se exporta
    settings: await db.settings.toArray(),
    // La bolsa de la biblioteca viene con la app; el conjunto 2 sí va, porque sus ciclos guardan los ids
    puzzles: (await db.puzzles.toArray()).filter((p) => p.setId !== "pool"),
    repertoires: await db.repertoires.toArray(),
    repMoves: await db.repMoves.toArray(),
    cards: await db.cards.toArray(),
    phases: await db.phases.toArray(),
    tasks: await db.tasks.toArray(),
    timeLogs: await db.timeLogs.toArray(),
    games: await db.games.toArray(),
    gameNotes: await db.gameNotes.toArray(),
    books: await db.books.toArray(),
    bookStudies: await db.bookStudies.toArray(),
    concepts: await db.concepts.toArray(),
    conceptNotes: await db.conceptNotes.toArray(),
  };
}

export const canShareFiles = () =>
  !!navigator.canShare?.({ files: [new File(["{}"], "x.json", { type: "application/json" })] });

/** "share": menú de compartir del sistema (Drive, correo…); "download": guarda el fichero */
export async function exportData(mode: "download" | "share" = "download") {
  const data = await localBackup();
  const file = new File([JSON.stringify(data)], `woodpecker-${data.exportedAt.slice(0, 16).replace(":", "")}.json`,
                        { type: "application/json" });

  // En el móvil, el menú de compartir permite guardarlo en Archivos, Drive, enviarlo por correo...
  if (mode === "share") {
    await navigator.share({ files: [file], title: "Woodpecker backup" });
  } else {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    a.click();
  }
}

export async function readBackup(file: File): Promise<Backup> {
  let data: Backup;
  try { data = JSON.parse(await file.text()); } catch { throw new Error("This file isn't a Woodpecker backup"); }
  if (![1, 2, 3, 4, 5].includes(data?.version) || !Array.isArray(data.attempts) || !Array.isArray(data.cycles)) {
    throw new Error("Unsupported or damaged backup file");
  }
  // Todos los puzzles del ciclo deben existir en el set que quedará tras importar
  if (data.puzzles) {
    const ids = new Set(data.puzzles.map((p) => p.id));
    // Los errores de partidas del conjunto 2 no son puzzles: viven en gameMistakes
    if (data.cycles.some((c) => c.order.some((id) => !ids.has(id) && !id.startsWith(MISTAKE_PREFIX)))) throw new Error("Backup is missing puzzles from its cycles");
  }
  return data;
}

/** Sustituye los datos de este dispositivo (y de la nube, si hay sesión) por los de la copia */
export async function restoreBackup(data: Backup) {
  await writeAll(normalize(data as unknown as RawData), true);
  await ensureBank();
}
