import Link from 'next/link'
import { SiteHeader } from '@/components/site-header'
import { SiteFooter } from '@/components/site-footer'

/** Branded 404 on the same shell as the static pages: same header/footer,
 *  same measure (max-w-3xl), same heading scale, token colors so dark mode
 *  follows automatically. */
export default function NotFound() {
  return (
    <div className="min-h-screen bg-background font-sans text-foreground">
      <SiteHeader />
      <main className="px-6 py-16 sm:py-20 lg:px-8">
        <div className="mx-auto max-w-3xl">
          <p className="text-sm font-medium tracking-wide text-muted-foreground">404</p>
          <h1 className="mt-2 text-3xl font-medium tracking-tight text-foreground sm:text-4xl">
            Page not found
          </h1>
          <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
            That page doesn&apos;t exist. The research assistant lives on the home page; the
            corpus browser, method, status, compliance, and FAQ pages are in the navigation
            above.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link
              href="/"
              className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            >
              Open the assistant
            </Link>
            <Link
              href="/corpus"
              className="inline-flex h-9 items-center rounded-md border border-border bg-background px-4 text-sm font-medium transition-colors hover:bg-muted"
            >
              Browse the corpus
            </Link>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  )
}
