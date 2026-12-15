/** @jsxImportSource react */
'use client'

import { useEffect, useMemo } from 'react'
import { createStore, useStore } from 'zustand'
import { signOutAdmin } from './lib/admin-session'

/** Shared by the console button and Payload's existing /admin/logout link. */
export function AdminSignOut({ autoStart = false }: { autoStart?: boolean }) {
  const signOut = useMemo(
    () => createStore<{ started: boolean; attempt: number; error: boolean }>()(() => ({ started: autoStart, attempt: 0, error: false })),
    // autoStart seeds the confirmation step once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )
  const started = useStore(signOut, s => s.started)
  const attempt = useStore(signOut, s => s.attempt)
  const error = useStore(signOut, s => s.error)
  useEffect(() => {
    if (!started) return
    let active = true
    signOut.setState({ error: false })
    void signOutAdmin().then(() => {
      if (!active) return
      // Discard Payload provider state and Next's authenticated router cache.
      window.location.replace('/auth/login?returnTo=%2Fadmin')
    }).catch(() => { if (active) signOut.setState({ error: true }) })
    // StrictMode/remount must not navigate from a stale success callback.
    return () => { active = false }
  }, [started, attempt, signOut])
  if (!started) return (
    <div style={{ padding: 32 }}>
      <h1>Sign out of DVNT?</h1>
      <p>This will sign you out of both DVNT and the admin editor.</p>
      <button type="button" onClick={() => signOut.setState({ started: true })}>Sign out of DVNT</button>
    </div>
  )
  return (
    <div role="status" style={{ padding: 32 }}>
      <h1>{error ? 'Sign-out could not be confirmed' : 'Signing out…'}</h1>
      {error && <>
        <p>Your session may still be active. Retry before leaving this browser.</p>
        <button type="button" onClick={() => signOut.setState(s => ({ error: false, attempt: s.attempt + 1 }))}>Retry sign-out</button>
      </>}
    </div>
  )
}
