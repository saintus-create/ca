/* eslint-disable @next/next/no-img-element */
"use client";

import {
  ActionBarPrimitive,
  AttachmentPrimitive,
  AuiIf,
  ComposerPrimitive,
  ErrorPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useAui,
  useAuiState,
} from "@assistant-ui/react";
import {
  ArrowUpIcon,
  BookOpen,
  CheckIcon,
  ChevronDown,
  FileSearch,
  Globe2,
  Search,
  CopyIcon,
  EllipsisVertical,
  Lightbulb,
  KeyRound,
  Mic,
  PencilIcon,
  PenLine,
  Sparkles,
  PlusIcon,
  RefreshCwIcon,
  Telescope,
  ThumbsDown,
  ThumbsUp,
  XIcon,
} from "lucide-react";
import { type FC, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useAttachmentSrc } from "@/hooks/use-attachment-src";
import { MarkdownText } from "@/components/assistant-ui/markdown-text";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export const Gemini: FC<{
  onOpenKeys?: () => void;
  datasets?: Array<{ code: string; name: string; group: string }>;
  scope?: string;
  onScopeChange?: (scope: string) => void;
  onFocusChange?: (focused: boolean) => void;
}> = ({ onOpenKeys, datasets = [], scope = "", onScopeChange, onFocusChange }) => {
  const [composerFocused, setComposerFocused] = useState(false);
  return (
      <ThreadPrimitive.Root className="flex h-full flex-col overflow-hidden bg-background text-foreground">
        <AuiIf condition={(s) => s.thread.messages.length === 0}>
          <div className="relative flex min-h-0 grow flex-col">
            <div className="flex min-h-0 grow flex-col items-center justify-start px-4 pt-8 pb-28 sm:justify-center sm:pt-0">
              <div className="flex w-full max-w-3xl flex-col">
                <h2 className="sr-only">Start a California law research question</h2>
                {!composerFocused && <Suggestions />}
              </div>
            </div>
            <div className="absolute inset-x-0 bottom-0 z-20 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
              <div className="relative mx-auto w-full max-w-3xl">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-8 bottom-0 h-20 rounded-full bg-brand/10 blur-3xl dark:bg-brand/20"
                />
                <div className="relative z-10">
                  <Composer onOpenKeys={onOpenKeys} datasets={datasets} scope={scope} onScopeChange={onScopeChange} onFocusChange={setComposerFocused} />
                </div>
              </div>
            </div>
          </div>
        </AuiIf>

        <AuiIf condition={(s) => s.thread.messages.length > 0}>
          <div className="relative flex min-h-0 grow flex-col">
            <ThreadPrimitive.Viewport className="relative flex min-h-0 grow flex-col overflow-y-auto overscroll-contain scroll-smooth px-0 pt-12 pb-4">
              <ThreadPrimitive.Messages components={{ Message: ChatMessage }} />
            </ThreadPrimitive.Viewport>
            <ThreadPrimitive.ScrollToBottom className="absolute bottom-4 left-1/2 z-30 grid size-10 -translate-x-1/2 place-items-center rounded-full border border-border/70 bg-background/90 text-brand shadow-lg backdrop-blur-xl transition hover:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand" aria-label="Scroll to latest message">
              <ChevronDown className="size-5" />
            </ThreadPrimitive.ScrollToBottom>
          </div>
          <div className="relative z-20 flex w-full shrink-0 flex-col items-center gap-2 border-t border-border/35 bg-background/78 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] shadow-[0_-12px_32px_rgba(0,0,0,0.035)] backdrop-blur-2xl supports-[backdrop-filter]:bg-background/68">
            <Composer onOpenKeys={onOpenKeys} datasets={datasets} scope={scope} onScopeChange={onScopeChange} />
            <p className="text-center text-[11px] leading-4 text-muted-foreground/75">
              Not legal advice. Check the cited section before relying on it.
            </p>
          </div>
        </AuiIf>
      </ThreadPrimitive.Root>
  );
};

// Starter questions, so an empty thread offers a way in. These are the app's
// own prompts, not Google's.
const SUGGESTIONS = [
  { Icon: Sparkles, label: "What is the most controversial law in California?" },
  { Icon: PenLine, label: "How much notice must a landlord give before entering?" },
  { Icon: Lightbulb, label: "Summarise Penal Code section 148" },
];

const Suggestions: FC = () => {
  const aui = useAui();

  return (
    <div className="mx-auto mb-3 flex w-full max-w-2xl flex-col gap-1">
      {SUGGESTIONS.map(({ Icon, label }) => (
        <button
          key={label}
          type="button"
          onClick={() => {
            aui.composer().setText(label);
            aui.composer().send();
          }}
          className="suggestion-row flex min-h-14 items-center gap-3 rounded-xl border border-transparent bg-transparent px-3 py-2.5 text-left text-[17px] font-medium leading-[1.35] tracking-[-0.015em] text-foreground transition-colors hover:bg-muted/45 focus-visible:bg-muted/45 active:bg-muted/55"
        >
          <Icon className="size-5 shrink-0 text-brand" />
          <span>{label}</span>
        </button>
      ))}
    </div>
  );
};


const Composer: FC<{
  onOpenKeys?: () => void;
  datasets?: Array<{ code: string; name: string; group: string }>;
  scope?: string;
  onScopeChange?: (scope: string) => void;
}> = ({ onOpenKeys, datasets = [], scope = "", onScopeChange }) => {
  return (
    <ComposerPrimitive.Root className="mx-auto flex w-full max-w-3xl flex-col rounded-[1.55rem] border border-[#4269e1]/45 bg-[rgba(66,105,225,0.11)] p-1.5 shadow-[0_10px_34px_rgba(15,23,42,0.12),0_0_0_1px_rgba(66,105,225,0.12),0_0_24px_rgba(66,105,225,0.13),inset_0_1px_0_rgba(255,255,255,0.78)] backdrop-blur-2xl transition-[border-color,box-shadow,background-color] duration-200 focus-within:border-[#4269e1]/65 focus-within:shadow-[0_12px_38px_rgba(15,23,42,0.14),0_0_0_3px_rgba(66,105,225,0.14),0_0_28px_rgba(66,105,225,0.18)] dark:bg-[rgba(66,105,225,0.16)] dark:shadow-[0_10px_34px_rgba(0,0,0,0.30),0_0_24px_rgba(66,105,225,0.18),inset_0_1px_0_rgba(255,255,255,0.10)]">
      <AuiIf condition={(s) => s.composer.attachments.length > 0}>
        <div className="flex flex-row gap-2.5 overflow-x-auto px-1 pt-1 pb-2.5">
          <ComposerPrimitive.Attachments
            components={{ Attachment: GeminiAttachment }}
          />
        </div>
      </AuiIf>

      <div className="flex items-end gap-1">
        <GeminiPlusMenu onOpenKeys={onOpenKeys} datasets={datasets} scope={scope} onScopeChange={onScopeChange} />
        <ComposerPrimitive.Input
            rows={1}
            placeholder="Ask about California law"
            onFocus={() => onFocusChange?.(true)}
            onBlur={() => onFocusChange?.(false)}
            className="composer-input max-h-32 min-h-10 flex-1 resize-none rounded-xl bg-transparent px-2.5 py-2 text-[17px] leading-[1.45] text-foreground placeholder:text-muted-foreground/70 focus-visible:outline-none"
          />
        <VoiceButton />
        <GeminiSendButton />
      </div>
    </ComposerPrimitive.Root>
  );
};

// Real destinations only: the Google tool rows the example ships with do not
// exist in this app.
const APP_LINKS = [
  { id: "corpus", label: "Codes & sources", Icon: Telescope, href: "/corpus" },
];

const GeminiPlusMenu: FC<{
  onOpenKeys?: () => void;
  datasets?: Array<{ code: string; name: string; group: string }>;
  scope?: string;
  onScopeChange?: (scope: string) => void;
}> = ({ onOpenKeys, datasets = [], scope = "", onScopeChange }) => {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="More"
          className="size-9 shrink-0 rounded-full text-muted-foreground transition-colors hover:bg-muted/65 hover:text-foreground"
        >
          <PlusIcon width={20} height={20} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="bottom" className="min-w-56">
        {APP_LINKS.map(({ id, label, Icon, href }) => (
          <DropdownMenuItem key={id} asChild>
            <a href={href}>
              <Icon className="size-4" />
              {label}
            </a>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        {/* Scoping the search to one code was lost when the old thread view
            went; it lives here now. */}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <BookOpen className="size-4" />
            Search scope
            <span className="text-muted-foreground ml-auto text-xs">
              {scope || "All"}
            </span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-72 overflow-y-auto">
            <DropdownMenuItem onSelect={() => onScopeChange?.("")}>
              <CheckIcon className={scope ? "size-4 opacity-0" : "size-4"} />
              All California law
            </DropdownMenuItem>
            {datasets.map((dataset) => (
              <DropdownMenuItem
                key={dataset.code}
                onSelect={() => onScopeChange?.(dataset.code)}
              >
                <CheckIcon className={scope === dataset.code ? "size-4" : "size-4 opacity-0"} />
                {dataset.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => onOpenKeys?.()}>
          <KeyRound className="size-4" />
          API keys
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

const sendBtnClass =
  "flex size-9 shrink-0 items-center justify-center rounded-full bg-[#4269e1] text-white shadow-[0_3px_12px_rgba(66,105,225,0.28)] transition-[background-color,box-shadow,transform] hover:bg-[#3458c8] hover:shadow-[0_4px_16px_rgba(66,105,225,0.36)] active:scale-95";

const GeminiSendButton: FC = () => {
  return (
    <>
      <AuiIf condition={(s) => !s.thread.isRunning && !s.composer.isEmpty}>
        <ComposerPrimitive.Send
          aria-label="Send message"
          className={`${sendBtnClass} disabled:bg-muted disabled:text-muted-foreground`}
        >
          <ArrowUpIcon width={20} height={20} />
        </ComposerPrimitive.Send>
      </AuiIf>
      <AuiIf condition={(s) => s.thread.isRunning}>
        <ComposerPrimitive.Cancel
          aria-label="Stop generating"
          className={sendBtnClass}
        >
          <span className="size-3 rounded-[3px] bg-current" />
        </ComposerPrimitive.Cancel>
      </AuiIf>
    </>
  );
};


// Dictation through the browser's own speech recognition, writing the
// transcript into the composer. No key and no server round trip.
type RecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>>; resultIndex?: number }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
};

function speechRecognition(): (new () => RecognitionLike) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => RecognitionLike;
    webkitSpeechRecognition?: new () => RecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const VoiceButton: FC = () => {
  const aui = useAui();
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<RecognitionLike | null>(null);

  const toggle = () => {
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }
    const Recognition = speechRecognition();
    if (!Recognition) {
      window.dispatchEvent(new CustomEvent("voice-dictation-unavailable"));
      return;
    }
    const recognition = new Recognition();
    recognition.lang = "en-US";
    recognition.continuous = false;
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      const index = event.resultIndex ?? 0;
      const transcript = event.results[index]?.[0]?.transcript?.trim();
      if (transcript) aui.composer().setText(transcript);
    };
    recognition.onerror = () => setListening(false);
    recognition.onend = () => {
      setListening(false);
      recognitionRef.current = null;
    };
    recognitionRef.current = recognition;
    try {
      recognition.start();
      setListening(true);
    } catch {
      recognitionRef.current = null;
      setListening(false);
    }
  };

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={listening ? "Stop dictation" : "Dictate"}
      aria-pressed={listening}
      onClick={toggle}
      className={`size-9 shrink-0 rounded-full text-muted-foreground hover:text-foreground ${listening ? "bg-muted text-foreground" : ""}`}
    >
      <Mic width={20} height={20} />
    </Button>
  );
};

const actionBtnClass =
  "flex size-8 items-center justify-center rounded-full border border-transparent text-muted-foreground/75 transition-[background-color,border-color,color] duration-150 hover:border-border/45 hover:bg-background/75 hover:text-foreground hover:shadow-sm focus-visible:border-border/50 focus-visible:bg-background/80";

const ChatMessage: FC = () => {
  return (
    <MessagePrimitive.Root className="group/message mx-auto mb-7 flex w-full max-w-3xl flex-col px-4">
      <AuiIf condition={(s) => s.message.role === "user"}>
        <div className="flex items-center justify-end gap-1">
          <ActionBarPrimitive.Root className="flex items-center gap-0.5 opacity-100 transition-opacity sm:opacity-0 group-focus-within/message:opacity-100 group-hover/message:opacity-100">
            <ActionBarPrimitive.Copy className={actionBtnClass}>
              <CopyIcon width={16} height={16} />
            </ActionBarPrimitive.Copy>
            <ActionBarPrimitive.Edit className={actionBtnClass}>
              <PencilIcon width={16} height={16} />
            </ActionBarPrimitive.Edit>
          </ActionBarPrimitive.Root>
          <div className="max-w-[82%] rounded-3xl border border-[#4269e1]/20 bg-[#4269e1]/10 px-5 py-3 wrap-break-word text-foreground shadow-[0_2px_12px_rgba(66,105,225,0.06)]">
            <MessagePrimitive.Parts components={{ Text: MarkdownText }} />
          </div>
        </div>
      </AuiIf>

      <AuiIf condition={(s) => s.message.role === "assistant"}>
        <div className="flex flex-col">
          <div className="wrap-break-word text-foreground">
                        <MessagePrimitive.Parts>
              {({ part }) => {
                if (part.type === "text") return <MarkdownText text={part.text} />;
                if (part.type === "reasoning") {
                  // Show that analysis occurred without exposing provider
                  // reasoning text in the user-facing transcript.
                  return (
                    <div className="research-step research-analysis-indicator" aria-label="Model analysis">
                      <span className="research-step-summary cursor-default">
                        <Sparkles className="size-3.5 shrink-0 text-brand/75" />
                        <span>Analysis</span>
                      </span>
                    </div>
                  );
                }
                if (part.type === "tool-call") {
                  const label = part.toolName || "Research step";
                  const Icon = /web|scrape/i.test(label)
                    ? Globe2
                    : /california|law|code/i.test(label)
                      ? BookOpen
                      : /search/i.test(label)
                        ? Search
                        : FileSearch;
                  const complete = part.result !== undefined;
                  return (
                    <details className="research-step research-tool-step group/step" open={!complete}>
                      <summary className="research-step-summary">
                        <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1 truncate">{label}</span>
                        <span className={`research-step-status ${complete ? "is-complete" : "is-active"}`}>{complete ? "Complete" : "In progress"}</span>
                        <ChevronDown className="research-step-chevron" />
                      </summary>
                      {part.result !== undefined && (
                        <div className="research-step-detail whitespace-pre-wrap">{typeof part.result === "string" ? part.result : JSON.stringify(part.result)}</div>
                      )}
                    </details>
                  );
                }
                return null;
              }}
            </MessagePrimitive.Parts>
          </div>
          <MessagePrimitive.Error>
            <ErrorPrimitive.Root className="mt-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              <ErrorPrimitive.Message className="line-clamp-3" />
            </ErrorPrimitive.Root>
          </MessagePrimitive.Error>
          <ActionBarPrimitive.Root className="mt-1.5 -ml-2 flex items-center gap-0.5 opacity-100 transition-opacity sm:opacity-0 group-focus-within/message:opacity-100 group-hover/message:opacity-100">
            <ActionBarPrimitive.FeedbackPositive className={actionBtnClass}>
              <ThumbsUp width={16} height={16} />
            </ActionBarPrimitive.FeedbackPositive>
            <ActionBarPrimitive.FeedbackNegative className={actionBtnClass}>
              <ThumbsDown width={16} height={16} />
            </ActionBarPrimitive.FeedbackNegative>
            <ActionBarPrimitive.Copy className={actionBtnClass}>
              <AuiIf condition={(s) => s.message.isCopied}>
                <CheckIcon width={16} height={16} />
              </AuiIf>
              <AuiIf condition={(s) => !s.message.isCopied}>
                <CopyIcon width={16} height={16} />
              </AuiIf>
            </ActionBarPrimitive.Copy>
            <ActionBarPrimitive.Reload className={actionBtnClass}>
              <RefreshCwIcon width={16} height={16} />
            </ActionBarPrimitive.Reload>
            <button type="button" aria-label="More" className={actionBtnClass}>
              <EllipsisVertical width={16} height={16} />
            </button>
          </ActionBarPrimitive.Root>
        </div>
      </AuiIf>
    </MessagePrimitive.Root>
  );
};

const GeminiAttachment: FC = () => {
  const isImage = useAuiState(({ attachment }) => attachment.type === "image");
  const src = useAttachmentSrc();

  return (
    <AttachmentPrimitive.Root className="group/thumbnail relative">
      <div className="size-[72px] overflow-hidden rounded-xl border border-border bg-muted">
        {isImage && src ? (
          <img className="size-full object-cover" alt="Attachment" src={src} />
        ) : (
          <div className="flex size-full items-center justify-center text-muted-foreground">
            <AttachmentPrimitive.unstable_Thumb className="text-xs" />
          </div>
        )}
      </div>
      <AttachmentPrimitive.Remove
        className="absolute -top-1.5 -right-1.5 flex size-6 items-center justify-center rounded-full border border-border bg-card text-muted-foreground opacity-0 transition-all group-focus-within/thumbnail:opacity-100 group-hover/thumbnail:opacity-100 hover:bg-muted hover:text-foreground"
        aria-label="Remove attachment"
      >
        <XIcon width={14} height={14} />
      </AttachmentPrimitive.Remove>
    </AttachmentPrimitive.Root>
  );
};
