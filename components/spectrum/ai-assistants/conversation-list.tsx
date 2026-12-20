'use client';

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
  onTogglePin,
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
        'w-full max-w-[300px] rounded-2xl border border-border/80 bg-card p-2 shadow-xs',
        className,
      )}
    >
      {groups.map((group) => (
        <div key={group} className="[&:not(:first-child)]:mt-3">
          <p className="px-2 pb-1 font-mono text-[9.5px] font-medium uppercase tracking-[0.08em] text-neutral-400 dark:text-neutral-600">
            {group}
          </p>
          <ul>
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
                        'flex w-full items-center gap-2 rounded-lg px-2 text-left transition-[background-color,transform] duration-150 active:scale-[0.99]',
                        compact ? 'min-h-12 py-2.5' : 'min-h-12 py-2.5',
                        'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-neutral-400',
                        isActive
                          ? 'bg-black/[0.05] dark:bg-white/[0.07]'
                          : 'hover:bg-black/[0.03] dark:hover:bg-white/[0.04]',
                      )}
                    >
                      <span
                        className={cn(
                          'min-w-0 flex-1 truncate',
                          compact ? 'text-[16px] leading-6' : 'text-[16px] leading-6',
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
