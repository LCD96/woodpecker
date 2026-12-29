# Plan de evolución de la app de ajedrez

Documento de referencia para implementar, por fases, las nuevas funciones de la app. Léelo entero antes de tocar código.

## Contexto

- Usuario: jugador de ajedrez (Lichess: `r_giskard`, ~1750 blitz, ~1950 clásicas) que entrena con un plan por fases.
- La app es una **PWA** (Vite + React + TypeScript, Chessground, chess.js, Dexie, vite-plugin-pwa) que se usa **solo en un móvil Android**, instalada desde Chrome.
- Funciones que ya existen (no romperlas):
  - Woodpecker: 500 puzzles, ciclos (`cycles`), intentos (`attempts`), estadísticas por tema, fallados.
  - Repertorios de aperturas con tarjetas de repaso espaciado (`reviews`, con `kind` = `opening` | `puzzle` | `game`) y ajuste `#newCardsPerDay`.
  - Errores de partidas (`gameMistakes`), ajustes (`settings`: `#lichessUser`, `#explorerRatings`, ...).
  - Exportar / importar copia de seguridad en JSON.
- Los registros llevan campos como `owner`, `realmId` y `$ts`: **probablemente se usa Dexie Cloud**. Compruébalo en el código y respeta su funcionamiento.
- Interfaz en **inglés**. Diseño pensado para móvil (pantalla vertical, uso con el pulgar) y para pc.

## Objetivo general

Que la app sea el centro de todo el entrenamiento: que **organice la semana**, diga **qué toca hoy**, **registre el tiempo** por bloque y guarde y analice **todas las partidas**.

## Reglas para toda la implementación

1. **Migraciones solo aditivas.** Nuevas tablas y nuevos campos opcionales, con `db.version(n+1)`. No borrar, renombrar ni cambiar el significado de tablas o campos existentes. Los datos actuales tienen que seguir funcionando sin tocar nada.
2. **No cambiar `puzzles.json` ni el conjunto de Woodpecker actual** hasta que el usuario termine sus ciclos. El Woodpecker 2 se programa, pero se activa a mano.
3. **Sin conexión primero:** todo debe funcionar offline salvo la importación de Lichess.
4. **Copia de seguridad:** la exportación incluye todas las tablas nuevas (formato `version: 2`) y la importación sigue aceptando el formato `version: 1`. Los PDF **no** entran en la copia.
5. **Rendimiento en móvil:** Stockfish en un Web Worker, con profundidad limitada y cancelable.
6. Al terminar cada fase: `npm run build` y el linter sin errores, prueba manual de los flujos nuevos, commit con un mensaje claro y un resumen corto de lo hecho. **Después, parar y esperar.**

## Bloques de entrenamiento

Todos los módulos usan los mismos identificadores de bloque:

`tactica` · `partidas` · `analisis` · `estrategia` · `finales` · `aperturas` · `lectura`

---

## Módulo 1 · Fases, planificador semanal, pantalla «Hoy» y registro de tiempo

### Fases
- Tabla `phases`: `{ id, name, start, end, reviewDate, blocks: [{ block, minutesPerWeek, resourceId? }], notes? }`.
- Datos iniciales (editables desde la app):
  - Fase 1 · Partidas lentas: 2026-12-30 → 2027-02-21, revisión 2027-02-22. Partidas ~2 h/sem (3–4 partidas), análisis ~1 h, estrategia ~1,5 h, táctica ~1 h, aperturas ~30 min.
  - Fase 2 · Finales: 2027-02-23 → 2027-04-25, revisión 2027-04-26.
  - Fase 3 · Estrategia: 2027-04-27 → 2027-06-27, revisión 2027-06-28.
  - Fase 4 · Partidas de maestros: desde 2027-06-29.
- Conceptos de la fase 1, uno por semana: cadenas de peones · puestos avanzados y casillas débiles · peón aislado de dama · columnas abiertas, séptima fila y ataque de minorías · enroques opuestos y ataque al rey · peones pasados y mayoría · repaso · repaso.

### Planificador semanal
- Ajustes: días disponibles de la semana y minutos máximos por día.
- Genera las tareas de la semana (`tasks`: `{ id, date, block, title, minutes, refType?, refId?, done, source: 'auto' | 'manual' }`) a partir de la plantilla de la fase activa:
  - Woodpecker: cuota diaria calculada con el ritmo del ciclo activo (o mantenimiento si no hay ciclo).
  - Tarjetas: número de tarjetas pendientes.
  - Partidas: N por semana, cada una con su tarea de análisis al día siguiente o el mismo día.
  - Estrategia: sesión de concepto y sesión de partida modelo / libro.
- **Como máximo 3 tareas al día.** Las tareas no hechas pasan al siguiente día disponible.
- Se pueden mover tareas de día, añadir tareas manuales y regenerar la semana.

### Pantalla «Hoy»
- Pantalla de inicio de la app: tareas del día con su tiempo estimado y un botón para empezar cada una (lleva a la sección correspondiente).
- Progreso de la semana por bloque: minutos reales frente a objetivo.

### Registro de tiempo
- Tabla `timeLogs`: `{ id, start, end, minutes, block, refType?, refId?, source: 'auto' | 'timer' }`.
- Automático para puzzles, tarjetas, análisis y lectura (tiempo activo en esa pantalla; pausar si la app pasa a segundo plano).
- Cronómetro manual para el resto (partidas jugadas fuera de la app, tablero físico, partidas del club).
- Panel semanal: minutos por bloque, por día y frente al objetivo de la fase.

---

## Módulo 2 · Partidas y tablero de análisis

### Tablero de análisis (componente reutilizable)
- Chessground + chess.js, con **árbol de variantes** (jugada principal y variantes anidadas), comentarios, NAG (`!`, `?`, `!?`, ...) y flechas.
- Leer y escribir PGN con variantes y comentarios (por ejemplo, `@mliebelt/pgn-parser`; chess.js no lee variantes).
- Modo editor de posición (colocar piezas, turno, enroques) para crear una posición desde cero.
- Se usará en partidas, libros, conceptos y finales: diseñarlo una vez y bien.

### Almacén de partidas
- Tabla `games`: `{ id, source: 'lichess' | 'club' | 'manual', lichessId?, pgn, date, white, black, myColor, result, timeControl, speed, opening, eco, event?, round?, hasEvals, hasClocks, analysisStatus: 'pendiente' | 'propio' | 'motor' | 'terminado', tags? }`.
- **Importar de Lichess:** `GET https://lichess.org/api/games/user/{usuario}` con `Accept: application/x-ndjson` y parámetros `evals=true&clocks=true&opening=true&pgnInJson=true&perfType=rapid,classical&since=<último import>`. Importación incremental y sin duplicados (`lichessId`). Solo las partidas analizadas en Lichess traen evaluaciones; mostrar un aviso con enlace a la partida para pedir el análisis allí.
- **Partidas del club:**
  - Pegar o subir un PGN.
  - **Introducir la partida jugada a jugada en el tablero**, copiando la planilla, con cabeceras (rival, color, resultado, ritmo, torneo, ronda, fecha).
- Lista con filtros (origen, ritmo, color, apertura, resultado, estado del análisis).

---

## Módulo 3 · Análisis guiado

Flujo por partida, en pasos:

1. **Sin motor:** el usuario marca en el tablero los momentos críticos, sus dudas y su plan, y los escribe como comentarios (`gameNotes`: `{ gameId, ply, kind: 'critico' | 'duda' | 'plan', text }`). El motor está oculto en este paso.
2. **Con motor:** usar las evaluaciones de Lichess si existen; si no, **Stockfish WASM en un Web Worker** analiza la partida jugada a jugada (profundidad configurable, por defecto ~14 en móvil; cancelable; guardar las evaluaciones para no repetir).
3. **Comparar:** mostrar la gráfica de evaluación, marcar imprecisiones, errores y errores graves (mismo criterio que Lichess, por probabilidad de ganar) y señalar si coincidieron con las dudas del paso 1.
4. **Etiquetar cada error:** fase (apertura ≤ 12, medio juego 13–35, final 36+), tema táctico, causa (`no-vi-la-amenaza` · `calculo` · `plan` · `tiempo` · `apertura` · `otro`), reloj en ese momento y si se estaba ganando.
5. **Aprovechar:** enviar la posición del error al Woodpecker 2 o a las tarjetas.

Integrar o migrar la tabla existente `gameMistakes` en lugar de duplicarla.

---

## Módulo 4 · Woodpecker 2

- Tabla `sets` (`{ id, name, createdAt, criteria }`) y campo `setId` en puzzles, ciclos e intentos. Los registros sin `setId` pertenecen al conjunto 1.
- Plazos de ciclo configurables por conjunto (más tranquilos que 28 → 14 → 7 → 4 → 2 → 1).
- Script de generación del nuevo conjunto (adaptar `scripts/build-puzzles.mjs`):
  - Rating 1700–2100.
  - Excluir todos los puzzles del conjunto 1.
  - ~300 puzzles, con ~40 % de temas débiles (`mateIn3`, `mateIn4`, `long`, `veryLong`, `discoveredCheck`, `clearance`, `advancedPawn`, `deflection`, `fork`) y el resto repartido por motivos.
  - Posibilidad de añadir posiciones de errores propios (módulo 3) como puzzles del conjunto.
- Estadísticas separadas por conjunto. **Activación manual** desde ajustes.

---

## Módulo 5 · Libros

- Tabla `books`: `{ id, title, author, block, fileName?, pageCount?, currentPage, currentChapter?, status: 'activo' | 'en-cola' | 'terminado' | 'consulta', minutes, notes? }`.
- Datos iniciales: «Ajedrez lógico, jugada a jugada» (Chernev, activo) · «Silman's Complete Endgame Course» (en cola) · «Simple Chess» (Stean, en cola) · «Mis 60 partidas memorables» (Fischer, en cola) · «Pawn Structure Chess» (Soltis, consulta).
- **PDF guardados en el móvil con OPFS** (`navigator.storage.getDirectory()`), nunca en la base de datos ni en el despliegue. Subida con `<input type="file" accept="application/pdf">`. Pedir `navigator.storage.persist()`.
- Lector con `pdfjs-dist` (zoom, ir a página, recordar la última página) y registro de tiempo automático.
- Libros sin PDF (tablero físico): cronómetro y página/capítulo actual a mano.
- Botón para abrir el tablero de análisis junto al libro.
- Regla: un solo libro activo por bloque; el siguiente se activa al terminar el actual.

---

## Módulo 6 · Conceptos y «adivina la jugada»

- Cargar PGN de conceptos y partidas modelo (con comentarios y variantes).
- Modo «adivina la jugada»: se elige un bando, la app oculta la siguiente jugada, el usuario propone la suya, se muestra la del maestro con su comentario y se guarda el acierto.
- Ligado al concepto de la semana de la fase activa.

## Módulo 7 · Panel de revisión

Comparar dos periodos (por defecto la fase actual frente a la anterior o a una fecha):
errores graves y errores por partida · fase en que se cometen · reloj en el momento del error · errores estando ganando · causas más frecuentes · puntuación con blancas y con negras · evaluación media en la jugada 15 por apertura · minutos por bloque.

## Módulo 8 · Finales contra Stockfish

- Biblioteca de posiciones (FEN + objetivo: ganar o hacer tablas). Iniciales: rey y peón contra rey (oposición, regla del cuadrado), Lucena, Philidor.
- Jugar la posición contra Stockfish hasta cumplir el objetivo; guardar intentos y aciertos.
- Posibilidad de añadir posiciones desde el tablero o desde una partida propia.

---

## Fases de implementación

| Fase | Qué | Necesario para |
|---|---|---|
| 0 | Explorar el código y proponer el plan de migración. **Sin cambios.** | — |
| 1 | Módulo 1: fases, planificador, «Hoy», registro de tiempo, copia de seguridad v2 | Antes del 30 dic 2026 |
| 2 | Módulo 2: tablero de análisis, almacén de partidas, importación de Lichess, partidas del club | Primeras semanas de enero |
| 3 | Módulo 3: análisis guiado con Stockfish | Enero |
| 4 | Módulo 4: Woodpecker 2 | Finales de enero |
| 5 | Módulo 5: libros y PDF | Febrero |
| 6 | Módulos 6 y 7: conceptos, «adivina la jugada» y panel de revisión | Antes del 22 feb 2027 |
| 7 | Módulo 8: finales contra Stockfish | Antes de marzo de 2027 |
