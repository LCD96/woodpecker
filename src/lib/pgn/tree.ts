// Árbol de variantes de una partida: leer y escribir PGN con variantes anidadas, comentarios, NAG,
// reloj ([%clk]), evaluación ([%eval]) y flechas/casillas ([%cal]/[%csl]).
// El árbol no se guarda: en la base va el PGN, y se vuelve a leer al abrir la partida.

import { Chess } from "chess.js";
import { START_FEN, parseUci } from "../openings/chess";

export type Brush = "green" | "red" | "blue" | "yellow";
export interface Shape { orig: string; dest?: string; brush: Brush; }
/** Desde el punto de vista de las blancas */
export interface Eval { cp?: number; mate?: number; }

export interface MoveNode {
  id: string;
  ply: number;                   // 1 = primera jugada desde la posición inicial del árbol
  san: string;
  uci: string;
  fen: string;                   // posición tras la jugada
  comment?: string;
  nags?: number[];
  shapes?: Shape[];
  /** Segundos que le quedaban al jugador tras la jugada */
  clock?: number;
  eval?: Eval;
  children: MoveNode[];
}

export interface RootNode { id: "root"; ply: 0; fen: string; comment?: string; shapes?: Shape[]; children: MoveNode[]; }
export type TreeNode = RootNode | MoveNode;
export interface GameTree { headers: Record<string, string>; root: RootNode; }

export const NAGS: { code: number; glyph: string; name: string }[] = [
  { code: 1, glyph: "!", name: "Good move" },
  { code: 2, glyph: "?", name: "Mistake" },
  { code: 3, glyph: "!!", name: "Brilliant" },
  { code: 4, glyph: "??", name: "Blunder" },
  { code: 5, glyph: "!?", name: "Interesting" },
  { code: 6, glyph: "?!", name: "Dubious" },
];
export const nagGlyph = (n: number) => NAGS.find((x) => x.code === n)?.glyph ?? `$${n}`;
const SUFFIX: Record<string, number> = { "!": 1, "?": 2, "!!": 3, "??": 4, "!?": 5, "?!": 6 };

let seq = 0;
const nodeId = () => `n${(++seq).toString(36)}`;

const isMove = (n: TreeNode): n is MoveNode => n.id !== "root";

export function emptyTree(fen = START_FEN, headers: Record<string, string> = {}): GameTree {
  return { headers, root: { id: "root", ply: 0, fen, children: [] } };
}

// ---------- Lectura ----------

const TOKEN = /\{[^}]*\}|;[^\n]*|\[[^\]]*\]|\(|\)|\$\d+|\d+\.(\.\.)?|1-0|0-1|1\/2-1\/2|\*|[^\s(){};[\]]+/g;
const BRUSH: Record<string, Brush> = { G: "green", R: "red", B: "blue", Y: "yellow" };
const BRUSH_LETTER: Record<Brush, string> = { green: "G", red: "R", blue: "B", yellow: "Y" };

/** Separa un comentario en texto y anotaciones [%clk] [%eval] [%cal] [%csl] */
function parseComment(raw: string) {
  const out: { text?: string; clock?: number; eval?: Eval; shapes: Shape[] } = { shapes: [] };
  const text = raw.replace(/\[%(\w+)\s+([^\]]*)\]/g, (_, cmd: string, arg: string) => {
    arg = arg.trim();
    if (cmd === "clk") {
      const [h, m, s] = arg.split(":").map(Number);
      if (![h, m, s].some(Number.isNaN)) out.clock = h * 3600 + m * 60 + s;
    } else if (cmd === "eval") {
      const v = arg.split(",")[0];
      out.eval = v.startsWith("#") ? { mate: Number(v.slice(1)) } : { cp: Math.round(Number(v) * 100) };
    } else if (cmd === "cal" || cmd === "csl") {
      for (const s of arg.split(",")) {
        const brush = BRUSH[s[0]];
        if (brush) out.shapes.push({ brush, orig: s.slice(1, 3), dest: cmd === "cal" ? s.slice(3, 5) : undefined });
      }
    }
    return "";
  }).trim();
  if (text) out.text = text;
  return out;
}

export function parseHeaders(text: string) {
  const h: Record<string, string> = {};
  for (const m of text.matchAll(/\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]/g)) h[m[1]] = m[2].replace(/\\"/g, '"');
  return h;
}

/** Varias partidas en un mismo texto: cada bloque de cabeceras abre una nueva */
export const splitGames = (text: string) =>
  text.replace(/\r/g, "").split(/\n\s*\n(?=\s*\[)/).map((g) => g.trim()).filter(Boolean);

export function parsePgnTree(text: string): { tree: GameTree; errors: string[] } {
  const headers = parseHeaders(text);
  const tree = emptyTree(headers.FEN ?? START_FEN, headers);
  const errors: string[] = [];
  const body = text.replace(/^\s*(\[[^\]]*\]\s*)+/, "");

  const parent = new Map<string, TreeNode>();
  let cur: TreeNode = tree.root;          // tras quien va la siguiente jugada
  let last: MoveNode | undefined;          // última jugada leída (para comentarios y NAG)
  let dead = false;                        // tras una jugada ilegal, se ignora el resto de la variante
  const stack: { cur: TreeNode; last?: MoveNode; dead: boolean }[] = [];

  for (const tok of body.match(TOKEN) ?? []) {
    if (tok.startsWith(";") || tok.startsWith("[") || /^\d+\.(\.\.)?$/.test(tok)) continue;
    if (["1-0", "0-1", "1/2-1/2", "*"].includes(tok)) continue;
    if (tok.startsWith("{")) {
      if (dead) continue;
      const c = parseComment(tok.slice(1, -1));
      const target: TreeNode = last ?? cur;
      if (c.text) target.comment = target.comment ? `${target.comment} ${c.text}` : c.text;
      if (c.shapes.length) target.shapes = [...(target.shapes ?? []), ...c.shapes];
      if (last && c.clock !== undefined) last.clock = c.clock;
      if (last && c.eval) last.eval = c.eval;
      continue;
    }
    if (tok.startsWith("$")) { if (last && !dead) last.nags = [...(last.nags ?? []), Number(tok.slice(1))]; continue; }
    if (tok === "(") {
      stack.push({ cur, last, dead });
      // La variante es una alternativa a la última jugada: cuelga de su padre
      if (last) cur = parent.get(last.id)!;
      last = undefined;
      continue;
    }
    if (tok === ")") { const s = stack.pop(); if (s) ({ cur, last, dead } = s); continue; }
    if (dead) continue;

    const m = tok.replace(/^\d+\.+/, "").match(/^(.*?)([!?]{1,2})?$/)!;
    const san = m[1];
    if (!san) continue;
    const c = new Chess(cur.fen);
    try {
      const mv = c.move(san);
      const node: MoveNode = { id: nodeId(), ply: cur.ply + 1, san: mv.san, uci: mv.from + mv.to + (mv.promotion ?? ""), fen: c.fen(), children: [] };
      if (m[2] && SUFFIX[m[2]]) node.nags = [SUFFIX[m[2]]];
      cur.children.push(node);
      parent.set(node.id, cur);
      cur = node; last = node;
    } catch {
      if (errors.length < 5) errors.push(`Illegal move "${tok}" after ${cur.ply} plies`);
      dead = true;
    }
  }
  return { tree, errors };
}

// ---------- Escritura ----------

const fmtClock = (s: number) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return `${h}:${String(m).padStart(2, "0")}:${sec % 1 ? sec.toFixed(1).padStart(4, "0") : String(sec).padStart(2, "0")}`;
};

function commentOf(n: TreeNode) {
  const parts: string[] = [];
  if (n.comment) parts.push(n.comment.replace(/[{}]/g, ""));
  if (isMove(n) && n.eval) parts.push(`[%eval ${n.eval.mate !== undefined ? `#${n.eval.mate}` : (n.eval.cp! / 100).toFixed(2)}]`);
  if (isMove(n) && n.clock !== undefined) parts.push(`[%clk ${fmtClock(n.clock)}]`);
  const csl = n.shapes?.filter((s) => !s.dest).map((s) => BRUSH_LETTER[s.brush] + s.orig);
  const cal = n.shapes?.filter((s) => s.dest).map((s) => BRUSH_LETTER[s.brush] + s.orig + s.dest);
  if (csl?.length) parts.push(`[%csl ${csl.join(",")}]`);
  if (cal?.length) parts.push(`[%cal ${cal.join(",")}]`);
  return parts.length ? ` {${parts.join(" ")}}` : "";
}

const HEADER_ORDER = ["Event", "Site", "Date", "Round", "White", "Black", "Result"];

export function writePgn(tree: GameTree) {
  const moveText = (n: MoveNode, force: boolean) => {
    const [, side, , , , num] = parentFen.get(n.id)!.split(" ");
    const no = side === "w" ? `${num}. ` : force ? `${num}... ` : "";
    return `${no}${n.san}${(n.nags ?? []).map((x) => (x <= 6 ? nagGlyph(x) : ` $${x}`)).join("")}${commentOf(n)}`;
  };
  // Posición antes de cada jugada, para numerarla
  const parentFen = new Map<string, string>();
  const walk = (p: TreeNode) => { for (const c of p.children) { parentFen.set(c.id, p.fen); walk(c); } };
  walk(tree.root);

  const line = (from: TreeNode, force: boolean): string => {
    const [main, ...alts] = from.children;
    if (!main) return "";
    let s = " " + moveText(main, force);
    for (const a of alts) s += ` (${moveText(a, true)}${line(a, commentOf(a) !== "")})`;
    return s + line(main, alts.length > 0 || commentOf(main) !== "");
  };

  const h: Record<string, string> = { ...tree.headers, Result: tree.headers.Result ?? "*" };
  if (tree.root.fen !== START_FEN) { h.FEN = tree.root.fen; h.SetUp = "1"; }
  const keys = [...HEADER_ORDER.filter((k) => k in h), ...Object.keys(h).filter((k) => !HEADER_ORDER.includes(k))];
  const head = keys.map((k) => `[${k} "${String(h[k]).replace(/"/g, '\\"')}"]`).join("\n");
  const body = `${commentOf(tree.root).trim()}${line(tree.root, true)}`.trim();
  return `${head}\n\n${body ? `${body} ` : ""}${h.Result}\n`;
}

// ---------- Recorrido y edición ----------

export interface Indexed { node: TreeNode; parent?: TreeNode; }

export function indexTree(tree: GameTree) {
  const idx = new Map<string, Indexed>([["root", { node: tree.root }]]);
  const walk = (p: TreeNode) => { for (const c of p.children) { idx.set(c.id, { node: c, parent: p }); walk(c); } };
  walk(tree.root);
  return idx;
}

export const mainline = (tree: GameTree) => {
  const out: MoveNode[] = [];
  for (let n = tree.root.children[0]; n; n = n.children[0]) out.push(n);
  return out;
};

/** Camino desde la raíz hasta `id` (sin incluir la raíz) */
export function pathTo(idx: Map<string, Indexed>, id: string) {
  const out: MoveNode[] = [];
  for (let e = idx.get(id); e && isMove(e.node); e = e.parent && idx.get(e.parent.id)) out.unshift(e.node);
  return out;
}

/** ¿Está el nodo en la línea principal? */
export function isMainline(idx: Map<string, Indexed>, id: string) {
  for (let e = idx.get(id); e?.parent; e = idx.get(e.parent.id)) if (e.parent.children[0] !== e.node) return false;
  return true;
}

/** Copia para editar sin tocar el estado anterior (los árboles de una partida son pequeños) */
export const cloneTree = (t: GameTree): GameTree => structuredClone(t);

/** Juega `uci` tras el nodo `id`; si ya existe esa jugada, la reutiliza. Devuelve el árbol nuevo y el id del nodo. */
export function addMove(tree: GameTree, id: string, uci: string): { tree: GameTree; id: string } | undefined {
  const t = cloneTree(tree);
  const from = indexTree(t).get(id)?.node;
  if (!from) return;
  const existing = from.children.find((c) => c.uci === uci);
  if (existing) return { tree: t, id: existing.id };
  const c = new Chess(from.fen);
  try {
    const mv = c.move(parseUci(uci));
    const node: MoveNode = { id: nodeId(), ply: from.ply + 1, san: mv.san, uci: mv.from + mv.to + (mv.promotion ?? ""), fen: c.fen(), children: [] };
    from.children.push(node);
    return { tree: t, id: node.id };
  } catch { return; }
}

export function updateNode(tree: GameTree, id: string, patch: Partial<Pick<MoveNode, "comment" | "nags" | "shapes">>) {
  const t = cloneTree(tree);
  const n = indexTree(t).get(id)?.node;
  if (n) Object.assign(n, patch);
  return t;
}

/** Borra el nodo y todo lo que cuelga de él; devuelve el padre para seguir ahí */
export function deleteNode(tree: GameTree, id: string) {
  const t = cloneTree(tree);
  const e = indexTree(t).get(id);
  if (!e?.parent) return { tree: t, id: "root" };
  e.parent.children = e.parent.children.filter((c) => c.id !== id);
  return { tree: t, id: e.parent.id };
}

/** Sube la variante un puesto entre sus hermanas (la primera es la principal) */
export function promote(tree: GameTree, id: string) {
  const t = cloneTree(tree);
  const idx = indexTree(t);
  // La variante que se sube es la más cercana a la raíz que no es la principal de su padre
  for (let e = idx.get(id); e?.parent; e = idx.get(e.parent.id)) {
    const kids = e.parent.children, i = kids.indexOf(e.node as MoveNode);
    if (i > 0) { [kids[i - 1], kids[i]] = [kids[i], kids[i - 1]]; break; }
  }
  return t;
}
