import { supabase } from './supabaseClient.js'
import { mapBlock, mapHelpRating, mapHelpRequest } from './helpers.js'
import { embedPerson, embeddedPeople, fetchMyRatingSummary } from './people.js'

// The other person on each help request (chat partner) comes in the same request.
export const HELP_REQUEST_COLUMNS = `*, ${embedPerson('requester', 'requester_id')}, ${embedPerson('helper', 'helper_id')}`
const BLOCK_COLUMNS = `blocked_id, created_at, ${embedPerson('blocked', 'blocked_id')}`

// My help requests (RLS: ones I asked or answer), newest first, with the people on them.
export async function fetchHelpRequests() {
  const { data, error } = await supabase
    .from('help_requests')
    .select(HELP_REQUEST_COLUMNS)
    .order('created_at', { ascending: false })
  if (error) throw error
  return {
    helpRequests: (data ?? []).map(mapHelpRequest),
    people: embeddedPeople(data, ['requester', 'helper']),
  }
}

// What the app needs on every page, loaded once after sign-in. Everything here
// is about me, so its size does not grow with the number of students (bug #54).
// Explanations load a page at a time (explanationPages.js), other people when
// a screen shows them (people.js), helpers per subject (find_helpers).
// Throws the first database error.
export async function fetchCoreData() {
  const { data: sessionData } = await supabase.auth.getSession()
  const meId = sessionData.session?.user?.id ?? null
  const [requests, ratingsRes, mySummary, blocksRes] = await Promise.all([
    fetchHelpRequests(),
    // RLS: only ratings I gave or received.
    supabase.from('help_ratings').select('*'),
    meId ? fetchMyRatingSummary(meId) : null,
    // RLS: only my own blocks.
    supabase.from('blocks').select(BLOCK_COLUMNS).order('created_at', { ascending: false }),
  ])
  const firstError = ratingsRes.error || blocksRes.error
  if (firstError) throw firstError

  return {
    helpRequests: requests.helpRequests,
    helpRatings: (ratingsRes.data ?? []).map(mapHelpRating),
    myRatingSummary: mySummary,
    blocks: (blocksRes.data ?? []).map(mapBlock),
    people: [...requests.people, ...embeddedPeople(blocksRes.data, ['blocked'])],
  }
}
