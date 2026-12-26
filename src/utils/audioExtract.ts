import { ParsedTimingEntry } from '../types/kinetic';

export interface ExtractedAudio {
  base64: string;
  mimeType: string;
  duration: number;
  sizeBytes: number;
}

/**
 * Converts Float32 mono audio buffer into a standard 16-bit PCM WAV Blob.
 */
function encodeWavMono16(samples: Float32Array, sampleRate: number): ArrayBuffer {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // Byte rate
  view.setUint16(32, 2, true); // Block align
  view.setUint16(34, 16, true); // Bits per sample
  writeString(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }

  return buffer;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

/**
 * Extracts audio from ANY uploaded audio or video file directly in the browser
 * and downsamples it to a compact 16kHz mono WAV for fast transcription.
 * Falls back to raw base64 if Web Audio decoding fails on an exotic codec.
 */
export async function extractCompactAudio(
  file: File | Blob,
  targetSampleRate = 16000
): Promise<ExtractedAudio> {
  const maxDirectDurationFallback = 10 * 1024 * 1024;
  const rawBuffer = await file.arrayBuffer();

  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const decodeCtx = new AudioCtx();
    const audioBuffer = await decodeCtx.decodeAudioData(rawBuffer.slice(0));
    await decodeCtx.close();

    const duration = audioBuffer.duration;
    // Cap length to 4 minutes for inline base64 payload comfort (~7.5 MB WAV)
    const clampedDuration = Math.min(duration, 240);
    const frameCount = Math.max(1, Math.floor(clampedDuration * targetSampleRate));

    const offlineCtx = new OfflineAudioContext(1, frameCount, targetSampleRate);
    const source = offlineCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(offlineCtx.destination);
    source.start(0);

    const rendered = await offlineCtx.startRendering();
    const samples = rendered.getChannelData(0);
    const wavBuffer = encodeWavMono16(samples, targetSampleRate);

    return {
      base64: arrayBufferToBase64(wavBuffer),
      mimeType: 'audio/wav',
      duration: clampedDuration,
      sizeBytes: wavBuffer.byteLength,
    };
  } catch {
    if (rawBuffer.byteLength > maxDirectDurationFallback) {
      throw new Error('Не удалось извлечь аудио из видео. Попробуйте файл до 10 МБ или формат MP3/WAV.');
    }
    return {
      base64: arrayBufferToBase64(rawBuffer),
      mimeType: file.type || 'audio/mp3',
      duration: 0,
      sizeBytes: rawBuffer.byteLength,
    };
  }
}

/**
 * Parse external Whisper verbose JSON ({ segments: [...] } or { words: [...] })
 * or plain [{ text, startTime/start, endTime/end }] arrays.
 */
export function parseWhisperJson(raw: string): ParsedTimingEntry[] {
  const data = JSON.parse(raw);
  const items: ParsedTimingEntry[] = [];

  const list = Array.isArray(data)
    ? data
    : Array.isArray(data?.words) && data.words.length > 0
      ? data.words
      : Array.isArray(data?.segments)
        ? data.segments
        : [];

  for (const row of list) {
    if (!row || typeof row !== 'object') continue;
    const text = String(row.text ?? row.word ?? '').trim();
    const start = Number(row.startTime ?? row.start ?? row.from ?? NaN);
    const end = Number(row.endTime ?? row.end ?? row.to ?? NaN);
    if (text && Number.isFinite(start) && Number.isFinite(end) && end > start) {
      items.push({
        text,
        startTime: Number(Math.max(0, start).toFixed(3)),
        endTime: Number(Math.max(start + 0.1, end).toFixed(3)),
      });
    }
  }

  return items;
}

/**
 * Parse .ASS / .SSA subtitle dialogue events into timed entries.
 */
export function parseAssSubtitles(raw: string): ParsedTimingEntry[] {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const entries: ParsedTimingEntry[] = [];

  const assTimeToSec = (t: string): number => {
    const [h, m, s] = t.trim().split(':');
    return Number(h) * 3600 + Number(m) * 60 + Number(s);
  };

  for (const line of lines) {
    if (!line.startsWith('Dialogue:')) continue;
    const parts = line.slice(9).split(',');
    if (parts.length < 10) continue;
    const startTime = assTimeToSec(parts[1]);
    const endTime = assTimeToSec(parts[2]);
    const rawText = parts.slice(9).join(',');
    const cleanText = rawText
      .replace(/\{[^}]*\}/g, '')
      .replace(/\\N/gi, ' ')
      .replace(/\\n/gi, ' ')
      .trim();

    if (cleanText && Number.isFinite(startTime) && Number.isFinite(endTime) && endTime > startTime) {
      entries.push({ text: cleanText, startTime, endTime });
    }
  }

  return entries;
}
