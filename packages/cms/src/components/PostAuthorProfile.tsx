/** @jsxImportSource react */
'use client'
import React, { useEffect, useMemo, useRef } from 'react'
import { useStore } from 'zustand'
import { createActionStatusStore } from './action-status-store'
import { useAuth, useDocumentInfo, useField } from '@payloadcms/ui'
import AccountAuthorPicker from './AccountAuthorPicker'
import { loadOwnAuthorProfile } from './AuthorProfileLink'

// Creating/linking a profile does not rewrite any existing article. This
// explicit action changes the native authors field; Payload retains ownership
// of autosave, Save Draft / Publish, validation and document locking.
export default function PostAuthorProfile() {
  const { user } = useAuth()
  const { value, setValue } = useField<Array<string | number>>({ path: 'authors' })
  const { id } = useDocumentInfo()
  const currentID = useRef(id)
  currentID.current = id
  const currentAuthors = useRef(value)
  currentAuthors.current = value
  const requestID = useRef(0)
  const pending = useRef(false)
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const store = useMemo(() => createActionStatusStore<{ editURL: string; name: string }>(), [])
  const busy = useStore(store, s => s.busy)
  const error = useStore(store, s => s.error)
  const profile = useStore(store, s => s.result)
  const { setBusy, setError, setResult: setProfile } = store.getState()
  useEffect(() => {
    requestID.current += 1
    pending.current = false
    setBusy(false)
    setError('')
    setProfile(null)
  }, [id, setBusy, setError, setProfile])
  const setMe = async () => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    const sourceAuthors = JSON.stringify(currentAuthors.current ?? [])
    const sourceID = id
    const operation = ++requestID.current
    const sourceURL = window.location.href
    const stillCurrent = () => alive.current && operation === requestID.current && currentID.current === sourceID && window.location.href === sourceURL
    try {
      const result = await loadOwnAuthorProfile()
      if (!stillCurrent()) return
      if (sourceAuthors !== JSON.stringify(currentAuthors.current ?? [])) throw new Error('Author credits changed while loading. Review them and try again.')
      setValue([result.author.id])
      setProfile({ editURL: result.editURL, name: result.author.name })
    } catch (e) {
      if (!stillCurrent()) return
      setError(e instanceof Error ? e.message : 'Could not set your byline.')
    } finally {
      if (alive.current && operation === requestID.current) { pending.current = false; setBusy(false) }
    }
  }
  return <div style={{ marginBottom: '1rem' }}>
    {user && ['admin', 'super_admin'].includes(user.role) && <AccountAuthorPicker />}

    <button type="button" className="btn btn--style-secondary btn--size-small" disabled={busy} onClick={setMe}>
      {busy ? 'Loading your profile…' : 'Set me as author'}
    </button>
    <p>Replaces the primary byline with your account-linked profile. Save Draft or Publish applies your change.</p>
    {profile && <p role="status">By {profile.name}. <a href={profile.editURL} target="_blank" rel="noopener noreferrer">Edit author profile</a></p>}
    {error && <p role="alert">{error}</p>}
  </div>
}
