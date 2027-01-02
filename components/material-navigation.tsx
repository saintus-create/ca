'use client'
import { useState } from 'react'
import { Box, Button, Divider, IconButton, Menu, MenuItem, Stack, Tooltip, Typography } from '@mui/material'
import { useColorScheme } from '@mui/material/styles'
import MenuIcon from '@mui/icons-material/Menu'
import BalanceIcon from '@mui/icons-material/Balance'
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined'
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined'
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined'
import { usePathname } from 'next/navigation'

export function Brand() {
  return <Stack direction="row" spacing={1.25} component="a" href="/" sx={{alignItems:'center',color:'text.primary',textDecoration:'none',minWidth:0}}>
    <Box sx={{ bgcolor:'primary.main',color:'primary.contrastText', width:40,height:40,display:'grid',placeItems:'center',borderRadius:1, flexShrink:0}}><BalanceIcon fontSize="small"/></Box>
    <Box sx={{minWidth:0}}><Typography variant="subtitle1" noWrap sx={{fontWeight:700,lineHeight:1.3}}>California Law</Typography><Typography variant="caption" color="text.secondary" sx={{display:{xs:'none',sm:'block'}}}>Independent legal research</Typography></Box>
  </Stack>
}

const nav = [{name:'Research',href:'/'},{name:'Sources',href:'/corpus'},{name:'Method',href:'/method'}]
export function NavigationLinks() {
  const pathname = usePathname()
  return <Stack direction="row" spacing={.5} component="nav" aria-label="Main navigation" sx={{display:{xs:'none',md:'flex'}}}>
    {nav.map(x => <Button key={x.href} href={x.href} color={pathname===x.href?'primary':'inherit'} variant={pathname===x.href?'outlined':'text'} aria-current={pathname===x.href?'page':undefined}>{x.name}</Button>)}
  </Stack>
}
export function ThemeToggle() {
  const { mode, systemMode, setMode } = useColorScheme()
  const dark = mode === 'dark' || (mode==='system' && systemMode==='dark')
  return <Tooltip title={dark?'Light mode':'Dark mode'}><IconButton aria-label="Toggle color theme" onClick={()=>setMode(dark?'light':'dark')} color="inherit">{dark?<LightModeOutlinedIcon/>:<DarkModeOutlinedIcon/>}</IconButton></Tooltip>
}
export function MoreMenu({onOpenKeys}:{onOpenKeys:()=>void}) {
  const [anchor,setAnchor] = useState<HTMLElement|null>(null)
  return <>
    <Tooltip title="Menu"><IconButton aria-label="Menu" aria-haspopup="menu" aria-expanded={!!anchor} onClick={e=>setAnchor(e.currentTarget)} color="inherit"><MenuIcon/></IconButton></Tooltip>
    <Menu anchorEl={anchor} open={!!anchor} onClose={()=>setAnchor(null)} anchorOrigin={{vertical:'bottom',horizontal:'right'}} transformOrigin={{vertical:'top',horizontal:'right'}}>
      {[...nav,{name:'Search the web',href:'/search'},{name:'Compliance requirements',href:'/compliance'},{name:'Provider status',href:'/status'},{name:'FAQ',href:'/faq'}].map(x=><MenuItem key={x.href} component="a" href={x.href} onClick={()=>setAnchor(null)}>{x.name}</MenuItem>)}
      <Divider/>
      <MenuItem onClick={()=>{setAnchor(null);onOpenKeys()}}><SettingsOutlinedIcon fontSize="small" sx={{mr:1.5}}/>API keys</MenuItem>
      <MenuItem component="a" href="https://leginfo.legislature.ca.gov/" target="_blank" rel="noreferrer">Official LegInfo</MenuItem>
      <MenuItem component="a" href="https://github.com/saintus-create/ca" target="_blank" rel="noreferrer">GitHub</MenuItem>
    </Menu>
  </>
}
