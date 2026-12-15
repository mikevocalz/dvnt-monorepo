/** @jsxImportSource react */
'use client'
import React, { useEffect, useMemo, useRef } from 'react'
import { useStore } from 'zustand'
import { createActionStatusStore } from './action-status-store'
import { useAuth } from '@payloadcms/ui'

export async function loadOwnAuthorProfile() {
  const response = await fetch('/payload-api/authors/me/profile', {
    method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}',
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.errors?.[0]?.message || 'Could not open your author profile. Try again.')
  return result as { author: { id: number | string; name: string }; editURL: string }
}

export default function AuthorProfileLink() {
  const { user } = useAuth()
  const pending = useRef(false)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const store = useMemo(() => createActionStatusStore<never>(), [])
  const busy = useStore(store, s => s.busy)
  const error = useStore(store, s => s.error)
  const { setBusy, setError } = store.getState()
  if (!user || !['super_admin', 'admin', 'moderator'].includes(user.role)) return null
  const open = async () => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    const sourceURL = window.location.href
    try {
      const result = await loadOwnAuthorProfile()
      if (!alive.current || window.location.href !== sourceURL) return
      pending.current = false
      setBusy(false)
      window.location.assign(result.editURL)
    } catch (e) {
      if (!alive.current || window.location.href !== sourceURL) return
      setError(e instanceof Error ? e.message : 'Could not open your author profile.')
      pending.current = false
      if (alive.current) setBusy(false)
    } finally {
      pending.current = false
      if (alive.current) setBusy(false)
    }
  }
  return <div>
    <button type="button" className="btn btn--style-secondary btn--size-small" disabled={busy} onClick={open}>
      {busy ? 'Opening author profile…' : 'My author profile'}
    </button>
    {error && <p role="alert">{error}</p>}
  </div>
}
