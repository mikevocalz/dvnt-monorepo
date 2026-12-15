/** @jsxImportSource react */
'use client'
// Edit-view field for the Tickets `qr` UI field: renders a scannable QR from the
// ticket's qrToken (the same token the app/Watch encode, ECC-H). Read-only — the
// token is synced from the live app. Generated client-side so no token ever
// leaves the browser.
import React from 'react'
// toString({type:'svg'}) is pure JS (no canvas / node Buffer / zlib), so it
// bundles + runs cleanly in the browser client component.
import QRCode from 'qrcode'
import { createStore, useStore } from 'zustand'

export default function TicketQRField(props: any) {
  const token: string | undefined = props?.data?.qrToken ?? props?.rowData?.qrToken
  const store = React.useMemo(() => createStore<{ svg: string }>()(() => ({ svg: '' })), [])
  const svg = useStore(store, (s) => s.svg)

  React.useEffect(() => {
    const setSvg = (svg: string) => store.setState({ svg })
    if (!token) return
    // qrcode ships no types; cast so its toString(text, opts) isn't read as
    // Object.prototype.toString (which the strict web build flags).
    ;(QRCode as any)
      .toString(String(token), { type: 'svg', errorCorrectionLevel: 'H', margin: 1, width: 220 })
      .then(setSvg)
      .catch(() => setSvg(''))
  }, [token, store])

  if (!token) {
    return <div style={{ color: 'rgba(255,255,255,0.5)', fontSize: 13 }}>No QR token yet (synced from the app).</div>
  }
  return (
    <div style={{ display: 'grid', gap: 8, justifyItems: 'start' }}>
      <span style={{ fontSize: 12, fontWeight: 600, color: 'rgba(255,255,255,0.7)' }}>Ticket QR</span>
      {svg ? (
        <div
          style={{ width: 220, height: 220, background: '#fff', borderRadius: 12, padding: 10 }}
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      ) : (
        <span style={{ color: 'rgba(255,255,255,0.5)' }}>Generating…</span>
      )}
    </div>
  )
}
