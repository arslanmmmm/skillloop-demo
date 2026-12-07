import { Fragment, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.js'
import { useAppData } from '../hooks/useAppData.js'
import { supabase } from '../lib/supabaseClient.js'
import { formatTimeAgo, friendlyError, mapMessage, roleLabel } from '../lib/helpers.js'
import { onTabShown, pollWhileVisible, subscribeWithResync } from '../lib/realtime.js'
import BlockConfirm from '../components/BlockConfirm.jsx'
import ReportForm from '../components/ReportForm.jsx'
import Avatar from '../components/Avatar.jsx'

// On phones the chat fills exactly the part of the screen above the keyboard
// (CSS uses --chat-top/--chat-height on .chat, see App.css). iOS shrinks the
// "visual viewport" when the keyboard opens; following it keeps the message
// box right above the keyboard instead of hidden behind it (pilot test, 22 Nov).
function followVisualViewport() {
  const root = document.documentElement
  const viewport = window.visualViewport
  root.classList.add('chat-open')
  if (!viewport) return () => root.classList.remove('chat-open')
  const update = () => {
    root.style.setProperty('--chat-top', `${viewport.offsetTop}px`)
    root.style.setProperty('--chat-height', `${viewport.height}px`)
  }
  update()
  viewport.addEventListener('resize', update)
  viewport.addEventListener('scroll', update)
  return () => {
    viewport.removeEventListener('resize', update)
    viewport.removeEventListener('scroll', update)
    root.classList.remove('chat-open')
    root.style.removeProperty('--chat-top')
    root.style.removeProperty('--chat-height')
  }
}

// Screen readers start at the other person's name when a chat opens, instead
// of wherever the previous page left focus. No scrolling, no keyboard.
function focusOnOpen(heading) {
  heading?.focus({ preventScroll: true })
}

// Near the bottom = the newest messages are on screen.
const NEAR_BOTTOM_PX = 250

// The element that scrolls the messages: the chat's own scroll area on phones,
// the page on wider screens.
function scrollerFor(area) {
  if (area && area.scrollHeight > area.clientHeight + 1 && getComputedStyle(area).overflowY !== 'visible') {
    return area
  }
  return null
}

function distanceFromBottom(area) {
  const scroller = scrollerFor(area)
  if (scroller) return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
  const page = document.documentElement
  return page.scrollHeight - (window.scrollY + window.innerHeight)
}

function scrollToNewest(area) {
  const scroller = scrollerFor(area)
  if (scroller) scroller.scrollTop = scroller.scrollHeight
  else window.scrollTo({ top: document.documentElement.scrollHeight })
}

const CHAT_POLL_MS = 10_000
const MESSAGE_MAX = 1000
const COMMENT_MAX = 300
const HELP_WORDS = ['', 'Not helpful', 'A little helpful', 'Helpful', 'Very helpful', 'Extremely helpful']

export default function ChatPage() {
  const { requestId } = useParams()
  const { profile } = useAuth()
  const { helpRequests, userById, loading, helpRatings, blockedIds, loadHelpRequest } =
    useAppData()
  const request = helpRequests.find((item) => item.id === requestId)
  // '' | 'report' (pick a message to report) | 'block' (confirm blocking)
  const [panel, setPanel] = useState('')
  // Old finished chats are not loaded at start (only the newest are), so one
  // opened from a link is loaded by id. { id, state: 'missing' | 'error', message }
  const [lookup, setLookup] = useState({ id: '', state: '', message: '' })
  const [lookupKey, setLookupKey] = useState(0)

  useEffect(() => followVisualViewport(), [])

  const needsLookup = !loading && !request
  useEffect(() => {
    if (!needsLookup) return undefined
    let alive = true
    loadHelpRequest(requestId).then(
      (found) => alive && !found && setLookup({ id: requestId, state: 'missing', message: '' }),
      (err) => alive && setLookup({ id: requestId, state: 'error', message: friendlyError(err) }),
    )
    return () => {
      alive = false
    }
  }, [needsLookup, requestId, loadHelpRequest, lookupKey])
  const lookupDone = lookup.id === requestId ? lookup.state : ''

  // Same full-screen layout as a chat (the page is locked on phones), with Back.
  if (loading || !request) {
    return (
      <section className="chat">
        <div className="chat-top">
          <BackLink />
        </div>
        <div className="chat-scroll">
          {lookupDone === 'missing' ? (
            <p className="empty">This chat does not exist, or you are not part of it.</p>
          ) : lookupDone === 'error' ? (
            <div className="empty">
              <p>{lookup.message}</p>
              <button
                type="button"
                className="react"
                onClick={() => {
                  setLookup({ id: '', state: '', message: '' })
                  setLookupKey((n) => n + 1)
                }}
              >
                Try again
              </button>
            </div>
          ) : (
            <p className="hint">Loading chat…</p>
          )}
        </div>
      </section>
    )
  }

  const isHelper = request.helperId === profile.id
  const other = userById[isHelper ? request.requesterId : request.helperId]
  const otherName = other?.displayName || 'Student'
  const otherId = isHelper ? request.requesterId : request.helperId
  const blocked = blockedIds.has(otherId)
  const hasChat = request.status === 'accepted' || request.status === 'resolved'

  // Shown above the messages, inside the part that scrolls.
  const notices = (
    <>
      {blocked && (
        <p className="blocked-note" role="note">
          You blocked {otherName}, so no new messages can be sent here.{' '}
          <Link to="/profile">Unblock on your Profile</Link>
        </p>
      )}
      {request.status === 'accepted' && <ResolveControl request={request} />}
      {request.status === 'resolved' && (
        <ResolvedPanel
          request={request}
          isHelper={isHelper}
          otherName={otherName}
          resolvedByName={
            request.resolvedBy === profile.id ? 'You' : userById[request.resolvedBy]?.displayName
          }
          rating={helpRatings.find((item) => item.requestId === request.id)}
        />
      )}
    </>
  )

  return (
    <section className="chat" aria-label={`Chat with ${otherName}`}>
      <div className="chat-top">
        <BackLink />
        <div className="card chat-head">
          <Avatar person={other} name={otherName} size="sm" />
          <div className="chat-who">
            <h2 className="chat-name" ref={focusOnOpen} tabIndex={-1}>
              {otherName}
            </h2>
            <p className="meta">
              {roleLabel(other)} · {isHelper ? 'asked you for help' : 'is helping you'}
            </p>
          </div>
          <p className="chat-topic">
            <span className="badge">{request.subject}</span> {request.topic || 'No topic'}
          </p>
          <div className="chat-tools">
            {hasChat && (
              <button
                type="button"
                className="safety-btn"
                aria-expanded={panel === 'report'}
                aria-label="Report a message"
                onClick={() => setPanel(panel === 'report' ? '' : 'report')}
              >
                Report
              </button>
            )}
            {/* Teachers end a chat by resolving it; they do not block students. */}
            {!blocked && profile.role !== 'teacher' && (
              <button
                type="button"
                className="safety-btn"
                aria-expanded={panel === 'block'}
                onClick={() => setPanel(panel === 'block' ? '' : 'block')}
              >
                Block
              </button>
            )}
          </div>
          {panel === 'block' && !blocked && (
            <BlockConfirm user={other ?? { id: otherId, displayName: otherName }} onClose={() => setPanel('')} />
          )}
        </div>
      </div>

      {hasChat ? (
        // Keyed by request so its messages and draft reset when the chat changes.
        <ChatThread
          key={request.id}
          request={request}
          meId={profile.id}
          userById={userById}
          readOnly={request.status === 'resolved' || blocked}
          // A finished chat the student still has to rate opens at the top,
          // where the rating form is.
          startAtTop={
            request.status === 'resolved' &&
            !isHelper &&
            !helpRatings.some((item) => item.requestId === request.id)
          }
          reportMode={panel === 'report'}
          onReportDone={() => setPanel('')}
        >
          {notices}
        </ChatThread>
      ) : (
        <div className="chat-scroll">
          {notices}
          <p className="empty">
            {request.status === 'pending'
              ? isHelper
                ? 'Accept this request on the Help page to start chatting.'
                : `The chat opens when ${otherName} accepts your request.`
              : 'This request was declined, so there is no chat.'}
          </p>
        </div>
      )}
    </section>
  )
}

// Either student can close the chat once the question is answered.
function ResolveControl({ request }) {
  const { respondToHelpRequest } = useAppData()
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  // Shown inside the bar: a toast is easy to miss (bug #25).
  const [resolveError, setResolveError] = useState('')
  const saving = useRef(false)

  async function resolve() {
    if (saving.current) return
    saving.current = true
    setBusy(true)
    setResolveError('')
    try {
      await respondToHelpRequest(request.id, 'resolved')
    } catch (err) {
      setResolveError(friendlyError(err))
      setBusy(false)
    } finally {
      saving.current = false
    }
  }

  if (!asking) {
    return (
      <div className="resolve-bar">
        <span className="muted">Question answered?</span>
        <button type="button" className="react" onClick={() => setAsking(true)}>
          Mark as resolved
        </button>
      </div>
    )
  }

  return (
    <div className="resolve-bar confirm" role="alert">
      <span>Mark as resolved? The chat will become read-only for both of you.</span>
      {resolveError && <p className="form-error resolve-error">{resolveError}</p>}
      <button
        type="button"
        className="text-btn cancel"
        onClick={() => {
          setAsking(false)
          setResolveError('')
        }}
        disabled={busy}
      >
        Cancel
      </button>
      <button type="button" className="primary" onClick={resolve} disabled={busy}>
        {busy ? 'Saving…' : 'Yes, resolve'}
      </button>
    </div>
  )
}

function ResolvedPanel({ request, isHelper, otherName, resolvedByName, rating }) {
  return (
    <div className="card resolved-panel">
      <p className="resolved-title">
        <span className="status-pill status-resolved">Resolved</span>
        <span className="muted">
          {resolvedByName ? `${resolvedByName} marked this as resolved` : 'Marked as resolved'}
          {request.resolvedAt ? ` · ${formatTimeAgo(request.resolvedAt)}` : ''}. The chat is read-only.
        </span>
      </p>
      {rating ? (
        <p className="rating-result">
          <Stars value={rating.rating} />
          <span>
            {isHelper ? `${otherName} rated your help` : 'You rated this help'}:{' '}
            <strong>{HELP_WORDS[rating.rating]}</strong>
          </span>
          {rating.comment && <q className="rating-comment">{rating.comment}</q>}
        </p>
      ) : isHelper ? (
        <p className="muted">{otherName} can now rate how helpful you were.</p>
      ) : (
        <RateHelpForm request={request} helperName={otherName} />
      )}
    </div>
  )
}

function RateHelpForm({ request, helperName }) {
  const { addHelpRating } = useAppData()
  const [formError, setFormError] = useState('')
  // No default: a pre-selected rating nudges students toward that score.
  const [rating, setRating] = useState(null)
  const [hover, setHover] = useState(null)
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const saving = useRef(false)
  const shown = hover ?? rating

  async function submit(event) {
    event.preventDefault()
    if (!rating || saving.current) return
    saving.current = true
    setBusy(true)
    setFormError('')
    try {
      await addHelpRating({
        requestId: request.id,
        helperId: request.helperId,
        rating,
        comment: comment.trim() || null,
      })
    } catch (err) {
      setFormError(friendlyError(err))
      setBusy(false)
    } finally {
      saving.current = false
    }
  }

  return (
    <form className="rate-help form" onSubmit={submit}>
      <p className="rate-label">How helpful was {helperName}?</p>
      <div className="rate-row">
        <div
          className="star-picker"
          role="radiogroup"
          aria-label="Help rating"
          onMouseLeave={() => setHover(null)}
        >
          {[1, 2, 3, 4, 5].map((value) => (
            <label
              key={value}
              className={shown && value <= shown ? 'star-pick on' : 'star-pick'}
              onMouseEnter={() => setHover(value)}
              title={HELP_WORDS[value]}
            >
              <input
                type="radio"
                name={`help-${request.id}`}
                value={value}
                checked={rating === value}
                onChange={() => setRating(value)}
              />
              ★
            </label>
          ))}
        </div>
        <span className="rate-word">{shown ? HELP_WORDS[shown] : 'Tap a star'}</span>
      </div>
      <label>
        Comment (optional)
        <textarea
          rows={2}
          maxLength={COMMENT_MAX}
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          placeholder="What helped most?"
        />
      </label>
      {formError && (
        <p className="form-error" role="alert">
          {formError}
        </p>
      )}
      <button type="submit" className="primary" disabled={busy || !rating}>
        {busy ? 'Saving…' : rating ? 'Send rating' : 'Pick a rating'}
      </button>
    </form>
  )
}

function Stars({ value }) {
  return (
    <span className="stars" aria-label={`${value} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <span key={n} className={n <= value ? 'star on' : 'star'} aria-hidden="true">
          ★
        </span>
      ))}
    </span>
  )
}

function BackLink() {
  return (
    <Link to="/matches?tab=requests" className="back-link">
      <span aria-hidden="true">←</span> Back to Help
    </Link>
  )
}

function ChatThread({
  request,
  meId,
  userById,
  readOnly,
  startAtTop = false,
  reportMode,
  onReportDone,
  children,
}) {
  const [messages, setMessages] = useState([])
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [draft, setDraft] = useState('')
  const [sendError, setSendError] = useState('')
  // Bumped by "Try again" to reload the messages.
  const [loadAttempt, setLoadAttempt] = useState(0)
  // False while the live connection is down (it reconnects by itself).
  const [live, setLive] = useState(true)
  // Only the first scroll uses it; rating afterwards must not move the chat.
  const startAtTopOnOpen = useRef(startAtTop)
  // Mirrors `draft` so two taps in the same instant cannot send the same text twice.
  const draftRef = useRef('')
  const inputRef = useRef(null)
  // The scrolling middle part on phones (header and message box stay put).
  const scrollRef = useRef(null)
  const tempCount = useRef(0)
  const firstScroll = useRef(true)
  // The message whose report form is open (only in report mode).
  const [reportingId, setReportingId] = useState('')
  const canReportAny = messages.some((item) => item.senderId !== meId && !item.pending)

  function changeDraft(value) {
    draftRef.current = value
    setDraft(value)
  }

  // Adds messages from the first load, our own sends and Realtime, without duplicates.
  function addMessages(rows) {
    setMessages((list) => {
      const byId = new Map(list.map((item) => [item.id, item]))
      for (const row of rows) byId.set(row.id, row)
      return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    })
  }

  useEffect(() => {
    let alive = true
    // Also runs after a reconnect or when the student comes back to the app,
    // so messages sent while the phone slept are not missed.
    async function load() {
      try {
        const { data, error } = await supabase
          .from('messages')
          .select('*')
          .eq('request_id', request.id)
          .order('created_at', { ascending: true })
        if (error) throw error
        if (!alive) return
        setLoadError('')
        addMessages((data ?? []).map(mapMessage))
      } catch (err) {
        if (alive) setLoadError(friendlyError(err))
      } finally {
        if (alive) setLoaded(true)
      }
    }
    load()

    // New messages from the other student arrive live; RLS still applies.
    const channel = supabase
      .channel(`chat-${request.id}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `request_id=eq.${request.id}`,
        },
        (payload) => {
          if (payload.new?.id) addMessages([mapMessage(payload.new)])
        },
      )
    subscribeWithResync(channel, 'chat', {
      resync: load,
      onLiveChange: (isLive) => alive && setLive(isLive),
    })
    const stopWatchingTab = onTabShown(load)
    // New messages appear within 10 s even if a live update is lost.
    const stopPolling = pollWhileVisible(load, CHAT_POLL_MS)

    return () => {
      alive = false
      stopWatchingTab()
      stopPolling()
      supabase.removeChannel(channel)
    }
  }, [request.id, loadAttempt])

  function retryLoad() {
    setLoaded(false)
    setLoadError('')
    setLoadAttempt((count) => count + 1)
  }

  // Show the newest message: always on first load and after sending, but only
  // when the student is already near the bottom for incoming messages, so the
  // chat does not jump while they read older ones.
  useEffect(() => {
    if (!loaded) return
    const mineLast = messages.at(-1)?.senderId === meId
    if (firstScroll.current) {
      firstScroll.current = false
      if (!startAtTopOnOpen.current) scrollToNewest(scrollRef.current)
      return
    }
    if (mineLast || distanceFromBottom(scrollRef.current) < NEAR_BOTTOM_PX) {
      scrollToNewest(scrollRef.current)
    }
  }, [loaded, messages, meId])

  // When the keyboard opens (or closes) the chat gets shorter (or taller):
  // keep the newest messages in view if they were in view before.
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return undefined
    let wasNearBottom = true
    const before = () => {
      wasNearBottom = distanceFromBottom(scrollRef.current) < NEAR_BOTTOM_PX
    }
    // Runs a frame later, after the chat has been resized for the keyboard.
    // Only the message box pulls the newest messages into view; any other
    // field (rating comment, report note) is just kept visible itself.
    const after = () => {
      window.requestAnimationFrame(() => {
        const focused = document.activeElement
        if (focused === inputRef.current) {
          if (wasNearBottom) scrollToNewest(scrollRef.current)
        } else if (focused?.matches?.('input, textarea') && scrollRef.current?.contains(focused)) {
          focused.scrollIntoView({ block: 'nearest' })
        }
      })
    }
    const area = scrollRef.current
    area?.addEventListener('scroll', before, { passive: true })
    viewport.addEventListener('resize', after)
    return () => {
      area?.removeEventListener('scroll', before)
      viewport.removeEventListener('resize', after)
    }
  }, [])

  // Works like a messaging app: the box empties at once, the message shows
  // straight away (faded until saved), and the keyboard stays open so the next
  // message can be typed and sent without waiting.
  async function send(event) {
    event?.preventDefault()
    // Refocus inside the tap itself; iPhone only keeps the keyboard open then.
    inputRef.current?.focus()
    const body = draftRef.current.trim()
    if (!body) return
    changeDraft('')
    setSendError('')
    tempCount.current += 1
    const tempId = `sending-${tempCount.current}`
    addMessages([
      { id: tempId, requestId: request.id, senderId: meId, body, createdAt: new Date().toISOString(), pending: true },
    ])
    try {
      const { data, error } = await supabase
        .from('messages')
        .insert({ request_id: request.id, sender_id: meId, body })
        .select('*')
        .single()
      if (error) throw error
      setMessages((list) => list.filter((item) => item.id !== tempId))
      addMessages([mapMessage(data)])
    } catch (err) {
      setMessages((list) => list.filter((item) => item.id !== tempId))
      setSendError(friendlyError(err))
      // Give the text back, unless the student already started a new message.
      if (!draftRef.current) changeDraft(body)
    }
  }

  // Enter sends, Shift+Enter starts a new line (not while typing with an IME).
  function onKeyDown(event) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      send()
    }
  }

  return (
    <>
      <div className="chat-scroll" ref={scrollRef}>
      {children}
      <p className="chat-safety">
        Keep the chat about schoolwork. Never share your phone number, address or passwords.
      </p>
      {reportMode && (
        <div className="report-banner" role="status">
          <span>
            {canReportAny
              ? 'Tap “Report” under the message you want to report.'
              : 'There are no messages from the other student to report.'}
          </span>
          <button type="button" className="text-btn cancel" onClick={onReportDone}>
            Done
          </button>
        </div>
      )}
      <div className="chat-log" role="log" aria-live="polite" aria-relevant="additions" aria-label="Messages">
        {!loaded ? (
          <p className="muted">Loading messages…</p>
        ) : loadError && messages.length === 0 ? (
          <div className="chat-load-error" role="alert">
            <p className="form-error">Could not load the messages. {loadError}</p>
            <button type="button" className="react" onClick={retryLoad}>
              Try again
            </button>
          </div>
        ) : messages.length === 0 ? (
          <p className="muted chat-empty">
            {readOnly
              ? 'No messages were sent in this chat.'
              : 'No messages yet. Say hi and explain where you are stuck.'}
          </p>
        ) : (
          messages.map((item) => {
            const mine = item.senderId === meId
            return (
              <Fragment key={item.id}>
                <div className={`msg${mine ? ' mine' : ''}${item.pending ? ' pending' : ''}`}>
                  {!mine && (
                    <span className="msg-name">{userById[item.senderId]?.displayName || 'Student'}</span>
                  )}
                  {/* Plain text on purpose: links are shown, never clickable. */}
                  <p className="msg-text">{item.body}</p>
                  <span className="msg-time" aria-hidden={item.pending ? 'true' : undefined}>
                    {item.pending ? 'Sending…' : formatTimeAgo(item.createdAt)}
                  </span>
                  {reportMode && !mine && reportingId !== item.id && (
                    <button type="button" className="react msg-report" onClick={() => setReportingId(item.id)}>
                      Report
                    </button>
                  )}
                </div>
                {reportMode && reportingId === item.id && (
                  <ReportForm
                    targetType="message"
                    targetId={item.id}
                    what="message"
                    onClose={() => {
                      setReportingId('')
                      onReportDone()
                    }}
                  />
                )}
              </Fragment>
            )
          })
        )}
      </div>
      </div>
      {readOnly ? null : (
        <form className="chat-composer" onSubmit={send}>
          <textarea
            ref={inputRef}
            rows={2}
            maxLength={MESSAGE_MAX}
            value={draft}
            onChange={(event) => {
              changeDraft(event.target.value)
              if (sendError) setSendError('')
            }}
            onKeyDown={onKeyDown}
            placeholder="Write a message…"
            aria-label="Message"
            // No password/card/address suggestions bar above the keyboard.
            autoComplete="off"
            enterKeyHint="send"
          />
          {/* preventDefault on press keeps focus (and the keyboard) in the text box. */}
          <button
            type="submit"
            className="primary"
            disabled={!draft.trim()}
            onMouseDown={(event) => event.preventDefault()}
          >
            Send
          </button>
          {!live && !sendError && (
            <p className="muted chat-note" role="status">
              Reconnecting… new messages will appear when the connection is back.
            </p>
          )}
          {(sendError || draft.length > MESSAGE_MAX - 100) && (
            <p className={sendError ? 'form-error chat-note' : 'muted chat-note'}>
              {sendError || `${draft.length}/${MESSAGE_MAX}`}
            </p>
          )}
        </form>
      )}
    </>
  )
}
