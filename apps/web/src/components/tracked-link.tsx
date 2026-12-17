'use client'

import Link from 'next/link'
import type { ReactNode } from 'react'
import { trackEvent, type AnalyticsParams } from '@/lib/analytics'

/** 帶 GA4 自訂事件的站內連結（Issue #374，取代站內 utm_*）。 */
export function TrackedLink({
  href,
  event,
  params,
  className,
  children,
}: {
  href: string
  event: string
  params?: AnalyticsParams
  className?: string
  children: ReactNode
}) {
  return (
    <Link href={href} className={className} onClick={() => trackEvent(event, params)}>
      {children}
    </Link>
  )
}
