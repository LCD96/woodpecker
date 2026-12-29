import { useEffect, useRef } from "react";
import { Chessground } from "@lichess-org/chessground";
import type { Api } from "@lichess-org/chessground/api";
import type { Key } from "@lichess-org/chessground/types";
import type { DrawShape } from "@lichess-org/chessground/draw";
import "@lichess-org/chessground/assets/chessground.base.css";
import "@lichess-org/chessground/assets/chessground.brown.css";
import "@lichess-org/chessground/assets/chessground.cburnett.css";
import "./board.css";

interface Props {
  fen: string;
  orientation: "white" | "black";
  turnColor: "white" | "black";
  dests: Map<string, string[]>;
  lastMove?: [string, string];
  onMove: (from: string, to: string) => void;
  /** Quién puede mover; por defecto el color de abajo */
  movableColor?: "white" | "black" | "both";
  /** Casilla tocada (p. ej. para dibujar flechas tocando dos casillas) */
  onSelect?: (square: string) => void;
  /** Flechas y círculos dibujados por el usuario (clic derecho en el PC); se guardan con la jugada */
  userShapes?: DrawShape[];
  onUserShapes?: (shapes: DrawShape[]) => void;
  /** Flechas y círculos (pistas, jugadas sugeridas) */
  shapes?: DrawShape[];
}

export type { DrawShape };

export function Board({ fen, orientation, turnColor, dests, lastMove, onMove, movableColor, shapes, onSelect, userShapes, onUserShapes }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const cg = useRef<Api | undefined>(undefined);

  useEffect(() => {
    cg.current = Chessground(el.current!, { animation: { duration: 300 }, coordinates: true, highlight: { lastMove: true, check: true } });
    const wrap = el.current!;
    const clear = () => cg.current?.state.dom.bounds.clear();
    wrap.addEventListener("touchstart", clear, { capture: true, passive: true });
    wrap.addEventListener("mousedown", clear, { capture: true });
    return () => {
      wrap.removeEventListener("touchstart", clear, { capture: true });
      wrap.removeEventListener("mousedown", clear, { capture: true });
      cg.current?.destroy();
    };
  }, []);

  useEffect(() => {
    cg.current?.set({
      fen, orientation, turnColor,
      lastMove: lastMove as Key[] | undefined,
      movable: {
        free: false,
        color: movableColor ?? orientation,
        dests: dests as Map<Key, Key[]>,
        events: { after: (from, to) => onMove(from, to) },
      },
      events: { select: onSelect ? (k) => onSelect(k) : undefined },
      // Con una FEN, chessground sustituye los dibujos por estos: los de la jugada actual
      drawable: { onChange: onUserShapes, ...(userShapes ? { shapes: userShapes } : {}) },
    });
  }, [fen, orientation, turnColor, dests, lastMove, onMove, movableColor, onSelect, userShapes, onUserShapes]);

  useEffect(() => { cg.current?.setAutoShapes(shapes ?? []); }, [shapes]);

  return <div className="board-wrap"><div ref={el} /></div>;
}
