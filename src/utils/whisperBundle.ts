export function generateTranscribeWhisperPy(): string {
  return `#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
SSUB — Autonomous Local Subtitle Engine (v4)
Supports faster-whisper (preferred) and openai-whisper fallback.
Streams real-time JSON progress events to stderr and emits final JSON to stdout.

Flags:
  --check                  Report installed engine & cached models as JSON
  --download-model <name>  Pre-download a Whisper model into --models-dir
  --models-dir <path>      Persistent directory for cached Whisper models
"""

import argparse
import json
import os
import shutil
import sys
import threading
import time
import traceback

# Safe runtime env defaults to prevent OpenMP / HuggingFace / tokenizer deadlocks
os.environ.setdefault("KMP_DUPLICATE_LIB_OK", "TRUE")
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
os.environ.setdefault("HF_HUB_DISABLE_PROGRESS_BARS", "1")
os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
os.environ.setdefault("OMP_NUM_THREADS", str(min(4, os.cpu_count() or 2)))

# Force UTF-8 on Windows to avoid cp1251/cp1252 crashes on Cyrillic text/paths
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass


def emit_progress(stage, pct=None, detail=""):
    payload = {"type": "progress", "stage": stage, "detail": str(detail or "")}
    if pct is not None:
        try:
            payload["pct"] = max(0, min(100, int(round(float(pct)))))
        except Exception:
            pass
    try:
        sys.stderr.write(json.dumps(payload, ensure_ascii=False) + "\\n")
        sys.stderr.flush()
    except Exception:
        pass


class _Heartbeat:
    """Emits elapsed-time progress ticks so the UI never looks frozen during model load or decode."""

    def __init__(self, stage, pct, label, interval=2.0):
        self.stage = stage
        self.pct = pct
        self.label = label
        self.interval = interval
        self._stop = threading.Event()
        self._t0 = time.monotonic()
        self._thread = threading.Thread(target=self._run, daemon=True)

    def start(self):
        emit_progress(self.stage, self.pct, self.label)
        self._thread.start()
        return self

    def update(self, stage=None, pct=None, label=None):
        if stage is not None:
            self.stage = stage
        if pct is not None:
            self.pct = pct
        if label is not None:
            self.label = label

    def stop(self):
        self._stop.set()
        try:
            self._thread.join(timeout=0.5)
        except Exception:
            pass

    def _run(self):
        while not self._stop.wait(self.interval):
            elapsed = int(time.monotonic() - self._t0)
            emit_progress(self.stage, self.pct, f"{self.label} ({elapsed}с)")


def check_package(name):
    try:
        __import__(name)
        return True
    except Exception:
        return False


def is_model_cached(model_name, models_dir):
    if not models_dir or not os.path.isdir(models_dir):
        return False
    target = model_name.lower()
    # HuggingFace Hub cache format: models--Systran--faster-whisper-<name>
    for entry in os.listdir(models_dir):
        low = entry.lower()
        if ("faster-whisper-" + target) in low or low == target:
            full = os.path.join(models_dir, entry)
            if os.path.isdir(full):
                for _root, _dirs, files in os.walk(full):
                    for fn in files:
                        if fn.endswith(".bin") or fn.endswith(".pt"):
                            return True
    return False


def do_check(model_name, models_dir):
    has_faster = check_package("faster_whisper")
    has_openai = check_package("whisper")
    has_av = check_package("av")
    has_ffmpeg = bool(shutil.which("ffmpeg"))
    engine = "faster-whisper" if has_faster else ("openai-whisper" if has_openai else "none")
    cached = is_model_cached(model_name, models_dir) if has_faster else False
    print(json.dumps({
        "ok": has_faster or has_openai,
        "engine": engine,
        "hasFasterWhisper": has_faster,
        "hasOpenaiWhisper": has_openai,
        "hasPyAV": has_av,
        "hasFfmpeg": has_ffmpeg or has_av,
        "model": model_name,
        "modelCached": cached,
        "modelsDir": models_dir or "",
        "python": sys.executable,
    }, ensure_ascii=False))


def do_download_model(model_name, models_dir):
    if models_dir:
        os.makedirs(models_dir, exist_ok=True)

    emit_progress("downloading_model", 5, "Загрузка модели " + model_name + "...")

    if check_package("faster_whisper"):
        # Download with huggingface_hub progress if available
        repo_map = {
            "tiny": "Systran/faster-whisper-tiny",
            "tiny.en": "Systran/faster-whisper-tiny.en",
            "base": "Systran/faster-whisper-base",
            "base.en": "Systran/faster-whisper-base.en",
            "small": "Systran/faster-whisper-small",
            "small.en": "Systran/faster-whisper-small.en",
            "medium": "Systran/faster-whisper-medium",
            "medium.en": "Systran/faster-whisper-medium.en",
            "large-v3": "Systran/faster-whisper-large-v3",
            "large-v3-turbo": "mobiuslabsgmbh/faster-whisper-large-v3-turbo",
        }
        repo_id = repo_map.get(model_name, "Systran/faster-whisper-" + model_name)
        try:
            from huggingface_hub import snapshot_download
            emit_progress("downloading_model", 15, repo_id)
            snapshot_download(
                repo_id=repo_id,
                cache_dir=models_dir if models_dir else None,
                ignore_patterns=["*.md", "*.txt"],
            )
            emit_progress("downloading_model", 90, "Проверка модели...")
        except Exception:
            # Fallback to WhisperModel initializer which fetches the model directly
            from faster_whisper import WhisperModel
            WhisperModel(
                model_name,
                device="cpu",
                compute_type="int8",
                download_root=models_dir if models_dir else None,
            )

        emit_progress("downloading_model", 100, "Модель " + model_name + " готова")
        print(json.dumps({
            "ok": True,
            "engine": "faster-whisper",
            "model": model_name,
            "modelsDir": models_dir or "",
        }, ensure_ascii=False))
        return

    if check_package("whisper"):
        import whisper
        emit_progress("downloading_model", 25, "Загрузка модели openai-whisper " + model_name)
        whisper.load_model(model_name, download_root=models_dir if models_dir else None)
        emit_progress("downloading_model", 100, "Модель " + model_name + " готова")
        print(json.dumps({
            "ok": True,
            "engine": "openai-whisper",
            "model": model_name,
            "modelsDir": models_dir or "",
        }, ensure_ascii=False))
        return

    print(json.dumps({
        "ok": False,
        "error": "Движок Whisper не установлен."
    }, ensure_ascii=False))
    sys.exit(2)


def group_words(words, mode="phrases", max_words=4, max_chars=26):
    if mode == "words":
        result = []
        for w in words:
            text = str(w.get("word", "")).strip()
            if not text:
                continue
            start = round(float(w.get("start", 0.0)), 3)
            end = round(max(start + 0.1, float(w.get("end", start + 0.25))), 3)
            result.append({"text": text, "startTime": start, "endTime": end})
        return result

    cues = []
    bucket = []
    char_len = 0

    def flush():
        nonlocal bucket, char_len
        if not bucket:
            return
        text = " ".join(w["word"].strip() for w in bucket).strip()
        start = round(float(bucket[0]["start"]), 3)
        end = round(max(start + 0.18, float(bucket[-1]["end"])), 3)
        if text:
            cues.append({"text": text, "startTime": start, "endTime": end})
        bucket = []
        char_len = 0

    for w in words:
        token = str(w.get("word", "")).strip()
        if not token:
            continue
        projected_len = char_len + (1 if bucket else 0) + len(token)
        if bucket and (len(bucket) >= max_words or projected_len > max_chars):
            flush()
        elif bucket and (w["start"] - bucket[-1]["end"]) > 0.65:
            flush()
        bucket.append({"word": token, "start": float(w["start"]), "end": float(w["end"])})
        char_len = char_len + (1 if len(bucket) > 1 else 0) + len(token)
        if token.endswith((".", "!", "?", "...")):
            flush()

    flush()
    # Deduplicate consecutive identical cues produced by Whisper hallucinations
    deduped = []
    for c in cues:
        norm = c["text"].strip().lower()
        if deduped and deduped[-1]["text"].strip().lower() == norm and (c["startTime"] - deduped[-1]["endTime"]) < 0.8:
            deduped[-1]["endTime"] = max(deduped[-1]["endTime"], c["endTime"])
            continue
        deduped.append(c)
    return deduped


def load_audio_slice(media_path, clip_start=None, clip_end=None):
    """
    Decode audio (and slice to [clip_start, clip_end] if provided) into 16kHz mono float32.
    Returns (audio_input_or_path, offset_sec, duration_sec).
    """
    has_clip = (clip_start is not None and clip_start > 0.05) or (clip_end is not None and clip_end > 0)
    if not has_clip:
        return media_path, 0.0, 0.0

    start_s = max(0.0, float(clip_start or 0.0))
    end_s = float(clip_end) if (clip_end is not None and clip_end > start_s) else None

    try:
        import numpy as np
        from faster_whisper.audio import decode_audio

        sr = 16000
        audio = decode_audio(media_path, sampling_rate=sr)
        total_dur = float(len(audio)) / float(sr) if sr > 0 else 0.0
        i0 = max(0, min(len(audio), int(round(start_s * sr))))
        i1 = len(audio) if end_s is None else max(i0, min(len(audio), int(round(end_s * sr))))
        if i1 - i0 < int(0.1 * sr):
            return np.zeros(0, dtype=np.float32), start_s, 0.0
        sliced = np.ascontiguousarray(audio[i0:i1], dtype=np.float32)
        return sliced, float(i0) / float(sr), float(len(sliced)) / float(sr)
    except Exception:
        return media_path, 0.0, 0.0


def run_faster_whisper(media_path, model_name, language, models_dir, clip_start=None, clip_end=None):
    from faster_whisper import WhisperModel
    if models_dir:
        os.makedirs(models_dir, exist_ok=True)

    cached = is_model_cached(model_name, models_dir)
    cpu_threads = max(1, min(4, os.cpu_count() or 2))
    load_label = ("Загрузка модели " + model_name) if cached else ("Скачивание/загрузка модели " + model_name)
    hb = _Heartbeat("loading_model", 8, load_label, interval=2.0).start()
    try:
        try:
            # Force CPU + int8 by default: avoids CUDA/cuBLAS deadlocks on Windows PCs with partial drivers.
            # When already cached, local_files_only=True skips slow/blocked HuggingFace network checks.
            model = WhisperModel(
                model_name,
                device="cpu",
                compute_type="int8",
                cpu_threads=cpu_threads,
                num_workers=1,
                download_root=models_dir if models_dir else None,
                local_files_only=cached,
            )
        except Exception:
            model = WhisperModel(
                model_name,
                device="cpu",
                compute_type="int8",
                cpu_threads=cpu_threads,
                num_workers=1,
                download_root=models_dir if models_dir else None,
                local_files_only=False,
            )

        hb.update("decoding", 16, "Подготовка аудио...")
        audio_input, offset_sec, slice_dur = load_audio_slice(media_path, clip_start, clip_end)
        if hasattr(audio_input, "shape") and audio_input.shape[0] == 0:
            emit_progress("done", 100, "Пустой отрезок")
            return [], "", language

        lang_arg = None if language == "auto" else language
        hb.update("transcribing", 22, "Распознавание речи...")

        # vad_filter=False prevents silero-vad / onnxruntime C++ deadlocks on portable Windows Python & short clips.
        # beam_size=1 + temperature=0.0 prevents 30x retry loops on noisy/short 3s clips and speeds up CPU by ~6x.
        segments_gen, info = model.transcribe(
            audio_input,
            language=lang_arg,
            beam_size=1,
            best_of=1,
            temperature=0.0,
            vad_filter=False,
            word_timestamps=True,
            condition_on_previous_text=False,
            compression_ratio_threshold=2.2,
            no_speech_threshold=0.6,
            log_prob_threshold=-1.0,
        )

        duration = slice_dur or float(getattr(info, "duration", 0.0) or 0.0)
        segments_list = []
        for seg in segments_gen:
            segments_list.append(seg)
            if duration > 0:
                pct = 22 + min(1.0, max(0.0, seg.end / duration)) * 72
                hb.update("transcribing", pct, (seg.text.strip()[:36] or "Обработка..."))
                emit_progress("transcribing", pct, seg.text.strip()[:42])
    finally:
        hb.stop()

    words = []
    full_text = []
    for seg in segments_list:
        txt = seg.text.strip()
        if txt:
            full_text.append(txt)
        if seg.words:
            for w in seg.words:
                words.append({
                    "word": w.word,
                    "start": float(w.start) + offset_sec,
                    "end": float(w.end) + offset_sec,
                })
        elif txt:
            words.append({
                "word": txt,
                "start": float(seg.start) + offset_sec,
                "end": float(seg.end) + offset_sec,
            })

    emit_progress("finalizing", 98, "Сборка таймингов...")
    return words, " ".join(full_text).strip(), getattr(info, "language", language)


def run_openai_whisper(media_path, model_name, language, models_dir):
    import whisper
    hb = _Heartbeat("loading_model", 10, "Загрузка openai-whisper " + model_name, interval=2.0).start()
    try:
        model = whisper.load_model(model_name, download_root=models_dir if models_dir else None)
        kwargs = {
            "word_timestamps": True,
            "fp16": False,
            "temperature": 0.0,
            "beam_size": 1,
            "condition_on_previous_text": False,
        }
        if language != "auto":
            kwargs["language"] = language
        hb.update("transcribing", 30, "Распознавание речи...")
        res = model.transcribe(media_path, **kwargs)
    finally:
        hb.stop()
    words = []
    for seg in res.get("segments", []):
        if seg.get("words"):
            for w in seg["words"]:
                words.append({"word": w["word"], "start": w["start"], "end": w["end"]})
        else:
            words.append({"word": seg["text"].strip(), "start": seg["start"], "end": seg["end"]})
    emit_progress("finalizing", 98, "Сборка таймингов...")
    return words, str(res.get("text", "")).strip(), res.get("language", language)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("media_path", nargs="?", default="")
    parser.add_argument("--model", default="small")
    parser.add_argument("--lang", default="auto")
    parser.add_argument("--mode", default="phrases", choices=["phrases", "words"])
    parser.add_argument("--max-words", type=int, default=4)
    parser.add_argument("--max-chars", type=int, default=26)
    parser.add_argument("--models-dir", default="")
    parser.add_argument("--clip-start", dest="clip_start", type=float, default=None)
    parser.add_argument("--clip-end", dest="clip_end", type=float, default=None)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--download-model", dest="download_model", default="")
    args = parser.parse_args()

    if args.check:
        do_check(args.model, args.models_dir)
        return

    if args.download_model:
        try:
            do_download_model(args.download_model, args.models_dir)
        except Exception as exc:
            print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
            sys.exit(3)
        return

    if not args.media_path or not os.path.exists(args.media_path):
        print(json.dumps({"error": "Файл не найден: " + (args.media_path or "(пусто)")}, ensure_ascii=False))
        sys.exit(1)

    try:
        try:
            words, transcript, detected = run_faster_whisper(
                args.media_path,
                args.model,
                args.lang,
                args.models_dir,
                args.clip_start,
                args.clip_end,
            )
            engine = "faster-whisper"
        except ImportError:
            words, transcript, detected = run_openai_whisper(
                args.media_path, args.model, args.lang, args.models_dir
            )
            engine = "openai-whisper"

        cues = group_words(words, args.mode, args.max_words, args.max_chars)
        emit_progress("done", 100, "Готово: " + str(len(cues)))
        print(json.dumps({
            "ok": True,
            "engine": engine,
            "language": detected,
            "transcript": transcript,
            "segments": cues
        }, ensure_ascii=False))
    except ImportError:
        print(json.dumps({
            "error": "ENGINE_MISSING",
            "message": "Не установлен faster-whisper или openai-whisper."
        }, ensure_ascii=False))
        sys.exit(2)
    except Exception as exc:
        err_str = str(exc) or traceback.format_exc()
        print(json.dumps({"error": err_str}, ensure_ascii=False))
        sys.exit(3)


if __name__ == "__main__":
    main()
`;
}

export function generateInstallWhisperBat(): string {
  return `@echo off
chcp 65001 >nul
echo Установка локального движка субтитров faster-whisper...
python --version >nul 2>&1
if errorlevel 1 (
  echo [ОШИБКА] Python не найден. Плагин скачает portable Python автоматически прямо из панели AE!
  echo Либо установите Python 3.10+ с python.org и отметьте Add to PATH.
  pause
  exit /b 1
)
python -m pip install --upgrade pip
python -m pip install faster-whisper
echo.
echo Готово! Теперь в панели SSUB нажмите "Распознать и создать субтитры".
pause
`;
}

export function generateInstallWhisperSh(): string {
  return `#!/usr/bin/env bash
set -e
echo "Установка локального движка субтитров faster-whisper..."
if ! command -v python3 >/dev/null 2>&1; then
  echo "[ОШИБКА] python3 не найден. Установите Python 3.10+ или xcode-select --install."
  exit 1
fi
VENV_DIR="$HOME/Library/Application Support/KineticTypeCEP/engine/venv"
mkdir -p "$(dirname "$VENV_DIR")"
if [ ! -d "$VENV_DIR" ]; then
  python3 -m venv "$VENV_DIR"
fi
"$VENV_DIR/bin/python" -m pip install --upgrade pip
"$VENV_DIR/bin/python" -m pip install faster-whisper
echo "Готово! Движок установлен в $VENV_DIR"
`;
}
