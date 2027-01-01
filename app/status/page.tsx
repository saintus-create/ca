import { Metadata } from 'next'
import { SiteHeader } from '@/components/site-header'
import { SiteFooter } from '@/components/site-footer'
import { HEALTH_PROVIDERS } from '@/lib/provider-health'
import { isProviderConfigured, resolveProvider } from '@/lib/llm'
import { serverKeysAllowed } from '@/lib/public-api'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Provider status, California Legislative Information',
  description: 'Configuration status of the language-model providers the app can use.',
}

export default async function StatusPage() {
  const results = HEALTH_PROVIDERS.map(({ id, label }) => ({
    provider: id, label,
    configured: id === 'pollinations' ? resolveProvider() === id : serverKeysAllowed() && isProviderConfigured(id),
  }))
  const configured = results.filter((result) => result.configured).length

  return (
    <div className="min-h-screen bg-background font-sans text-foreground">
      <SiteHeader />
      <main className="px-6 py-16 sm:py-20 lg:px-8">
        <div className="mx-auto max-w-3xl">
          <h1 className="text-3xl font-medium tracking-tight text-neutral-900 dark:text-neutral-50 sm:text-4xl">
            Provider status
          </h1>
          <p className="mt-3 text-[15px] leading-relaxed text-neutral-600 dark:text-neutral-400">
            {configured} of {results.length} providers are configured for shared access. Availability is not verified by this page.
          </p>

          <ul className="mt-10 divide-y divide-neutral-200 dark:divide-neutral-800">
            {results.map((result) => (
              <li key={result.provider} className="py-5">
                <div className="flex items-baseline justify-between gap-4">
                  <h2 className="text-[15px] font-medium text-neutral-900 dark:text-neutral-50">
                    {result.label}
                  </h2>
                  <span className={result.configured
                    ? 'text-[13px] font-medium text-emerald-600 dark:text-emerald-400'
                    : 'text-[13px] font-medium text-neutral-500'}>
                    {result.configured ? 'Configured' : 'Not configured'}
                  </span>
                </div>
                <p className="mt-1 text-[14px] leading-relaxed text-neutral-600 dark:text-neutral-400">
                  {result.configured ? 'Available to attempt a request. Service health is not verified.' : 'No shared access. You can use your own supported provider key.'}
                </p>
              </li>
            ))}
          </ul>

          <section className="mt-12 border-t border-neutral-200 pt-6 dark:border-neutral-800">
            <p className="text-[13.5px] leading-relaxed text-neutral-500 dark:text-neutral-500">
              Test your own key from API keys in the research workspace. This status page never sends requests using shared credentials.
            </p>
          </section>
        </div>
      </main>
      <SiteFooter />
    </div>
  )
}
