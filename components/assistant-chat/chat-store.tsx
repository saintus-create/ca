'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { AppBar, Box, Button, Divider, Drawer, IconButton, List, ListItemButton, ListItemText, Stack, Toolbar, Tooltip, Typography, useMediaQuery } from '@mui/material'
import { useTheme } from '@mui/material/styles'
import AddIcon from '@mui/icons-material/Add'
import MenuOpenIcon from '@mui/icons-material/MenuOpen'
import HistoryIcon from '@mui/icons-material/History'
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined'
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined'
import { Brand, NavigationLinks, ThemeToggle, MoreMenu } from '@/components/material-navigation'
import { ResearchRuntimeProvider } from '@/components/assistant-ui/research-runtime'
import { Gemini } from '@/components/assistant-ui/gemini'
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

const DRAWER_WIDTH = 292
function ThreadList({threads,currentId,onSelect,onNew,onDelete}: {
  threads: ChatThread[]
  currentId: string
  onSelect: (id: string) => void
  onNew: () => void
  onDelete: (id: string) => void
}) {
  const visible=threads.filter(t=>t.messages.length>0)
  return <Stack sx={{height:'100%',p:2,minHeight:0}} spacing={2}>
    <Button variant="contained" fullWidth startIcon={<AddIcon/>} onClick={onNew}>New research</Button>
    <Divider/>
    <Stack direction="row" spacing={1} sx={{alignItems:'center'}}>
      <HistoryIcon fontSize="small" color="action"/><Typography variant="overline" color="text.secondary">Research history</Typography>
    </Stack>
    <List component="nav" dense disablePadding sx={{overflowY:'auto',flex:1}} aria-label="Conversation history">
      {visible.length===0 && <Typography variant="body2" color="text.secondary" sx={{px:1}}>Your saved research threads will appear here.</Typography>}
      {visible.map(t=><ListItemButton key={t.id} selected={t.id===currentId} onClick={()=>onSelect(t.id)} sx={{borderRadius:1,mb:.5}}>
        <ListItemText primary={t.title} slotProps={{primary:{noWrap:true}}} secondary={new Date(t.updatedAt).toLocaleDateString()} />
      </ListItemButton>)}
    </List>
    {visible.some(t=>t.id===currentId)&&<Button color="error" startIcon={<DeleteOutlineIcon/>} onClick={()=>{if(window.confirm('Delete this locally saved conversation?'))onDelete(currentId)}}>Delete selected conversation</Button>}
    <Divider/>
    <Typography variant="caption" color="text.secondary">Conversation history is stored in this browser.</Typography>
  </Stack>
}

export function AssistantChat() {
  const [threads, setThreads] = useState<ChatThread[]>(() => [freshThread()])
  const [currentId, setCurrentId] = useState<string | null>(null)
  const [datasets, setDatasets] = useState<DatasetInfo[]>([])
  const [loaded, setLoaded] = useState(false)
  const [keysOpen, setKeysOpen] = useState(false)
  const [desktopOpen,setDesktopOpen] = useState(true)
  const [mobileOpen,setMobileOpen] = useState(false)
  const theme=useTheme()
  const isDesktop=useMediaQuery(theme.breakpoints.up('md'))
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
      setMobileOpen(false)
    },
    onNew: () => {newThread();setMobileOpen(false)},
    onDelete: deleteThread,
  }

  return (
    <Box sx={{height:'100%',minHeight:0,display:'flex',flexDirection:'column',bgcolor:'background.default',color:'text.primary'}}>
      <AppBar position="static" color="default" elevation={0} sx={{bgcolor:'background.paper',borderBottom:1,borderColor:'divider'}}>
        <Toolbar sx={{gap:{xs:.5,sm:1.5},px:{xs:1,sm:3}}}>
          <Tooltip title="Conversation history"><IconButton aria-label="Open conversation history" aria-expanded={isDesktop?desktopOpen:mobileOpen} onClick={()=>isDesktop?setDesktopOpen(!desktopOpen):setMobileOpen(true)}><MenuOpenIcon/></IconButton></Tooltip>
          <Brand/>
          <Box sx={{flex:1}}/>
          <NavigationLinks/>
          <Button startIcon={<SettingsOutlinedIcon/>} onClick={()=>setKeysOpen(true)} color="inherit" sx={{display:{xs:'none',lg:'inline-flex'}}}>API keys</Button>
          <ThemeToggle/>
          <MoreMenu onOpenKeys={()=>setKeysOpen(true)}/>
          <Button variant="contained" onClick={newThread} aria-label="Start a new chat" sx={{minWidth:{xs:40,sm:100},px:{xs:1,sm:2}}}><AddIcon/><Box component="span" sx={{display:{xs:'none',sm:'inline'},ml:.5}}>New chat</Box></Button>
        </Toolbar>
      </AppBar>
      <Box sx={{display:'flex',flex:1,minHeight:0,overflow:'hidden'}}>
        {isDesktop && desktopOpen && <Drawer variant="permanent" sx={{width:DRAWER_WIDTH,flexShrink:0,'& .MuiDrawer-paper':{width:DRAWER_WIDTH,position:'relative',height:'100%',boxSizing:'border-box'}}}><ThreadList {...sidebarProps}/></Drawer>}
        <Drawer open={!isDesktop&&mobileOpen} onClose={()=>setMobileOpen(false)} ModalProps={{keepMounted:false}} sx={{'& .MuiDrawer-paper':{width:'min(88vw,320px)'}}}><ThreadList {...sidebarProps}/></Drawer>
        <Box sx={{display:'flex',flexDirection:'column',flex:1,minWidth:0,minHeight:0,overflow:'hidden'}}>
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
        </Box>
      </Box>
      <ApiKeyDialog
        open={keysOpen}
        onOpenChange={setKeysOpen}
      />
    </Box>
  )
}
