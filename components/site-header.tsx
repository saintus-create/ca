'use client'

import { useState } from 'react'
import Link from 'next/link'
import { KeyRound, Menu, Scale } from 'lucide-react'
import { ApiKeyDialog } from '@/components/api-key-dialog'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

/** Mark + icon menu. No text link strip in the header. */
export function SiteHeader() {
  const [keysOpen, setKeysOpen] = useState(false)
  return (
    <header className="flex h-12 shrink-0 items-center justify-between border-b border-border/80 px-3 sm:h-14 sm:px-5">
      <Link
        href="/"
        className="flex min-w-0 items-center gap-2 truncate font-semibold tracking-tight text-foreground"
      >
        <span className="grid size-8 shrink-0 place-items-center rounded-md bg-brand text-brand-foreground"><Scale className="size-4" aria-hidden="true" /></span><span>California Law</span>
      </Link>

      <nav aria-label="Main navigation" className="ml-auto mr-3 hidden items-center gap-2 md:flex">
        <Link href="/" className="rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground">Research</Link>
        <Link href="/corpus" className="rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground">Sources</Link>
        <Link href="/method" className="rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground">Method</Link>
      </nav>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-9 shrink-0 rounded-full"
            aria-label="Menu"
          >
            <Menu className="size-5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuItem asChild>
            <Link href="/corpus">Codes &amp; sources</Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href="/search">Search the web</Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href="/compliance">Compliance requirements</Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href="/method">Research method</Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href="/status">Provider status</Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <a href="https://leginfo.legislature.ca.gov/" target="_blank" rel="noreferrer">
              Official LegInfo
            </a>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setKeysOpen(true)}>
            <KeyRound className="mr-2 size-4" />
            API keys
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <a href="https://github.com/saintus-create/ca" target="_blank" rel="noreferrer">
              GitHub
            </a>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ApiKeyDialog open={keysOpen} onOpenChange={setKeysOpen} />
    </header>
  )
}
