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
    } catch (err) {
      setFormError(friendlyError(err))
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

  function handleRemove() {
    run(async () => {
      await removeMyAvatar(profile.id)
      return null
    }, 'Your picture is removed.')
  }

  return (
    <div className="avatar-editor">
      <Avatar person={profile} size="lg" />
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
          type="button"
          className="text-btn"
          onClick={() => inputRef.current?.click()}
          disabled={busy}
        >
          {busy ? 'Saving…' : profile.avatarUrl ? 'Change photo' : 'Add photo'}
        </button>
        {profile.avatarUrl && !busy && (
          <button type="button" className="text-btn" onClick={handleRemove}>
            Remove
          </button>
        )}
      </div>
      {formError && (
        <p className="form-error avatar-error" role="alert">
          {formError}
        </p>
      )}
    </div>
  )
}
