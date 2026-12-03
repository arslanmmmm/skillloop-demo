import { Suspense } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth.js'
import { useAppData } from '../hooks/useAppData.js'
import CompleteProfile from './CompleteProfile.jsx'
import TeacherPending from './TeacherPending.jsx'
import ProfileMenu from './ProfileMenu.jsx'

// Keeps --header-h equal to the header's height, so bars that stick under it
// (the feed's subject chips) sit right below it, also when tabs wrap on phones.
// React 19 calls the returned function when the header unmounts.
function trackHeaderHeight(node) {
  if (!node) return undefined
  const root = document.documentElement
  const update = () => root.style.setProperty('--header-h', `${node.offsetHeight}px`)
  update()
  const observer = new ResizeObserver(update)
  observer.observe(node)
  return () => observer.disconnect()
}

const NAV = [
  { to: '/feed', label: 'Feed' },
  { to: '/profile', label: 'Profile' },
  { to: '/matches', label: 'Help' },
  { to: '/write', label: 'Write' },
]
// Teachers get Review and admins get Admin; both pages also refuse everyone else.
function navFor(profile) {
  return [
    ...NAV,
    ...(profile.role === 'teacher' ? [{ to: '/review', label: 'Review' }] : []),
    ...(profile.isAdmin ? [{ to: '/admin', label: 'Admin' }] : []),
  ]
}

export default function AppLayout() {
  const { profile, profileLoading, profileError, completeProfile, refreshProfile } =
    useAuth()
  const { toast, error, loadAll, helpRequests } = useAppData()
  // A chat belongs to the Help tab, and gets a phone layout without pinned bars.
  const onChat = useLocation().pathname.startsWith('/chat/')
  const pendingHelp =
    helpRequests?.filter(
      (item) => item.helperId === profile?.id && item.status === 'pending',
    ).length ?? 0

  async function handleCompleteProfile(payload) {
    await completeProfile(payload)
    await loadAll()
  }

  if (profileLoading && !profile) {
    return (
      <div className="boot">
        <p>Loading your profile…</p>
      </div>
    )
  }

  if (profileError && !profile) {
    return (
      <div className="boot">
        <div className="card auth-card">
          <p className="form-error" role="alert">
            We could not load your profile. {profileError}
          </p>
          {/* Setup hint for developers only; students never see it. */}
          {import.meta.env.DEV && (
            <p className="hint">
              If tables are missing, run <code>supabase/schema.sql</code> in the SQL
              Editor, then try again.
            </p>
          )}
          <button type="button" className="primary" onClick={refreshProfile}>
            Try again
          </button>
        </div>
      </div>
    )
  }

  // Teacher sign-ups wait here until an admin approves them (no teacher rights yet).
  if (profile && profile.role !== 'teacher' && profile.requestedRole === 'teacher') {
    return <TeacherPending />
  }

  const needsProfile =
    !profile ||
    !profile.displayName ||
    (profile.role !== 'teacher' &&
      (!profile.grade || !profile.offers?.length || !profile.needs?.length))

  if (needsProfile) {
    return <CompleteProfile onSave={handleCompleteProfile} existing={profile} />
  }

  return (
    <div className={onChat ? 'shell on-chat' : 'shell'}>
      <header className="shell-header" ref={trackHeaderHeight}>
        <div className="shell-inner">
          <div className="brand">
            <p className="eyebrow">SkillLoop</p>
            <strong>Explain to earn trust</strong>
          </div>
          <nav className="tabs" aria-label="Main">
            {navFor(profile).map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  isActive || (item.to === '/matches' && onChat) ? 'tab on' : 'tab'
                }
              >
                {item.label}
                {item.to === '/matches' && pendingHelp > 0 && (
                  <span className="count-badge tab-count" aria-label={`${pendingHelp} new`}>
                    {pendingHelp}
                  </span>
                )}
              </NavLink>
            ))}
          </nav>
          <ProfileMenu />
        </div>
      </header>
      <main className="app">
        {error && (
          <p className="banner">
            Could not load data. {error}{' '}
            <button type="button" className="text-btn inline" onClick={loadAll}>
              Retry
            </button>
            {/* Setup hint for developers only; students never see it. */}
            {import.meta.env.DEV && (
              <span>
                {' '}
                If tables are missing, run <code>supabase/schema.sql</code> in the
                SQL Editor (safe to re-run).
              </span>
            )}
          </p>
        )}
        {/* Pages load on demand; keep the header visible while one downloads. */}
        <Suspense fallback={<p className="hint">Loading…</p>}>
          <Outlet />
        </Suspense>
      </main>
      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  )
}
