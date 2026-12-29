// Editor de posición: arrastrar piezas libremente, o elegir una pieza de la paleta y tocar casillas para ponerla
// (la goma las quita). Turno, enroques y FEN; solo deja usar posiciones legales para chess.js.

import { createElement, useEffect, useRef, useState } from "react";
import { Chessground } from "@lichess-org/chessground";
import type { Api } from "@lichess-org/chessground/api";
import type { Key, Piece, Role } from "@lichess-org/chessground/types";
import { START_FEN, fenError } from "../lib/openings/chess";
import "@lichess-org/chessground/assets/chessground.base.css";
import "@lichess-org/chessground/assets/chessground.brown.css";
import "@lichess-org/chessground/assets/chessground.cburnett.css";
import "./board.css";

const ROLES: Role[] = ["king", "queen", "rook", "bishop", "knight", "pawn"];
const EMPTY = "8/8/8/8/8/8/8/8";
type Tool = { color: "white" | "black"; role: Role } | "trash" | undefined;


/** Enroques posibles con las piezas en su sitio */
function castlingFor(board: string) {
  const rows = board.split("/").map((r) => r.replace(/\d/g, (d) => ".".repeat(+d)));
  const at = (sq: string) => rows[8 - Number(sq[1])][sq.charCodeAt(0) - 97];
  return { K: at("e1") === "K" && at("h1") === "R", Q: at("e1") === "K" && at("a1") === "R", k: at("e8") === "k" && at("h8") === "r", q: at("e8") === "k" && at("a8") === "r" };
}

export function PositionEditor({ initialFen = START_FEN, onDone, onCancel }:
  { initialFen?: string; onDone: (fen: string) => void; onCancel?: () => void }) {
  const el = useRef<HTMLDivElement>(null);
  const cg = useRef<Api | undefined>(undefined);
  const [parts] = useState(() => initialFen.split(" "));
  const [board, setBoard] = useState(parts[0]);
  const [turn, setTurn] = useState<"w" | "b">(parts[1] === "b" ? "b" : "w");
  const [castle, setCastle] = useState(() => ({ K: parts[2]?.includes("K"), Q: parts[2]?.includes("Q"), k: parts[2]?.includes("k"), q: parts[2]?.includes("q") }));
  const [tool, setTool] = useState<Tool>();
  const [fenText, setFenText] = useState<string>();
  const toolRef = useRef<Tool>(undefined);
  useEffect(() => { toolRef.current = tool; }, [tool]);

  useEffect(() => {
    const api = Chessground(el.current!, {
      fen: parts[0], coordinates: true, movable: { free: true, color: "both" }, draggable: { deleteOnDropOff: true },
      animation: { enabled: false }, highlight: { lastMove: false },
      events: {
        change: () => setBoard(api.getFen()),
        select: (key) => {
          const t = toolRef.current;
          if (!t) return;
          const pieces = new Map<Key, Piece | undefined>([[key, t === "trash" ? undefined : { ...t }]]);
          api.setPieces(pieces);
          api.selectSquare(null);
          setBoard(api.getFen());
        },
      },
    });
    cg.current = api;
    return () => api.destroy();
  }, [parts]);

  const load = (b: string) => { cg.current?.set({ fen: b }); setBoard(b); };
  const can = castlingFor(board);
  const rights = (["K", "Q", "k", "q"] as const).filter((k) => castle[k] && can[k]).join("") || "-";
  const fen = `${board} ${turn} ${rights} - 0 1`;
  const err = fenError(fen);

  return (
    <div className="pos-editor">
      <Palette color="black" tool={tool} setTool={setTool} />
      <div className="board-wrap"><div ref={el} /></div>
      <Palette color="white" tool={tool} setTool={setTool} />
      <div className="row">
        <div className="seg">
          <button className={turn === "w" ? "on" : ""} onClick={() => setTurn("w")}>White to move</button>
          <button className={turn === "b" ? "on" : ""} onClick={() => setTurn("b")}>Black to move</button>
        </div>
        <button className="btn small" onClick={() => load(START_FEN.split(" ")[0])}>Start</button>
        <button className="btn small" onClick={() => load(EMPTY)}>Clear</button>
      </div>
      <div className="row small">
        {(["K", "Q", "k", "q"] as const).map((k) => (
          <label key={k} className={can[k] ? "" : "muted"}>
            <input type="checkbox" checked={!!castle[k] && can[k]} disabled={!can[k]} onChange={(e) => setCastle({ ...castle, [k]: e.target.checked })} />
            {k === k.toUpperCase() ? "White" : "Black"} O-O{k.toLowerCase() === "q" ? "-O" : ""}
          </label>
        ))}
      </div>
      <form className="row" onSubmit={(e) => {
        e.preventDefault();
        const f = fenText?.trim();
        if (!f || fenError(f)) return;
        const [b, t, c] = f.split(" ");
        load(b); setTurn(t === "b" ? "b" : "w");
        setCastle({ K: c?.includes("K"), Q: c?.includes("Q"), k: c?.includes("k"), q: c?.includes("q") });
        setFenText(undefined);
      }}>
        <input value={fenText ?? fen} onChange={(e) => setFenText(e.target.value)} aria-label="FEN" spellCheck={false} />
        {fenText !== undefined && <button className="btn small" disabled={!!fenError(fenText.trim())}>Load FEN</button>}
      </form>
      {err && <p className="small bad">{err}</p>}
      <div className="row">
        <button className="btn primary" disabled={!!err} onClick={() => onDone(fen)}>Use this position</button>
        {onCancel && <button className="btn ghost" onClick={onCancel}>Cancel</button>}
      </div>
    </div>
  );
}

function Palette({ color, tool, setTool }: { color: "white" | "black"; tool: Tool; setTool: (t: Tool) => void }) {
  const on = (r: Role) => typeof tool === "object" && tool.color === color && tool.role === r;
  return (
    <div className="palette cg-wrap">
      {ROLES.map((r) => (
        <button key={r} className={`palette-piece ${on(r) ? "on" : ""}`} aria-label={`${color} ${r}`}
                onClick={() => setTool(on(r) ? undefined : { color, role: r })}>
          {createElement("piece", { className: `${color} ${r}` })}
        </button>
      ))}
      {color === "white" && <button className={`palette-piece trash ${tool === "trash" ? "on" : ""}`} aria-label="Remove pieces"
                                    onClick={() => setTool(tool === "trash" ? undefined : "trash")}>✕</button>}
    </div>
  );
}
