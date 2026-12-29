// Partidas: lista con filtros e importación de Lichess; al abrir una, el tablero de análisis con su PGN.

import { useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { AnalysisBoard } from "../components/AnalysisBoard";
import { GuidedAnalysis } from "../components/GuidedAnalysis";
import { TodayRing } from "../components/PlanParts";
import { Card } from "../components/charts";
import { db, type AnalysisStatus, type Game } from "../lib/db";
import { hasEvals, importLichess, lichessUrl, myScore, opponent, refreshFromLichess, toPgnDate } from "../lib/games";
import type { Go } from "../lib/nav";
import { parseHeaders, parsePgnTree, writePgn } from "../lib/pgn/tree";
import { useGameTree } from "../lib/pgn/useGameTree";
import { useSettings } from "../lib/settings";
import { useActiveTime } from "../lib/time";

const STATUS: Record<AnalysisStatus, string> = {
  pendiente: "To analyse", propio: "Own analysis", motor: "Engine check", terminado: "Done",
};
const SOURCES: Record<Game["source"], string> = { lichess: "Lichess", club: "Club", manual: "Other" };
const RESULT_LABEL = { 1: "Win", 0.5: "Draw", 0: "Loss" } as const;

const fmtDate = (d: string) => new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString("en-US", { day: "numeric", month: "short", year: "numeric" });

interface Filters { source?: Game["source"]; speed?: string; color?: Game["myColor"]; result?: 1 | 0.5 | 0; status?: AnalysisStatus; q: string; }

/** `initialOpen`: abrir directamente una partida (p. ej. desde Repaso) */
export function Games({ go, initialOpen }: { go: Go; initialOpen?: string }) {
  const games = useLiveQuery(() => db.games.orderBy("date").reverse().toArray(), []);
  const [open, setOpen] = useState(initialOpen);
  const [f, setF] = useState<Filters>({ q: "" });
  const [msg, setMsg] = useState<{ tone: "good" | "warn" | "info"; text: string }>();
  const [busy, setBusy] = useState(false);
  const { lichessUser, lichessSpeeds } = useSettings();

  const shown = useMemo(() => (games ?? []).filter((g) =>
    (!f.source || g.source === f.source) && (!f.speed || g.speed === f.speed) && (!f.color || g.myColor === f.color)
    && (f.result === undefined || myScore(g) === f.result) && (!f.status || g.analysisStatus === f.status)
    && (!f.q || `${g.opening ?? ""} ${g.eco ?? ""} ${opponent(g)} ${g.event ?? ""}`.toLowerCase().includes(f.q.toLowerCase())),
  ), [games, f]);

  if (!games) return <p className="muted center">Loading…</p>;
  const current = open && games.find((g) => g.id === open);
  if (current) return <GameView key={current.id} game={current} onClose={() => setOpen(undefined)} />;

  const sync = async () => {
    setBusy(true); setMsg(undefined);
    try {
      const r = await importLichess();
      setMsg({ tone: "good", text: r.added
        ? `${r.added} new game${r.added === 1 ? "" : "s"}${r.withoutEvals ? `, ${r.withoutEvals} without computer analysis` : ""}.`
        : "No new games." });
    } catch (e) { setMsg({ tone: "warn", text: (e as Error).message }); }
    setBusy(false);
  };
  const speeds = [...new Set(games.map((g) => g.speed))];
  const chip = <K extends keyof Filters>(k: K, v: Filters[K], label: string) => (
    <button key={`${k}-${String(v)}`} className={f[k] === v ? "on" : ""} onClick={() => setF({ ...f, [k]: f[k] === v ? undefined : v })}>{label}</button>
  );

  return (
    <>
      <Card title="Lichess" right={lichessUser
        ? <button className="btn primary" disabled={busy} onClick={sync}>{busy ? "Importing…" : "Import new games"}</button>
        : <button className="btn" onClick={() => go("settings")}>Connect</button>}>
        <p className="small muted">{lichessUser
          ? <>Imports {lichessSpeeds.join(" and ")} games of <strong>{lichessUser}</strong> since the last import (change the time controls in Settings).</>
          : "Connect your Lichess account in Settings to import your games."}</p>
        {msg && <p className={`callout ${msg.tone}`}>{msg.text}</p>}
      </Card>

      {games.length > 0 && (
        <Card>
          <input placeholder="Search opening, opponent, event…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
          <div className="chips">
            {(Object.keys(SOURCES) as Game["source"][]).filter((s) => games.some((g) => g.source === s)).map((s) => chip("source", s, SOURCES[s]))}
            {speeds.map((s) => chip("speed", s, s))}
          </div>
          <div className="chips">
            {chip("color", "white", "White")}{chip("color", "black", "Black")}
            {chip("result", 1, "Wins")}{chip("result", 0.5, "Draws")}{chip("result", 0, "Losses")}
          </div>
          <div className="chips">
            {(Object.keys(STATUS) as AnalysisStatus[]).map((s) => chip("status", s, STATUS[s]))}
          </div>
        </Card>
      )}

      {shown.length ? (
        <ul className="list games-list card">
          {shown.map((g) => {
            const s = myScore(g);
            return (
              <li key={g.id} onClick={() => setOpen(g.id)}>
                <div className="grow">
                  <div className="list-title">
                    <span className={`dot ${g.myColor}`} /> vs {opponent(g)}{" "}
                    <span className={s === 1 ? "good" : s === 0 ? "bad" : "muted"}>{s === undefined ? "·" : RESULT_LABEL[s]}</span>
                  </div>
                  <div className="list-sub">{fmtDate(g.date)} · {g.speed} · {SOURCES[g.source]}{g.opening ? ` · ${g.opening}` : ""}</div>
                </div>
                <span className={`badge ${g.analysisStatus === "terminado" ? "good" : g.analysisStatus === "pendiente" ? "" : "info"}`}>{STATUS[g.analysisStatus]}</span>
                {!hasEvals(g.pgn) && g.source === "lichess" && <span className="badge" title="No computer analysis on Lichess">no evals</span>}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="small muted center">{games.length ? "No games match these filters." : "No games yet. Import them from Lichess or add a club game."}</p>
      )}
      <button className="btn" onClick={() => go("addGame")}>Add a game</button>
    </>
  );
}

function GameView({ game, onClose }: { game: Game; onClose: () => void }) {
  const gt = useGameTree(() => parsePgnTree(game.pgn).tree);
  const [orientation, setOrientation] = useState(game.myColor);
  const flip = () => setOrientation(orientation === "white" ? "black" : "white");
  const [guided, setGuided] = useState(game.analysisStatus !== "terminado");
  const [msg, setMsg] = useState<string>();
  useActiveTime("analisis", "game", game.id);

  const save = async () => {
    // Las cabeceras pueden haber cambiado en "Edit details" mientras tanto
    const latest = await db.games.get(game.id);
    const headers = latest ? parseHeaders(latest.pgn) : gt.tree.headers;
    await db.games.update(game.id, { pgn: writePgn({ ...gt.tree, headers }), edited: true });
    gt.markSaved();
  };
  const close = () => { if (!gt.dirty || confirm("Leave without saving your changes?")) onClose(); };
  const refresh = async () => {
    if (game.edited && !confirm("Replace this game with the version on Lichess? Your variations and comments in it will be lost.")) return;
    try {
      const g = await refreshFromLichess(game);
      gt.reset(parsePgnTree(g.pgn).tree);
      setMsg(g.hasEvals ? "Computer analysis loaded." : "Still no computer analysis on Lichess.");
    } catch (e) { setMsg((e as Error).message); }
  };
  const url = lichessUrl(game);

  return (
    <>
      <div className="ring-row">
        <button className="btn ghost" onClick={close}>‹ Games</button>
        <strong className="grow center">{game.white} – {game.black} · {game.result}</strong>
        <TodayRing block="analisis" />
        <button className="btn primary small" disabled={!gt.dirty} onClick={save}>Save</button>
      </div>
      <p className="small muted center">{fmtDate(game.date)} · {game.speed}{game.timeControl ? ` ${game.timeControl}` : ""}
        {game.event ? ` · ${game.event}` : ""}{game.round ? ` R${game.round}` : ""}{game.opening ? ` · ${game.eco ?? ""} ${game.opening}` : ""}</p>

      {game.source === "lichess" && !hasEvals(game.pgn) && (
        <p className="callout info">No computer analysis on Lichess yet.{" "}
          {url && <a href={url} target="_blank" rel="noreferrer">Request it on Lichess ↗</a>} then{" "}
          <button className="link" onClick={refresh}>refresh</button>.</p>
      )}
      {msg && <p className="callout info" onClick={() => setMsg(undefined)}>{msg}</p>}

      <div className="seg wide">
        <button className={guided ? "on" : ""} onClick={() => setGuided(true)}>Guided analysis</button>
        <button className={guided ? "" : "on"} onClick={() => setGuided(false)}>Free board</button>
      </div>
      {guided
        ? <GuidedAnalysis game={game} gt={gt} orientation={orientation} onFlip={flip} />
        : <AnalysisBoard gt={gt} orientation={orientation} onFlip={flip} />}

      <Card title="Game">
        <div className="chips">
          {(Object.keys(STATUS) as AnalysisStatus[]).map((s) => (
            <button key={s} className={game.analysisStatus === s ? "on" : ""} onClick={() => db.games.update(game.id, { analysisStatus: s })}>{STATUS[s]}</button>
          ))}
        </div>
        <HeaderForm game={game} />
        <div className="row">
          {url && <a className="btn small" href={url} target="_blank" rel="noreferrer">Open on Lichess ↗</a>}
          {game.lichessId && <button className="btn small" onClick={refresh}>Refresh from Lichess</button>}
          <button className="btn small" onClick={() => navigator.clipboard?.writeText(writePgn(gt.tree)).then(() => setMsg("PGN copied."))}>Copy PGN</button>
          <button className="btn ghost small" onClick={async () => {
            if (confirm("Delete this game?")) { await db.games.delete(game.id); onClose(); }
          }}>Delete</button>
        </div>
      </Card>
    </>
  );
}

/** Datos de la partida editables; se guardan también en las cabeceras del PGN */
function HeaderForm({ game }: { game: Game }) {
  const pick = (x: Game) => ({ white: x.white, black: x.black, myColor: x.myColor, result: x.result, date: x.date, timeControl: x.timeControl, event: x.event, round: x.round });
  const [g, setG] = useState(() => pick(game));
  const changed = JSON.stringify(g) !== JSON.stringify(pick(game));
  const save = async () => {
    const latest = await db.games.get(game.id);
    const { tree } = parsePgnTree(latest?.pgn ?? game.pgn);
    tree.headers = { ...tree.headers, White: g.white, Black: g.black, Result: g.result, Date: toPgnDate(g.date),
      ...(g.event ? { Event: g.event } : {}), ...(g.round ? { Round: g.round } : {}), ...(g.timeControl ? { TimeControl: g.timeControl } : {}) };
    await db.games.update(game.id, { ...g, pgn: writePgn(tree) });
  };
  return (
    <details className="small">
      <summary className="muted">Edit details</summary>
      <div className="header-form">
        <label>White <input value={g.white} onChange={(e) => setG({ ...g, white: e.target.value })} /></label>
        <label>Black <input value={g.black} onChange={(e) => setG({ ...g, black: e.target.value })} /></label>
        <label>I played
          <select value={g.myColor} onChange={(e) => setG({ ...g, myColor: e.target.value as Game["myColor"] })}>
            <option value="white">White</option><option value="black">Black</option>
          </select>
        </label>
        <label>Result
          <select value={g.result} onChange={(e) => setG({ ...g, result: e.target.value as Game["result"] })}>
            {["1-0", "0-1", "1/2-1/2", "*"].map((r) => <option key={r}>{r}</option>)}
          </select>
        </label>
        <label>Date <input type="date" value={g.date.slice(0, 10)} onChange={(e) => setG({ ...g, date: e.target.value })} /></label>
        <label>Time control <input value={g.timeControl ?? ""} placeholder="5400+30" onChange={(e) => setG({ ...g, timeControl: e.target.value || undefined })} /></label>
        <label>Event <input value={g.event ?? ""} onChange={(e) => setG({ ...g, event: e.target.value || undefined })} /></label>
        <label>Round <input value={g.round ?? ""} onChange={(e) => setG({ ...g, round: e.target.value || undefined })} /></label>
      </div>
      <button className="btn small primary" disabled={!changed} onClick={save}>Save details</button>
    </details>
  );
}
