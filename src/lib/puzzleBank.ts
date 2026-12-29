// Puzzles de Woodpecker 2: el conjunto 2 y la bolsa de la biblioteca (scripts/build-set2.mjs).
// Van en ficheros aparte que se cargan al arrancar (y quedan en caché para usar sin conexión), solo si la función está activa.

import { db, type Puzzle } from "./db";

/**
 * Woodpecker 2 (conjunto 2 y biblioteca): siempre en desarrollo; en producción solo si el build lleva VITE_WOODPECKER2=1.
 * Aun así, el conjunto 2 se activa a mano en Ajustes.
 */
export const WOODPECKER2 = import.meta.env.DEV || import.meta.env.VITE_WOODPECKER2 === "1";

/** Súbelo si cambian los ficheros (no debería: los ciclos guardan los ids) */
const BANK_VERSION = 1;

export async function ensureBank() {
  if (!WOODPECKER2) return;
  const v = (await db.localSettings.get("puzzleBank"))?.value;
  // Importar una copia vacía la tabla de puzzles: entonces hay que volver a cargarlos
  if (v === BANK_VERSION && await db.puzzles.where("setId").equals("pool").count()) return;
  const [s2, pool] = await Promise.all([import("../data/set2.json"), import("../data/pool.json")]);
  const tag = (ps: Puzzle[], setId: Puzzle["setId"]) => ps.map((p) => ({ ...p, setId }));
  await db.puzzles.bulkPut([...tag(s2.default, "s2"), ...tag(pool.default, "pool")]);
  await db.localSettings.put({ key: "puzzleBank", value: BANK_VERSION });
}
