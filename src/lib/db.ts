import Dexie, { type Table } from "dexie";
import dexieCloud from "dexie-cloud-addon";
import bundledPuzzles from "../data/puzzles.json";

// Base de datos v2, preparada para Dexie Cloud:
// - Claves de texto globalmente únicas (newId) o privadas por usuario ("#..."); nada de ++id ni claves numéricas.
// - Sin upgrade(): Dexie Cloud no admite migraciones en el cliente sobre tablas sincronizadas.
// La base antigua ("woodpecker") se importa una vez al arrancar (ver migrate.ts) y no se borra.

/**
 * URL de la base de Dexie Cloud (npx dexie-cloud create). Sin ella la app funciona solo en local.
 * Solo en builds de producción: en desarrollo nunca se sincroniza con los datos reales.
 */
export const CLOUD_URL: string | undefined = (import.meta.env.PROD && import.meta.env.VITE_DEXIE_CLOUD_URL) || undefined;

/** s1: el conjunto original (sin setId) · s2: Woodpecker 2 · pool: solo para la biblioteca */
export type SetId = "s1" | "s2" | "pool";

export interface Puzzle { id: string; fen: string; moves: string[]; rating: number; themes: string[]; setId?: SetId; }

export interface Attempt {
  id: string;
  puzzleId: string;
  cycle: number;                 // 0 en los intentos libres
  /** Conjunto del puzzle; sin él, el conjunto 1 */
  setId?: SetId;
  /** free: biblioteca (no cuenta para el ciclo) · cycle o sin campo: ciclo de Woodpecker */
  mode?: "free" | "cycle";
  correct: boolean;
  firstMoveCorrect: boolean;
  timeMs: number;
  firstMoveMs: number;
  failedAtPly?: number;
  date: string;
}

export interface Cycle {
  id: string;                    // `#c${n}` (conjunto 1) o `#s2c${n}`: privado por usuario
  n: number;                     // empieza en 1 en cada conjunto
  /** Sin él, el conjunto 1 */
  setId?: "s2";
  start: string;
  targetDays: number;
  order: string[];
  end?: string;
}

/** Repaso: puzzle fallado, error de partida o posición de apertura. No cuenta para el ciclo. */
export interface Review {
  id: string;
  kind: "puzzle" | "game" | "opening";
  refId: string;
  correct: boolean;
  timeMs: number;
  date: string;
}

/** Error (mistake/blunder) propio en una partida (análisis de Lichess o análisis guiado), convertido a puzzle */
export interface GameMistake {
  id: string;                    // `${gameId}-${ply}`
  gameId: string;
  ply: number;                   // índice de la jugada errónea (0 = 1. blancas)
  fen: string;                   // posición antes de la jugada previa del rival
  moves: [string, string];       // [jugada del rival (uci), mejor jugada (uci)]
  played: string;                // SAN de lo que jugaste
  best: string;                  // SAN de la mejor jugada
  judgment: "Mistake" | "Blunder";
  comment?: string;
  color: "white" | "black";
  opponent: string;
  speed: string;
  opening?: string;
  date: string;
  // Etiquetas del análisis guiado (opcionales: los importados de Lichess no las tienen)
  /** id en la tabla games, si la partida está guardada */
  gameRef?: string;
  phase?: GamePhase;
  theme?: string;
  cause?: MistakeCause;
  /** Segundos que te quedaban al pensar la jugada */
  clock?: number;
  /** Estabas ganando antes del error */
  winning?: boolean;
  /** Lo habías marcado como duda o momento crítico antes de mirar el motor */
  flagged?: boolean;
  /** false: guardado solo para las estadísticas, no sale en Repaso */
  inReview?: boolean;
  /** Candidato para el conjunto 2 de Woodpecker */
  toSet?: boolean;
}

export type GamePhase = "apertura" | "medio" | "final";
export type MistakeCause = "no-vi-la-amenaza" | "calculo" | "plan" | "tiempo" | "apertura" | "otro";

/** Ajuste sincronizado; la clave lleva "#" delante (privada por usuario) */
export interface Setting { key: string; value: unknown; }

// ---------- Aperturas ----------

export interface Repertoire {
  id: string;
  name: string;
  color: "white" | "black";
  created: string;
}

/** Una jugada del repertorio (tuya o del rival). Las posiciones se identifican por posKey (FEN sin contadores). */
export interface RepMove {
  id: string;
  repId: string;
  from: string;                  // posKey antes de la jugada
  to: string;                    // posKey después
  uci: string;
  san: string;
  comment?: string;
  created: string;
}

/** Tarjeta de repaso espaciado (FSRS): una por posición en la que te toca mover */
export interface OpeningCard {
  id: string;                    // `${repId}|${posKey}`
  repId: string;
  pos: string;                   // posKey
  due: string;                   // ISO
  stability: number;
  difficulty: number;
  scheduled_days: number;
  learning_steps: number;
  reps: number;
  lapses: number;
  state: number;
  last_review?: string;
  /** Primera vez que se repasó: limita las posiciones nuevas por día */
  introduced?: string;
}

export interface EvalLine { uci: string; cp?: number; mate?: number; pv: string[]; }   // cp/mate desde las blancas
/** Caché de evaluaciones (local, no se sincroniza) */
export interface CachedEval { fen: string; depth: number; lines: EvalLine[]; source: "cloud" | "local"; }

// ---------- Plan de entrenamiento ----------

export type Block = "tactica" | "partidas" | "analisis" | "estrategia" | "finales" | "aperturas" | "lectura";

export interface PhaseBlock {
  block: Block;
  minutesPerWeek: number;
  /** Sesiones por semana; sin indicar, una por cada ~45 min (táctica: cada ~15) */
  sessions?: number;
  resourceId?: string;
  /** De dónde salen las sesiones y con qué peso; sin indicar, el concepto de la semana (en el bloque de conceptos) */
  sources?: PhaseSource[];
  /** Qué toca cada semana en el bloque ("Albin: 4.Nf3 and 5.g3"…), una entrada por semana de contenido */
  notes?: string[];
}

/**
 * Fuente de las sesiones de un bloque. Las sesiones de la semana se reparten por peso entre las fuentes,
 * compensando de una semana a otra. concept: el concepto de la semana · book: un libro · theme: el maestro del mes.
 */
export interface PhaseSource {
  kind: "concept" | "book" | "theme";
  bookId?: string;
  weight: number;
  /** Qué toca cada semana con esta fuente ("Games 1–2"…); se desplaza con ella si una sesión se queda sin hacer */
  notes?: string[];
}

/** Tema por fechas en lugar de por semanas (fase 4: un maestro al mes) */
export interface PhaseTheme {
  start: string;
  end?: string;
  name: string;
  focus?: string;
  /** Libro de ese tema (Fischer en noviembre): sus sesiones lo abren */
  bookId?: string;
}

/** Fase del plan; fechas YYYY-MM-DD. Sin `end` no termina. */
export interface Phase {
  id: string;                    // `#ph${n}`
  name: string;
  start: string;
  end?: string;
  reviewDate?: string;
  blocks: PhaseBlock[];
  /**
   * Conceptos por semana de contenido (semanas de lunes a domingo; la 1 es la que contiene el inicio).
   * Cada entrada, un nombre o varios; "" deja la semana vacía.
   */
  concepts?: (string | string[])[];
  /** Bloque al que van los conceptos; sin indicar, estrategia */
  conceptBlock?: Block;
  themes?: PhaseTheme[];
  notes?: string;
}

export interface Task {
  id: string;
  date: string;                  // YYYY-MM-DD
  block: Block;
  title: string;
  minutes: number;
  /** Lo que abre "Start": "woodpecker", "cards", "game", "analysis", "concept", "model"… */
  refType?: string;
  refId?: string;
  /** Sesión fija repartida entre varios bloques (la clase del club): al terminarla se dice cuánto fue a cada uno */
  split?: Block[];
  done: boolean;
  source: "auto" | "manual";
  /**
   * Contenido que avanza semana a semana (`${faseId}:${bloque}:${fuente}`) y qué entrada es (`item`).
   * Si una sesión no se hace antes del domingo, pasa a la semana siguiente y el contenido se desplaza una semana.
   */
  stream?: string;
  item?: number;
  /** Concepto de la semana como tema de una sesión de libro (cuando el concepto no tiene sesión propia) */
  topicItem?: number;
  /** Conceptos que trata la sesión, para abrir su ficha */
  topics?: string[];
  /** Veces que ha pasado al día siguiente sin hacerse, y su día original */
  moved?: number;
  from?: string;
  /** Análisis: la tarea de la partida a la que va unido */
  after?: string;
}

/** Sesión fija semanal (p. ej. la clase del club), que el planificador coloca antes que nada */
export interface FixedSession {
  weekday: number;               // 0 = lunes
  title: string;
  minutes: number;
  /** Bloques de los que se descuenta, a partes iguales al planificar */
  blocks: Block[];
}

export interface TimeLog {
  id: string;
  start: string;                 // ISO
  end: string;
  minutes: number;
  block: Block;
  refType?: string;
  refId?: string;
  /** auto: tiempo activo en una pantalla · timer: cronómetro · manual: añadido a mano */
  source: "auto" | "timer" | "manual";
}

// ---------- Partidas ----------

export type AnalysisStatus = "pendiente" | "propio" | "motor" | "terminado";

export interface Game {
  id: string;                    // Lichess: `#li${lichessId}` (sin duplicados); resto: newId()
  source: "lichess" | "club" | "manual";
  lichessId?: string;
  pgn: string;
  date: string;                  // YYYY-MM-DD (o ISO si se conoce la hora)
  white: string;
  black: string;
  myColor: "white" | "black";
  result: "1-0" | "0-1" | "1/2-1/2" | "*";
  timeControl?: string;          // "600+5", "90+30"…
  speed: string;                 // blitz · rapid · classical · correspondence
  opening?: string;
  eco?: string;
  event?: string;
  round?: string;
  hasEvals: boolean;
  hasClocks: boolean;
  analysisStatus: AnalysisStatus;
  tags?: string[];
  created: string;               // ISO
  /** Stockfish jugada a jugada en la línea principal: [i] = posición tras i medias jugadas (0 = inicial) */
  engineEvals?: (EvalPoint | null)[];
  engineDepth?: number;
  /** El PGN tiene cambios tuyos (variantes, comentarios): avisar antes de sustituirlo */
  edited?: boolean;
}

export interface EvalPoint { cp?: number; mate?: number; /** mejor jugada (uci) */ best?: string; }

export type NoteKind = "critico" | "duda" | "plan";

/** Nota del análisis propio (sin motor) en una jugada de la línea principal */
export interface GameNote {
  id: string;
  gameId: string;                // id en la tabla games
  ply: number;                   // 0 = antes de la primera jugada
  kind: NoteKind;
  text: string;
  created: string;
}

// ---------- Libros ----------

/**
 * Etiquetas tuyas, sin reglas: activo (lo lees ahora, puede haber varios) · en-cola · consulta · terminado.
 * Qué libros usa cada fase y con qué peso lo dicen sus fuentes (PhaseSource); un libro terminado deja de recibir sesiones.
 */
export type BookStatus = "activo" | "en-cola" | "terminado" | "consulta";

export interface Book {
  id: string;
  title: string;
  author?: string;
  /** Bloque al que cuenta su tiempo */
  block: Block;
  status: BookStatus;
  /** Orden en la cola de su bloque */
  order: number;
  /** El PDF vive en este dispositivo (OPFS), nunca en la base ni en la nube: aquí solo su nombre */
  fileName?: string;
  pageCount?: number;
  currentPage: number;
  currentChapter?: string;
  notes?: string;
  created: string;
  finished?: string;
}

/** Estudio en el tablero mientras se lee un libro (una partida del libro, una posición…), con variantes y comentarios */
export interface BookStudy {
  id: string;
  bookId: string;
  title: string;
  /** Página del libro donde está */
  page?: number;
  pgn: string;
  created: string;
  updated: string;
}

// ---------- Conceptos ----------

/** Un concepto para estudiar (cadenas de peones, Lucena…). Las fases lo planean por su nombre, una semana cada uno. */
export interface Concept {
  id: string;
  name: string;
  /** Bloque al que cuenta su tiempo */
  block: Block;
  /** Familia dentro del bloque: "Pawn structure", "Rook endings"… */
  category: string;
  /** Resumen con las ideas clave, escrito por ti */
  summary?: string;
  created: string;
  updated?: string;
}

/** Lo aprendido de una fuente (un vídeo, un capítulo, la clase) sobre un concepto */
export interface ConceptNote {
  id: string;
  conceptId: string;
  source?: string;
  url?: string;
  text: string;
  created: string;
}

/** PDF guardado en la base local, solo donde el navegador no deja escribir en OPFS */
export interface BookFile { id: string; data: Blob; }

class WoodpeckerDB extends Dexie {
  attempts!: Table<Attempt, string>;
  cycles!: Table<Cycle, string>;
  reviews!: Table<Review, string>;
  gameMistakes!: Table<GameMistake, string>;
  settings!: Table<Setting, string>;
  repertoires!: Table<Repertoire, string>;
  repMoves!: Table<RepMove, string>;
  cards!: Table<OpeningCard, string>;
  phases!: Table<Phase, string>;
  tasks!: Table<Task, string>;
  timeLogs!: Table<TimeLog, string>;
  games!: Table<Game, string>;
  gameNotes!: Table<GameNote, string>;
  books!: Table<Book, string>;
  bookStudies!: Table<BookStudy, string>;
  concepts!: Table<Concept, string>;
  conceptNotes!: Table<ConceptNote, string>;
  // Solo locales:
  /** Set de puzzles; es el mismo en todos los dispositivos (va en el código) y viaja en las copias */
  puzzles!: Table<Puzzle, string>;
  localSettings!: Table<Setting, string>;
  evals!: Table<CachedEval, string>;
  bookFiles!: Table<BookFile, string>;

  constructor() {
    super(CLOUD_URL ? "woodpecker-sync" : "woodpecker-local", { addons: CLOUD_URL ? [dexieCloud] : [] });
    this.version(1).stores({
      attempts: "id, puzzleId, cycle, date",
      cycles: "id, n",
      reviews: "id, [kind+refId], date",
      gameMistakes: "id, gameId, date",
      settings: "key",
      repertoires: "id",
      repMoves: "id, repId, [repId+from], [repId+to]",
      cards: "id, repId, due",
      puzzles: "id",
      localSettings: "key",
      evals: "fen",
    });
    // Solo añade tablas: los datos de la versión 1 siguen valiendo tal cual
    this.version(2).stores({
      phases: "id, start",
      tasks: "id, date",
      timeLogs: "id, start, block",
    });
    this.version(3).stores({
      games: "id, lichessId, date, analysisStatus",
    });
    this.version(4).stores({
      gameNotes: "id, gameId",
    });
    // puzzles es local: añadir el índice no toca nada sincronizado
    this.version(5).stores({
      puzzles: "id, setId",
    });
    this.version(6).stores({
      books: "id, status",
      bookFiles: "id",
    });
    this.version(7).stores({
      bookStudies: "id, bookId",
    });
    this.version(8).stores({
      concepts: "id, block",
      conceptNotes: "id, conceptId",
    });
    if (CLOUD_URL) {
      this.cloud.configure({
        databaseUrl: CLOUD_URL,
        requireAuth: false,
        unsyncedTables: ["puzzles", "localSettings", "evals", "bookFiles"],
      });
    }
    this.on("ready", async () => {
      if (!(await this.puzzles.count())) await this.puzzles.bulkPut(bundledPuzzles);
    });
  }
}
export const db = new WoodpeckerDB();

/** Identificador aleatorio de 20 caracteres. No usa crypto.randomUUID, que falta fuera de https. */
export function newId() {
  const abc = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
  return Array.from(crypto.getRandomValues(new Uint8Array(20)), (b) => abc[b % 62]).join("");
}

/** Identificador estable a partir de un texto (FNV-1a de 2×32 bits): misma entrada, mismo id en cualquier dispositivo */
export function stableId(prefix: string, text: string) {
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) ^ (h2 >>> 13);
  }
  return `${prefix}${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}

export const cycleId = (n: number, setId?: "s2") => (setId ? `#${setId}c${n}` : `#c${n}`);
