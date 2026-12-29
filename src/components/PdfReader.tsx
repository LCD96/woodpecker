// Lector de PDF con pdf.js: una página cada vez, entera a la vista, con zoom (botones o pellizco) e ir a página.
// pdf.js (~1,7 MB con su worker) se carga solo al abrir un libro y queda en caché para usarlo sin conexión.

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";

const ZOOMS = [1, 1.25, 1.5, 2, 2.5, 3, 4];
const MAX_ZOOM = ZOOMS.at(-1)!;
/** Píxeles del lienzo como mucho: más allá, Safari en iOS no lo dibuja */
const MAX_PIXELS = 16e6;

async function openPdf(blob: Blob) {
  const [pdfjs, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  // Sin ellos, pdf.js se salta en silencio las imágenes JPEG 2000 / JBIG2 y las fuentes no incrustadas (ver vite.config.ts)
  const res = (dir: string) => new URL(`${import.meta.env.BASE_URL}pdfjs/${dir}/`, location.href).href;
  return pdfjs.getDocument({
    data: new Uint8Array(await blob.arrayBuffer()),
    wasmUrl: res("wasm"), standardFontDataUrl: res("standard_fonts"), cMapUrl: res("cmaps"), cMapPacked: true, iccUrl: res("iccs"),
  }).promise;
}

/** Punto del pellizco: en coordenadas del lienzo (o) y de la caja visible (m), para mantenerlo bajo los dedos */
interface Anchor { ox: number; oy: number; mx: number; my: number; ratio: number; }

export function PdfReader({ blob, page, onPage, onPageCount }: {
  blob: Blob; page: number; onPage: (n: number) => void; onPageCount: (n: number) => void;
}) {
  const [doc, setDoc] = useState<PDFDocumentProxy>();
  const [error, setError] = useState<string>();
  const [zoom, setZoom] = useState(1);         // 1 = la página entera a la vista
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [jump, setJump] = useState("");
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const anchor = useRef<Anchor | undefined>(undefined);
  const pages = doc?.numPages ?? 0;
  const cur = Math.min(Math.max(1, page), pages || 1);

  useEffect(() => {
    let cancelled = false, loaded: PDFDocumentProxy | undefined;
    openPdf(blob).then((d) => {
      loaded = d;
      if (cancelled) { d.loadingTask.destroy(); return; }
      setDoc(d);
      onPageCount(d.numPages);
    }, (e: Error) => setError(`Couldn't open this PDF (${e.message}).`));
    return () => { cancelled = true; loaded?.loadingTask.destroy(); };
    // Solo al cambiar de fichero
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blob]);

  // Ancho de la caja y alto máximo (lo fija el CSS según la pantalla)
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth, h = parseFloat(getComputedStyle(el).maxHeight) || Infinity;
      setBox((b) => (b.w === w && b.h === h ? b : { w, h }));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("resize", measure);
    return () => { ro.disconnect(); window.removeEventListener("resize", measure); };
  }, []);

  useEffect(() => {
    if (!doc || !box.w || !canvas.current) return;
    let task: RenderTask | undefined, cancelled = false;
    (async () => {
      const p = await doc.getPage(cur);
      if (cancelled) return;
      const base = p.getViewport({ scale: 1 });
      const fit = Math.min(box.w / base.width, box.h / base.height);
      const vp = p.getViewport({ scale: fit * zoom });
      const dpr = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / (vp.width * vp.height)));
      // Se dibuja aparte y se copia al terminar: así la página no se queda en blanco mientras tanto
      const off = document.createElement("canvas");
      off.width = Math.floor(vp.width * dpr);
      off.height = Math.floor(vp.height * dpr);
      task = p.render({ canvas: off, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
      try { await task.promise; } catch { return; }
      const c = canvas.current, el = wrap.current;
      if (cancelled || !c || !el) return;
      c.width = off.width;
      c.height = off.height;
      c.style.width = `${Math.floor(vp.width)}px`;
      c.style.height = `${Math.floor(vp.height)}px`;
      c.style.transform = "";
      c.getContext("2d")!.drawImage(off, 0, 0);
      const a = anchor.current;
      anchor.current = undefined;
      if (a) {
        el.scrollLeft = c.offsetLeft + a.ox * a.ratio - a.mx;
        el.scrollTop = c.offsetTop + a.oy * a.ratio - a.my;
      }
    })();
    return () => { cancelled = true; task?.cancel(); };
  }, [doc, cur, box, zoom]);

  // Página nueva: desde arriba
  useEffect(() => { wrap.current?.scrollTo(0, 0); }, [cur]);

  // Pellizco: mientras dura se escala el lienzo con CSS; al soltar se vuelve a dibujar a ese tamaño.
  // touch-action en el CSS evita que el navegador amplíe la página entera.
  const zoomRef = useRef(zoom);
  useEffect(() => { zoomRef.current = zoom; }, [zoom]);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    let pinch: { d0: number; z0: number; a: Anchor } | undefined;
    const dist = (e: TouchEvent) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    const start = (e: TouchEvent) => {
      const c = canvas.current;
      if (e.touches.length !== 2 || !c) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const mx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - r.left, my = (e.touches[0].clientY + e.touches[1].clientY) / 2 - r.top;
      const ox = el.scrollLeft + mx - c.offsetLeft, oy = el.scrollTop + my - c.offsetTop;
      pinch = { d0: dist(e), z0: zoomRef.current, a: { ox, oy, mx, my, ratio: 1 } };
      c.style.transformOrigin = `${ox}px ${oy}px`;
    };
    const move = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const z = Math.min(MAX_ZOOM, Math.max(1, pinch.z0 * (dist(e) / pinch.d0)));
      pinch.a.ratio = z / pinch.z0;
      canvas.current!.style.transform = `scale(${pinch.a.ratio})`;
    };
    const end = (e: TouchEvent) => {
      if (!pinch || e.touches.length >= 2) return;
      const { z0, a } = pinch;
      pinch = undefined;
      const z = Math.round(z0 * a.ratio * 100) / 100;
      if (Math.abs(z - z0) < 0.01) { canvas.current!.style.transform = ""; return; }
      anchor.current = { ...a, ratio: z / z0 };
      setZoom(z);
    };
    el.addEventListener("touchstart", start, { passive: false });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", end);
    return () => {
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", end);
      el.removeEventListener("touchcancel", end);
    };
  }, []);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea")) return;
      if (e.key === "ArrowRight" && cur < pages) onPage(cur + 1);
      if (e.key === "ArrowLeft" && cur > 1) onPage(cur - 1);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [cur, pages, onPage]);

  const go = (n: number) => { if (n >= 1 && n <= pages) onPage(n); };
  const zoomOut = ZOOMS.filter((z) => z < zoom - 0.01).at(-1), zoomIn = ZOOMS.find((z) => z > zoom + 0.01);

  return (
    <div className="pdf">
      <div className="pdf-bar">
        <button className="btn small" disabled={cur <= 1} onClick={() => go(cur - 1)} aria-label="Previous page">◀</button>
        <form onSubmit={(e) => { e.preventDefault(); go(+jump); setJump(""); }}>
          <input inputMode="numeric" className="pdf-page" aria-label="Go to page" placeholder={String(cur)} value={jump}
                 onChange={(e) => setJump(e.target.value.replace(/\D/g, ""))} />
        </form>
        <span className="small muted">/ {pages || "…"}</span>
        <button className="btn small" disabled={cur >= pages} onClick={() => go(cur + 1)} aria-label="Next page">▶</button>
        <span className="grow" />
        <button className="btn small" disabled={!zoomOut} onClick={() => zoomOut && setZoom(zoomOut)} aria-label="Zoom out">−</button>
        <button className="btn ghost small" disabled={zoom === 1} onClick={() => setZoom(1)} title="Fit the page">{Math.round(zoom * 100)}%</button>
        <button className="btn small" disabled={!zoomIn} onClick={() => zoomIn && setZoom(zoomIn)} aria-label="Zoom in">+</button>
      </div>
      <div className={`pdf-page-wrap ${zoom > 1 ? "zoomed" : ""}`} ref={wrap}>
        {error ? <p className="callout warn">{error}</p> : !doc ? <p className="muted center small">Opening…</p> : null}
        <canvas ref={canvas} hidden={!doc || !!error} />
      </div>
      {pages > 0 && (
        <div className="pdf-bar">
          <button className="btn small grow" disabled={cur <= 1} onClick={() => go(cur - 1)}>◀ Previous</button>
          <button className="btn small grow" disabled={cur >= pages} onClick={() => go(cur + 1)}>Next ▶</button>
        </div>
      )}
    </div>
  );
}
