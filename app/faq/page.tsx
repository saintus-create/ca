/**
 * The frequently asked questions page: plain headed sections on the same
 * clean page shell as the California Law page. No accordion, no blocks.
 */
import { Metadata } from 'next'
import { SiteHeader } from '@/components/site-header'
import { SiteFooter } from '@/components/site-footer'
import { MaterialDocument } from '@/components/material-document'

export const metadata: Metadata = {
  title: 'Frequently asked questions, California Legislative Information',
  description: 'Questions about the California Legislative Information research tool.',
}

const FAQS = [
  {
    question: 'What does it actually search?',
    answer:
      'The California codes, the Rules of Court, the Judicial Council forms and case law annotations, and the live web.',
  },
  {
    question: 'Do I need an API key?',
    answer: 'No key is needed for corpus search. A valid provider key is required for AI-generated answers on the public deployment.',
  },
  {
    question: 'Which model does it use?',
    answer: 'The configured language model provider is selectable in API keys. See provider status for configuration.',
  },
  {
    question: 'Can I trust the citations?',
    answer: 'Read the cited authority and check the current version. A retrieved record is not proof that the law remains in force.',
  },
  {
    question: 'Is my data stored?',
    answer: 'Conversation history and any API keys you enter are stored in this browser. Requests are sent to the application and configured providers for processing.',
  },
]

export default function FaqPage() {
  return (
    <div className="min-h-screen bg-background font-sans text-foreground">
      <SiteHeader />
      <MaterialDocument>
          <h1 className="text-3xl font-medium tracking-tight text-foreground sm:text-4xl">
            Frequently asked questions
          </h1>
          <div className="mt-12 space-y-10">
            {FAQS.map((faq) => (
              <section key={faq.question}>
                <h2 className="text-lg font-medium tracking-tight text-foreground">
                  {faq.question}
                </h2>
                <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">
                  {faq.answer}
                </p>
              </section>
            ))}
          </div>
      </MaterialDocument>
      <SiteFooter />
    </div>
  )
}
