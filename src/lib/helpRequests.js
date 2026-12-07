import { supabase } from './supabaseClient.js'
import { mapHelpRating, mapHelpRequest } from './helpers.js'
import { mergeById, newestFirst, olderThan } from './explanationPages.js'
import { embedPerson, embeddedPeople } from './people.js'

// My help requests (RLS: ones I asked or answer). Open ones (pending,
// accepted) need an action, so they all load; finished ones (resolved,
// declined) are history and load a page at a time, so a busy teacher never
// hits Supabase's 1000-row limit (bug #54). Each row brings both people and
// its rating (RLS: only the two people on the request can read it).
const COLUMNS = `*, ${embedPerson('requester', 'requester_id')}, ${embedPerson('helper', 'helper_id')}, rating:help_ratings(*)`
const OPEN = ['pending', 'accepted']
const FINISHED = ['resolved', 'declined']
// Far more open requests than anyone can answer; keeps one answer under 1000 rows.
const OPEN_LIMIT = 500
export const FINISHED_PAGE_SIZE = 30

export function isOpen(request) {
  return OPEN.includes(request.status)
}

function split(rows) {
  return {
    helpRequests: rows.map(mapHelpRequest),
    // One-to-one embeds come as an object; older PostgREST versions send a list.
    ratings: rows.flatMap((row) => [row.rating ?? []].flat()).map(mapHelpRating),
    people: embeddedPeople(rows, ['requester', 'helper']),
  }
}

function newestRequests() {
  return supabase
    .from('help_requests')
    .select(COLUMNS)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
}

export async function fetchOpenRequests() {
  const { data, error } = await newestRequests().in('status', OPEN).limit(OPEN_LIMIT)
  if (error) throw error
  return split(data ?? [])
}

// One page of finished requests older than `before` ({ createdAt, id }), or
// the newest page when null. Asks for one extra row to know if there is more.
export async function fetchFinishedRequests(before = null) {
  const query = newestRequests().in('status', FINISHED).limit(FINISHED_PAGE_SIZE + 1)
  const { data, error } = await olderThan(query, before)
  if (error) throw error
  const rows = data ?? []
  const page = split(rows.slice(0, FINISHED_PAGE_SIZE))
  const last = page.helpRequests.at(-1)
  return {
    ...page,
    hasMore: rows.length > FINISHED_PAGE_SIZE,
    cursor: last ? { createdAt: last.createdAt, id: last.id } : before,
  }
}

// Specific requests, e.g. an old chat opened from a link.
export async function fetchRequestsByIds(ids) {
  if (ids.length === 0) return split([])
  const { data, error } = await supabase.from('help_requests').select(COLUMNS).in('id', ids)
  if (error) throw error
  return split(data ?? [])
}

// Open requests plus the newest page of finished ones: what start-up and the
// background refresh need.
export async function fetchRecentRequests() {
  const [open, finished] = await Promise.all([fetchOpenRequests(), fetchFinishedRequests()])
  return {
    helpRequests: [...open.helpRequests, ...finished.helpRequests],
    ratings: [...open.ratings, ...finished.ratings],
    people: [...open.people, ...finished.people],
    finished: { cursor: finished.cursor, hasMore: finished.hasMore },
  }
}

export function mergeRequests(list, rows) {
  return mergeById(list, rows, newestFirst)
}

export function mergeRatings(list, rows) {
  if (rows.length === 0) return list
  const byRequest = new Map(list.map((item) => [item.requestId, item]))
  for (const row of rows) byRequest.set(row.requestId, row)
  return [...byRequest.values()]
}
