import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  AVATAR_RETRY_MS,
  avatarLink,
  renewAvatarLink,
  requestAvatarLink,
  subscribeAvatarLinks,
} from '../lib/avatars.js'
import { initials } from '../lib/helpers.js'

// A broken picture asks for a new link at most once a minute, so an expired
// link recovers but a missing file does not retry in a loop.
const RETRY_GAP_MS = 60 * 1000

// Background/text pairs with at least 4.5:1 contrast for the initials.
const COLORS = [
  ['#e8f0fe', '#1d4fbf'],
  ['#e6f4ea', '#1e6b34'],
  ['#fdecea', '#a12a1c'],
  ['#fff4e0', '#8a4b00'],
  ['#f1e8fd', '#5b2ea6'],
  ['#e0f5f5', '#0f5f63'],
  ['#fce8f3', '#9c1f62'],
  ['#eceff3', '#36404f'],
]

// The same person always gets the same colour.
function colorFor(key) {
  let hash = 0
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return COLORS[hash % COLORS.length]
}

// A person's picture, or their initials in a coloured circle when there is
// none (or it cannot load). Decorative: the name is always shown next to it.
// size: '' (42px), 'lg', 'sm' or 'xs'.
export default function Avatar({ person, name, size = '' }) {
  const label = name || person?.displayName || 'Student'
  const avatarUrl = person?.avatarUrl ?? null
  const src = useSyncExternalStore(subscribeAvatarLinks, () => avatarLink(avatarUrl))
  const [failedSrc, setFailedSrc] = useState(null)
  const lastRetry = useRef(0)

  useEffect(() => {
    requestAvatarLink(avatarUrl)
  }, [avatarUrl])

  // No link (the request failed): ask again once the failure has expired.
  useEffect(() => {
    if (!avatarUrl || src) return undefined
    const timer = window.setTimeout(() => requestAvatarLink(avatarUrl), AVATAR_RETRY_MS)
    return () => window.clearTimeout(timer)
  }, [avatarUrl, src])

  // Links expire after an hour: show initials and get a fresh link.
  function handleError() {
    setFailedSrc(src)
    if (Date.now() - lastRetry.current < RETRY_GAP_MS) return
    lastRetry.current = Date.now()
    renewAvatarLink(avatarUrl, src)
  }

  const className = size ? `avatar ${size}` : 'avatar'
  if (src && src !== failedSrc) {
    return (
      <span className={`${className} has-photo`} aria-hidden="true">
        <img src={src} alt="" loading="lazy" decoding="async" onError={handleError} />
      </span>
    )
  }
  const [background, color] = colorFor(person?.id || label)
  return (
    <span className={className} aria-hidden="true" style={{ background, color }}>
      {initials(label)}
    </span>
  )
}
