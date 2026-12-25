import {Component,type ReactNode} from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { installStationFallback } from './station-fallback'

installStationFallback()

if (
  document.documentElement.dataset.jinshaMode !== 'public' &&
  'serviceWorker' in navigator &&
  window.isSecureContext
) {
  navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => {
    /* Offline shell cache is optional. */
  })
}

// A missing chunk after a release or interrupted download must not leave a
// blank screen. Keep the current link and let the user choose when to reload.
class WorkbenchBoundary extends Component<{children:ReactNode}> {
  state={failed:false}
  static getDerivedStateFromError(){return {failed:true}}
  render(){
    if(!this.state.failed)return this.props.children
    return <section className="site-start" role="alert">
      <strong>页面暂时无法显示</strong>
      <p>请检查网络。如果已提示有新版本，可以先更新工作台。</p>
      <a href={location.href} onClick={e=>{e.preventDefault();location.reload()}}>重新打开当前页面</a>
    </section>
  }
}
createRoot(document.getElementById('root')!).render(<WorkbenchBoundary><App/></WorkbenchBoundary>)
