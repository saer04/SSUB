import 'dotenv/config';
import express, { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

// Shared default Gemini client
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Dedicated v1beta client for gemini-3.5-transcribe
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

interface SubtitleSegment {
  text: string;
  startTime: number;
  endTime: number;
}

const LANGUAGE_LABELS: Record<string, string> = {
  auto: 'the spoken language (auto-detect)',
  ru: 'Russian',
  en: 'English',
  uk: 'Ukrainian',
  de: 'German',
  es: 'Spanish',
  fr: 'French',
  kk: 'Kazakh',
};

const app = express();
app.use(express.json({ limit: '40mb' }));

app.post('/api/transcribe', async (req: Request, res: Response) => {
  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'Серверный ключ GEMINI_API_KEY не настроен. Проверьте Settings > Secrets.',
      });
      return;
    }

    const {
      audioBase64,
      mimeType = 'audio/wav',
      duration = 0,
      language = 'auto',
      mode = 'phrases',
      maxWords = 4,
      maxChars = 28,
    } = req.body ?? {};

    if (!audioBase64 || typeof audioBase64 !== 'string') {
      res.status(400).json({ error: 'Не переданы аудиоданные для распознавания.' });
      return;
    }

    const safeMime =
      typeof mimeType === 'string' && /^(audio|video)\/[a-zA-Z0-9.+-]+$/.test(mimeType)
        ? mimeType
        : 'audio/wav';

    const safeDuration =
      typeof duration === 'number' && Number.isFinite(duration) && duration > 0
        ? duration
        : 0;
    const safeMaxWords = Math.max(1, Math.min(16, Math.round(Number(maxWords) || 4)));
    const safeMaxChars = Math.max(4, Math.min(120, Math.round(Number(maxChars) || 28)));
    const langLabel = LANGUAGE_LABELS[String(language)] || LANGUAGE_LABELS.auto;

    // Step 1: High-accuracy speech transcription with gemini-3.5-transcribe
    const transcribeInteraction = await audioAi.interactions.create({
      model: 'gemini-3.5-transcribe',
      input: [
        {
          type: 'audio',
          data: audioBase64,
          mime_type: safeMime,
        },
        {
          type: 'text',
          text: `Transcribe all spoken words accurately in ${langLabel}. Keep natural punctuation and original phrasing. Output only the spoken transcript.`,
        },
      ],
      store: false,
    });

    const transcript = (transcribeInteraction.output_text || '').trim();
    if (!transcript) {
      res.status(422).json({
        error: 'Речь в аудиодорожке не обнаружена. Попробуйте другой файл или увеличьте громкость.',
      });
      return;
    }

    // Step 2: Forced timestamp alignment into subtitle segments using structured JSON
    const segmentationInstruction =
      mode === 'words'
        ? 'Split the transcript into INDIVIDUAL SINGLE WORDS (1 word per segment, stripping trailing commas if unnecessary), matching when each word is spoken.'
        : `Group the transcript into crisp, readable subtitle cues with at most ${safeMaxWords} words and roughly ${safeMaxChars} characters per cue, splitting on natural speech pauses and sentence boundaries.`;

    const alignPrompt = [
      `Listen carefully to the audio and align the verified transcript below into timestamped subtitle segments.`,
      safeDuration > 0 ? `Total audio duration is ${safeDuration.toFixed(2)} seconds. All timestamps must be within [0, ${safeDuration.toFixed(2)}].` : '',
      segmentationInstruction,
      `Ensure startTime < endTime, segments are ordered chronologically without inverted times, and every spoken word from the transcript is included exactly once.`,
      `Verified transcript:\n"""\n${transcript}\n"""`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const alignInteraction = await ai.interactions.create({
      model: 'gemini-helium',
      input: [
        {
          type: 'audio',
          data: audioBase64,
          mime_type: safeMime,
        },
        {
          type: 'text',
          text: alignPrompt,
        },
      ],
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              text: {
                type: 'string',
                description: 'Subtitle text for this cue',
              },
              startTime: {
                type: 'number',
                description: 'Start timestamp in seconds',
              },
              endTime: {
                type: 'number',
                description: 'End timestamp in seconds',
              },
            },
            required: ['text', 'startTime', 'endTime'],
          },
        },
      },
    });

    const rawJson = (alignInteraction.output_text || '[]')
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    let parsed: SubtitleSegment[] = [];
    try {
      const candidate = JSON.parse(rawJson);
      if (Array.isArray(candidate)) {
        parsed = candidate
          .filter(
            (s) =>
              s &&
              typeof s.text === 'string' &&
              s.text.trim().length > 0 &&
              typeof s.startTime === 'number' &&
              typeof s.endTime === 'number'
          )
          .map((s) => {
            const start = Math.max(0, Number(s.startTime.toFixed(3)));
            const maxEnd = safeDuration > 0 ? safeDuration : start + 10;
            const end = Math.min(maxEnd, Math.max(start + 0.12, Number(s.endTime.toFixed(3))));
            return {
              text: s.text.trim(),
              startTime: start,
              endTime: Number(end.toFixed(3)),
            };
          })
          .sort((a, b) => a.startTime - b.startTime);
      }
    } catch {
      res.status(502).json({
        error: 'Модель вернула некорректный JSON таймингов. Повторите попытку.',
      });
      return;
    }

    if (parsed.length === 0) {
      res.status(422).json({
        error: 'Не удалось сформировать сегменты субтитров из распознанного текста.',
      });
      return;
    }

    res.json({
      transcript,
      segments: parsed,
    });
  } catch (error: unknown) {
    const err = error as { status?: number; message?: string };
    const status = err?.status && err.status >= 400 && err.status < 600 ? err.status : 500;
    const message = err?.message || 'Ошибка сервера при распознавании речи.';
    res.status(status).json({ error: message });
  }
});

async function startServer() {
  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`KineticType CEP server listening on http://localhost:${PORT}`);
  });
}

startServer();
