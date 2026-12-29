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
  // Para los listeners de toque, que se montan una sola vez
  const autoShapes = useRef<DrawShape[]>([]);
  const shapesChanged = useRef(onUserShapes);
  useEffect(() => { shapesChanged.current = onUserShapes; }, [onUserShapes]);

  useEffect(() => {
    const api = Chessground(el.current!, { animation: { duration: 300 }, coordinates: true, highlight: { lastMove: true, check: true } });
    cg.current = api;
    const wrap = el.current!;
    const clear = () => api.state.dom.bounds.clear();

    // Flechas con dos dedos, como en lichess mobile: un dedo quieto en el tablero y otro dibuja de casilla a casilla
    // (soltarlo en la misma casilla hace un círculo; repetir una flecha la borra)
    let before: DrawShape[] = [];   // al poner el primer dedo en una casilla vacía chessground borra los dibujos
    let drawing: { id: number; orig: Key; dest: Key } | undefined;
    let drew = false;               // hasta levantar todos los dedos, para que no llegue un clic emulado
    const keyAt = (t: Touch) => api.getKeyAtDomPos([t.clientX, t.clientY]);
    const touch = (e: TouchEvent) => [...e.changedTouches].find((t) => t.identifier === drawing?.id);
    const preview = () => api.setAutoShapes([...autoShapes.current,
      ...(drawing ? [{ orig: drawing.orig, dest: drawing.dest !== drawing.orig ? drawing.dest : undefined, brush: "green" }] : [])]);

    const onStart = (e: TouchEvent) => {
      clear();
      if (e.touches.length === 1) { before = [...api.state.drawable.shapes]; drew = false; return; }
      const t = e.changedTouches[0], orig = t && keyAt(t);
      if (drawing || !orig) return;
      e.preventDefault();
      e.stopPropagation();
      // Si el primer dedo arrastraba una pieza, vuelve a su casilla
      api.state.draggable.current = undefined;
      api.cancelMove();
      api.setShapes(before);
      drawing = { id: t.identifier, orig, dest: orig };
      drew = true;
      preview();
    };
    const onMove = (e: TouchEvent) => {
      if (e.touches.length > 1 && e.cancelable) e.preventDefault();
      const t = touch(e), k = t && keyAt(t);
      if (drawing && k && k !== drawing.dest) { drawing.dest = k; preview(); }
    };
    const onEnd = (e: TouchEvent) => {
      if (drew && e.cancelable) e.preventDefault();
      if (!drawing || !touch(e)) return;
      const shape: DrawShape = { orig: drawing.orig, dest: drawing.dest !== drawing.orig ? drawing.dest : undefined, brush: "green" };
      drawing = undefined;
      const same = (s: DrawShape) => s.orig === shape.orig && s.dest === shape.dest;
      const cur = api.state.drawable.shapes;
      before = cur.some(same) ? cur.filter((s) => !same(s)) : [...cur, shape];
      api.setShapes(before);
      shapesChanged.current?.(before);
      preview();
    };
    const onCancel = () => { drawing = undefined; preview(); };

    wrap.addEventListener("touchstart", onStart, { capture: true, passive: false });
    wrap.addEventListener("touchmove", onMove, { capture: true, passive: false });
    wrap.addEventListener("touchend", onEnd, { capture: true, passive: false });
    wrap.addEventListener("touchcancel", onCancel, { capture: true });
    wrap.addEventListener("mousedown", clear, { capture: true });
    return () => {
      wrap.removeEventListener("touchstart", onStart, { capture: true });
      wrap.removeEventListener("touchmove", onMove, { capture: true });
      wrap.removeEventListener("touchend", onEnd, { capture: true });
      wrap.removeEventListener("touchcancel", onCancel, { capture: true });
      wrap.removeEventListener("mousedown", clear, { capture: true });
      api.destroy();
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

  useEffect(() => { autoShapes.current = shapes ?? []; cg.current?.setAutoShapes(autoShapes.current); }, [shapes]);

  return <div className="board-wrap"><div ref={el} /></div>;
}
