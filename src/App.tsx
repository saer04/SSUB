/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CompSettings,
  CubicBezier,
  ExtensionConfig,
  KineticPreset,
  LayerAnimation,
  ParsedTimingEntry,
  SplitSettings,
  TextLayerItem,
  VersionBumpType,
  VersionEntry,
} from './types/kinetic';
import { DEFAULT_SOURCE_TEXT, KINETIC_PRESETS } from './data/presets';
import {
  buildLayersFromText,
  generateUid,
  parseSrtOrVtt,
} from './utils/kineticEngine';
import {
  PLUGIN_AUTHOR,
  PLUGIN_BASE_VERSION,
  PLUGIN_CHANGELOG,
  PLUGIN_EXTENSION_ID,
  PLUGIN_NAME,
  bumpSemver,
  compareSemver,
  computeBuildFingerprint,
  formatIsoDate,
  mergeChangelog,
} from './utils/version';
import { PreviewCanvas } from './components/PreviewCanvas';
import { TimelinePanel } from './components/TimelinePanel';
import { InspectorPanel, InspectorTab } from './components/InspectorPanel';
import { MediaSourceInfo } from './components/AutoSubtitlePanel';
import { ExportModal } from './components/ExportModal';

const STORAGE_KEYS = {
  project: 'ssub_project_v1',
  customPresets: 'ssub_custom_presets_v1',
};

const DEFAULT_COMP: CompSettings = {
  name: `${PLUGIN_NAME}_Title`,
  width: 1920,
  height: 1080,
  aspectRatio: '16:9',
  fps: 30,
  duration: 4.5,
  fontFamily: 'manrope',
  fontSize: 128,
  fontWeight: 800,
  textColor: '#ECEEF2',
  accentColor: '#5B7CFF',
  backdrop: 'dark',
  showSafeAreas: false,
  autoArrange: 'center',
  lineGap: 1.08,
  letterGap: 0.72,
  loop: true,
};

const DEFAULT_SPLIT: SplitSettings = {
  mode: 'lines',
  maxCharsPerLayer: 4,
  startOffset: 0.15,
  layerDuration: 3.4,
  staggerDelay: 0.22,
  overlap: 0.6,
  preserveSpaces: false,
  uppercase: true,
};

const DEFAULT_EXT_CONFIG: ExtensionConfig = {
  extensionId: PLUGIN_EXTENSION_ID,
  panelName: PLUGIN_NAME,
  version: PLUGIN_BASE_VERSION,
  author: PLUGIN_AUTHOR,
  minAeVersion: '17.0',
  useExpressions: true,
  centerAnchor: true,
  createComp: false,
  autoVersion: true,
};

function createInitialLayers(): TextLayerItem[] {
  return buildLayersFromText(
    DEFAULT_SOURCE_TEXT,
    DEFAULT_SPLIT,
    KINETIC_PRESETS[1].animation,
    DEFAULT_COMP.textColor
  );
}

interface StoredProject {
  sourceText: string;
  comp: CompSettings;
  splitSettings: SplitSettings;
  activePresetId: string;
  layers: TextLayerItem[];
  extConfig: ExtensionConfig;
  changelog?: VersionEntry[];
  lastBuildHash?: string;
}

function migrateExtConfig(raw?: Partial<ExtensionConfig>): ExtensionConfig {
  const merged: ExtensionConfig = {
    ...DEFAULT_EXT_CONFIG,
    ...(raw || {}),
  };
  if (
    !merged.panelName ||
    merged.panelName === 'KineticType Studio' ||
    merged.panelName === 'KineticType CEP'
  ) {
    merged.panelName = PLUGIN_NAME;
  }
  if (!merged.extensionId || merged.extensionId === 'com.kinetictype.cep') {
    merged.extensionId = PLUGIN_EXTENSION_ID;
  }
  if (!merged.author || merged.author === 'Motion Studio') {
    merged.author = PLUGIN_AUTHOR;
  }
  if (!merged.version || compareSemver(merged.version, PLUGIN_BASE_VERSION) < 0) {
    merged.version = PLUGIN_BASE_VERSION;
    merged.createComp = false;
  }
  if (merged.autoVersion === undefined) {
    merged.autoVersion = true;
  }
  return merged;
}

function loadStoredProject(): StoredProject | null {
  try {
    const raw =
      localStorage.getItem(STORAGE_KEYS.project) ||
      localStorage.getItem('kinetictype_cep_project_v1');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredProject;
    if (!parsed || !Array.isArray(parsed.layers) || !parsed.comp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function loadCustomPresets(): KineticPreset[] {
  try {
    const raw =
      localStorage.getItem(STORAGE_KEYS.customPresets) ||
      localStorage.getItem('kinetictype_cep_custom_presets_v1');
    if (!raw) return [];
    const parsed = JSON.parse(raw) as KineticPreset[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function App() {
  const initialStored = useMemo(() => loadStoredProject(), []);

  const [sourceText, setSourceText] = useState<string>(
    initialStored?.sourceText ?? DEFAULT_SOURCE_TEXT
  );
  const [comp, setComp] = useState<CompSettings>(
    initialStored?.comp ?? DEFAULT_COMP
  );
  const [splitSettings, setSplitSettings] = useState<SplitSettings>(
    initialStored?.splitSettings ?? DEFAULT_SPLIT
  );
  const [activePresetId, setActivePresetId] = useState<string>(
    initialStored?.activePresetId ?? KINETIC_PRESETS[1].id
  );
  const [customPresets, setCustomPresets] = useState<KineticPreset[]>(() =>
    loadCustomPresets()
  );
  const [layers, setLayers] = useState<TextLayerItem[]>(
    () => initialStored?.layers ?? createInitialLayers()
  );
  const [extConfig, setExtConfig] = useState<ExtensionConfig>(() =>
    migrateExtConfig(initialStored?.extConfig)
  );
  const [changelog, setChangelog] = useState<VersionEntry[]>(() =>
    mergeChangelog(initialStored?.changelog)
  );
  const [lastBuildHash, setLastBuildHash] = useState<string>(
    initialStored?.lastBuildHash ?? ''
  );

  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(
    () => initialStored?.layers?.[0]?.id ?? null
  );
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('auto');
  const [mediaSource, setMediaSource] = useState<MediaSourceInfo | null>(null);
  const [exportOpen, setExportOpen] = useState(false);

  // Playback state
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(true);
  const lastFrameRef = useRef<number | null>(null);

  const allPresets = useMemo(
    () => [...KINETIC_PRESETS, ...customPresets],
    [customPresets]
  );

  const activePreset = useMemo(
    () => allPresets.find((p) => p.id === activePresetId) ?? KINETIC_PRESETS[0],
    [allPresets, activePresetId]
  );

  const selectedLayer = useMemo(
    () => layers.find((l) => l.id === selectedLayerId) ?? null,
    [layers, selectedLayerId]
  );

  // Keep selectedLayerId valid
  useEffect(() => {
    if (selectedLayerId && !layers.some((l) => l.id === selectedLayerId)) {
      setSelectedLayerId(layers[0]?.id ?? null);
    }
  }, [layers, selectedLayerId]);

  const currentBuildHash = useMemo(
    () =>
      computeBuildFingerprint({
        sourceText,
        comp,
        layers,
        presets: allPresets,
        panelName: extConfig.panelName,
        extensionId: extConfig.extensionId,
        minAeVersion: extConfig.minAeVersion,
        useExpressions: extConfig.useExpressions,
        centerAnchor: extConfig.centerAnchor,
        createComp: extConfig.createComp,
      }),
    [sourceText, comp, layers, allPresets, extConfig]
  );

  // Initialize build baseline on first run so unmodified defaults don't trigger a spurious bump
  useEffect(() => {
    if (!lastBuildHash) {
      setLastBuildHash(currentBuildHash);
    }
  }, [lastBuildHash, currentBuildHash]);

  const hasPendingChanges = Boolean(lastBuildHash && currentBuildHash !== lastBuildHash);

  // Persist project to localStorage
  useEffect(() => {
    try {
      const payload: StoredProject = {
        sourceText,
        comp,
        splitSettings,
        activePresetId,
        layers,
        extConfig,
        changelog,
        lastBuildHash,
      };
      localStorage.setItem(STORAGE_KEYS.project, JSON.stringify(payload));
    } catch {
      // Ignore quota issues
    }
  }, [sourceText, comp, splitSettings, activePresetId, layers, extConfig, changelog, lastBuildHash]);

  const handleBumpVersion = useCallback(
    (kind: VersionBumpType, note?: string) => {
      const nextVersion = bumpSemver(extConfig.version, kind);
      const nextConfig: ExtensionConfig = { ...extConfig, version: nextVersion };
      const entry: VersionEntry = {
        version: nextVersion,
        date: formatIsoDate(),
        type: kind,
        note:
          (note && note.trim()) ||
          (kind === 'major'
            ? 'Крупное обновление плагина'
            : kind === 'minor'
              ? 'Обновление функций и параметров'
              : `Автообновление сборки (${layers.length} сл., ${comp.width}×${comp.height})`),
      };
      const nextChangelog = [entry, ...changelog.filter((c) => c.version !== nextVersion)];
      setExtConfig(nextConfig);
      setChangelog(nextChangelog);
      setLastBuildHash(currentBuildHash);
      return { nextConfig, nextChangelog, nextHash: currentBuildHash };
    },
    [extConfig, changelog, currentBuildHash, layers.length, comp.width, comp.height]
  );

  // Persist custom presets
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.customPresets, JSON.stringify(customPresets));
    } catch {
      // Ignore quota issues
    }
  }, [customPresets]);

  // Smooth deterministic rAF playback loop
  useEffect(() => {
    if (!isPlaying) {
      lastFrameRef.current = null;
      return;
    }

    let rafId = 0;
    const tick = (now: number) => {
      if (lastFrameRef.current === null) {
        lastFrameRef.current = now;
      } else {
        const dt = Math.min(0.1, (now - lastFrameRef.current) / 1000);
        lastFrameRef.current = now;
        setCurrentTime((prev) => {
          const next = prev + dt;
          if (next >= comp.duration) {
            if (comp.loop) return 0;
            setIsPlaying(false);
            return comp.duration;
          }
          return next;
        });
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, comp.duration, comp.loop]);

  const handleStepFrame = useCallback(
    (delta: number) => {
      setIsPlaying(false);
      const frameDur = 1 / Math.max(1, comp.fps);
      setCurrentTime((prev) =>
        Math.max(0, Math.min(comp.duration, Number((prev + delta * frameDur).toFixed(4))))
      );
    },
    [comp.fps, comp.duration]
  );

  // Studio keyboard shortcuts (skip when typing in inputs)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditing =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (isEditing || exportOpen) return;

      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((p) => !p);
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        handleStepFrame(-1);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        handleStepFrame(1);
      } else if (e.code === 'Home') {
        e.preventDefault();
        setCurrentTime(0);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [exportOpen, handleStepFrame]);

  // Handlers
  const handleUpdateComp = useCallback((patch: Partial<CompSettings>) => {
    setComp((prev) => ({ ...prev, ...patch }));
    if (patch.textColor) {
      setLayers((prev) => prev.map((l) => ({ ...l, color: patch.textColor! })));
    }
  }, []);

  const handleRebuildFromText = useCallback(() => {
    const nextLayers = buildLayersFromText(
      sourceText,
      splitSettings,
      activePreset.animation,
      comp.textColor
    );
    setLayers(nextLayers);
    setSelectedLayerId(nextLayers[0]?.id ?? null);
    const maxEnd = Math.max(3, ...nextLayers.map((l) => l.endTime));
    setComp((prev) => ({ ...prev, duration: Number((maxEnd + 0.5).toFixed(2)) }));
    setCurrentTime(0);
    setIsPlaying(true);

    // Switch layout comfortably based on split mode
    if (splitSettings.mode === 'chars' || splitSettings.mode === 'chunk') {
      setComp((prev) => ({ ...prev, autoArrange: 'row' }));
    } else if (splitSettings.mode === 'lines') {
      setComp((prev) => ({ ...prev, autoArrange: 'stack' }));
    }
  }, [sourceText, splitSettings, activePreset, comp.textColor]);

  const handleSubtitlesGenerated = useCallback(
    (entries: ParsedTimingEntry[], transcript: string) => {
      const nextLayers: TextLayerItem[] = entries.map((entry, idx) => ({
        id: generateUid('sub'),
        text: splitSettings.uppercase ? entry.text.toUpperCase() : entry.text,
        index: idx,
        startTime: Number(entry.startTime.toFixed(3)),
        endTime: Number(entry.endTime.toFixed(3)),
        posX: 0,
        posY: 26,
        color: comp.textColor,
        fontSizeScale: 0.72,
        visible: true,
        animation: {
          ...activePreset.animation,
          bezier: [...activePreset.animation.bezier] as CubicBezier,
        },
        customAnimation: false,
      }));

      setSourceText(transcript || entries.map((e) => e.text).join('\n'));
      setLayers(nextLayers);
      setSelectedLayerId(nextLayers[0]?.id ?? null);
      const maxEnd = Math.max(
        mediaSource?.duration || 0,
        ...nextLayers.map((l) => l.endTime),
        3
      );
      setComp((prev) => ({
        ...prev,
        duration: Number((maxEnd + 0.3).toFixed(2)),
        autoArrange: 'center',
      }));
      setCurrentTime(0);
      setIsPlaying(true);
    },
    [splitSettings.uppercase, comp.textColor, activePreset, mediaSource]
  );

  const handleImportSrtText = useCallback(
    (raw: string): number => {
      const entries = parseSrtOrVtt(raw);
      if (entries.length === 0) return 0;
      handleSubtitlesGenerated(entries, entries.map((e) => e.text).join('\n'));
      return entries.length;
    },
    [handleSubtitlesGenerated]
  );

  const handleApplyPresetToAll = useCallback((preset: KineticPreset) => {
    setActivePresetId(preset.id);
    setLayers((prev) =>
      prev.map((layer) => ({
        ...layer,
        customAnimation: false,
        animation: {
          ...preset.animation,
          bezier: [...preset.animation.bezier] as CubicBezier,
        },
      }))
    );
    setCurrentTime(0);
    setIsPlaying(true);
  }, []);

  const handleApplyPresetToSelected = useCallback(
    (preset: KineticPreset) => {
      if (!selectedLayerId) return;
      setLayers((prev) =>
        prev.map((layer) =>
          layer.id === selectedLayerId
            ? {
                ...layer,
                customAnimation: true,
                animation: {
                  ...preset.animation,
                  bezier: [...preset.animation.bezier] as CubicBezier,
                },
              }
            : layer
        )
      );
      setCurrentTime(0);
      setIsPlaying(true);
    },
    [selectedLayerId]
  );

  const handleUpdateLayer = useCallback(
    (id: string, patch: Partial<TextLayerItem>) => {
      setLayers((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
    },
    []
  );

  const handleUpdateLayerAnimation = useCallback(
    (id: string, patch: Partial<LayerAnimation>) => {
      setLayers((prev) =>
        prev.map((l) =>
          l.id === id
            ? {
                ...l,
                customAnimation: true,
                animation: {
                  ...l.animation,
                  ...patch,
                  bezier: patch.bezier
                    ? ([...patch.bezier] as CubicBezier)
                    : l.animation.bezier,
                },
              }
            : l
        )
      );
    },
    []
  );

  const handleResetLayerToGlobal = useCallback(
    (id: string) => {
      setLayers((prev) =>
        prev.map((l) =>
          l.id === id
            ? {
                ...l,
                customAnimation: false,
                animation: {
                  ...activePreset.animation,
                  bezier: [...activePreset.animation.bezier] as CubicBezier,
                },
              }
            : l
        )
      );
    },
    [activePreset]
  );

  const handleApplyLayerAnimToAll = useCallback((anim: LayerAnimation) => {
    setLayers((prev) =>
      prev.map((l) => ({
        ...l,
        customAnimation: false,
        animation: { ...anim, bezier: [...anim.bezier] as CubicBezier },
      }))
    );
    setCurrentTime(0);
    setIsPlaying(true);
  }, []);

  const handleSelectLayer = useCallback((id: string) => {
    setSelectedLayerId(id);
  }, []);

  const handleDuplicateLayer = useCallback(
    (id: string) => {
      setLayers((prev) => {
        const idx = prev.findIndex((l) => l.id === id);
        if (idx === -1) return prev;
        const orig = prev[idx];
        const copy: TextLayerItem = {
          ...orig,
          id: generateUid('layer'),
          startTime: Number((orig.startTime + 0.15).toFixed(3)),
          endTime: Number((orig.endTime + 0.15).toFixed(3)),
          animation: {
            ...orig.animation,
            bezier: [...orig.animation.bezier] as CubicBezier,
          },
        };
        const next = [...prev.slice(0, idx + 1), copy, ...prev.slice(idx + 1)];
        return next.map((l, i) => ({ ...l, index: i }));
      });
    },
    []
  );

  const handleDeleteLayer = useCallback((id: string) => {
    setLayers((prev) =>
      prev.filter((l) => l.id !== id).map((l, i) => ({ ...l, index: i }))
    );
  }, []);

  const handleAddLayer = useCallback(() => {
    const newId = generateUid('layer');
    setLayers((prev) => {
      const start = prev.length > 0 ? prev[prev.length - 1].startTime + 0.2 : 0.1;
      const newLayer: TextLayerItem = {
        id: newId,
        text: 'СЛОЙ',
        index: prev.length,
        startTime: Number(start.toFixed(3)),
        endTime: Number((start + 2.2).toFixed(3)),
        posX: 0,
        posY: 0,
        color: comp.textColor,
        fontSizeScale: 1,
        visible: true,
        animation: {
          ...activePreset.animation,
          bezier: [...activePreset.animation.bezier] as CubicBezier,
        },
        customAnimation: false,
      };
      return [...prev, newLayer];
    });
    setSelectedLayerId(newId);
    setInspectorTab('layer');
  }, [comp.textColor, activePreset]);

  const handleAutoStagger = useCallback(() => {
    setLayers((prev) => {
      const next = prev.map((l, idx) => {
        const dur = Math.max(0.4, l.endTime - l.startTime);
        const start = Number((splitSettings.startOffset + idx * splitSettings.staggerDelay).toFixed(3));
        return {
          ...l,
          startTime: start,
          endTime: Number((start + dur).toFixed(3)),
        };
      });
      const maxEnd = Math.max(3, ...next.map((l) => l.endTime));
      setComp((c) => ({ ...c, duration: Number((maxEnd + 0.4).toFixed(2)) }));
      return next;
    });
    setCurrentTime(0);
    setIsPlaying(true);
  }, [splitSettings.startOffset, splitSettings.staggerDelay]);

  const handleSaveCustomPreset = useCallback(
    (name: string) => {
      const sourceAnim = selectedLayer?.animation ?? activePreset.animation;
      const newPreset: KineticPreset = {
        id: generateUid('custom'),
        name,
        category: 'kinetic',
        description: 'Пользовательский пресет кинетической типографики.',
        isCustom: true,
        animation: {
          ...sourceAnim,
          bezier: [...sourceAnim.bezier] as CubicBezier,
        },
      };
      setCustomPresets((prev) => [...prev, newPreset]);
      setActivePresetId(newPreset.id);
    },
    [selectedLayer, activePreset]
  );

  const handleDeleteCustomPreset = useCallback((id: string) => {
    setCustomPresets((prev) => prev.filter((p) => p.id !== id));
    setActivePresetId((curr) => (curr === id ? KINETIC_PRESETS[0].id : curr));
  }, []);

  return (
    <div className="h-screen w-screen flex flex-col bg-[#1b1c1e] text-[#ececee] overflow-hidden">
      {/* Top Bar Contract: exactly 3 zones separated by gap-8 */}
      <header className="h-[52px] shrink-0 flex items-center justify-between gap-8 px-4 bg-[#232427] border-b border-white/[0.08]">
        {/* Zone 1: Single wordmark element */}
        <div className="text-[14px] font-bold tracking-tight text-[#ececee] whitespace-nowrap shrink-0">
          {extConfig.panelName || PLUGIN_NAME}
        </div>

        {/* Zone 2: Saer Panel nav-pills segmented navigation */}
        <nav className="hidden sm:flex items-center gap-0.5 p-[3px] rounded-[8px] bg-[#131416] text-[12px] font-semibold">
          <button
            type="button"
            onClick={() => setInspectorTab('auto')}
            className={`px-3 py-1 rounded-[6px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              inspectorTab === 'auto'
                ? 'bg-[#3a3b40] text-[#ececee] shadow-[0_1px_2px_rgba(0,0,0,0.25)]'
                : 'text-[#a2a3a8] hover:text-[#ececee]'
            }`}
          >
            Автосубтитры
          </button>
          <button
            type="button"
            onClick={() => setInspectorTab('split')}
            className={`px-3 py-1 rounded-[6px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              inspectorTab === 'split'
                ? 'bg-[#3a3b40] text-[#ececee] shadow-[0_1px_2px_rgba(0,0,0,0.25)]'
                : 'text-[#a2a3a8] hover:text-[#ececee]'
            }`}
          >
            Текст
          </button>
          <button
            type="button"
            onClick={() => setInspectorTab('presets')}
            className={`px-3 py-1 rounded-[6px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              inspectorTab === 'presets'
                ? 'bg-[#3a3b40] text-[#ececee] shadow-[0_1px_2px_rgba(0,0,0,0.25)]'
                : 'text-[#a2a3a8] hover:text-[#ececee]'
            }`}
          >
            Пресеты
          </button>
          <button
            type="button"
            onClick={() => setInspectorTab('layer')}
            className={`px-3 py-1 rounded-[6px] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              inspectorTab === 'layer'
                ? 'bg-[#3a3b40] text-[#ececee] shadow-[0_1px_2px_rgba(0,0,0,0.25)]'
                : 'text-[#a2a3a8] hover:text-[#ececee]'
            }`}
          >
            Анимация слоя
          </button>
        </nav>

        {/* Zone 3: 1 primary action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => setExportOpen(true)}
            className="h-[32px] px-4 text-[12px] font-semibold rounded-[7px] bg-[#1473e6] hover:bg-[#2680eb] active:scale-[0.97] text-white transition-all whitespace-nowrap shrink-0 cursor-pointer"
          >
            Экспорт v{extConfig.version}
          </button>
        </div>
      </header>

      {/* Main workspace grid */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left column: Preview Viewport + Timeline */}
        <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
          <div className="flex-[1.35] min-h-[260px] overflow-hidden">
            <PreviewCanvas
              comp={comp}
              layers={layers}
              currentTime={currentTime}
              isPlaying={isPlaying}
              selectedLayerId={selectedLayerId}
              mediaSource={mediaSource}
              onSelectLayer={(id) => {
                handleSelectLayer(id);
                setInspectorTab('layer');
              }}
              onTogglePlay={() => setIsPlaying((p) => !p)}
              onStepFrame={handleStepFrame}
              onSeek={(t) => {
                setIsPlaying(false);
                setCurrentTime(t);
              }}
              onUpdateComp={handleUpdateComp}
            />
          </div>

          <div className="h-[240px] shrink-0 overflow-hidden">
            <TimelinePanel
              comp={comp}
              layers={layers}
              currentTime={currentTime}
              selectedLayerId={selectedLayerId}
              onSeek={(t) => {
                setIsPlaying(false);
                setCurrentTime(t);
              }}
              onSelectLayer={handleSelectLayer}
              onUpdateLayer={handleUpdateLayer}
              onDuplicateLayer={handleDuplicateLayer}
              onDeleteLayer={handleDeleteLayer}
              onAddLayer={handleAddLayer}
              onAutoStagger={handleAutoStagger}
            />
          </div>
        </main>

        {/* Right Inspector Sidebar */}
        <div className="w-[332px] shrink-0 h-full overflow-hidden">
          <InspectorPanel
            activeTab={inspectorTab}
            onTabChange={setInspectorTab}
            mediaSource={mediaSource}
            onMediaChange={setMediaSource}
            onSubtitlesGenerated={handleSubtitlesGenerated}
            onSeek={(t) => {
              setIsPlaying(false);
              setCurrentTime(t);
            }}
            layerCount={layers.length}
            sourceText={sourceText}
            onSourceTextChange={setSourceText}
            splitSettings={splitSettings}
            onSplitSettingsChange={(patch) =>
              setSplitSettings((prev) => ({ ...prev, ...patch }))
            }
            onRebuildFromText={handleRebuildFromText}
            onImportSrtText={handleImportSrtText}
            comp={comp}
            onUpdateComp={handleUpdateComp}
            presets={allPresets}
            activePresetId={activePresetId}
            onApplyPresetToAll={handleApplyPresetToAll}
            onApplyPresetToSelected={handleApplyPresetToSelected}
            onSaveCustomPreset={handleSaveCustomPreset}
            onDeleteCustomPreset={handleDeleteCustomPreset}
            selectedLayer={selectedLayer}
            onUpdateLayer={handleUpdateLayer}
            onUpdateLayerAnimation={handleUpdateLayerAnimation}
            onResetLayerToGlobal={handleResetLayerToGlobal}
            onApplyLayerAnimToAll={handleApplyLayerAnimToAll}
          />
        </div>
      </div>

      {/* CEP & JSX Export Packager */}
      <ExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        comp={comp}
        layers={layers}
        presets={allPresets}
        sourceText={sourceText}
        config={extConfig}
        changelog={changelog.length ? changelog : PLUGIN_CHANGELOG}
        buildHash={currentBuildHash}
        hasPendingChanges={hasPendingChanges}
        onBumpVersion={handleBumpVersion}
        onConfigChange={(patch) =>
          setExtConfig((prev) => ({ ...prev, ...patch }))
        }
      />
    </div>
  );
}
