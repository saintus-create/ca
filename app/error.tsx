'use client'

import { SiteHeader } from '@/components/site-header'
import { SiteFooter } from '@/components/site-footer'

/** Graceful client-side error boundary on the same shell as the static
 *  pages. Keys and conversations live in the browser and are untouched. */
export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="min-h-screen bg-background font-sans text-foreground">
      <SiteHeader />
      <main className="px-6 py-16 sm:py-20 lg:px-8">
        <div className="mx-auto max-w-3xl">
          <h1 className="text-3xl font-medium tracking-tight text-foreground sm:text-4xl">
            Something went wrong
          </h1>
          <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
            This page hit an unexpected error. Nothing was lost — your conversation,
            keys, and the corpus are all untouched.
          </p>
          <button
            onClick={reset}
            className="mt-8 inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Try again
          </button>
        </div>
      </main>
      <SiteFooter />
    </div>
  )
}
