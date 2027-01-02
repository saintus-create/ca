'use client'
import { Box, Container, Divider, Link, Stack, Typography } from '@mui/material'
export function SiteFooter() {
  return <Box component="footer" sx={{bgcolor:'background.paper',borderTop:1,borderColor:'divider',py:4}}>
    <Container maxWidth="lg"><Stack spacing={2}>
      <Stack component="nav" aria-label="Footer links" direction="row" spacing={3} useFlexGap sx={{flexWrap:'wrap'}}>
        <Link href="/corpus" underline="hover">Codes &amp; sources</Link>
        <Link href="https://github.com/saintus-create/ca" underline="hover">GitHub</Link>
        <Link href="https://leginfo.legislature.ca.gov/" underline="hover">Official LegInfo</Link>
      </Stack><Divider/>
      <Typography variant="body2" color="text.secondary">Independent research tool, not an official California government site. Verify the cited authority with <Link href="https://leginfo.legislature.ca.gov/">official LegInfo</Link>.</Typography>
    </Stack></Container>
  </Box>
}
