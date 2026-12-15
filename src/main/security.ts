import { app, session, type WebFrameMain } from 'electron'
import { APP_ORIGIN, DOC_ORIGIN } from './protocol'

const devServerUrl = process.env['ELECTRON_RENDERER_URL']
const devOrigin = !app.isPackaged && devServerUrl ? new URL(devServerUrl).origin : undefined

export function isAppUrl(raw: string): boolean {
  try {
    const url = new URL(raw)
    // URL.origin is "null" for custom schemes, so compare scheme and host directly.
    if (`${url.protocol}//${url.host}` === APP_ORIGIN) return true
    return devOrigin !== undefined && url.origin === devOrigin
  } catch {
    return false
  }
}

// Chromium's built-in PDF viewer, used by the export preview window, and the shared resources it
// loads. Both are compiled into Electron; neither touches the network.
const PDF_VIEWER = 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/'
const CHROME_RESOURCES = 'chrome://resources/'

/** True for a generated document (app://doc/...). Such pages never get the preload or IPC. */
export function isDocUrl(raw: string): boolean {
  return raw.startsWith(`${DOC_ORIGIN}/`)
}

/** The app makes no network calls. Anything that is not the app's own bundle is cancelled. */
function isAllowedRequest(raw: string): boolean {
  if (isAppUrl(raw) || isDocUrl(raw) || raw.startsWith(PDF_VIEWER) || raw.startsWith(CHROME_RESOURCES)) return true
  const scheme = raw.slice(0, raw.indexOf(':'))
  if (scheme === 'blob' || scheme === 'devtools') return true
  if (devOrigin && scheme === 'ws') return new URL(raw).hostname === 'localhost'
  return false
}

export function isTrustedSender(frame: WebFrameMain | null): boolean {
  return frame !== null && isAppUrl(frame.url)
}

export function applySecurityPolicies(): void {
  const ses = session.defaultSession

  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
  ses.setPermissionCheckHandler(() => false)
  ses.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !isAllowedRequest(details.url) })
  })

  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', (event, url) => {
      if (!isAppUrl(url)) event.preventDefault()
    })
    contents.on('will-redirect', (event, url) => {
      if (!isAppUrl(url)) event.preventDefault()
    })
    contents.on('will-attach-webview', (event) => event.preventDefault())
  })
}
