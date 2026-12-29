import { useLiveQuery } from "dexie-react-hooks";
import { db, type Puzzle } from "./db";
import { MISTAKE_PREFIX } from "./cycles";

/** Mapa id -> puzzle de este dispositivo, con los errores de partidas del conjunto 2 (undefined mientras carga) */
export function usePuzzleMap(): Map<string, Puzzle> | undefined {
  return useLiveQuery(async () => {
    const own = (await db.gameMistakes.toArray()).map((m): Puzzle =>
      ({ id: MISTAKE_PREFIX + m.id, fen: m.fen, moves: m.moves, rating: 0, themes: m.theme ? [m.theme] : [], setId: "s2" }));
    return new Map([...await db.puzzles.toArray(), ...own].map((p) => [p.id, p]));
  }, []);
}
