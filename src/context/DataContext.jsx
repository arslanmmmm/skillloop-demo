import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../lib/supabaseClient.js'
import { fetchCoreData } from '../lib/coreData.js'
import {
  fetchFinishedRequests,
  fetchRecentRequests,
  fetchRequestsByIds,
  isOpen,
  mergeRatings,
  mergeRequests,
} from '../lib/helpRequests.js'
import { moderateRemoveAvatar } from '../lib/avatars.js'
import {
  embedPerson,
  embeddedPeople,
  fetchMyRatingSummary,
  fetchPeople,
  fetchQuestions,
  fetchReputationRows,
} from '../lib/people.js'
import {
  buildPostStats,
  buildReputationMap,
  friendlyError,
  getReputation,
  mapBlock,
  mapExplanation,
  mapFeedback,
  mapHelpRating,
  mapHelpRequest,
  mapReport,
  mapVote,
} from '../lib/helpers.js'
import {
  fetchExplanationPage,
  fetchExplanationsByIds,
  mergeById,
  newestFirst,
  pageKey,
  prefetchFirstPage,
  takePrefetched,
} from '../lib/explanationPages.js'
import { feedGrade, feedSubject } from '../lib/feedSubject.js'
import { useAuth } from '../hooks/useAuth.js'
import { useShowToast } from '../hooks/useShowToast.js'
import { onTabShown, pollWhileVisible, subscribeWithResync } from '../lib/realtime.js'

import { DataContext } from './contexts.js'

const HELP_REQUESTS_POLL_MS = 20_000
const REPORT_COLUMNS = `*, ${embedPerson('reporter', 'reporter_id')}, ${embedPerson('reported', 'reported_user_id')}`

// Adds or replaces people by id; keeps the same object when nothing is new.
function mergePeople(map, list) {
  const fresh = list.filter((person) => person && map[person.id] !== person)
  if (fresh.length === 0) return map
  return { ...map, ...Object.fromEntries(fresh.map((person) => [person.id, person])) }
}

// Ids in `wanted` that are not in `known` and not being loaded already.
function missingIds(wanted, known, inFlight) {
  return [...new Set(wanted)].filter((id) => id && !(id in known) && !inFlight.has(id))
}

export function DataProvider({ children }) {
  const { profile } = useAuth()
  // Other people by id, loaded only when a screen shows them (bug #54).
  const [people, setPeople] = useState({})
  const peopleInFlight = useRef(new Set())
  // Explanations (with their votes and comments) loaded so far, from every
  // list the student opened. Lists load pages on demand (see explanationPages).
  const [explanations, setExplanations] = useState([])
  // Per list: { cursor, hasMore, error } keyed by pageKey(filters).
  const [explanationPages, setExplanationPages] = useState({})
  const pagesInFlight = useRef(new Set())
  const [votes, setVotes] = useState([])
  const [feedback, setFeedback] = useState([])
  // Old requests may link a question instead of a topic: { [id]: body }.
  const [questionById, setQuestionById] = useState({})
  const questionsInFlight = useRef(new Set())
  // My open requests and the finished ones loaded so far, newest first.
  const [helpRequests, setHelpRequests] = useState([])
  const helpRequestsRef = useRef([])
  // Paging of finished requests: { cursor, hasMore, loadingMore, error }.
  const [finishedRequests, setFinishedRequests] = useState({ cursor: null, hasMore: false, loadingMore: false, error: '' })
  // Ratings of the loaded requests (RLS: I gave or received them), and my own average.
  const [helpRatings, setHelpRatings] = useState([])
  const [myRatingSummary, setMyRatingSummary] = useState(null)
  // Helpful votes per subject, only for people on screen and me. A loaded
  // person without votes gets an empty entry, so they are not asked for again.
  const [reputationByUser, setReputationByUser] = useState({})
  const reputationInFlight = useRef(new Set())
  // Students I blocked (RLS only returns my own blocks).
  const [blocks, setBlocks] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  // Explanations with a vote still being saved; extra clicks are ignored until it finishes.
  const votesInFlight = useRef(new Set())
  // Bumped by loadAll: a people or reputation answer requested before it is
  // dropped, so data from before an admin's role change never comes back.
  const loadGeneration = useRef(0)

  useEffect(() => {
    helpRequestsRef.current = helpRequests
  }, [helpRequests])

  const showToast = useShowToast()

  const rememberPeople = useCallback((list) => {
    setPeople((map) => mergePeople(map, list))
  }, [])

  const applyCoreData = useCallback((data) => {
    setPeople((map) => mergePeople(map, data.people))
    setHelpRequests(data.helpRequests)
    setFinishedRequests({ ...data.finishedRequests, loadingMore: false, error: '' })
    setHelpRatings(data.helpRatings)
    setMyRatingSummary(data.myRatingSummary)
    setBlocks(data.blocks)
    setLoading(false)
  }, [])

  const failCoreData = useCallback((err) => {
    setError(friendlyError(err))
    setLoading(false)
  }, [])

  // Retry after a failed load (the banner's Retry button), and after an admin
  // changes someone's role: people and reputation load again as they show.
  const loadAll = useCallback(async () => {
    setLoading(true)
    setError('')
    loadGeneration.current += 1
    peopleInFlight.current = new Set()
    reputationInFlight.current = new Set()
    setPeople({})
    setReputationByUser({})
    try {
      applyCoreData(await fetchCoreData())
    } catch (err) {
      failCoreData(err)
    }
  }, [applyCoreData, failCoreData])

  // First load. State is only set once the data arrives (loading starts as
  // true), and not at all if the provider unmounted meanwhile.
  useEffect(() => {
    let alive = true
    // Opening the app on the feed: start its first page now, together with the
    // core data and the profile, instead of after them (item 4, 22 Nov).
    const { pathname, search } = window.location
    if (pathname === '/feed' || pathname === '/') {
      const address = new URLSearchParams(search)
      prefetchFirstPage({
        subject: feedSubject(address.get('subject')),
        grade: feedGrade(address.get('grade')),
      })
    }
    fetchCoreData().then(
      (data) => alive && applyCoreData(data),
      (err) => alive && failCoreData(err),
    )
    return () => {
      alive = false
    }
  }, [applyCoreData, failCoreData])

  const mergeExplanationData = useCallback((result) => {
    setPeople((map) => mergePeople(map, result.people ?? []))
    setExplanations((list) => mergeById(list, result.explanations, newestFirst))
    setVotes((list) => mergeById(list, result.votes, () => 0))
    setFeedback((list) =>
      mergeById(list, result.feedback, (a, b) => a.createdAt.localeCompare(b.createdAt)),
    )
  }, [])

  // Loads the next page of one list (the first page when `before` is null).
  const loadExplanationPage = useCallback(
    async (filters, before = null) => {
      const key = pageKey(filters)
      if (pagesInFlight.current.has(key)) return
      pagesInFlight.current.add(key)
      try {
        const early = takePrefetched(filters, before)
        // If the early request failed (e.g. a network blip), try once normally.
        const result = early
          ? await early.catch(() => fetchExplanationPage(filters, before)) // logged where it started
          : await fetchExplanationPage(filters, before)
        mergeExplanationData(result)
        setExplanationPages((pages) => ({
          ...pages,
          [key]: { cursor: result.cursor, hasMore: result.hasMore, error: '' },
        }))
      } catch (err) {
        setExplanationPages((pages) => ({
          ...pages,
          [key]: { cursor: before, hasMore: true, ...pages[key], error: friendlyError(err) },
        }))
      } finally {
        pagesInFlight.current.delete(key)
      }
    },
    [mergeExplanationData],
  )

  // Specific posts, e.g. the ones in teacher reports. Throws on failure.
  const loadExplanationsByIds = useCallback(
    async (ids) => {
      mergeExplanationData(await fetchExplanationsByIds(ids))
    },
    [mergeExplanationData],
  )

  // Forget every loaded page; lists on screen load their first page again.
  const resetExplanations = useCallback(() => {
    setExplanations([])
    setVotes([])
    setFeedback([])
    setExplanationPages({})
  }, [])

  // Live updates for help requests: a new request or an accept/decline shows
  // up without a reload. Realtime applies the same RLS, so each student only
  // receives requests they are part of.
  const meId = profile?.id

  const mergeRequestData = useCallback(
    (result) => {
      rememberPeople(result.people)
      setHelpRequests((list) => mergeRequests(list, result.helpRequests))
      setHelpRatings((list) => mergeRatings(list, result.ratings))
    },
    [rememberPeople],
  )

  // Reloads my open requests and the newest finished ones (after a dropped
  // live connection, a long sleep, or every 20 s). Older finished pages stay.
  // A request that was open here but is in neither answer (finished long
  // after it was sent) is reloaded by id so its status is not stale.
  const resyncHelpRequests = useCallback(async () => {
    try {
      const recent = await fetchRecentRequests()
      const seen = new Set(recent.helpRequests.map((item) => item.id))
      const stale = helpRequestsRef.current
        .filter((item) => isOpen(item) && !seen.has(item.id))
        .map((item) => item.id)
      mergeRequestData(recent)
      if (stale.length > 0) mergeRequestData(await fetchRequestsByIds(stale))
    } catch (loadError) {
      console.error('[SkillLoop] reload help requests', loadError)
    }
  }, [mergeRequestData])

  // "Show more" under past chats. Errors show under the list.
  const loadMoreFinishedRequests = useCallback(async () => {
    const { cursor, loadingMore } = finishedRequests
    if (loadingMore) return
    setFinishedRequests((state) => ({ ...state, loadingMore: true, error: '' }))
    try {
      const page = await fetchFinishedRequests(cursor)
      mergeRequestData(page)
      setFinishedRequests({ cursor: page.cursor, hasMore: page.hasMore, loadingMore: false, error: '' })
    } catch (err) {
      setFinishedRequests((state) => ({ ...state, loadingMore: false, error: friendlyError(err) }))
    }
  }, [finishedRequests, mergeRequestData])

  // One request that is not loaded, e.g. an old chat opened from a link.
  // Returns whether it exists (and I am part of it). Throws on failure.
  const loadHelpRequest = useCallback(
    async (requestId) => {
      const result = await fetchRequestsByIds([requestId])
      mergeRequestData(result)
      return result.helpRequests.length > 0
    },
    [mergeRequestData],
  )

  // Reloads my own average as a helper. Never throws: it is extra
  // information, so a failure is logged, not shown.
  const resyncMyRatingSummary = useCallback(async () => {
    if (!meId) return
    try {
      setMyRatingSummary(await fetchMyRatingSummary(meId))
    } catch (loadError) {
      console.error('[SkillLoop] my rating average', loadError)
    }
  }, [meId])

  // Ratings come with their requests; this reloads both and my average.
  // Never throws: a failure is logged, not shown.
  const resyncRatings = useCallback(async () => {
    await Promise.all([resyncHelpRequests(), resyncMyRatingSummary()])
  }, [resyncHelpRequests, resyncMyRatingSummary])

  useEffect(() => {
    if (!meId) return undefined
    const stopTab = onTabShown(resyncRatings)
    // New requests and accept/decline appear within 20 s even if a live
    // update is lost.
    const stopPoll = pollWhileVisible(resyncHelpRequests, HELP_REQUESTS_POLL_MS)
    return () => {
      stopTab()
      stopPoll()
    }
  }, [meId, resyncHelpRequests, resyncRatings])

  useEffect(() => {
    if (!meId) return undefined
    const channel = supabase
      .channel(`help-requests-${meId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'help_requests' },
        (payload) => {
          if (!payload.new?.id) return
          setHelpRequests((list) => mergeRequests(list, [mapHelpRequest(payload.new)]))
        },
      )
    subscribeWithResync(channel, 'help requests', { resync: resyncHelpRequests })
    return () => {
      supabase.removeChannel(channel)
    }
  }, [meId, resyncHelpRequests])

  // Live ratings: when someone rates my help, show it and refresh the averages.
  useEffect(() => {
    if (!meId) return undefined
    const channel = supabase
      .channel(`help-ratings-${meId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'help_ratings' },
        async (payload) => {
          if (!payload.new?.request_id) return
          const mapped = mapHelpRating(payload.new)
          setHelpRatings((list) =>
            list.some((item) => item.requestId === mapped.requestId) ? list : [...list, mapped],
          )
          if (mapped.helperId === meId) await resyncMyRatingSummary()
        },
      )
    subscribeWithResync(channel, 'help ratings', { resync: resyncRatings })
    return () => {
      supabase.removeChannel(channel)
    }
  }, [meId, resyncRatings, resyncMyRatingSummary])

  // Names and pictures of the people on screen. Most come embedded in the rows
  // that mention them; this loads the rest (e.g. after a live update or a
  // reload). A failure is logged and the name shows as "Student" meanwhile.
  useEffect(() => {
    const ids = [
      ...explanations.map((item) => item.authorId),
      ...feedback.map((item) => item.authorId),
      ...helpRequests.flatMap((item) => [item.requesterId, item.helperId, item.resolvedBy]),
      ...blocks.map((item) => item.blockedId),
    ]
    const inFlight = peopleInFlight.current
    const missing = missingIds(ids, people, inFlight)
    if (missing.length === 0) return
    const generation = loadGeneration.current
    missing.forEach((id) => inFlight.add(id))
    fetchPeople(missing)
      .then((list) => {
        if (generation !== loadGeneration.current) return
        setPeople((map) => ({
          // A deleted account stays null, so it is not asked for again.
          ...Object.fromEntries(missing.map((id) => [id, null])),
          ...mergePeople(map, list),
        }))
      })
      .catch((err) => console.error('[SkillLoop] load people', err))
      .finally(() => missing.forEach((id) => inFlight.delete(id)))
  }, [explanations, feedback, helpRequests, blocks, people])

  // Reputation badges: authors of the loaded posts, and me (Profile).
  useEffect(() => {
    const ids = [meId, ...explanations.map((item) => item.authorId)]
    const inFlight = reputationInFlight.current
    const missing = missingIds(ids, reputationByUser, inFlight)
    if (missing.length === 0) return
    const generation = loadGeneration.current
    missing.forEach((id) => inFlight.add(id))
    fetchReputationRows(missing)
      .then((rows) => {
        if (generation !== loadGeneration.current) return
        const loaded = buildReputationMap(rows)
        setReputationByUser((map) => ({
          ...map,
          ...Object.fromEntries(missing.map((id) => [id, loaded[id] ?? {}])),
        }))
      })
      .catch((err) => console.error('[SkillLoop] load reputation', err))
      .finally(() => missing.forEach((id) => inFlight.delete(id)))
  }, [meId, explanations, reputationByUser])

  // The question text of old requests that link a question instead of a topic.
  useEffect(() => {
    const ids = helpRequests.filter((item) => !item.topic).map((item) => item.questionId)
    const missing = missingIds(ids, questionById, questionsInFlight.current)
    if (missing.length === 0) return
    missing.forEach((id) => questionsInFlight.current.add(id))
    fetchQuestions(missing)
      .then((rows) =>
        setQuestionById((map) => ({
          ...map,
          // A deleted question stays empty, so it is not asked for again.
          ...Object.fromEntries(missing.map((id) => [id, ''])),
          ...Object.fromEntries(rows.map((row) => [row.id, row.body])),
        })),
      )
      .catch((err) => console.error('[SkillLoop] load questions', err))
      .finally(() => missing.forEach((id) => questionsInFlight.current.delete(id)))
  }, [helpRequests, questionById])

  // An edit clears the votes on my post: reload my own reputation.
  const refreshMyReputation = useCallback(async () => {
    if (!meId) return
    const rows = await fetchReputationRows([meId])
    setReputationByUser((map) => ({ ...map, [meId]: buildReputationMap(rows)[meId] ?? {} }))
  }, [meId])

  // A vote changes only the author's reputation in that subject by one, so it
  // is updated here instead of reloading the whole view after every vote.
  const bumpReputation = useCallback((authorId, subject, delta) => {
    setReputationByUser((map) => {
      // Not loaded yet: the load brings the count with this vote in it.
      if (!(authorId in map)) return map
      const current = map[authorId]?.[subject] ?? 0
      return {
        ...map,
        [authorId]: { ...map[authorId], [subject]: Math.max(0, current + delta) },
      }
    })
  }, [])

  const toggleVote = useCallback(
    async (explanationId) => {
      const meId = profile?.id
      if (!meId) return
      const explanation = explanations.find((item) => item.id === explanationId)
      if (explanation?.authorId === meId) {
        showToast('You cannot vote on your own explanation.')
        return
      }
      if (votesInFlight.current.has(explanationId)) return
      votesInFlight.current.add(explanationId)
      const existing = votes.find(
        (item) => item.explanationId === explanationId && item.userId === meId,
      )
      const previous = votes

      if (existing) {
        setVotes(votes.filter((item) => item.id !== existing.id))
      } else {
        setVotes([
          ...votes,
          {
            id: `temp-${explanationId}`,
            explanationId,
            userId: meId,
            createdAt: new Date().toISOString(),
          },
        ])
      }

      try {
        if (existing) {
          const { error: deleteError } = await supabase
            .from('votes')
            .delete()
            .eq('id', existing.id)
          if (deleteError) throw deleteError
        } else {
          const { data, error: insertError } = await supabase
            .from('votes')
            .insert({
              explanation_id: explanationId,
              user_id: meId,
            })
            .select('*')
            .single()
          if (insertError) throw insertError
          setVotes((list) =>
            list.map((item) =>
              item.id === `temp-${explanationId}` ? mapVote(data) : item,
            ),
          )
        }
        if (explanation) bumpReputation(explanation.authorId, explanation.subject, existing ? -1 : 1)
      } catch (err) {
        setVotes(previous)
        showToast(friendlyError(err))
      } finally {
        votesInFlight.current.delete(explanationId)
      }
    },
    [profile?.id, explanations, votes, showToast, bumpReputation],
  )

  // Teachers only; the database rejects anyone else and records who reviewed it.
  const reviewExplanation = useCallback(
    async (explanationId, status, note = null) => {
      const { data, error: updateError } = await supabase
        .from('explanations')
        .update({ review_status: status, teacher_note: status === 'needs_correction' ? note : null })
        .eq('id', explanationId)
        .select('*')
        .single()
      if (updateError) throw updateError
      const mapped = mapExplanation(data)
      setExplanations((list) => list.map((item) => (item.id === explanationId ? mapped : item)))
      return mapped
    },
    [],
  )

  // Report a chat message or an explanation. The database copies the reported
  // text and checks that the student can see it and did not write it.
  const reportContent = useCallback(
    async ({ targetType, targetId, reason, details }) => {
      const { error: insertError } = await supabase.from('reports').insert({
        reporter_id: profile?.id,
        target_type: targetType,
        message_id: targetType === 'message' ? targetId : null,
        explanation_id: targetType === 'explanation' ? targetId : null,
        reason,
        details: details || null,
      })
      if (insertError) throw insertError
      showToast('Thanks for reporting. A teacher will look at it.')
    },
    [profile?.id, showToast],
  )

  // Teachers only (RLS): open reports, newest first, with the people in them.
  const fetchOpenReports = useCallback(async () => {
    const { data, error: loadError } = await supabase
      .from('reports')
      .select(REPORT_COLUMNS)
      .eq('status', 'open')
      .order('created_at', { ascending: false })
    if (loadError) throw loadError
    rememberPeople(embeddedPeople(data, ['reporter', 'reported']))
    return (data ?? []).map(mapReport)
  }, [rememberPeople])

  const setReportStatus = useCallback(async (reportId, status) => {
    const { data, error: updateError } = await supabase
      .from('reports')
      .update({ status })
      .eq('id', reportId)
      .select('*')
      .single()
    if (updateError) throw updateError
    return mapReport(data)
  }, [])

  // The blocked student is not told. Their posts disappear from my feed and
  // neither of us can send the other requests or chat messages.
  const blockUser = useCallback(
    async (userId, name) => {
      const { data, error: insertError } = await supabase
        .from('blocks')
        .insert({ blocker_id: profile?.id, blocked_id: userId })
        .select('*')
        .single()
      if (insertError) throw insertError
      setBlocks((list) => [mapBlock(data), ...list])
      setExplanations((list) => list.filter((item) => item.authorId !== userId))
      showToast(`You blocked ${name}. You can undo this on your Profile.`)
    },
    [profile?.id, showToast],
  )

  const unblockUser = useCallback(
    async (userId, name) => {
      const { error: deleteError } = await supabase
        .from('blocks')
        .delete()
        .eq('blocker_id', profile?.id)
        .eq('blocked_id', userId)
      if (deleteError) throw deleteError
      setBlocks((list) => list.filter((item) => item.blockedId !== userId))
      showToast(`You unblocked ${name}.`)
      // Their posts come back when the lists reload.
      resetExplanations()
    },
    [profile?.id, showToast, resetExplanations],
  )

  // The author fixes their own post. Only title and text are sent: the database
  // keeps the subject and date, resets a teacher "verified" mark and clears the
  // helpful votes (they were for the old text).
  const updateExplanation = useCallback(
    async (explanationId, { title, text }) => {
      const { data, error: updateError } = await supabase
        .from('explanations')
        .update({ title, body: text })
        .eq('id', explanationId)
        .select('*')
        .single()
      if (updateError) throw updateError
      const mapped = mapExplanation(data)
      setExplanations((list) => list.map((item) => (item.id === explanationId ? mapped : item)))
      if (mapped.editedAt) {
        setVotes((list) => list.filter((item) => item.explanationId !== explanationId))
        await refreshMyReputation()
      }
      return mapped
    },
    [refreshMyReputation],
  )

  const addExplanation = useCallback(
    async ({ subject, title, text }) => {
      const meId = profile?.id
      if (!meId) throw new Error('Not signed in')
      const { data, error: insertError } = await supabase
        .from('explanations')
        .insert({
          author_id: meId,
          subject,
          title,
          body: text,
        })
        .select('*')
        .single()
      if (insertError) throw insertError
      const mapped = mapExplanation(data)
      setExplanations((list) => mergeById(list, [mapped], newestFirst))
      // A new post has no votes yet, so reputation does not change: no reload.
      // (Before, a failed reload here reported a saved post as failed, bug #26.)
      return mapped
    },
    [profile?.id],
  )

  const addFeedback = useCallback(
    async ({ explanationId, body, clarityRating, parentId = null }) => {
      const meId = profile?.id
      if (!meId) throw new Error('Not signed in')
      const payload = {
        explanation_id: explanationId,
        author_id: meId,
        parent_id: parentId,
        body,
        clarity_rating: parentId ? null : clarityRating,
      }
      const { data, error: insertError } = await supabase
        .from('feedback')
        .insert(payload)
        .select('*')
        .single()
      if (insertError) throw insertError
      const mapped = mapFeedback(data)
      setFeedback((list) => [...list, mapped])
      return mapped
    },
    [profile?.id],
  )

  // Only the comment's own author can delete it (RLS). Deleting a comment also
  // deletes its replies in the database, so drop them here too.
  const deleteFeedback = useCallback(async (feedbackId) => {
    const { data, error: deleteError } = await supabase
      .from('feedback')
      .delete()
      .eq('id', feedbackId)
      .select('id')
    if (deleteError) throw deleteError
    if (!data?.length) throw new Error('You can only delete your own comments.')
    setFeedback((list) =>
      list.filter((item) => item.id !== feedbackId && item.parentId !== feedbackId),
    )
  }, [])

  const sendHelpRequest = useCallback(
    async ({ helperId, subject, topic, message = null, helperName }) => {
      const meId = profile?.id
      if (!meId) throw new Error('Not signed in')
      const { data, error: insertError } = await supabase
        .from('help_requests')
        .insert({
          requester_id: meId,
          helper_id: helperId,
          subject,
          topic,
          message,
        })
        .select('*')
        .single()
      if (insertError) throw insertError
      const mapped = mapHelpRequest(data)
      // Realtime may have added this row already; keep one copy.
      setHelpRequests((list) => [mapped, ...list.filter((item) => item.id !== mapped.id)])
      showToast(`Request sent to ${helperName}. They can accept or decline.`)
      return mapped
    },
    [profile?.id, showToast],
  )

  const respondToHelpRequest = useCallback(
    async (requestId, status) => {
      const { data, error: updateError } = await supabase
        .from('help_requests')
        .update({ status })
        .eq('id', requestId)
        .select('*')
        .single()
      if (updateError) throw updateError
      const mapped = mapHelpRequest(data)
      setHelpRequests((list) => list.map((item) => (item.id === requestId ? mapped : item)))
      showToast(
        {
          accepted: 'You accepted this request.',
          declined: 'You declined this request.',
          resolved: 'Marked as resolved. The chat is now read-only.',
        }[status],
      )
      return mapped
    },
    [showToast],
  )

  // The database fills in the helper and checks the request is resolved and
  // that only the student who asked can rate it.
  const addHelpRating = useCallback(
    async ({ requestId, helperId, rating, comment }) => {
      const meId = profile?.id
      if (!meId) throw new Error('Not signed in')
      const { data, error: insertError } = await supabase
        .from('help_ratings')
        .insert({ request_id: requestId, rater_id: meId, helper_id: helperId, rating, comment })
        .select('*')
        .single()
      if (insertError) throw insertError
      const mapped = mapHelpRating(data)
      setHelpRatings((list) => [...list, mapped])
      // Helper cards on the Help page load the new average when it opens.
      showToast('Thanks! Your rating was saved.')
      return mapped
    },
    [profile?.id, showToast],
  )

  // After someone's picture changes, show it everywhere without a reload.
  const setUserAvatar = useCallback((userId, avatarUrl) => {
    setPeople((map) => (map[userId] ? { ...map, [userId]: { ...map[userId], avatarUrl } } : map))
  }, [])

  // Teachers (students' pictures) and admins: back to initials. The database
  // refuses anyone else.
  const removeAvatarAsModerator = useCallback(
    async (userId, name) => {
      await moderateRemoveAvatar(userId)
      setUserAvatar(userId, null)
      showToast(`Removed ${name}'s picture. Their initials show instead.`)
    },
    [setUserAvatar, showToast],
  )

  const postStats = useMemo(() => buildPostStats(votes, feedback), [votes, feedback])

  const blockedIds = useMemo(() => new Set(blocks.map((item) => item.blockedId)), [blocks])

  const value = useMemo(
    () => ({
      explanations,
      votes,
      feedback,
      questionById,
      helpRequests,
      loading,
      error,
      userById: people,
      rememberPeople,
      showToast,
      loadAll,
      toggleVote,
      addExplanation,
      updateExplanation,
      reviewExplanation,
      addFeedback,
      deleteFeedback,
      sendHelpRequest,
      respondToHelpRequest,
      addHelpRating,
      helpRatings,
      finishedRequests,
      loadMoreFinishedRequests,
      loadHelpRequest,
      myRatingSummary,
      blocks,
      blockedIds,
      reportContent,
      fetchOpenReports,
      setReportStatus,
      blockUser,
      unblockUser,
      explanationPages,
      loadExplanationPage,
      loadExplanationsByIds,
      setUserAvatar,
      removeAvatarAsModerator,
      postStats,
      // null until that person's votes are loaded (the badge waits for it).
      reputation: (userId, subject) =>
        userId in reputationByUser ? getReputation(reputationByUser, userId, subject) : null,
    }),
    [
      explanations,
      votes,
      feedback,
      questionById,
      helpRequests,
      loading,
      error,
      people,
      rememberPeople,
      reputationByUser,
      showToast,
      loadAll,
      toggleVote,
      addExplanation,
      updateExplanation,
      reviewExplanation,
      addFeedback,
      deleteFeedback,
      sendHelpRequest,
      respondToHelpRequest,
      addHelpRating,
      helpRatings,
      finishedRequests,
      loadMoreFinishedRequests,
      loadHelpRequest,
      myRatingSummary,
      blocks,
      blockedIds,
      reportContent,
      fetchOpenReports,
      setReportStatus,
      blockUser,
      unblockUser,
      explanationPages,
      loadExplanationPage,
      loadExplanationsByIds,
      setUserAvatar,
      removeAvatarAsModerator,
      postStats,
    ],
  )

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>
}
