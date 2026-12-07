import { GRADES, SUBJECTS } from '../config/subjects.js'

// The feed's filters live in the address (?subject=Biology&grade=10) so Back
// keeps them; the last choice is also remembered for when the Feed tab is
// opened (sessionStorage, so it resets when the browser tab is closed).
const SUBJECT_KEY = 'skillloop.feedSubject'
const GRADE_KEY = 'skillloop.feedGrade'

function saved(key) {
  try {
    return sessionStorage.getItem(key)
  } catch {
    return null
  }
}

function save(key, value) {
  try {
    sessionStorage.setItem(key, String(value))
  } catch {
    // Private mode can block storage; the address still keeps the filter.
  }
}

export function saveFeedSubject(subject) {
  save(SUBJECT_KEY, subject)
}

export function saveFeedGrade(grade) {
  save(GRADE_KEY, grade)
}

// `fromAddress` is the ?subject= value, or null when there is none.
export function feedSubject(fromAddress) {
  const value = fromAddress ?? saved(SUBJECT_KEY)
  return SUBJECTS.includes(value) ? value : 'all'
}

// A grade number (7-12) or 'all'. `fromAddress` is the ?grade= value or null.
export function feedGrade(fromAddress) {
  const value = Number(fromAddress ?? saved(GRADE_KEY))
  return GRADES.includes(value) ? value : 'all'
}
