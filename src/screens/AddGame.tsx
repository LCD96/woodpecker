// Añadir partidas: pegar o subir un PGN (una o varias), o introducirla jugada a jugada copiando la planilla.

import { useState } from "react";
import { AnalysisBoard } from "../components/AnalysisBoard";
import { PositionEditor } from "../components/PositionEditor";
import { Card } from "../components/charts";
import type { Game } from "../lib/db";
import { gameFromPgn, readPgnGames, saveGames, toPgnDate, type PgnDraft } from "../lib/games";
import type { Go } from "../lib/nav";
import { START_FEN } from "../lib/openings/chess";
import { emptyTree, writePgn } from "../lib/pgn/tree";
import { useGameTree } from "../lib/pgn/useGameTree";
import { today } from "../lib/plan";
import { useSettings } from "../lib/settings";

const SPEEDS = ["classical", "rapid", "blitz", "bullet"];

export function AddGame({ go }: { go: Go }) {
  const [mode, setMode] = useState<"pgn" | "board">("board");
  return (
    <>
      <div className="seg wide">
        <button className={mode === "board" ? "on" : ""} onClick={() => setMode("board")}>Enter moves</button>
        <button className={mode === "pgn" ? "on" : ""} onClick={() => setMode("pgn")}>Paste or upload PGN</button>
      </div>
      {mode === "pgn" ? <PgnImport go={go} /> : <BoardEntry go={go} />}
    </>
  );
}

function PgnImport({ go }: { go: Go }) {
  const [text, setText] = useState("");
  const [drafts, setDrafts] = useState<(PgnDraft & { speed?: string })[]>();
  const [source, setSource] = useState<Game["source"]>("club");
  const [msg, setMsg] = useState<string>();

  const read = async (t: string) => {
    setMsg(undefined);
    const ds = await readPgnGames(t);
    setDrafts(ds);
    if (!ds.length) setMsg("No games found in that text.");
  };
  const save = async () => {
    if (!drafts) return;
    const r = await saveGames(drafts.map((d) => gameFromPgn(d.pgn, d.myColor ?? "white", source, d.speed)));
    setMsg(`${r.added} game${r.added === 1 ? "" : "s"} added${r.duplicates ? ` · ${r.duplicates} already there` : ""}.`);
    setDrafts(undefined); setText("");
  };

  return (
    <Card>
      <textarea rows={6} placeholder="Paste one or more games in PGN…" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="row">
        <button className="btn" disabled={!text.trim()} onClick={() => read(text)}>Read</button>
        <label className="btn">Upload .pgn
          <input type="file" accept=".pgn,application/x-chess-pgn,text/plain" hidden
                 onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) { const t = await f.text(); setText(t); read(t); } }} />
        </label>
      </div>
      {drafts && drafts.length > 0 && <>
        <div className="seg">
          <button className={source === "club" ? "on" : ""} onClick={() => setSource("club")}>Club</button>
          <button className={source === "manual" ? "on" : ""} onClick={() => setSource("manual")}>Other</button>
        </div>
        <ul className="list">
          {drafts.map((d, i) => {
            const set = (patch: Partial<PgnDraft & { speed?: string }>) => setDrafts(drafts.map((x, j) => (j === i ? { ...x, ...patch } : x)));
            return (
              <li key={i} className="draft">
                <div className="grow">
                  <div className="list-title">{d.headers.White ?? "?"} – {d.headers.Black ?? "?"} · {d.headers.Result ?? "*"}</div>
                  <div className="list-sub">{d.headers.Date ?? ""} {d.headers.Event ?? ""}</div>
                </div>
                <select value={d.myColor ?? ""} onChange={(e) => set({ myColor: e.target.value as "white" | "black" })} aria-label="I played">
                  <option value="" disabled>I played…</option><option value="white">White</option><option value="black">Black</option>
                </select>
              </li>
            );
          })}
        </ul>
        <p className="small muted">Tip: add your name as it appears in club PGNs in Settings, so the colour is picked for you.</p>
        <button className="btn primary" disabled={drafts.some((d) => !d.myColor)} onClick={save}>Add {drafts.length} game{drafts.length === 1 ? "" : "s"}</button>
      </>}
      {msg && <p className="callout info">{msg} {msg.includes("added") && <button className="link" onClick={() => go("games")}>See games</button>}</p>}
    </Card>
  );
}

function BoardEntry({ go }: { go: Go }) {
  const { otbNames, lichessUser } = useSettings();
  const me = otbNames[0] ?? lichessUser ?? "Me";
  const [h, setH] = useState({ opponent: "", myColor: "white" as Game["myColor"], result: "*" as Game["result"], timeControl: "5400+30",
    speed: "classical", event: "", round: "", date: today(), source: "club" as Game["source"] });
  const [fen, setFen] = useState(START_FEN);
  const [editing, setEditing] = useState(false);
  const gt = useGameTree(() => emptyTree());
  const [saved, setSaved] = useState(false);

  const save = async () => {
    const white = h.myColor === "white" ? me : h.opponent || "?", black = h.myColor === "black" ? me : h.opponent || "?";
    const headers: Record<string, string> = {
      Event: h.event || "?", Site: "?", Date: toPgnDate(h.date), Round: h.round || "?", White: white, Black: black, Result: h.result,
      ...(h.timeControl ? { TimeControl: h.timeControl } : {}),
    };
    const pgn = writePgn({ headers, root: { ...gt.tree.root, fen } });
    await saveGames([gameFromPgn(pgn, h.myColor, h.source, h.speed)]);
    gt.reset(emptyTree(fen));
    setSaved(true);
  };

  if (editing) return <PositionEditor initialFen={fen} onCancel={() => setEditing(false)}
                                       onDone={(f) => { setFen(f); gt.reset(emptyTree(f)); setEditing(false); }} />;
  return (
    <>
      <Card title="Game details">
        <div className="header-form">
          <label>Opponent <input value={h.opponent} onChange={(e) => setH({ ...h, opponent: e.target.value })} /></label>
          <label>I played
            <select value={h.myColor} onChange={(e) => setH({ ...h, myColor: e.target.value as Game["myColor"] })}>
              <option value="white">White</option><option value="black">Black</option>
            </select>
          </label>
          <label>Result
            <select value={h.result} onChange={(e) => setH({ ...h, result: e.target.value as Game["result"] })}>
              {["1-0", "0-1", "1/2-1/2", "*"].map((r) => <option key={r}>{r}</option>)}
            </select>
          </label>
          <label>Date <input type="date" value={h.date} onChange={(e) => setH({ ...h, date: e.target.value })} /></label>
          <label>Time control <input value={h.timeControl} placeholder="5400+30" onChange={(e) => setH({ ...h, timeControl: e.target.value })} /></label>
          <label>Speed
            <select value={h.speed} onChange={(e) => setH({ ...h, speed: e.target.value })}>{SPEEDS.map((s) => <option key={s}>{s}</option>)}</select>
          </label>
          <label>Event <input value={h.event} placeholder="Club championship" onChange={(e) => setH({ ...h, event: e.target.value })} /></label>
          <label>Round <input value={h.round} onChange={(e) => setH({ ...h, round: e.target.value })} /></label>
        </div>
        <div className="row">
          <div className="seg">
            <button className={h.source === "club" ? "on" : ""} onClick={() => setH({ ...h, source: "club" })}>Club</button>
            <button className={h.source === "manual" ? "on" : ""} onClick={() => setH({ ...h, source: "manual" })}>Other</button>
          </div>
          <button className="btn small" onClick={() => setEditing(true)}>{fen === START_FEN ? "Set up a position" : "Edit position"}</button>
        </div>
      </Card>

      <AnalysisBoard gt={gt} orientation={h.myColor} engineAllowed={false} />

      <div className="row">
        <button className="btn primary" disabled={!gt.tree.root.children.length} onClick={save}>Save game</button>
        {saved && <span className="small good">Saved ✓ <button className="link" onClick={() => go("games")}>See games</button></span>}
      </div>
    </>
  );
}
