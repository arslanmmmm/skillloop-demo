import { supabase } from './supabaseClient.js'
import { mapBlock } from './helpers.js'
import { fetchRecentRequests } from './helpRequests.js'
import { embedPerson, embeddedPeople, fetchMyRatingSummary } from './people.js'

const BLOCK_COLUMNS = `blocked_id, created_at, ${embedPerson('blocked', 'blocked_id')}`

// What the app needs on every page, loaded once after sign-in. Everything here
// is about me and bounded, so its size does not grow with the school (bug #54):
// my open help requests and the newest finished ones (with their ratings and
// people), my own helper average and my blocks. Explanations load a page at a
// time (explanationPages.js), other people when a screen shows them
// (people.js), helpers per subject (find_helpers).
// Throws the first database error.
export async function fetchCoreData() {
  const { data: sessionData } = await supabase.auth.getSession()
  const meId = sessionData.session?.user?.id ?? null
  const [requests, mySummary, blocksRes] = await Promise.all([
    fetchRecentRequests(),
    meId ? fetchMyRatingSummary(meId) : null,
    // RLS: only my own blocks.
    supabase.from('blocks').select(BLOCK_COLUMNS).order('created_at', { ascending: false }),
  ])
  if (blocksRes.error) throw blocksRes.error

  return {
    helpRequests: requests.helpRequests,
    finishedRequests: requests.finished,
    helpRatings: requests.ratings,
    myRatingSummary: mySummary,
    blocks: (blocksRes.data ?? []).map(mapBlock),
    people: [...requests.people, ...embeddedPeople(blocksRes.data, ['blocked'])],
  }
}
