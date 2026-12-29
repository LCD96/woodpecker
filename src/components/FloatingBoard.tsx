// Tablero flotante (libros en el móvil): queda encima del PDF para leer y mover a la vez.
// Se arrastra por su barra, cambia de tamaño y se minimiza a una burbuja. Mientras no lo tocas es semitransparente.

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";

const KEY = "woodpecker.floatBoard";
interface Place { x: number; y: number; big: boolean; min: boolean; }

function load(): Place {
  try {
    const p = JSON.parse(localStorage.getItem(KEY) ?? "") as Place;
    if (typeof p.x === "number" && typeof p.y === "number") return p;
  } catch { /* sin almacenamiento o sin guardar aún */ }
  return { x: 16, y: 140, big: false, min: false };
}
const save = (p: Place) => { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* da igual */ } };

/** Tiempo opaco tras soltar, para ver la jugada que acabas de hacer */
const FADE_MS = 1200;

export function FloatingBoard({ children }: { children: ReactNode }) {
  const [place, setPlace] = useState(load);
  const [active, setActive] = useState(false);
  const fade = useRef<number | undefined>(undefined);
  const drag = useRef<{ dx: number; dy: number; id: number } | undefined>(undefined);
  const el = useRef<HTMLDivElement>(null);
  const update = (p: Partial<Place>) => setPlace((x) => { const n = { ...x, ...p }; save(n); return n; });

  useEffect(() => () => clearTimeout(fade.current), []);

  const touchStart = () => {
    clearTimeout(fade.current);
    setActive(true);
    const up = () => { fade.current = window.setTimeout(() => setActive(false), FADE_MS); };
    window.addEventListener("pointerup", up, { once: true });
    window.addEventListener("pointercancel", up, { once: true });
  };

  // La posición guardada puede quedar fuera tras girar la pantalla: el CSS la limita con clamp()
  const grab = (e: ReactPointerEvent) => {
    const r = el.current!.getBoundingClientRect();
    drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top, id: e.pointerId };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const moveTo = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const r = el.current!.getBoundingClientRect();
    setPlace((p) => ({
      ...p,
      x: Math.round(Math.min(Math.max(0, e.clientX - d.dx), window.innerWidth - r.width)),
      y: Math.round(Math.min(Math.max(0, e.clientY - d.dy), window.innerHeight - r.height)),
    }));
  };
  const drop = () => { if (drag.current) { drag.current = undefined; save(place); } };

  if (place.min) {
    return <button className="float-bubble" aria-label="Show the board" onClick={() => update({ min: false })}>♞</button>;
  }
  return (
    <div ref={el} className={`float-board ${place.big ? "big" : ""} ${active ? "active" : ""}`}
         style={{ "--fx": `${place.x}px`, "--fy": `${place.y}px` } as CSSProperties}
         onPointerDownCapture={touchStart}>
      <div className="float-bar" onPointerDown={grab} onPointerMove={moveTo} onPointerUp={drop} onPointerCancel={drop}>
        <span className="float-grip" aria-hidden>⋮⋮</span>
        <span className="grow" />
        <button className="btn ghost small" onPointerDown={(e) => e.stopPropagation()} onClick={() => update({ big: !place.big })}
                aria-label={place.big ? "Smaller board" : "Bigger board"}>{place.big ? "−" : "+"}</button>
        <button className="btn ghost small" onPointerDown={(e) => e.stopPropagation()} onClick={() => update({ min: true })}
                aria-label="Minimise the board">▁</button>
      </div>
      {children}
    </div>
  );
}
