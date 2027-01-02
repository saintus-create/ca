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
  ArrowUpRight,
  Scale,
  ShieldCheck,
  BookOpen,
  CheckIcon,
  FileSearch,
  Globe2,
  Search,
  CopyIcon,
  Lightbulb,
  Mic,
  PencilIcon,
  PenLine,
  RefreshCwIcon,
  XIcon,
} from "lucide-react";
import { type FC, useRef, useState } from "react";
import { Accordion, AccordionDetails, AccordionSummary, Box, Button, Card, CardActionArea, CardContent, Chip, Container, Divider, FormControl, IconButton, MenuItem, Paper, Stack, TextField, Tooltip, Typography, TextareaAutosize } from "@mui/material";
import { styled } from "@mui/material/styles";
import SendIcon from "@mui/icons-material/Send";
import StopIcon from "@mui/icons-material/Stop";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { useAttachmentSrc } from "@/hooks/use-attachment-src";
import { MarkdownText } from "@/components/assistant-ui/markdown-text";
export const Gemini: FC<{
  onOpenKeys?: () => void;
  datasets?: Array<{ code: string; name: string; group: string }>;
  scope?: string;
  onScopeChange?: (scope: string) => void;
}> = ({ onOpenKeys, datasets = [], scope = "", onScopeChange }) => {
  return (
    <ThreadPrimitive.Root className="flex h-full min-h-0 flex-col overflow-hidden" style={{background:'var(--mui-palette-background-default)',color:'var(--mui-palette-text-primary)'}}>
      <AuiIf condition={(s) => s.thread.messages.length === 0}>
        <Box sx={{flex:1,minHeight:0,overflowY:'auto',py:{xs:4,md:6}}}>
          <Container maxWidth="md">
            <Stack spacing={3}>
              <Box>
                <Chip icon={<Scale size={18}/>} label="Independent California legal research" color="primary" variant="outlined" sx={{mb:2}}/>
                <Typography component="h2" variant="h4" sx={{fontSize:{xs:'2rem',md:'2.65rem'},letterSpacing:'-.035em'}}>Start with the law.</Typography>
                <Typography variant="body1" color="text.secondary" sx={{mt:1,maxWidth:640}}>Find the governing authority, read its text, compare related provisions and trace every answer back to its sources.</Typography>
              </Box>
              <Composer onOpenKeys={onOpenKeys} datasets={datasets} scope={scope} onScopeChange={onScopeChange}/>
              <Stack direction="row" spacing={1} sx={{alignItems:'flex-start'}}><ShieldCheck size={19} aria-hidden="true"/><Typography variant="caption" color="text.secondary">Research results are cited. Bundled texts do not guarantee current law. This is not legal advice.</Typography></Stack>
              <Suggestions/>
              <Divider/>
              <Stack direction="row" spacing={1} useFlexGap sx={{flexWrap:'wrap'}}>
                <Button href="/corpus" startIcon={<BookOpen size={17}/>} endIcon={<ArrowUpRight size={15}/>}>Source library</Button>
                <Button href="/method" startIcon={<FileSearch size={17}/>}>Research method</Button>
                <Button onClick={onOpenKeys}>API keys</Button>
              </Stack>
            </Stack>
          </Container>
        </Box>
      </AuiIf>
      <AuiIf condition={(s) => s.thread.messages.length > 0}>
        <Box sx={{position:'relative',display:'flex',flexDirection:'column',flex:1,minHeight:0}}>
          <ThreadPrimitive.Viewport className="relative flex min-h-0 grow flex-col overflow-y-auto overscroll-contain scroll-smooth pt-6 pb-4">
            <ThreadPrimitive.Messages components={{Message:ChatMessage}}/>
          </ThreadPrimitive.Viewport>
          <ThreadPrimitive.ScrollToBottom asChild>
            <IconButton aria-label="Scroll to latest message" sx={{position:'absolute',bottom:16,left:'50%',transform:'translateX(-50%)',bgcolor:'background.paper',border:1,borderColor:'divider',boxShadow:1}}><ExpandMoreIcon/></IconButton>
          </ThreadPrimitive.ScrollToBottom>
        </Box>
        <Paper square sx={{borderTop:1,borderColor:'divider',p:2}}>
          <Container maxWidth="md" disableGutters><Composer compact onOpenKeys={onOpenKeys} datasets={datasets} scope={scope} onScopeChange={onScopeChange}/>
          <Typography variant="caption" component="p" align="center" color="text.secondary" sx={{mt:1}}>Not legal advice. Check the cited section before relying on it.</Typography></Container>
        </Paper>
      </AuiIf>
    </ThreadPrimitive.Root>
  );
};

// Starter questions, so an empty thread offers a way in. These are the app's
// own prompts, not Google's.
const SUGGESTIONS = [
  { Icon: BookOpen, title: "Statutory interpretation", label: "Compare Family Code sections 6203 and 6211." },
  { Icon: PenLine, title: "Court procedure", label: "What does California Rule of Court 8.104 require?" },
  { Icon: FileSearch, title: "Civil jury instructions", label: "Find CACI 400 and explain its elements." },
  { Icon: Lightbulb, title: "Law in force", label: "Find the current version of Civil Code 1950.5." },
];

const Suggestions: FC = () => {
  const aui = useAui();
  return <Box>
    <Typography variant="subtitle2" component="h3" sx={{mb:1.5}}>Explore by research task</Typography>
    <Box sx={{display:'grid',gridTemplateColumns:{xs:'1fr',sm:'repeat(2,minmax(0,1fr))'},gap:2}}>
      {SUGGESTIONS.map(({Icon,title,label})=><Card variant="outlined" key={title}>
        <CardActionArea onClick={()=>{aui.composer().setText(label);aui.composer().send()}} sx={{height:'100%'}}>
          <CardContent><Stack direction="row" spacing={1.5} sx={{alignItems:'flex-start'}}>
            <Box sx={{color:'primary.main',pt:.25}}><Icon size={21}/></Box>
            <Box sx={{flex:1,minWidth:0}}><Typography variant="subtitle2">{title}</Typography><Typography variant="body2" color="text.secondary" sx={{mt:.5}}>{label}</Typography></Box>
            <ArrowUpRight size={16} aria-hidden="true"/>
          </Stack></CardContent>
        </CardActionArea>
      </Card>)}
    </Box>
  </Box>;
};

const MaterialTextarea = styled(TextareaAutosize)(({theme})=>({
  width:'100%', resize:'none', background:'transparent', color:(theme.vars||theme).palette.text.primary, font:'inherit',
  lineHeight:1.5, padding:'12px 8px', border:0, outline:'none', minWidth:0,
  '&::placeholder':{color:(theme.vars||theme).palette.text.secondary,opacity:1},
}));

const Composer: FC<{
  compact?: boolean;
  onOpenKeys?: () => void;
  datasets?: Array<{code:string;name:string;group:string}>;
  scope?: string;
  onScopeChange?: (scope:string)=>void;
}> = ({compact=false,onOpenKeys,datasets=[],scope="",onScopeChange}) => {
  return <Paper variant="outlined" sx={{p:2}}>
    <ComposerPrimitive.Root>
      <AuiIf condition={(s)=>s.composer.attachments.length>0}>
        <Stack direction="row" spacing={1} sx={{overflowX:'auto'}}><ComposerPrimitive.Attachments components={{Attachment:GeminiAttachment}}/></Stack>
      </AuiIf>
      <FormControl fullWidth sx={{'&:focus-within':{outline:'2px solid',outlineColor:'primary.main',outlineOffset:2},borderRadius:1}}>
        <ComposerPrimitive.Input asChild aria-label="Legal research question" placeholder="Ask about California law, a citation, or a legal issue…">
          <MaterialTextarea minRows={compact?1:3} maxRows={6}/>
        </ComposerPrimitive.Input>
      </FormControl>
      <Divider sx={{my:1.5}}/>
      <Stack direction="row" spacing={1} useFlexGap sx={{alignItems:'center',flexWrap:'wrap'}}>
        <TextField select size="small" id="research-scope" label="Search scope" value={scope} onChange={e=>onScopeChange?.(e.target.value)} slotProps={{select:{displayEmpty:true},inputLabel:{shrink:true}}} sx={{minWidth:{xs:0,sm:220},maxWidth:{xs:'100%',sm:340},flex:{xs:'0 0 100%',sm:1}}}>
          <MenuItem value="">All California sources</MenuItem>
          {datasets.map(d=><MenuItem key={d.code} value={d.code.toUpperCase()}>{d.name}</MenuItem>)}
        </TextField>
        <Box sx={{flexGrow:1}}/><Button onClick={onOpenKeys} color="inherit" size="small" aria-label="Configure API keys">Keys</Button>
        <VoiceButton/>
        <GeminiSendButton/>
      </Stack>
    </ComposerPrimitive.Root>
  </Paper>;
};

const GeminiSendButton: FC = () => (
  <>
    <AuiIf condition={s=>!s.thread.isRunning}>
      <ComposerPrimitive.Send asChild><Button variant="contained" aria-label="Send message" endIcon={<SendIcon fontSize="small"/>}>Research</Button></ComposerPrimitive.Send>
    </AuiIf>
    <AuiIf condition={s=>s.thread.isRunning}>
      <ComposerPrimitive.Cancel asChild><Button variant="outlined" aria-label="Stop generating" endIcon={<StopIcon/>}>Stop</Button></ComposerPrimitive.Cancel>
    </AuiIf>
  </>
);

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
    <Tooltip title={listening?"Stop dictation":"Dictate"}><IconButton type="button" aria-label={listening?"Stop dictation":"Dictate"} aria-pressed={listening} onClick={toggle} color={listening?"primary":"default"}><Mic size={20}/></IconButton></Tooltip>
  );
};



const ChatMessage: FC = () => {
  return (
    <MessagePrimitive.Root className="group/message mx-auto mb-7 flex w-full max-w-3xl flex-col px-4">
      <AuiIf condition={(s) => s.message.role === "user"}>
        <div className="flex items-center justify-end gap-1">
          <ActionBarPrimitive.Root className="flex items-center gap-0.5 opacity-100 transition-opacity sm:opacity-0 group-focus-within/message:opacity-100 group-hover/message:opacity-100">
            <ActionBarPrimitive.Copy asChild><IconButton size="small" aria-label="Copy message">
              <CopyIcon width={16} height={16} />
            </IconButton></ActionBarPrimitive.Copy>
            <ActionBarPrimitive.Edit asChild><IconButton size="small" aria-label="Edit question">
              <PencilIcon width={16} height={16} />
            </IconButton></ActionBarPrimitive.Edit>
          </ActionBarPrimitive.Root>
          <Paper variant="outlined" sx={{maxWidth:"82%",px:2.5,py:1.5,overflowWrap:"anywhere"}}>
            <MessagePrimitive.Parts components={{ Text: MarkdownText }} />
          </Paper>
        </div>
      </AuiIf>

      <AuiIf condition={(s) => s.message.role === "assistant"}>
        <Paper variant="outlined" sx={{p:{xs:2,sm:3}}}>
          <Stack direction="row" spacing={1} sx={{alignItems:'center',mb:2}}><Scale size={20} aria-hidden="true"/><Typography variant="subtitle2">California Law research</Typography></Stack>
          <div className="wrap-break-word text-foreground">
                        <MessagePrimitive.Parts>
              {({ part }) => {
                if (part.type === "text") return <MarkdownText text={part.text} />;
                if (part.type === "reasoning") return null;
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
                    <Accordion disableGutters defaultExpanded={!complete} variant="outlined" sx={{mb:1,"&:before":{display:"none"}}}>
                      <AccordionSummary expandIcon={<ExpandMoreIcon/>}>
                        <Stack direction="row" spacing={1} sx={{alignItems:'center',width:"100%",minWidth:0}}><Icon size={17}/><Typography variant="body2" sx={{flex:1,overflowWrap:"anywhere"}}>{label}</Typography><Chip size="small" label={complete?"Complete":"In progress"} color={complete?"default":"primary"}/></Stack>
                      </AccordionSummary>
                      {part.result!==undefined&&<AccordionDetails><Typography variant="body2" color="text.secondary" sx={{whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{typeof part.result==="string"?part.result:JSON.stringify(part.result)}</Typography></AccordionDetails>}
                    </Accordion>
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
          <ActionBarPrimitive.Root className="mt-1.5 -ml-2 flex items-center gap-0.5 opacity-100 transition-opacity">
            <ActionBarPrimitive.Copy asChild><IconButton size="small" aria-label="Copy answer">
              <AuiIf condition={(s) => s.message.isCopied}>
                <CheckIcon width={16} height={16} />
              </AuiIf>
              <AuiIf condition={(s) => !s.message.isCopied}>
                <CopyIcon width={16} height={16} />
              </AuiIf>
            </IconButton></ActionBarPrimitive.Copy>
            <ActionBarPrimitive.Reload asChild><IconButton size="small" aria-label="Regenerate answer">
              <RefreshCwIcon width={16} height={16} />
            </IconButton></ActionBarPrimitive.Reload>
          </ActionBarPrimitive.Root>
        </Paper>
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
