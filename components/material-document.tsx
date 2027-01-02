'use client'

import { Box, Container, Paper } from '@mui/material'
import type { ReactNode } from 'react'

/** Uniform reading surface for long-form legal documentation. */
export function MaterialDocument({ children }: { children: ReactNode }) {
  return <Box component="main" sx={{bgcolor:'background.default',py:{xs:3,md:5}}}>
    <Container maxWidth="md">
      <Paper variant="outlined" sx={{p:{xs:2.5,sm:4,md:5},color:'text.primary',
        '& h1, & h2, & h3':{color:'text.primary'},
        '& p, & li':{color:'text.secondary'},
        '& a':{color:'primary.main'},
      }}>{children}</Paper>
    </Container>
  </Box>
}
