import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { PdfReadError, type PdfText } from './pdf-text'

const TIMEOUT_MS = 30_000

type WorkerReply = { ok: true; text: PdfText } | { ok: false; name: string; message: string }

/**
 * Reads a PDF's text in a worker thread that is ended as soon as it answers. Used by the app; tests call
 * readPdfText directly. The worker file is built next to the main bundle (see electron.vite.config.ts).
 */
export function readPdfTextIsolated(bytes: Uint8Array): Promise<PdfText> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(join(__dirname, 'pdf-worker.js'), { workerData: bytes })
    let settled = false
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      void worker.terminate()
      fn()
    }
    const timer = setTimeout(
      () => finish(() => reject(new PdfReadError('Reading this PDF took too long. Check that it is the right file.'))),
      TIMEOUT_MS
    )
    worker.once('message', (reply: WorkerReply) =>
      finish(() => {
        if (reply.ok) resolve(reply.text)
        else if (reply.name === 'PdfReadError') reject(new PdfReadError(reply.message))
        else reject(new Error(reply.message))
      })
    )
    worker.once('error', (error) => finish(() => reject(error)))
    worker.once('exit', (code) =>
      finish(() => reject(new Error(`The PDF reader stopped unexpectedly (code ${code}).`)))
    )
  })
}
