import { NextRequest, NextResponse } from 'next/server'
import { CartesiaError, MAX_TTS_CHARS, isSpeechConfigured, synthesizeSpeech } from '@/lib/cartesia'
import { readJsonObject, optionalString, requiredString } from '@/lib/validate'
import { toSpeakableText } from '@/lib/speakable'

export const runtime = 'nodejs'

// Audio responses are generated per request and vary by voice/speed, so they
// must never be cached by a CDN or the browser's back/forward cache.
const AUDIO_HEADERS = {
  'Content-Type': 'audio/mpeg',
  'Cache-Control': 'no-store, no-transform',
  'X-Accel-Buffering': 'no',
}

export async function POST(req: NextRequest) {
  if (!isSpeechConfigured()) {
    return NextResponse.json(
      { error: 'Voice is not configured. Add CARTESIA_API_KEY to your environment variables.' },
      { status: 503 }
    )
  }

  const parsed = await readJsonObject(req)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const body = parsed.value
  const input = requiredString(body.text, 'Text', { max: MAX_TTS_CHARS })
  const voice = optionalString(body.voiceId, 'voiceId', { max: 100 })
  const language = optionalString(body.language, 'language', { max: 16 })
  if (!input.ok) return NextResponse.json({ error: input.error }, { status: 400 })
  if (!voice.ok) return NextResponse.json({ error: voice.error }, { status: 400 })
  if (!language.ok) return NextResponse.json({ error: language.error }, { status: 400 })
  if (body.speed !== undefined && (typeof body.speed !== 'number' || !Number.isFinite(body.speed) || body.speed < 0.6 || body.speed > 1.5)) {
    return NextResponse.json({ error: 'Speed must be between 0.6 and 1.5.' }, { status: 400 })
  }
  if (body.markdown !== undefined && typeof body.markdown !== 'boolean') {
    return NextResponse.json({ error: 'markdown must be a boolean.' }, { status: 400 })
  }
  const raw = input.value

  // Answers arrive as markdown; speak the words, not the syntax.
  const text = body.markdown === false ? raw : toSpeakableText(raw, { maxChars: MAX_TTS_CHARS })

  if (!text) {
    return NextResponse.json({ error: 'Nothing left to speak after removing formatting.' }, { status: 400 })
  }

  try {
    const upstream = await synthesizeSpeech({
      text,
      voiceId: voice.value,
      speed: typeof body.speed === 'number' ? body.speed : undefined,
      language: language.value,
    })

    // Pipe Cartesia's stream straight through: the first words start playing
    // while the rest of the answer is still being generated.
    return new NextResponse(upstream.body, { status: 200, headers: AUDIO_HEADERS })
  } catch (error) {
    const status = error instanceof CartesiaError ? error.status : 500
    const message = error instanceof Error ? error.message : 'Speech generation failed.'
    return NextResponse.json({ error: message }, { status })
  }
}
