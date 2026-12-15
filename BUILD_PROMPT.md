# Build Prompt: Create Energy Serials (Victron order serialisation desktop app)

> Open this folder in VS Code, open Claude Code, and say: _"Read BUILD_PROMPT.md and start Phase 2."_
> Phase 1 (discovery and direction) is complete and approved. Its decisions are recorded in Section A and Section J. Do not redo it.

Design canvas with the approved screens: https://claude.ai/artifact/Re3dyTaSqduoMyNtXGtEnx (serialise screen, serial certificate, price list import). Treat it as the visual reference, not as code to copy.

---

## A. Client brief

- **Client:** Create Energy, createenergy.co.za. `TODO:` registered company name, registration number, VAT number, street address and phone for the document letterhead.
- **What they do with Victron stock:** Victron distributor. Sell to installers and resellers through a PrestaShop web shop (customer groups such as "Distributor").
- **Who uses the app:** one person per PC. The app is installed on several PCs.
- **Single PC or shared data:** **each PC is standalone and fully offline. No shared data, no server, no sync for now.** Design so data from several PCs could be merged later (see Section D).
- **Where orders come from:** PrestaShop. The app does **not** connect to PrestaShop. Orders are brought in by importing a PDF of the PrestaShop admin order page (sample: `brief/sample-order-7561.pdf`) or typed in by hand.
- **Order identifiers they use (all from PrestaShop):** order ID (`7561`), order reference (`RLSKKKIPQ`), invoice number (`#TAXINVOICE007299`), delivery slip number (`#DEL007074`). The customer's own PO is not on the sample; keep an optional "Customer PO" field.
- **How serials are captured today:** not recorded against orders. Back orders are tracked by hand in the PrestaShop private note, e.g. "VRYTZQYBM we owe: 2x Smartsolar MPPT 150/70- Tr".
- **Barcode scanner:** none chosen yet. Assume a USB keyboard-wedge scanner that sends Enter.
- **Typical order size:** the sample has 20 lines and about 200 units. Plan for 40 lines and 500 serials per order.
- **Products that need serials vs. not:** default by reference prefix. `ASS…` (cables, interfaces, accessories) = quantity only. Everything else = serial-tracked. Editable per product.
- **Documents needed:** serial number certificate per full order and per batch, in PDF and Word. CSV/Excel export of serials per order.
- **What must be on the document:** logo, company details, order ID and reference, invoice and delivery slip numbers, customer company and VAT number, batch numbers with date, time, stock ref and who captured them, per line: reference, description, ordered, serialised, outstanding, serial numbers. An "Outstanding, still to follow" summary near the top. A "Received by / signature / date" block on the last page.
- **Brand colours (from the logo):** black `#0A0A0A`, lime `#8EF81C`. See Section B for how they may be used.
- **Brand fonts:** none supplied. Use IBM Plex Sans and IBM Plex Mono (self-hosted).
- **Signature brand element:** the pulse (heartbeat) line that runs through the "CREATE ENERGY" wordmark.
- **Tone of UI text:** plain stores language, short labels, Victron product names and references exactly as Victron writes them.
- **Operating system:** Windows 10/11 x64. No Mac build.
- **Accounting or ERP system:** none. PrestaShop stays untouched (read nothing from it, write nothing to it).
- **Price list:** the client uploads each new Victron price list themselves. **Required feature.** Current file: `brief/Pricelist_Victron_SAR_2026-Q4_Web.pdf` (Victron ZAR price list, 2026-Q4, 20 pages).

### Files in `/brief`

- `create-energy-logo.png`: the logo (282×102 px, white background). `TODO:` get a vector (SVG/EPS/PDF) or a larger PNG from the client for the installer icon and print.
- `Pricelist_Victron_SAR_2026-Q4_Web.pdf`: the Victron price list.
- `sample-order-7561.pdf`: a PrestaShop order page printed to PDF. **Contains real personal information** (customer name, email, phone, address). Use it only to build and test the importer. Never copy its personal details into fixtures, screenshots, seed data, tests that are committed, or documentation. Test fixtures use an anonymised copy of the text with the same structure.

---

## B. Non-negotiable: this app must not look AI-generated

The finished app must look and behave like it was built by a specialist studio for this specific stores and dispatch team. It should feel like a tool, not a template or a SaaS landing page. This rule overrides any default habit you have.

### Banned visual patterns

- Purple, violet, indigo or blue-to-pink gradients; gradient text; gradient borders
- Glowing orbs, blurred blobs, mesh backgrounds, glassmorphism panels
- Sparkle, rocket or lightning icons; emoji anywhere in the UI or documents
- A "dashboard" home screen of KPI cards with icons in rounded squares and trend arrows
- Uniform `rounded-2xl` + soft shadow on everything; cards inside cards
- Default Tailwind palette colours used as brand colours
- Decorative animation: no bouncing, confetti, staggered fade-ins or animated counters
- Icons as decoration (only where they carry meaning, always with a text label or tooltip)
- Empty states with illustrations. Empty states say what to do next: "No orders yet. Press Ctrl+I to import a PrestaShop order PDF, or Ctrl+N to type one in."
- More navigation than needed: the app has four sections (Orders, Serialise, Products, Settings)

### Banned copy

- No invented data in anything the client sees. Seed data lives only in a dev-only fixture (`fixtures/dev-seed.*`), clearly named, never shipped.
- No lorem ipsum.
- Banned words: elevate, unlock, unleash, empower, seamless, cutting-edge, state-of-the-art, next-level, game-changer, revolutionise, leverage, robust, holistic, synergy, journey, effortless, supercharge, delve.
- No "Welcome back", "Let's get started", "Oops! Something went wrong". Errors say what happened and what to do: "Serial HQ2449AB6Q2 is already on order 7542 (line: SmartSolar MPPT 100/20). Remove it there first or scan a different unit."
- Use the client's words: order, reference, invoice, delivery slip, serialise, back order, outstanding, batch, stock ref.
- No em dashes in UI text or documents.

### Banned code and metadata tells

- No comments mentioning AI, Claude or "generated"; no boilerplate comments.
- No `console.log` in production builds. No unused components, demo screens or placeholder routes.
- No "Built with" or "Powered by" anywhere.
- README written plainly for the developer who maintains it.

### Approved direction: "Despatch ledger" in Create Energy colours

Chosen in Phase 1. Build exactly this; do not propose alternatives.

- **Type:** IBM Plex Sans (UI and documents, tabular numerals on) and IBM Plex Mono (serials, references, order numbers, keyboard keys; 0/O and 1/I/l unambiguous). Self-host both (woff2, OFL licence file included).
- **Palette:**
  - Ink `#0A0A0A` (text, rules, primary buttons)
  - Muted text `#55595D` on white/ground (passes 4.5:1)
  - Ground `#F4F4F2`, surface `#FFFFFF`, table rule `#DEDED9`, inner rule `#EEEEEA`
  - Brand lime `#8EF81C`: **never as text or as a text background on white.** Only for: the active nav underline, the scan field focus ring, the pulse line, key hints on black buttons.
  - Status, always with a text label and/or shape, never colour alone:
    - Outstanding: text `#8A4205`, tint `#FBEBD9`
    - Complete: text `#3A6E0A`, tint `#E9F7DA`
    - Problem (duplicate, error): text `#7E1C15`, tint `#F7E1DF`
    - Warning (wrong barcode, format): text `#6E3504`, tint `#FBEBD9`
  - Check every pair for contrast in Phase 2 and record the ratios in `DESIGN.md`.
- **Signature element:** the pulse line from the logo, drawn as a 1.5 px ink rule with one short lime pulse near the left. Used in exactly two places: under the app header, and under the letterhead on exported documents. Nowhere else.
- **Layout:** white header with the logo and four nav items; dense tables with numbers right-aligned; square corners (0 to 2 px radius); borders, not shadows.

---

## C. Tech stack

- **Shell:** Electron (current stable, pinned) with `electron-vite`.
- **UI:** React 18 + TypeScript, Tailwind CSS with a custom theme only (tokens from Section B), React Router v6 (memory or hash router), TanStack Table, React Hook Form + Zod.
- **Database:** SQLite via `better-sqlite3` in the main process, versioned plain-SQL migrations applied on startup in a transaction, WAL mode on. Database in `app.getPath('userData')`.
- **Validation:** Zod schemas shared between renderer and main; every IPC payload validated in main.
- **PDF reading (imports):** `pdfjs-dist` in the main process (or a worker) to extract text from the price list and PrestaShop order PDFs. No native PDF tools, no OCR, no network.
- **Documents:** PDF via an HTML/CSS template in a hidden window and `webContents.printToPDF` (A4, real margins, repeating table headers, "Page X of Y"). Word via the `docx` package (real tables and styles), matching the PDF. CSV/Excel via `exceljs`.
- **Packaging:** `electron-builder`, NSIS installer for Windows x64, per-user install, desktop and Start menu shortcuts, icon from the real logo. Code signing configured; document the certificate needed. **No auto-update** (offline app); updates are new installers.
- **Testing:** Vitest for logic and both PDF parsers, Playwright for Electron for the main flows.
- **Editor:** VS Code. Add `.vscode/extensions.json` (ESLint, Prettier, Tailwind CSS IntelliSense, Vitest) and `.vscode/launch.json` to debug the main and renderer processes. Use `npm` scripts: `dev`, `build`, `test`, `test:e2e`, `lint`, `dist`.
- Pin all dependency versions. Rebuild native modules for Electron (`electron-builder install-app-deps`). `--legacy-peer-deps` only as a last resort, noted in the README.
- **The app makes no network calls at all.** No telemetry, crash reporting, update checks or remote fonts.

---

## D. Data model and rules

All quantities are derived. Nothing is stored twice.

### IDs

Every table uses a UUID (v7, time-ordered) primary key, plus a `pc_id` column on records created on this PC (a UUID generated on first run and stored in settings). Human numbers (batch 1, 2, 3; document numbers) are separate columns. This keeps a future merge of several PCs possible without renumbering.

### Tables

- **customers:** id, company, contact_person, email, phone, vat_number, address, notes, anonymised_at, created_at, updated_at
- **products:** id, reference (unique, e.g. `SCC110020160R`), description, section (price list heading, e.g. `SOLAR CHARGE CONTROLLERS`), list_price_zar (reference only, nullable), pricelist_edition (e.g. `2026-Q4`), requires_serial (bool), active, source (`pricelist` / `manual` / `order-import`), created_at, updated_at
- **pricelist_imports:** id, file_name, file_sha256, edition, pages, rows_read, merged_duplicates, skipped, added, changed, deactivated, decisions_json, applied_at, applied_by
- **orders:** id, ps_order_id (e.g. `7561`, unique when present), ps_reference (`RLSKKKIPQ`), invoice_no, delivery_slip_no, customer_po, customer_id, order_date, ps_private_note (as imported, read-only), notes, source (`pdf-import` / `manual`), source_file_sha256, cancelled_at, created_at, updated_at. Status is derived.
- **order_lines:** id, order_id, product_id, ps_reference, ps_supplier_reference, description_as_ordered, qty_ordered, position, line_note
- **serial_batches:** id, order_id, batch_number, serialised_at, captured_by, stock_ref, notes, locked_at
- **serial_numbers:** id, batch_id, order_line_id, serial (trimmed, upper case), scanned_at, entry_method (scan/typed/import), voided_at, void_reason
- **document_exports:** id, order_id, batch_id (nullable), doc_type, format (pdf/docx/csv/xlsx), doc_number, file_path, exported_at, exported_by
- **audit_log:** id, entity, entity_id, action, before_json, after_json, user, at
- **settings:** company details, logo, document numbering (`SC-YYYY-NNNN`), default export folder, backup folder, pc_id, pc_name, user name, scanner prefix/suffix strip rules

### Rules

- **Partial serialisation:** any number of batches per order, each with its own timestamp and optional stock ref. Per line: ordered, serialised (sum across batches, excluding voided), outstanding.
- **Order status is derived:** `Open`, `Part serialised`, `Fully serialised`, `Cancelled`. Quantity-only lines do not affect status.
- A line cannot receive more serials than its outstanding quantity.
- **Serials are unique within this PC's database** (excluding voided). Duplicates are blocked with a message naming the order and line. Because PCs do not share data, the same serial could be captured on two PCs; state this in Settings and the README.
- **Serial format:** Victron serials look like `HQ` + 4 digits (year and week) + 5 characters. Treat as a warning, not a block. `TODO:` confirm against photos of real labels (batteries and third-party items may differ).
- **Wrong barcode detection:** if a scan matches a product reference, or is a 13-digit EAN, say "That's the product code, scan the serial barcode."
- **Timestamps:** stored in UTC ISO 8601; shown and printed in `Africa/Johannesburg` as `12 Dec 2026, 14:05`.
- **Locking:** a batch locks when a document is exported from it. Later corrections are voids with a reason, audit-logged.
- Orders with serials cannot be deleted, only cancelled.
- **Matching order lines to products** uses the PrestaShop reference. If it is not in products, create a `source = order-import` product (serial-tracked unless it starts with `ASS`) and flag it.

### Known inconsistencies in the client's data (flag in the UI, do not silently fix)

1. Phoenix Inverter 12/250 VE.Direct IEC: PrestaShop reference `PIN121251110`; the 2026-Q4 price list has `PIN121251100`.
2. Phoenix Inverter 12/375 and 12/500 IEC: PrestaShop reference `PIN121371110` / `PIN121501110` matches the price list, but the PrestaShop supplier reference says `PIN121371100` / `PIN121501100`.
3. Cerbo GX `BPP900450100` is no longer in the 2026-Q4 list (MK2 `BPP900451100` / `BPP900450110` and MK3 `BPP900451130` / `BPP900450130` are).
4. The price list lists 12 references in more than one section (e.g. `ASS030537010` VE.Bus Smart dongle appears three times).

---

## E. Importers

### E1. Victron price list upload (required)

Products > "Update price list" > choose PDF > dry-run report > apply.

Format of the 2026-Q4 PDF (verified by text extraction):

- Each product is a run of lines: description, article number, dimensions (`H x W x D`), availability ticks, weight, then a price line `ZAR 1,707`.
- Article number pattern: `^[A-Z]{3}[0-9]{6}[0-9A-Z]{2,4}$`. A trailing `R` means retail packaging. The description is the line before the article number. The price is the first `ZAR n,nnn` line after it, before the next article number.
- Section headings are upper-case lines such as `INVERTERS`, `SOLAR CHARGE CONTROLLERS`, `DC-DC CONVERTERS`. Ignore `ZAR C`, `APPENDIX`, `CONDITIONS`.
- Skip non-product codes, e.g. `SAL062100SAR` (the catalogue's own code, followed by `www.victronenergy.com`).
- Expected result for the 2026-Q4 file: **887 article numbers read, 12 listed more than once (merged), 1 skipped, 874 unique products, 78 starting `ASS`.** Make these numbers a Vitest assertion against the real file in `/brief` (the price list holds no personal data, so it may be a committed fixture).

Dry-run report (see the canvas board "Products: price list import"): rows read, merged, skipped, new, description changed, price changed, in the app but missing from this list (offer "Mark inactive" or "Keep active"; never delete), and order-line references that do not match the list (offer a mapping). Nothing is written until "Apply". The applied report is kept in `pricelist_imports`. Existing `requires_serial` choices are never overwritten by an import.

Also accept the same data as `.xlsx`/`.csv` (columns: reference, description, section, price) in case Victron or the client supplies a spreadsheet.

### E2. PrestaShop order import (offline)

Orders > "Import PrestaShop order" (Ctrl+I) > choose PDF > review screen > save.

The PDF is the PrestaShop 8 admin order page printed from the browser. From `brief/sample-order-7561.pdf`:

- Title: `Order #7561 RLSKKKIPQ` gives ps_order_id and ps_reference.
- `Date` then `07/12/2026 08:52:26` (dd/mm/yyyy, SAST).
- Customer block: company and `Vat Number:` from the invoice address; contact name, email and phone are personal information (Section G).
- `Private note`: free text, kept read-only on the order and shown on the serialise screen (it often holds back-order notes).
- Products: each line has the product name (may wrap over two lines), `Reference number: …`, optionally `Supplier reference: …` (missing on some lines, e.g. `ORI121236140`), then price, quantity, available, total and the invoice number. Take name, reference, supplier reference and **quantity** only. Ignore prices and "Available".
- `Documents`: `Invoice #TAXINVOICE007299` and `Delivery slip #DEL007074`.
- Importing the same ps_order_id twice opens the existing order and offers to add lines that are new, never duplicates.

Review screen shows every parsed field and line before saving, with unmatched references flagged. Add Vitest tests on an **anonymised** text fixture with the same structure as the sample.

### E3. Old serial spreadsheets

None supplied. Keep the one-off import with dry-run report from the original brief as a later phase item; build it only if the client sends files.

---

## F. Screens and flows

1. **Orders:** search by order ID, reference, invoice no., customer, product reference or serial (a serial jumps to its order). Filter by status. Outstanding count per order. Ctrl+I import, Ctrl+N new.
2. **Order edit:** customer, PrestaShop numbers, lines with reference type-ahead from products, quantities.
3. **Serialise (main screen):** as on the canvas board "Direction A, Create Energy: Serialise".
   1. Ctrl+F find order, Enter to open.
   2. F9 start batch (timestamp automatic). Tab to stock ref (optional), Enter returns focus to the scan field.
   3. Scan. The serial auto-matches to the only line that can take it, or the locked line (Alt+1..9 locks a line; Alt+0 unlocks). If several lines could take it, ask once with a numbered list.
   4. Each scan: committed immediately; sound plus coloured banner with text: Accepted / Duplicate / Line full / Product code scanned / Format warning.
   5. Ctrl+Z undo last scan (only in an unlocked batch). F10 finish batch.
   6. Ctrl+E export.
4. **Order history:** batches with timestamps, captured by, stock ref, and their serials; voids shown struck through with reason.
5. **Export:** full order or one batch, PDF or Word, preview, save to the default folder as `<OrderID>_<Customer>_serials_<YYYY-MM-DD>.pdf`.
6. **Products:** list, search, toggle serial-tracked, update price list (E1).
7. **Settings:** company details and logo, user name and PC name, document numbering, folders, scanner strip rules, backups, privacy note.

### Barcode scanner input

USB keyboard wedge, code + Enter. The scan field keeps focus during a batch. Detect scans by keystroke timing where useful, always allow typing. Strip configured prefixes/suffixes.

---

## G. Security, privacy and data safety

- **Electron hardening:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, narrow typed preload API, every IPC message validated in main, navigation and `window.open` blocked, no remote content, strict CSP (`default-src 'self'`, no `unsafe-eval`, no inline scripts). Electron fuses: disable `RunAsNode`, enable ASAR integrity.
- **Offline only.** No network access of any kind.
- **POPIA:** contact names, emails and phone numbers from imported orders are personal information. Store only what documents need (company, VAT number, contact name if printed). Do not store the email or phone unless the client asks. Privacy note in Settings. Export and delete a customer's personal details; serial records stay, linked to an anonymised customer. Imported PDFs are not kept, only their SHA-256.
- **Backups:** automatic daily backup on first open of the day (SQLite online backup API), kept 30 days in a configurable folder (suggest a OneDrive folder), "Back up now", "Restore from backup" (safety copy first). `PRAGMA integrity_check` on startup.
- No secrets in the repo; `.env*` and `/brief/sample-order-*.pdf` in `.gitignore`. `npm audit` clean of high/critical.
- Installer signed, or a README note on the SmartScreen warning.

---

## H. Quality targets

- Cold start under 3 s on a mid-range Windows 10 laptop. Order search under 200 ms with 10,000 orders and 200,000 serials.
- At least 2 scans per second without dropped or merged codes.
- Price list import of the 20-page PDF, including the dry-run report, under 5 s. Order PDF import under 2 s.
- PDF/Word export of a 500-serial order under 5 s.
- No data loss on forced close or power cut mid-batch.
- WCAG 2.2 AA where it applies: full keyboard access, visible focus, contrast checked on every colour pair, status never by colour alone, scan feedback visual and audible.
- Works at 1366×768 and at 125% and 150% Windows scaling.
- Installer under about 150 MB; uninstall keeps user data unless the user chooses otherwise.

---

## I. Phases

Work in phases. After each phase, summarise what you did, list `TODO:` items and inconsistencies, and wait for approval.

1. ~~Discovery and direction~~ **Done.** See Section J.
2. **Foundation.** Scaffold Electron + React + TypeScript with `electron-vite`, security settings, preload API, SQLite with migrations, theme tokens from Section B, self-hosted fonts, `DESIGN.md` (colours with contrast ratios, type scale, spacing, table styles, status styles, pulse-line rules, do/don't list), app shell with the four sections, VS Code config, installer config.
3. **Data layer.** Migrations, repositories, derived quantities and status, uniqueness and validation, audit log, unit tests for every rule in Section D.
4. **Importers.** Price list PDF import with dry-run report (E1, tested against the real file), PrestaShop order PDF import with review screen (E2, tested on an anonymised fixture).
5. **Screens.** Orders list and order edit, then the serialise screen. Show the serialise screen working with simulated scans before building the rest.
6. **Export.** PDF and Word certificate from the Create Energy letterhead, preview, file naming, export history. Show a real export of a part-serialised order with two batches, spanning several pages.
7. **Data safety.** Backups, restore, integrity check.
8. **Hardening.** Electron security checklist, `npm audit`, Playwright tests of the main flows, measured performance numbers against Section H, forced-close test mid-batch, 125%/150% scaling check, signed installer, install/upgrade/uninstall test on a clean Windows machine.
9. **"Does this look AI-made?" audit.** Every screen and both document formats against Section B, line by line. Fix what you find, then list the five most generic-looking things left with a Create Energy-specific replacement for each.
10. **Handover.** README (local dev in VS Code, building the installer, signing, releasing updates, where data and backups live, restoring, updating the price list, adding products, editing document templates, the per-PC data limitation, outstanding `TODO:` items). One-page user guide for the stores team: import an order, serialise a batch, export, update the price list, back up.

---

## J. Phase 1 decisions (approved 12 Dec 2026)

- Visual direction: "Despatch ledger" in Create Energy colours (Section B). Direction B ("Bench", dark) was rejected.
- Several PCs, each standalone and offline, no shared data (UUID keys for a possible later merge).
- Orders come in by PrestaShop order PDF import or by hand. PrestaShop is never contacted or changed.
- Victron price list upload is a required feature; list prices are stored for reference only.
- Quantity-only by default for `ASS…` references; everything else serial-tracked.
- The certificate has the outstanding summary near the top and a received-by block on the last page.

### Open `TODO:` items for the client

- Company registration number, VAT number, address and phone for the letterhead.
- Logo as vector or high-resolution file.
- Photos of real serial labels (inverter, MPPT, charger, battery) to confirm serial formats and which barcode is the serial.
- Scanner model, once bought, to set prefix/suffix rules.
- Names of the people and PCs that will run the app.
- Confirm whether the customer's contact name should print on the certificate.
