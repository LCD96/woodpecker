// Libros: lista por estado y, al abrir uno, el PDF (si está en este dispositivo) o el modo en papel,
// con un tablero de análisis al lado. Lo que se estudia en el tablero se guarda con el libro (bookStudies, sincronizado)
// para volver a abrirlo luego. El tiempo cuenta para el bloque del libro.

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { AnalysisBoard } from "../components/AnalysisBoard";
import { Card } from "../components/charts";
import { BlockIcon } from "../components/PlanParts";
import { useRingBlock } from "../lib/progress";
import { PdfReader } from "../components/PdfReader";
import { PositionEditor } from "../components/PositionEditor";
import {
  STATUS_LABEL, addBook, bookMinutes, deleteBook, deleteBookFile, ensureBooks, loadBookFile, saveBookFile, setStatus,
} from "../lib/books";
import { db, newId, type Block, type Book, type BookStatus, type BookStudy } from "../lib/db";
import { emptyTree, mainline, parsePgnTree, writePgn } from "../lib/pgn/tree";
import { useGameTree, type GameTreeState } from "../lib/pgn/useGameTree";
import { BLOCKS, blockLabel } from "../lib/plan";
import { useSync } from "../lib/sync";
import { fmtMin, startTimer, useActiveTime, useTimer } from "../lib/time";

const ORDER: BookStatus[] = ["activo", "en-cola", "consulta", "terminado"];

// Debajo de este ancho el PDF y el tablero no caben lado a lado: el tablero flota encima del PDF
const NARROW = "(max-width: 899px)";
const useNarrow = () => useSyncExternalStore((f) => { const m = matchMedia(NARROW); m.addEventListener("change", f); return () => m.removeEventListener("change", f); },
  () => matchMedia(NARROW).matches);

export function Books({ initialOpen }: { initialOpen?: string }) {
  const sync = useSync();
  const [open, setOpen] = useState(initialOpen);
  const books = useLiveQuery(() => db.books.toArray(), []);
  const minutes = useLiveQuery(bookMinutes, [], new Map<string, number>());
  const studyCount = useLiveQuery(async () => {
    const n = new Map<string, number>();
    for (const x of await db.bookStudies.toArray()) n.set(x.bookId, (n.get(x.bookId) ?? 0) + 1);
    return n;
  }, [], new Map<string, number>());

  // Igual que las fases: no crear la lista inicial hasta tener lo de la nube
  useEffect(() => { if (!sync.waitingFirstSync) ensureBooks().catch((e) => console.warn("Books", e)); }, [sync.waitingFirstSync]);

  if (!books) return <p className="muted center">Loading…</p>;
  const current = open && books.find((b) => b.id === open);
  if (current) return <BookView key={current.id} book={current} minutes={minutes.get(current.id) ?? 0} onClose={() => setOpen(undefined)} />;

  return (
    <>
      {ORDER.map((s) => {
        const list = books.filter((b) => b.status === s).sort((a, b) => a.block.localeCompare(b.block) || a.order - b.order);
        if (!list.length) return null;
        return (
          <Card key={s} title={STATUS_LABEL[s]}>
            <ul className="list">
              {list.map((b) => (
                <li key={b.id} onClick={() => setOpen(b.id)}>
                  <div className="grow">
                    <div className="list-title"><BlockIcon block={b.block} /> {b.title}</div>
                    <div className="list-sub">{[b.author, blockLabel(b.block), b.pageCount ? `p. ${b.currentPage}/${b.pageCount}` : b.currentPage > 1 ? `p. ${b.currentPage}` : "",
                      b.currentChapter, (minutes.get(b.id) ?? 0) >= 1 ? fmtMin(minutes.get(b.id)!) : "",
                      studyCount.get(b.id) ? `${studyCount.get(b.id)} stud${studyCount.get(b.id) === 1 ? "y" : "ies"}` : ""].filter(Boolean).join(" · ")}</div>
                  </div>
                  {b.pageCount ? <span className="badge">{Math.round((b.currentPage / b.pageCount) * 100)}%</span> : null}
                  <span className="chev">›</span>
                </li>
              ))}
            </ul>
          </Card>
        );
      })}
      <AddBook />
      <p className="small muted center">The status is just your label. Which books each phase uses, and how much, is set in Phases; a finished book stops getting sessions.
        PDFs stay on the device where you add them.</p>
    </>
  );
}

function AddBook() {
  const [b, setB] = useState({ title: "", author: "", block: "estrategia" as Block, status: "en-cola" as BookStatus });
  return (
    <Card title="Add a book">
      <div className="header-form">
        <label>Title <input value={b.title} onChange={(e) => setB({ ...b, title: e.target.value })} /></label>
        <label>Author <input value={b.author} onChange={(e) => setB({ ...b, author: e.target.value })} /></label>
        <label>Block
          <select value={b.block} onChange={(e) => setB({ ...b, block: e.target.value as Block })}>
            {BLOCKS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
        </label>
        <label>Status
          <select value={b.status} onChange={(e) => setB({ ...b, status: e.target.value as BookStatus })}>
            {ORDER.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
        </label>
      </div>
      <button className="btn primary" disabled={!b.title.trim()}
              onClick={async () => { await addBook({ ...b, title: b.title.trim(), author: b.author.trim() || undefined }); setB({ ...b, title: "", author: "" }); }}>Add</button>
    </Card>
  );
}

function BookView({ book, minutes, onClose }: { book: Book; minutes: number; onClose: () => void }) {
  // undefined: buscando · null: no está en este dispositivo
  const [file, setFile] = useState<Blob | null>();
  const [board, setBoard] = useState(false);
  const [msg, setMsg] = useState<string>();
  const timer = useTimer();
  useEffect(() => { loadBookFile(book.id).then((f) => setFile(f ?? null)); }, [book.id, book.fileName]);
  // Con el PDF abierto el tiempo cuenta solo (en papel, con el cronómetro)
  useActiveTime(book.block, "book", book.id, !!file);
  useRingBlock(book.block);
  const narrow = useNarrow();

  const onPage = useCallback((n: number) => db.books.update(book.id, { currentPage: n }), [book.id]);
  const onPageCount = useCallback((n: number) => { if (n !== book.pageCount) db.books.update(book.id, { pageCount: n }); }, [book.id, book.pageCount]);

  const upload = async (f?: File) => {
    if (!f) return;
    setMsg(undefined);
    try { await saveBookFile(book, f); setFile(await loadBookFile(book.id) ?? null); } catch (e) { setMsg(`Couldn't save the PDF: ${(e as Error).message}`); }
  };
  const reading = timer?.ref?.id === book.id;

  // El tablero vive aquí para no perder lo que hay al ocultarlo
  const gt = useGameTree(() => emptyTree());
  const [study, setStudy] = useState<{ id?: string; title: string; edited: boolean }>({ title: "", edited: false });
  const studies = useLiveQuery(async () => (await db.bookStudies.where("bookId").equals(book.id).toArray())
    .sort((a, b) => (a.page ?? 1e9) - (b.page ?? 1e9) || b.updated.localeCompare(a.updated)), [book.id]);
  const dirty = gt.dirty || study.edited;
  const discard = () => !dirty || confirm("Discard the unsaved changes on the board?");

  const openStudy = (x: BookStudy) => {
    if (x.id === study.id || !discard()) return;
    gt.reset(parsePgnTree(x.pgn).tree);
    setStudy({ id: x.id, title: x.title, edited: false });
    setBoard(true);
    if (file && x.page) onPage(x.page);
  };
  const newStudy = () => {
    if (!discard()) return;
    gt.reset(emptyTree());
    setStudy({ title: "", edited: false });
  };
  const saveStudy = async () => {
    const now = new Date().toISOString();
    const title = study.title.trim() || `Page ${book.currentPage}`;
    const pgn = writePgn({ ...gt.tree, headers: { ...gt.tree.headers, Event: title } });
    if (study.id) await db.bookStudies.update(study.id, { title, pgn, updated: now });
    else {
      const id = newId();
      await db.bookStudies.add({ id, bookId: book.id, title, page: book.currentPage, pgn, created: now, updated: now });
      setStudy((x) => ({ ...x, id }));
    }
    setStudy((x) => ({ ...x, title, edited: false }));
    gt.markSaved();
  };

  return (
    <>
      <div className="ring-row">
        <button className="btn ghost small" onClick={() => { if (discard()) onClose(); }}>‹ Books</button>
        <strong className="grow center ellipsis">{book.title}</strong>
      </div>

      <div className={`book-layout ${board ? "with-board" : ""}`}>
        <div className="book-main">
          {file === undefined && <p className="muted center small">Looking for the PDF…</p>}
          {file && <PdfReader blob={file} page={book.currentPage} onPage={onPage} onPageCount={onPageCount} />}
          {file === null && (
            <Card title="Paper book">
              <p className="small muted">{book.fileName ? `The PDF (${book.fileName}) was added on another device. ` : ""}
                Add the PDF on this device, or read on paper with the timer and keep your page here.</p>
              <div className="row">
                <label className="btn">Add PDF
                  <input type="file" accept="application/pdf" hidden onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
                </label>
                {!reading && <button className="btn primary" onClick={() => startTimer(book.block, `Reading: ${book.title}`, undefined, { type: "book", id: book.id })}>Start reading timer</button>}
                {reading && <span className="small good">Timer running (see the bar below)</span>}
              </div>
              <PaperProgress book={book} />
            </Card>
          )}
        </div>
        {board && (
          <div className="book-board">
            <BookBoard gt={gt} title={study.title} floating={narrow && !!file} saved={!!study.id && !dirty}
                       onTitle={(t) => setStudy({ ...study, title: t, edited: true })} onSave={saveStudy} onNew={newStudy} />
          </div>
        )}
      </div>

      <div className="row">
        <button className={`btn small ${board ? "on" : ""}`} onClick={() => setBoard(!board)}>{board ? "Hide board" : "Analysis board"}</button>
        <span className="grow" />
        <span className="small muted">{fmtMin(minutes)} read</span>
      </div>
      {msg && <p className="callout warn">{msg}</p>}

      {studies && <StudyList studies={studies} current={study.id} onOpen={openStudy}
        onDelete={async (x) => {
          if (!confirm(`Delete the study "${x.title}"?`)) return;
          await db.bookStudies.delete(x.id);
          if (x.id === study.id) setStudy({ title: study.title, edited: true });
        }} />}

      <BookDetails book={book} hasFile={!!file} onFile={upload}
                   onRemoveFile={async () => { await deleteBookFile(book.id); await db.books.update(book.id, { fileName: undefined }); setFile(null); }}
                   onDelete={onClose} />
    </>
  );
}

function PaperProgress({ book }: { book: Book }) {
  return (
    <div className="header-form">
      <label>Page <input type="number" min={1} defaultValue={book.currentPage} key={book.currentPage}
                         onBlur={(e) => { const v = +e.target.value; if (v >= 1 && v !== book.currentPage) db.books.update(book.id, { currentPage: v }); }} /></label>
      <label>Of <input type="number" min={1} defaultValue={book.pageCount ?? ""} key={`n${book.pageCount}`} placeholder="pages"
                       onBlur={(e) => { const v = +e.target.value; db.books.update(book.id, { pageCount: v >= 1 ? v : undefined }); }} /></label>
      <label className="span2">Chapter <input defaultValue={book.currentChapter ?? ""} key={`c${book.currentChapter}`}
                       onBlur={(e) => db.books.update(book.id, { currentChapter: e.target.value.trim() || undefined })} /></label>
    </div>
  );
}

/** Tablero para seguir las partidas del libro, con su título; se pueden colocar posiciones */
function BookBoard({ gt, title, saved, floating, onTitle, onSave, onNew }: {
  gt: GameTreeState; title: string; saved: boolean; floating: boolean; onTitle: (t: string) => void; onSave: () => void; onNew: () => void;
}) {
  const [orientation, setOrientation] = useState<"white" | "black">("white");
  const [editing, setEditing] = useState(false);
  if (editing) return <PositionEditor initialFen={gt.tree.root.fen} onCancel={() => setEditing(false)} onDone={(f) => { gt.reset(emptyTree(f)); setEditing(false); }} />;
  return (
    <AnalysisBoard gt={gt} orientation={orientation} floating={floating} onFlip={() => setOrientation(orientation === "white" ? "black" : "white")}>
      <div className="row">
        <input className="grow" placeholder="Title, e.g. Réti – Bogoljubov, 1924" value={title} onChange={(e) => onTitle(e.target.value)} />
        <button className="btn small primary" disabled={saved} onClick={onSave}>{saved ? "Saved ✓" : "Save"}</button>
      </div>
      <div className="row">
        <button className="btn small" onClick={() => setEditing(true)}>Set up a position</button>
        <button className="btn ghost small" onClick={onNew}>New study</button>
      </div>
    </AnalysisBoard>
  );
}

/** Lo estudiado con este libro, por página: al abrirlo, el tablero lo carga y el PDF va a esa página */
function StudyList({ studies, current, onOpen, onDelete }: {
  studies: BookStudy[]; current?: string; onOpen: (s: BookStudy) => void; onDelete: (s: BookStudy) => void;
}) {
  return (
    <Card title={`Studies from this book (${studies.length})`}>
      {!studies.length && <p className="small muted">Open the analysis board, play through a game or position from the book and press Save.
        It's kept with the book, on all your devices.</p>}
      <ul className="list">
        {studies.map((x) => {
          const moves = mainline(parsePgnTree(x.pgn).tree).length;
          return (
            <li key={x.id} className={x.id === current ? "on" : ""} onClick={() => onOpen(x)}>
              <div className="grow">
                <div className="list-title">{x.title}</div>
                <div className="list-sub">{[x.page && `p. ${x.page}`, `${Math.ceil(moves / 2)} move${moves > 2 || !moves ? "s" : ""}`,
                  new Date(x.updated).toLocaleDateString("en-US", { day: "numeric", month: "short" })].filter(Boolean).join(" · ")}</div>
              </div>
              <button className="btn ghost small" aria-label="Delete study" onClick={(e) => { e.stopPropagation(); onDelete(x); }}>✕</button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function BookDetails({ book, hasFile, onFile, onRemoveFile, onDelete }: {
  book: Book; hasFile: boolean; onFile: (f?: File) => void; onRemoveFile: () => void; onDelete: () => void;
}) {
  return (
    <Card title="Book">
      <div className="chips">
        {ORDER.map((s) => <button key={s} className={book.status === s ? "on" : ""} onClick={() => setStatus(book, s)}>{STATUS_LABEL[s]}</button>)}
      </div>
      <details className="small">
        <summary className="muted">Edit details and notes</summary>
        <div className="header-form">
          <label>Title <input defaultValue={book.title} onBlur={(e) => e.target.value.trim() && db.books.update(book.id, { title: e.target.value.trim() })} /></label>
          <label>Author <input defaultValue={book.author ?? ""} onBlur={(e) => db.books.update(book.id, { author: e.target.value.trim() || undefined })} /></label>
          <label>Block
            <select value={book.block} onChange={(e) => db.books.update(book.id, { block: e.target.value as Block })}>
              {BLOCKS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
            </select>
          </label>
        </div>
        <textarea rows={4} placeholder="Notes: ideas, key positions, what to remember…" defaultValue={book.notes ?? ""}
                  onBlur={(e) => db.books.update(book.id, { notes: e.target.value.trim() || undefined })} />
      </details>
      <div className="row">
        {hasFile
          ? <button className="btn small" onClick={() => { if (confirm("Remove the PDF from this device? Your page and time are kept.")) onRemoveFile(); }}>Remove PDF</button>
          : null}
        <label className="btn small">{hasFile ? "Replace PDF" : "Add PDF"}
          <input type="file" accept="application/pdf" hidden onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        <span className="grow" />
        <button className="btn ghost small" onClick={async () => { if (confirm(`Delete "${book.title}" and its studies? Its reading time stays in your stats.`)) { await deleteBook(book); onDelete(); } }}>Delete</button>
      </div>
    </Card>
  );
}
