import { app, BrowserWindow, dialog, Menu } from 'electron'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { BackupService } from './backup/service'
import { bundledMigrations } from './db/bundled-migrations'
import { openDatabase, type OpenedDatabase } from './db/connection'
import { registerIpc } from './ipc'
import { APP_ORIGIN, registerSchemePrivileges, serveRenderer } from './protocol'
import { applySecurityPolicies } from './security'
import { nowUtcIso } from '@shared/time'
import { ensurePcIdentity, getPcSettings, restorePcIdentity } from './settings'

const DATABASE_FILE = 'create-energy-serials.sqlite'

registerSchemePrivileges()

// A development run (npm run dev) keeps its data apart from an installed copy on the same PC, so working
// on the app never touches a stores PC's real orders. Tests pass --user-data-dir and keep their own folder.
if (!app.isPackaged && !app.commandLine.hasSwitch('user-data-dir')) {
  app.setPath('userData', join(app.getPath('appData'), 'Create Energy Serials (development)'))
}

// One copy of the app per PC: two copies writing to the same database would fight over it.
if (!app.requestSingleInstanceLock()) {
  app.quit()
}

let mainWindow: BrowserWindow | null = null
let opened: OpenedDatabase | null = null

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1366,
    height: 800,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    title: 'Create Energy Serials',
    backgroundColor: '#F4F4F2',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      // No developer tools in the installed app.
      devTools: !app.isPackaged
    }
  })

  mainWindow.once('ready-to-show', () => mainWindow?.show())
  mainWindow.on('closed', () => {
    mainWindow = null
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) {
    void mainWindow.loadURL(devUrl)
  } else {
    void mainWindow.loadURL(`${APP_ORIGIN}/index.html`)
  }
}

app.on('second-instance', () => {
  if (!mainWindow) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.focus()
})

app.whenReady().then(() => {
  if (app.isPackaged) Menu.setApplicationMenu(null)
  applySecurityPolicies()
  serveRenderer(join(__dirname, '../renderer'))

  const databasePath = join(app.getPath('userData'), DATABASE_FILE)
  try {
    opened = openDatabase(databasePath)
    if (opened.check.ok) ensurePcIdentity(opened.db, hostname())
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    dialog.showErrorBox(
      'Create Energy Serials cannot open its database',
      `${message}\n\nDatabase file: ${databasePath}\n\nThe app will close. Nothing has been changed.`
    )
    app.exit(1)
    return
  }

  const db = opened
  const identity = () => {
    try {
      return getPcSettings(db.db)
    } catch {
      return null
    }
  }
  const backups = new BackupService({
    userData: app.getPath('userData'),
    databasePath,
    opened: db,
    pcCode: () => getPcSettings(db.db).pcCode,
    pcId: () => identity()?.pcId ?? null,
    identity,
    afterRestore: (pc) => {
      if (pc) restorePcIdentity(db.db, pc)
      else ensurePcIdentity(db.db, hostname())
    },
    latestSchema: bundledMigrations.at(-1)?.version ?? 0,
    now: nowUtcIso
  })

  registerIpc(opened, databasePath, backups)
  createWindow()
  // The day's first backup runs once the window is up, so it never slows the start. The app is
  // often left open for days, so the check repeats every hour; it backs up once per day.
  mainWindow?.once('ready-to-show', () => {
    setTimeout(() => void backups.dailyIfDue(), 2000)
    setInterval(() => void backups.dailyIfDue(), 60 * 60 * 1000)
  })
})

app.on('window-all-closed', () => {
  app.quit()
})

app.on('will-quit', () => {
  opened?.db.close()
})
