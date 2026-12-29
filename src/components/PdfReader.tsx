// Lector de PDF con pdf.js: una página cada vez, ajustada al ancho, con zoom e ir a página.
// pdf.js (~1,7 MB con su worker) se carga solo al abrir un libro y queda en caché para usarlo sin conexión.

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy, RenderTask } from "pdfjs-dist";

const ZOOMS = [1, 1.25, 1.5, 2, 2.5, 3];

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

export function PdfReader({ blob, page, onPage, onPageCount }: {
  blob: Blob; page: number; onPage: (n: number) => void; onPageCount: (n: number) => void;
}) {
  const [doc, setDoc] = useState<PDFDocumentProxy>();
  const [error, setError] = useState<string>();
  const [zoom, setZoom] = useState(0);         // índice en ZOOMS; 1 = ajustado al ancho
  const [width, setWidth] = useState(0);
  const [jump, setJump] = useState("");
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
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

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!doc || !width || !canvas.current) return;
    let task: RenderTask | undefined, cancelled = false;
    (async () => {
      const p = await doc.getPage(cur);
      if (cancelled) return;
      const base = p.getViewport({ scale: 1 });
      const vp = p.getViewport({ scale: (width / base.width) * ZOOMS[zoom] });
      const dpr = window.devicePixelRatio || 1;
      const c = canvas.current!;
      c.width = Math.floor(vp.width * dpr);
      c.height = Math.floor(vp.height * dpr);
      c.style.width = `${Math.floor(vp.width)}px`;
      c.style.height = `${Math.floor(vp.height)}px`;
      task = p.render({ canvas: c, viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined });
      await task.promise.catch(() => {});
    })();
    return () => { cancelled = true; task?.cancel(); };
  }, [doc, cur, width, zoom]);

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
        <button className="btn small" disabled={zoom === 0} onClick={() => setZoom(zoom - 1)} aria-label="Zoom out">−</button>
        <span className="small muted">{Math.round(ZOOMS[zoom] * 100)}%</span>
        <button className="btn small" disabled={zoom === ZOOMS.length - 1} onClick={() => setZoom(zoom + 1)} aria-label="Zoom in">+</button>
      </div>
      <div className="pdf-page-wrap" ref={wrap}>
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
