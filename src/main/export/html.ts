// The certificate as an HTML page for printToPDF. Every value goes through esc(); the page
// has no scripts and loads nothing: fonts and logo are inline data URLs.
import type { CertificateData } from '@shared/documents'
import { FONT_FACES_CSS, LOGO_DATA_URL } from './assets'
import {
  BATCH_HEADERS,
  batchRow,
  chunk,
  countedText,
  lineSummaryParts,
  listedText,
  NO_SERIALS_TEXT,
  QTY_HEADERS,
  QTY_NOTE,
  qtyRow,
  customerFields,
  docNumberText,
  issuedText,
  letterheadLines,
  orderFields,
  outstandingIntro,
  scopeText,
  SERIAL_COLUMNS,
  showBatchOnSerials,
  TITLE
} from './content'

export function esc(value: string | number): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const CSS = `
${FONT_FACES_CSS}
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{font-family:'IBM Plex Sans',sans-serif;font-size:9pt;line-height:1.4;color:#0A0A0A;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.mono{font-family:'IBM Plex Mono',monospace}
.caps{font-size:7pt;letter-spacing:.06em;text-transform:uppercase;font-weight:600;color:#55595D}
.letterhead{display:flex;justify-content:space-between;align-items:flex-end;gap:12mm}
.letterhead img{height:15mm;width:auto;display:block}
.company{text-align:right;font-size:8pt;color:#55595D}
.company b{display:block;font-size:10pt;color:#0A0A0A}
.pulse{display:flex;align-items:flex-end;height:4mm;margin:2.5mm 0 5mm}
.pulse .rule{border-bottom:1.2pt solid #0A0A0A;margin-bottom:.6mm}
.pulse svg{display:block;flex:none}
.title{display:flex;justify-content:space-between;align-items:flex-start;gap:8mm;border-bottom:1.5pt solid #0A0A0A;padding-bottom:3mm}
h1{font-size:17pt;line-height:1.15;margin:0;font-weight:700}
.docno{text-align:right}
.docno .mono{font-size:12pt;font-weight:600}
.preview{display:inline-block;border:1pt solid #0A0A0A;padding:.5mm 2mm;font-weight:600}
.meta{color:#55595D;margin-top:1mm}
.details{display:grid;grid-template-columns:1fr 1fr;gap:8mm;margin:4mm 0 5mm}
dl{margin:0;display:grid;grid-template-columns:30mm 1fr;row-gap:1mm}
dt{color:#55595D}
dd{margin:0}
h2{font-size:10.5pt;margin:6mm 0 2mm;font-weight:700;break-after:avoid}
.followup{border:1.5pt solid #0A0A0A;padding:3mm 4mm;margin-top:2mm;break-inside:avoid}
.followup h2{margin-top:0}
table{width:100%;border-collapse:collapse}
th,td{text-align:left;padding:1.3mm 2mm;border-bottom:.5pt solid #DEDED9;vertical-align:top}
thead th{font-size:7pt;letter-spacing:.06em;text-transform:uppercase;font-weight:600;color:#55595D;border-bottom:1.2pt solid #0A0A0A}
td.num,th.num{text-align:right}
tr{break-inside:avoid}
thead{display:table-header-group}
.line{margin-top:4mm}
.line thead th{font-size:9pt;letter-spacing:0;text-transform:none;color:#0A0A0A;padding:1.6mm 2mm;background:#F4F4F2;border-bottom:1.2pt solid #0A0A0A}
.line thead .ref{font-family:'IBM Plex Mono',monospace;font-weight:600;margin-right:3mm}
.line thead .counts{display:block;font-weight:400;color:#55595D;font-size:8pt;margin-top:.5mm}
.line td{font-family:'IBM Plex Mono',monospace;font-size:8.5pt;width:20%;padding:1mm 2mm;border-bottom:.5pt solid #EEEEEA}
.line td .b{color:#55595D;font-size:7pt;margin-left:1.5mm}
.none{color:#55595D;font-style:normal}
.received{margin-top:6mm;border:1.5pt solid #0A0A0A;padding:4mm;break-inside:avoid;page-break-inside:avoid}
.received h2{margin-top:0}
.sign{display:flex;gap:8mm;margin-top:9mm}
.sign div{flex:1;border-top:.8pt solid #0A0A0A;padding-top:1mm;color:#55595D;font-size:8pt}
.sign div:last-child{flex:.6}
.note{color:#55595D;font-size:8pt;margin-top:3mm}
`

const PULSE = `<div class="pulse" aria-hidden="true"><div class="rule" style="width:22mm"></div><svg width="28" height="14" viewBox="0 0 28 14"><path d="M0 11.25l8-9 7 11 6-6 7 4" fill="none" stroke="#8EF81C" stroke-width="2.5"/></svg><div class="rule" style="flex:1"></div></div>`

function fields(rows: [string, string][], monoLabels: string[] = []): string {
  return `<dl>${rows
    .map(([k, v]) => `<dt>${esc(k)}</dt><dd${monoLabels.includes(k) ? ' class="mono"' : ''}>${esc(v)}</dd>`)
    .join('')}</dl>`
}

export function certificateHtml(d: CertificateData): string {
  const serialLines = d.lines.filter((l) => l.requiresSerial)
  const qtyOnly = d.lines.filter((l) => !l.requiresSerial)
  const withBatch = showBatchOnSerials(d)

  const outstanding =
    d.outstanding.length === 0
      ? `<p>${esc(outstandingIntro(d))}</p>`
      : `<p>${esc(outstandingIntro(d))}</p>
<table><thead><tr><th>Reference</th><th>Product</th><th class="num">Outstanding</th></tr></thead><tbody>
${d.outstanding
  .map(
    (l) =>
      `<tr><td class="mono">${esc(l.reference)}</td><td>${esc(l.description)}</td><td class="num mono">${esc(l.outstanding)}</td></tr>`
  )
  .join('\n')}
</tbody></table>`

  const [hBatch, hAt, hRef, hBy, hSerials, hCounted] = BATCH_HEADERS.map(esc)
  const batches = `<table><thead><tr><th>${hBatch}</th><th>${hAt}</th><th>${hRef}</th><th>${hBy}</th><th class="num">${hSerials}</th><th class="num">${hCounted}</th></tr></thead><tbody>
${d.batches
  .map((b) => {
    const [n, at, ref, by, count, counted] = batchRow(b).map(esc)
    return `<tr><td class="mono">${n}</td><td>${at}</td><td class="mono">${ref}</td><td>${by}</td><td class="num mono">${count}</td><td class="num mono">${counted}</td></tr>`
  })
  .join('\n')}
</tbody></table>`

  const lines = serialLines
    .map((l) => {
      const rows = chunk(l.serials, SERIAL_COLUMNS)
      const counted = countedText(l)
      const countedRow = counted ? `\n<tr><td colspan="${SERIAL_COLUMNS}" class="none">${esc(counted)}</td></tr>` : ''
      const body =
        rows.length === 0
          ? counted
            ? countedRow.trim()
            : `<tr><td colspan="${SERIAL_COLUMNS}" class="none">${esc(NO_SERIALS_TEXT)}</td></tr>`
          : rows
              .map((row) => {
                const cells = row.map(
                  (s) => `<td>${esc(s.serial)}${withBatch ? `<span class="b">B${esc(s.batchNumber)}</span>` : ''}</td>`
                )
                while (cells.length < SERIAL_COLUMNS) cells.push('<td></td>')
                return `<tr>${cells.join('')}</tr>`
              })
              .join('\n') + countedRow
      return `<table class="line"><thead><tr><th colspan="${SERIAL_COLUMNS}"><span class="ref">${esc(l.reference)}</span>${esc(l.description)}<span class="counts">${lineSummaryParts(l).map(esc).join(' &nbsp; ')}</span></th></tr></thead><tbody>
${body}
</tbody></table>`
    })
    .join('\n')

  const quantityOnly =
    qtyOnly.length === 0
      ? ''
      : `<h2>Quantity-only lines</h2>
<table><thead><tr>${QTY_HEADERS.map((h, i) => `<th${i >= 2 ? ' class="num"' : ''}>${esc(h)}</th>`).join('')}</tr></thead><tbody>
${qtyOnly
  .map((l) => {
    const [ref, desc, ordered, here, out] = qtyRow(l).map(esc)
    return `<tr><td class="mono">${ref}</td><td>${desc}</td><td class="num mono">${ordered}</td><td class="num mono">${here}</td><td class="num mono">${out}</td></tr>`
  })
  .join('\n')}
</tbody></table>
<p class="note">${esc(QTY_NOTE)}</p>`

  return `<!DOCTYPE html>
<html lang="en-ZA"><head><meta charset="utf-8"><title>${esc(TITLE)} ${esc(docNumberText(d))}</title><style>${CSS}</style></head>
<body>
<header class="letterhead"><img src="${LOGO_DATA_URL}" alt="${esc(d.company.name)}"><div class="company"><b>${esc(d.company.name)}</b>${letterheadLines(
    d
  )
    .map((l) => `<div>${esc(l)}</div>`)
    .join('')}</div></header>
${PULSE}
<section class="title"><div><h1>${esc(TITLE)}</h1><div class="meta">${esc(scopeText(d))}</div></div>
<div class="docno">${d.docNumber ? `<div class="mono">${esc(d.docNumber)}</div>` : `<div class="preview">${esc(docNumberText(d))}</div>`}<div class="meta">${esc(issuedText(d))}</div></div></section>
<section class="details"><div><div class="caps">Order</div>${fields(orderFields(d), ['Order ID', 'Order reference', 'Invoice', 'Delivery slip'])}</div><div><div class="caps">Customer</div>${fields(customerFields(d), ['VAT number'])}</div></section>
<section class="followup"><h2>Outstanding, still to follow</h2>${outstanding}</section>
<h2>${d.batches.length === 1 ? 'Batch' : 'Batches'}</h2>
${batches}
<h2>Serial numbers by line</h2>
<p class="note">${esc(listedText(d))}</p>
${lines}
${quantityOnly}
<section class="received"><h2>Received by</h2><p>Received the goods listed above, with the serial numbers shown.</p>
<div class="sign"><div>Name</div><div>Signature</div><div>Date</div></div></section>
</body></html>`
}

/** Footer printed on every page by printToPDF. Uses Chromium's pageNumber and totalPages classes. */
export function footerTemplate(text: string): string {
  return `<div style="width:100%;padding:0 12mm;font-family:'IBM Plex Sans',Arial,sans-serif;font-size:7.5px;color:#55595D;display:flex;justify-content:space-between"><span>${esc(text)}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`
}
