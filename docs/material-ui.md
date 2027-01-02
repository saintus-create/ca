# Interface design system

The California Law user interface uses **Material UI** components and MUI's
Next.js App Router integration. The application theme is defined in
`components/material-theme.tsx`; color modes, typography, component defaults,
and responsive breakpoints are all provided by MUI.

The workspace uses AppBar, Toolbar, Drawer, List, Card, Paper, Chip, TextField,
TextareaAutosize, IconButton, Button, Accordion, Tooltip, Menu and Dialog. The
assistant-ui runtime manages the conversation and composer behaviors while MUI
provides the visible controls. The legal source and retrieval backend is
unchanged.

Public Sans is the local interface typeface, Source Serif 4 is reserved for
source passages. The light and dark palette use the same accessible hierarchy.
The legal documentation pages share a Material reading surface. Existing
Tailwind styles remain for Markdown content and compatibility with older
components, not as a second visual design system.

Reference:
- https://mui.com/material-ui/integrations/nextjs/
- https://mui.com/material-ui/customization/dark-mode/
- https://mui.com/material-ui/integrations/tailwindcss/tailwindcss-v4/

## Browser acceptance

Run `npm ci`, `npx playwright install chromium`, `npm run build`, then
`npm run test:ui`. The test checks desktop and mobile in both themes, API key
dialog, assistant research, source-library retrieval and legal documentation.
The axe checks cover selected automated WCAG 2.2 rules, not a conformance audit.
Screenshots are written to `reports/material-ui/`.
