import { waitForEvenAppBridge, type EvenAppBridge } from '@evenrealities/even_hub_sdk'
import { fetchState, isStaticBrowserMode, subscribeStateStream } from './api/client.js'
import { mountCompanionPanel } from './companion/panel.js'
import { TapeHudController } from './hud/controller.js'
import './styles.css'

declare global {
  interface Window {
    flutter_inappwebview?: {
      callHandler?: (...args: unknown[]) => Promise<unknown>
    }
    __tapeHud?: TapeHudController
  }
}

async function resolveEvenBridge(): Promise<EvenAppBridge | null> {
  if (isStaticBrowserMode() && typeof window.flutter_inappwebview?.callHandler !== 'function') {
    return null
  }
  try {
    const bridge = await Promise.race([
      waitForEvenAppBridge(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
    ])
    if (!bridge) return null
    if (typeof window.flutter_inappwebview?.callHandler !== 'function') {
      console.info('[TapeHUD] Running in standalone browser preview (no Even host WebView detected).')
      return null
    }
    return bridge
  } catch (err) {
    console.warn('[TapeHUD] Bridge unavailable, falling back to standalone preview:', err)
    return null
  }
}

async function bootstrap() {
  const appRoot = document.querySelector<HTMLDivElement>('#app')
  if (!appRoot) throw new Error('Missing #app root element')

  const [bridge, initialState] = await Promise.all([resolveEvenBridge(), fetchState()])
  const controller = new TapeHudController(bridge, initialState)
  window.__tapeHud = controller

  const unsubscribePanel = mountCompanionPanel(appRoot, controller)
  await controller.mount()

  const unsubscribeStream = subscribeStateStream((nextState) => {
    controller.setState(nextState)
  })

  window.addEventListener('beforeunload', () => {
    unsubscribeStream()
    unsubscribePanel()
    controller.destroy()
  })

  console.log(
    `[TapeHUD] Ready | bridge=${bridge ? 'even-g2' : isStaticBrowserMode() ? 'web-sim' : 'standalone'} | EQ=${initialState.health.equities.status}(${initialState.equities.length}) | CEX=${initialState.health.cex.status}(${initialState.health.cex.venuesOnline}/4) | IBKR=${initialState.health.ibkr.status} | TG=${initialState.health.telegram.mode}`,
  )
}

void bootstrap().catch((err) => {
  console.error('[TapeHUD] Fatal bootstrap error:', err)
  const appRoot = document.querySelector<HTMLDivElement>('#app')
  if (appRoot) {
    appRoot.innerHTML = `<main style="padding:24px;color:#ff6b6b;font-family:monospace;">TapeHUD G2 bootstrap failed: ${String(err)}</main>`
  }
})
