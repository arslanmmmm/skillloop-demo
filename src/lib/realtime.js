// Supabase Realtime drops connections (a phone sleeping, a network change)
// and reconnects on its own, but anything sent meanwhile is never delivered.
// So: log when a channel fails, and reload the data each time it reconnects,
// and tell the page whether live updates are working (silent-failure review,
// 3 Dec).
export function subscribeWithResync(channel, label, { resync, onLiveChange } = {}) {
  let connectedBefore = false
  return channel.subscribe((status, err) => {
    if (status === 'SUBSCRIBED') {
      if (connectedBefore) resync?.()
      connectedBefore = true
      onLiveChange?.(true)
      return
    }
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
      console.error(`[SkillLoop] live updates stopped (${label}): ${status}`, err ?? '')
      onLiveChange?.(false)
    }
  })
}

// Calls `onShow` when the student comes back to the tab (e.g. unlocks the
// phone), so a long sleep never leaves stale data on screen. Returns cleanup.
export function onTabShown(onShow) {
  const handler = () => {
    if (document.visibilityState === 'visible') onShow()
  }
  document.addEventListener('visibilitychange', handler)
  return () => document.removeEventListener('visibilitychange', handler)
}

// Safety net under live updates: while the tab is visible, call `check` every
// `ms`. If Realtime events ever stop arriving without an error (seen in the
// iPhone test, 3 Dec), changes still show up within that time.
export function pollWhileVisible(check, ms) {
  const timer = window.setInterval(() => {
    if (document.visibilityState === 'visible') check()
  }, ms)
  return () => window.clearInterval(timer)
}
