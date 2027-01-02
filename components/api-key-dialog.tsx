'use client'

// Where a visitor pastes their own API key.
//
// The alternative is an environment variable, which needs a redeploy before the
// app can answer anything. A key entered here is stored in this browser only,
// sent as a header with each request, and used for that request alone.

import { useEffect, useState } from 'react'
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, IconButton, MenuItem, Stack, TextField } from '@mui/material'
import CloseIcon from '@mui/icons-material/Close'
import {
  readCloudflareAccount,
  readFirecrawlKey,
  readLlmKey,
  readLlmProvider,
  saveKeys,
  type BrowserProvider,
} from '@/lib/browser-keys'

export interface ApiKeyDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Called after the keys are saved, so the caller can retry or update state. */
  onSaved?: () => void
}

const PROVIDERS: Array<{ value: BrowserProvider; label: string }> = [
  { value: 'sarvam', label: 'Sarvam AI (default)' },
  { value: 'cloudflare', label: 'Cloudflare Workers AI' },
  { value: 'venice', label: 'Venice (uncensored)' },
  { value: 'anthropic', label: 'Anthropic (Claude)' },
  { value: 'orchestrate', label: 'IBM watsonx Orchestrate' },
  { value: 'openrouter', label: 'OpenRouter (any model)' },
  { value: 'mistral', label: 'Mistral AI' },
  { value: 'vercel', label: 'Vercel AI Gateway' },
]

export function ApiKeyDialog({ open, onOpenChange, onSaved }: ApiKeyDialogProps) {
  const [llmKey, setLlmKey] = useState('')
  const [provider, setProvider] = useState<BrowserProvider | ''>('')
  const [firecrawlKey, setFirecrawlKey] = useState('')
  const [accountId, setAccountId] = useState('')
  // Result of asking the provider whether the typed key works.
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)

  // Read the stored values when the dialog opens, not during render, so the
  // server and the first client render agree.
  useEffect(() => {
    if (!open) return
    setLlmKey(readLlmKey())
    setProvider(readLlmProvider())
    setFirecrawlKey(readFirecrawlKey())
    setAccountId(readCloudflareAccount())
  }, [open])

  const testKey = async () => {
    if (!llmKey.trim()) {
      setTestResult({ ok: false, message: 'Enter a key first.' })
      return
    }
    setTesting(true)
    setTestResult(null)
    try {
      const response = await fetch('/api/check-key', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apiKey: llmKey.trim(),
          provider: provider || 'sarvam',
          accountId: accountId.trim(),
        }),
      })
      const data = (await response.json()) as {
        ok?: boolean
        model?: string
        error?: string
      }
      setTestResult(
        data.ok
          ? { ok: true, message: `Works. The provider answered with ${data.model}.` }
          : { ok: false, message: data.error || 'The key did not work.' },
      )
    } catch {
      setTestResult({ ok: false, message: 'Could not reach the app to run the test.' })
    } finally {
      setTesting(false)
    }
  }

  const save = () => {
    const saved = saveKeys({ llmKey, provider, firecrawlKey, cloudflareAccount: accountId })
    if (!saved) {
      setTestResult({
        ok: false,
        message: 'This browser blocked local storage. The key was not saved; enable site storage and try again.',
      })
      return
    }
    onSaved?.()
    onOpenChange(false)
  }

  const clear = () => {
    saveKeys({ llmKey: '', provider: '', firecrawlKey: '', cloudflareAccount: '' })
    setLlmKey('')
    setProvider('')
    setFirecrawlKey('')
    setAccountId('')
    setTestResult(null)
    onSaved?.()
  }

  return (
    <Dialog open={open} onClose={()=>onOpenChange(false)} fullWidth maxWidth="sm" aria-labelledby="api-keys-title">
      <DialogTitle sx={{display:'flex',justifyContent:'space-between',alignItems:'center'}}><span id="api-keys-title">API keys</span><IconButton aria-label="Close API keys" onClick={()=>onOpenChange(false)}><CloseIcon/></IconButton></DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2.5}>
          <DialogContentText>Keys are saved in this browser and sent with each request. Corpus research works without an AI key.</DialogContentText>
          <TextField select label="Provider" id="llm-provider" value={provider||'sarvam'} onChange={e=>{setProvider(e.target.value as BrowserProvider);setTestResult(null)}} fullWidth>
            {PROVIDERS.map(option=><MenuItem key={option.value} value={option.value}>{option.label}</MenuItem>)}
          </TextField>
          {provider==='cloudflare'&&<TextField label="Cloudflare account ID" id="cf-account" autoComplete="off" value={accountId} onChange={e=>{setAccountId(e.target.value);setTestResult(null)}} helperText="From the Workers AI dashboard; select a tool-capable model." fullWidth/>}
          <TextField label="Language model key" id="llm-key" type="password" autoComplete="off" value={llmKey} onChange={e=>{
            const value=e.target.value;setLlmKey(value);setTestResult(null);
            if(value.trim().startsWith('cfat_'))setProvider('cloudflare')
            else if(value.trim().startsWith('sk-ant-'))setProvider('anthropic')
            else if(value.trim().startsWith('sk-or-'))setProvider('openrouter')
            else if(value.trim().startsWith('vck_'))setProvider('vercel')
          }} helperText="Select the provider that issued your key. Recognized key prefixes are detected automatically." fullWidth/>
          {testResult&&<Alert severity={testResult.ok?'success':'error'} role="status">{testResult.message}</Alert>}
          <TextField label="Firecrawl key (optional)" id="firecrawl-key" type="password" autoComplete="off" value={firecrawlKey} onChange={e=>setFirecrawlKey(e.target.value)} helperText="Only needed for live web search." fullWidth/>
          <Alert severity="info" variant="outlined">Browser-stored keys are accessible to scripts running on this site. Use your own trusted device. Shared server credentials should be configured by the operator with appropriate access controls.</Alert>
        </Stack>
      </DialogContent>
      <DialogActions sx={{flexWrap:'wrap',gap:1}}>
        <Button color="inherit" onClick={clear}>Clear</Button>
        <Button variant="outlined" onClick={testKey} disabled={testing}>{testing?'Testing…':'Test key'}</Button>
        <Button color="inherit" onClick={()=>onOpenChange(false)}>Cancel</Button>
        <Button variant="contained" onClick={save}>Save</Button>
      </DialogActions>
    </Dialog>
  )
}
