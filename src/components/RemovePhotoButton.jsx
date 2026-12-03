import { useRef, useState } from 'react'
import { useAuth } from '../hooks/useAuth.js'
import { useAppData } from '../hooks/useAppData.js'
import { friendlyError } from '../lib/helpers.js'

// Admins can remove someone's picture (e.g. after a report). Shown only to
// admins and only when there is a picture.
export default function RemovePhotoButton({ person }) {
  const { profile } = useAuth()
  const { removeAvatarAsModerator } = useAppData()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const running = useRef(false)
  const buttonRef = useRef(null)

  // Only admins remove someone else's photo (owner's decision, 3 Dec);
  // the database checks the same rule (can_moderate_avatar, migration 016).
  const allowed = person?.avatarUrl && person.id !== profile?.id && profile?.isAdmin
  if (!allowed) return null

  async function handleClick() {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    // This button disappears once the photo is gone: move focus to its card
    // first, so keyboard and VoiceOver users are not dropped to the page top.
    const card = buttonRef.current?.closest('article, .card')
    try {
      await removeAvatarAsModerator(person.id, person.displayName)
      if (card) {
        card.tabIndex = -1
        card.focus({ preventScroll: true })
      }
    } catch (err) {
      setError(friendlyError(err))
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return (
    <>
      <button ref={buttonRef} type="button" className="safety-btn" disabled={busy} onClick={handleClick}>
        {busy ? 'Removing…' : 'Remove photo'}
      </button>
      {error && (
        <p className="form-error remove-photo-error" role="alert">
          {error}
        </p>
      )}
    </>
  )
}
