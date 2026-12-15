/**
 * The pulse line from the Create Energy wordmark: a 1.5 px ink rule with one short lime pulse
 * near the left. Used under the app header only (the export letterhead draws its own copy).
 * Do not use it anywhere else; see DESIGN.md.
 */
export function PulseRule() {
  return (
    <div aria-hidden="true" className="flex h-[14px] items-end bg-surface">
      <div className="mb-[2px] w-[88px] border-b-[1.5px] border-ink" />
      <svg width="28" height="14" viewBox="0 0 28 14" className="block flex-none">
        <path d="M0 11.25l8-9 7 11 6-6 7 4" fill="none" stroke="var(--color-lime)" strokeWidth="2.5" />
      </svg>
      <div className="mb-[2px] flex-1 border-b-[1.5px] border-ink" />
    </div>
  )
}
