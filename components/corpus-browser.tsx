'use client'

import { useEffect, useRef, useState } from 'react'
import { Alert, Accordion, AccordionDetails, AccordionSummary, Box, Button, Card, CardContent, Chip, CircularProgress, Container, Divider, IconButton, InputAdornment, LinearProgress, Paper, Stack, TextField, Typography } from '@mui/material'
import SearchIcon from '@mui/icons-material/Search'
import OpenInNewIcon from '@mui/icons-material/OpenInNew'
import MenuBookOutlinedIcon from '@mui/icons-material/MenuBookOutlined'
import ClearIcon from '@mui/icons-material/Clear'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import DownloadOutlinedIcon from '@mui/icons-material/DownloadOutlined'
import { fetchDatasets, groupDatasets, displayTitle, displayNameFor, type DatasetInfo } from '@/components/corpus/datasets'

interface CorpusHit {
  dataset: string
  citation: string
  title: string
  url?: string
  snippet: string
  text: string
  fullLength: number
  recordId?: string
  versionStatus?: string
  history?: string
}

function sourceLink(url?: string) {
  try {
    const parsed = new URL(url ?? '')
    return ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password ? parsed.href : undefined
  } catch { return undefined }
}

function ResultCard({ hit }: { hit: CorpusHit }) {
  const link = sourceLink(hit.url)
  const citation = hit.citation || displayTitle(hit.title) || 'Untitled record'
  return <Card variant="outlined">
    <CardContent>
      <Stack direction="row" spacing={1} useFlexGap sx={{flexWrap:'wrap'}}>
        <Chip label={displayNameFor(hit.dataset)} color="primary" size="small"/>
        <Chip label="Bundled record" variant="outlined" size="small"/>
      </Stack>
      <Typography component="h3" variant="h6" sx={{mt:2}}>{citation}</Typography>
      {hit.title&&hit.title!==hit.citation&&<Typography variant="body2" color="text.secondary">{displayTitle(hit.title)}</Typography>}
      <Typography sx={{mt:2,whiteSpace:'pre-line',fontFamily:'"Source Serif 4", Georgia, serif',lineHeight:1.7}}>{hit.snippet}</Typography>
      {(hit.history||hit.versionStatus)&&<Alert severity="info" variant="outlined" sx={{mt:2}}><Typography variant="body2">{hit.history}</Typography>{hit.versionStatus&&<Typography variant="body2">{hit.versionStatus}</Typography>}</Alert>}
      <Divider sx={{my:2}}/>
      <Stack direction="row" spacing={1.5} useFlexGap sx={{alignItems:'center',flexWrap:'wrap'}}>
        {link&&<Button href={link} target="_blank" rel="noopener noreferrer" variant="outlined" size="small" endIcon={<OpenInNewIcon/>}>Open source</Button>}
        {hit.recordId&&<Typography variant="caption" color="text.secondary" sx={{fontFamily:'monospace',overflowWrap:'anywhere'}}>{hit.recordId}</Typography>}
      </Stack>
      {hit.text&&<Accordion variant="outlined" disableGutters sx={{mt:2,'&:before':{display:'none'}}}>
        <AccordionSummary expandIcon={<ExpandMoreIcon/>}>Read {hit.fullLength>hit.text.length?'retrieved excerpt':'record text'}</AccordionSummary>
        <AccordionDetails><Typography sx={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',fontFamily:'"Source Serif 4", Georgia, serif',lineHeight:1.7}}>{hit.text}</Typography>{hit.fullLength>hit.text.length&&<Typography variant="caption" color="text.secondary">Excerpt only. Open the linked source or export the complete dataset.</Typography>}</AccordionDetails>
      </Accordion>}
    </CardContent>
  </Card>
}

export function CorpusBrowser() {
  const [datasets, setDatasets] = useState<DatasetInfo[]>([])
  const [selected, setSelected] = useState('')
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<CorpusHit[] | null>(null)
  const [submitted, setSubmitted] = useState<{ query: string; scope: string } | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [indexError, setIndexError] = useState(false)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    let mounted = true
    fetchDatasets().then(data => { if (mounted) setDatasets(data) })
      .catch(() => { if (mounted) setIndexError(true) })
    return () => { mounted = false; abortRef.current?.abort() }
  }, [])

  const selectedInfo = datasets.find(d => d.code === selected)
  const total = datasets.reduce((sum, d) => sum + d.rows, 0)

  async function runSearch(e: React.FormEvent) {
    e.preventDefault()
    if (!query.trim()) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const request = { query: query.trim(), scope: selectedInfo?.name ?? 'All sources' }
    setSubmitted(request)
    setLoading(true)
    setError('')
    setHits(null)
    try {
      const params = new URLSearchParams({ q: request.query, limit: '25' })
      if (selected) params.set('dataset', selected.toUpperCase())
      const res = await fetch('/api/corpus-search?' + params, { signal: controller.signal })
      const data = await res.json()
      if (!res.ok || !Array.isArray(data.hits)) throw new Error(data.error || 'Search is temporarily unavailable.')
      if (!controller.signal.aborted) setHits(data.hits)
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : 'Search failed. Please retry.')
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }

  return <Box sx={{bgcolor:'background.default',minHeight:'calc(100vh - 64px)',py:{xs:3,md:5}}}>
    <Container maxWidth="xl">
      <Stack spacing={3}>
        <Paper variant="outlined" sx={{p:{xs:2.5,md:4}}}>
          <Stack direction={{xs:'column',md:'row'}} spacing={3} sx={{alignItems:{md:'center'}}}>
            <Box sx={{flex:1}}>
              <Typography variant="overline" color="primary.main">Research library</Typography>
              <Typography component="h1" variant="h4" sx={{mt:.5,fontSize:{xs:'1.85rem',md:'2.5rem'}}}>California legal sources</Typography>
              <Typography color="text.secondary" sx={{mt:1,maxWidth:660}}>Search the actual text and records without an AI-generated answer. Check linked authorities for current law.</Typography>
            </Box>
            {datasets.length>0&&<Stack direction="row" spacing={3} divider={<Divider orientation="vertical" flexItem/>}>
              <Box><Typography variant="h5">{total.toLocaleString()}</Typography><Typography variant="caption" color="text.secondary">Records</Typography></Box>
              <Box><Typography variant="h5">{datasets.length}</Typography><Typography variant="caption" color="text.secondary">Collections</Typography></Box>
            </Stack>}
          </Stack>
        </Paper>
        <Box sx={{display:'grid',gap:3,gridTemplateColumns:{xs:'1fr',lg:'300px minmax(0,1fr)'},alignItems:'start'}}>
          <Stack component="aside" aria-label="Source filters" spacing={2} sx={{position:{lg:'sticky'},top:88}}>
            <Card variant="outlined">
              <CardContent><Stack spacing={2}>
                <Stack direction="row" spacing={1} sx={{alignItems:'center'}}><MenuBookOutlinedIcon color="primary"/><Typography variant="subtitle1" sx={{fontWeight:600}}>Search scope</Typography></Stack>
                <TextField select fullWidth size="small" label="Collection" id="corpus-scope" value={selected} onChange={e=>setSelected(e.target.value)} slotProps={{select:{native:true},inputLabel:{shrink:true}}}>
                  <option value="">All California sources</option>
                  {groupDatasets(datasets).map(({group,items})=><optgroup key={group} label={group}>{items.map(d=><option key={d.code} value={d.code}>{d.name}</option>)}</optgroup>)}
                </TextField>
                {indexError&&<Alert severity="warning">The collection index could not load. You can still search all sources.</Alert>}
                {selectedInfo?<><Divider/><Typography variant="subtitle2">{selectedInfo.name}</Typography><Typography variant="body2" color="text.secondary">{selectedInfo.rows.toLocaleString()} records · bundled snapshot</Typography>
                  <Stack direction="row" spacing={1} sx={{alignItems:'center'}}><DownloadOutlinedIcon fontSize="small"/><Typography variant="subtitle2">Export collection</Typography></Stack>
                  <Box sx={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:1}}>{['jsonl','json','csv','md'].map(format=><Button key={format} variant="outlined" size="small" href={'/api/corpus-export?dataset='+encodeURIComponent(selectedInfo.code)+'&format='+format}>{format==='md'?'Markdown':format.toUpperCase()}</Button>)}</Box>
                </>:<Typography variant="body2" color="text.secondary">Select a collection to narrow results and access complete dataset exports.</Typography>}
              </Stack></CardContent>
            </Card>
            <Alert severity="info" variant="outlined" sx={{bgcolor:'background.paper'}}>
              <Typography variant="subtitle2">Authority and currency</Typography>
              <Typography variant="body2" sx={{mt:.5}}>Imported records are not confirmation that the law is still in force.</Typography>
              <Button href="/method" size="small" endIcon={<OpenInNewIcon/>} sx={{mt:1}}>Research method</Button>
            </Alert>
          </Stack>
          <Stack component="section" aria-label="Search results" spacing={2} sx={{minWidth:0}}>
            <Paper component="form" variant="outlined" onSubmit={runSearch} sx={{p:2}}>
              <Stack direction={{xs:'column',sm:'row'}} spacing={1.5}>
                <TextField fullWidth size="small" id="corpus-query" label="Search the selected legal sources" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Section, citation, or legal topic" slotProps={{htmlInput:{maxLength:400},input:{startAdornment:<InputAdornment position="start"><SearchIcon/></InputAdornment>,endAdornment:query?<InputAdornment position="end"><IconButton aria-label="Clear search query" onClick={()=>setQuery('')} edge="end"><ClearIcon/></IconButton></InputAdornment>:undefined}}}/>
                <Button variant="contained" type="submit" disabled={!query.trim()||loading} startIcon={loading?<CircularProgress size={17} color="inherit"/>:<SearchIcon/>}>Search</Button>
              </Stack>
            </Paper>
            <Typography component="div" role="status" aria-live="polite" variant="body2" color="text.secondary">{loading?'Searching the collection…':submitted&&hits?`${hits.length} results for “${submitted.query}” · ${submitted.scope}`:'Search by a specific citation for the most precise results.'}</Typography>
            {loading&&<LinearProgress aria-label="Searching"/>}
            {error&&<Alert severity="error">{error}</Alert>}
            {!loading&&!error&&hits===null&&<Card variant="outlined"><CardContent sx={{textAlign:'center',py:6}}>
              <MenuBookOutlinedIcon color="primary" sx={{fontSize:40}}/><Typography component="h2" variant="h6" sx={{mt:2}}>Find the authority behind your research</Typography><Typography variant="body2" color="text.secondary" sx={{mt:1}}>Try a citation or a court rule number.</Typography>
              <Stack direction="row" spacing={1} useFlexGap sx={{justifyContent:'center',flexWrap:'wrap',mt:2}}><Chip clickable label="Family Code 6320" onClick={()=>setQuery('Family Code 6320')}/><Chip clickable label="CACI 400" onClick={()=>setQuery('CACI 400')}/></Stack>
            </CardContent></Card>}
            {hits?.length===0&&<Alert severity="info"><Typography variant="subtitle2">No matching records</Typography>Check the citation, broaden the scope, or use different search terms.</Alert>}
            {hits&&hits.length>0&&<Stack component="ul" spacing={2} sx={{listStyle:'none',p:0,m:0}}>{hits.map((hit,i)=><Box component="li" key={hit.recordId||hit.dataset+'-'+hit.citation+'-'+i}><ResultCard hit={hit}/></Box>)}</Stack>}
          </Stack>
        </Box>
      </Stack>
    </Container>
  </Box>
}
