import { useRef, useState } from 'react'
import { useAuth } from '../hooks/useAuth.js'
import { useAppData } from '../hooks/useAppData.js'
import { AVATAR_TYPES, removeMyAvatar, uploadMyAvatar } from '../lib/avatars.js'
import { friendlyError } from '../lib/helpers.js'
import Avatar from './Avatar.jsx'

// My picture on the Profile page, with Change and Remove.
export default function AvatarEditor() {
  const { profile, refreshProfile } = useAuth()
  const { setUserAvatar, showToast } = useAppData()
  const inputRef = useRef(null)
  const addButtonRef = useRef(null)
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState('')

  async function run(action, doneText) {
    if (busy) return
    setBusy(true)
    setFormError('')
    try {
      const avatarUrl = await action()
      setUserAvatar(profile.id, avatarUrl)
      await refreshProfile()
      showToast(doneText)
      return true
    } catch (err) {
      setFormError(friendlyError(err))
      return false
    } finally {
      setBusy(false)
    }
  }

  function handleFile(event) {
    const file = event.target.files?.[0]
    // Lets the same file be picked again after an error.
    event.target.value = ''
    if (!file) return
    run(() => uploadMyAvatar(profile.id, file), 'Your picture is saved.')
  }

  async function handleRemove() {
    const removed = await run(async () => {
      await removeMyAvatar(profile.id)
      return null
    }, 'Your picture is removed.')
    // The Remove button is gone now; keep keyboard/VoiceOver focus nearby.
    if (removed) addButtonRef.current?.focus()
  }

  return (
    <div className="avatar-editor">
      {/* The picture itself opens the photo picker too (user test v2, 7 Dec). */}
      <button
        type="button"
        className="avatar-pick"
        onClick={() => inputRef.current?.click()}
        disabled={busy}
        aria-label={profile.avatarUrl ? 'Change photo' : 'Add photo'}
      >
        <Avatar person={profile} size="lg" />
        <span className="avatar-pick-badge" aria-hidden="true">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
            <circle cx="12" cy="13" r="3.5" />
          </svg>
        </span>
      </button>
      <div className="avatar-actions">
        <input
          ref={inputRef}
          type="file"
          accept={AVATAR_TYPES.join(',')}
          className="visually-hidden"
          tabIndex={-1}
          aria-hidden="true"
          onChange={handleFile}
          disabled={busy}
        />
        <button
          ref={addButtonRef}
          type="button"
          className="photo-btn"
          onClick={() => inputRef.current?.click()}
          disabled={busy}
        >
          {busy ? 'Saving…' : profile.avatarUrl ? 'Change photo' : 'Add photo'}
        </button>
        {/* Stays while saving (disabled) so focus is not lost mid-action. */}
        {profile.avatarUrl && (
          <button type="button" className="text-btn" onClick={handleRemove} disabled={busy}>
            Remove
          </button>
        )}
      </div>
      <p className="avatar-hint">JPG, PNG or WebP, up to 2 MB</p>
      {formError && (
        <p className="form-error avatar-error" role="alert">
          {formError}
        </p>
      )}
    </div>
  )
}
