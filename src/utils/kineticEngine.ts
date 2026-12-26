import {
  CubicBezier,
  LayerAnimation,
  ParsedTimingEntry,
  SplitSettings,
  TextLayerItem,
} from '../types/kinetic';

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Evaluate cubic bezier y(x) using binary search / Newton-Raphson.
 * Mirrors CSS cubic-bezier(x1, y1, x2, y2) and AE KeyframeEase approximation.
 * Supports overshoot (y1 or y2 outside [0, 1]).
 */
export function evaluateCubicBezier(t: number, bezier: CubicBezier): number {
  const [x1, y1, x2, y2] = bezier;
  const x = clamp(t, 0, 1);
  if (x <= 0) return 0;
  if (x >= 1) return 1;

  const sampleCurveX = (u: number) =>
    ((1 - 3 * x2 + 3 * x1) * u + (3 * x2 - 6 * x1)) * u * u + 3 * x1 * u;
  const sampleCurveY = (u: number) =>
    ((1 - 3 * y2 + 3 * y1) * u + (3 * y2 - 6 * y1)) * u * u + 3 * y1 * u;
  const sampleCurveDerivativeX = (u: number) =>
    (3 * (1 - 3 * x2 + 3 * x1) * u + 2 * (3 * x2 - 6 * x1)) * u + 3 * x1;

  let u = x;
  for (let i = 0; i < 6; i++) {
    const err = sampleCurveX(u) - x;
    if (Math.abs(err) < 1e-5) break;
    const dx = sampleCurveDerivativeX(u);
    if (Math.abs(dx) < 1e-6) break;
    u -= err / dx;
  }

  // Fallback bisection if Newton stepped out of bounds
  if (u < 0 || u > 1 || Number.isNaN(u)) {
    let lo = 0;
    let hi = 1;
    u = x;
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) * 0.5;
      if (sampleCurveX(mid) < x) lo = mid;
      else hi = mid;
      u = mid;
    }
  }

  return sampleCurveY(clamp(u, 0, 1));
}

/**
 * Evaluate optional inertial overshoot curve for elastic kinetic typography.
 */
export function evaluateEasing(t: number, anim: LayerAnimation): number {
  const x = clamp(t, 0, 1);
  const base = evaluateCubicBezier(x, anim.bezier);
  if (!anim.useOvershoot || anim.overshootAmount <= 0) return base;

  // Damped harmonic settling tail added smoothly across progress
  const amp = anim.overshootAmount;
  const env = Math.sin(x * Math.PI) * Math.exp(-3.2 * x);
  const wave = Math.sin(x * Math.PI * 2.4);
  return x === 1 ? 1 : base + wave * env * amp * 0.55;
}

export interface ComputedLayerFrame {
  visible: boolean;
  x: number;
  y: number;
  scale: number;
  rotation: number;
  rotateX: number;
  opacity: number;
  tracking: number;
  blur: number;
  skewX: number;
  clipProgress: number; // 0 = fully clipped, 1 = fully visible
  phase: 'before' | 'in' | 'hold' | 'out' | 'after';
  localProgress: number;
}

export function computeLayerFrame(
  layer: TextLayerItem,
  time: number
): ComputedLayerFrame {
  if (!layer.visible || time < layer.startTime || time > layer.endTime) {
    return {
      visible: false,
      x: 0,
      y: 0,
      scale: 1,
      rotation: 0,
      rotateX: 0,
      opacity: 0,
      tracking: 0,
      blur: 0,
      skewX: 0,
      clipProgress: 0,
      phase: time < layer.startTime ? 'before' : 'after',
      localProgress: time < layer.startTime ? 0 : 1,
    };
  }

  const anim = layer.animation;
  const totalDur = Math.max(0.05, layer.endTime - layer.startTime);
  const localTime = time - layer.startTime;

  const inDur = Math.min(anim.inDuration, totalDur * 0.75);
  const outDur =
    anim.outMode === 'none'
      ? 0
      : Math.min(anim.outDuration, Math.max(0, totalDur - inDur));

  let eased = 1;
  let phase: ComputedLayerFrame['phase'] = 'hold';

  if (inDur > 0 && localTime < inDur) {
    phase = 'in';
    eased = evaluateEasing(localTime / inDur, anim);
  } else if (outDur > 0 && localTime > totalDur - outDur) {
    phase = 'out';
    const outProgress = clamp((localTime - (totalDur - outDur)) / outDur, 0, 1);
    const outEased = evaluateCubicBezier(outProgress, [0.55, 0, 0.85, 0.3]);

    if (anim.outMode === 'fade') {
      return {
        visible: true,
        x: 0,
        y: 0,
        scale: 1,
        rotation: 0,
        rotateX: 0,
        opacity: clamp(1 - outEased, 0, 1),
        tracking: 0,
        blur: anim.fromBlur > 0 ? outEased * (anim.fromBlur * 0.6) : 0,
        skewX: 0,
        clipProgress: 1,
        phase,
        localProgress: localTime / totalDur,
      };
    }

    if (anim.outMode === 'slideUp') {
      return {
        visible: true,
        x: 0,
        y: -outEased * Math.max(36, Math.abs(anim.fromY) * 0.8),
        scale: 1,
        rotation: 0,
        rotateX: 0,
        opacity: clamp(1 - outEased, 0, 1),
        tracking: 0,
        blur: outEased * 4,
        skewX: 0,
        clipProgress: anim.maskReveal ? 1 - outEased : 1,
        phase,
        localProgress: localTime / totalDur,
      };
    }

    // mirror
    eased = 1 - outEased;
  }

  const inv = 1 - eased;
  const opacityFactor =
    anim.fromOpacity === 100
      ? 1
      : clamp((anim.fromOpacity + (100 - anim.fromOpacity) * clamp(eased, 0, 1.1)) / 100, 0, 1);

  return {
    visible: true,
    x: anim.fromX * inv,
    y: anim.fromY * inv,
    scale: (anim.fromScale + (100 - anim.fromScale) * eased) / 100,
    rotation: anim.fromRotation * inv,
    rotateX: anim.fromRotateX * inv,
    opacity: opacityFactor,
    tracking: anim.fromTracking * inv,
    blur: Math.max(0, anim.fromBlur * inv),
    skewX: anim.fromSkewX * inv,
    clipProgress: anim.maskReveal ? clamp(eased, 0, 1) : 1,
    phase,
    localProgress: localTime / totalDur,
  };
}

/**
 * Format seconds to SMPTE-like timecode HH:MM:SS:FF
 */
export function formatTimecode(seconds: number, fps: number): string {
  const safe = Math.max(0, seconds);
  const wholeSec = Math.floor(safe);
  const frames = Math.floor((safe - wholeSec) * fps + 0.0001) % Math.max(1, Math.round(fps));
  const hrs = Math.floor(wholeSec / 3600);
  const mins = Math.floor((wholeSec % 3600) / 60);
  const secs = wholeSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hrs)}:${pad(mins)}:${pad(secs)}:${pad(frames)}`;
}

export function formatShortTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.floor((safe % 1) * 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(ms).padStart(2, '0')}`;
}

export function formatSrtTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe % 1) * 1000) % 1000;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

/**
 * Parse .SRT / .VTT timestamps into exact timed entries
 */
export function parseSrtOrVtt(raw: string): ParsedTimingEntry[] {
  const normalized = raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!normalized) return [];

  const blocks = normalized.split(/\n{2,}/);
  const entries: ParsedTimingEntry[] = [];

  const timeToSec = (str: string): number => {
    const clean = str.trim().replace(',', '.');
    const parts = clean.split(':');
    if (parts.length === 3) {
      return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
    }
    if (parts.length === 2) {
      return Number(parts[0]) * 60 + Number(parts[1]);
    }
    return Number(clean) || 0;
  };

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;

    const tcLineIndex = lines.findIndex((l) => l.includes('-->'));
    if (tcLineIndex === -1) continue;

    const [startRaw, endRaw] = lines[tcLineIndex].split('-->');
    const startTime = timeToSec(startRaw);
    const endTime = timeToSec(endRaw.split(' ')[0]);
    const text = lines.slice(tcLineIndex + 1).join(' ').trim();

    if (text && endTime > startTime) {
      entries.push({ text, startTime, endTime });
    }
  }

  return entries;
}

/**
 * Split source text according to chosen mode & max letters per layer
 */
export function splitTextToChunks(rawText: string, settings: SplitSettings): string[] {
  const source = settings.uppercase ? rawText.toUpperCase() : rawText;
  const trimmed = source.trim();
  if (!trimmed) return [];

  switch (settings.mode) {
    case 'chars': {
      const chars = Array.from(trimmed.replace(/\n+/g, settings.preserveSpaces ? ' ' : ''));
      return chars.filter((ch) => (settings.preserveSpaces ? true : ch.trim().length > 0));
    }
    case 'words': {
      return trimmed
        .split(/\s+/)
        .map((w) => w.trim())
        .filter(Boolean);
    }
    case 'lines': {
      return trimmed
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
    }
    case 'chunk': {
      const limit = Math.max(1, Math.round(settings.maxCharsPerLayer));
      const flat = trimmed.replace(/\s+/g, ' ');
      const chunks: string[] = [];
      let cursor = 0;

      while (cursor < flat.length) {
        let slice = flat.slice(cursor, cursor + limit);
        if (!settings.preserveSpaces) {
          slice = slice.trim();
        }
        if (slice.length > 0) chunks.push(slice);
        cursor += limit;
      }
      return chunks;
    }
    default:
      return [trimmed];
  }
}

/**
 * Build timed TextLayerItem array from raw text and settings
 */
export function buildLayersFromText(
  rawText: string,
  splitSettings: SplitSettings,
  baseAnimation: LayerAnimation,
  baseColor: string
): TextLayerItem[] {
  const chunks = splitTextToChunks(rawText, splitSettings);
  return chunks.map((text, index) => {
    const startTime = Number(
      (splitSettings.startOffset + index * splitSettings.staggerDelay).toFixed(3)
    );
    const endTime = Number(
      Math.max(startTime + 0.15, startTime + splitSettings.layerDuration).toFixed(3)
    );

    return {
      id: `layer-${index}-${Date.now().toString(36).slice(-4)}`,
      text,
      index,
      startTime,
      endTime,
      posX: 0,
      posY: 0,
      color: baseColor,
      fontSizeScale: 1,
      visible: true,
      animation: { ...baseAnimation, bezier: [...baseAnimation.bezier] as CubicBezier },
      customAnimation: false,
    };
  });
}

/**
 * Convert cubic bezier [x1, y1, x2, y2] to After Effects KeyframeEase influence percentages
 */
export function bezierToAeEase(bezier: CubicBezier): {
  outInfluence: number;
  inInfluence: number;
  outSpeed: number;
  inSpeed: number;
} {
  const [x1, y1, x2, y2] = bezier;
  const outInfluence = clamp(Math.round(x1 * 100), 1, 100);
  const inInfluence = clamp(Math.round((1 - x2) * 100), 1, 100);
  const outSpeed = Number((x1 > 0.01 ? (y1 / x1) * 0.25 : 0).toFixed(2));
  const inSpeed = Number((1 - x2 > 0.01 ? ((1 - y2) / (1 - x2)) * 0.25 : 0).toFixed(2));
  return { outInfluence, inInfluence, outSpeed, inSpeed };
}

export function generateUid(prefix = 'layer'): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Export current layers as an SRT subtitle string
 */
export function layersToSrt(layers: TextLayerItem[]): string {
  return layers
    .map(
      (layer, idx) =>
        `${idx + 1}\n${formatSrtTime(layer.startTime)} --> ${formatSrtTime(layer.endTime)}\n${layer.text}`
    )
    .join('\n\n');
}
