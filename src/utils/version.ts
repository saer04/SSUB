import { ExtensionConfig, VersionBumpType, VersionEntry } from '../types/kinetic';

/**
 * Single source of truth for the SSUB CEP plugin identity and version history.
 * Bump PLUGIN_BASE_VERSION and prepend an entry to PLUGIN_CHANGELOG on every release/code change.
 */
export const PLUGIN_NAME = 'SSUB';
export const PLUGIN_EXTENSION_ID = 'com.ssub.cep';
export const PLUGIN_AUTHOR = 'SSUB';
export const PLUGIN_BASE_VERSION = '1.6.0';
export const PLUGIN_HOST_VERSION = 9;

export const PLUGIN_CHANGELOG: VersionEntry[] = [
  {
    version: '1.6.0',
    date: '2026-12-28',
    type: 'minor',
    note: 'Полное переименование проекта в SSUB: заголовок и мета-теги, package.json, сервер, SSUB_HOST_VER, ключи хранилища, экспорт .SRT, установщик и путь движка SSUB/engine (с поддержкой старого кэша)',
  },
  {
    version: '1.5.1',
    date: '2026-12-26',
    type: 'patch',
    note: 'Добавлены README.md для GitHub с меткой «Сделано с помощью ИИ», лицензия MIT (LICENSE) и автоустановщик install_ssub.bat для Windows (включая ZIP-архив)',
  },
  {
    version: '1.5.0',
    date: '2026-12-25',
    type: 'minor',
    note: 'Добавлен быстрый выбор «Слов в одном слое» (1–6) с мгновенной переразбивкой готовых субтитров и выбор «Скорости анимации» (0.5×–2×) в пресетах, вкладке «Тест» и After Effects',
  },
  {
    version: '1.4.0',
    date: '2026-12-25',
    type: 'minor',
    note: 'Исправлен предпросмотр анимации «Тест» (резервный таймер для CEF, маска снизу, полоса прогресса, автоповтор при любом изменении без залипания при перетаскивании) и добавлена привязка субтитров к трекингу (3D Camera Tracker, Mocha AE, Lockdown, Null)',
  },
  {
    version: '1.3.0',
    date: '2026-12-25',
    type: 'minor',
    note: 'Субтитры по умолчанию внизу (50%, 82%), интерактивный выбор точки (сетка 3×3, перетаскивание 16:9/9:16, «Из AE»), исправлен уход вбок (Text Skew на месте + режим «Простая» / «Только Fade» / «Полная»), добавлены тень, обводка и авто-подложка',
  },
  {
    version: '1.2.2',
    date: '2026-12-25',
    type: 'patch',
    note: 'Субтитры создаются сразу на активном таймлайне (не в новой композиции), в одном месте, без пробелов между фразами и с точным совпадением анимации пресета в AE',
  },
  {
    version: '1.2.1',
    date: '2026-12-25',
    type: 'patch',
    note: 'Устранено зависание распознавания на коротких (3с) фрагментах: отключён зависающий VAD/CUDA, добавлен local_files_only, нарезка аудио по in/out слоя, живой таймер и авто-стоп при зависании',
  },
  {
    version: '1.2.0',
    date: '2026-12-25',
    type: 'minor',
    note: 'Плагин переименован в SSUB, добавлена автоматическая система версий (version.json, CHANGELOG.md) и автоповышение версии при изменениях',
  },
  {
    version: '1.1.3',
    date: '2026-12-25',
    type: 'patch',
    note: 'Исправлено бесконечное создание субтитров (анти-луп флаги Whisper, живой прогресс, кнопка ⏹), добавлен живой предпросмотр пресетов',
  },
  {
    version: '1.1.2',
    date: '2026-12-25',
    type: 'patch',
    note: 'Поддержка нескольких аудио/видео слоёв (нарезка без повторной транскрипции одного файла)',
  },
  {
    version: '1.1.1',
    date: '2026-12-25',
    type: 'patch',
    note: 'Исправлены пути Windows file://, тёмный контраст выпадающих списков, добавлена вкладка «Тест» с редактором Bezier',
  },
  {
    version: '1.1.0',
    date: '2026-12-25',
    type: 'minor',
    note: 'Встроенная автозагрузка Python, faster-whisper и моделей прямо внутри CEP-панели',
  },
  {
    version: '1.0.0',
    date: '2026-12-25',
    type: 'major',
    note: 'Первый релиз плагина в стиле Saer Panel (Оформление 2.0): генерация субтитров, пресеты и слои',
  },
];

export function isValidSemver(value: string): boolean {
  return /^\d+\.\d+\.\d+$/.test((value || '').trim());
}

export function parseSemver(value: string): [number, number, number] {
  const clean = (value || '').trim().replace(/^v/i, '');
  const parts = clean.split('.').map((n) => parseInt(n, 10));
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n) || n < 0)) {
    return [1, 0, 0];
  }
  return [parts[0], parts[1], parts[2]];
}

export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

export function bumpSemver(version: string, kind: VersionBumpType = 'patch'): string {
  const [major, minor, patch] = parseSemver(version);
  if (kind === 'major') return `${major + 1}.0.0`;
  if (kind === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

export function formatIsoDate(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function computeBuildFingerprint(payload: {
  sourceText: string;
  comp: unknown;
  layers: unknown;
  presets: unknown;
  panelName: string;
  extensionId: string;
  minAeVersion: string;
  useExpressions: boolean;
  centerAnchor: boolean;
  createComp: boolean;
}): string {
  const str = JSON.stringify(payload);
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash + str.charCodeAt(i)) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function mergeChangelog(stored: VersionEntry[] | undefined): VersionEntry[] {
  const byVer = new Map<string, VersionEntry>();
  for (const entry of PLUGIN_CHANGELOG) {
    byVer.set(entry.version, entry);
  }
  if (Array.isArray(stored)) {
    for (const entry of stored) {
      if (entry && isValidSemver(entry.version) && entry.note) {
        if (!byVer.has(entry.version)) {
          byVer.set(entry.version, entry);
        }
      }
    }
  }
  return Array.from(byVer.values()).sort((a, b) => compareSemver(b.version, a.version));
}

export function generateVersionJson(
  config: ExtensionConfig,
  changelog: VersionEntry[],
  buildHash = ''
): string {
  return JSON.stringify(
    {
      name: config.panelName,
      extensionId: config.extensionId,
      version: config.version,
      hostApiVersion: PLUGIN_HOST_VERSION,
      autoVersion: config.autoVersion !== false,
      buildDate: formatIsoDate(),
      buildHash: buildHash || undefined,
      minAeVersion: config.minAeVersion,
      changelog: changelog.slice(0, 50),
    },
    null,
    2
  );
}

export function generateChangelogMd(
  config: ExtensionConfig,
  changelog: VersionEntry[]
): string {
  const lines: string[] = [
    `# ${config.panelName} — История версий`,
    '',
    `Текущая версия: **v${config.version}** (Host API v${PLUGIN_HOST_VERSION})`,
    '',
    'Формат версий: `MAJOR.MINOR.PATCH` (SemVer)',
    '- **MAJOR** — крупные несовместимые обновления',
    '- **MINOR** — новые функции и вкладки',
    '- **PATCH** — исправления, настройки слоёв, пресетов и автосборки',
    '',
    '---',
    '',
  ];

  for (const entry of changelog) {
    const tag = entry.type.toUpperCase();
    lines.push(`## v${entry.version} — ${entry.date} [${tag}]`);
    lines.push(`- ${entry.note}`);
    lines.push('');
  }

  return lines.join('\n');
}
