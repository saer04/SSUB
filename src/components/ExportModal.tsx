import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileCode2,
  FolderArchive,
  X,
} from 'lucide-react';
import {
  CompSettings,
  ExtensionConfig,
  KineticPreset,
  TextLayerItem,
  VersionBumpType,
  VersionEntry,
} from '../types/kinetic';
import {
  downloadCepZipBundle,
  downloadTextFile,
  generateCepIndexHtml,
  generateCepMainJs,
  generateCepStyleCss,
  generateCSInterfaceJs,
  generateDebugXml,
  generateHostScriptJsx,
  generateInstallBat,
  generateInstallReadme,
  generateManifestXml,
  generateMitLicense,
  generatePresetsJson,
} from '../utils/cepGenerator';
import {
  bumpSemver,
  generateChangelogMd,
  generateVersionJson,
} from '../utils/version';
import {
  generateInstallWhisperBat,
  generateInstallWhisperSh,
  generateTranscribeWhisperPy,
} from '../utils/whisperBundle';
import { layersToSrt } from '../utils/kineticEngine';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  comp: CompSettings;
  layers: TextLayerItem[];
  presets: KineticPreset[];
  sourceText: string;
  config: ExtensionConfig;
  changelog: VersionEntry[];
  buildHash: string;
  hasPendingChanges: boolean;
  onBumpVersion: (
    kind: VersionBumpType,
    note?: string
  ) => { nextConfig: ExtensionConfig; nextChangelog: VersionEntry[]; nextHash: string };
  onConfigChange: (patch: Partial<ExtensionConfig>) => void;
}

type BundleFileKey =
  | 'jsx/host.jsx'
  | 'scripts/transcribe_whisper.py'
  | 'scripts/install_whisper.bat'
  | 'scripts/install_whisper.sh'
  | 'CSXS/manifest.xml'
  | 'index.html'
  | 'style.css'
  | 'js/main.js'
  | 'js/CSInterface.js'
  | 'presets.json'
  | 'version.json'
  | 'CHANGELOG.md'
  | '.debug'
  | 'install_ssub.bat'
  | 'README.md'
  | 'LICENSE';

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  onClose,
  comp,
  layers,
  presets,
  sourceText,
  config,
  changelog,
  buildHash,
  hasPendingChanges,
  onBumpVersion,
  onConfigChange,
}) => {
  const [selectedFile, setSelectedFile] = useState<BundleFileKey>('jsx/host.jsx');
  const [copied, setCopied] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  const fileContents = useMemo<Record<BundleFileKey, string>>(() => {
    if (!open) {
      return {
        'jsx/host.jsx': '',
        'scripts/transcribe_whisper.py': '',
        'scripts/install_whisper.bat': '',
        'scripts/install_whisper.sh': '',
        'CSXS/manifest.xml': '',
        'index.html': '',
        'style.css': '',
        'js/main.js': '',
        'js/CSInterface.js': '',
        'presets.json': '',
        'version.json': '',
        'CHANGELOG.md': '',
        '.debug': '',
        'install_ssub.bat': '',
        'README.md': '',
        'LICENSE': '',
      };
    }
    return {
      'jsx/host.jsx': generateHostScriptJsx(comp, layers, config, false),
      'scripts/transcribe_whisper.py': generateTranscribeWhisperPy(),
      'scripts/install_whisper.bat': generateInstallWhisperBat(),
      'scripts/install_whisper.sh': generateInstallWhisperSh(),
      'CSXS/manifest.xml': generateManifestXml(config),
      'index.html': generateCepIndexHtml(config),
      'style.css': generateCepStyleCss(),
      'js/main.js': generateCepMainJs(),
      'js/CSInterface.js': generateCSInterfaceJs(),
      'presets.json': generatePresetsJson(comp, layers, presets, sourceText, config),
      'version.json': generateVersionJson(config, changelog, buildHash),
      'CHANGELOG.md': generateChangelogMd(config, changelog),
      '.debug': generateDebugXml(config),
      'install_ssub.bat': generateInstallBat(config),
      'README.md': generateInstallReadme(config),
      'LICENSE': generateMitLicense(config),
    };
  }, [open, comp, layers, presets, sourceText, config, changelog, buildHash]);

  if (!open) return null;

  const fileKeys = Object.keys(fileContents) as BundleFileKey[];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(fileContents[selectedFile]);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setExportStatus('Не удалось скопировать в буфер обмена');
    }
  };

  const handleDownloadZip = async () => {
    setDownloading(true);
    setExportStatus(null);
    try {
      let targetConfig = config;
      let targetLog = changelog;
      let targetHash = buildHash;
      let bumped = false;

      if (config.autoVersion !== false && hasPendingChanges) {
        const res = onBumpVersion('patch');
        targetConfig = res.nextConfig;
        targetLog = res.nextChangelog;
        targetHash = res.nextHash;
        bumped = true;
      }

      const name = await downloadCepZipBundle(
        comp,
        layers,
        presets,
        sourceText,
        targetConfig,
        targetLog,
        targetHash
      );
      setExportStatus(
        bumped
          ? `Версия повышена до v${targetConfig.version} · скачан ${name}`
          : `Скачан архив ${name}`
      );
    } catch {
      setExportStatus('Ошибка сборки ZIP-архива');
    } finally {
      setDownloading(false);
    }
  };

  const handleDownloadJsx = () => {
    const jsx = generateHostScriptJsx(comp, layers, config, true);
    const filename = `${(comp.name || config.panelName || 'SSUB').replace(/\s+/g, '_')}.jsx`;
    downloadTextFile(jsx, filename, 'application/javascript;charset=utf-8');
    setExportStatus(`Скачан скрипт ${filename}`);
  };

  const handleDownloadSrt = () => {
    const srt = layersToSrt(layers);
    const filename = `${(comp.name || config.panelName || 'SSUB').replace(/\s+/g, '_')}.srt`;
    downloadTextFile(srt, filename, 'text/plain;charset=utf-8');
    setExportStatus(`Экспортированы тайминги ${filename}`);
  };

  const inputCls =
    'w-full h-[30px] rounded-[7px] bg-[#131416] border border-white/[0.08] hover:border-white/[0.14] px-2.5 text-[12px] text-[#ececee] outline-none focus:border-[#2680eb] focus:shadow-[0_0_0_2px_rgba(38,128,235,0.2)] transition-colors';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[1060px] h-[min(86vh,720px)] rounded-[10px] bg-[#232427] border border-white/[0.1] flex flex-col overflow-hidden shadow-[0_18px_48px_rgba(0,0,0,0.55)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/[0.08] shrink-0">
          <div>
            <h2 className="text-[14px] font-semibold text-[#ececee]">
              {config.panelName} v{config.version} — Экспорт CEP-плагина
            </h2>
            <p className="text-[11px] text-[#a2a3a8] mt-0.5 tabular-nums">
              {layers.length} {layers.length === 1 ? 'слой' : layers.length < 5 ? 'слоя' : 'слоёв'} · {comp.width}×{comp.height} · {comp.fps} fps
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-[7px] text-[#a2a3a8] hover:text-[#ececee] hover:bg-[#2c2d31] cursor-pointer transition-colors"
            aria-label="Закрыть окно экспорта"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content split */}
        <div className="flex flex-1 min-h-0 overflow-hidden">
          {/* Left configuration & file tree */}
          <div className="w-[290px] shrink-0 border-r border-white/[0.08] flex flex-col overflow-y-auto p-4 space-y-4">
            <div className="space-y-2.5">
              <div className="text-[12px] font-semibold text-[#ececee]">Параметры пакета</div>
              <label className="block space-y-1">
                <span className="text-[11px] text-[#a2a3a8]">Название панели</span>
                <input
                  type="text"
                  value={config.panelName}
                  onChange={(e) => onConfigChange({ panelName: e.target.value })}
                  className={inputCls}
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] text-[#a2a3a8]">Extension ID</span>
                <input
                  type="text"
                  value={config.extensionId}
                  onChange={(e) => onConfigChange({ extensionId: e.target.value })}
                  className={`${inputCls} font-mono`}
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className="text-[11px] text-[#a2a3a8]">Версия</span>
                  <input
                    type="text"
                    value={config.version}
                    onChange={(e) => onConfigChange({ version: e.target.value })}
                    className={`${inputCls} font-mono`}
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] text-[#a2a3a8]">Мин. AE</span>
                  <input
                    type="text"
                    value={config.minAeVersion}
                    onChange={(e) => onConfigChange({ minAeVersion: e.target.value })}
                    className={`${inputCls} font-mono`}
                  />
                </label>
              </div>

              <div className="space-y-1.5 pt-1">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onBumpVersion('patch')}
                    className="flex-1 h-[24px] rounded-[6px] bg-[#131416] hover:bg-[#2c2d31] border border-white/[0.08] text-[10px] font-mono text-[#ececee] cursor-pointer transition-colors"
                    title="Повысить patch (исправления)"
                  >
                    +0.0.1
                  </button>
                  <button
                    type="button"
                    onClick={() => onBumpVersion('minor')}
                    className="flex-1 h-[24px] rounded-[6px] bg-[#131416] hover:bg-[#2c2d31] border border-white/[0.08] text-[10px] font-mono text-[#ececee] cursor-pointer transition-colors"
                    title="Повысить minor (новые функции)"
                  >
                    +0.1.0
                  </button>
                  <button
                    type="button"
                    onClick={() => onBumpVersion('major')}
                    className="flex-1 h-[24px] rounded-[6px] bg-[#131416] hover:bg-[#2c2d31] border border-white/[0.08] text-[10px] font-mono text-[#ececee] cursor-pointer transition-colors"
                    title="Повысить major (крупный релиз)"
                  >
                    +1.0.0
                  </button>
                </div>
                <label className="flex items-center justify-between gap-2 text-[12px] text-[#ececee] cursor-pointer min-h-[22px]">
                  <span>Авто-версия при сборке</span>
                  <input
                    type="checkbox"
                    checked={config.autoVersion !== false}
                    onChange={(e) => onConfigChange({ autoVersion: e.target.checked })}
                    className="saer-toggle"
                  />
                </label>
                {hasPendingChanges && config.autoVersion !== false && (
                  <p className="text-[10.5px] text-[#5ea5ff] leading-tight">
                    Есть изменения — при экспорте версия обновится до v{bumpSemver(config.version, 'patch')}
                  </p>
                )}
              </div>

              <div className="space-y-1.5 pt-1.5">
                <label className="flex items-center justify-between gap-2 text-[12px] text-[#ececee] cursor-pointer min-h-[22px]">
                  <span>Создавать новую композицию</span>
                  <input
                    type="checkbox"
                    checked={config.createComp}
                    onChange={(e) => onConfigChange({ createComp: e.target.checked })}
                    className="saer-toggle"
                  />
                </label>
                <label className="flex items-center justify-between gap-2 text-[12px] text-[#ececee] cursor-pointer min-h-[22px]">
                  <span>Центрировать Anchor Point</span>
                  <input
                    type="checkbox"
                    checked={config.centerAnchor}
                    onChange={(e) => onConfigChange({ centerAnchor: e.target.checked })}
                    className="saer-toggle"
                  />
                </label>
                <label className="flex items-center justify-between gap-2 text-[12px] text-[#ececee] cursor-pointer min-h-[22px]">
                  <span>Выражения для Overshoot</span>
                  <input
                    type="checkbox"
                    checked={config.useExpressions}
                    onChange={(e) => onConfigChange({ useExpressions: e.target.checked })}
                    className="saer-toggle"
                  />
                </label>
              </div>
            </div>

            <div className="space-y-1.5 pt-3 border-t border-white/[0.08]">
              <div className="text-[12px] font-semibold text-[#ececee]">История версий</div>
              <div className="max-h-[120px] overflow-y-auto space-y-1.5 pr-1">
                {changelog.slice(0, 6).map((item) => (
                  <div
                    key={item.version}
                    className="rounded-[6px] bg-[#131416] border border-white/[0.06] px-2.5 py-1.5"
                  >
                    <div className="flex items-center justify-between text-[10.5px] font-mono">
                      <span className="text-[#ececee] font-semibold">v{item.version}</span>
                      <span className="text-[#787a82]">{item.date}</span>
                    </div>
                    <p className="text-[10.5px] text-[#a2a3a8] leading-snug mt-0.5">
                      {item.note}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-1 pt-3 border-t border-white/[0.08]">
              <div className="text-[12px] font-semibold text-[#ececee] mb-2">Файлы плагина</div>
              {fileKeys.map((fileKey) => (
                <button
                  key={fileKey}
                  type="button"
                  onClick={() => setSelectedFile(fileKey)}
                  className={`w-full text-left px-2.5 py-1.5 rounded-[7px] font-mono text-[11px] transition-colors cursor-pointer truncate border ${
                    selectedFile === fileKey
                      ? 'bg-[#2680eb]/20 text-[#ececee] border-[#2680eb]'
                      : 'text-[#a2a3a8] hover:text-[#ececee] hover:bg-[#2c2d31] border-transparent'
                  }`}
                >
                  {fileKey}
                </button>
              ))}
            </div>
          </div>

          {/* Right live code viewer */}
          <div className="flex-1 min-w-0 flex flex-col bg-[#131416]">
            <div className="flex items-center justify-between px-4 py-2 bg-[#1b1c1e] border-b border-white/[0.08] shrink-0">
              <span className="font-mono text-[12px] text-[#ececee]">{selectedFile}</span>
              <button
                type="button"
                onClick={handleCopy}
                className="flex items-center gap-1.5 h-[28px] px-2.5 rounded-[7px] bg-[#2c2d31] hover:bg-[#3a3b40] text-[11px] font-medium text-[#ececee] transition-colors cursor-pointer whitespace-nowrap"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-[#4ade80]" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Скопировано' : 'Копировать'}
              </button>
            </div>
            <pre className="flex-1 min-h-0 overflow-auto p-4 text-[11px] leading-[1.6] font-mono text-[#ececee]/90 select-text">
              <code>{fileContents[selectedFile]}</code>
            </pre>
          </div>
        </div>

        {/* Footer actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-t border-white/[0.08] bg-[#1b1c1e] shrink-0">
          <div className="text-[12px] text-[#a2a3a8] min-h-[16px]">
            {exportStatus || 'Распакуйте ZIP в папку Adobe/CEP/extensions и включите PlayerDebugMode.'}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadSrt}
              className="flex items-center gap-1.5 h-[32px] px-3 rounded-[7px] bg-[#2c2d31] hover:bg-[#3a3b40] text-[12px] font-medium text-[#ececee] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Тайминги .SRT
            </button>
            <button
              type="button"
              onClick={handleDownloadJsx}
              className="flex items-center gap-1.5 h-[32px] px-3 rounded-[7px] bg-[#2c2d31] hover:bg-[#3a3b40] text-[12px] font-medium text-[#ececee] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              Скрипт .JSX
            </button>
            <button
              type="button"
              onClick={handleDownloadZip}
              disabled={downloading || layers.length === 0}
              className="flex items-center gap-1.5 h-[32px] px-4 rounded-[7px] bg-[#1473e6] hover:bg-[#2680eb] active:scale-[0.97] disabled:opacity-50 text-[12px] font-semibold text-white transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FolderArchive className="w-3.5 h-3.5" />
              {downloading ? 'Сборка...' : 'Скачать CEP .ZIP'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
