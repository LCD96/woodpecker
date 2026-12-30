import { useEffect, useState } from 'react'
import { Today } from './screens/Today'
import { Week } from './screens/Week'
import { Phases } from './screens/Phases'
import { Train } from './screens/Train'
import { Openings, type OpeningsView } from './screens/Openings'
import { Stats } from './screens/Stats'
import { Review } from './screens/Review'
import { Settings } from './screens/Settings'
import { Data } from './screens/Data'
import { Games } from './screens/Games'
import { Library } from './screens/Library'
import { Books } from './screens/Books'
import { Concepts } from './screens/Concepts'
import { PhaseReview } from './screens/PhaseReview'
import { WOODPECKER2 } from './lib/puzzleBank'
import type { LibraryMode } from './lib/library'
import { AddGame } from './screens/AddGame'
import { TimerBar, TodayRing } from './components/PlanParts'
import { handleOAuthCallback } from './lib/lichess'
import type { Block } from './lib/db'
import type { Target, View } from './lib/nav'

// Bloque del anillo de la cabecera en cada pantalla; en el resto, el día entero.
// Libros y conceptos lo fijan ellos (useRingBlock) con el bloque del que está abierto.
const VIEW_BLOCK: Partial<Record<View, Block>> = {
  woodpecker: 'tactica', library: 'tactica', review: 'tactica', openings: 'aperturas', games: 'analisis', addGame: 'partidas',
}

// Cada pestaña agrupa varias pantallas, que se eligen arriba.
const TABS = [
  { id: 'today', label: 'Today', icon: 'M4 11l8-7 8 7M6 9.5V20h12V9.5M10 20v-5h4v5',
    views: [{ id: 'today', label: 'Today' }, { id: 'week', label: 'Week' }, { id: 'phases', label: 'Phases' }] },
  { id: 'train', label: 'Train', icon: 'M8 21h8M7 17h10l-1-4 2-3-4-6-6 2v3l3 1-4 3z',
    views: [{ id: 'woodpecker', label: 'Woodpecker' }, ...(WOODPECKER2 ? [{ id: 'library', label: 'Library' } as const] : []),
      { id: 'review', label: 'Review' }, { id: 'openings', label: 'Openings' }] },
  { id: 'games', label: 'Games', icon: 'M12 4a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5M9.5 9.5h5l-1 6h-3zM7 20h10l-1.5-4.5h-7z',
    views: [{ id: 'games', label: 'Games' }, { id: 'addGame', label: 'Add game' }] },
  { id: 'study', label: 'Study', icon: 'M12 6.5C8.5 4.6 5.5 4.4 3 5.5v13c2.5-1.1 5.5-.9 9 1M12 6.5c3.5-1.9 6.5-2.1 9-1v13c-2.5-1.1-5.5-.9-9 1M12 6.5v13',
    views: [{ id: 'books', label: 'Books' }, { id: 'concepts', label: 'Concepts' }] },
  { id: 'more', label: 'More', icon: 'M5 12h.01M12 12h.01M19 12h.01',
    views: [{ id: 'stats', label: 'Stats' }, { id: 'phaseReview', label: 'Phase review' }, { id: 'data', label: 'Sync' }, { id: 'settings', label: 'Settings' }] },
] as const satisfies readonly { id: string; label: string; icon: string; views: readonly { id: View; label: string }[] }[]

const tabOf = (v: View) => TABS.find((t) => t.views.some((x) => x.id === v))!

const returningFromLichess = new URLSearchParams(location.search).has('state')

function App({ startupError }: { startupError?: string }) {
  const [view, setView] = useState<View>(returningFromLichess ? 'settings' : 'today')
  // Última pantalla abierta de cada pestaña, para volver a ella al tocar la pestaña
  const [lastView, setLastView] = useState<Record<string, View>>({})
  // Abrir Aperturas directamente en una vista (p. ej. entrenar desde Inicio); el contador fuerza a montarla de nuevo
  const [openingsView, setOpeningsView] = useState<{ view?: OpeningsView; n: number }>({ n: 0 })
  // Igual con Partidas: abrir una partida concreta
  const [gamesView, setGamesView] = useState<{ open?: string; n: number }>({ n: 0 })
  const [libraryView, setLibraryView] = useState<{ mode?: LibraryMode; n: number }>({ n: 0 })
  const [booksView, setBooksView] = useState<{ open?: string; n: number }>({ n: 0 })
  const [conceptsView, setConceptsView] = useState<{ open?: string; n: number }>({ n: 0 })
  const show = (v: View) => {
    if (v === 'openings') setOpeningsView((o) => ({ n: o.n + 1 }))
    if (v === 'games') setGamesView((o) => ({ n: o.n + 1 }))
    if (v === 'books') setBooksView((o) => ({ n: o.n + 1 }))
    if (v === 'concepts') setConceptsView((o) => ({ n: o.n + 1 }))
    setLastView((l) => ({ ...l, [tabOf(v).id]: v }))
    setView(v)
  }
  const go = (t: Target) => {
    if (typeof t === 'object' && 'concept' in t) {
      setConceptsView((o) => ({ open: t.concept, n: o.n + 1 }))
      setLastView((l) => ({ ...l, study: 'concepts' }))
      setView('concepts')
    } else if (typeof t === 'object' && 'book' in t) {
      setBooksView((o) => ({ open: t.book, n: o.n + 1 }))
      setLastView((l) => ({ ...l, study: 'books' }))
      setView('books')
    } else if (typeof t === 'object' && 'library' in t) {
      setLibraryView((o) => ({ mode: t.library, n: o.n + 1 }))
      setLastView((l) => ({ ...l, train: 'library' }))
      setView('library')
    } else if (typeof t === 'object' && 'game' in t) {
      setGamesView((o) => ({ open: t.game, n: o.n + 1 }))
      setLastView((l) => ({ ...l, games: 'games' }))
      setView('games')
    } else if (typeof t === 'object') {
      setOpeningsView((o) => ({ view: { kind: 'train', repId: t.train }, n: o.n + 1 }))
      setLastView((l) => ({ ...l, train: 'openings' }))
      setView('openings')
    } else show(t)
  }
  const [error, setError] = useState<string | undefined>(startupError)
  const tab = tabOf(view)

  useEffect(() => {
    handleOAuthCallback().catch((e: Error) => setError(e.message))
  }, [])

  return (
    <div className="app">
      <header className="topbar">
        <button className="brand" onClick={() => show('today')}>Woodpecker</button>
        {import.meta.env.DEV && <span className="dev-badge" title="Development build: Dexie Cloud is off, data stays in this browser">DEV</span>}
        <span className="grow" />
        <TodayRing block={VIEW_BLOCK[view]} />
      </header>
      <nav className="subnav seg wide">
        {tab.views.map((v) => <button key={v.id} className={view === v.id ? 'on' : ''} onClick={() => show(v.id)}>{v.label}</button>)}
      </nav>
      {error && <p className="callout warn" onClick={() => setError(undefined)}>{error}</p>}
      <main>
        {view === 'today' && <Today go={go} />}
        {view === 'week' && <div className="screen"><Week go={go} /></div>}
        {view === 'phases' && <div className="screen"><Phases /></div>}
        {view === 'woodpecker' && <Train />}
        {view === 'library' && <Library key={libraryView.n} go={go} initialMode={libraryView.mode} />}
        {view === 'openings' && <Openings key={openingsView.n} initial={openingsView.view} />}
        {view === 'games' && <div className="screen"><Games key={gamesView.n} go={go} initialOpen={gamesView.open} /></div>}
        {view === 'addGame' && <div className="screen"><AddGame go={go} /></div>}
        {view === 'books' && <div className="screen"><Books key={booksView.n} initialOpen={booksView.open} /></div>}
        {view === 'concepts' && <div className="screen"><Concepts key={conceptsView.n} initialOpen={conceptsView.open} /></div>}
        {view === 'stats' && <Stats />}
        {view === 'phaseReview' && <div className="screen"><PhaseReview /></div>}
        {view === 'review' && <Review go={go} />}
        {view === 'data' && <Data />}
        {view === 'settings' && <Settings />}
      </main>
      <TimerBar />
      <nav className="tabbar">
        {TABS.map((t) => (
          <button key={t.id} className={tab.id === t.id ? 'on' : ''} onClick={() => show(lastView[t.id] ?? t.views[0].id)} aria-current={tab.id === t.id}>
            <svg className="tab-icon" viewBox="0 0 24 24" aria-hidden><path d={t.icon} /></svg>
            {t.label}
          </button>
        ))}
      </nav>
    </div>
  )
}

export default App
