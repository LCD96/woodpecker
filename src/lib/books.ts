// Libros: lista con estado y página, y los PDF guardados en este dispositivo.
// Los PDF van en OPFS (navigator.storage.getDirectory), nunca en la base sincronizada ni en las copias:
// en otro dispositivo hay que volver a añadirlos. Donde OPFS no deja escribir, en una tabla local.
// El estado es una etiqueta tuya, puede haber varios libros activos en un bloque; los que usa cada fase van en sus fuentes.

import { db, newId, type Block, type Book, type BookStatus } from "./db";

const now = () => new Date().toISOString();
const seed = (id: string, title: string, author: string, block: Block, status: BookStatus, order: number): Book =>
  ({ id, title, author, block, status, order, currentPage: 1, created: "2026-12-30T00:00:00.000Z" });

/** Ids fijos: el mismo libro en todos los dispositivos aunque se cree en varios a la vez */
const DEFAULT_BOOKS: Book[] = [
  seed("#bk-chernev", "Logical Chess: Move by Move", "Irving Chernev", "estrategia", "activo", 1),
  seed("#bk-stean", "Simple Chess", "Michael Stean", "estrategia", "en-cola", 2),
  seed("#bk-fischer", "My 60 Memorable Games", "Bobby Fischer", "estrategia", "en-cola", 3),
  seed("#bk-silman", "Silman's Complete Endgame Course", "Jeremy Silman", "finales", "en-cola", 1),
  seed("#bk-soltis", "Pawn Structure Chess", "Andrew Soltis", "estrategia", "consulta", 4),
];

export const STATUS_LABEL: Record<BookStatus, string> = { activo: "Reading", "en-cola": "Up next", consulta: "Reference", terminado: "Finished" };

export async function ensureBooks() {
  if (await db.books.count()) return;
  await db.books.bulkPut(DEFAULT_BOOKS);
}

export async function addBook(b: Pick<Book, "title" | "author" | "block" | "status">) {
  const order = Math.max(0, ...(await db.books.toArray()).filter((x) => x.block === b.block).map((x) => x.order)) + 1;
  const book: Book = { ...b, id: newId(), order, currentPage: 1, created: now() };
  await db.books.add(book);
  return book;
}

export async function setStatus(book: Book, status: BookStatus) {
  await db.books.update(book.id, { status, finished: status === "terminado" ? now() : undefined });
}

/** Para las tareas sin libro concreto (las antiguas): el primero que estás leyendo en ese bloque */
export async function activeBook(block: Block) {
  return (await db.books.where("status").equals("activo").toArray()).filter((b) => b.block === block).sort((a, b) => a.order - b.order)[0];
}

/** "Logical Chess: Move by Move" → "Logical Chess", para los títulos de las tareas */
export const shortTitle = (b: Pick<Book, "title">) => b.title.split(/[:(]/)[0].trim();

export async function deleteBook(book: Book) {
  await deleteBookFile(book.id);
  await db.bookStudies.where("bookId").equals(book.id).delete();
  await db.books.delete(book.id);
}

// ---------- PDF en el dispositivo ----------

const fileName = (id: string) => `${id.replace(/[^\w-]/g, "_")}.pdf`;

async function booksDir() {
  if (!navigator.storage?.getDirectory) return;
  try { return await (await navigator.storage.getDirectory()).getDirectoryHandle("books", { create: true }); } catch { return; }
}

export async function saveBookFile(book: Book, file: File) {
  navigator.storage?.persist?.();
  const dir = await booksDir();
  const fh = await dir?.getFileHandle(fileName(book.id), { create: true });
  if (fh && "createWritable" in fh) {
    const w = await fh.createWritable();
    await w.write(file);
    await w.close();
    await db.bookFiles.delete(book.id);
  } else {
    await db.bookFiles.put({ id: book.id, data: file });
  }
  await db.books.update(book.id, { fileName: file.name });
}

export async function loadBookFile(id: string): Promise<Blob | undefined> {
  const dir = await booksDir();
  try {
    const f = await (await dir?.getFileHandle(fileName(id)))?.getFile();
    if (f?.size) return f;
  } catch { /* no está en OPFS */ }
  return (await db.bookFiles.get(id))?.data;
}

export async function deleteBookFile(id: string) {
  const dir = await booksDir();
  await dir?.removeEntry(fileName(id)).catch(() => {});
  await db.bookFiles.delete(id);
}

/** Minutos por libro: lector, cronómetro en papel y tiempo añadido a mano con el libro */
export async function bookMinutes() {
  const out = new Map<string, number>();
  for (const l of await db.timeLogs.toArray()) {
    if (l.refType === "book" && l.refId) out.set(l.refId, (out.get(l.refId) ?? 0) + l.minutes);
  }
  return out;
}
