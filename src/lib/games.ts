// Almacén de partidas: importación incremental de Lichess (sin duplicados), PGN del club y partidas introducidas a mano.

import { db, newId, stableId, type Game, type TimeLog } from "./db";
import { getSettings, setSetting } from "./settings";
import { parseHeaders, splitGames } from "./pgn/tree";
import { today, weekStart } from "./plan";

const LICHESS = "https://lichess.org";

export const lichessGameId = (id: string) => `#li${id}`;
export const lichessUrl = (g: Game) => (g.lichessId ? `${LICHESS}/${g.lichessId}${g.myColor === "black" ? "/black" : ""}` : undefined);

/** Puntos de la partida para ti: 1, ½ o 0; undefined si no terminó */
export function myScore(g: Pick<Game, "result" | "myColor">) {
  if (g.result === "1/2-1/2") return 0.5;
  if (g.result === "*") return undefined;
  return (g.result === "1-0") === (g.myColor === "white") ? 1 : 0;
}
export const opponent = (g: Game) => (g.myColor === "white" ? g.black : g.white);

/** Ritmo a partir de la cabecera TimeControl ("600+5"), con el mismo corte que Lichess (40 jugadas) */
export function speedOf(tc?: string) {
  const m = tc?.match(/^(\d+)(?:\+(\d+))?/);
  if (!m) return "classical";
  const est = Number(m[1]) + 40 * Number(m[2] ?? 0);
  return est < 180 ? "bullet" : est < 480 ? "blitz" : est < 1500 ? "rapid" : "classical";
}

export const hasEvals = (pgn: string) => pgn.includes("[%eval");
const hasClocks = (pgn: string) => pgn.includes("[%clk");
const pgnDate = (d?: string) => {
  const m = d?.match(/^(\d{4})\.(\d{2})\.(\d{2})$/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : today();
};
const RESULTS = ["1-0", "0-1", "1/2-1/2", "*"] as const;

// ---------- Lichess ----------

interface LichessGame {
  id: string;
  variant: string;
  speed: string;
  status: string;
  createdAt: number;
  lastMoveAt?: number;
  players: Record<"white" | "black", { user?: { name: string; id: string }; aiLevel?: number }>;
  winner?: "white" | "black";
  opening?: { eco: string; name: string };
  clock?: { initial: number; increment: number };
  pgn: string;
}

const UNFINISHED = new Set(["created", "started", "aborted", "noStart"]);

function fromLichess(g: LichessGame, me: string): Game | undefined {
  if (g.variant !== "standard" || UNFINISHED.has(g.status)) return;
  const myColor = g.players.white.user?.id === me ? "white" : g.players.black.user?.id === me ? "black" : undefined;
  if (!myColor) return;
  const name = (c: "white" | "black") => g.players[c].user?.name ?? (g.players[c].aiLevel ? `Stockfish level ${g.players[c].aiLevel}` : "Anonymous");
  return {
    id: lichessGameId(g.id), source: "lichess", lichessId: g.id, pgn: g.pgn,
    date: new Date(g.createdAt).toISOString(), white: name("white"), black: name("black"), myColor,
    result: g.winner === "white" ? "1-0" : g.winner === "black" ? "0-1" : "1/2-1/2",
    timeControl: g.clock ? `${g.clock.initial}+${g.clock.increment}` : undefined,
    speed: g.speed, opening: g.opening?.name, eco: g.opening?.eco,
    hasEvals: hasEvals(g.pgn), hasClocks: hasClocks(g.pgn),
    analysisStatus: "pendiente", created: new Date().toISOString(),
  };
}

/** El export de una partida responde JSON; el de varias, NDJSON (una por línea) */
async function lichessFetch(path: string, params: Record<string, string>, accept = "application/x-ndjson") {
  const { lichessToken } = await getSettings();
  // Sin caché: tras pedir el análisis, la misma URL tiene que devolver la versión nueva
  const res = await fetch(`${LICHESS}${path}?${new URLSearchParams(params)}`, {
    cache: "no-store",
    headers: { Accept: accept, ...(lichessToken ? { Authorization: `Bearer ${lichessToken}` } : {}) },
  });
  if (res.status === 404 && !lichessToken) throw new Error("Lichess refused the anonymous export. In Settings, disconnect and use \"Log in with Lichess\" instead.");
  if (!res.ok) throw new Error(res.status === 429 ? "Lichess rate limit, try again in a minute" : `Lichess error ${res.status}`);
  return (await res.text()).split("\n").filter(Boolean).map((l) => JSON.parse(l) as LichessGame);
}

// literate: Lichess añade al PGN las marcas ?!/?/??, el comentario "Blunder. X was best." y la línea buena
const GAME_PARAMS = { evals: "true", clocks: "true", opening: "true", literate: "true", pgnInJson: "true" };

/**
 * Trae las partidas nuevas desde la última importación, en los ritmos de Ajustes.
 * Las que ya están no se tocan (pueden tener tu análisis); usa refreshFromLichess para traer evaluaciones nuevas.
 */
export async function importLichess() {
  const { lichessUser, lichessSpeeds, lichessImportedUntil } = await getSettings();
  if (!lichessUser) throw new Error("Connect your Lichess account in Settings first");
  const games = await lichessFetch(`/api/games/user/${encodeURIComponent(lichessUser)}`, {
    ...GAME_PARAMS, perfType: lichessSpeeds.join(","), ...(lichessImportedUntil ? { since: String(lichessImportedUntil + 1) } : {}),
  });
  const me = lichessUser.toLowerCase();
  const parsed = games.flatMap((g) => fromLichess(g, me) ?? []);
  const have = new Set(await db.games.where("lichessId").anyOf(parsed.map((g) => g.lichessId!)).primaryKeys());
  const fresh = parsed.filter((g) => !have.has(g.id));
  await db.games.bulkAdd(fresh);
  await logGameTime(games.filter((g) => fresh.some((f) => f.lichessId === g.id)));
  const newest = Math.max(lichessImportedUntil ?? 0, ...games.map((g) => g.createdAt));
  if (newest) await setSetting("lichessImportedUntil", newest);
  return { added: fresh.length, withoutEvals: fresh.filter((g) => !g.hasEvals).length };
}

/** Vuelve a descargar una partida (p. ej. después de pedir el análisis en Lichess). Sustituye el PGN. */
export async function refreshFromLichess(g: Game) {
  if (!g.lichessId) return g;
  const { lichessUser } = await getSettings();
  const [lg] = await lichessFetch(`/game/export/${g.lichessId}`, GAME_PARAMS, "application/json");
  const fresh = lg && fromLichess(lg, (lichessUser ?? "").toLowerCase());
  if (!fresh) throw new Error("Couldn't read this game from Lichess");
  const patch = { pgn: fresh.pgn, hasEvals: fresh.hasEvals, hasClocks: fresh.hasClocks, edited: false };
  await db.games.update(g.id, patch);
  await logGameTime([lg]);
  return { ...g, ...patch };
}

/** Partidas lentas: las de blitz y bala no cuentan como bloque de partidas, y las por correspondencia duran días */
const SLOW = new Set(["rapid", "classical"]);

/**
 * El tiempo de tus partidas lentas de Lichess cuenta solo para Partidas (de la primera jugada a la última),
 * desde la semana en que empezaste a usar el plan. Si ya cronometraste ese rato, no se cuenta dos veces.
 * Id fijo por partida: importarla de nuevo, o en otro dispositivo, no lo duplica.
 */
async function logGameTime(games: LichessGame[]) {
  const first = await db.tasks.orderBy("date").first();
  if (!first) return;
  const since = new Date(`${weekStart(first.date)}T00:00:00`).getTime();
  const logs = await db.timeLogs.where("block").equals("partidas").toArray();
  const overlaps = (a: number, b: number) => logs.some((l) => l.refType !== "game" && +new Date(l.start) < b && +new Date(l.end) > a);
  const out: TimeLog[] = [];
  for (const g of games) {
    if (!SLOW.has(g.speed) || !g.lastMoveAt || g.createdAt < since || UNFINISHED.has(g.status)) continue;
    const minutes = Math.round((g.lastMoveAt - g.createdAt) / 60000);
    if (minutes < 1 || minutes > 6 * 60 || overlaps(g.createdAt, g.lastMoveAt)) continue;
    out.push({ id: stableId("tg", g.id), start: new Date(g.createdAt).toISOString(), end: new Date(g.lastMoveAt).toISOString(),
      minutes, block: "partidas", refType: "game", refId: lichessGameId(g.id), source: "auto" });
  }
  await db.timeLogs.bulkPut(out);
}

// ---------- PGN del club y partidas a mano ----------

/** ¿Con qué color jugaste? Por tu nombre en los PGN del club o tu usuario de Lichess */
export async function guessColor(white = "", black = "") {
  const { otbNames, lichessUser } = await getSettings();
  const names = [...otbNames, lichessUser ?? ""].map((n) => n.trim().toLowerCase()).filter(Boolean);
  const is = (p: string) => names.some((n) => p.toLowerCase().includes(n));
  return is(white) && !is(black) ? "white" : is(black) && !is(white) ? "black" : undefined;
}

export interface PgnDraft { pgn: string; headers: Record<string, string>; myColor?: "white" | "black"; }

export async function readPgnGames(text: string): Promise<PgnDraft[]> {
  return Promise.all(splitGames(text).map(async (pgn) => {
    const headers = parseHeaders(pgn);
    return { pgn, headers, myColor: await guessColor(headers.White, headers.Black) };
  }));
}

export function gameFromPgn(pgn: string, myColor: "white" | "black", source: Game["source"], speed?: string): Game {
  const h = parseHeaders(pgn);
  const result = (RESULTS as readonly string[]).includes(h.Result) ? h.Result as Game["result"] : "*";
  const lichessId = h.Site?.match(/lichess\.org\/(\w{8})/)?.[1];
  return {
    id: lichessId ? lichessGameId(lichessId) : newId(), source: lichessId ? "lichess" : source, lichessId,
    pgn, date: pgnDate(h.Date), white: h.White || "?", black: h.Black || "?", myColor, result,
    timeControl: h.TimeControl && h.TimeControl !== "-" ? h.TimeControl : undefined,
    speed: speed ?? speedOf(h.TimeControl), opening: h.Opening, eco: h.ECO,
    event: h.Event && h.Event !== "?" ? h.Event : undefined, round: h.Round && h.Round !== "?" ? h.Round : undefined,
    hasEvals: hasEvals(pgn), hasClocks: hasClocks(pgn), analysisStatus: "pendiente", created: new Date().toISOString(),
  };
}

/** Guarda las partidas; las de Lichess que ya estén no se duplican */
export async function saveGames(games: Game[]) {
  const have = new Set(await db.games.bulkGet(games.map((g) => g.id)).then((xs) => xs.flatMap((x) => (x ? [x.id] : []))));
  const fresh = games.filter((g) => !have.has(g.id));
  await db.games.bulkAdd(fresh);
  return { added: fresh.length, duplicates: games.length - fresh.length };
}

/** Fecha del PGN (AAAA.MM.DD) a partir de YYYY-MM-DD */
export const toPgnDate = (d: string) => d.slice(0, 10).replace(/-/g, ".");
