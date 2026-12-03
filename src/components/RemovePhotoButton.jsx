import { useRef, useState } from 'react'
import { useAuth } from '../hooks/useAuth.js'
import { useAppData } from '../hooks/useAppData.js'
import { friendlyError } from '../lib/helpers.js'

// Teachers can remove a student's picture and admins anyone's (e.g. after a
// report). Shown only to them and only when there is a picture; the database
// checks the same rule (can_moderate_avatar).
export default function RemovePhotoButton({ person }) {
  const { profile } = useAuth()
  const { removeAvatarAsModerator, showToast } = useAppData()
  const [busy, setBusy] = useState(false)
  const running = useRef(false)

  const allowed =
    person?.avatarUrl &&
    person.id !== profile?.id &&
    (profile?.isAdmin || (profile?.role === 'teacher' && person.role !== 'teacher'))
  if (!allowed) return null

  async function handleClick() {
    if (running.current) return
    running.current = true
    setBusy(true)
    try {
      await removeAvatarAsModerator(person.id, person.displayName)
    } catch (err) {
      showToast(friendlyError(err))
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return (
    <button type="button" className="react" disabled={busy} onClick={handleClick}>
      {busy ? 'Removing…' : 'Remove photo'}
    </button>
  )
}
