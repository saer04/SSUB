import React, { useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookmarkPlus,
  Box,
  Check,
  Move,
  RotateCcw,
  Sparkles,
  Trash2,
  Type,
  Upload,
  Waves,
  Zap,
} from 'lucide-react';
import {
  CompSettings,
  KineticPreset,
  LayerAnimation,
  OutMode,
  ParsedTimingEntry,
  SplitMode,
  SplitSettings,
  TextLayerItem,
} from '../types/kinetic';
import {
  FONT_OPTIONS,
  PRESET_CATEGORIES,
  SAMPLE_SRT,
} from '../data/presets';
import { BezierEditor } from './BezierEditor';
import { AutoSubtitlePanel, MediaSourceInfo } from './AutoSubtitlePanel';

export type InspectorTab = 'auto' | 'split' | 'presets' | 'layer';

interface InspectorPanelProps {
  activeTab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  mediaSource: MediaSourceInfo | null;
  onMediaChange: (media: MediaSourceInfo | null) => void;
  onSubtitlesGenerated: (entries: ParsedTimingEntry[], transcript: string) => void;
  onSeek: (time: number) => void;
  layerCount: number;
  sourceText: string;
  onSourceTextChange: (value: string) => void;
  splitSettings: SplitSettings;
  onSplitSettingsChange: (patch: Partial<SplitSettings>) => void;
  onRebuildFromText: () => void;
  onImportSrtText: (raw: string) => number;
  comp: CompSettings;
  onUpdateComp: (patch: Partial<CompSettings>) => void;
  presets: KineticPreset[];
  activePresetId: string;
  onApplyPresetToAll: (preset: KineticPreset) => void;
  onApplyPresetToSelected: (preset: KineticPreset) => void;
  onSaveCustomPreset: (name: string) => void;
  onDeleteCustomPreset: (id: string) => void;
  selectedLayer: TextLayerItem | null;
  onUpdateLayer: (id: string, patch: Partial<TextLayerItem>) => void;
  onUpdateLayerAnimation: (id: string, patch: Partial<LayerAnimation>) => void;
  onResetLayerToGlobal: (id: string) => void;
  onApplyLayerAnimToAll: (anim: LayerAnimation) => void;
}

const COLOR_SWATCHES = ['#ECEEEF', '#FFFFFF', '#1473E6', '#F59E0B', '#38BDF8', '#EC5D6B', '#4ADE80', '#131416'];

function getPresetVisual(preset: KineticPreset): { bg: string; fg: string; Icon: React.FC<{ className?: string }> } {
  if (preset.isCustom) {
    return { bg: 'rgba(245,158,11,0.2)', fg: '#fbbf24', Icon: Sparkles };
  }
  switch (preset.category) {
    case 'editorial':
      return { bg: 'rgba(38,128,235,0.22)', fg: '#60a5fa', Icon: Type };
    case 'kinetic':
      return { bg: 'rgba(56,189,248,0.2)', fg: '#38bdf8', Icon: Zap };
    case 'scale':
      return { bg: 'rgba(167,139,250,0.22)', fg: '#c4b5fd', Icon: Box };
    case 'slide':
      return { bg: 'rgba(74,222,128,0.18)', fg: '#4ade80', Icon: Move };
    case 'type':
      return { bg: 'rgba(245,158,11,0.18)', fg: '#fbbf24', Icon: Waves };
    default:
      return { bg: 'rgba(38,128,235,0.22)', fg: '#60a5fa', Icon: Move };
  }
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  activeTab,
  onTabChange,
  mediaSource,
  onMediaChange,
  onSubtitlesGenerated,
  onSeek,
  layerCount,
  sourceText,
  onSourceTextChange,
  splitSettings,
  onSplitSettingsChange,
  onRebuildFromText,
  onImportSrtText,
  comp,
  onUpdateComp,
  presets,
  activePresetId,
  onApplyPresetToAll,
  onApplyPresetToSelected,
  onSaveCustomPreset,
  onDeleteCustomPreset,
  selectedLayer,
  onUpdateLayer,
  onUpdateLayerAnimation,
  onResetLayerToGlobal,
  onApplyLayerAnimToAll,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [presetCategory, setPresetCategory] = useState<'all' | KineticPreset['category']>('all');
  const [srtBoxOpen, setSrtBoxOpen] = useState(false);
  const [srtInput, setSrtInput] = useState('');
  const [srtFeedback, setSrtFeedback] = useState('');
  const [newPresetName, setNewPresetName] = useState('');

  const filteredPresets =
    presetCategory === 'all'
      ? presets
      : presets.filter((p) => p.category === presetCategory);

  const handleFileImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || '');
      if (file.name.toLowerCase().endsWith('.srt') || file.name.toLowerCase().endsWith('.vtt')) {
        const count = onImportSrtText(content);
        setSrtFeedback(count > 0 ? `Импортировано слоёв: ${count}` : 'Тайминги не найдены');
      } else {
        onSourceTextChange(content);
        setSrtFeedback('Текст загружен');
      }
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const handleApplySrtPaste = () => {
    const count = onImportSrtText(srtInput || SAMPLE_SRT);
    if (count > 0) {
      setSrtFeedback(`Импортировано слоёв по таймингу: ${count}`);
      setSrtBoxOpen(false);
    } else {
      setSrtFeedback('Проверьте формат SRT (00:00:00,000 --> 00:00:01,500)');
    }
  };

  const inputCls =
    'w-full h-[30px] rounded-[7px] bg-[#131416] border border-white/[0.08] hover:border-white/[0.14] px-2 text-[12px] text-[#ececee] outline-none focus:border-[#2680eb] focus:shadow-[0_0_0_2px_rgba(38,128,235,0.2)] transition-colors';

  return (
    <aside className="flex flex-col h-full min-h-0 bg-[#232427] border-l border-white/[0.08]">
      {/* Saer Panel nav-pills segmented tabs */}
      <div className="p-2.5 border-b border-white/[0.08] shrink-0">
        <div className="grid grid-cols-4 gap-0.5 p-[3px] rounded-[8px] bg-[#131416]">
          {(
            [
              { id: 'auto', label: 'Авто' },
              { id: 'split', label: 'Текст' },
              { id: 'presets', label: 'Пресеты' },
              { id: 'layer', label: 'Слой' },
            ] as { id: InspectorTab; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onTabChange(t.id)}
              className={`py-1 text-[12px] font-semibold rounded-[6px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === t.id
                  ? 'bg-[#3a3b40] text-[#ececee] shadow-[0_1px_2px_rgba(0,0,0,0.25)]'
                  : 'text-[#a2a3a8] hover:text-[#ececee]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable panel body */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3.5">
        {/* === TAB 0: AUTO SUBTITLE GENERATOR === */}
        {activeTab === 'auto' && (
          <AutoSubtitlePanel
            mediaSource={mediaSource}
            onMediaChange={onMediaChange}
            onSubtitlesGenerated={onSubtitlesGenerated}
            onSeek={onSeek}
            subtitleCount={layerCount}
          />
        )}

        {/* === TAB 1: SPLIT & TIMING IMPORTER === */}
        {activeTab === 'split' && (
          <>
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[12px] font-semibold text-[#ececee]">Исходный текст</label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSrtBoxOpen((v) => !v);
                      setSrtFeedback('');
                    }}
                    className="text-[11px] font-medium text-[#4b9cf5] hover:text-[#60a5fa] transition-colors cursor-pointer"
                  >
                    {srtBoxOpen ? 'Закрыть SRT' : 'Вставить SRT'}
                  </button>
                  <span className="text-white/[0.14]">·</span>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="flex items-center gap-1 text-[11px] text-[#a2a3a8] hover:text-[#ececee] transition-colors cursor-pointer"
                  >
                    <Upload className="w-3 h-3" />
                    Файл
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".srt,.vtt,.txt"
                    className="hidden"
                    onChange={handleFileImport}
                  />
                </div>
              </div>

              {srtBoxOpen ? (
                <div className="space-y-2 rounded-[9px] bg-[#131416] border border-white/[0.08] p-2.5">
                  <textarea
                    value={srtInput}
                    onChange={(e) => setSrtInput(e.target.value)}
                    rows={5}
                    placeholder={SAMPLE_SRT}
                    className="w-full bg-transparent text-[11px] font-mono text-[#ececee] placeholder:text-[#6e7077] outline-none resize-none"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setSrtInput(SAMPLE_SRT)}
                      className="text-[11px] text-[#a2a3a8] hover:text-[#ececee] cursor-pointer"
                    >
                      Пример SRT
                    </button>
                    <button
                      type="button"
                      onClick={handleApplySrtPaste}
                      className="px-3 h-[28px] rounded-[7px] bg-[#1473e6] hover:bg-[#2680eb] text-white text-[11px] font-semibold cursor-pointer transition-colors"
                    >
                      Импортировать тайминги
                    </button>
                  </div>
                </div>
              ) : (
                <textarea
                  value={sourceText}
                  onChange={(e) => onSourceTextChange(e.target.value)}
                  rows={3}
                  placeholder="Введите текст для создания слоёв..."
                  className="w-full rounded-[7px] bg-[#131416] border border-white/[0.08] hover:border-white/[0.14] px-2.5 py-2 text-[12px] text-[#ececee] placeholder:text-[#a2a3a8] outline-none focus:border-[#2680eb] focus:shadow-[0_0_0_2px_rgba(38,128,235,0.2)] resize-none transition-colors"
                />
              )}

              {srtFeedback && (
                <p className="text-[11px] text-[#4b9cf5]">{srtFeedback}</p>
              )}
            </section>

            {/* Split mode & letters count */}
            <section className="rounded-[9px] bg-[#1b1c1e] border border-white/[0.08] p-3 space-y-2.5">
              <div className="text-[12px] font-semibold text-[#ececee]">Разбиение на слои</div>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: 'words', label: 'По словам' },
                    { id: 'chars', label: 'По буквам' },
                    { id: 'chunk', label: 'По N букв' },
                    { id: 'lines', label: 'По строкам' },
                  ] as { id: SplitMode; label: string }[]
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => onSplitSettingsChange({ mode: m.id })}
                    className={`h-[30px] px-2.5 text-[12px] font-medium rounded-[7px] border transition-colors cursor-pointer ${
                      splitSettings.mode === m.id
                        ? 'bg-[#2680eb]/20 border-[#2680eb] text-[#ececee]'
                        : 'bg-[#2c2d31] border-transparent text-[#a2a3a8] hover:text-[#ececee] hover:bg-[#3a3b40]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {splitSettings.mode === 'chunk' && (
                <div className="space-y-1 pt-0.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#a2a3a8]">Макс. букв на слой</span>
                    <span className="font-mono tabular-nums text-[#ececee]">
                      {splitSettings.maxCharsPerLayer}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1}
                    max={24}
                    step={1}
                    value={splitSettings.maxCharsPerLayer}
                    onChange={(e) =>
                      onSplitSettingsChange({ maxCharsPerLayer: Number(e.target.value) })
                    }
                    className="studio-slider w-full"
                  />
                </div>
              )}

              <div className="space-y-1.5 pt-1">
                <label className="flex items-center justify-between gap-2 text-[12px] text-[#ececee] cursor-pointer min-h-[22px]">
                  <span>Верхний регистр</span>
                  <input
                    type="checkbox"
                    checked={splitSettings.uppercase}
                    onChange={(e) =>
                      onSplitSettingsChange({ uppercase: e.target.checked })
                    }
                    className="saer-toggle"
                  />
                </label>
                <label className="flex items-center justify-between gap-2 text-[12px] text-[#ececee] cursor-pointer min-h-[22px]">
                  <span>Сохранять пробелы</span>
                  <input
                    type="checkbox"
                    checked={splitSettings.preserveSpaces}
                    onChange={(e) =>
                      onSplitSettingsChange({ preserveSpaces: e.target.checked })
                    }
                    className="saer-toggle"
                  />
                </label>
              </div>
            </section>

            {/* Timing rhythm controls */}
            <section className="rounded-[9px] bg-[#1b1c1e] border border-white/[0.08] p-3 space-y-2.5">
              <div className="text-[12px] font-semibold text-[#ececee]">Тайминг генерации</div>
              <div className="grid grid-cols-3 gap-2">
                <label className="space-y-1">
                  <span className="block text-[11px] text-[#a2a3a8]">Старт (с)</span>
                  <input
                    type="number"
                    step={0.05}
                    min={0}
                    value={splitSettings.startOffset}
                    onChange={(e) =>
                      onSplitSettingsChange({ startOffset: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className={`${inputCls} font-mono tabular-nums`}
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[11px] text-[#a2a3a8]">Длина (с)</span>
                  <input
                    type="number"
                    step={0.05}
                    min={0.2}
                    value={splitSettings.layerDuration}
                    onChange={(e) =>
                      onSplitSettingsChange({
                        layerDuration: Math.max(0.2, Number(e.target.value) || 1.5),
                      })
                    }
                    className={`${inputCls} font-mono tabular-nums`}
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[11px] text-[#a2a3a8]">Шаг (с)</span>
                  <input
                    type="number"
                    step={0.02}
                    min={0}
                    value={splitSettings.staggerDelay}
                    onChange={(e) =>
                      onSplitSettingsChange({
                        staggerDelay: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    className={`${inputCls} font-mono tabular-nums`}
                  />
                </label>
              </div>

              <button
                type="button"
                onClick={onRebuildFromText}
                className="w-full h-[30px] px-3 rounded-[7px] bg-[#2c2d31] hover:bg-[#3a3b40] active:scale-[0.98] text-[12px] font-medium text-[#ececee] transition-all cursor-pointer"
              >
                Пересобрать слои по тексту
              </button>
            </section>

            {/* Composition Typography */}
            <section className="rounded-[9px] bg-[#1b1c1e] border border-white/[0.08] p-3 space-y-2.5">
              <div className="text-[12px] font-semibold text-[#ececee]">Композиция и шрифт</div>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="block text-[11px] text-[#a2a3a8]">Шрифт</span>
                  <select
                    value={comp.fontFamily}
                    onChange={(e) =>
                      onUpdateComp({ fontFamily: e.target.value as CompSettings['fontFamily'] })
                    }
                    className={inputCls}
                  >
                    {FONT_OPTIONS.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="block text-[11px] text-[#a2a3a8]">FPS</span>
                  <select
                    value={comp.fps}
                    onChange={(e) => onUpdateComp({ fps: Number(e.target.value) })}
                    className={`${inputCls} font-mono tabular-nums`}
                  >
                    {[23.976, 24, 25, 29.97, 30, 60].map((fps) => (
                      <option key={fps} value={fps}>
                        {fps}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#a2a3a8]">Кегль (в AE px)</span>
                  <span className="font-mono tabular-nums text-[#ececee]">{comp.fontSize}</span>
                </div>
                <input
                  type="range"
                  min={32}
                  max={220}
                  step={2}
                  value={comp.fontSize}
                  onChange={(e) => onUpdateComp({ fontSize: Number(e.target.value) })}
                  className="studio-slider w-full"
                />
              </div>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#a2a3a8]">Интервал между слоями</span>
                  <span className="font-mono tabular-nums text-[#ececee]">
                    {(comp.autoArrange === 'row' ? comp.letterGap : comp.lineGap).toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0.35}
                  max={2.2}
                  step={0.05}
                  value={comp.autoArrange === 'row' ? comp.letterGap : comp.lineGap}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (comp.autoArrange === 'row') {
                      onUpdateComp({ letterGap: val });
                    } else {
                      onUpdateComp({ lineGap: val });
                    }
                  }}
                  className="studio-slider w-full"
                />
              </div>

              <div className="space-y-1.5">
                <span className="block text-[11px] text-[#a2a3a8]">Цвет текста</span>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {COLOR_SWATCHES.map((hex) => {
                    const cleanHex = hex.toUpperCase();
                    return (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => onUpdateComp({ textColor: cleanHex })}
                        className={`w-[18px] h-[18px] rounded-full border border-white/25 cursor-pointer transition-transform hover:scale-110 ${
                          comp.textColor.toUpperCase() === cleanHex
                            ? 'ring-2 ring-[#ececee] ring-offset-1 ring-offset-[#1b1c1e]'
                            : ''
                        }`}
                        style={{ backgroundColor: cleanHex }}
                        aria-label={`Цвет ${cleanHex}`}
                      />
                    );
                  })}
                  <input
                    type="color"
                    value={comp.textColor}
                    onChange={(e) => onUpdateComp({ textColor: e.target.value })}
                    className="w-6 h-5 rounded-[5px] border border-white/[0.14] bg-transparent cursor-pointer"
                    title="Выбрать произвольный цвет"
                  />
                </div>
              </div>
            </section>
          </>
        )}

        {/* === TAB 2: SAER PANEL `.it` PRESET GRID === */}
        {activeTab === 'presets' && (
          <div className="space-y-3">
            {/* Section Tabs (.sec-bar / .sec-tab) */}
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              {PRESET_CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setPresetCategory(cat.id)}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-[7px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    presetCategory === cat.id
                      ? 'bg-[#3a3b40] text-[#ececee]'
                      : 'text-[#a2a3a8] hover:text-[#ececee] hover:bg-[#2c2d31]'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            {/* Modifier hint row (.mods) */}
            <div className="flex items-center justify-between text-[11px] text-[#a2a3a8] px-0.5">
              <span>Клик — ко всем</span>
              <span className="flex items-center gap-1">
                <kbd className="px-1.5 py-[1px] rounded-[4px] bg-[#2c2d31] text-[#ececee] text-[10px] font-sans">Shift</kbd>
                <span>— к слою</span>
              </span>
            </div>

            {/* Saer `.it` Compact 2-Column Preset Grid */}
            <div className="grid grid-cols-2 gap-1.5">
              {filteredPresets.map((preset) => {
                const isActive = preset.id === activePresetId;
                const { bg, fg, Icon } = getPresetVisual(preset);
                const [x1, y1, x2, y2] = preset.animation.bezier;
                const clampedY1 = Math.max(0, Math.min(1, y1));
                const clampedY2 = Math.max(0, Math.min(1, y2));

                return (
                  <div
                    key={preset.id}
                    onClick={(e) => {
                      if (e.shiftKey && selectedLayer) {
                        onApplyPresetToSelected(preset);
                      } else {
                        onApplyPresetToAll(preset);
                      }
                    }}
                    title={`${preset.description} (${preset.animation.inDuration.toFixed(2)}s)`}
                    className={`group relative flex flex-col gap-1.5 rounded-[9px] border p-2 cursor-pointer transition-all active:scale-[0.97] ${
                      isActive
                        ? 'bg-[#2680eb]/20 border-[#2680eb]'
                        : 'bg-[#2c2d31] border-transparent hover:bg-[#3a3b40] hover:border-white/[0.12]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <div
                        className="w-6 h-6 rounded-[6px] flex items-center justify-center shrink-0"
                        style={{ backgroundColor: bg, color: fg }}
                      >
                        <Icon className="w-3.5 h-3.5" />
                      </div>
                      <span className="text-[12px] font-medium text-[#ececee] leading-tight line-clamp-2 min-w-0 flex-1">
                        {preset.name}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-1 pt-0.5">
                      <div className="flex items-center gap-1 min-w-0">
                        <svg
                          viewBox="0 0 28 18"
                          className="w-6 h-4 shrink-0 rounded-[3px] bg-[#131416] p-[1px]"
                        >
                          <path
                            d={`M 2 15 C ${2 + x1 * 24} ${15 - clampedY1 * 12}, ${2 + x2 * 24} ${15 - clampedY2 * 12}, 26 3`}
                            fill="none"
                            stroke={isActive ? '#4b9cf5' : '#a2a3a8'}
                            strokeWidth="1.8"
                            strokeLinecap="round"
                          />
                        </svg>
                        <span className="text-[10px] font-mono tabular-nums text-[#a2a3a8] truncate">
                          {preset.animation.inDuration.toFixed(2)}s
                        </span>
                      </div>

                      <div className="flex items-center gap-0.5 shrink-0">
                        {preset.isCustom && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteCustomPreset(preset.id);
                            }}
                            title="Удалить пресет"
                            className="p-0.5 text-[#a2a3a8] hover:text-[#ec5d6b] rounded cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                        {selectedLayer && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onApplyPresetToSelected(preset);
                            }}
                            title="Применить только к выбранному слою"
                            className="opacity-0 group-hover:opacity-100 p-0.5 rounded bg-[#131416]/80 text-[#a2a3a8] hover:text-[#ececee] transition-opacity cursor-pointer"
                          >
                            <ArrowUpRight className="w-3 h-3" />
                          </button>
                        )}
                        {isActive && (
                          <Check className="w-3 h-3 text-[#4b9cf5]" />
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Save custom preset */}
            <div className="rounded-[9px] bg-[#1b1c1e] border border-white/[0.08] p-2.5 space-y-2">
              <div className="text-[11px] font-semibold text-[#ececee]">
                Сохранить текущую анимацию
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                  placeholder="Название пресета..."
                  className={`flex-1 min-w-0 ${inputCls}`}
                />
                <button
                  type="button"
                  onClick={() => {
                    const name = newPresetName.trim();
                    if (!name) return;
                    onSaveCustomPreset(name);
                    setNewPresetName('');
                  }}
                  className="h-[30px] w-[30px] shrink-0 flex items-center justify-center rounded-[7px] bg-[#2c2d31] hover:bg-[#3a3b40] text-[#ececee] cursor-pointer transition-colors"
                  title="Сохранить пресет"
                >
                  <BookmarkPlus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* === TAB 3: PER-LAYER ANIMATION INSPECTOR === */}
        {activeTab === 'layer' && (
          <>
            {!selectedLayer ? (
              <div className="py-10 text-center text-[12px] text-[#a2a3a8]">
                Выберите текстовый слой на таймлайне или в предпросмотре, чтобы настроить его анимацию.
              </div>
            ) : (
              <div className="space-y-3">
                <section className="rounded-[9px] bg-[#1b1c1e] border border-white/[0.08] p-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-semibold text-[#ececee]">
                      Слой #{selectedLayer.index + 1}
                    </span>
                    <div className="flex items-center gap-2">
                      {selectedLayer.customAnimation && (
                        <button
                          type="button"
                          onClick={() => onResetLayerToGlobal(selectedLayer.id)}
                          className="flex items-center gap-1 text-[11px] text-[#f59e0b] hover:text-[#fbbf24] cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Сбросить
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onApplyLayerAnimToAll(selectedLayer.animation)}
                        className="text-[11px] font-medium text-[#4b9cf5] hover:text-[#60a5fa] cursor-pointer"
                      >
                        Ко всем
                      </button>
                    </div>
                  </div>

                  <input
                    type="text"
                    value={selectedLayer.text}
                    onChange={(e) =>
                      onUpdateLayer(selectedLayer.id, { text: e.target.value })
                    }
                    className={`${inputCls} font-medium`}
                  />

                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="block text-[11px] text-[#a2a3a8]">In Point (с)</span>
                      <input
                        type="number"
                        step={0.05}
                        min={0}
                        value={selectedLayer.startTime}
                        onChange={(e) => {
                          const v = Math.max(0, Number(e.target.value) || 0);
                          onUpdateLayer(selectedLayer.id, {
                            startTime: v,
                            endTime: Math.max(v + 0.15, selectedLayer.endTime),
                          });
                        }}
                        className={`${inputCls} font-mono tabular-nums`}
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[11px] text-[#a2a3a8]">Out Point (с)</span>
                      <input
                        type="number"
                        step={0.05}
                        min={selectedLayer.startTime + 0.15}
                        value={selectedLayer.endTime}
                        onChange={(e) =>
                          onUpdateLayer(selectedLayer.id, {
                            endTime: Math.max(
                              selectedLayer.startTime + 0.15,
                              Number(e.target.value) || selectedLayer.startTime + 0.5
                            ),
                          })
                        }
                        className={`${inputCls} font-mono tabular-nums`}
                      />
                    </label>
                  </div>

                  {/* Layer scale & position */}
                  <div className="grid grid-cols-3 gap-2">
                    <label className="space-y-1">
                      <span className="block text-[11px] text-[#a2a3a8]">Поз. X %</span>
                      <input
                        type="number"
                        step={1}
                        value={selectedLayer.posX}
                        onChange={(e) =>
                          onUpdateLayer(selectedLayer.id, { posX: Number(e.target.value) || 0 })
                        }
                        className={`${inputCls} font-mono tabular-nums`}
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[11px] text-[#a2a3a8]">Поз. Y %</span>
                      <input
                        type="number"
                        step={1}
                        value={selectedLayer.posY}
                        onChange={(e) =>
                          onUpdateLayer(selectedLayer.id, { posY: Number(e.target.value) || 0 })
                        }
                        className={`${inputCls} font-mono tabular-nums`}
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[11px] text-[#a2a3a8]">Размер ×</span>
                      <input
                        type="number"
                        step={0.05}
                        min={0.3}
                        max={3}
                        value={selectedLayer.fontSizeScale}
                        onChange={(e) =>
                          onUpdateLayer(selectedLayer.id, {
                            fontSizeScale: Math.max(0.3, Math.min(3, Number(e.target.value) || 1)),
                          })
                        }
                        className={`${inputCls} font-mono tabular-nums`}
                      />
                    </label>
                  </div>

                  <div className="flex items-center gap-1.5 pt-0.5">
                    {COLOR_SWATCHES.slice(0, 6).map((hex) => {
                      const cleanHex = hex.toUpperCase();
                      return (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => onUpdateLayer(selectedLayer.id, { color: cleanHex })}
                          className={`w-[18px] h-[18px] rounded-full border border-white/25 cursor-pointer ${
                            selectedLayer.color.toUpperCase() === cleanHex
                              ? 'ring-2 ring-[#ececee] ring-offset-1 ring-offset-[#1b1c1e]'
                              : ''
                          }`}
                          style={{ backgroundColor: cleanHex }}
                        />
                      );
                    })}
                    <input
                      type="color"
                      value={selectedLayer.color}
                      onChange={(e) => onUpdateLayer(selectedLayer.id, { color: e.target.value })}
                      className="w-6 h-5 rounded-[5px] border border-white/[0.14] bg-transparent cursor-pointer"
                    />
                  </div>
                </section>

                {/* Motion keyframes */}
                <section className="rounded-[9px] bg-[#1b1c1e] border border-white/[0.08] p-3 space-y-2.5">
                  <div className="text-[12px] font-semibold text-[#ececee]">Параметры анимации входа</div>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="block text-[11px] text-[#a2a3a8]">Вход (с)</span>
                      <input
                        type="number"
                        step={0.05}
                        min={0.05}
                        max={4}
                        value={selectedLayer.animation.inDuration}
                        onChange={(e) =>
                          onUpdateLayerAnimation(selectedLayer.id, {
                            inDuration: Math.max(0.05, Number(e.target.value) || 0.4),
                          })
                        }
                        className={`${inputCls} font-mono tabular-nums`}
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[11px] text-[#a2a3a8]">Выход (с)</span>
                      <input
                        type="number"
                        step={0.05}
                        min={0}
                        max={4}
                        value={selectedLayer.animation.outDuration}
                        onChange={(e) =>
                          onUpdateLayerAnimation(selectedLayer.id, {
                            outDuration: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        className={`${inputCls} font-mono tabular-nums`}
                      />
                    </label>
                  </div>

                  <label className="block space-y-1">
                    <span className="text-[11px] text-[#a2a3a8]">Поведение выхода</span>
                    <select
                      value={selectedLayer.animation.outMode}
                      onChange={(e) =>
                        onUpdateLayerAnimation(selectedLayer.id, {
                          outMode: e.target.value as OutMode,
                        })
                      }
                      className={inputCls}
                    >
                      <option value="mirror">Зеркальный откат</option>
                      <option value="slideUp">Уход вверх</option>
                      <option value="fade">Плавное затухание</option>
                      <option value="none">Без анимации выхода</option>
                    </select>
                  </label>

                  {/* Sliders */}
                  {(
                    [
                      { key: 'fromX', label: 'Смещение X', min: -300, max: 300, step: 2, unit: 'px' },
                      { key: 'fromY', label: 'Смещение Y', min: -250, max: 250, step: 2, unit: 'px' },
                      { key: 'fromScale', label: 'Масштаб старта', min: 10, max: 220, step: 2, unit: '%' },
                      { key: 'fromRotation', label: 'Поворот Z', min: -90, max: 90, step: 1, unit: '°' },
                      { key: 'fromRotateX', label: '3D поворот X', min: -120, max: 120, step: 2, unit: '°' },
                      { key: 'fromOpacity', label: 'Непрозрачность', min: 0, max: 100, step: 5, unit: '%' },
                      { key: 'fromTracking', label: 'Трекинг', min: -0.2, max: 0.6, step: 0.02, unit: 'em' },
                      { key: 'fromBlur', label: 'Размытие', min: 0, max: 32, step: 1, unit: 'px' },
                      { key: 'fromSkewX', label: 'Наклон (Skew)', min: -45, max: 45, step: 1, unit: '°' },
                    ] as const
                  ).map((item) => {
                    const value = selectedLayer.animation[item.key];
                    return (
                      <div key={item.key} className="space-y-1">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="text-[#a2a3a8]">{item.label}</span>
                          <span className="font-mono tabular-nums text-[#ececee]">
                            {item.key === 'fromTracking' ? value.toFixed(2) : value}
                            {item.unit}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={item.min}
                          max={item.max}
                          step={item.step}
                          value={value}
                          onChange={(e) =>
                            onUpdateLayerAnimation(selectedLayer.id, {
                              [item.key]: Number(e.target.value),
                            })
                          }
                          className="studio-slider w-full"
                        />
                      </div>
                    );
                  })}

                  {/* Saer Toggle switches */}
                  <div className="space-y-1.5 pt-1.5 border-t border-white/[0.08]">
                    <label className="flex items-center justify-between gap-2 text-[12px] text-[#ececee] cursor-pointer min-h-[22px]">
                      <span>Маска снизу</span>
                      <input
                        type="checkbox"
                        checked={selectedLayer.animation.maskReveal}
                        onChange={(e) =>
                          onUpdateLayerAnimation(selectedLayer.id, { maskReveal: e.target.checked })
                        }
                        className="saer-toggle"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2 text-[12px] text-[#ececee] cursor-pointer min-h-[22px]">
                      <span>3D слой в AE</span>
                      <input
                        type="checkbox"
                        checked={selectedLayer.animation.is3D}
                        onChange={(e) =>
                          onUpdateLayerAnimation(selectedLayer.id, { is3D: e.target.checked })
                        }
                        className="saer-toggle"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2 text-[12px] text-[#ececee] cursor-pointer min-h-[22px]">
                      <span>Motion Blur</span>
                      <input
                        type="checkbox"
                        checked={selectedLayer.animation.motionBlur}
                        onChange={(e) =>
                          onUpdateLayerAnimation(selectedLayer.id, { motionBlur: e.target.checked })
                        }
                        className="saer-toggle"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2 text-[12px] text-[#ececee] cursor-pointer min-h-[22px]">
                      <span>Overshoot (пружина)</span>
                      <input
                        type="checkbox"
                        checked={selectedLayer.animation.useOvershoot}
                        onChange={(e) =>
                          onUpdateLayerAnimation(selectedLayer.id, {
                            useOvershoot: e.target.checked,
                          })
                        }
                        className="saer-toggle"
                      />
                    </label>
                  </div>

                  {selectedLayer.animation.useOvershoot && (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#a2a3a8]">Сила отскока</span>
                        <span className="font-mono tabular-nums text-[#ececee]">
                          {Math.round(selectedLayer.animation.overshootAmount * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.05}
                        max={0.6}
                        step={0.02}
                        value={selectedLayer.animation.overshootAmount}
                        onChange={(e) =>
                          onUpdateLayerAnimation(selectedLayer.id, {
                            overshootAmount: Number(e.target.value),
                          })
                        }
                        className="studio-slider w-full"
                      />
                    </div>
                  )}
                </section>

                {/* Bezier Speed Graph */}
                <section className="pt-1">
                  <BezierEditor
                    value={selectedLayer.animation.bezier}
                    onChange={(next) =>
                      onUpdateLayerAnimation(selectedLayer.id, { bezier: next })
                    }
                  />
                </section>
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
};
