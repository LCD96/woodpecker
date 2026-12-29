// Estado de un árbol de variantes en pantalla: el árbol, la jugada actual y si hay cambios sin guardar.
// Cada edición crea un árbol nuevo (son pequeños), así React ve el cambio.

import { useCallback, useMemo, useState } from "react";
import {
  addMove, deleteNode, indexTree, isMainline, pathTo, promote, updateNode,
  type GameTree, type MoveNode, type Shape, type TreeNode,
} from "./tree";

/** Valoraciones de la jugada (!, ?, !!, ??, !?, ?!): solo una a la vez */
const MOVE_NAGS = new Set([1, 2, 3, 4, 5, 6]);

export function useGameTree(initial: () => GameTree) {
  const [s, setS] = useState(() => ({ tree: initial(), cur: "root", dirty: false }));
  const idx = useMemo(() => indexTree(s.tree), [s.tree]);
  const entry = idx.get(s.cur) ?? idx.get("root")!;
  const node: TreeNode = entry.node;
  const path = useMemo(() => pathTo(idx, s.cur), [idx, s.cur]);

  const goTo = useCallback((id: string) => setS((x) => ({ ...x, cur: id })), []);
  const edit = (tree: GameTree, cur = s.cur) => setS({ tree, cur, dirty: true });

  const play = useCallback((uci: string) => {
    setS((x) => {
      const r = addMove(x.tree, x.cur, uci);
      if (!r) return x;
      const existed = indexTree(x.tree).get(x.cur)?.node.children.some((c) => c.id === r.id);
      return existed ? { ...x, cur: r.id } : { tree: r.tree, cur: r.id, dirty: true };
    });
  }, []);

  return {
    tree: s.tree, node, path, cur: s.cur, dirty: s.dirty,
    parent: entry.parent,
    isMain: isMainline(idx, s.cur),
    goTo, play,
    next: () => { if (node.children[0]) goTo(node.children[0].id); },
    prev: () => { if (entry.parent) goTo(entry.parent.id); },
    first: () => goTo("root"),
    /** Hasta el final de la línea en la que estás */
    last: () => { let n: TreeNode = node; while (n.children[0]) n = n.children[0]; goTo(n.id); },
    comment: (text: string) => edit(updateNode(s.tree, s.cur, { comment: text.trim() || undefined })),
    toggleNag: (code: number) => {
      if (node.id === "root") return;
      const cur = (node as MoveNode).nags ?? [];
      const nags = cur.includes(code) ? cur.filter((n) => n !== code) : [...cur.filter((n) => !MOVE_NAGS.has(n) || !MOVE_NAGS.has(code)), code];
      edit(updateNode(s.tree, s.cur, { nags: nags.length ? nags : undefined }));
    },
    setShapes: (shapes: Shape[]) => edit(updateNode(s.tree, s.cur, { shapes: shapes.length ? shapes : undefined })),
    remove: () => { const r = deleteNode(s.tree, s.cur); edit(r.tree, r.id); },
    promote: () => edit(promote(s.tree, s.cur)),
    /** Sustituye todo (p. ej. tras cargar de nuevo la partida) */
    reset: (tree: GameTree) => setS({ tree, cur: "root", dirty: false }),
    markSaved: () => setS((x) => ({ ...x, dirty: false })),
  };
}

export type GameTreeState = ReturnType<typeof useGameTree>;
