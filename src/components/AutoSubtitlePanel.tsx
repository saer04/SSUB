import React, { useEffect, useRef, useState } from 'react';
import {
  FileAudio,
  Loader2,
  Mic,
  Square,
  Upload,
  X,
} from 'lucide-react';
import { extractCompactAudio, parseAssSubtitles, parseWhisperJson } from '../utils/audioExtract';
import { parseSrtOrVtt } from '../utils/kineticEngine';
import { ParsedTimingEntry } from '../types/kinetic';

export interface MediaSourceInfo {
  url: string;
  name: string;
  type: 'audio' | 'video';
  duration: number;
}

interface AutoSubtitlePanelProps {
  mediaSource: MediaSourceInfo | null;
  onMediaChange: (media: MediaSourceInfo | null) => void;
  onSubtitlesGenerated: (entries: ParsedTimingEntry[], transcript: string) => void;
  onSeek: (time: number) => void;
  subtitleCount: number;
}

const LANGUAGES = [
  { id: 'auto', label: 'Авто' },
  { id: 'ru', label: 'Русский' },
  { id: 'en', label: 'English' },
  { id: 'uk', label: 'Українська' },
  { id: 'de', label: 'Deutsch' },
  { id: 'es', label: 'Español' },
  { id: 'kk', label: 'Қазақша' },
];

export const AutoSubtitlePanel: React.FC<AutoSubtitlePanelProps> = ({
  mediaSource,
  onMediaChange,
  onSubtitlesGenerated,
  onSeek,
  subtitleCount,
}) => {
  const mediaInputRef = useRef<HTMLInputElement | null>(null);
  const subFileInputRef = useRef<HTMLInputElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);

  const [language, setLanguage] = useState('auto');
  const [segMode, setSegMode] = useState<'phrases' | 'words'>('phrases');
  const [maxWords, setMaxWords] = useState(4);
  const [maxChars, setMaxChars] = useState(26);

  const [selectedFile, setSelectedFile] = useState<File | Blob | null>(null);
  const [busyStage, setBusyStage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<string>('');

  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);

  useEffect(() => {
    return () => {
      if (recordTimerRef.current) window.clearInterval(recordTimerRef.current);
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
    };
  }, []);

  const loadMediaBlob = (blob: File | Blob, name: string, mimeType: string) => {
    const isVideo = mimeType.startsWith('video/');
    const url = URL.createObjectURL(blob);
    setSelectedFile(blob);
    setErrorMsg(null);
    setStatusMsg(null);
    onMediaChange({
      url,
      name,
      type: isVideo ? 'video' : 'audio',
      duration: 0,
    });
  };

  const handleMediaFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    loadMediaBlob(file, file.name, file.type || (file.name.endsWith('.mp4') ? 'video/mp4' : 'audio/mpeg'));
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (!file) return;

    const lower = file.name.toLowerCase();
    if (lower.endsWith('.srt') || lower.endsWith('.vtt') || lower.endsWith('.json') || lower.endsWith('.ass')) {
      importSubtitleFile(file);
      return;
    }

    loadMediaBlob(file, file.name, file.type || 'audio/mpeg');
  };

  const importSubtitleFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || '');
      const lower = file.name.toLowerCase();
      let entries: ParsedTimingEntry[] = [];
      try {
        if (lower.endsWith('.json')) {
          entries = parseWhisperJson(content);
        } else if (lower.endsWith('.ass') || lower.endsWith('.ssa')) {
          entries = parseAssSubtitles(content);
        } else {
          entries = parseSrtOrVtt(content);
        }
      } catch {
        setErrorMsg('Не удалось разобрать файл субтитров.');
        return;
      }

      if (entries.length === 0) {
        setErrorMsg('В файле не найдены валидные тайминги субтитров.');
        return;
      }

      setErrorMsg(null);
      setTranscript(entries.map((e) => e.text).join(' '));
      setStatusMsg(`Загружено из ${file.name}: ${entries.length} субт.`);
      onSubtitlesGenerated(entries, entries.map((e) => e.text).join(' '));
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleExternalSubFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    importSubtitleFile(file);
    e.target.value = '';
  };

  const toggleRecording = async () => {
    if (isRecording && recorderRef.current) {
      recorderRef.current.stop();
      setIsRecording(false);
      if (recordTimerRef.current) {
        window.clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
      return;
    }

    try {
      setErrorMsg(null);
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        loadMediaBlob(blob, 'Запись с микрофона.webm', blob.type);
      };
      recorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      setRecordSeconds(0);
      recordTimerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => s + 1);
      }, 1000);
    } catch {
      setErrorMsg('Нет доступа к микрофону. Загрузите аудио- или видеофайл.');
    }
  };

  const handleTranscribe = async () => {
    if (!selectedFile) {
      setErrorMsg('Сначала выберите видео/аудио или запишите голос.');
      return;
    }

    setErrorMsg(null);
    setStatusMsg(null);
    setBusyStage('Извлечение аудиодорожки...');

    try {
      const extracted = await extractCompactAudio(selectedFile);
      if (mediaSource && extracted.duration > 0) {
        onMediaChange({ ...mediaSource, duration: extracted.duration });
      }

      setBusyStage('Распознавание речи и таймингов...');
      const res = await fetch('/api/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: extracted.base64,
          mimeType: extracted.mimeType,
          duration: extracted.duration,
          language,
          mode: segMode,
          maxWords,
          maxChars,
        }),
      });

      const rawText = await res.text();
      let data: { error?: string; transcript?: string; segments?: ParsedTimingEntry[] } = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        throw new Error(`Сервер вернул некорректный ответ (HTTP ${res.status}).`);
      }
      if (!res.ok) {
        throw new Error(data?.error || `Ошибка распознавания на сервере (HTTP ${res.status}).`);
      }

      const segments: ParsedTimingEntry[] = Array.isArray(data?.segments) ? data.segments : [];
      if (segments.length === 0) {
        throw new Error('Субтитры не сформированы.');
      }

      setTranscript(data.transcript || '');
      setStatusMsg(`Создано субтитров: ${segments.length}`);
      onSubtitlesGenerated(segments, data.transcript || '');
      onSeek(0);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Ошибка автогенерации субтитров.';
      setErrorMsg(msg);
    } finally {
      setBusyStage(null);
    }
  };

  return (
    <div className="space-y-3">
      {/* Audio / Video Dropzone */}
      <div
        onDragOver={(e) => e.preventDefault()}
        onDrop={handleDrop}
        className="rounded-[9px] border border-dashed border-white/[0.14] bg-[#131416] p-3 text-center transition-colors hover:border-[#2680eb]"
      >
        {mediaSource ? (
          <div className="flex items-center justify-between gap-2 text-left">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-7 h-7 rounded-[6px] bg-[#2680eb]/20 flex items-center justify-center shrink-0">
                <FileAudio className="w-3.5 h-3.5 text-[#4b9cf5]" />
              </div>
              <div className="min-w-0">
                <div className="text-[12px] font-medium text-[#ececee] truncate">
                  {mediaSource.name}
                </div>
                <div className="text-[11px] text-[#a2a3a8] font-mono tabular-nums">
                  {mediaSource.type === 'video' ? 'Видео' : 'Аудио'}
                  {mediaSource.duration > 0 ? ` · ${mediaSource.duration.toFixed(1)}s` : ''}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedFile(null);
                onMediaChange(null);
                setStatusMsg(null);
              }}
              className="p-1 text-[#a2a3a8] hover:text-[#ececee] hover:bg-[#2c2d31] rounded-[6px] transition-colors cursor-pointer"
              title="Убрать медиафайл"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <div className="space-y-1.5 py-1.5">
            <Upload className="w-4 h-4 text-[#a2a3a8] mx-auto" />
            <div className="text-[12px] text-[#ececee]">
              Перетащите видео, аудио или SRT/JSON
            </div>
            <div className="text-[11px] text-[#a2a3a8]">
              MP4, MOV, WebM, MP3, WAV · SRT, VTT, ASS, JSON
            </div>
          </div>
        )}

        <div className="mt-2.5 grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => mediaInputRef.current?.click()}
            className="h-[30px] px-2.5 rounded-[7px] bg-[#2c2d31] hover:bg-[#3a3b40] active:scale-[0.97] text-[12px] font-medium text-[#ececee] transition-all cursor-pointer whitespace-nowrap"
          >
            Выбрать медиа
          </button>
          <button
            type="button"
            onClick={toggleRecording}
            className={`h-[30px] px-2.5 rounded-[7px] text-[12px] font-medium flex items-center justify-center gap-1.5 active:scale-[0.97] transition-all cursor-pointer whitespace-nowrap ${
              isRecording
                ? 'bg-[#ec5d6b]/20 text-[#fca5a5] border border-[#ec5d6b]/50'
                : 'bg-[#2c2d31] hover:bg-[#3a3b40] text-[#ececee]'
            }`}
          >
            {isRecording ? (
              <>
                <Square className="w-3 h-3 fill-current" />
                <span className="font-mono tabular-nums">Стоп {recordSeconds}с</span>
              </>
            ) : (
              <>
                <Mic className="w-3 h-3" />
                Микрофон
              </>
            )}
          </button>
        </div>

        <input
          ref={mediaInputRef}
          type="file"
          accept="audio/*,video/*"
          className="hidden"
          onChange={handleMediaFile}
        />
      </div>

      {/* Recognition Settings Card */}
      <div className="rounded-[9px] bg-[#1b1c1e] border border-white/[0.08] p-3 space-y-2.5">
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="block text-[11px] font-medium text-[#a2a3a8]">Язык речи</span>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="w-full h-[30px] rounded-[7px] bg-[#131416] border border-white/[0.08] hover:border-white/[0.14] px-2 text-[12px] text-[#ececee] outline-none focus:border-[#2680eb] focus:shadow-[0_0_0_2px_rgba(38,128,235,0.2)] transition-colors"
            >
              {LANGUAGES.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1">
            <span className="block text-[11px] font-medium text-[#a2a3a8]">Формат слоёв</span>
            <select
              value={segMode}
              onChange={(e) => setSegMode(e.target.value as 'phrases' | 'words')}
              className="w-full h-[30px] rounded-[7px] bg-[#131416] border border-white/[0.08] hover:border-white/[0.14] px-2 text-[12px] text-[#ececee] outline-none focus:border-[#2680eb] focus:shadow-[0_0_0_2px_rgba(38,128,235,0.2)] transition-colors"
            >
              <option value="phrases">Фразами</option>
              <option value="words">По 1 слову</option>
            </select>
          </label>
        </div>

        {segMode === 'phrases' && (
          <div className="grid grid-cols-2 gap-3 pt-0.5">
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#a2a3a8]">Слов макс.</span>
                <span className="font-mono tabular-nums text-[#ececee]">{maxWords}</span>
              </div>
              <input
                type="range"
                min={1}
                max={10}
                value={maxWords}
                onChange={(e) => setMaxWords(Number(e.target.value))}
                className="studio-slider w-full"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#a2a3a8]">Букв макс.</span>
                <span className="font-mono tabular-nums text-[#ececee]">{maxChars}</span>
              </div>
              <input
                type="range"
                min={8}
                max={60}
                value={maxChars}
                onChange={(e) => setMaxChars(Number(e.target.value))}
                className="studio-slider w-full"
              />
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={handleTranscribe}
          disabled={!selectedFile || Boolean(busyStage)}
          className="w-full h-[32px] px-3 rounded-[7px] bg-[#1473e6] hover:bg-[#2680eb] active:scale-[0.98] disabled:opacity-45 disabled:cursor-not-allowed text-[12px] font-semibold text-white flex items-center justify-center gap-2 transition-all cursor-pointer"
        >
          {busyStage ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              {busyStage}
            </>
          ) : (
            'Создать субтитры автоматически'
          )}
        </button>

        {errorMsg && (
          <div className="rounded-[7px] bg-[#3b2611] border border-[#f59e0b]/40 px-2.5 py-2 text-[11px] text-[#fde68a] leading-snug">
            {errorMsg}
          </div>
        )}

        {statusMsg && !errorMsg && (
          <div className="text-[11px] text-[#4b9cf5]">{statusMsg}</div>
        )}
      </div>

      {/* External project subtitle loader */}
      <div className="rounded-[9px] bg-[#1b1c1e] border border-white/[0.08] p-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[12px] font-semibold text-[#ececee]">
            Из стороннего проекта
          </span>
          <span className="text-[11px] text-[#a2a3a8] tabular-nums">
            {subtitleCount} слоёв
          </span>
        </div>
        <button
          type="button"
          onClick={() => subFileInputRef.current?.click()}
          className="w-full h-[30px] px-3 rounded-[7px] bg-[#2c2d31] hover:bg-[#3a3b40] active:scale-[0.98] text-[12px] font-medium text-[#ececee] transition-all cursor-pointer"
        >
          Загрузить SRT / VTT / ASS / JSON
        </button>
        <input
          ref={subFileInputRef}
          type="file"
          accept=".srt,.vtt,.ass,.ssa,.json"
          className="hidden"
          onChange={handleExternalSubFile}
        />
        <p className="text-[11px] text-[#a2a3a8] leading-snug">
          В CEP-плагине есть автозагрузка Python, <span className="font-mono text-[#ececee]">faster-whisper</span> и модели прямо внутри панели, а также выбор слоя из AE и импорт с HTTP-серверов.
        </p>
      </div>

      {/* Transcript preview */}
      {transcript && (
        <div className="space-y-1.5">
          <div className="text-[11px] font-medium text-[#a2a3a8] px-0.5">Распознанный текст</div>
          <div className="rounded-[9px] bg-[#131416] border border-white/[0.08] p-2.5 text-[11px] text-[#ececee] leading-relaxed max-h-[140px] overflow-y-auto">
            {transcript}
          </div>
        </div>
      )}
    </div>
  );
};
