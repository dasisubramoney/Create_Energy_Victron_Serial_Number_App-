import { contextBridge, ipcRenderer } from 'electron'
import {
  IPC,
  type AppInfo,
  type DatabaseCheck,
  type IpcChannel,
  type IpcResult,
  type PcSettings,
  type PricelistImportRecord,
  type ProductsSummary
} from '@shared/ipc'
import type { OrderImportPreview, OrderImportSaved, PricelistApplied, PricelistReport } from '@shared/imports'
import type { OrderImportSave, PricelistDecisions } from '@shared/schemas/imports'
import type { PcSettingsUpdate } from '@shared/schemas/settings'
import type { BackupStatus, RestoreCandidate } from '@shared/backup'
import type { CountResult, OrderDetail, OrderStatus, UndoneEntry } from '@shared/domain'
import type { CountInput, ScanInput } from '@shared/schemas/orders'
import type { OrderSave, ScannerSettings } from '@shared/schemas/screens'
import type { CustomerOption, OrderListResult, ProductOption, ScanResult, SerialiseView } from '@shared/screens'
import type { CompanySettings, ExportResult, ExportScreen, OrderHistory } from '@shared/documents'
import type { CompanySettingsInput, ExportRequest } from '@shared/schemas/documents'
import type { ProductRecord } from '@shared/domain'

async function call<T>(channel: IpcChannel, payload?: unknown): Promise<T> {
  const result = (await ipcRenderer.invoke(channel, payload)) as IpcResult<T>
  if (!result.ok) throw new Error(result.error)
  return result.data
}

// The renderer sees only these functions. No ipcRenderer, no Node, no generic send.
// Files are chosen and read in main: the renderer never gets a file path or file contents.
const api = {
  app: {
    info: () => call<AppInfo>(IPC.appInfo),
    checkDatabase: () => call<DatabaseCheck>(IPC.databaseCheck)
  },
  backups: {
    status: () => call<BackupStatus>(IPC.backupStatus),
    now: () => call<BackupStatus>(IPC.backupNow),
    chooseFolder: () => call<BackupStatus>(IPC.backupChooseFolder),
    useDefaultFolder: () => call<BackupStatus>(IPC.backupDefaultFolder),
    showFolder: () => call<void>(IPC.backupShowFolder),
    /** A backup listed in the backup folder: copied and checked, nothing restored yet. */
    inspect: (fileName: string) => call<RestoreCandidate>(IPC.backupInspect, { fileName }),
    /** Opens the file dialog for a backup elsewhere. Null when cancelled. */
    chooseFile: () => call<RestoreCandidate | null>(IPC.backupChooseFile),
    cancel: (token: string) => call<void>(IPC.backupCancel, { token }),
    restore: (token: string) => call<{ safetyCopy: string }>(IPC.backupRestore, { token })
  },
  settings: {
    get: () => call<PcSettings>(IPC.settingsGet),
    update: (update: PcSettingsUpdate) => call<PcSettings>(IPC.settingsUpdate, update)
  },
  products: {
    summary: () => call<ProductsSummary>(IPC.productsSummary),
    search: (query: string) => call<ProductOption[]>(IPC.productsSearch, { query }),
    list: (query: string, includeInactive: boolean) =>
      call<ProductRecord[]>(IPC.productsList, { query, includeInactive }),
    setRequiresSerial: (productId: string, requiresSerial: boolean) =>
      call<ProductRecord>(IPC.productsSetSerial, { productId, requiresSerial })
  },
  pricelist: {
    /** Opens the file dialog, reads the file and returns the dry-run report. Null when cancelled. */
    choose: () => call<PricelistReport | null>(IPC.pricelistChoose),
    apply: (decisions: PricelistDecisions) => call<PricelistApplied>(IPC.pricelistApply, decisions),
    cancel: (token: string) => call<void>(IPC.pricelistCancel, { token }),
    history: () => call<PricelistImportRecord[]>(IPC.pricelistHistory)
  },
  orders: {
    list: (input: { query?: string; status?: OrderStatus | null; limit?: number; offset?: number }) =>
      call<OrderListResult>(IPC.ordersList, input),
    get: (orderId: string) => call<OrderDetail>(IPC.ordersGet, { orderId }),
    save: (input: OrderSave) => call<OrderDetail>(IPC.ordersSave, input),
    cancel: (orderId: string, reason: string | null) => call<OrderDetail>(IPC.ordersCancel, { orderId, reason }),
    reopen: (orderId: string) => call<OrderDetail>(IPC.ordersReopen, { orderId }),
    remove: (orderId: string) => call<void>(IPC.ordersDelete, { orderId }),
    history: (orderId: string) => call<OrderHistory>(IPC.ordersHistory, { orderId }),
    voidSerial: (serialId: string, reason: string) => call<OrderHistory>(IPC.serialVoid, { serialId, reason }),
    voidCount: (countId: string, reason: string) => call<OrderHistory>(IPC.countVoid, { countId, reason })
  },
  exports: {
    screen: (orderId: string) => call<ExportScreen>(IPC.exportScreen, { orderId }),
    /** Opens the PDF certificate in a preview window. Nothing is saved or numbered. */
    preview: (input: ExportRequest) => call<void>(IPC.exportPreview, input),
    save: (input: ExportRequest) => call<ExportResult>(IPC.exportSave, input),
    open: (exportId: string) => call<void>(IPC.exportOpen, { exportId }),
    showInFolder: (exportId: string) => call<void>(IPC.exportShow, { exportId })
  },
  company: {
    get: () => call<CompanySettings & { defaultExportFolder: string }>(IPC.companyGet),
    update: (input: CompanySettingsInput) =>
      call<CompanySettings & { defaultExportFolder: string }>(IPC.companyUpdate, input),
    chooseFolder: () => call<string | null>(IPC.companyChooseFolder)
  },
  customers: {
    search: (query: string) => call<CustomerOption[]>(IPC.customersSearch, { query })
  },
  serialise: {
    view: (orderId: string) => call<SerialiseView>(IPC.serialiseView, { orderId }),
    startBatch: (orderId: string, stockRef: string | null = null) =>
      call<{ resumed: boolean; view: SerialiseView }>(IPC.batchStart, { orderId, stockRef }),
    setStockRef: (batchId: string, stockRef: string | null) =>
      call<SerialiseView>(IPC.batchStockRef, { batchId, stockRef }),
    finishBatch: (batchId: string) =>
      call<{ removedEmpty: boolean; batchNumber: number; view: SerialiseView }>(IPC.batchFinish, { batchId }),
    scan: (input: ScanInput) => call<ScanResult>(IPC.scanRecord, input),
    count: (input: CountInput) => call<CountResult & { view: SerialiseView }>(IPC.countRecord, input),
    undo: (batchId: string) => call<{ removed: UndoneEntry | null; view: SerialiseView }>(IPC.scanUndo, { batchId })
  },
  scanner: {
    get: () => call<ScannerSettings>(IPC.scannerGet),
    update: (input: ScannerSettings) => call<ScannerSettings>(IPC.scannerUpdate, input)
  },
  orderImport: {
    /** Opens the file dialog, reads the PDF and returns the review data. Null when cancelled. */
    choose: () => call<OrderImportPreview | null>(IPC.orderImportChoose),
    save: (input: OrderImportSave) => call<OrderImportSaved>(IPC.orderImportSave, input),
    cancel: (token: string) => call<void>(IPC.orderImportCancel, { token })
  }
}

export type CeApi = typeof api

contextBridge.exposeInMainWorld('ce', api)
