// Channel names and payload types shared by main, preload and renderer.
// Kept free of runtime dependencies so the sandboxed preload stays small.

export const IPC = {
  appInfo: 'app:info',
  databaseCheck: 'database:check',
  backupStatus: 'backup:status',
  backupNow: 'backup:now',
  backupChooseFolder: 'backup:choose-folder',
  backupDefaultFolder: 'backup:default-folder',
  backupShowFolder: 'backup:show-folder',
  backupInspect: 'backup:inspect',
  backupChooseFile: 'backup:choose-file',
  backupCancel: 'backup:cancel',
  backupRestore: 'backup:restore',
  settingsGet: 'settings:get',
  settingsUpdate: 'settings:update',
  productsSummary: 'products:summary',
  pricelistChoose: 'pricelist:choose',
  pricelistApply: 'pricelist:apply',
  pricelistCancel: 'pricelist:cancel',
  pricelistHistory: 'pricelist:history',
  orderImportChoose: 'order-import:choose',
  orderImportSave: 'order-import:save',
  orderImportCancel: 'order-import:cancel',
  ordersList: 'orders:list',
  ordersGet: 'orders:get',
  ordersSave: 'orders:save',
  ordersCancel: 'orders:cancel',
  ordersReopen: 'orders:reopen',
  ordersDelete: 'orders:delete',
  customersSearch: 'customers:search',
  productsSearch: 'products:search',
  serialiseView: 'serialise:view',
  batchStart: 'batch:start',
  batchStockRef: 'batch:stock-ref',
  batchFinish: 'batch:finish',
  scanRecord: 'scan:record',
  scanUndo: 'scan:undo',
  countRecord: 'count:record',
  countVoid: 'count:void',
  scannerGet: 'scanner:get',
  scannerUpdate: 'scanner:update',
  exportScreen: 'export:screen',
  exportPreview: 'export:preview',
  exportSave: 'export:save',
  exportOpen: 'export:open',
  exportShow: 'export:show',
  companyGet: 'company:get',
  companyUpdate: 'company:update',
  companyChooseFolder: 'company:choose-folder',
  ordersHistory: 'orders:history',
  serialVoid: 'serial:void',
  productsList: 'products:list',
  productsSetSerial: 'products:set-serial'
} as const

export type IpcChannel = (typeof IPC)[keyof typeof IPC]

export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: string }

export interface DatabaseCheck {
  ok: boolean
  detail: string
}

export interface AppInfo {
  version: string
  databasePath: string
  databaseCheck: DatabaseCheck
  schemaVersion: number
}

export interface ProductsSummary {
  total: number
  active: number
  serialTracked: number
  /** Added from orders and not in any price list yet. */
  notInList: number
  edition: string | null
}

export interface PricelistImportRecord {
  id: string
  fileName: string
  edition: string | null
  rowsRead: number
  added: number
  changed: number
  deactivated: number
  appliedAt: string
  appliedBy: string
}

export interface PcSettings {
  pcId: string
  pcName: string
  userName: string
  pcCode: string
}
