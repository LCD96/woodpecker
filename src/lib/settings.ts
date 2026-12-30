import { useLiveQuery } from "dexie-react-hooks";
import { db, type FixedSession } from "./db";
import { LOCAL_KEYS } from "./migrate";

export interface Settings {
  dailyGoalMin: number;
  lichessUser?: string;
  /** Solo en este dispositivo */
  lichessToken?: string;
  // Aperturas
  explorerRatings: number[];
  explorerSpeeds: string[];
  /** Pérdida de probabilidad de victoria (0..1) a partir de la cual una jugada fuera del repertorio es un error */
  openingTolerance: number;
  newCardsPerDay: number;
  /** De vez en cuando el rival juega algo fuera del repertorio en el entrenamiento */
  openingBonus: boolean;
  // Planificador
  /** Días en que se puede entrenar: 0 = lunes … 6 = domingo */
  planDays: number[];
  maxMinutesPerDay: number;
  /** Sesiones fijas cada semana: la clase del club */
  fixedSessions: FixedSession[];
  // Partidas
  /** Ritmos que se importan de Lichess */
  lichessSpeeds: string[];
  /** Tu nombre tal como sale en los PGN del club, para saber con qué color jugaste */
  otbNames: string[];
  /** Hasta dónde llegó la última importación de Lichess (ms) */
  lichessImportedUntil?: number;
  /** Profundidad de Stockfish al analizar una partida entera */
  analysisDepth: number;
  // Woodpecker 2
  /** Conjunto que se entrena en Woodpecker */
  activeSet: "s1" | "s2";
  /** Días de cada ciclo del conjunto 2 */
  s2Deadlines: number[];
  /** Rango fijo del calentamiento; sin él, se calcula con tu rating estimado */
  warmupRange?: [number, number];
}

const DEFAULTS: Settings = {
  dailyGoalMin: 30,
  explorerRatings: [1400, 1600, 1800],
  explorerSpeeds: ["blitz", "rapid", "classical"],
  openingTolerance: 0.05,
  newCardsPerDay: 10,
  openingBonus: true,
  planDays: [0, 1, 2, 3, 4, 5, 6],
  maxMinutesPerDay: 90,
  // La clase del club es tiempo aparte: su día se quita de los días de entrenamiento en lugar de planearla
  fixedSessions: [],
  lichessSpeeds: ["rapid", "classical"],
  otbNames: [],
  analysisDepth: 14,
  activeSet: "s1",
  s2Deadlines: [28, 21, 14, 10, 7, 5],
};

export async function getSettings(): Promise<Settings> {
  const rows = [...await db.settings.toArray(), ...await db.localSettings.where("key").anyOf([...LOCAL_KEYS]).toArray()];
  return { ...DEFAULTS, ...Object.fromEntries(rows.map((r) => [r.key.replace(/^#/, ""), r.value])) };
}

export async function setSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
  // Los sincronizados llevan "#": clave privada por usuario en Dexie Cloud
  const [table, k] = LOCAL_KEYS.has(key) ? [db.localSettings, key] : [db.settings, `#${key}`];
  if (value === undefined) await table.delete(k);
  else await table.put({ key: k, value });
}

export function useSettings(): Settings {
  return useLiveQuery(getSettings, [], DEFAULTS);
}
