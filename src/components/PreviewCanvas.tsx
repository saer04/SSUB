import React, { useEffect, useRef } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Grid2x2,
  Pause,
  Play,
  Repeat,
  SkipBack,
} from 'lucide-react';
import {
  AspectRatioPreset,
  BackdropMode,
  CompSettings,
  TextLayerItem,
} from '../types/kinetic';
import { ASPECT_RATIO_PRESETS, FONT_OPTIONS } from '../data/presets';
import { computeLayerFrame, formatTimecode } from '../utils/kineticEngine';
import { MediaSourceInfo } from './AutoSubtitlePanel';

interface PreviewCanvasProps {
  comp: CompSettings;
  layers: TextLayerItem[];
  currentTime: number;
  isPlaying: boolean;
  selectedLayerId: string | null;
  mediaSource: MediaSourceInfo | null;
  onSelectLayer: (id: string) => void;
  onTogglePlay: () => void;
  onStepFrame: (delta: number) => void;
  onSeek: (time: number) => void;
  onUpdateComp: (patch: Partial<CompSettings>) => void;
}

export const PreviewCanvas: React.FC<PreviewCanvasProps> = ({
  comp,
  layers,
  currentTime,
  isPlaying,
  selectedLayerId,
  mediaSource,
  onSelectLayer,
  onTogglePlay,
  onStepFrame,
  onSeek,
  onUpdateComp,
}) => {
  const mediaRef = useRef<HTMLMediaElement | null>(null);
  const fontObj = FONT_OPTIONS.find((f) => f.id === comp.fontFamily) || FONT_OPTIONS[0];

  useEffect(() => {
    const el = mediaRef.current;
    if (!el || !mediaSource) return;
    if (isPlaying) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, [isPlaying, mediaSource]);

  useEffect(() => {
    const el = mediaRef.current;
    if (!el || !mediaSource) return;
    if (Math.abs(el.currentTime - currentTime) > 0.18) {
      try {
        el.currentTime = Math.min(el.duration || currentTime, Math.max(0, currentTime));
      } catch {
        // Ignore seek before metadata loaded
      }
    }
  }, [currentTime, mediaSource]);

  const aspectClass: Record<AspectRatioPreset, string> = {
    '16:9': 'aspect-video max-h-full w-auto max-w-full',
    '9:16': 'aspect-[9/16] h-full max-h-[54vh] w-auto',
    '1:1': 'aspect-square h-full max-h-[52vh] w-auto',
    '4:5': 'aspect-[4/5] h-full max-h-[54vh] w-auto',
  };

  const backdropStyle: Record<BackdropMode, string> = {
    dark: 'bg-[#101113]',
    slate: 'bg-gradient-to-br from-[#1f242e] via-[#17191d] to-[#111214]',
    light: 'bg-[#f1f2f5]',
    checker: 'checker-bg',
  };

  const handleAspectChange = (preset: AspectRatioPreset) => {
    const found = ASPECT_RATIO_PRESETS.find((p) => p.id === preset);
    if (found) {
      onUpdateComp({
        aspectRatio: preset,
        width: found.width,
        height: found.height,
      });
    }
  };

  // Scale font size proportionally from AE composition pixels to preview box
  const previewFontScale = comp.aspectRatio === '9:16' ? 0.34 : 0.48;
  const totalCount = layers.length;

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#1b1c1e]">
      {/* Viewport top utility bar */}
      <div className="flex items-center justify-between gap-4 px-4 py-2 bg-[#232427] border-b border-white/[0.08] shrink-0">
        <div className="flex items-center gap-0.5 p-[3px] rounded-[7px] bg-[#131416]">
          {ASPECT_RATIO_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => handleAspectChange(p.id)}
              className={`px-2.5 py-1 text-[11px] font-semibold rounded-[5px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                comp.aspectRatio === p.id
                  ? 'bg-[#3a3b40] text-[#ececee]'
                  : 'text-[#a2a3a8] hover:text-[#ececee]'
              }`}
            >
              {p.id}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-[11px] text-[#a2a3a8] font-mono tabular-nums">
          <span>
            {comp.width}×{comp.height}
          </span>
          <span aria-hidden="true">·</span>
          <span>{comp.fps} fps</span>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="flex items-center gap-0.5 p-[3px] rounded-[7px] bg-[#131416]">
            {(
              [
                { id: 'dark', label: 'Тёмн' },
                { id: 'slate', label: 'Град' },
                { id: 'light', label: 'Свет' },
                { id: 'checker', label: 'Альфа' },
              ] as { id: BackdropMode; label: string }[]
            ).map((bg) => (
              <button
                key={bg.id}
                type="button"
                onClick={() => onUpdateComp({ backdrop: bg.id })}
                className={`px-2 py-1 text-[11px] font-medium rounded-[5px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  comp.backdrop === bg.id
                    ? 'bg-[#3a3b40] text-[#ececee]'
                    : 'text-[#a2a3a8] hover:text-[#ececee]'
                }`}
              >
                {bg.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => onUpdateComp({ showSafeAreas: !comp.showSafeAreas })}
            title="Показать направляющие Safe Areas"
            className={`p-1.5 rounded-[7px] border transition-colors cursor-pointer ${
              comp.showSafeAreas
                ? 'bg-[#2680eb]/20 border-[#2680eb] text-[#ececee]'
                : 'bg-[#2c2d31] border-transparent text-[#a2a3a8] hover:text-[#ececee] hover:bg-[#3a3b40]'
            }`}
          >
            <Grid2x2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Main composition stage */}
      <div className="flex-1 min-h-0 flex items-center justify-center p-5 overflow-hidden bg-[#131416]">
        <div
          className={`relative ${aspectClass[comp.aspectRatio]} ${backdropStyle[comp.backdrop]} rounded-[9px] border border-white/[0.1] overflow-hidden flex items-center justify-center shadow-2xl shadow-black/50`}
          style={{
            width: comp.aspectRatio === '16:9' ? '100%' : undefined,
            perspective: '1100px',
          }}
        >
          {/* Optional AE Safe Title & Action Guides */}
          {comp.showSafeAreas && (
            <div className="pointer-events-none absolute inset-0 z-20">
              <div className="absolute inset-[5%] border border-white/15 border-dashed" />
              <div className="absolute inset-[10%] border border-white/10" />
              <div className="absolute left-1/2 top-0 bottom-0 w-px bg-white/10" />
              <div className="absolute top-1/2 left-0 right-0 h-px bg-white/10" />
            </div>
          )}

          {/* Synced video/audio media layer */}
          {mediaSource?.type === 'video' && (
            <video
              ref={(node) => {
                mediaRef.current = node;
              }}
              src={mediaSource.url}
              playsInline
              className="absolute inset-0 w-full h-full object-cover opacity-90"
            />
          )}
          {mediaSource?.type === 'audio' && (
            <audio
              ref={(node) => {
                mediaRef.current = node;
              }}
              src={mediaSource.url}
              className="hidden"
            />
          )}

          {/* Render kinetic typography layers */}
          <div
            className="relative w-full h-full flex items-center justify-center z-10"
            style={{ transformStyle: 'preserve-3d', containerType: 'size' }}
          >
            {layers.length === 0 ? (
              <div className="text-sm text-[#a2a3a8] px-6 text-center">
                Введите текст, загрузите медиа или импортируйте SRT справа, чтобы увидеть предпросмотр
              </div>
            ) : (
              layers.map((layer, idx) => {
                const frame = computeLayerFrame(layer, currentTime);
                if (!frame.visible) return null;

                const baseOffsetX = layer.posX; // %
                const baseOffsetY = layer.posY; // %

                const sizePx = Math.max(
                  14,
                  Math.round(comp.fontSize * (layer.fontSizeScale || 1) * previewFontScale)
                );

                let pxOffsetX = 0;
                let pxOffsetY = 0;
                if (comp.autoArrange === 'stack') {
                  const stepY = sizePx * comp.lineGap;
                  pxOffsetY = (idx - (totalCount - 1) / 2) * stepY;
                } else if (comp.autoArrange === 'row') {
                  const stepX = sizePx * comp.letterGap;
                  pxOffsetX = (idx - (totalCount - 1) / 2) * stepX;
                }

                const isSelected = layer.id === selectedLayerId;
                const displayColor =
                  comp.backdrop === 'light' &&
                  (layer.color.toLowerCase() === '#eceef2' || layer.color.toLowerCase() === '#eceeef')
                    ? '#131416'
                    : layer.color;

                const clipInsetTop = layer.animation.maskReveal
                  ? Math.max(0, (1 - frame.clipProgress) * 100)
                  : 0;

                const textElement = (
                  <span
                    className="inline-block whitespace-pre leading-[1.05] select-none transition-[outline] duration-100"
                    style={{
                      fontFamily: fontObj.cssFamily,
                      fontWeight: comp.fontWeight,
                      fontSize: `${sizePx}px`,
                      color: displayColor,
                      letterSpacing: `${frame.tracking}em`,
                      transform: `translate3d(${frame.x * previewFontScale * 1.4}px, ${frame.y * previewFontScale * 1.4}px, 0) scale(${frame.scale}) rotate(${frame.rotation}deg) rotateX(${frame.rotateX}deg) skewX(${frame.skewX}deg)`,
                      opacity: frame.opacity,
                      filter: frame.blur > 0.15 ? `blur(${(frame.blur * previewFontScale * 1.1).toFixed(2)}px)` : 'none',
                      transformOrigin: 'center center',
                      willChange: 'transform, opacity, filter',
                    }}
                  >
                    {layer.text}
                  </span>
                );

                return (
                  <div
                    key={layer.id}
                    onClick={() => onSelectLayer(layer.id)}
                    className={`absolute flex items-center justify-center cursor-pointer ${
                      isSelected ? 'z-30' : 'z-10'
                    }`}
                    style={{
                      transform: `translate(calc(${baseOffsetX}cqw + ${pxOffsetX}px), calc(${baseOffsetY}cqh + ${pxOffsetY}px))`,
                      clipPath: layer.animation.maskReveal
                        ? `inset(-6% -8% ${clipInsetTop}% -8%)`
                        : undefined,
                    }}
                  >
                    <div
                      className={`relative px-2 py-0.5 rounded-[4px] ${
                        isSelected
                          ? 'outline outline-1 outline-dashed outline-[#2680eb] bg-[#1473e6]/10'
                          : 'hover:outline hover:outline-1 hover:outline-dashed hover:outline-white/25'
                      }`}
                    >
                      {textElement}
                      {isSelected && (
                        <span className="absolute -top-4 left-0 text-[10px] font-mono text-[#4b9cf5] whitespace-nowrap pointer-events-none">
                          #{idx + 1} · {layer.customAnimation ? 'Свой стиль' : 'Пресет'}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Transport bar */}
      <div className="flex items-center justify-between gap-4 px-4 py-2 border-t border-white/[0.08] bg-[#232427] shrink-0">
        <div className="flex items-center gap-2.5">
          <div className="font-mono text-[13px] font-medium tabular-nums text-[#ececee] tracking-wide w-[108px]">
            {formatTimecode(currentTime, comp.fps)}
          </div>
          <span className="text-[11px] font-mono tabular-nums text-[#a2a3a8]">
            / {formatTimecode(comp.duration, comp.fps)}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onSeek(0)}
            title="В начало (Home)"
            className="p-2 rounded-[7px] text-[#a2a3a8] hover:text-[#ececee] hover:bg-[#2c2d31] transition-colors cursor-pointer"
          >
            <SkipBack className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onStepFrame(-1)}
            title="Кадр назад (←)"
            className="p-2 rounded-[7px] text-[#a2a3a8] hover:text-[#ececee] hover:bg-[#2c2d31] transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onTogglePlay}
            title="Воспроизвести / Пауза (Space)"
            className="w-9 h-8 flex items-center justify-center rounded-[7px] bg-[#1473e6] hover:bg-[#2680eb] active:scale-[0.95] text-white transition-all cursor-pointer"
          >
            {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
          </button>
          <button
            type="button"
            onClick={() => onStepFrame(1)}
            title="Кадр вперёд (→)"
            className="p-2 rounded-[7px] text-[#a2a3a8] hover:text-[#ececee] hover:bg-[#2c2d31] transition-colors cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => onUpdateComp({ loop: !comp.loop })}
            title="Повтор воспроизведения"
            className={`p-2 rounded-[7px] transition-colors cursor-pointer ${
              comp.loop
                ? 'text-[#4b9cf5] bg-[#2680eb]/20'
                : 'text-[#a2a3a8] hover:text-[#ececee] hover:bg-[#2c2d31]'
            }`}
          >
            <Repeat className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-2 text-[11px]">
          <button
            type="button"
            onClick={() => {
              const nextOrder: Record<CompSettings['autoArrange'], CompSettings['autoArrange']> = {
                stack: 'center',
                center: 'row',
                row: 'stack',
              };
              onUpdateComp({ autoArrange: nextOrder[comp.autoArrange] });
            }}
            className="h-[28px] px-2.5 rounded-[7px] bg-[#2c2d31] hover:bg-[#3a3b40] text-[#ececee] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Раскладка:{' '}
            {comp.autoArrange === 'stack'
              ? 'Столбец'
              : comp.autoArrange === 'row'
                ? 'В строку'
                : 'По центру'}
          </button>
        </div>
      </div>
    </div>
  );
};
