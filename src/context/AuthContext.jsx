import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { clearPrefetch } from '../lib/explanationPages.js'
import { supabase } from '../lib/supabaseClient.js'
import { friendlyError, mapProfile, subjectRows } from '../lib/helpers.js'
import { AuthContext } from './contexts.js'

async function fetchProfile(userId) {
  if (!userId) return null
  const [profileRes, subjectsRes] = await Promise.all([
    supabase.from('profiles').select('*').eq('id', userId).maybeSingle(),
    supabase.from('user_subjects').select('*').eq('user_id', userId),
  ])
  if (profileRes.error) throw profileRes.error
  if (subjectsRes.error) throw subjectsRes.error
  return mapProfile(profileRes.data, subjectsRes.data ?? [])
}

const PROFILE_RETRY_MS = 900

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null)
  const [user, setUser] = useState(null)
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [profileLoading, setProfileLoading] = useState(false)
  const [profileError, setProfileError] = useState('')

  // Only the newest profile request may change state: a slow answer for an
  // account that already signed out must not bring its profile back.
  const latestProfileRequest = useRef(0)

  const loadProfile = useCallback(async (userId) => {
    latestProfileRequest.current += 1
    const requestNo = latestProfileRequest.current
    const isLatest = () => requestNo === latestProfileRequest.current
    if (!userId) {
      setProfile(null)
      setProfileError('')
      setProfileLoading(false)
      return null
    }
    setProfileLoading(true)
    setProfileError('')
    try {
      let mapped = await fetchProfile(userId)
      // Right after sign-up the profile row can be a moment behind. Ask once
      // more before deciding this is a new student, so nobody sees the
      // welcome steps (or a scary message) by mistake (user test v2, 7 Dec).
      if (!mapped && isLatest()) {
        await new Promise((resolve) => window.setTimeout(resolve, PROFILE_RETRY_MS))
        if (!isLatest()) return null
        mapped = await fetchProfile(userId)
      }
      if (isLatest()) setProfile(mapped)
      return mapped
    } catch (err) {
      if (!isLatest()) return null
      setProfileError(friendlyError(err))
      // A failed refresh keeps the profile on screen (e.g. after a photo was
      // saved); only a different account starts from nothing.
      setProfile((current) => (current?.id === userId ? current : null))
      return null
    } finally {
      if (isLatest()) setProfileLoading(false)
    }
  }, [])

  // The account whose profile is loaded, so repeated auth events for the same
  // account do not reload it.
  const shownUserId = useRef(undefined)

  useEffect(() => {
    let alive = true

    supabase.auth.getSession().then(async ({ data, error }) => {
      if (!alive) return
      if (error) console.error(error)
      const nextSession = data?.session ?? null
      setSession(nextSession)
      setUser(nextSession?.user ?? null)
      // Start the profile load, then let the app start loading its data at the
      // same time instead of waiting for the profile first (item 4, 22 Nov).
      // The layout shows "Loading your profile…" until the profile arrives.
      shownUserId.current = nextSession?.user?.id
      const profileDone = loadProfile(nextSession?.user?.id)
      setLoading(false)
      await profileDone
    })

    // Supabase repeats SIGNED_IN (e.g. each time a phone brings the tab back)
    // and sends TOKEN_REFRESHED every hour. Only a different account, or a
    // changed user, needs the profile again; the rest just keeps the session
    // fresh without re-rendering the whole app (pilot test, 22 Nov).
    const { data: sub } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (event === 'INITIAL_SESSION') return
      const nextUser = nextSession?.user ?? null
      setSession((prev) =>
        prev?.access_token === nextSession?.access_token ? prev : nextSession,
      )
      setUser((prev) => (prev?.id === nextUser?.id ? prev : nextUser))
      const changedUser = nextUser?.id !== shownUserId.current
      if (!changedUser && event !== 'USER_UPDATED') return
      shownUserId.current = nextUser?.id
      window.setTimeout(() => {
        loadProfile(nextUser?.id)
      }, 0)
    })

    return () => {
      alive = false
      sub.subscription.unsubscribe()
    }
  }, [loadProfile])

  const signIn = useCallback(
    async (email, password) => {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      })
      if (error) throw error
      setSession(data.session)
      setUser(data.user ?? null)
      await loadProfile(data.user?.id)
    },
    [loadProfile],
  )

  const saveProfileAndSubjects = useCallback(
    async ({ displayName, grade, offers, needs, userId }) => {
      const id = userId || user?.id
      if (!id) throw new Error('Not signed in')
      const { error: profileError } = await supabase.from('profiles').upsert({
        id,
        display_name: displayName,
        grade,
      })
      if (profileError) throw profileError

      // Add new rows before removing old ones, so a failure halfway leaves
      // extra subjects rather than none.
      const rows = subjectRows(id, offers, needs)
      if (rows.length) {
        const { error: insertError } = await supabase
          .from('user_subjects')
          .upsert(rows, { onConflict: 'user_id,subject,kind', ignoreDuplicates: true })
        if (insertError) throw insertError
      }

      for (const [kind, keep] of [
        ['offer', offers],
        ['need', needs],
      ]) {
        let query = supabase.from('user_subjects').delete().eq('user_id', id).eq('kind', kind)
        if (keep.length) {
          query = query.not('subject', 'in', `(${keep.map((s) => `"${s}"`).join(',')})`)
        }
        const { error: deleteError } = await query
        if (deleteError) throw deleteError
      }

      const mapped = await fetchProfile(id)
      setProfile(mapped)
      return mapped
    },
    [user?.id],
  )

  const signUp = useCallback(
    async ({ email, password, displayName, accountType = 'student' }) => {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: {
            display_name: displayName,
            // 'teacher' only records a request; an admin approves it (005).
            account_type: accountType === 'teacher' ? 'teacher' : 'student',
          },
        },
      })
      if (error) throw error
      if (!data.session) {
        // P0001 makes friendlyError show this text as it is.
        throw Object.assign(
          new Error(
            'Your account is created. Open the confirmation link we emailed you, then come back and sign in.',
          ),
          { code: 'P0001' },
        )
      }
      setSession(data.session)
      setUser(data.user ?? null)
      await loadProfile(data.user?.id)
    },
    [loadProfile],
  )

  // A teacher request can be withdrawn to use SkillLoop as a student instead.
  const userId = user?.id
  const cancelTeacherRequest = useCallback(async () => {
    if (!userId) throw new Error('Not signed in')
    const { error } = await supabase
      .from('profiles')
      .update({ requested_role: null })
      .eq('id', userId)
    if (error) throw error
    return loadProfile(userId)
  }, [loadProfile, userId])

  const signOut = useCallback(async () => {
    const { error } = await supabase.auth.signOut()
    if (error) throw error
    clearPrefetch()
    setProfile(null)
  }, [])

  const refreshProfile = useCallback(
    () => loadProfile(user?.id),
    [loadProfile, user?.id],
  )

  const value = useMemo(
    () => ({
      user,
      session,
      profile,
      loading,
      profileLoading,
      profileError,
      signIn,
      signUp,
      signOut,
      cancelTeacherRequest,
      completeProfile: saveProfileAndSubjects,
      refreshProfile,
    }),
    [
      user,
      session,
      profile,
      loading,
      profileLoading,
      profileError,
      signIn,
      signUp,
      signOut,
      cancelTeacherRequest,
      saveProfileAndSubjects,
      refreshProfile,
    ],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
