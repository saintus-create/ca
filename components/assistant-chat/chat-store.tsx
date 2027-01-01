'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { BookOpen, FileSearch, KeyRound, Scale, Plus } from 'lucide-react'
import { Sidebar, SidebarInset, SidebarProvider, useSidebar } from '@/components/ui/sidebar'
import { ConversationList, type ConversationEntry } from '@/components/spectrum/ai-assistants/conversation-list'
import { ResearchRuntimeProvider } from '@/components/assistant-ui/research-runtime'
import { Gemini } from '@/components/assistant-ui/gemini'
import { SidebarTrigger } from '@/components/ui/sidebar'
import type { ChatMessage, ChatMessagePart, ChatSource, ChatThread } from './types'
import { fetchDatasets, type DatasetInfo } from '@/components/corpus/datasets'
import { readSse, parseSseFrame } from '@/lib/sse'
import type { ResearchTurn } from '@/lib/research-evidence'
import { keyHeaders } from '@/lib/browser-keys'
import { ApiKeyDialog } from '@/components/api-key-dialog'

const STORAGE_KEY = 'california-law-threads-v1'

const TOOL_LABELS: Record<string, string> = {
  search_california_law: 'California Law',
  web_search: 'Web Search',
  firecrawl_search: 'Web Search',
  firecrawl_scrape: 'Deep Scrape',
  deep_scrape: 'Deep Scrape',
  analyze_content: 'Content Analysis',
  lookup_section: 'Statute lookup',
  resolve_citation: 'Citation lookup',
  search_bills: 'Legislation',
  search_forms: 'Court forms',
  search_rules: 'Court rules',
  search_cases: 'Case law',
  search_jury_instructions: 'Jury instructions',
  find_related_authorities: 'Related authorities',
  calculate_deadline: 'Deadline calculation',
  search_discipline: 'Judicial discipline',
  search_open_data: 'Public data',
}

function toolLabel(tool?: string): string {
  return (tool && TOOL_LABELS[tool]) || 'Research Step'
}

function newId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function freshThread(): ChatThread {
  return {
    id: newId(),
    title: 'New thread',
    messages: [],
    sources: {},
    errors: {},
    scope: '',
    running: false,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  }
}

function conversationContext(messages: ChatMessage[]): ResearchTurn[] {
  return messages.flatMap((message) => {
    const content = message.content.filter((part) => part.type === 'text')
      .map((part) => part.text).join('\n').trim()
    return content ? [{ role: message.role, content: content.slice(0, 6000) }] : []
  }).slice(-6)
}

function threadTitle(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > 48 ? `${clean.slice(0, 48)}…` : clean
}

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max).trimEnd()}…` : clean
}

/** Corpus hits arrive as `CIV § 1950.5, CIV: Security deposits`. Keep the
 *  citation and drop a trailing title that only repeats it, so a footnote does
 *  not read "CIV § 1950.5, CIV: CIV § 1950.5". */
function citationTitle(head: string): string {
  const clean = head.replace(' (scraped)', '').trim()
  const corpus = clean.match(/^([A-Z]{2,6} § [\w.()]+),\s*[A-Z]{2,6}:\s*(.*)$/)
  if (!corpus) return clip(clean, 120)
  const [, citation, rest] = corpus
  return clip(rest && rest !== citation ? `${citation}: ${rest}` : citation, 120)
}

function parseSearchResults(resultText: string): ChatSource[] {
  const results: ChatSource[] = []
  let current: ChatSource | null = null
  for (const line of resultText.split('\n')) {
    const titleMatch = line.match(/^\[(\d+)\]\s+(.+)$/)
    if (titleMatch) {
      if (current && current.title) results.push(current)
      current = { url: '', title: citationTitle(titleMatch[2]) }
      continue
    }
    if (line.startsWith('URL: ') && current) {
      current.url = line.substring(5)
      continue
    }
    if (line.startsWith('Source: ') && current) {
      current.url = line.substring(8).trim()
      continue
    }
    if (line.startsWith('Description: ') && current) {
      current.description = clip(line.substring(13), 240)
      continue
    }
    if (current && !current.description && line.trim().length > 40 && !/^[A-Za-z][A-Za-z ]{0,12}: /.test(line)) {
      // First substantial line of the body: a preview, never the whole section.
      current.description = clip(line, 240)
      continue
    }
  }
  if (current && current.title) results.push(current)
  return results
}

function friendlyError(error: unknown): string {
  if (error instanceof Error) {
    if (
      error.message.includes('SARVAM_API_KEY') ||
      error.message.includes('ANTHROPIC_API_KEY') ||
      error.message.includes('not configured')
    ) {
      return 'The research service is not set up on this deployment yet. The operator needs to add the language model key before questions can be answered.'
    }
    if (error.message.includes('FIRECRAWL_API_KEY')) {
      return 'Web search is not configured on this deployment. California law search still works.'
    }
    if (error.message.includes('model')) {
      return 'The configured model is not available for this API key.'
    }
    return `Error: ${error.message}`
  }
  return 'Sorry, an error occurred while searching. Please try again.'
}

type ToolCallAcc = { id: string; name: string; args: Record<string, unknown>; result?: string }

function ThreadList({
  threads,
  currentId,
  onSelect,
  onNew,
  onDelete,
}: {
  threads: ChatThread[]
  currentId: string
  onSelect: (id: string) => void
  onNew: () => void
  onDelete: (id: string) => void
}) {
  // On a phone the list is a drawer. Choosing a thread or starting one has to
  // close it: shadcn hides the sheet's own close button, and the list items are
  // not SidebarMenuButtons, so nothing else would dismiss it and the drawer
  // stayed over the conversation.
  const { setOpenMobile, isMobile } = useSidebar()
  const closeDrawer = () => {
    if (isMobile) setOpenMobile(false)
  }
  const visible = threads.filter((t) => t.messages.length > 0)
  const conversations: ConversationEntry[] = visible.map((t) => ({
    id: t.id,
    title: t.title,
    group: 'Threads',
  }))
  return (
    <div className="flex h-full min-h-0 flex-col px-4 pb-5 pt-[calc(env(safe-area-inset-top)+1.5rem)]">
      <div className="mb-8 px-2 text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground/80">
        Threads
      </div>
      {conversations.length > 0 && (
        <ConversationList
          className="min-h-0 flex-1 overflow-y-auto [&_svg]:hidden"
          conversations={conversations}
          activeId={currentId}
          onSelect={(id) => {
            onSelect(id)
            closeDrawer()
          }}
          variant="Compact"
        />
      )}
      {visible.some(t => t.id === currentId) && <button type="button" onClick={() => { if (window.confirm('Delete this locally saved conversation?')) onDelete(currentId) }} className="mt-3 rounded-md px-2 py-2 text-left text-xs text-muted-foreground hover:bg-muted hover:text-destructive">Delete selected conversation</button>}
      <button
        type="button"
        onClick={() => {
          onNew()
          closeDrawer()
        }}
        className="mt-auto flex min-h-[4.75rem] w-full items-center gap-3 border-t border-border/50 px-2 pt-6 text-left text-base font-semibold tracking-[-0.015em] text-brand-ink transition-opacity hover:opacity-75 active:opacity-60  focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4"
      >
        <Plus aria-hidden="true" className="size-6 shrink-0 text-brand-ink " />
        <span>New chat</span>
      </button>
    </div>
  )}

export function AssistantChat() {
  const [threads, setThreads] = useState<ChatThread[]>(() => [freshThread()])
  const [currentId, setCurrentId] = useState<string | null>(null)
  const [datasets, setDatasets] = useState<DatasetInfo[]>([])
  const [loaded, setLoaded] = useState(false)
  const [keysOpen, setKeysOpen] = useState(false)
  const abortRefs = useRef(new Map<string, AbortController>())
  const threadsRef = useRef(threads)

  const current = threads.find((t) => t.id === currentId) ?? threads[0]

  useEffect(() => {
    threadsRef.current = threads
  }, [threads])

  useEffect(() => {
    fetchDatasets()
      .then(setDatasets)
      .catch(() => setDatasets([]))
  }, [])

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as Array<Record<string, unknown>>
        const restored: ChatThread[] = parsed.map((t) => {
          const messages = (t['messages'] as Array<Record<string, unknown>> | undefined) ?? []
          return {
            id: String(t['id']),
            title: String(t['title'] ?? 'New thread'),
            messages: messages.map((m) => ({
              id: String(m['id']),
              role: (m['role'] === 'assistant' ? 'assistant' : 'user') as ChatMessage['role'],
              content: (m['content'] as ChatMessagePart[] | undefined) ?? [],
              createdAt: new Date(String(m['createdAt'])),
            })),
            sources: (t['sources'] as ChatThread['sources'] | undefined) ?? {},
            errors: {},
            scope: String(t['scope'] ?? '').toUpperCase(),
            running: false,
            createdAt: Number(t['createdAt'] ?? Date.now()),
            updatedAt: Number(t['updatedAt'] ?? Date.now()),
          }
        })
        if (restored.length > 0) {
          setThreads(restored)
          const latest = [...restored].sort((a, b) => b.updatedAt - a.updatedAt)[0]
          setCurrentId(latest.id)
        }
      }
    } catch {
      /* corrupted storage */
    }
    setLoaded(true)
  }, [])

  useEffect(() => {
    if (!loaded) return
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(threads.map((t) => ({ ...t, running: false, errors: {} }))),
      )
    } catch {
      /* storage full */
    }
  }, [threads, loaded])

  const updateThread = useCallback((id: string, patch: (t: ChatThread) => ChatThread) => {
    setThreads((prev) => prev.map((t) => (t.id === id ? patch(t) : t)))
  }, [])

  const runSearch = useCallback(
    async (threadId: string, query: string, dataset: string | undefined, history: ResearchTurn[]) => {
      const assistantId = newId()
      const controller = new AbortController()
      abortRefs.current.set(threadId, controller)
      const assistantMessage: ChatMessage = {
        id: assistantId,
        role: 'assistant',
        content: [],
        createdAt: new Date(),
      }
      updateThread(threadId, (t) => ({
        ...t,
        running: true,
        messages: [...t.messages, assistantMessage],
        updatedAt: Date.now(),
      }))

      let sources: ChatSource[] = []
      const toolCalls: ToolCallAcc[] = []
      const orderedParts: ChatMessagePart[] = []
      let streamError: string | null = null

      const applyParts = () => {
        updateThread(threadId, (t) => ({
          ...t,
          messages: t.messages.map((m) => (m.id === assistantId ? { ...m, content: orderedParts } : m)),
        }))
      }

      try {
        const response = await fetch('/api/open-researcher', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...keyHeaders() },
          body: JSON.stringify({ query, dataset, history }),
          signal: controller.signal,
        })
        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}))
          throw new Error(
            (errorData as { error?: string; message?: string }).error ||
              (errorData as { message?: string }).message ||
              'Search failed',
          )
        }
        if (!response.body) throw new Error('No response stream')
        // lib/sse holds frames until they are complete and decodes multi-byte
        // characters across chunk boundaries. Parsing each chunk on its own
        // drops any frame the network splits, which truncates answers silently.
        for await (const frame of readSse(response.body)) {
          const payload = parseSseFrame(frame)
          if (!payload) continue
          let data: {
            type?: string
            event?: { type?: string; tool?: string; parameters?: Record<string, unknown>; content?: string; result?: string }
            content?: string
            error?: string
          }
          try {
            data = JSON.parse(payload)
          } catch {
            /* skip malformed SSE */
            continue
          }
          if (data.type === 'event' && data.event) {
            const event = data.event
            if (event.type === 'thinking' && event.content) {
              const previous = orderedParts[orderedParts.length - 1]
              if (previous?.type === 'reasoning') {
                previous.text += (previous.text ? '\n' : '') + event.content
              } else {
                orderedParts.push({ type: 'reasoning', text: event.content })
              }
            } else if (event.type === 'tool_call') {
              const call: ToolCallAcc = {
                id: `call-${toolCalls.length}`,
                name: toolLabel(event.tool),
                args: event.parameters ?? {},
              }
              toolCalls.push(call)
              orderedParts.push({
                type: 'tool-call',
                toolCallId: call.id,
                toolName: call.name,
                args: call.args,
              })
            } else if (event.type === 'tool_result') {
              const open = [...toolCalls].reverse().find((c) => c.name === toolLabel(event.tool) && c.result === undefined)
              if (open) {
                open.result = (event.result ?? '').length > 600 ? `${(event.result ?? '').slice(0, 600)}...` : (event.result ?? '')
                const part = orderedParts.find((p): p is Extract<ChatMessagePart, { type: 'tool-call' }> => p.type === 'tool-call' && p.toolCallId === open.id)
                if (part) part.result = open.result
              }
              if ((event.tool === 'web_search' || event.tool === 'search_california_law') && event.result) {
                const parsed = parseSearchResults(event.result)
                if (parsed.length > 0) sources = parsed
              }
            }
            applyParts()
          } else if (data.type === 'response') {
            const responseText = data.content ?? ''
            const last = orderedParts[orderedParts.length - 1]
            if (last?.type === 'text') last.text = responseText
            else if (responseText) orderedParts.push({ type: 'text', text: responseText })
            applyParts()
          } else if (data.type === 'error') {
            streamError = data.error ?? 'The research request failed.'
          }
        }
        if (streamError) throw new Error(streamError)
      } catch (error) {
        if (controller.signal.aborted) {
          updateThread(threadId, (t) => ({ ...t, running: false, updatedAt: Date.now() }))
          return
        }
        const message = friendlyError(error)
        if (
          error instanceof Error &&
          (error.message.includes('not configured') ||
            error.message.includes('API_KEY') ||
            error.message.includes('Add your key'))
        ) {
          setKeysOpen(true)
        }
        updateThread(threadId, (t) => ({
          ...t,
          running: false,
          errors: { ...t.errors, [assistantId]: message },
          updatedAt: Date.now(),
        }))
        return
      }

      updateThread(threadId, (t) => ({
        ...t,
        running: false,
        sources: { ...t.sources, [assistantId]: sources },
        updatedAt: Date.now(),
      }))
    },
    [updateThread],
  )

  const sendText = useCallback(
    (threadId: string, text: string) => {
      const trimmed = text.trim()
      if (!trimmed) return
      const thread = threadsRef.current.find((t) => t.id === threadId)
      if (!thread || thread.running) return
      const userMessage: ChatMessage = {
        id: newId(),
        role: 'user',
        content: [{ type: 'text', text: trimmed }],
        createdAt: new Date(),
      }
      updateThread(threadId, (t) => ({
        ...t,
        title: t.title === 'New thread' ? threadTitle(trimmed) : t.title,
        messages: [...t.messages, userMessage],
        updatedAt: Date.now(),
      }))
      runSearch(threadId, trimmed, thread.scope || undefined, conversationContext(thread.messages))
    },
    [runSearch, updateThread],
  )

  const cancelRun = useCallback(
    (threadId: string) => {
      abortRefs.current.get(threadId)?.abort()
      abortRefs.current.delete(threadId)
      updateThread(threadId, (t) => ({ ...t, running: false, updatedAt: Date.now() }))
    },
    [updateThread],
  )

  const reloadThread = useCallback(
    (threadId: string) => {
      const thread = threadsRef.current.find((t) => t.id === threadId)
      if (!thread || thread.running) return
      const lastUserIdx = [...thread.messages].reverse().findIndex((m) => m.role === 'user')
      if (lastUserIdx === -1) return
      const userMessage = thread.messages[thread.messages.length - 1 - lastUserIdx]
      const userText = userMessage.content
        .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
        .map((p) => p.text)
        .join('')
      const removedIds = new Set(thread.messages.slice(thread.messages.length - lastUserIdx).map((m) => m.id))
      updateThread(threadId, (t) => {
        const sources = { ...t.sources }
        const errors = { ...t.errors }
        for (const id of removedIds) {
          delete sources[id]
          delete errors[id]
        }
        return {
          ...t,
          messages: t.messages.slice(0, thread.messages.length - lastUserIdx),
          sources,
          errors,
          updatedAt: Date.now(),
        }
      })
      runSearch(threadId, userText, thread.scope || undefined, conversationContext(thread.messages.slice(0, thread.messages.length - 1 - lastUserIdx)))
    },
    [runSearch, updateThread],
  )

  const newThread = useCallback(() => {
    const thread = freshThread()
    setThreads((prev) => [thread, ...prev])
    setCurrentId(thread.id)
  }, [])

  const deleteThread = useCallback(
    (threadId: string) => {
      abortRefs.current.get(threadId)?.abort()
      abortRefs.current.delete(threadId)
      setThreads((prev) => {
        const next = prev.filter((t) => t.id !== threadId)
        if (next.length === 0) return [freshThread()]
        if (threadId === current.id) {
          setCurrentId(next[0].id)
        }
        return next
      })
    },
    [current.id],
  )

  const sidebarProps = {
    threads,
    currentId: current.id,
    onSelect: (id: string) => {
      setCurrentId(id)
    },
    onNew: newThread,
    onDelete: deleteThread,
  }

  return (
    <SidebarProvider defaultOpen={false} className="flex min-h-0 flex-1 flex-col [--sidebar-width:22rem] [--sidebar-width-mobile:min(92vw,24rem)]">
      <div className="flex h-full min-h-0 w-full flex-1">
        <Sidebar side="left" collapsible="offcanvas" className="w-[var(--sidebar-width)] border-r border-black/[0.08] dark:border-white/[0.09]">
          <ThreadList {...sidebarProps} />
        </Sidebar>
        <SidebarInset className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-3 border-b border-border/60 bg-background/95 px-4 sm:px-6">
            <SidebarTrigger aria-label="Open conversation history"
              className="grid size-10 shrink-0 place-items-center rounded-lg border border-border/70 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground" />
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand text-brand-foreground">
                <Scale className="size-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <div className="truncate text-[16px] font-semibold leading-5 tracking-tight">California Law</div>
                <div className="hidden text-xs leading-4 text-muted-foreground sm:block">Independent legal research</div>
              </div>
            </div>
            <nav aria-label="Research sections" className="ml-auto hidden items-center gap-1 lg:flex">
              <Link className="inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground" href="/corpus"><BookOpen className="size-4" aria-hidden="true" /> Sources</Link>
              <Link className="inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground" href="/method"><FileSearch className="size-4" aria-hidden="true" /> Method</Link>
              <button type="button" onClick={() => setKeysOpen(true)} className="inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"><KeyRound className="size-4" aria-hidden="true" /> Keys</button>
            </nav>
            <button type="button" onClick={newThread}
              className="ml-auto lg:ml-1 inline-flex shrink-0 items-center gap-2 rounded-lg border border-border/70 px-3 py-2 text-sm font-medium transition-colors hover:bg-muted"
              aria-label="Start a new chat">
              <Plus className="size-4" aria-hidden="true" /> <span className="hidden sm:inline">New chat</span>
            </button>
          </header>
          <ResearchRuntimeProvider
            key={current.id}
            messages={current.messages}
            running={current.running}
            onSend={(text) => sendText(current.id, text)}
            onCancel={() => cancelRun(current.id)}
            onReload={() => reloadThread(current.id)}
          >
            <Gemini
              onOpenKeys={() => setKeysOpen(true)}
              datasets={datasets}
              scope={current.scope}
              onScopeChange={(scope) =>
                updateThread(current.id, (t) => ({ ...t, scope, updatedAt: Date.now() }))
              }
            />
          </ResearchRuntimeProvider>
        </SidebarInset>
      </div>
      <ApiKeyDialog
        open={keysOpen}
        onOpenChange={setKeysOpen}
      />
    </SidebarProvider>
  )
}
