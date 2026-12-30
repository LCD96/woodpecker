import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { RangeInputs } from "./Library";
import { db } from "../lib/db";
import { SET_NAMES } from "../lib/cycles";
import { estimateRating, warmupRange } from "../lib/library";
import { WOODPECKER2 } from "../lib/puzzleBank";
import { usePuzzleMap } from "../lib/puzzleSet";
import { Card } from "../components/charts";
import { connectByUsername, disconnect, oauthAvailable, startLogin } from "../lib/lichess";
import { setSetting, useSettings } from "../lib/settings";
import { RATING_BUCKETS, SPEEDS } from "../lib/openings/explorer";
import { BLOCKS, WEEKDAYS, blockLabel } from "../lib/plan";
import type { FixedSession } from "../lib/db";

const TOLERANCE = [
  { v: 0.08, label: "Lenient" },
  { v: 0.05, label: "Normal" },
  { v: 0.03, label: "Strict" },
];

const toggle = <T,>(xs: T[], x: T) => (xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x]);

const GOALS = [10, 15, 20, 30, 45, 60, 90];

export function Settings() {
  const s = useSettings();
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<string>();

  const run = async (f: () => Promise<unknown>, ok?: string) => {
    setMsg(undefined);
    try { await f(); if (ok) setMsg(ok); } catch (e) { setMsg((e as Error).message); }
  };

  return (
    <div className="screen">
      <Card title="Weekly planner">
        <p className="small muted">Days you can train and the most you want planned on one day (at most 3 tasks a day).</p>
        <div className="chips">
          {WEEKDAYS.map((d, i) => <button key={d} className={s.planDays.includes(i) ? "on" : ""}
            onClick={() => { const v = toggle(s.planDays, i).sort((a, b) => a - b); if (v.length) setSetting("planDays", v); }}>{d}</button>)}
        </div>
        <label className="field">
          Max per day
          <input type="number" min={10} max={600} step={5} value={s.maxMinutesPerDay}
                 onChange={(e) => { const v = +e.target.value; if (v > 0) setSetting("maxMinutesPerDay", v); }} />
          min
        </label>
        <p className="small muted">Changes apply when you regenerate the week.</p>

        <p className="small">Fixed sessions every week</p>
        <FixedSessions />

        <p className="small">Goal on days with nothing planned</p>
        <p className="small muted">Your daily goal is what's planned for the day. On days without tasks this goal applies instead;
          on rest days (not selected above) nothing is expected and your streak isn't broken.</p>
        <div className="chips">
          {GOALS.map((g) => <button key={g} className={s.dailyGoalMin === g ? "on" : ""} onClick={() => setSetting("dailyGoalMin", g)}>{g} min</button>)}
        </div>
      </Card>

      {WOODPECKER2 && <Woodpecker2 />}

      <Card title="Lichess">
        {s.lichessUser ? (
          <div className="row between">
            <span>Connected as <strong>{s.lichessUser}</strong>{s.lichessToken ? "" : <span className="muted small"> (username only)</span>}</span>
            <button className="btn" onClick={() => run(disconnect)}>Disconnect</button>
          </div>
        ) : (
          <>
            {oauthAvailable()
              ? <button className="btn primary lichess" onClick={() => run(startLogin)}>Log in with Lichess</button>
              : <p className="small muted">Lichess login needs HTTPS. You can still connect with just your username:</p>}
            <form className="row" onSubmit={(e) => { e.preventDefault(); run(() => connectByUsername(name)); }}>
              <input placeholder="Lichess username" value={name} onChange={(e) => setName(e.target.value)} />
              <button className="btn" disabled={!name.trim()}>Connect</button>
            </form>
          </>
        )}
        <p className="small muted">Used to import your games and the mistakes from your analysed games, and for the
          opening explorer at your rating (Lichess only allows it when you log in; with just a username you get master games).</p>
      </Card>

      <Card title="Games">
        <p className="small">Time controls to import from Lichess</p>
        <div className="chips">
          {["blitz", "rapid", "classical", "correspondence"].map((x) => <button key={x} className={s.lichessSpeeds.includes(x) ? "on" : ""}
            onClick={async () => {
              const v = toggle(s.lichessSpeeds, x);
              if (!v.length) return;
              await setSetting("lichessSpeeds", v);
              // Con otros ritmos hay que volver a mirar desde el principio; las que ya están no se duplican
              await setSetting("lichessImportedUntil", undefined);
            }}>{x}</button>)}
        </div>
        <label className="field">
          Your name in club PGNs
          <input key={s.otbNames.join(";")} placeholder="e.g. Chávez, Luis" defaultValue={s.otbNames.join("; ")}
                 onBlur={(e) => setSetting("otbNames", e.target.value.split(";").map((n) => n.trim()).filter(Boolean))} />
        </label>
        <p className="small muted">Separate with ; if it's written in more than one way. Used to tell which colour you played.</p>
        <p className="small">Stockfish depth for game analysis</p>
        <div className="chips">
          {[10, 12, 14, 16, 18].map((d) => <button key={d} className={s.analysisDepth === d ? "on" : ""} onClick={() => setSetting("analysisDepth", d)}>{d}</button>)}
        </div>
        <p className="small muted">Used when a game has no Lichess analysis. Deeper is more accurate but slower, especially on the phone.</p>
      </Card>

      <Card title="Openings">
        <p className="small muted">Explorer statistics "at your level" use Lichess games in these ratings and time controls
          (they need the Lichess login above). Master games are always shown alongside.</p>
        <p className="small">Ratings</p>
          <div className="chips">
            {RATING_BUCKETS.map((r) => <button key={r} className={s.explorerRatings.includes(r) ? "on" : ""}
              onClick={() => { const v = toggle(s.explorerRatings, r).sort((a, b) => a - b); if (v.length) setSetting("explorerRatings", v); }}>{r}+</button>)}
          </div>
          <p className="small">Time controls</p>
          <div className="chips">
            {SPEEDS.map((x) => <button key={x} className={s.explorerSpeeds.includes(x) ? "on" : ""}
              onClick={() => { const v = toggle(s.explorerSpeeds, x); if (v.length) setSetting("explorerSpeeds", v); }}>{x}</button>)}
          </div>
        <p className="small">Moves outside your repertoire</p>
        <div className="chips">
          {TOLERANCE.map((t) => <button key={t.v} className={s.openingTolerance === t.v ? "on" : ""} onClick={() => setSetting("openingTolerance", t.v)}>{t.label}</button>)}
        </div>
        <p className="small muted">A different move only counts as a mistake if it loses more than {Math.round(s.openingTolerance * 100)}% winning
          chances compared with the best move (about {Math.round(Math.log(1 / (0.5 - s.openingTolerance) - 1) / 0.00368208)} centipawns in a level position). Otherwise you just try again.</p>
        <label className="field">
          New positions per day
          <input type="number" min={0} max={200} value={s.newCardsPerDay}
                 onChange={(e) => { const v = +e.target.value; if (v >= 0) setSetting("newCardsPerDay", v); }} />
        </label>
        <label className="field">
          <input type="checkbox" checked={s.openingBonus} onChange={(e) => setSetting("openingBonus", e.target.checked)} />
          Bonus moves
        </label>
        <p className="small muted">Now and then your opponent plays a common or dangerous move you haven't prepared, to see if you find a good answer. It doesn't affect your review schedule.</p>
      </Card>

      {msg && <p className="callout info">{msg}</p>}
    </div>
  );
}

function Woodpecker2() {
  const s = useSettings();
  const data = useLiveQuery(async () => ({
    attempts: await db.attempts.toArray(),
    set2: await db.puzzles.where("setId").equals("s2").count(),
    own: (await db.gameMistakes.toArray()).filter((m) => m.toSet).length,
  }), []);
  const byId = usePuzzleMap();
  const est = data && byId ? estimateRating(data.attempts, byId) : undefined;
  const [lo, hi] = warmupRange(s, est);
  const [range, setRange] = useState<[number, number]>(() => s.warmupRange ?? [lo, hi]);

  const choose = (set: "s1" | "s2") => {
    if (set === s.activeSet) return;
    if (set === "s2" && !confirm("Train set 2 in Woodpecker from now on? Set 1 keeps all its cycles and history, and you can switch back here.")) return;
    setSetting("activeSet", set);
  };

  return (
    <Card title="Woodpecker 2">
      <p className="small">Set you train in Woodpecker</p>
      <div className="seg">
        {(["s1", "s2"] as const).map((x) => <button key={x} className={s.activeSet === x ? "on" : ""} onClick={() => choose(x)}>{SET_NAMES[x]}</button>)}
      </div>
      <p className="small muted">Set 2: {data?.set2 ?? "…"} puzzles (rating 1700–2100){data?.own ? ` + ${data.own} positions from your games` : ""}.
        Each set keeps its own cycles and stats. A cycle in progress waits for you if you switch.</p>
      <label className="field">
        Set 2 cycle days
        <input key={s.s2Deadlines.join()} defaultValue={s.s2Deadlines.join(", ")} placeholder="28, 21, 14, 10, 7, 5"
               onBlur={(e) => { const v = e.target.value.split(/[ ,;]+/).map(Number).filter((n) => n > 0); if (v.length) setSetting("s2Deadlines", v); }} />
      </label>
      <p className="small muted">Days for cycle 1, 2, 3…; the last one repeats. Applies to cycles you start from now on.</p>

      <p className="small">Warm-up puzzles</p>
      <p className="small muted">{est ? <>Estimated puzzle rating: <strong>{est.rating}</strong> (from your first try at {est.from} puzzles).</> : "Not enough puzzles yet to estimate your rating."}</p>
      <div className="seg">
        <button className={s.warmupRange ? "" : "on"} onClick={() => setSetting("warmupRange", undefined)}>From my rating</button>
        <button className={s.warmupRange ? "on" : ""} onClick={() => setSetting("warmupRange", range)}>Fixed range</button>
      </div>
      {s.warmupRange
        ? <RangeInputs min={range[0]} max={range[1]}
            setMin={(v) => { const r: [number, number] = [v, range[1]]; setRange(r); if (v <= range[1]) setSetting("warmupRange", r); }}
            setMax={(v) => { const r: [number, number] = [range[0], v]; setRange(r); if (range[0] <= v) setSetting("warmupRange", r); }} />
        : <p className="small muted">Warm-up uses {lo}–{hi}, 200–400 points below your estimate.</p>}
    </Card>
  );
}

/** Sesiones fijas (la clase del club): día, minutos y a qué bloques va su tiempo */
function FixedSessions() {
  const { fixedSessions } = useSettings();
  const save = (xs: FixedSession[]) => setSetting("fixedSessions", xs);
  const set = (i: number, patch: Partial<FixedSession>) => save(fixedSessions.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <>
      {fixedSessions.map((f, i) => (
        <div key={i} className="panel fixed-session">
          <div className="row">
            <input className="grow" value={f.title} aria-label="Name" onChange={(e) => set(i, { title: e.target.value })} />
            <button className="btn ghost small" aria-label="Remove" onClick={() => save(fixedSessions.filter((_, j) => j !== i))}>✕</button>
          </div>
          <div className="row">
            <select value={f.weekday} aria-label="Day" onChange={(e) => set(i, { weekday: +e.target.value })}>
              {WEEKDAYS.map((d, k) => <option key={d} value={k}>{d}</option>)}
            </select>
            <input type="number" min={5} max={600} step={5} value={f.minutes} aria-label="Minutes"
                   onChange={(e) => { const v = +e.target.value; if (v > 0) set(i, { minutes: v }); }} /> min
          </div>
          <div className="chips">
            {BLOCKS.map((b) => <button key={b.id} className={f.blocks.includes(b.id) ? "on" : ""}
              onClick={() => { const v = toggle(f.blocks, b.id); if (v.length) set(i, { blocks: v }); }}>{blockLabel(b.id)}</button>)}
          </div>
        </div>
      ))}
      <button className="btn small" onClick={() => save([...fixedSessions, { weekday: 1, title: "Club class", minutes: 90, blocks: ["estrategia", "analisis"] }])}>Add fixed session</button>
      <p className="small muted">Shown on its day as extra time: it doesn't count toward the day's limits or take minutes from the plan.
        When you finish it, you say how the time was split. For time you don't want in the app at all, untick that day above instead.</p>
    </>
  );
}
