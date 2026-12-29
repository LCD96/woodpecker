// Genera el conjunto 2 de Woodpecker y la bolsa de puzzles de la biblioteca a partir de la base de Lichess.
// - Conjunto 2: 300 puzzles, rating 1700–2100, ~40 % de temas débiles y el resto repartido por motivos.
// - Bolsa: 2500 puzzles, rating 1400–2200, repartidos por tramos de 100 puntos.
// Ninguno repite puzzles del conjunto 1 (src/data/puzzles.json) ni entre ellos.
// Se ejecuta una sola vez: los ciclos guardan los ids, así que no hay que regenerarlos después de empezar el conjunto 2.

import fs from "node:fs";
import { Decompress } from "fzstd";

const ARCHIVO = "data/lichess_db_puzzle.csv.zst";
const SET1 = "src/data/puzzles.json";

const SET2_TOTAL = 300;
const SET2_RATING = [1700, 2100];
const DEBILES = ["mateIn3", "mateIn4", "long", "veryLong", "discoveredCheck", "clearance", "advancedPawn", "deflection", "fork"];
const MOTIVOS = ["fork", "pin", "skewer", "discoveredAttack", "deflection", "attraction",
  "sacrifice", "quietMove", "hangingPiece", "trappedPiece", "capturingDefender",
  "intermezzo", "backRankMate", "xRayAttack", "clearance", "interference", "endgame"];
const N_DEBILES = Math.round(SET2_TOTAL * 0.4);
const POR_DEBIL = Math.ceil(N_DEBILES / DEBILES.length);
const POR_MOTIVO = Math.ceil((SET2_TOTAL - N_DEBILES) / MOTIVOS.length);

const POOL_TOTAL = 2500;
const POOL_RATING = [1400, 2200];
const TRAMOS = Array.from({ length: (POOL_RATING[1] - POOL_RATING[0]) / 100 }, (_, i) => POOL_RATING[0] + i * 100);
const POR_TRAMO = Math.ceil(POOL_TOTAL / TRAMOS.length);

const X = 8;   // candidatos por hueco antes de parar, para poder elegir al azar

for (const f of [ARCHIVO, SET1]) {
  if (!fs.existsSync(f)) { console.error(`No encuentro ${f}. Ejecuta el script desde la raíz del proyecto.`); process.exit(1); }
}
const set1 = new Set(JSON.parse(fs.readFileSync(SET1, "utf8")).map((p) => p.id));

const debiles = Object.fromEntries(DEBILES.map((t) => [t, []]));
const motivos = Object.fromEntries(MOTIVOS.map((t) => [t, []]));
const tramos = Object.fromEntries(TRAMOS.map((t) => [t, []]));
let header = null, resto = "", leidos = 0, lineas = 0, terminado = false;
const dec = new TextDecoder();
const tamano = fs.statSync(ARCHIVO).size;

function procesar(linea) {
  lineas++;
  const f = linea.split(",");
  if (!header) { header = f; return; }
  const r = Object.fromEntries(header.map((h, i) => [h, f[i]]));
  if (set1.has(r.PuzzleId)) return;
  if (+r.Popularity < 80 || +r.NbPlays < 1000 || +r.RatingDeviation > 80) return;
  const rating = +r.Rating;
  const themes = r.Themes.split(" ");
  const p = { id: r.PuzzleId, fen: r.FEN, moves: r.Moves.split(" "), rating, themes };

  if (rating >= SET2_RATING[0] && rating <= SET2_RATING[1]) {
    const d = DEBILES.find((t) => themes.includes(t) && debiles[t].length < POR_DEBIL * X);
    const m = !d && MOTIVOS.find((t) => themes.includes(t) && motivos[t].length < POR_MOTIVO * X);
    if (d) { debiles[d].push(p); return; }
    if (m) { motivos[m].push(p); return; }
  }
  if (rating >= POOL_RATING[0] && rating < POOL_RATING[1]) {
    const t = TRAMOS[Math.floor((rating - POOL_RATING[0]) / 100)];
    if (tramos[t].length < POR_TRAMO * X) tramos[t].push(p);
  }
}

const lleno = (o, n) => Object.values(o).every((a) => a.length >= n * X);
const completo = () => lleno(debiles, POR_DEBIL) && lleno(motivos, POR_MOTIVO) && lleno(tramos, POR_TRAMO);
const barajar = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/** Un puzzle puede encajar en varios temas: se cogen sin repetir hasta llegar al total */
function elegir(grupos, porGrupo, total, usados) {
  const out = [];
  for (const lista of Object.values(grupos)) {
    let n = 0;
    for (const p of barajar(lista)) {
      if (n >= porGrupo) break;
      if (usados.has(p.id)) continue;
      usados.add(p.id); out.push(p); n++;
    }
  }
  return barajar(out).slice(0, total);
}

function terminar() {
  if (terminado) return;
  terminado = true;
  clearInterval(reloj);
  const usados = new Set();
  const set2 = barajar([...elegir(debiles, POR_DEBIL, N_DEBILES, usados), ...elegir(motivos, POR_MOTIVO, SET2_TOTAL - N_DEBILES, usados)]);
  const pool = elegir(tramos, POR_TRAMO, POOL_TOTAL, usados);
  fs.writeFileSync("src/data/set2.json", JSON.stringify(set2));
  fs.writeFileSync("src/data/pool.json", JSON.stringify(pool));
  const cuenta = (ps, ts) => Object.fromEntries(ts.map((t) => [t, ps.filter((p) => p.themes.includes(t)).length]));
  console.log(`\nConjunto 2: ${set2.length} puzzles · temas débiles:`, cuenta(set2, DEBILES));
  console.log(`Bolsa: ${pool.length} puzzles · por tramo:`, Object.fromEntries(TRAMOS.map((t) => [t, pool.filter((p) => p.rating >= t && p.rating < t + 100).length])));
}

const zstd = new Decompress((chunk, final) => {
  resto += dec.decode(chunk, { stream: !final });
  const ls = resto.split("\n");
  resto = ls.pop();
  for (const l of ls) if (l) procesar(l);
  if (final && resto) procesar(resto);
});

const stream = fs.createReadStream(ARCHIVO);
const reloj = setInterval(() => {
  process.stdout.write(`\r${(leidos / tamano * 100).toFixed(1)} % leído · ${lineas.toLocaleString()} puzzles revisados   `);
}, 2000);

stream
  .on("data", (c) => {
    leidos += c.length;
    zstd.push(new Uint8Array(c));
    if (completo()) { stream.destroy(); terminar(); }
  })
  .on("end", () => { zstd.push(new Uint8Array(0), true); terminar(); })
  .on("error", (e) => { console.error(e); process.exit(1); });
