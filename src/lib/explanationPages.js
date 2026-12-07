import { supabase } from './supabaseClient.js'
import { mapExplanation, mapFeedback, mapVote } from './helpers.js'
import { embedPerson, embeddedPeople } from './people.js'

// Explanations are loaded a page at a time, newest first, instead of all at
// once (bug #8). Each list (Feed, Review, Profile) is identified by its filters.
export const PAGE_SIZE = 20

const ALL = 'all'

// `grade` (7-12 or 'all') filters by the AUTHOR's grade from their profile:
// posts have no grade of their own, and the card shows the author's grade
// ("Grade 10 · Biology"), so the filter matches what students see.
export function pageKey({ subject = ALL, status = ALL, authorId = '', grade = ALL } = {}) {
  return JSON.stringify([subject, status, authorId, grade])
}

export function filtersFromKey(key) {
  const [subject, status, authorId, grade = ALL] = JSON.parse(key)
  return { subject, status, authorId, grade }
}

// `gradeOf(authorId)` gives an author's grade (from the people already loaded).
export function matchesFilters(item, { subject = ALL, status = ALL, authorId = '', grade = ALL }, gradeOf = () => null) {
  return (
    (subject === ALL || item.subject === subject) &&
    (status === ALL || item.reviewStatus === status) &&
    (!authorId || item.authorId === authorId) &&
    (grade === ALL || gradeOf(item.authorId) === grade)
  )
}

// Postgres times have microseconds, which Date drops, so compare them as
// [milliseconds, microseconds]. Ties are broken by id, like the database.
function timeParts(iso) {
  const match = /^(.+T\d\d:\d\d:\d\d)(?:\.(\d+))?(.*)$/.exec(iso)
  if (!match) return [new Date(iso).getTime(), 0]
  const [, base, fraction = '', zone] = match
  return [new Date(base + zone).getTime(), Number(fraction.padEnd(6, '0').slice(0, 6))]
}

function compareCreated(a, b) {
  const [msA, microA] = timeParts(a.createdAt)
  const [msB, microB] = timeParts(b.createdAt)
  if (msA !== msB) return msA - msB
  if (microA !== microB) return microA - microB
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

export function newestFirst(a, b) {
  return compareCreated(b, a)
}

// True when `item` is the cursor post or newer, i.e. already within the pages loaded.
export function isLoaded(item, cursor) {
  return compareCreated(item, cursor) >= 0
}

// Adds or replaces rows by id, keeping the list sorted.
export function mergeById(list, rows, compare) {
  if (rows.length === 0) return list
  const byId = new Map(list.map((item) => [item.id, item]))
  for (const row of rows) byId.set(row.id, row)
  return [...byId.values()].sort(compare)
}

// Rows strictly older than `before` ({ createdAt, id }), newest-first paging.
// The plain upper bound lets Postgres start the index scan at the cursor
// instead of filtering from the newest row on deep pages.
export function olderThan(query, before) {
  if (!before) return query
  return query.lte('created_at', before.createdAt).or(
    `created_at.lt."${before.createdAt}",and(created_at.eq."${before.createdAt}",id.lt.${before.id})`,
  )
}

// Votes, comments and the people who wrote them come in the same request as
// their posts (resource embedding), so a page costs one round trip and names
// show with the posts (bug #54). RLS still applies to the embedded rows.
const AUTHOR = embedPerson('author', 'author_id')
const WITH_EXTRAS = `*, ${AUTHOR}, votes(*), feedback(*, ${AUTHOR})`
// Grade filter: the author embed becomes an inner join, so only posts whose
// author is in that grade come back (one request, paging unchanged).
const WITH_EXTRAS_BY_GRADE = `*, ${embedPerson('author', 'author_id').replace('!author_id', '!author_id!inner')}, votes(*), feedback(*, ${AUTHOR})`

function splitRows(rows) {
  return {
    explanations: rows.map(mapExplanation),
    votes: rows.flatMap((row) => row.votes ?? []).map(mapVote),
    feedback: rows
      .flatMap((row) => row.feedback ?? [])
      .map(mapFeedback)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    people: [
      ...embeddedPeople(rows, ['author']),
      ...embeddedPeople(rows.flatMap((row) => row.feedback ?? []), ['author']),
    ],
  }
}

// One page older than `before` ({ createdAt, id } of the last post shown), or
// the newest page when null.
// Asks for one extra row to know whether there is another page.
export async function fetchExplanationPage(filters, before) {
  const byGrade = filters.grade && filters.grade !== ALL
  let query = supabase
    .from('explanations')
    .select(byGrade ? WITH_EXTRAS_BY_GRADE : WITH_EXTRAS)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(PAGE_SIZE + 1)
  if (filters.subject && filters.subject !== ALL) query = query.eq('subject', filters.subject)
  if (filters.status && filters.status !== ALL) query = query.eq('review_status', filters.status)
  if (filters.authorId) query = query.eq('author_id', filters.authorId)
  if (byGrade) query = query.eq('author.grade', filters.grade)
  query = olderThan(query, before)

  const { data, error } = await query
  if (error) throw error
  const page = splitRows((data ?? []).slice(0, PAGE_SIZE))
  const last = page.explanations.at(-1)
  return {
    ...page,
    hasMore: (data ?? []).length > PAGE_SIZE,
    cursor: last ? { createdAt: last.createdAt, id: last.id } : before,
  }
}

// Specific explanations, e.g. the ones teachers see in reports.
export async function fetchExplanationsByIds(ids) {
  if (ids.length === 0) return { explanations: [], votes: [], feedback: [], people: [] }
  const { data, error } = await supabase.from('explanations').select(WITH_EXTRAS).in('id', ids)
  if (error) throw error
  return splitRows(data ?? [])
}

// A first page started early (on app start) so the Feed does not wait for the
// profile and page code first. Used once, and only while fresh.
const PREFETCH_MAX_AGE_MS = 10_000
let prefetched = null

export function prefetchFirstPage(filters) {
  const key = pageKey(filters)
  // StrictMode runs the effect twice: reuse a fresh request for the same list.
  if (prefetched?.key === key && Date.now() - prefetched.startedAt < PREFETCH_MAX_AGE_MS) return
  const promise = fetchExplanationPage(filters, null)
  // Whoever takes it handles the error (and retries); log it here so a
  // persistent failure is still visible.
  promise.catch((err) => console.error('[SkillLoop] early feed request', err))
  prefetched = { key, promise, startedAt: Date.now() }
}

// The prefetched first page for these filters, or null.
export function takePrefetched(filters, before) {
  if (before || !prefetched || prefetched.key !== pageKey(filters)) return null
  const { promise, startedAt } = prefetched
  prefetched = null
  return Date.now() - startedAt < PREFETCH_MAX_AGE_MS ? promise : null
}

// On sign-out: never hand the next account a page loaded for the previous one.
export function clearPrefetch() {
  prefetched = null
}
