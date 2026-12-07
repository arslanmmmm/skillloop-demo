import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.js'
import { roleLabel } from '../lib/helpers.js'
import Avatar from './Avatar.jsx'

export default function ProfileMenu() {
  const { profile, signOut } = useAuth()
  const [open, setOpen] = useState(false)
  const wrapRef = useRef(null)
  const navigate = useNavigate()
  const label = profile?.displayName || 'You'

  useEffect(() => {
    function onDocClick(event) {
      if (!wrapRef.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('mousedown', onDocClick)
    return () => document.removeEventListener('mousedown', onDocClick)
  }, [])

  async function handleSignOut() {
    setOpen(false)
    await signOut()
    navigate('/login')
  }

  return (
    <div className="menu-wrap" ref={wrapRef}>
      <button
        type="button"
        className="you you-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${label}, ${roleLabel(profile)}, account menu`}
        onClick={() => setOpen((value) => !value)}
      >
<Avatar person={profile} name={label} />
        {/* Spans, not div/p: only inline content is valid inside a button. */}
        <span className="you-copy">
          <strong>{label}</strong>
          <span className="you-role">{roleLabel(profile)}</span>
        </span>
      </button>
      {open && (
        <div className="menu" role="menu">
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false)
              navigate('/profile')
            }}
          >
            View profile
          </button>
          {/* The note is inside the button so screen readers read it with
              "Sign out" (user test v2, 7 Dec: students feared losing posts). */}
          <button type="button" role="menuitem" onClick={handleSignOut}>
            Sign out
            <span className="menu-note">Your account and posts stay saved.</span>
          </button>
        </div>
      )}
    </div>
  )
}
