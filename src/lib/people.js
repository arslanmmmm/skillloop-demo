import { supabase } from './supabaseClient.js'

// Other people are loaded only when a screen shows them (bug #54): feed
// authors, commenters, chat partners, report people, blocked students. Before,
// the app loaded every profile at start-up, and Supabase sends at most 1000
// rows per request, so in a whole school some names would silently be missing.

// Only what cards, chats and badges show about someone else.
export const PERSON_COLUMNS = 'id, display_name, grade, role, avatar_url'

// For resource embedding, e.g. `author:profiles!author_id(${PERSON_COLUMNS})`.
export function embedPerson(alias, column) {
  return `${alias}:profiles!${column}(${PERSON_COLUMNS})`
}

export function mapPerson(row) {
  if (!row?.id) return null
  return {
    id: row.id,
    displayName: row.display_name,
    grade: row.grade,
    role: row.role,
    avatarUrl: row.avatar_url ?? null,
  }
}

// People embedded in rows under these aliases (null ones are skipped).
export function embeddedPeople(rows, aliases) {
  return (rows ?? []).flatMap((row) => aliases.map((alias) => mapPerson(row[alias]))).filter(Boolean)
}

// Keeps request URLs short: 100 ids are about 3.7 KB.
const IDS_PER_REQUEST = 100

function chunks(list) {
  const result = []
  for (let i = 0; i < list.length; i += IDS_PER_REQUEST) {
    result.push(list.slice(i, i + IDS_PER_REQUEST))
  }
  return result
}

async function selectIn(table, columns, column, ids) {
  if (ids.length === 0) return []
  const results = await Promise.all(
    chunks(ids).map((part) => supabase.from(table).select(columns).in(column, part)),
  )
  const failed = results.find((result) => result.error)
  if (failed) throw failed.error
  return results.flatMap((result) => result.data ?? [])
}

export async function fetchPeople(ids) {
  return (await selectIn('profiles', PERSON_COLUMNS, 'id', ids)).map(mapPerson)
}

// Helpful votes per subject for these people: [{ user_id, subject, reputation }].
export function fetchReputationRows(ids) {
  return selectIn('subject_reputation', 'user_id, subject, reputation', 'user_id', ids)
}

export async function fetchQuestions(ids) {
  return selectIn('questions', 'id, body', 'id', ids)
}

// My own helper rating ({ average, count }), or null before anyone rated me.
export async function fetchMyRatingSummary(meId) {
  const { data, error } = await supabase
    .from('helper_rating_summary')
    .select('average, ratings')
    .eq('helper_id', meId)
    .maybeSingle()
  if (error) throw error
  return data ? { average: Number(data.average), count: data.ratings } : null
}

// The Help page sends at most this many students (teachers are always all sent).
export const HELPER_STUDENT_LIMIT = 100

// { helpers, isCut }: everyone who teaches `subject`, ranked by the database (find_helpers,
// migration 017): students first, by helpful votes in that subject, then by how
// close their grade is to mine; teachers after them. Leaves out me, accounts
// waiting for teacher approval and students I blocked. `youTeach` lists the
// subjects I teach that they need (a two-way trade).
export async function fetchHelpers(subject) {
  const { data, error } = await supabase.rpc('find_helpers', {
    p_subject: subject,
    // One extra student tells whether the list was cut.
    max_students: HELPER_STUDENT_LIMIT + 1,
  })
  if (error) throw error
  const rows = data ?? []
  const students = rows.filter((row) => row.role !== 'teacher')
  const kept = [
    ...students.slice(0, HELPER_STUDENT_LIMIT),
    ...rows.filter((row) => row.role === 'teacher'),
  ]
  const helpers = kept.map((row) => ({
    user: mapPerson(row),
    isTeacher: row.role === 'teacher',
    score: row.reputation ?? 0,
    youTeach: row.you_teach ?? [],
    rating: row.rating_count > 0 ? { average: Number(row.rating_average), count: row.rating_count } : null,
  }))
  return { helpers, isCut: students.length > HELPER_STUDENT_LIMIT }
}
