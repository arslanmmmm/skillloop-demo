import { useCallback } from 'react'
import { GRADES, SUBJECTS } from '../config/subjects.js'

const SUBJECT_OPTIONS = [{ value: 'all', label: 'All' }, ...SUBJECTS.map((item) => ({ value: item, label: item }))]
const GRADE_OPTIONS = [{ value: 'all', label: 'All grades' }, ...GRADES.map((g) => ({ value: g, label: String(g) }))]

// One row of filter chips. On phones it scrolls sideways; the selected chip is
// filled and scrolled into view.
function ChipRow({ label, options, value, onChange }) {
  // Runs when the row mounts and whenever the selection changes (new callback).
  // Only the row scrolls sideways, never the page.
  const scrollToSelected = useCallback(
    (row) => {
      if (!row) return
      const chip = row.querySelector(`[data-value="${CSS.escape(String(value))}"]`)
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
    <div className="chip-row" role="group" aria-label={label} ref={scrollToSelected}>
      {options.map((option) => {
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
  )
}

// The feed's filters, stuck together under the header: subjects, then grades
// (the author's grade, user test v2, 7 Dec). They combine: Biology + 10.
export default function FeedFilters({ subject, grade, onSubjectChange, onGradeChange }) {
  return (
    <div className="chip-bar">
      <ChipRow label="Filter by subject" options={SUBJECT_OPTIONS} value={subject} onChange={onSubjectChange} />
      <ChipRow label="Filter by grade" options={GRADE_OPTIONS} value={grade} onChange={onGradeChange} />
    </div>
  )
}
