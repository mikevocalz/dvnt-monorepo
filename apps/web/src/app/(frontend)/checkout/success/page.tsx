import Link from 'next/link';
import { Mail } from 'lucide-react';

/** The browser return is not a receipt. Ticket emails follow verified issuance. */
export default function Page() {
  return (
    <main
      style={{ minHeight: '100dvh', background: '#02030A', color: '#FAFAF9' }}
      className="flex items-center justify-center px-6"
    >
      <div className="w-full max-w-md rounded-3xl border border-white/10 bg-[#0b0d16]/80 p-8 text-center">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-[#3FDCFF]/10">
          <Mail size={32} color="#3FDCFF" aria-hidden="true" />
        </div>
        <h1 className="text-2xl font-extrabold">Check your inbox</h1>
        <p className="mt-3 text-sm leading-relaxed text-white/70">
          If your order went through, your tickets will arrive by email once they&apos;re ready.
          This page can&apos;t confirm a payment.
        </p>
        <p className="mt-3 text-sm leading-relaxed text-white/65">
          Check your spam folder too. If you see a charge but don&apos;t have a ticket yet, don&apos;t buy again.
        </p>
        <Link
          href="/events"
          className="mt-6 inline-flex h-12 w-full items-center justify-center rounded-xl bg-linear-to-r from-[#3FDCFF] to-[#8A40CF] font-bold text-white"
        >
          Browse more events
        </Link>
        <p className="mt-4 text-sm text-white/65">
          No account is needed to use your tickets.
        </p>
        <Link href="/auth/signup" className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-[#3FDCFF] underline underline-offset-4">
          Create a DVNT account
        </Link>
      </div>
    </main>
  );
}
