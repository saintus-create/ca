'use client'

import { memo } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { CitationTooltip } from '@/components/citation-tooltip'

interface MarkdownRendererProps {
  content: string
  streaming?: boolean
  sources?: Array<{ url: string; title: string; description?: string }>
}

// Markdown is untrusted, including stored conversations and scraped text.
// Use the maintained renderer with raw HTML disabled; never load model-chosen
// images, and never emit executable or credential-bearing links.
export const MarkdownRenderer = memo(function MarkdownRenderer({
  content, streaming = false, sources = [],
}: MarkdownRendererProps) {
  return (
    <div className="markdown-content">
      <ReactMarkdown skipHtml remarkPlugins={[remarkGfm]} components={{
        a: ({ href, children }) => {
          try {
            const url = new URL(href ?? '')
            if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return <span>{children}</span>
            return <a href={url.href} target="_blank" rel="noopener noreferrer">{children}</a>
          } catch { return <span>{children}</span> }
        },
        img: ({ alt }) => <span>{alt || 'Image omitted'}</span>,
        table: ({ children }) => <div className="overflow-x-auto"><table>{children}</table></div>,
      }}>{content}</ReactMarkdown>
      {streaming && <span aria-hidden="true" className="ml-0.5 inline-block h-[1em] w-[0.5ch] animate-pulse bg-citation align-baseline" />}
      {sources.length > 0 && <CitationTooltip sources={sources} />}
    </div>
  )
})
