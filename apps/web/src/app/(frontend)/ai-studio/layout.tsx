import type { Metadata } from 'next'
import { StudioNav } from '@/components/ai-studio/studio-nav'
import './studio.css'

export const metadata: Metadata = {
  title: 'AI Studio | DVNT',
  description: 'Editorial operations for DVNT AI-assisted accounts.',
}

export default function AiStudioLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="aistudio-shell">
      <div className="aistudio-inner">
        <StudioNav />
        {children}
      </div>
    </div>
  )
}
