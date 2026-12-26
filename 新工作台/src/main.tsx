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
class WorkbenchBoundary extends Component<{children:ReactNode},{failed:boolean;online:boolean}> {
  state={failed:false,online:typeof navigator==='undefined'?true:navigator.onLine}
  static getDerivedStateFromError(){return {failed:true,online:typeof navigator==='undefined'?true:navigator.onLine}}
  private handleOnline=()=>{
    this.setState({failed:false,online:true})
  }
  private handleOffline=()=>{
    this.setState({online:false})
  }
  componentDidMount(){
    window.addEventListener('online',this.handleOnline)
    window.addEventListener('offline',this.handleOffline)
  }
  componentWillUnmount(){
    window.removeEventListener('online',this.handleOnline)
    window.removeEventListener('offline',this.handleOffline)
  }
  render(){
    if(!this.state.failed)return this.props.children
    const offline=typeof navigator!=='undefined'?!navigator.onLine:!this.state.online
    return <section className="site-start" role="alert">
      <strong>{offline?'离线可用 · 部分动态模块暂未就绪':'部分模块载入中断'}</strong>
      <p>{offline?'当前处于离线状态，已缓存页面与本地规则仍可继续使用，也可恢复联网后重试。':'请检查网络。如果已提示有新版本，可以先更新工作台。'}</p>
      <div style={{display:'flex',gap:'12px',alignItems:'center',flexWrap:'wrap'}}>
        <button type="button" onClick={()=>this.setState({failed:false,online:typeof navigator==='undefined'?true:navigator.onLine})}>重试</button>
        <a href={location.href} onClick={e=>{e.preventDefault();location.reload()}}>重新打开当前页面</a>
      </div>
    </section>
  }
}
createRoot(document.getElementById('root')!).render(<WorkbenchBoundary><App/></WorkbenchBoundary>)
