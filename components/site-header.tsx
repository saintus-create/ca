'use client'
import { useState } from 'react'
import { AppBar, Toolbar, Box, Button } from '@mui/material'
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined'
import { ApiKeyDialog } from '@/components/api-key-dialog'
import { Brand, NavigationLinks, ThemeToggle, MoreMenu } from '@/components/material-navigation'

export function SiteHeader() {
  const [keysOpen,setKeysOpen] = useState(false)
  return <>
    <AppBar position="sticky" color="default" elevation={0} sx={{bgcolor:'background.paper',borderBottom:1,borderColor:'divider'}}>
      <Toolbar sx={{gap:1.5}}>
        <Brand/>
        <Box sx={{flexGrow:1}}/>
        <NavigationLinks/>
        <Button onClick={()=>setKeysOpen(true)} color="inherit" startIcon={<SettingsOutlinedIcon/>} sx={{display:{xs:'none',lg:'inline-flex'}}}>API keys</Button>
        <ThemeToggle/>
        <MoreMenu onOpenKeys={()=>setKeysOpen(true)}/>
      </Toolbar>
    </AppBar>
    <ApiKeyDialog open={keysOpen} onOpenChange={setKeysOpen}/>
  </>
}
