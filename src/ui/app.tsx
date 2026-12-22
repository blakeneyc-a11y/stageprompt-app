import { Component, useEffect, type ReactNode } from 'react'
import { Add } from './add'
import { useRoute } from './hooks'
import { Btn } from './kit'
import { Library } from './library'
import { PlayPage } from './play'
import { ScenePage } from './scene'
import { SettingsPage } from './settings'
import { StagePage } from './stage'

export function App() {
  const r = useRoute()
  useEffect(() => { scrollTo(0, 0) }, [r.page, 'scene' in r ? r.scene : 'tab' in r ? r.tab : ''])
  return (
    <Catch key={r.page}>
      {r.page === 'add' ? <Add /> : r.page === 'settings' ? <SettingsPage /> : r.page === 'play' ? <PlayPage id={r.id} tab={r.tab} key={r.id} />
        : r.page === 'scene' ? <ScenePage id={r.id} sceneId={r.scene} key={r.id} /> : r.page === 'stage' ? <StagePage id={r.id} /> : <Library />}
    </Catch>
  )
}

class Catch extends Component<{ children: ReactNode }, { bad?: Error }> {
  state: { bad?: Error } = {}
  static getDerivedStateFromError(bad: Error) { return { bad } }
  render() {
    if (!this.state.bad) return this.props.children
    return <div className="page narrow"><h1>Something broke on this page</h1><p>Your plays and progress are safe.</p><Btn kind="main" onClick={() => { location.hash = ''; location.reload() }}>Start again</Btn><p className="muted small">{this.state.bad.message}</p></div>
  }
}
