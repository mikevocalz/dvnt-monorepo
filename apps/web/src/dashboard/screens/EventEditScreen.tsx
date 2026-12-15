// src/dashboard/screens/EventEditScreen.tsx — CS edit of a LIVE event (admin+).
// Reads/writes the real public.events row via the app endpoints (safe fields:
// title, status window, start/end, capacity, location).
import { useMemo } from 'react'
import { useStore } from 'zustand'
import { createEventEditFormStore } from '../lib/screen-stores'
import { useEvent, useUpdateEvent } from '../lib/hooks'
import { useRole } from '../lib/role'

type EditableEvent = NonNullable<ReturnType<typeof useEvent>['data']>

// The form copies the event into local fields once. Keying it on the loaded
// values remounts it with fresh fields whenever the server data changes.
const eventFormKey = (ev: EditableEvent) =>
  JSON.stringify([ev.title, ev.startsAt, ev.endsAt, ev.capacity, ev.location])

export function EventEditScreen({ eventId, onClose }: { eventId: string; onClose: () => void }) {
  const { canEditEvents } = useRole()
  const { data: ev, isLoading } = useEvent(eventId)

  if (!canEditEvents) return <section><p className="dv-sub">You don&apos;t have permission to edit events.</p></section>
  if (isLoading || !ev) return <section><p className="dv-sub">Loading event…</p></section>

  return <EventEditForm key={eventFormKey(ev)} ev={ev} eventId={eventId} onClose={onClose} />
}

function EventEditForm({ ev, eventId, onClose }: { ev: EditableEvent; eventId: string; onClose: () => void }) {
  const update = useUpdateEvent()

  // Seeded once per mount; the parent remounts this form when the event changes.
  const form = useMemo(
    () =>
      createEventEditFormStore({
        title: ev.title ?? '',
        startsAt: ev.startsAt?.slice(0, 16) ?? '',
        endsAt: ev.endsAt?.slice(0, 16) ?? '',
        capacity: ev.capacity != null ? String(ev.capacity) : '',
        location: ev.location ?? '',
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )
  const title = useStore(form, (s) => s.title)
  const startsAt = useStore(form, (s) => s.startsAt)
  const endsAt = useStore(form, (s) => s.endsAt)
  const capacity = useStore(form, (s) => s.capacity)
  const location = useStore(form, (s) => s.location)
  const setField = useStore(form, (s) => s.setField)
  const setTitle = (value: string) => setField('title', value)
  const setStartsAt = (value: string) => setField('startsAt', value)
  const setEndsAt = (value: string) => setField('endsAt', value)
  const setCapacity = (value: string) => setField('capacity', value)
  const setLocation = (value: string) => setField('location', value)

  const save = () => {
    update.mutate(
      {
        id: eventId,
        patch: {
          title,
          startsAt: startsAt ? new Date(startsAt).toISOString() : null,
          endsAt: endsAt ? new Date(endsAt).toISOString() : null,
          capacity: capacity ? Number(capacity) : null,
          location,
        },
      },
      { onSuccess: onClose },
    )
  }

  return (
    <section style={{ maxWidth: 720 }}>
      <div className="dv-headrow">
        <h1 className="dv-h1">Edit event</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="dv-btn dv-btn--ghost" onClick={onClose}>Cancel</button>
          <button className="dv-btn dv-btn--primary" disabled={update.isPending} onClick={save}>
            {update.isPending ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </div>

      {ev.flyerUrl && <img src={ev.flyerUrl} alt="" style={{ width: '100%', maxHeight: 220, objectFit: 'cover', borderRadius: 14, marginBottom: 4 }} />}

      <div className="dv-section">
        <p className="dv-section__title">Details</p>
        <div className="dv-field"><label>Title</label><input className="dv-input" value={title} onChange={(e) => setTitle(e.target.value)} /></div>
        <div className="dv-field"><label>Starts</label><input className="dv-input" type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} /></div>
        <div className="dv-field"><label>Ends</label><input className="dv-input" type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} /></div>
        <div className="dv-field"><label>Capacity (max attendees)</label><input className="dv-input" inputMode="numeric" value={capacity} onChange={(e) => setCapacity(e.target.value)} /></div>
        <div className="dv-field"><label>Location</label><input className="dv-input" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Venue / address" /></div>
      </div>

      <p className="dv-subtle" style={{ marginTop: 12 }}>
        Host: {ev.host?.username ?? '—'} · {ev.attendees ?? 0} attending. Ticket tiers &amp; host reassignment are managed in the app.
      </p>
    </section>
  )
}
