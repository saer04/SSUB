export type SplitMode = 'chars' | 'words' | 'lines' | 'chunk';

export type AspectRatioPreset = '16:9' | '9:16' | '1:1' | '4:5';

export type BackdropMode = 'dark' | 'checker' | 'light' | 'slate';

export type FontFamilyKey = 'manrope' | 'oswald' | 'playfair' | 'mono';

export type OutMode = 'mirror' | 'fade' | 'none' | 'slideUp';

export type CubicBezier = [number, number, number, number];

export interface LayerAnimation {
  presetId: string;
  /** Offset in pixels from resting X */
  fromX: number;
  /** Offset in pixels from resting Y */
  fromY: number;
  /** Starting scale in percentage (100 = normal) */
  fromScale: number;
  /** Starting rotation in degrees */
  fromRotation: number;
  /** Starting 3D X rotation in degrees (preview + AE 3D layer option) */
  fromRotateX: number;
  /** Starting opacity 0..100 */
  fromOpacity: number;
  /** Starting letter-spacing delta (tracking) in em */
  fromTracking: number;
  /** Starting blur in px */
  fromBlur: number;
  /** Starting skewX in degrees */
  fromSkewX: number;
  /** Use bottom/top clip-path mask reveal */
  maskReveal: boolean;
  /** Enable 3D layer switch in AE */
  is3D: boolean;
  /** Intro animation duration in seconds */
  inDuration: number;
  /** Outro animation duration in seconds */
  outDuration: number;
  /** Outro behavior */
  outMode: OutMode;
  /** Bezier curve [x1, y1, x2, y2] */
  bezier: CubicBezier;
  /** Enable subtle motion overshoot (elastic spring feel) */
  useOvershoot: boolean;
  /** Overshoot amplitude 0..1 */
  overshootAmount: number;
  /** Enable motion blur in AE export */
  motionBlur: boolean;
}

export interface KineticPreset {
  id: string;
  name: string;
  category: 'slide' | 'scale' | 'editorial' | 'kinetic' | 'type';
  description: string;
  animation: LayerAnimation;
  isCustom?: boolean;
}

export interface TextLayerItem {
  id: string;
  text: string;
  index: number;
  startTime: number; // seconds
  endTime: number; // seconds
  /** Optional X/Y offset in % relative to canvas center */
  posX: number;
  posY: number;
  color: string;
  fontSizeScale: number; // multiplier around comp base font size
  visible: boolean;
  animation: LayerAnimation;
  /** True when user customized this layer independently of global preset */
  customAnimation: boolean;
}

export interface CompSettings {
  name: string;
  width: number;
  height: number;
  aspectRatio: AspectRatioPreset;
  fps: number;
  duration: number;
  fontFamily: FontFamilyKey;
  fontSize: number;
  fontWeight: number;
  textColor: string;
  accentColor: string;
  backdrop: BackdropMode;
  showSafeAreas: boolean;
  autoArrange: 'center' | 'stack' | 'row';
  lineGap: number;
  letterGap: number;
  loop: boolean;
}

export interface SplitSettings {
  mode: SplitMode;
  maxCharsPerLayer: number;
  startOffset: number; // seconds
  layerDuration: number; // seconds
  staggerDelay: number; // seconds
  overlap: number; // 0..1 ratio of how layers hold together
  preserveSpaces: boolean;
  uppercase: boolean;
}

export type VersionBumpType = 'major' | 'minor' | 'patch';

export interface VersionEntry {
  version: string;
  date: string;
  type: VersionBumpType;
  note: string;
}

export interface ExtensionConfig {
  extensionId: string;
  panelName: string;
  version: string;
  author: string;
  minAeVersion: string;
  useExpressions: boolean;
  centerAnchor: boolean;
  createComp: boolean;
  autoVersion?: boolean;
}

export interface ParsedTimingEntry {
  text: string;
  startTime: number;
  endTime: number;
}
