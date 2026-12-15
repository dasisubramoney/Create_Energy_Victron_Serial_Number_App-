import { parentPort, workerData } from 'node:worker_threads'
import { readPdfText } from './pdf-text'

/**
 * Worker thread entry: reads one PDF and posts the text items back. The main process starts a worker
 * per file and terminates it afterwards, so the PDF library never stays loaded in the main process.
 */
readPdfText(workerData as Uint8Array).then(
  (text) => parentPort?.postMessage({ ok: true, text }),
  (error: unknown) =>
    parentPort?.postMessage({
      ok: false,
      name: error instanceof Error ? error.name : 'Error',
      message: error instanceof Error ? error.message : String(error)
    })
)
