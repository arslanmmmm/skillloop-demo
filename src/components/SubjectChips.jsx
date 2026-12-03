import { useCallback } from 'react'
import { SUBJECTS } from '../config/subjects.js'

const OPTIONS = [{ value: 'all', label: 'All' }, ...SUBJECTS.map((item) => ({ value: item, label: item }))]

// A row of subject buttons that sticks under the header. On phones it scrolls
// sideways; the selected chip is filled and scrolled into view.
export default function SubjectChips({ value, onChange }) {
  // Runs when the row mounts and whenever the selection changes (new callback).
  // Only the row scrolls sideways, never the page.
  const scrollToSelected = useCallback(
    (row) => {
      if (!row) return
      const chip = row.querySelector(`[data-value="${CSS.escape(value)}"]`)
      if (!chip) return
      // Measured against the row itself; an instant jump, because a smooth
      // scroll started while the page is still rendering can stop halfway.
      const target =
        chip.getBoundingClientRect().left -
        row.getBoundingClientRect().left +
        row.scrollLeft -
        (row.clientWidth - chip.offsetWidth) / 2
      row.scrollLeft = Math.max(0, target)
    },
    [value],
  )

  return (
    <div className="chip-bar">
      <div className="chip-row" role="group" aria-label="Filter by subject" ref={scrollToSelected}>
        {OPTIONS.map((option) => {
          const selected = option.value === value
          return (
            <button
              key={option.value}
              type="button"
              data-value={option.value}
              className={selected ? 'chip on' : 'chip'}
              aria-pressed={selected}
              onClick={() => onChange(option.value)}
            >
              {option.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}
