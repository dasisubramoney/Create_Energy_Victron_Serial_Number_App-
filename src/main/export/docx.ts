// The certificate as a Word document: real tables and styles, the same content as the PDF.
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  ImageRun,
  LineRuleType,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TabStopType,
  TextRun,
  WidthType,
  type IBorderOptions,
  type ITableCellBorders
} from 'docx'
import type { CertificateData } from '@shared/documents'
import { LOGO_SIZE, logoPng, pulsePng } from './assets'
import {
  BATCH_HEADERS,
  batchRow,
  countedText,
  listedText,
  NO_SERIALS_TEXT,
  QTY_HEADERS,
  QTY_NOTE,
  qtyRow,
  chunk,
  customerFields,
  docNumberText,
  footerText,
  issuedText,
  letterheadLines,
  lineSummary,
  orderFields,
  outstandingIntro,
  scopeText,
  SERIAL_COLUMNS,
  showBatchOnSerials,
  TITLE
} from './content'

const SANS = 'IBM Plex Sans'
const MONO = 'IBM Plex Mono'
const INK = '0A0A0A'
const MUTED = '55595D'
const RULE = 'DEDED9'
const GROUND = 'F4F4F2'

// A4 in twentieths of a point, 14 mm margins.
const PAGE = { width: 11906, height: 16838 }
const MARGIN = 794
const CONTENT = PAGE.width - 2 * MARGIN

const none: IBorderOptions = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' }
const line = (size: number, color = INK): IBorderOptions => ({ style: BorderStyle.SINGLE, size, color })
const noBorders: ITableCellBorders = { top: none, bottom: none, left: none, right: none }

interface RunStyle {
  bold?: boolean
  mono?: boolean
  muted?: boolean
  size?: number
  caps?: boolean
}

function run(text: string, s: RunStyle = {}): TextRun {
  return new TextRun({
    text,
    bold: s.bold,
    font: s.mono ? MONO : SANS,
    color: s.muted ? MUTED : INK,
    size: s.size ?? 18,
    allCaps: s.caps
  })
}

function para(children: TextRun[] | string, opts: { align?: 'right'; after?: number; before?: number } = {}) {
  return new Paragraph({
    children: typeof children === 'string' ? [run(children)] : children,
    alignment: opts.align === 'right' ? AlignmentType.RIGHT : AlignmentType.LEFT,
    spacing: { after: opts.after ?? 0, before: opts.before ?? 0 }
  })
}

function heading(text: string, before = 280): Paragraph {
  return new Paragraph({
    children: [run(text, { bold: true, size: 21 })],
    spacing: { before, after: 100 },
    keepNext: true
  })
}

function cell(
  content: string | (Paragraph | Table)[],
  opts: {
    width: number
    mono?: boolean
    head?: boolean
    right?: boolean
    span?: number
    fill?: string
    borders?: ITableCellBorders
  }
): TableCell {
  const children =
    typeof content === 'string'
      ? [
          para([run(content, opts.head ? { caps: true, bold: true, muted: true, size: 14 } : { mono: opts.mono })], {
            align: opts.right ? 'right' : undefined
          })
        ]
      : content
  return new TableCell({
    children,
    width: { size: opts.width, type: WidthType.DXA },
    columnSpan: opts.span,
    margins: { top: 50, bottom: 50, left: 100, right: 100 },
    shading: opts.fill ? { type: ShadingType.CLEAR, fill: opts.fill, color: 'auto' } : undefined,
    borders: opts.borders ?? {
      top: none,
      left: none,
      right: none,
      bottom: opts.head ? line(8) : line(4, RULE)
    }
  })
}

/** A ledger table: caps header row repeated on every page, rows that never split. */
function ledger(
  headers: string[],
  rows: string[][],
  widths: number[],
  opts: { mono?: number[]; right?: number[]; total?: number } = {}
) {
  const total = opts.total ?? CONTENT
  const fit = widths.map((w) => Math.round((w / widths.reduce((a, b) => a + b, 0)) * total))
  return new Table({
    width: { size: total, type: WidthType.DXA },
    columnWidths: fit,
    layout: TableLayoutType.FIXED,
    rows: [
      new TableRow({
        tableHeader: true,
        cantSplit: true,
        children: headers.map((h, i) => cell(h, { width: fit[i]!, head: true, right: opts.right?.includes(i) }))
      }),
      ...rows.map(
        (r) =>
          new TableRow({
            cantSplit: true,
            children: r.map((v, i) =>
              cell(v, { width: fit[i]!, mono: opts.mono?.includes(i), right: opts.right?.includes(i) })
            )
          })
      )
    ]
  })
}

function fieldTable(rows: [string, string][], width: number, monoLabels: string[]): Table {
  const label = Math.round(width * 0.38)
  return new Table({
    width: { size: width, type: WidthType.DXA },
    columnWidths: [label, width - label],
    layout: TableLayoutType.FIXED,
    rows: rows.map(
      ([k, v]) =>
        new TableRow({
          children: [
            cell([para([run(k, { muted: true })])], { width: label, borders: noBorders }),
            cell([para([run(v, { mono: monoLabels.includes(k) })])], { width: width - label, borders: noBorders })
          ]
        })
    )
  })
}

function lineTable(l: CertificateData['lines'][number], withBatch: boolean): Table {
  const w = Math.floor(CONTENT / SERIAL_COLUMNS)
  const head = new TableRow({
    tableHeader: true,
    cantSplit: true,
    children: [
      cell(
        [
          para([run(`${l.reference}   `, { mono: true, bold: true }), run(l.description, { bold: true })]),
          para([run(lineSummary(l), { muted: true, size: 16 })])
        ],
        {
          width: w * SERIAL_COLUMNS,
          span: SERIAL_COLUMNS,
          fill: GROUND,
          borders: { top: none, left: none, right: none, bottom: line(8) }
        }
      )
    ]
  })
  const rows = chunk(l.serials, SERIAL_COLUMNS)
  const counted = countedText(l)
  const noteRow = (text: string) =>
    new TableRow({
      children: [
        cell([para([run(text, { muted: true })])], {
          width: w * SERIAL_COLUMNS,
          span: SERIAL_COLUMNS
        })
      ]
    })
  const body =
    rows.length === 0
      ? [noteRow(counted ?? NO_SERIALS_TEXT)]
      : rows.map(
          (r) =>
            new TableRow({
              cantSplit: true,
              children: Array.from({ length: SERIAL_COLUMNS }, (_, i) => {
                const s = r[i]
                const runs = s
                  ? [
                      run(s.serial, { mono: true, size: 17 }),
                      ...(withBatch ? [run(`  B${s.batchNumber}`, { muted: true, size: 14 })] : [])
                    ]
                  : [run('')]
                return cell([para(runs)], {
                  width: w,
                  borders: { top: none, left: none, right: none, bottom: line(4, 'EEEEEA') }
                })
              })
            })
        )
  if (rows.length > 0 && counted) body.push(noteRow(counted))
  return new Table({
    width: { size: w * SERIAL_COLUMNS, type: WidthType.DXA },
    columnWidths: Array.from({ length: SERIAL_COLUMNS }, () => w),
    layout: TableLayoutType.FIXED,
    rows: [head, ...body]
  })
}

export async function certificateDocx(d: CertificateData): Promise<Buffer> {
  const withBatch = showBatchOnSerials(d)
  const half = Math.floor(CONTENT / 2)
  const logoWidth = 160
  const logo = new ImageRun({
    type: 'png',
    data: logoPng(),
    transformation: { width: logoWidth, height: Math.round((logoWidth * LOGO_SIZE.height) / LOGO_SIZE.width) },
    altText: { name: d.company.name, description: d.company.name, title: d.company.name }
  })

  const letterhead = new Table({
    width: { size: CONTENT, type: WidthType.DXA },
    columnWidths: [half, CONTENT - half],
    layout: TableLayoutType.FIXED,
    rows: [
      new TableRow({
        children: [
          cell([new Paragraph({ children: [logo] })], { width: half, borders: noBorders }),
          cell(
            [
              para([run(d.company.name, { bold: true, size: 20 })], { align: 'right' }),
              ...letterheadLines(d).map((l) => para([run(l, { muted: true, size: 16 })], { align: 'right' }))
            ],
            { width: CONTENT - half, borders: noBorders }
          )
        ]
      })
    ]
  })

  // The pulse line under the letterhead, the same drawing as on the PDF. 182 mm wide at 96 px an inch.
  const pulse = new Paragraph({
    spacing: { before: 80, after: 200 },
    children: [
      new ImageRun({
        type: 'png',
        data: pulsePng(),
        transformation: { width: 688, height: 16 },
        altText: { name: 'Pulse line', description: 'Letterhead rule', title: 'Pulse line' }
      })
    ]
  })

  const title = new Table({
    width: { size: CONTENT, type: WidthType.DXA },
    columnWidths: [half, CONTENT - half],
    layout: TableLayoutType.FIXED,
    rows: [
      new TableRow({
        children: [
          cell([para([run(TITLE, { bold: true, size: 34 })]), para([run(scopeText(d), { muted: true })])], {
            width: half,
            borders: { ...noBorders, bottom: line(12) }
          }),
          cell(
            [
              para([run(docNumberText(d), { mono: !!d.docNumber, bold: true, size: d.docNumber ? 24 : 18 })], {
                align: 'right'
              }),
              para([run(issuedText(d), { muted: true })], { align: 'right' })
            ],
            { width: CONTENT - half, borders: { ...noBorders, bottom: line(12) } }
          )
        ]
      })
    ]
  })

  const details = new Table({
    width: { size: CONTENT, type: WidthType.DXA },
    columnWidths: [half, CONTENT - half],
    layout: TableLayoutType.FIXED,
    rows: [
      new TableRow({
        children: [
          cell(
            [
              para([run('Order', { caps: true, bold: true, muted: true, size: 14 })], { after: 60 }),
              fieldTable(orderFields(d), half - 200, ['Order ID', 'Order reference', 'Invoice', 'Delivery slip']),
              para('')
            ],
            { width: half, borders: noBorders }
          ),
          cell(
            [
              para([run('Customer', { caps: true, bold: true, muted: true, size: 14 })], { after: 60 }),
              fieldTable(customerFields(d), CONTENT - half - 200, ['VAT number']),
              para('')
            ],
            { width: CONTENT - half, borders: noBorders }
          )
        ]
      })
    ]
  })

  const followup = new Table({
    width: { size: CONTENT, type: WidthType.DXA },
    columnWidths: [CONTENT],
    rows: [
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            width: { size: CONTENT, type: WidthType.DXA },
            margins: { top: 120, bottom: 120, left: 160, right: 160 },
            borders: { top: line(12), bottom: line(12), left: line(12), right: line(12) },
            children: [
              para([run('Outstanding, still to follow', { bold: true, size: 21 })], { after: 80 }),
              para(outstandingIntro(d), { after: 80 }),
              ...(d.outstanding.length
                ? [
                    ledger(
                      ['Reference', 'Product', 'Outstanding'],
                      d.outstanding.map((l) => [l.reference, l.description, String(l.outstanding)]),
                      [24, 60, 16],
                      { mono: [0, 2], right: [2], total: CONTENT - 340 }
                    ),
                    para('')
                  ]
                : [])
            ]
          })
        ]
      })
    ]
  })

  const qtyOnly = d.lines.filter((l) => !l.requiresSerial)
  const received = new Table({
    width: { size: CONTENT, type: WidthType.DXA },
    columnWidths: [CONTENT],
    rows: [
      new TableRow({
        cantSplit: true,
        children: [
          new TableCell({
            width: { size: CONTENT, type: WidthType.DXA },
            margins: { top: 160, bottom: 200, left: 160, right: 160 },
            borders: { top: line(12), bottom: line(12), left: line(12), right: line(12) },
            children: [
              para([run('Received by', { bold: true, size: 21 })], { after: 80 }),
              para('Received the goods listed above, with the serial numbers shown.', { after: 600 }),
              new Paragraph({
                tabStops: [
                  { type: TabStopType.LEFT, position: Math.round(CONTENT * 0.42) },
                  { type: TabStopType.LEFT, position: Math.round(CONTENT * 0.8) }
                ],
                border: { top: line(6) },
                children: [
                  run('Name', { muted: true, size: 16 }),
                  run('\tSignature', { muted: true, size: 16 }),
                  run('\tDate', { muted: true, size: 16 })
                ]
              })
            ]
          })
        ]
      })
    ]
  })

  const doc = new Document({
    creator: d.company.name,
    title: `${TITLE} ${docNumberText(d)}`,
    styles: { default: { document: { run: { font: SANS, size: 18, color: INK } } } },
    sections: [
      {
        properties: {
          page: {
            size: PAGE,
            margin: { top: MARGIN, bottom: MARGIN + 200, left: MARGIN, right: MARGIN, footer: 400 }
          }
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                tabStops: [{ type: TabStopType.RIGHT, position: CONTENT }],
                children: [
                  run(footerText(d), { muted: true, size: 15 }),
                  new TextRun({
                    children: ['\tPage ', PageNumber.CURRENT, ' of ', PageNumber.TOTAL_PAGES],
                    font: SANS,
                    size: 15,
                    color: MUTED
                  })
                ]
              })
            ]
          })
        },
        children: [
          letterhead,
          pulse,
          title,
          details,
          followup,
          heading(d.batches.length === 1 ? 'Batch' : 'Batches'),
          ledger(BATCH_HEADERS, d.batches.map(batchRow), [9, 25, 18, 26, 11, 11], {
            mono: [0, 2, 4, 5],
            right: [4, 5]
          }),
          heading('Serial numbers by line'),
          para([run(listedText(d), { muted: true, size: 16 })], { after: 100 }),
          ...d.lines
            .filter((l) => l.requiresSerial)
            .flatMap((l) => [lineTable(l, withBatch), para('', { after: 120 })]),
          ...(qtyOnly.length
            ? [
                heading('Quantity-only lines'),
                ledger(QTY_HEADERS, qtyOnly.map(qtyRow), [20, 38, 11, 15, 16], {
                  mono: [0, 2, 3, 4],
                  right: [2, 3, 4]
                }),
                para(
                  [
                    run(QTY_NOTE, {
                      muted: true,
                      size: 16
                    })
                  ],
                  {
                    before: 80
                  }
                )
              ]
            : []),
          para('', { after: 300 }),
          received,
          // Word needs a paragraph after a closing table. Kept 1 pt high so it never starts a blank page.
          new Paragraph({
            spacing: { before: 0, after: 0, line: 20, lineRule: LineRuleType.EXACT },
            children: [new TextRun({ text: '', size: 2 })]
          })
        ]
      }
    ]
  })
  return Packer.toBuffer(doc)
}
