'use client';

import { useState } from 'react';

import { cn } from '@/lib/utils';

export interface ConversationEntry {
  id: string;
  title: string;
  group: string;
  pinned?: boolean;
}

export type ConversationListVariant = 'Default' | 'Compact';

export interface ConversationListProps {
  conversations: ConversationEntry[];
  activeId?: string;
  onSelect?: (id: string) => void;
  onTogglePin?: (id: string) => void;
  variant?: ConversationListVariant;
  className?: string;
}

export function ConversationList({
  conversations,
  activeId: activeProp,
  onSelect,
  variant = 'Default',
  className,
}: ConversationListProps) {
  const [activeState, setActiveState] = useState(conversations[0]?.id);
  const active = activeProp !== undefined ? activeProp : activeState;
  const compact = variant === 'Compact';

  function select(id: string) {
    setActiveState(id);
    onSelect?.(id);
  }

  const groups: string[] = [];
  for (const conversation of conversations) {
    if (!groups.includes(conversation.group)) groups.push(conversation.group);
  }

  return (
    <nav
      aria-label="Conversations"
      className={cn(
        'w-full max-w-none rounded-none border-0 bg-transparent p-0 shadow-none',
        className,
      )}
    >
      {groups.map((group) => (
        <div key={group} className="[&:not(:first-child)]:mt-5">
          <p className="px-3 pb-2 font-sans text-[13px] font-semibold uppercase tracking-[0.1em] text-muted-foreground/75">
            {group}
          </p>
          <ul className="space-y-2">
            {conversations
              .filter((conversation) => conversation.group === group)
              .map((conversation) => {
                const isActive = conversation.id === active;
                return (
                  <li key={conversation.id} className="group/item relative">
                    <button
                      type="button"
                      aria-current={isActive ? 'true' : undefined}
                      onClick={() => select(conversation.id)}
                      className={cn(
                        'flex w-full items-center gap-3 rounded-xl px-3 text-left transition-[background-color,transform] duration-150 active:scale-[0.99]',
                        compact ? 'min-h-[4.25rem] py-4' : 'min-h-[4.25rem] py-4',
                        'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-neutral-400',
                        isActive
                          ? 'bg-black/[0.05] dark:bg-white/[0.07]'
                          : 'hover:bg-black/[0.03] dark:hover:bg-white/[0.04]',
                      )}
                    >
                      <span
                        className={cn(
                          'min-w-0 flex-1 truncate',
                          compact ? 'text-[20px] leading-8' : 'text-[20px] leading-8',
                          isActive
                            ? 'font-medium text-neutral-900 dark:text-neutral-50'
                            : 'text-neutral-600 dark:text-neutral-400',
                        )}
                      >
                        {conversation.title}
                      </span>
                    </button>
                  </li>
                );
              })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export default ConversationList;
