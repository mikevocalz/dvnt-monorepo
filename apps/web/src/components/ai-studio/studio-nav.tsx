'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

const items = [
  ['/ai-studio', 'Dashboard'],
  ['/ai-studio/accounts', 'Accounts'],
  ['/ai-studio/create', 'Create'],
  ['/ai-studio/gaming', 'Gaming'],
  ['/ai-studio/queue', 'Queue'],
  ['/ai-studio/calendar', 'Calendar'],
  ['/ai-studio/sources', 'Sources'],
  ['/ai-studio/templates', 'Templates'],
  ['/ai-studio/media', 'Media'],
  ['/ai-studio/analytics', 'Analytics'],
  ['/ai-studio/activity', 'Activity'],
  ['/ai-studio/settings', 'Settings'],
] as const

export function StudioNav() {
  const pathname = usePathname()
  return (
    <nav className="aistudio-nav" aria-label="AI Studio sections">
      {items.map(([href, label]) => {
        const active = href === '/ai-studio' ? pathname === href : pathname.startsWith(href)
        return (
          <Link key={href} href={href} aria-current={active ? 'page' : undefined} className={active ? 'active' : undefined}>
            {label}
          </Link>
        )
      })}
    </nav>
  )
}
