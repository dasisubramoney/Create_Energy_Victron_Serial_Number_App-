import { protocol } from 'electron'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { contentSecurityPolicy } from '@shared/csp'

// The built renderer is served from app://bundle/ rather than file://, so the page has a real
// origin for its CSP and file:// can stay without extra privileges (see the fuses in
// electron-builder.yml).
export const APP_SCHEME = 'app'
export const APP_HOST = 'bundle'
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`
/** Generated documents (certificate HTML for printing, PDFs for preview). Never the app window. */
export const DOC_HOST = 'doc'
export const DOC_ORIGIN = `${APP_SCHEME}://${DOC_HOST}`

// Documents have no scripts. Styles are inline in the generated page; fonts and images are data URLs.
const DOC_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; script-src 'none'; base-uri 'none'; form-action 'none'"

const documents = new Map<string, { body: Buffer; type: string }>()

/** Serves a generated document at app://doc/<random>.<ext> until release() is called. */
export function hostDocument(body: Buffer | string, ext: 'html' | 'pdf'): { url: string; release: () => void } {
  const name = `${randomUUID()}.${ext}`
  const type = ext === 'html' ? 'text/html; charset=utf-8' : 'application/pdf'
  documents.set(name, { body: typeof body === 'string' ? Buffer.from(body, 'utf8') : body, type })
  return { url: `${DOC_ORIGIN}/${name}`, release: () => documents.delete(name) }
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wav': 'audio/wav'
}

export function registerSchemePrivileges(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
  ])
}

export function serveRenderer(rendererDir: string): void {
  const root = resolve(rendererDir)
  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url)
    if (url.host === DOC_HOST) {
      const doc = documents.get(url.pathname.replace(/^\/+/, ''))
      if (!doc) return new Response('Not found', { status: 404 })
      const headers: Record<string, string> = { 'Content-Type': doc.type, 'X-Content-Type-Options': 'nosniff' }
      if (doc.type.startsWith('text/html')) headers['Content-Security-Policy'] = DOC_CSP
      return new Response(new Uint8Array(doc.body), { headers })
    }
    if (url.host !== APP_HOST) return new Response('Not found', { status: 404 })

    const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '') || 'index.html'
    const file = resolve(root, relative)
    if (!file.startsWith(root + sep)) return new Response('Not found', { status: 404 })

    try {
      const body = await readFile(file)
      const type = MIME[extname(file).toLowerCase()] ?? 'application/octet-stream'
      return new Response(body, {
        headers: {
          'Content-Type': type,
          'Content-Security-Policy': contentSecurityPolicy(false),
          'X-Content-Type-Options': 'nosniff'
        }
      })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}
