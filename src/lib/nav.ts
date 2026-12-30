/** Pantallas de la app; cada pestaña de abajo agrupa varias */
export type View = "today" | "week" | "phases" | "woodpecker" | "library" | "review" | "openings" | "games" | "addGame" | "books" | "concepts" | "stats" | "phaseReview" | "data" | "settings";

import type { LibraryMode } from "./library";

/** Destino de un botón: una pantalla, entrenar un repertorio concreto, abrir una partida, un libro o un modo de la biblioteca */
export type Target = View | { train: string } | { game: string } | { library: LibraryMode } | { book: string } | { concept: string };

export type Go = (t: Target) => void;
