'use client'

import { AppRouterCacheProvider } from '@mui/material-nextjs/v15-appRouter'
import { CssBaseline, GlobalStyles } from '@mui/material'
import { createTheme, ThemeProvider } from '@mui/material/styles'
import type { ReactNode } from 'react'

// Material UI's standard components and color schemes are the design system.
// The only brand inputs are the institutional blue and local Public Sans.
const theme = createTheme({
  cssVariables: { colorSchemeSelector: 'class' },
  colorSchemes: {
    light: {
      palette: {
        primary: { main: '#24476b' },
        background: { default: '#f7f8fa', paper: '#ffffff' },
        text: { primary: '#182438', secondary: '#49566a' },
      },
    },
    dark: {
      palette: {
        primary: { main: '#9abce1', contrastText: '#14263b' },
        error: { main: '#ff8b85' },
        background: { default: '#111721', paper: '#1b2432' },
        text: { primary: '#f0f4fa', secondary: '#c0cbdb' },
      },
    },
  },
  typography: {
    fontFamily: '"Public Sans Variable", "Public Sans", Arial, sans-serif',
    h4: { fontWeight: 650 },
    h5: { fontWeight: 650 },
    h6: { fontWeight: 600 },
    button: { textTransform: 'none', fontWeight: 600 },
  },
  components: {
    MuiButton: { defaultProps: { disableElevation: true } },
    MuiPaper: { defaultProps: { elevation: 0 } },
  },
})

export function MaterialTheme({ children }: { children: ReactNode }) {
  return <AppRouterCacheProvider options={{ enableCssLayer: true }}>
    <GlobalStyles styles="@layer theme, base, mui, components, utilities;" />
    <ThemeProvider theme={theme} defaultMode="system" modeStorageKey="theme">
      <CssBaseline />
      {children}
    </ThemeProvider>
  </AppRouterCacheProvider>
}
