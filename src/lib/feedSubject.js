import { SUBJECTS } from '../config/subjects.js'

// The feed's subject filter lives in the address (?subject=Math) so Back keeps
// it; the last choice is also remembered for when the Feed tab is opened.
const SUBJECT_KEY = 'skillloop.feedSubject'

function savedSubject() {
  try {
    return sessionStorage.getItem(SUBJECT_KEY)
  } catch {
    return null
  }
}

export function saveFeedSubject(subject) {
  try {
    sessionStorage.setItem(SUBJECT_KEY, subject)
  } catch {
    // Private mode can block storage; the address still keeps the filter.
  }
}

// `fromAddress` is the ?subject= value, or null when there is none.
export function feedSubject(fromAddress) {
  const value = fromAddress ?? savedSubject()
  return SUBJECTS.includes(value) ? value : 'all'
}
