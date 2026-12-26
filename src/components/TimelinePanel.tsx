import React, { useEffect, useRef, useState } from 'react';
import {
  AlignLeft,
  Copy,
  Eye,
  EyeOff,
  Plus,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { CompSettings, TextLayerItem } from '../types/kinetic';
import { clamp, formatShortTime } from '../utils/kineticEngine';

interface TimelinePanelProps {
  comp: CompSettings;
  layers: TextLayerItem[];
  currentTime: number;
  selectedLayerId: string | null;
  onSeek: (time: number) => void;
  onSelectLayer: (id: string) => void;
  onUpdateLayer: (id: string, patch: Partial<TextLayerItem>) => void;
  onDuplicateLayer: (id: string) => void;
  onDeleteLayer: (id: string) => void;
  onAddLayer: () => void;
  onAutoStagger: () => void;
}

type DragState =
  | {
      type: 'scrub';
    }
  | {
      type: 'move' | 'trim-in' | 'trim-out';
      layerId: string;
      startX: number;
      origStart: number;
      origEnd: number;
    };

export const TimelinePanel: React.FC<TimelinePanelProps> = ({
  comp,
  layers,
  currentTime,
  selectedLayerId,
  onSeek,
  onSelectLayer,
  onUpdateLayer,
  onDuplicateLayer,
  onDeleteLayer,
  onAddLayer,
  onAutoStagger,
}) => {
  const trackContainerRef = useRef<HTMLDivElement | null>(null);
  const [pxPerSec, setPxPerSec] = useState(145);
  const [drag, setDrag] = useState<DragState | null>(null);

  const maxEnd = Math.max(comp.duration, ...layers.map((l) => l.endTime), 4);
  const timelineDuration = Math.ceil(maxEnd + 1);
  const trackWidth = Math.max(600, timelineDuration * pxPerSec);

  const getTimeFromClientX = (clientX: number): number => {
    const el = trackContainerRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left + el.scrollLeft;
    return clamp(x / pxPerSec, 0, timelineDuration);
  };

  useEffect(() => {
    if (!drag) return;

    const handleMove = (e: PointerEvent) => {
      if (drag.type === 'scrub') {
        onSeek(getTimeFromClientX(e.clientX));
        return;
      }

      const deltaSec = (e.clientX - drag.startX) / pxPerSec;
      const snapStep = 1 / Math.max(1, comp.fps);
      const snap = (v: number) => Math.round(v / snapStep) * snapStep;

      if (drag.type === 'move') {
        const dur = drag.origEnd - drag.origStart;
        const nextStart = clamp(snap(drag.origStart + deltaSec), 0, Math.max(0, timelineDuration - dur));
        onUpdateLayer(drag.layerId, {
          startTime: Number(nextStart.toFixed(3)),
          endTime: Number((nextStart + dur).toFixed(3)),
        });
      } else if (drag.type === 'trim-in') {
        const nextStart = clamp(snap(drag.origStart + deltaSec), 0, drag.origEnd - 0.15);
        onUpdateLayer(drag.layerId, { startTime: Number(nextStart.toFixed(3)) });
      } else if (drag.type === 'trim-out') {
        const nextEnd = clamp(snap(drag.origEnd + deltaSec), drag.origStart + 0.15, timelineDuration);
        onUpdateLayer(drag.layerId, { endTime: Number(nextEnd.toFixed(3)) });
      }
    };

    const handleUp = () => setDrag(null);

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [drag, pxPerSec, comp.fps, timelineDuration, onSeek, onUpdateLayer]);

  const majorStep = pxPerSec < 85 ? 2 : 1;
  const ticks: number[] = [];
  for (let t = 0; t <= timelineDuration; t += majorStep) {
    ticks.push(t);
  }

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#1b1c1e] border-t border-white/[0.08]">
      {/* Timeline toolbar */}
      <div className="flex items-center justify-between gap-4 px-4 py-1.5 bg-[#232427] border-b border-white/[0.08] shrink-0">
        <div className="flex items-center gap-2.5">
          <span className="text-[12px] font-semibold text-[#ececee]">Таймлайн</span>
          <span className="text-[11px] text-[#a2a3a8] tabular-nums">
            {layers.length} {layers.length === 1 ? 'слой' : layers.length < 5 ? 'слоя' : 'слоёв'}
          </span>
          <span className="text-white/[0.12]" aria-hidden="true">|</span>
          <button
            type="button"
            onClick={onAddLayer}
            className="flex items-center gap-1 h-[26px] px-2.5 text-[11px] font-semibold rounded-[6px] bg-[#2c2d31] hover:bg-[#3a3b40] text-[#ececee] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Слой
          </button>
          <button
            type="button"
            onClick={onAutoStagger}
            title="Автоматически выровнять слои лесенкой по шагу"
            className="flex items-center gap-1 h-[26px] px-2.5 text-[11px] font-semibold rounded-[6px] bg-[#2c2d31] hover:bg-[#3a3b40] text-[#ececee] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <AlignLeft className="w-3.5 h-3.5 text-[#4b9cf5]" />
            Лесенка
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPxPerSec((z) => clamp(z - 30, 55, 340))}
            title="Отдалить таймлайн"
            className="p-1 rounded-[6px] text-[#a2a3a8] hover:text-[#ececee] hover:bg-[#2c2d31] transition-colors cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <input
            type="range"
            min={55}
            max={340}
            value={pxPerSec}
            onChange={(e) => setPxPerSec(Number(e.target.value))}
            className="studio-slider w-20"
            aria-label="Масштаб таймлайна"
          />
          <button
            type="button"
            onClick={() => setPxPerSec((z) => clamp(z + 30, 55, 340))}
            title="Приблизить таймлайн"
            className="p-1 rounded-[6px] text-[#a2a3a8] hover:text-[#ececee] hover:bg-[#2c2d31] transition-colors cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Layers grid + scrollable timeline tracks */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left fixed layer header column */}
        <div className="w-[232px] shrink-0 border-r border-white/[0.08] flex flex-col bg-[#232427]">
          <div className="h-[26px] border-b border-white/[0.08] px-3 flex items-center text-[11px] font-medium text-[#a2a3a8] shrink-0">
            Текстовые слои
          </div>
          <div className="flex-1 overflow-y-auto">
            {layers.length === 0 ? (
              <div className="px-3 py-6 text-[11px] text-[#a2a3a8]">
                Нет слоёв. Добавьте текст или нажмите «Слой».
              </div>
            ) : (
              layers.map((layer, idx) => {
                const isSelected = layer.id === selectedLayerId;
                return (
                  <div
                    key={layer.id}
                    onClick={() => onSelectLayer(layer.id)}
                    className={`group h-[34px] px-2.5 flex items-center justify-between gap-2 border-b border-white/[0.05] cursor-pointer transition-colors ${
                      isSelected ? 'bg-[#2680eb]/20 text-[#ececee]' : 'hover:bg-[#2c2d31] text-[#ececee]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onUpdateLayer(layer.id, { visible: !layer.visible });
                        }}
                        className="text-[#a2a3a8] hover:text-[#ececee] shrink-0 cursor-pointer"
                        title={layer.visible ? 'Скрыть слой' : 'Показать слой'}
                      >
                        {layer.visible ? (
                          <Eye className="w-3.5 h-3.5" />
                        ) : (
                          <EyeOff className="w-3.5 h-3.5 opacity-40" />
                        )}
                      </button>
                      <span className="font-mono text-[10px] text-[#a2a3a8] tabular-nums w-4 shrink-0">
                        {idx + 1}
                      </span>
                      <span
                        className={`text-[12px] truncate ${
                          !layer.visible ? 'opacity-45 line-through' : ''
                        }`}
                      >
                        {layer.text || 'Пустой слой'}
                      </span>
                    </div>

                    <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDuplicateLayer(layer.id);
                        }}
                        title="Дублировать слой"
                        className="p-1 text-[#a2a3a8] hover:text-[#ececee] rounded-[4px] cursor-pointer"
                      >
                        <Copy className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteLayer(layer.id);
                        }}
                        title="Удалить слой"
                        className="p-1 text-[#a2a3a8] hover:text-[#ec5d6b] rounded-[4px] cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right scrollable ruler + layer bars */}
        <div
          ref={trackContainerRef}
          className="flex-1 min-w-0 overflow-x-auto overflow-y-auto relative select-none bg-[#131416]"
        >
          <div style={{ width: `${trackWidth}px` }} className="relative min-h-full">
            {/* Timecode ruler */}
            <div
              onPointerDown={(e) => {
                onSeek(getTimeFromClientX(e.clientX));
                setDrag({ type: 'scrub' });
              }}
              className="sticky top-0 z-20 h-[26px] bg-[#1b1c1e] border-b border-white/[0.08] cursor-ew-resize"
            >
              {ticks.map((sec) => (
                <div
                  key={sec}
                  style={{ left: `${sec * pxPerSec}px` }}
                  className="absolute top-0 bottom-0 flex flex-col justify-between"
                >
                  <span className="pl-1.5 pt-0.5 text-[10px] font-mono tabular-nums text-[#a2a3a8]">
                    {formatShortTime(sec).replace('.00', '')}s
                  </span>
                  <div className="w-px h-2 bg-white/[0.2]" />
                </div>
              ))}
              {/* Sub-second half ticks */}
              {Array.from({ length: timelineDuration * 2 }).map((_, i) => {
                const t = i * 0.5;
                if (t % majorStep === 0) return null;
                return (
                  <div
                    key={`sub-${t}`}
                    style={{ left: `${t * pxPerSec}px` }}
                    className="absolute bottom-0 w-px h-1 bg-white/[0.1]"
                  />
                );
              })}
            </div>

            {/* Track rows */}
            <div className="relative">
              {/* Vertical second guide lines */}
              {ticks.map((sec) => (
                <div
                  key={`line-${sec}`}
                  style={{ left: `${sec * pxPerSec}px` }}
                  className="pointer-events-none absolute top-0 bottom-0 w-px bg-white/[0.04]"
                />
              ))}

              {layers.map((layer) => {
                const isSelected = layer.id === selectedLayerId;
                const left = layer.startTime * pxPerSec;
                const dur = Math.max(0.15, layer.endTime - layer.startTime);
                const width = Math.max(24, dur * pxPerSec);
                const inPct = clamp((layer.animation.inDuration / dur) * 100, 0, 75);
                const outPct =
                  layer.animation.outMode === 'none'
                    ? 0
                    : clamp((layer.animation.outDuration / dur) * 100, 0, 100 - inPct);

                return (
                  <div
                    key={`track-${layer.id}`}
                    className={`relative h-[34px] border-b border-white/[0.04] ${
                      isSelected ? 'bg-[#1473e6]/[0.08]' : ''
                    }`}
                  >
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        onSelectLayer(layer.id);
                        setDrag({
                          type: 'move',
                          layerId: layer.id,
                          startX: e.clientX,
                          origStart: layer.startTime,
                          origEnd: layer.endTime,
                        });
                      }}
                      style={{ left: `${left}px`, width: `${width}px` }}
                      className={`group absolute top-[5px] bottom-[5px] rounded-[5px] flex items-center cursor-grab active:cursor-grabbing overflow-hidden border transition-colors ${
                        isSelected
                          ? 'bg-[#1473e6]/30 border-[#2680eb] text-white'
                          : layer.customAnimation
                            ? 'bg-[#3b2e1e] border-[#f59e0b]/60 text-[#fde68a]'
                            : 'bg-[#2c2d31] border-white/[0.1] text-[#ececee] hover:border-white/[0.22]'
                      } ${!layer.visible ? 'opacity-40' : ''}`}
                    >
                      {/* Intro keyframe ease ramp */}
                      <div
                        style={{ width: `${inPct}%` }}
                        className="absolute inset-y-0 left-0 bg-[#2680eb]/25 pointer-events-none"
                      />
                      {/* Outro keyframe ease ramp */}
                      {outPct > 0 && (
                        <div
                          style={{ width: `${outPct}%` }}
                          className="absolute inset-y-0 right-0 bg-[#f59e0b]/20 pointer-events-none"
                        />
                      )}

                      {/* Keyframe diamond markers */}
                      {inPct > 4 && (
                        <div
                          style={{ left: `${inPct}%` }}
                          className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-1.5 h-1.5 rotate-45 bg-[#2680eb] pointer-events-none"
                        />
                      )}
                      {outPct > 4 && (
                        <div
                          style={{ right: `${outPct}%` }}
                          className="absolute top-1/2 -translate-y-1/2 translate-x-1/2 w-1.5 h-1.5 rotate-45 bg-[#f59e0b] pointer-events-none"
                        />
                      )}

                      {/* Layer text & timing label */}
                      <span className="relative z-10 px-2.5 text-[11px] font-medium truncate pointer-events-none">
                        {layer.text}
                      </span>

                      {/* Left trim handle */}
                      <div
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          onSelectLayer(layer.id);
                          setDrag({
                            type: 'trim-in',
                            layerId: layer.id,
                            startX: e.clientX,
                            origStart: layer.startTime,
                            origEnd: layer.endTime,
                          });
                        }}
                        className="absolute left-0 top-0 bottom-0 w-2 cursor-col-resize hover:bg-[#2680eb]/80"
                      />

                      {/* Right trim handle */}
                      <div
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          onSelectLayer(layer.id);
                          setDrag({
                            type: 'trim-out',
                            layerId: layer.id,
                            startX: e.clientX,
                            origStart: layer.startTime,
                            origEnd: layer.endTime,
                          });
                        }}
                        className="absolute right-0 top-0 bottom-0 w-2 cursor-col-resize hover:bg-[#2680eb]/80"
                      />
                    </div>
                  </div>
                );
              })}

              {/* Playhead vertical line */}
              <div
                style={{ left: `${currentTime * pxPerSec}px` }}
                className="pointer-events-none absolute top-[-26px] bottom-0 w-px bg-[#1473e6] z-30"
              >
                <div className="w-2.5 h-2.5 -translate-x-1/2 bg-[#2680eb] rotate-45 -mt-1" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
