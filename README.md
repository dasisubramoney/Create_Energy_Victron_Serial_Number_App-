# Create Energy Serials

Windows desktop app for the Create Energy stores team. It records which Victron serial numbers went out on which PrestaShop order, batch by batch, and produces a serial number certificate per order or batch.

Fully offline. Each PC has its own database; PCs do not share data. The app never contacts PrestaShop or anything else.

The full brief is in [BUILD_PROMPT.md](BUILD_PROMPT.md). Visual rules are in [DESIGN.md](DESIGN.md). The one-page guide for the stores team is [docs/user-guide.pdf](docs/user-guide.pdf).

For the developer who takes this over, in order of need: [Working on the app in VS Code](#working-on-the-app-in-vs-code), [Releasing an update](#releasing-an-update), [Where data lives](#where-data-lives), [Backups and restore](#backups-and-restore), [Updating the price list](#updating-the-price-list), [Adding products](#adding-products), [Editing the certificate](#editing-the-certificate), [One database per PC](#one-database-per-pc) and [Outstanding TODO items](#outstanding-todo-items).

## Status

Phases 2 (foundation), 3 (data layer), 4 (importers), 5 (screens), 6 (export), 7 (data safety), 8 (hardening), 9 (design audit) and 10 (handover) are done, plus counting units that have no serial number. What is left before release: a code signing certificate, and the install test on a clean client PC (checklist below).

## What has been built

| Phase               | What it delivered                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2. Foundation       | Electron, React and TypeScript with electron-vite; the security settings; the typed preload API; SQLite with migrations; the Create Energy theme and self-hosted IBM Plex fonts; `DESIGN.md`; the app shell with Orders, Serialise, Products and Settings; VS Code config; installer config. A PC code per PC for certificate numbers.                                                                                                            |
| 3. Data layer       | Orders, lines, batches, serials, products, customers and the audit log. Quantities and status derived in queries. Every rule in the brief's section D enforced in code and again by database triggers, with unit tests.                                                                                                                                                                                                                           |
| 4. Importers        | Victron price list import (PDF, Excel or CSV) with a dry-run report before anything is saved. PrestaShop order PDF import with a review screen. Prices are never read or stored: the app works on quantities only.                                                                                                                                                                                                                                |
| 5. Screens          | Orders list and search (a serial finds its order), order edit, and the Serialise screen: scan field, beeps, duplicate and wrong-barcode checks, "which line" prompt, click a line (or Alt+1 to 9) to send every scan to that product until you click another, undo, finish batch.                                                                                                                                                                 |
| 6. Export           | Serial number certificate as PDF and Word on the Create Energy letterhead, plus CSV and Excel serial lists. Preview, file naming, certificate numbers, export history, batch locking.                                                                                                                                                                                                                                                             |
| Extra: no serial    | A **No serial number** button (or **Count**) on every line: enter a quantity instead of scanning. Counted units fill the line like serials, show on certificates and serial lists, and can be undone or voided.                                                                                                                                                                                                                                   |
| Extra: batch export | After each batch, **Export batch N** and Ctrl+E open the export with that batch chosen. The export button is always next to the batch buttons on the Serialise screen.                                                                                                                                                                                                                                                                            |
| 7. Data safety      | Daily automatic backup, Back up now, restore from a listed backup or any file (safety copy first), 30-day retention, integrity check on every start and on request, a damaged database opens read-only with a link to restore.                                                                                                                                                                                                                    |
| 8. Hardening        | Security tests, `npm audit` fixes, timings against every target in the brief, a forced-close test mid-batch, scaling tests at 125% and 150% (which found and fixed the scan panel covering the lines table on smaller screens), installer built and checked. See "Hardening checks".                                                                                                                                                              |
| 9. Design audit     | Every screen and both certificate formats checked against the brief's section B. Fixed: the pulse line missing from the Word letterhead, a blank last page in Word, a header breaking mid-word in Word, the PDF footer falling back to Arial, default blue checkboxes and radio buttons, lime on a greyed-out button, a heading in the wrong font, a privacy note that promised a feature the screens do not offer, and more. See "Design audit". |
| 10. Handover        | This README completed for the next developer (VS Code, releasing updates, the price list, products, editing the certificate, one database per PC, outstanding items) and a one-page guide for the stores team in `docs/`. Development runs now keep their data apart from an installed copy.                                                                                                                                                      |

## Screens

- **Orders.** Search by order ID, reference, invoice, customer, product reference or serial; filter by status; units, captured and outstanding per order. Ctrl+I imports a PrestaShop order, Ctrl+N types one in.
- **Order.** Customer, PrestaShop numbers and lines with type-ahead from the products. History lists every batch with its serials and counts; a serial or count in a locked batch is voided here with a reason, and each finished batch has an export link.
- **Serialise.** The main screen. Order header, batch bar (stock ref, Export, Undo, Finish), the lines table with Ordered, Serialised, No serial, This batch, Outstanding and Status, the scan field, and the batch feed, newest first. On smaller screens the scan field moves above the lines table so both stay in view.
- **Export.** Full order or one batch; certificate as PDF or Word, or the serial list as CSV or Excel; preview; export history.
- **Products.** Search the products, switch serial tracking on or off, update the price list.
- **Settings.** Your name, PC name and PC code; company details for the letterhead; export folder; scanner rules; backups and restore; database check; the privacy note.

## Keyboard

| Where     | Key          | Does                                                                 |
| --------- | ------------ | -------------------------------------------------------------------- |
| Orders    | Ctrl+I       | Import a PrestaShop order PDF                                        |
| Orders    | Ctrl+N       | Type in a new order                                                  |
| Order     | Ctrl+S       | Save the order                                                       |
| Serialise | Ctrl+F       | Find an order (order ID, reference, invoice, customer or serial)     |
| Serialise | F9           | Start a batch, or resume the open one                                |
| Serialise | Enter        | Accept the scan in the scan field                                    |
| Serialise | Alt+1 to 9   | Send every scan to that line until released                          |
| Serialise | Click a line | Same as Alt+1 to 9: scans go to that product until you click another |
| Serialise | Alt+0        | Release the line                                                     |
| Serialise | Alt+N        | No serial number: enter a quantity for the picked line               |
| Serialise | 1 to 9, Esc  | Answer the "which line" prompt, or leave the serial unsaved          |
| Serialise | Ctrl+Z       | Take the last serial or count off the open batch                     |
| Serialise | Tab, Enter   | Go to the stock ref field and back to the scan field                 |
| Serialise | F10          | Finish the batch                                                     |
| Serialise | Ctrl+E       | Export: the batch just finished, or the full order                   |

## Units without serial numbers

Some units carry no serial number. Each line on the Serialise screen has a **No serial number** button (**Count** on quantity-only lines). It asks how many units of that line go into the open batch; Enter saves, Esc cancels. Clicking a quantity-only line opens the same box, since there is nothing to scan.

- Every line counts toward the order: a line is complete when its serials plus its counted units reach the quantity ordered, and the order is Fully serialised when every line is complete. Quantity-only lines therefore stay outstanding until they are counted.
- A count can never take a line past its quantity ordered (checked in the app and by a database trigger).
- Ctrl+Z takes off the newest serial or count. After a certificate locks the batch, a count is voided with a reason in the order's History, like a serial.
- Certificates show counted units per batch (No serial column), under each serial-tracked line ("Plus N units without serial numbers in this document"), and for quantity-only lines in a Supplied here column. CSV and Excel serial lists have a Units column and one row per count, with "No serial number" in the Serial column and `count` as the entry.

A scan is recorded as `scan` when its keystrokes arrive less than 35 ms apart on average, otherwise as `typed`. Each result has its own sound: one short high beep for accepted, two beeps for a warning, a low buzz for a rejected scan. The sounds are generated in the app; there are no sound files.

## Exports

From an order, Ctrl+E opens the export screen. Choose the full order or one batch, then the format. After F10 the Serialise screen shows **Export batch N** and Ctrl+E opens the export with that batch already chosen, so each batch can go out with its own certificate. The order's History has the same link on every finished batch.

| Format             | What it is                                                          | Number                | Locks batches |
| ------------------ | ------------------------------------------------------------------- | --------------------- | ------------- |
| Certificate, PDF   | A4, printed from an HTML template in a hidden window (`printToPDF`) | `SC-<PC>-<year>-NNNN` | Yes           |
| Certificate, Word  | The same content with real Word tables (`docx` package)             | Its own number        | Yes           |
| Serial list, CSV   | One row per serial or count, voided ones marked, UTF-8 with a BOM   | None                  | No            |
| Serial list, Excel | As the CSV, as an `.xlsx` workbook with the header row frozen       | None                  | No            |

- Files are saved to the export folder from Settings (default `Documents\Create Energy Serials`) as `<OrderID>_<Customer>_serials_<YYYY-MM-DD>.<ext>`, with `_batchN` for a single batch and `_2`, `_3` if the name is taken. Each file is written to a `.part` file first and renamed when complete.
- A full-order export needs every batch finished (F10). Voided serials are left off certificates.
- Exporting a certificate locks the batches it covers. After that a wrong serial is corrected by voiding it, with a reason, in the order's History.
- Preview shows the PDF in Chromium's own viewer with "Preview, not issued" in place of the number. Nothing is saved or numbered.
- The certificate page has no scripts and loads nothing: the IBM Plex fonts and the logo are embedded. It is served from `app://doc/`, a separate origin with no preload, so it can never reach the app's IPC.
- Word uses IBM Plex Sans and IBM Plex Mono by name. On a PC without those fonts installed, Word shows a substitute; install the fonts from `src/renderer/src/assets/fonts` (OFL) to match the PDF.
- The letterhead uses the company details in Settings. Empty fields are left off.

## Working on the app in VS Code

Needs Windows 10 or 11, Node 22.12 or newer (developed on Node 24) and npm. No Visual Studio build tools are needed: better-sqlite3 ships a prebuilt binary.

```
git clone https://github.com/dasisubramoney/Create_Energy_Victron_Serial_Number_App-.git
cd Create_Energy_Victron_Serial_Number_App-
npm install
npm run dev
```

1. Open the folder in VS Code and install the recommended extensions when asked (ESLint, Prettier, Tailwind CSS IntelliSense, Vitest, Playwright). Saving a file formats it.
2. `npm run dev` opens the app with live reload of the screens. A change in `src/main` or `src/preload` restarts the app.
3. Development runs keep their data in `%APPDATA%\Create Energy Serials (development)`, apart from an installed copy, so working on a stores PC never touches its real orders. Delete that folder to start empty.
4. To debug, use Run and Debug > "Main and renderer". Breakpoints work in `src/main` (Node debugger) and `src/renderer` (Chromium on port 9222).
5. Tests: `npm test` for the unit tests, `npm run test:e2e` to build and drive the real app. In VS Code, the Testing panel runs single Vitest or Playwright tests. Copy the client's price list and the sample order into `brief/` first, or the tests that read them are skipped.
6. Before each commit: `npm run lint`, `npm run typecheck`, `npm test`. Before each release, the whole list under "Releasing an update".

Where to change what:

| To change                           | Look in                                                                                              |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------- |
| A screen                            | `src/renderer/src/pages`, shared parts in `src/renderer/src/components`                              |
| A rule (quantities, locking, voids) | `src/main/data`, and the matching trigger in a new migration                                         |
| The database                        | A new file in `src/main/db/migrations` (see "Database")                                              |
| Something the screens can ask main  | `src/shared/ipc.ts` (channel), `src/shared/schemas` (Zod), `src/main/ipc.ts`, `src/preload/index.ts` |
| Colours, type, spacing              | `src/renderer/src/styles/theme.css`, then `npm run contrast` and update DESIGN.md                    |
| The certificate                     | See "Editing the certificate"                                                                        |

## Scripts

| Command                  | What it does                                                                                   |
| ------------------------ | ---------------------------------------------------------------------------------------------- |
| `npm run dev`            | Run the app in development                                                                     |
| `npm run build`          | Type check, then build main, preload and renderer into `out/`                                  |
| `npm test`               | Unit tests (Vitest)                                                                            |
| `npm run test:e2e`       | Build, then drive the real app with Playwright                                                 |
| `npm run lint`           | ESLint                                                                                         |
| `npm run typecheck`      | TypeScript, both projects                                                                      |
| `npm run contrast`       | Print the colour contrast table for DESIGN.md                                                  |
| `npm run dist`           | Build the Windows installer into `dist/`                                                       |
| `npm run smoke:packaged` | Start the built `dist/win-unpacked` app three times: start-up time and lock-down checks        |
| `npm run pulse-image`    | Redraw the letterhead pulse line for the Word certificate (`src/main/export/images/pulse.png`) |
| `npm run user-guide`     | Print `docs/user-guide.html` to `docs/user-guide.pdf` (one A4 page) after changing the guide   |

## Layout

```
src/main        Electron main process: window, security, database, IPC handlers
src/main/db     Connection, migration runner, migrations/NNNN_name.sql
src/preload     The only bridge to the renderer: window.ce
src/renderer    React UI (Tailwind with the custom theme only)
src/shared      Types, Zod schemas, CSP, time formatting, contrast checks
tests/unit      Vitest
e2e             Playwright tests against the built app (audit.spec.ts writes the design audit screenshots)
build           Installer resources (icon)
docs            One-page user guide for the stores team (HTML source and printed PDF)
brief           Client files: the logo is in the repository; the price list and sample orders are not
```

The repository is public, so two client files stay on the development PC only (see `.gitignore`):

- `brief/sample-order-*.pdf` holds a customer's personal information.
- `brief/Pricelist_Victron_SAR_*.pdf` is the client's Victron price list.

Tests that read them skip when they are missing. Copy them into `brief/` to run the full suite.

## Security

- `contextIsolation`, `sandbox`, no `nodeIntegration`. The renderer can only call the functions in [src/preload/index.ts](src/preload/index.ts).
- Every IPC payload is validated with Zod in main ([src/main/ipc.ts](src/main/ipc.ts)), and requests from any frame that is not the app's own page are refused.
- The built UI is served from `app://bundle/` by a custom protocol, not `file://`, with a strict Content Security Policy (no inline scripts, no eval).
- All network requests are cancelled in main except the app's own bundle (and the Vite dev server in development). New windows, navigation away, webviews and permission requests are all refused.
- Electron fuses in the installer: RunAsNode off, NODE_OPTIONS and `--inspect` off, ASAR integrity on, app loads only from the ASAR, no extra `file://` privileges.
- One copy of the app per PC (single-instance lock), so two windows never write to the same database.
- DevTools are off in the installed app. "Show backup folder" opens a path only after checking it is an existing folder.
- `e2e/security.spec.ts` checks the window settings, the CSP header, that inline scripts are refused, that new windows, navigation and permission requests are blocked, and that bad IPC payloads are refused. `npm run smoke:packaged` repeats the lock-down checks on the packaged app, where the fuses stop Playwright attaching to main.

## Hardening checks (Phase 8)

Measured on the development PC (Windows 11) on 15 Dec 2026. The `timing:` lines in the test output give the numbers on any PC. Measure on an idle PC: on 22 Dec 2026, with other programs holding the CPU at about 70%, the same tests ran about three times slower (6.6 scans a second, search by status 464 ms, sample order import 2.1 s), so the tightest timing tests failed while every functional test passed.

| Target (brief, section H)                                    | Measured                                                                                                                                                                           | Test                                                            |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Cold start under 3 s                                         | Installed build 0.9 to 1.5 s (up to 4.9 s on the very first start after a build, while Windows scans the new files). Development build 0.6 to 1.3 s                                | `npm run smoke:packaged`, `e2e/performance.spec.ts`             |
| Order search under 200 ms, 10,000 orders and 200,000 serials | 11 to 30 ms for text searches, 141 ms for the status filter                                                                                                                        | `tests/unit/data/search-performance.test.ts`                    |
| 2 scans a second, none dropped or merged                     | 100 scans typed back to back at scanner speed: all 100 saved, all distinct, 16 to 19 a second. 1.1 ms to save a scan at full volume                                                | `e2e/resilience.spec.ts`, search-performance test               |
| Price list import with dry run under 5 s                     | 2.7 s to parse, report and apply 907 products                                                                                                                                      | `tests/unit/data/pricelist.test.ts`                             |
| Order PDF import under 2 s                                   | 0.35 s (over 2 s only while the 200,000-serial test seeds its database at the same time; that test retries)                                                                        | `tests/unit/import/order-import.test.ts`                        |
| 500-serial export under 5 s                                  | PDF 0.44 to 0.54 s, Word 0.12 s, CSV 0.03 s, Excel 0.06 s                                                                                                                          | `e2e/performance.spec.ts`                                       |
| No data loss on forced close                                 | The whole process tree killed mid-batch: on restart the check passes, all accepted scans are there, the batch is still open and scanning carries on. A half-typed code is not kept | `e2e/resilience.spec.ts`                                        |
| 1366 × 768, 125% and 150% scaling                            | No sideways scrolling or overlap on any screen at 1366 × 768, 1920 × 1080 at 125% and 150%, 1366 × 768 at 125%, and the 1024 × 640 window minimum                                  | `e2e/scaling.spec.ts` (screenshots in `test-results/scaling-*`) |
| Installer under about 150 MB                                 | 137.5 MB                                                                                                                                                                           | `npm run dist`                                                  |

`npm audit --omit=dev` (what ships): 0 vulnerabilities. Full `npm audit`: 11 moderate, no high or critical, all in electron-builder's build-time tools (see Dependency notes).

### Install test on a clean client PC

Not run on the development PC, so as not to disturb its own copy. On a Windows 10 or 11 PC that has never had the app:

1. Copy `Create-Energy-Serials-Setup-<version>.exe` across and run it. Unsigned, SmartScreen shows "Windows protected your PC": More info, Run anyway. No admin prompt should appear.
2. Start it from the Start menu. Set the name, PC name and PC code in Settings, choose the backup folder (the OneDrive folder), and import the price list.
3. Import or type an order, scan a batch, finish it and export the PDF certificate. Check Settings > Backups lists the daily backup.
4. Upgrade: run the next version's installer over it. The orders, batches, exports and settings must all still be there, and Settings shows the new version.
5. Uninstall from Settings > Apps. The program goes; `%APPDATA%\Create Energy Serials` (database and settings) and the backup folder stay. Reinstall and check the data is still there.
6. Pull the power (or end the task in Task Manager) with a batch open and a few scans in. On restart the batch is still open with every accepted scan.

## Design audit (Phase 9)

`e2e/audit.spec.ts` walks through every screen in its main states and writes screenshots, plus the PDF certificate, Word certificate and Excel serial list, to `test-results/audit/`. Run it with `npx playwright test e2e/audit.spec.ts` after any visual change, and check the pictures against section B of the brief. To see the Word file as Word lays it out, open it in Word or save it as PDF from Word.

Checked automatically: no gradients, blur, shadows, rounded corners, animation or emoji; no colour outside `theme.css` (Tailwind's own palette is switched off); lime only on the nav underline, the scan field focus ring, the pulse line and key hints on black buttons; the pulse line only under the app header and the certificate letterhead; no banned words, em dashes, "Welcome", "Oops" or "Something went wrong"; no `console.log`; no comments about AI or "generated" code.

Found and fixed:

| Where            | Problem                                                                                             | Fix                                                                                       |
| ---------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Word certificate | Plain rule under the letterhead, no pulse line                                                      | The PDF's pulse line drawn to a PNG by `npm run pulse-image` and placed in the letterhead |
| Word certificate | A blank last page                                                                                   | The closing paragraph Word needs after a table is now 1 pt high                           |
| Word certificate | "OUTSTANDING" broke mid-word in the quantity-only table                                             | Wider column                                                                              |
| PDF certificate  | Page footer in Arial, 2 mm out of line with the text                                                | IBM Plex embedded in the footer, same 14 mm margin as the page                            |
| Every screen     | Checkboxes and radio buttons in Chromium's default blue                                             | Ink (`accent-color`)                                                                      |
| Export           | Lime key hint on a greyed-out black button                                                          | White hint while the button is disabled                                                   |
| New order        | "New order" heading in the mono face kept for order numbers                                         | Sans for words, mono only for an order number or reference                                |
| Serialise        | A serial saved with a format warning looked like any other once the banner went                     | Stays marked "check label" in the batch feed                                              |
| Serialise        | "No orders match" with nothing typed on a new PC; the intro left out searching by serial            | "No orders yet" with where to add one; serial added to the intro                          |
| Settings         | Privacy note said a customer's details "can be exported or removed on request"; no screen does this | Says to ask the maintainer; a screen for it is an open item                               |
| Settings         | Backup sizes in mono, with a wide gap before KB                                                     | Sans with tabular figures                                                                 |
| Code comments    | Four comments called exported documents "generated"                                                 | Reworded                                                                                  |

### Five things that still look generic

The five places most like a stock admin app, each with a Create Energy replacement for the client to choose from:

1. **Status chips.** Rounded-feeling tinted badges ("Part serialised: 7 outstanding") are the standard SaaS status pill. Replacement: a despatch stamp, an ink-bordered box in mono capitals like a GRV or "CHECKED" stamp on the stores' paperwork: `PART 7 OUT`, `COMPLETE`, `CANCELLED`, the same mark on screen and on the certificate.
2. **Empty states.** A white box with one sentence. Replacement: the stores team's real first step, specific to PrestaShop: "In PrestaShop open the order, press Ctrl+P and save it as PDF. Then press Ctrl+I here." with the order page's own field names shown as they appear in the shop.
3. **Settings.** Six stacked white cards with their own Save buttons, like every admin panel. Replacement: a commissioning sheet for a new stores PC, the way Create Energy commissions a Victron install: Name, PC code, backup folder on OneDrive, price list loaded, scanner tested, each ticked off with the date it was done; the full forms open from each line.
4. **The certificate's "Received by" box.** A generic signature block, which also lands alone on page 2 of the PDF when the page is nearly full. Replacement: Create Energy's own delivery details from their delivery slip, such as waybill or courier, "Checked by" for the stores person and "Received by" for the customer, kept on the same page as the last table. Needs a sample delivery slip from the client.
5. **Products list.** One long table with a tick box per row. Replacement: grouped by the Victron price list's own sections (MPPT solar charge controllers, inverters, batteries, cables), with serial numbers switched per section in one action, which is how the team thinks about "which families need serials" (an open item).

## Database

SQLite via better-sqlite3 in the main process, WAL mode, `synchronous = FULL` so a committed scan survives a power cut, foreign keys on.

- Migrations are plain SQL files in `src/main/db/migrations`, numbered `0001_`, `0002_` without gaps. On startup all pending migrations run in one transaction: the database either reaches the new version or stays as it was.
- Never edit a migration that has shipped. Add a new one.
- An app older than the database refuses to open it and says to install the newer version.
- `PRAGMA integrity_check` runs on every start, and again from Settings > Data on this PC. If it fails, or the file cannot be read at all, migrations are skipped, nothing is written, and the app shows a red banner that links to the restore in Settings.
- Every table has a UUID v7 primary key and a `pc_id` column, so data from several PCs can be merged later without renumbering.
- Quantities and order status are derived in queries, never stored.

### Data layer

`src/main/data` holds one module per area: `orders`, `batches`, `scans`, `products`, `customers`, `documents`, and `queries` for read models. Each function takes a `DataContext` (database, PC id, user name, clock) and runs in a transaction. Broken rules throw `DomainError` with a message written for the user; IPC passes it through unchanged.

- Section D rules are enforced twice: in the repositories, with clear messages, and in the database by triggers (migrations 0002 and 0004), so a bug cannot over-serialise or over-count a line, change a locked batch, edit a serial or count other than by voiding it, or alter the audit log.
- Units without serial numbers are rows in `counted_units` (migration 0004): batch, line, quantity, who and when, voided with a reason like serials. `v_line_progress` gives `serialised` and `counted` per line.
- `recordScan` commits each accepted serial before returning. Wrong barcodes, duplicates, full lines and "which line?" questions save nothing.
- Status and quantities come from the `v_line_progress` view and the orders list query. `deriveStatus` in `src/shared/domain.ts` is the same rule in TypeScript, and a test checks both agree.
- Every change is written to `audit_log` with user and time. Plain scans are not audited (the serial record already holds who, when and how); undo, void and every edit are.
- Certificate numbers are `SC-<PC code>-<year>-<NNNN>`, worked out from `document_exports`. The PC code is set in Settings and defaults to the last 4 characters of the PC id, so two PCs never start with the same code. The year is taken in South African time.
- `tests/unit/data/search-performance.test.ts` builds 10,000 orders with about 200,000 serials and checks every search answers in under 200 ms. Run it on the slowest PC the app will use before a release.

### Importers

The app records serials against quantities only. Prices are never read from the price list or from orders, and nothing about prices is stored.

**Victron price list** (Products > Update price list). `src/main/import/pricelist-pdf.ts` reads the PDF by table row: description, article number column, section heading. `pricelist-sheet.ts` reads the same data from `.xlsx` or `.csv` with columns reference, description and section (any price column is ignored). `src/main/data/pricelist.ts` compares the file with the products in the app and returns a dry-run report; nothing is written until Apply. Then:

- New products are added. ASS references start as quantity only, everything else as serial-tracked. A serial-tracked choice made in the app is never changed by an import.
- Descriptions and sections are updated. Products added by hand or from an order become price list products when the list has them.
- Price list products missing from the new list stay active unless the user marks them inactive. Nothing is deleted.
- An order reference that is not in the list can be mapped to a list reference (for example `PIN121251110` to `PIN121251100`). Its order lines move to that product, the PrestaShop reference on each line stays as imported, and later orders with the old reference match automatically (`product_aliases`, migration 0003).
- The report and decisions are kept in `pricelist_imports`.

The 2026-Q4 file gives 921 article numbers read, 12 repeats merged (10 references), 1 skipped (`SAL062100SAR`, the catalogue code), 908 products, 78 starting with ASS. The brief expected 874 products: its pattern `^[A-Z]{3}[0-9]{6}[0-9A-Z]{2,4}$` misses 34 priced products, 20 printed with a retail suffix (`BAM010700000 (R)`, BMV-700) and 14 with other code shapes (Skylla-TG `SDTG2400301`, Filax-2 `SDFI0000000`, Skylla Control `SDRPSKC`). `tests/unit/import/pricelist-parse.test.ts` asserts both counts against the real file.

**PrestaShop order** (Orders > Import PrestaShop order, Ctrl+I). `src/main/import/order-pdf.ts` reads the order page printed to PDF: order number and reference, date, company, VAT number and contact name from the invoice address, private note, invoice and delivery slip numbers, and per line the name, reference, supplier reference and quantity. Email, phone, street address, account figures and the browser's header and footer (which carry the shop's admin link and session token) are dropped. The review screen shows every field and line before saving, flags references not in the price list and supplier references that differ, and when the order is already in the app adds only lines that are new. Tests use `tests/fixtures/prestashop-order-anonymised.txt`, an anonymised copy of the real sample's text.

Files are chosen and read in main; the renderer never sees a path or the file. Only the SHA-256 of an imported file is stored. PDFs are read with `pdfjs-dist` in a worker thread that main starts per file and ends when done (`pdf-isolated.ts`, built as `out/main/pdf-worker.js`).

better-sqlite3 13 ships N-API prebuilt binaries for Windows x64 inside the package. They load in both Node (tests) and Electron unchanged, so `electron-builder install-app-deps` is not used and `npmRebuild` is off in [electron-builder.yml](electron-builder.yml).

## Where data lives

`%APPDATA%\Create Energy Serials\create-energy-serials.sqlite` (plus `-wal` and `-shm` files while the app runs). The exact path is shown in Settings. Uninstalling keeps this folder. Development runs use `%APPDATA%\Create Energy Serials (development)` instead.

`backup-settings.json` in the same folder holds the backup folder and the last backup result. It lives outside the database so it survives a restore and can be read when the database is damaged.

## Backups and restore

Settings > Backups. Code in `src/main/backup`.

- **Daily.** The first time the app opens each day (South African date) it backs up the database with SQLite's online backup API, two seconds after the window shows so the start is not slowed. The check repeats every hour, so a PC that leaves the app open for days still gets one backup a day. The copy is written to a `.part` file, switched to a single file (no `-wal`), run through `integrity_check`, then renamed. A backup that fails its check is deleted and the failure is shown as a bar across the app until a backup works.
- **Names.** `ce-serials_<PC code>_<YYYY-MM-DD>_<HHmmss>_<auto|manual|safety>.sqlite`, South African time. Only files named like this are listed or deleted, so a shared OneDrive folder can hold several PCs' backups.
- **Kept 30 days.** Older backups are deleted after each good backup, except the newest of each PC, which is always kept.
- **Folder.** By default `Backups` inside the app's data folder, with a warning to choose a OneDrive folder so a failed disk does not take the backups too. If the chosen folder cannot be reached, the backup fails and says so; it does not fall back silently.
- **Back up now** makes a manual backup. A database that failed its check is never backed up.
- **Restore** a listed backup, or **Restore from a file** anywhere. The file is copied into the app's folder and checked before anything changes; the original is never opened. The question shows when it was taken, how many orders and serials it holds and the last unit captured. A backup from a newer version of the app is refused.
- On restore the app first writes a **safety copy** of the current data to the backup folder (a byte-for-byte copy if the database is too damaged for SQLite to back up). If the safety copy fails, nothing is restored. The database is then closed, replaced, opened again with its check and migrations, and the window reloads.
- This PC keeps its own PC id, name, code and user after a restore, even from another PC's backup, so two PCs never share an id or certificate numbers. Company, scanner and document settings come from the backup.

The same serial can be captured on two PCs without a warning, because PCs do not share data. Settings says this to the user.

## Building the installer

```
npm run dist
```

Produces `dist/Create-Energy-Serials-Setup-<version>.exe`: NSIS, Windows x64, per-user install (no admin), desktop and Start menu shortcuts. There is no auto-update; a new version is a new installer run over the old one.

### Code signing

Set these before `npm run dist`:

```
set CSC_LINK=C:\path\to\certificate.pfx
set CSC_KEY_PASSWORD=...
```

Needs a code signing certificate issued to Create Energy (OV, or EV to avoid SmartScreen reputation build-up). Without one the installer is unsigned and Windows SmartScreen shows "Windows protected your PC": users click "More info", then "Run anyway".

## Releasing an update

There is no auto-update (the app makes no network calls). A new version is a new installer, run over the old one on each PC.

1. Change the version in `package.json` (`npm version patch --no-git-tag-version`, or `minor` for new features). Settings > Data on this PC shows it.
2. If the database changed, the change is a new migration file. Never edit one that has shipped.
3. Copy the price list and sample order into `brief/`, then run `npm run lint`, `npm run typecheck`, `npm test` and `npm run test:e2e`. All must pass with nothing skipped.
4. If anything visual changed, run `npx playwright test e2e/audit.spec.ts` and look at `test-results/audit/`.
5. Set the signing certificate (see "Code signing") and run `npm run dist`.
6. Run `npm run smoke:packaged`: three starts of the built app, each under 3 seconds, locked down.
7. Commit, then tag: `git tag v0.1.1` and `git push --tags`. Keep the installer from `dist/` with the release.
8. On each PC: Settings > Backups > Back up now, close the app, run the new installer, open the app and check Settings shows the new version. Data, settings and backups are kept. Migrations run on first start and either finish or change nothing.

An older installer cannot open a database a newer version has changed; it says so and changes nothing. To go back a version, restore the backup taken in step 8 after installing the older version.

## Updating the price list

When Victron publishes a new price list (quarterly), the stores team loads it themselves: Products > Update price list > pick the PDF. The dry run lists new products, changed descriptions, products missing from the new list and order references the list does not have; nothing is saved until Apply. Missing products stay active unless marked inactive. An order reference that is not in the list can be mapped to the list's reference.

If a new list will not read (a changed layout), the parser is `src/main/import/pricelist-pdf.ts`, tested in `tests/unit/import/pricelist-parse.test.ts` against the real file. Add the new file to `brief/`, add its counts to the test, and fix the parser until both editions pass. As a fallback the team can load an `.xlsx` or `.csv` with columns reference, description and section.

## Adding products

There is no separate form to add a product. Products come from two places:

- **The price list.** Every article number in it.
- **Orders.** A reference on an order (imported or typed) that is not a product yet is added as one, with the description from the order line. It shows under "From orders, not in the list" on the Products screen until a price list has it, then becomes a price list product.

A new product starts serial-tracked unless its reference starts with `ASS` (accessories, supplied by quantity). Switch it on the Products screen. A product with serials already captured cannot be switched to quantity only. The ASS rule is `defaultRequiresSerial` in `src/shared/serials.ts`; change it there once the client confirms which families need serials.

## Editing the certificate

Both formats are built from the same data (`src/main/data/certificate.ts`) and the same wording (`src/main/export/content.ts`). Change wording, column headings and notes in `content.ts` so the PDF and Word stay the same.

| Part                                 | File                                                                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| Company name, address, VAT and so on | Settings > Company and documents (no code change)                                                                         |
| Logo                                 | `src/renderer/src/assets/create-energy-logo.png`; if its shape changes, update `LOGO_SIZE` in `src/main/export/assets.ts` |
| PDF layout and styles                | `src/main/export/html.ts` (one HTML page printed to A4)                                                                   |
| Word layout                          | `src/main/export/docx.ts` (the `docx` package; widths in twentieths of a point)                                           |
| Pulse line under the letterhead      | `src/main/export/pulse.ts`, then `npm run pulse-image` for the Word copy                                                  |
| File names                           | `src/main/export/naming.ts`                                                                                               |
| CSV and Excel serial lists           | `buildSerialList` in `src/main/data/certificate.ts`, `src/main/export/sheet.ts`                                           |

Then run `npx vitest run tests/unit/export` and `npx playwright test e2e/audit.spec.ts`, and check `test-results/audit/certificate.pdf` and `certificate.docx`. Look at the Word file in Word itself, not a viewer.

## One database per PC

Each PC has its own database. PCs do not share orders, serials or certificate numbers, and nothing is synchronised. The consequences, all told to the user in Settings:

- Serialise each order on one PC. Another PC does not see its batches.
- A serial is checked for duplicates only against the PC it is scanned on, so the same unit could be captured on two PCs.
- Certificate numbers carry the PC code (`SC-ST1-2026-0001`), so two PCs never issue the same number. Give each PC its own code in Settings.
- Backups from several PCs can share one OneDrive folder; their names carry the PC code. Restoring another PC's backup brings its orders but keeps this PC's id, name and code.

Every row has a UUID v7 id and a `pc_id`, so the data can be merged into one shared database later without renumbering, if the client asks for that.

## Outstanding TODO items

To settle with Create Energy before release:

- Letterhead details (registration number, VAT number, address, phone) and a final logo file.
- Whether the customer's contact name prints on certificates (Settings has the switch).
- Which product families need serials. Today every non-ASS product starts as serial-tracked, so mains cords and adapters that are not ASS count as serial-tracked until switched off in Products.
- The scanner model, to confirm its suffix and speed settings.
- An app icon in place of the placeholder.
- A code signing certificate, then the install test on a clean PC.
- The backup folder on each PC should be set to its OneDrive folder.
- A screen to remove a customer's personal details on request (POPIA). `anonymiseCustomer` in `src/main/data/customers.ts` does the work but no screen calls it yet.
- Customers are matched by VAT number first. An order typed in with a new company name but a VAT number already in the app is put under the existing customer, and the typed name is not used. Confirm this is wanted, or warn when the names differ.
- Which of the five generic-looking items under "Design audit" to replace.

Known limits:

- The price list has 908 products, not the 874 the brief expected (explained under Importers).
- A price list section heading in mixed case partway down a page is not picked up as a heading.
- Word shows a substitute font where IBM Plex is not installed.
- Restoring a backup while a batch is open gives no special warning; the restored data replaces it.
- PCs do not share data, so the same serial can be captured on two PCs.

## Dependency notes

- React Router is version 7 (library mode, same API as v6), not v6 as the brief says: v6 has an unfixed open-redirect advisory and `npm audit` must be clean of high findings.
- TypeScript is 5.9 because typescript-eslint does not support TypeScript 7 yet.
- `package.json` overrides `tar` to 8.1.8. electron-builder 26 asks for tar 7, which has a high-severity advisory; it builds the installer correctly with tar 8. Remove the override once electron-builder moves to tar 8.
- The 11 moderate findings left in `npm audit` are in electron-builder's own tools (glob, minimatch, @electron/asar and others), used only when building the installer and not shipped. The only offered fix is going back to electron-builder 25.
- `.xlsx` price lists are read, and `.xlsx` serial lists written, with `fflate` and a short sheet reader and writer instead of `exceljs`: exceljs 4.4 pulls in `unzipper` with a high-severity Zip Slip advisory, which would break the `npm audit` rule.
- `docx` 9.16.2 writes the Word certificate. Its only dependencies are `fflate` and `nanoid`.
- `pdfjs-dist` runs in the main process side only (a worker thread), with no network access; the installer keeps only its legacy build and font tables.
- All versions are pinned exactly (`.npmrc` has `save-exact=true`).
