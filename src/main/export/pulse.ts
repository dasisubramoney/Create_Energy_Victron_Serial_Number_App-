// The pulse line from the Create Energy wordmark, as used under the letterhead of both documents.
// The PDF draws it from this markup. The Word document cannot draw it, so it shows
// images/pulse.png, made from the same markup by `npm run pulse-image`.

/** The certificate's text width in millimetres, A4 less 14 mm margins: the width of the pulse line. */
export const PULSE_WIDTH_MM = 182
export const PULSE_HEIGHT_MM = 4

export const PULSE_CSS = `.pulse{display:flex;align-items:flex-end;height:${PULSE_HEIGHT_MM}mm}
.pulse .rule{border-bottom:1.2pt solid #0A0A0A;margin-bottom:.6mm}
.pulse svg{display:block;flex:none}`

export const PULSE_HTML = `<div class="pulse" aria-hidden="true"><div class="rule" style="width:22mm"></div><svg width="28" height="14" viewBox="0 0 28 14"><path d="M0 11.25l8-9 7 11 6-6 7 4" fill="none" stroke="#8EF81C" stroke-width="2.5"/></svg><div class="rule" style="flex:1"></div></div>`
