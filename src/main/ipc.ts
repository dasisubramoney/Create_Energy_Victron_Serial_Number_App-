import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { existsSync, statSync } from 'node:fs'
import { extname } from 'node:path'
import type Database from 'better-sqlite3'
import { z } from 'zod'
import { IPC, type AppInfo, type IpcChannel, type IpcResult } from '@shared/ipc'
import type { OrderImportPreview, ParsedOrder, PricelistParse, PricelistReport } from '@shared/imports'
import { importTokenSchema, orderImportSaveSchema, pricelistDecisionsSchema } from '@shared/schemas/imports'
import { backupFileSchema, backupTokenSchema, noPayloadSchema, pcSettingsUpdateSchema } from '@shared/schemas/settings'
import type { BackupService } from './backup/service'
import { integrityCheck } from './db/connection'
import type { OrderStatus } from '@shared/domain'
import { countInputSchema, scanInputSchema, voidCountInputSchema } from '@shared/schemas/orders'
import {
  batchIdSchema,
  batchStartSchema,
  orderCancelSchema,
  orderIdSchema,
  orderListInputSchema,
  orderSaveSchema,
  scannerSettingsSchema,
  searchInputSchema,
  stockRefSchema
} from '@shared/schemas/screens'
import type { ScanResult } from '@shared/screens'
import type { ExportScreen, OrderHistory } from '@shared/documents'
import {
  companySettingsSchema,
  exportIdSchema,
  exportRequestSchema,
  productListSchema,
  productSerialSchema,
  voidSerialSchema
} from '@shared/schemas/documents'
import { batchesInScope, exportFilePath, listExports } from './data/certificate'
import { nextDocumentNumber } from './data/documents'
import { listProducts, setRequiresSerial } from './data/products'
import { listOrderCounts, listOrderSerials } from './data/queries'
import { countUnits, voidCount } from './data/counts'
import { voidSerial } from './data/scans'
import { defaultExportFolder, exportDocument, previewCertificate } from './export/service'
import { showPdfPreview } from './export/pdf'
import { finishBatch, setBatchStockRef, startBatch } from './data/batches'
import { createContext, DomainError, type DataContext } from './data/context'
import { cancelOrder, deleteOrder, reopenOrder } from './data/orders'
import { getBatch, getOrderDetail, listOrders } from './data/queries'
import { recordScan, undoLastScan } from './data/scans'
import { saveOrder, searchCustomers, searchProducts, serialiseView } from './data/screens'
import { previewOrderImport, saveOrderImport } from './data/order-import'
import { applyPricelistImport, listPricelistImports, planPricelistImport, productsSummary } from './data/pricelist'
import type { OpenedDatabase } from './db/connection'
import { chooseOrderPdf, choosePricelist, PendingImports } from './import/files'
import { isTrustedSender } from './security'
import {
  getCompanySettings,
  getPcSettings,
  getScannerSettings,
  updateCompanySettings,
  updatePcSettings,
  updateScannerSettings
} from './settings'

/**
 * Every handler validates its payload in main. Renderer code is never trusted to have done so.
 * Errors come back as { ok: false, error } with a message the user can act on.
 */
function handle<S extends z.ZodType, R>(
  channel: IpcChannel,
  schema: S,
  run: (input: z.infer<S>, event: IpcMainInvokeEvent) => R | Promise<R>
): void {
  ipcMain.handle(channel, async (event, payload: unknown): Promise<IpcResult<R>> => {
    if (!isTrustedSender(event.senderFrame)) {
      return { ok: false, error: 'Request refused: it did not come from the app window.' }
    }
    const parsed = schema.safeParse(payload)
    if (!parsed.success) {
      return { ok: false, error: parsed.error.issues.map((i) => i.message).join(' ') }
    }
    try {
      return { ok: true, data: await run(parsed.data, event) }
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  })
}

export function registerIpc(opened: OpenedDatabase, databasePath: string, backups: BackupService): void {
  // Reassigned after a restore, which opens the database again.
  let db: Database.Database = opened.db
  const pricelists = new PendingImports<PricelistParse>()
  const orders = new PendingImports<ParsedOrder>()

  const context = (): DataContext => {
    const pc = getPcSettings(db)
    return createContext(db, pc.pcId, pc.userName)
  }
  const writable = (what: string) => {
    if (!opened.check.ok) throw new Error(`${what} The database failed its check, so nothing can be saved.`)
  }
  const windowOf = (event: IpcMainInvokeEvent) => BrowserWindow.fromWebContents(event.sender)

  handle(IPC.appInfo, noPayloadSchema, (): AppInfo => ({
    version: app.getVersion(),
    databasePath,
    databaseCheck: opened.check,
    schemaVersion: opened.schemaVersion
  }))

  handle(IPC.settingsGet, noPayloadSchema, () => getPcSettings(db))

  // Data safety (Phase 7)

  handle(IPC.databaseCheck, noPayloadSchema, () => {
    opened.check = integrityCheck(db)
    return opened.check
  })

  handle(IPC.backupStatus, noPayloadSchema, () => backups.status())

  handle(IPC.backupNow, noPayloadSchema, () => backups.backupNow('manual'))

  handle(IPC.backupChooseFolder, noPayloadSchema, async (_input, event) => {
    const win = windowOf(event)
    const options: Electron.OpenDialogOptions = {
      title: 'Choose the backup folder',
      defaultPath: backups.folder(),
      properties: ['openDirectory', 'createDirectory']
    }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    const folder = result.canceled ? null : (result.filePaths[0] ?? null)
    return folder ? backups.setFolder(folder) : backups.status()
  })

  handle(IPC.backupDefaultFolder, noPayloadSchema, () => backups.setFolder(backups.defaultFolder))

  handle(IPC.backupShowFolder, noPayloadSchema, async () => {
    const folder = backups.folder()
    // Only ever a folder: openPath on a file would run it.
    if (!existsSync(folder) || !statSync(folder).isDirectory()) {
      throw new DomainError('missing', `The backup folder is not there: ${folder}`)
    }
    const error = await shell.openPath(folder)
    if (error) throw new DomainError('missing', `The backup folder cannot be opened: ${error}`)
  })

  handle(IPC.backupInspect, backupFileSchema, ({ fileName }) => backups.inspectListed(fileName))

  handle(IPC.backupChooseFile, noPayloadSchema, async (_input, event) => {
    const win = windowOf(event)
    const options: Electron.OpenDialogOptions = {
      title: 'Choose a backup to restore',
      defaultPath: backups.folder(),
      filters: [{ name: 'Create Energy Serials backup', extensions: ['sqlite'] }],
      properties: ['openFile']
    }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    const path = result.canceled ? null : (result.filePaths[0] ?? null)
    return path ? backups.inspect(path) : null
  })

  handle(IPC.backupCancel, backupTokenSchema, ({ token }) => backups.cancel(token))

  handle(IPC.backupRestore, backupTokenSchema, async ({ token }) => {
    try {
      return await backups.restore(token)
    } finally {
      db = opened.db
    }
  })

  handle(IPC.settingsUpdate, pcSettingsUpdateSchema, (update) => {
    writable('Settings were not saved.')
    return updatePcSettings(db, update)
  })

  handle(IPC.productsSummary, noPayloadSchema, () => productsSummary(context()))

  handle(IPC.pricelistHistory, noPayloadSchema, () => listPricelistImports(context()))

  handle(IPC.pricelistChoose, noPayloadSchema, async (_input, event): Promise<PricelistReport | null> => {
    writable('The price list cannot be imported.')
    const chosen = await choosePricelist(windowOf(event))
    if (!chosen) return null
    const token = pricelists.add(chosen.file, chosen.parsed)
    return planPricelistImport(context(), chosen.parsed, chosen.file, token)
  })

  handle(IPC.pricelistApply, pricelistDecisionsSchema, (decisions) => {
    writable('The price list was not applied.')
    const pending = pricelists.get(decisions.token)
    const result = applyPricelistImport(context(), pending.parsed, pending.file, decisions)
    pricelists.drop(decisions.token)
    return result
  })

  handle(IPC.pricelistCancel, importTokenSchema, ({ token }) => pricelists.drop(token))

  handle(IPC.orderImportChoose, noPayloadSchema, async (_input, event): Promise<OrderImportPreview | null> => {
    writable('The order cannot be imported.')
    const chosen = await chooseOrderPdf(windowOf(event))
    if (!chosen) return null
    const token = orders.add(chosen.file, chosen.parsed)
    return previewOrderImport(context(), chosen.parsed, chosen.file, token)
  })

  handle(IPC.orderImportSave, orderImportSaveSchema, (input) => {
    writable('The order was not saved.')
    const pending = orders.get(input.token)
    const result = saveOrderImport(context(), pending.file, input)
    orders.drop(input.token)
    return result
  })

  handle(IPC.orderImportCancel, importTokenSchema, ({ token }) => orders.drop(token))

  // Orders list and order edit ---------------------------------------------------------------

  handle(IPC.ordersList, orderListInputSchema, (input) =>
    listOrders(context(), { ...input, status: (input.status ?? null) as OrderStatus | null })
  )

  handle(IPC.ordersGet, orderIdSchema, ({ orderId }) => {
    const detail = getOrderDetail(context(), orderId)
    if (!detail) throw new DomainError('not-found', 'That order no longer exists.')
    return detail
  })

  handle(IPC.ordersSave, orderSaveSchema, (input) => {
    writable('The order was not saved.')
    return saveOrder(context(), input)
  })

  handle(IPC.ordersCancel, orderCancelSchema, ({ orderId, reason }) => {
    writable('The order was not cancelled.')
    return cancelOrder(context(), orderId, reason)
  })

  handle(IPC.ordersReopen, orderIdSchema, ({ orderId }) => {
    writable('The order was not reopened.')
    return reopenOrder(context(), orderId)
  })

  handle(IPC.ordersDelete, orderIdSchema, ({ orderId }) => {
    writable('The order was not deleted.')
    deleteOrder(context(), orderId)
  })

  handle(IPC.customersSearch, searchInputSchema, ({ query }) => searchCustomers(context(), query))

  handle(IPC.productsSearch, searchInputSchema, ({ query }) => searchProducts(context(), query))

  // Serialise ------------------------------------------------------------------------------------

  const viewOfBatch = (ctx: DataContext, batchId: string) => {
    const batch = getBatch(ctx, batchId)
    if (!batch) throw new DomainError('not-found', 'That batch no longer exists.')
    return serialiseView(ctx, batch.orderId)
  }

  handle(IPC.serialiseView, orderIdSchema, ({ orderId }) => serialiseView(context(), orderId))

  handle(IPC.batchStart, batchStartSchema, ({ orderId, stockRef }) => {
    writable('No batch was started.')
    const ctx = context()
    const { resumed } = startBatch(ctx, orderId, { stockRef: stockRef ?? null })
    return { resumed, view: serialiseView(ctx, orderId) }
  })

  handle(IPC.batchStockRef, stockRefSchema, ({ batchId, stockRef }) => {
    writable('The stock ref was not saved.')
    const ctx = context()
    setBatchStockRef(ctx, batchId, stockRef)
    return viewOfBatch(ctx, batchId)
  })

  handle(IPC.batchFinish, batchIdSchema, ({ batchId }) => {
    writable('The batch was not finished.')
    const ctx = context()
    const batch = getBatch(ctx, batchId)
    if (!batch) throw new DomainError('not-found', 'That batch no longer exists.')
    const { removedEmpty } = finishBatch(ctx, batchId)
    return { removedEmpty, batchNumber: batch.batchNumber, view: serialiseView(ctx, batch.orderId) }
  })

  handle(IPC.scanRecord, scanInputSchema, (input): ScanResult => {
    writable('The scan was not saved.')
    const ctx = context()
    const outcome = recordScan(ctx, input, getScannerSettings(db))
    return { outcome, view: viewOfBatch(ctx, input.batchId) }
  })

  handle(IPC.countRecord, countInputSchema, (input) => {
    writable('The count was not saved.')
    const ctx = context()
    const result = countUnits(ctx, input)
    return { ...result, view: viewOfBatch(ctx, input.batchId) }
  })

  handle(IPC.scanUndo, batchIdSchema, ({ batchId }) => {
    writable('Nothing was undone.')
    const ctx = context()
    const removed = undoLastScan(ctx, batchId)
    return { removed, view: viewOfBatch(ctx, batchId) }
  })

  handle(IPC.scannerGet, noPayloadSchema, () => getScannerSettings(db))

  handle(IPC.scannerUpdate, scannerSettingsSchema, (input) => {
    writable('The scanner settings were not saved.')
    return updateScannerSettings(db, input)
  })

  // Export (Phase 6)

  const historyOf = (ctx: DataContext, orderId: string): OrderHistory => {
    const detail = getOrderDetail(ctx, orderId)
    if (!detail) throw new DomainError('not-found', 'That order no longer exists.')
    return { batches: detail.batches, serials: listOrderSerials(ctx, orderId), counts: listOrderCounts(ctx, orderId) }
  }

  handle(IPC.exportScreen, orderIdSchema, ({ orderId }): ExportScreen => {
    const ctx = context()
    const detail = getOrderDetail(ctx, orderId)
    if (!detail) throw new DomainError('not-found', 'That order no longer exists.')
    const company = getCompanySettings(db)
    let problem: string | null = null
    try {
      batchesInScope(ctx, { orderId, batchId: null })
    } catch (error) {
      problem = error instanceof Error ? error.message : String(error)
    }
    let nextDocNumber: string | null
    try {
      nextDocNumber = nextDocumentNumber(ctx, getPcSettings(db).pcCode)
    } catch {
      nextDocNumber = null
    }
    return {
      order: detail.order,
      batches: detail.batches,
      history: listExports(ctx, orderId),
      exportFolder: company.exportFolder || defaultExportFolder(),
      nextDocNumber,
      problem
    }
  })

  handle(IPC.exportPreview, exportRequestSchema, async ({ orderId, batchId }, event) => {
    const ctx = context()
    const pdf = await previewCertificate(ctx, { orderId, batchId }, getCompanySettings(db))
    const detail = getOrderDetail(ctx, orderId)
    const name = detail?.order.psOrderId ? `order ${detail.order.psOrderId}` : 'order'
    showPdfPreview(windowOf(event), pdf, `Preview: serial number certificate, ${name}`)
  })

  handle(IPC.exportSave, exportRequestSchema, ({ orderId, batchId, format }) => {
    writable('Nothing was exported.')
    return exportDocument(context(), { orderId, batchId }, format, getCompanySettings(db), getPcSettings(db).pcCode)
  })

  const exportedFile = (exportId: string): string => {
    const path = exportFilePath(context(), exportId)
    if (!['.pdf', '.docx', '.csv', '.xlsx'].includes(extname(path).toLowerCase())) {
      throw new DomainError('invalid', 'That file type cannot be opened from here.')
    }
    if (!existsSync(path)) throw new DomainError('missing', `The file is no longer there: ${path}`)
    return path
  }

  handle(IPC.exportOpen, exportIdSchema, async ({ exportId }) => {
    const problem = await shell.openPath(exportedFile(exportId))
    if (problem) throw new Error(`Windows could not open the file: ${problem}`)
  })

  handle(IPC.exportShow, exportIdSchema, ({ exportId }) => {
    shell.showItemInFolder(exportedFile(exportId))
  })

  handle(IPC.companyGet, noPayloadSchema, () => ({
    ...getCompanySettings(db),
    defaultExportFolder: defaultExportFolder()
  }))

  handle(IPC.companyUpdate, companySettingsSchema, (input) => {
    writable('The company details were not saved.')
    return { ...updateCompanySettings(db, input), defaultExportFolder: defaultExportFolder() }
  })

  handle(IPC.companyChooseFolder, noPayloadSchema, async (_input, event) => {
    const win = windowOf(event)
    const options = {
      title: 'Choose the export folder',
      properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[]
    }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })

  handle(IPC.ordersHistory, orderIdSchema, ({ orderId }) => historyOf(context(), orderId))

  handle(IPC.serialVoid, voidSerialSchema, (input) => {
    writable('The serial was not voided.')
    const ctx = context()
    const record = voidSerial(ctx, input)
    const batch = getBatch(ctx, record.batchId)
    return historyOf(ctx, batch!.orderId)
  })

  handle(IPC.countVoid, voidCountInputSchema, (input) => {
    writable('The count was not voided.')
    const ctx = context()
    const record = voidCount(ctx, input)
    const batch = getBatch(ctx, record.batchId)
    return historyOf(ctx, batch!.orderId)
  })

  handle(IPC.productsList, productListSchema, ({ query, includeInactive }) =>
    listProducts(context(), { query, includeInactive, limit: 300 })
  )

  handle(IPC.productsSetSerial, productSerialSchema, ({ productId, requiresSerial }) => {
    writable('The product was not changed.')
    return setRequiresSerial(context(), productId, requiresSerial)
  })
}
