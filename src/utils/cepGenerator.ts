import JSZip from 'jszip';
import {
  CompSettings,
  ExtensionConfig,
  KineticPreset,
  TextLayerItem,
  VersionEntry,
} from '../types/kinetic';
import { FONT_OPTIONS } from '../data/presets';
import { bezierToAeEase } from './kineticEngine';
import {
  generateInstallWhisperBat,
  generateInstallWhisperSh,
  generateTranscribeWhisperPy,
} from './whisperBundle';
import {
  PLUGIN_CHANGELOG,
  PLUGIN_EXTENSION_ID,
  PLUGIN_HOST_VERSION,
  generateChangelogMd,
  generateVersionJson,
} from './version';

function hexToAeRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, 'f').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  return [Number(r.toFixed(3)), Number(g.toFixed(3)), Number(b.toFixed(3))];
}

function escapeJsxString(str: string): string {
  return str
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n');
}

function sanitizeId(id: string): string {
  return id.replace(/[^a-zA-Z0-9._-]/g, '') || PLUGIN_EXTENSION_ID;
}

export function generateManifestXml(config: ExtensionConfig): string {
  const extId = sanitizeId(config.extensionId);
  const bundleId = extId;
  const panelId = `${extId}.panel`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<ExtensionManifest Version="7.0" ExtensionBundleId="${bundleId}" ExtensionBundleVersion="${config.version}" ExtensionBundleName="${config.panelName}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <ExtensionList>
    <Extension Id="${panelId}" Version="${config.version}" />
  </ExtensionList>
  <ExecutionEnvironment>
    <HostList>
      <Host Name="AEFT" Version="[${config.minAeVersion},99.9]" />
    </HostList>
    <LocaleList>
      <Locale Code="All" />
    </LocaleList>
    <RequiredRuntimeList>
      <RequiredRuntime Name="CSXS" Version="9.0" />
    </RequiredRuntimeList>
  </ExecutionEnvironment>
  <DispatchInfoList>
    <Extension Id="${panelId}">
      <DispatchInfo>
        <Resources>
          <MainPath>./index.html</MainPath>
          <ScriptPath>./jsx/host.jsx</ScriptPath>
          <CEFCommandLine>
            <Parameter>--enable-nodejs</Parameter>
            <Parameter>--mixed-context</Parameter>
          </CEFCommandLine>
        </Resources>
        <Lifecycle>
          <AutoVisible>true</AutoVisible>
        </Lifecycle>
        <UI>
          <Type>Panel</Type>
          <Menu>${config.panelName}</Menu>
          <Geometry>
            <Size>
              <Height>640</Height>
              <Width>348</Width>
            </Size>
            <MinSize>
              <Height>280</Height>
              <Width>250</Width>
            </MinSize>
            <MaxSize>
              <Height>1400</Height>
              <Width>900</Width>
            </MaxSize>
          </Geometry>
        </UI>
      </DispatchInfo>
    </Extension>
  </DispatchInfoList>
</ExtensionManifest>`;
}

export function generateDebugXml(config: ExtensionConfig): string {
  const panelId = `${sanitizeId(config.extensionId)}.panel`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<ExtensionList>
  <Extension Id="${panelId}">
    <HostList>
      <Host Name="AEFT" Port="8088" />
    </HostList>
  </Extension>
</ExtensionList>`;
}

export function generateCSInterfaceJs(): string {
  return `/**
 * Minimal Adobe CSInterface bridge for After Effects CEP panels.
 * Works directly with Adobe CEP host environment (window.__adobe_cep__).
 */
function CSInterface() {}

CSInterface.prototype.evalScript = function (script, callback) {
  if (typeof window.__adobe_cep__ !== "undefined" && window.__adobe_cep__.evalScript) {
    window.__adobe_cep__.evalScript(script, callback || function () {});
  } else {
    if (callback) callback("CEP_NOT_AVAILABLE");
  }
};

CSInterface.prototype.getSystemPath = function (pathType) {
  if (typeof window.__adobe_cep__ !== "undefined" && window.__adobe_cep__.getSystemPath) {
    return window.__adobe_cep__.getSystemPath(pathType);
  }
  return "";
};

CSInterface.prototype.normalizePath = function (raw) {
  var p = String(raw || "");
  if (!p) return "";
  p = p.replace(/\\\\/g, "/");
  p = p.replace(/^file:\\/\\/localhost\\//i, "/");
  p = p.replace(/^file:\\/\\/\\//i, "/");
  p = p.replace(/^file:\\/\\//i, "");
  p = p.replace(/^file:/i, "");
  try {
    p = decodeURIComponent(p);
  } catch (e) {
    try { p = decodeURI(p); } catch (e2) {}
  }
  while (/^\\/+[a-zA-Z]:/.test(p)) {
    p = p.slice(1);
  }
  return p.replace(/\\/+$/, "");
};

CSInterface.prototype.getExtensionPath = function () {
  var raw = this.getSystemPath("extension");
  if (!raw) return "";
  return this.normalizePath(raw);
};

CSInterface.prototype.getHostEnvironment = function () {
  if (typeof window.__adobe_cep__ !== "undefined" && window.__adobe_cep__.getHostEnvironment) {
    try {
      return JSON.parse(window.__adobe_cep__.getHostEnvironment());
    } catch (e) {
      return null;
    }
  }
  return null;
};

CSInterface.prototype.addEventListener = function (type, listener) {
  if (typeof window.__adobe_cep__ !== "undefined" && window.__adobe_cep__.addEventListener) {
    window.__adobe_cep__.addEventListener(type, listener);
  }
};

if (typeof module !== "undefined") {
  module.exports = CSInterface;
}
`;
}

/**
 * Generates authentic ES3-compatible ExtendScript (.jsx) for Adobe After Effects.
 * SSUB ExtendScript Host generator (ES3 compatible)
 * Tracks SSUB_HOST_VER for hot-reload in After Effects.
 * subtitle helpers (ktEsc/ktStringify, ktSubsLayers, ktSubsSelect, ktSubsSource).
 */
export function generateHostScriptJsx(
  comp: CompSettings,
  layers: TextLayerItem[],
  config: ExtensionConfig,
  standalone = false
): string {
  const fontObj = FONT_OPTIONS.find((f) => f.id === comp.fontFamily) || FONT_OPTIONS[0];

  const payloadObject = {
    compName: comp.name || 'SSUB_Comp',
    width: comp.width,
    height: comp.height,
    fps: comp.fps,
    duration: Number(Math.max(comp.duration, ...layers.map((l) => l.endTime), 1).toFixed(3)),
    fontName: fontObj.aeFontName,
    fontSize: comp.fontSize,
    autoArrange: comp.autoArrange,
    lineGap: comp.lineGap,
    letterGap: comp.letterGap,
    createComp: config.createComp,
    centerAnchor: config.centerAnchor,
    useExpressions: config.useExpressions,
    layers: layers.map((layer) => {
      const ease = bezierToAeEase(layer.animation.bezier);
      return {
        text: layer.text,
        index: layer.index,
        inPoint: Number(layer.startTime.toFixed(3)),
        outPoint: Number(layer.endTime.toFixed(3)),
        posX: layer.posX,
        posY: layer.posY,
        color: hexToAeRgb(layer.color || comp.textColor),
        fontSize: Math.round(comp.fontSize * (layer.fontSizeScale || 1)),
        visible: layer.visible,
        anim: {
          fromX: layer.animation.fromX,
          fromY: layer.animation.fromY,
          fromScale: layer.animation.fromScale,
          fromRotation: layer.animation.fromRotation,
          fromRotateX: layer.animation.fromRotateX,
          fromOpacity: layer.animation.fromOpacity,
          fromTracking: Math.round(layer.animation.fromTracking * 1000),
          fromBlur: layer.animation.fromBlur,
          fromSkewX: layer.animation.fromSkewX,
          maskReveal: layer.animation.maskReveal,
          is3D: layer.animation.is3D,
          inDuration: Number(layer.animation.inDuration.toFixed(3)),
          outDuration: Number(layer.animation.outDuration.toFixed(3)),
          outMode: layer.animation.outMode,
          outInfluence: ease.outInfluence,
          inInfluence: ease.inInfluence,
          outSpeed: ease.outSpeed,
          inSpeed: ease.inSpeed,
          useOvershoot: layer.animation.useOvershoot,
          overshootAmount: layer.animation.overshootAmount,
          motionBlur: layer.animation.motionBlur,
        },
      };
    }),
  };

  const jsonPayload = JSON.stringify(payloadObject, null, 2);

  const coreFunctions = `/*
 * SSUB — ExtendScript Host Engine (v${PLUGIN_HOST_VERSION})
 * Strictly ES3-compatible.
 */
var SSUB_HOST_VER = ${PLUGIN_HOST_VERSION};

function saerL(lang, ru, en) {
  return lang === "en" ? en : ru;
}

/* ---- Robust ES3 JSON serializer ---- */
function ktEsc(s) {
  return String(s)
    .replace(/\\\\/g, "\\\\\\\\")
    .replace(/"/g, '\\\\"')
    .replace(/\\n/g, "\\\\n")
    .replace(/\\r/g, "\\\\r")
    .replace(/\\t/g, "\\\\t");
}

function ktStringify(v) {
  var t = typeof v, i, parts, k;
  if (v === null || v === undefined) { return "null"; }
  if (t === "number") { return isFinite(v) ? String(v) : "null"; }
  if (t === "boolean") { return v ? "true" : "false"; }
  if (t === "string") { return '"' + ktEsc(v) + '"'; }
  if (v instanceof Array) {
    parts = [];
    for (i = 0; i < v.length; i++) { parts.push(ktStringify(v[i])); }
    return "[" + parts.join(",") + "]";
  }
  parts = [];
  for (k in v) {
    if (v.hasOwnProperty(k)) {
      parts.push('"' + ktEsc(k) + '":' + ktStringify(v[k]));
    }
  }
  return "{" + parts.join(",") + "}";
}

function ktParse(s) {
  return eval("(" + s + ")");
}

function ktGetComp() {
  var c = (app.project) ? app.project.activeItem : null;
  if (c && (c instanceof CompItem)) { return c; }
  if (app.project && app.project.numItems > 0) {
    for (var i = 1; i <= app.project.numItems; i++) {
      if (app.project.item(i) instanceof CompItem) {
        return app.project.item(i);
      }
    }
  }
  return null;
}

function ktApplyEase(prop, keyIndex, outInf, inInf, outSpd, inSpd) {
  try {
    var easeOut = new KeyframeEase(outSpd || 0, Math.max(0.1, Math.min(100, outInf !== undefined ? outInf : 16)));
    var easeIn = new KeyframeEase(inSpd || 0, Math.max(0.1, Math.min(100, inInf !== undefined ? inInf : 70)));
    var val = prop.keyValue(keyIndex);
    var dims = 1;
    if (prop.propertyValueType === PropertyValueType.TwoD_SPATIAL ||
        prop.propertyValueType === PropertyValueType.TwoD) {
      dims = 2;
    } else if (prop.propertyValueType === PropertyValueType.ThreeD_SPATIAL ||
               prop.propertyValueType === PropertyValueType.ThreeD) {
      dims = 3;
    } else if (val instanceof Array) {
      dims = val.length;
    }
    var outArr = [];
    var inArr = [];
    for (var i = 0; i < dims; i++) {
      outArr.push(easeOut);
      inArr.push(easeIn);
    }
    prop.setTemporalEaseAtKey(keyIndex, inArr, outArr);
  } catch (e) {}
}

function ktLinearSpatial(prop, keyIndex) {
  try {
    if (prop.propertyValueType === PropertyValueType.TwoD_SPATIAL) {
      prop.setSpatialTangentsAtKey(keyIndex, [0, 0], [0, 0]);
    } else if (prop.propertyValueType === PropertyValueType.ThreeD_SPATIAL) {
      prop.setSpatialTangentsAtKey(keyIndex, [0, 0, 0], [0, 0, 0]);
    }
  } catch (e) {}
}

function ktAnimateProp(prop, tInStart, tInEnd, tOutStart, tOutEnd, vFrom, vRest, vOut, hasOut, hasHold, outInf, inInf, isSpatial) {
  prop.setValueAtTime(tInStart, vFrom);
  prop.setValueAtTime(tInEnd, vRest);
  if (isSpatial) {
    ktLinearSpatial(prop, 1);
    ktLinearSpatial(prop, 2);
  }
  ktApplyEase(prop, 1, outInf, 16, 0, 0);
  ktApplyEase(prop, 2, 16, inInf, 0, 0);
  if (hasOut) {
    if (hasHold) {
      prop.setValueAtTime(tOutStart, vRest);
      prop.setValueAtTime(tOutEnd, vOut);
      if (isSpatial) {
        ktLinearSpatial(prop, 3);
        ktLinearSpatial(prop, 4);
      }
      ktApplyEase(prop, 3, 60, 16, 0, 0);
      ktApplyEase(prop, 4, 16, 40, 0, 0);
    } else {
      prop.setValueAtTime(tOutEnd, vOut);
      if (isSpatial) ktLinearSpatial(prop, 3);
      ktApplyEase(prop, 3, 16, 40, 0, 0);
    }
  }
}

function ktOvershootExpression(amp) {
  return [
    "amp = " + (Number(amp || 0.18) * 0.25).toFixed(4) + ";",
    "freq = 2.4;",
    "decay = 5.2;",
    "n = 0;",
    "if (numKeys > 0) {",
    "  n = nearestKey(time).index;",
    "  if (key(n).time > time) { n--; }",
    "}",
    "if (n === 0) { t = 0; } else { t = time - key(n).time; }",
    "if (n > 0 && t < 1.2) {",
    "  v = velocityAtTime(key(n).time - thisComp.frameDuration / 10);",
    "  value + v * amp * Math.sin(freq * t * 2 * Math.PI) / Math.exp(decay * t);",
    "} else { value; }"
  ].join("\\n");
}

function ktCenterAnchor(layer, atTime) {
  try {
    var rect = layer.sourceRectAtTime(atTime, false);
    var anchor = layer.property("ADBE Transform Group").property("ADBE Anchor Point");
    anchor.setValue([
      rect.left + rect.width / 2,
      rect.top + rect.height / 2
    ]);
  } catch (e) {}
}

function ktBuildFromPayload(data) {
  var lang = (data && data.lang) ? data.lang : "ru";
  if (!data || !data.layers || data.layers.length === 0) {
    return "ERR: " + saerL(lang, "Нет текстовых слоёв для генерации.", "No text layers to generate.");
  }

  app.beginUndoGroup("SSUB: Create Subtitles");

  try {
    var comp = null;
    if (data.createComp !== true && ktGetComp()) {
      comp = ktGetComp();
    } else {
      comp = app.project.items.addComp(
        data.compName || "SSUB_Comp",
        data.width || 1920,
        data.height || 1080,
        1,
        Math.max(1, data.duration || 6),
        data.fps || 30
      );
      comp.openInViewer();
    }

    var compW = comp.width;
    var compH = comp.height;
    var arrange = data.autoArrange || "center";
    var closeGaps = data.closeGaps !== false;
    var minDur = Math.max(0.08, comp.frameDuration * 2);

    // Filter visible layers & sort chronologically
    var items = [];
    for (var si = 0; si < data.layers.length; si++) {
      if (data.layers[si] && data.layers[si].visible !== false) {
        items.push({
          text: data.layers[si].text,
          inPoint: Number(data.layers[si].inPoint) || 0,
          outPoint: Number(data.layers[si].outPoint) || 0,
          posX: Number(data.layers[si].posX) || 0,
          posY: Number(data.layers[si].posY) || 0,
          color: data.layers[si].color,
          fontSize: data.layers[si].fontSize,
          anim: data.layers[si].anim || {}
        });
      }
    }
    items.sort(function (a, b) { return a.inPoint - b.inPoint; });

    // Close gaps so consecutive subtitles sit seamlessly back-to-back on the timeline
    if (closeGaps && items.length > 1) {
      for (var gi = 0; gi < items.length - 1; gi++) {
        if (items[gi + 1].inPoint > items[gi].inPoint + minDur) {
          items[gi].outPoint = items[gi + 1].inPoint;
        } else {
          items[gi].outPoint = items[gi].inPoint + minDur;
        }
      }
    }

    var track = data.track || null;
    var trackLayer = null;
    var trackMode = (track && track.mode === "parent") ? "parent" : "snap";
    var trackOffX = (track && isFinite(Number(track.offsetX))) ? Number(track.offsetX) : 0;
    var trackOffY = (track && isFinite(Number(track.offsetY))) ? Number(track.offsetY) : -110;
    var trackMatch3D = !(track && track.match3D === false);
    if (track && ((Number(track.layerIndex) || 0) > 0 || track.layerName)) {
      var tIdx = parseInt(track.layerIndex, 10) || 0;
      var tName = track.layerName ? String(track.layerName) : "";
      if (tIdx >= 1 && tIdx <= comp.numLayers) {
        try {
          var cand = comp.layer(tIdx);
          if (cand && (!tName || cand.name === tName) && cand.name.indexOf("SSUB_") !== 0) {
            trackLayer = cand;
          }
        } catch (tcErr) {}
      }
      if (!trackLayer && tName) {
        for (var ti = 1; ti <= comp.numLayers; ti++) {
          try {
            var c2 = comp.layer(ti);
            if (c2 && c2.name === tName && c2.name.indexOf("SSUB_") !== 0) {
              trackLayer = c2;
              break;
            }
          } catch (tcErr2) {}
        }
      }
    }
    var trackIs3D = false;
    try { trackIs3D = !!(trackLayer && trackLayer.threeDLayer); } catch (t3Err) {}

    var totalCount = items.length;
    var createdLayers = [];

    for (var i = 0; i < totalCount; i++) {
      var item = items[i];
      var layerIn = Math.max(0, item.inPoint);
      var layerOut = Math.max(layerIn + minDur, item.outPoint);

      var layer = comp.layers.addText(item.text || "Text");
      layer.name = "SSUB_" + (i + 1) + "_" + String(item.text || "layer").replace(/[\\r\\n]+/g, " ").substring(0, 14);
      layer.inPoint = layerIn;
      layer.outPoint = layerOut;

      // Text Document styling
      var textProp = layer.property("ADBE Text Properties").property("ADBE Text Document");
      var textDoc = textProp.value;
      textDoc.text = item.text || "";
      textDoc.fontSize = item.fontSize || data.fontSize || 96;
      textDoc.fillColor = item.color || [1, 1, 1];
      textDoc.applyFill = true;
      if (data.subStroke) {
        textDoc.applyStroke = true;
        textDoc.strokeColor = [0, 0, 0];
        textDoc.strokeWidth = Math.max(2, Math.round((textDoc.fontSize || 96) * 0.06));
        textDoc.strokeOverFill = false;
      } else {
        textDoc.applyStroke = false;
      }
      textDoc.justification = ParagraphJustification.CENTER_JUSTIFY;
      try {
        if (data.fontName) textDoc.font = data.fontName;
      } catch (fontErr) {}
      textProp.setValue(textDoc);

      if (data.centerAnchor !== false) {
        ktCenterAnchor(layer, layerIn);
      }

      var baseX = compW / 2;
      var baseY = compH * 0.82;
      if (data.posPoint && isFinite(Number(data.posPoint.xPct)) && isFinite(Number(data.posPoint.yPct))) {
        baseX = (Math.max(0, Math.min(100, Number(data.posPoint.xPct))) / 100) * compW;
        baseY = (Math.max(0, Math.min(100, Number(data.posPoint.yPct))) / 100) * compH;
      } else if (arrange === "center") {
        baseY = compH / 2;
      } else if (arrange === "bottom") {
        baseY = compH * 0.82;
      }
      baseX += (item.posX / 100) * compW;
      baseY += (item.posY / 100) * compH;

      if (arrange === "stack") {
        var stepY = (data.fontSize || 96) * (data.lineGap || 1.2);
        baseY += (i - (totalCount - 1) / 2) * stepY;
      } else if (arrange === "row") {
        var stepX = (data.fontSize || 96) * (data.letterGap || 0.72);
        baseX += (i - (totalCount - 1) / 2) * stepX;
      }

      var animStyle = data.animStyle || "simple";
      var anim = item.anim || {};
      var useTrack3D = !!(trackLayer && trackMatch3D && trackIs3D);
      var use3D = (animStyle === "full" && anim.is3D) || useTrack3D;
      if (use3D) {
        try { layer.threeDLayer = true; } catch (l3Err) {}
      }
      if (animStyle === "full" && anim.motionBlur) {
        layer.motionBlur = true;
        comp.motionBlur = true;
      }

      var tf = layer.property("ADBE Transform Group");
      var posProp = tf.property("ADBE Position");
      var scaleProp = tf.property("ADBE Scale");
      var rotProp = tf.property("ADBE Rotate Z");
      var rotXProp = use3D ? tf.property("ADBE Rotate X") : null;
      var opProp = tf.property("ADBE Opacity");

      var tInStart = layerIn;
      var layerDur = Math.max(0.08, layerOut - layerIn);
      var animSpeed = (data.animSpeed !== undefined && isFinite(Number(data.animSpeed)) && Number(data.animSpeed) > 0)
        ? Math.max(0.25, Math.min(4, Number(data.animSpeed)))
        : 1;
      var rawInDur = ((anim.inDuration !== undefined && anim.inDuration !== null) ? Number(anim.inDuration) : 0.5) / animSpeed;
      var rawOutDur = ((anim.outDuration !== undefined && anim.outDuration !== null) ? Number(anim.outDuration) : 0.35) / animSpeed;
      var inDur = Math.max(comp.frameDuration, Math.min(rawInDur, layerDur * 0.72));
      var outMode = anim.outMode || "none";
      var outDur = outMode === "none" ? 0 : Math.min(rawOutDur, Math.max(0, layerDur - inDur));
      var tInEnd = tInStart + inDur;
      var tOutStart = layerOut - outDur;
      var tOutEnd = layerOut;
      var hasOut = outDur > comp.frameDuration * 1.2;
      var hasHold = hasOut && (tOutStart - tInEnd) > comp.frameDuration * 1.5;

      var bz = (anim.bezier instanceof Array && anim.bezier.length === 4) ? anim.bezier : [0.16, 1, 0.3, 1];
      var outInf = Math.max(0.1, Math.min(100, (anim.outInfluence !== undefined) ? Number(anim.outInfluence) : Math.round(bz[0] * 100)));
      var inInf = Math.max(0.1, Math.min(100, (anim.inInfluence !== undefined) ? Number(anim.inInfluence) : Math.round((1 - bz[2]) * 100)));

      var fX = Number(anim.fromX) || 0;
      var fY = Number(anim.fromY) || 0;
      var fScale = (anim.fromScale !== undefined && anim.fromScale !== null) ? Number(anim.fromScale) : 100;
      var fRot = Number(anim.fromRotation) || 0;
      var fRotX = Number(anim.fromRotateX) || 0;
      var fOp = (anim.fromOpacity !== undefined && anim.fromOpacity !== null) ? Number(anim.fromOpacity) : 0;
      var fTrack = Number(anim.fromTracking) || 0;
      var fSkew = Number(anim.fromSkewX) || 0;
      var fBlur = Number(anim.fromBlur) || 0;

      // Mode mapping so subtitles stay cleanly anchored in place and match the simple preset preview:
      if (animStyle === "fade") {
        fX = 0; fY = 0; fScale = 100; fRot = 0; fRotX = 0; fTrack = 0; fSkew = 0; fBlur = 0;
        fOp = 0;
        outMode = hasOut ? "fade" : "none";
      } else if (animStyle === "simple") {
        // Keep exact preset feel without sideways skew/rotation/overshoot drift:
        fX = Math.max(-24, Math.min(24, Math.round(fX * 0.25)));
        fY = Math.max(-36, Math.min(36, Math.round(fY * 0.35)));
        fScale = fScale < 100 ? Math.max(82, fScale) : Math.min(115, fScale);
        fRot = 0;
        fRotX = 0;
        fSkew = 0;
        fTrack = Math.max(-40, Math.min(60, Math.round(fTrack * 0.5)));
        fBlur = Math.min(6, fBlur);
        if (outMode === "slideUp" || outMode === "mirror") outMode = "fade";
      }

      var restPos = use3D ? [baseX, baseY, 0] : [baseX, baseY];
      if (trackLayer) {
        if (trackMode === "snap") {
          try {
            layer.parent = trackLayer;
            restPos = use3D ? [trackOffX, trackOffY, 0] : [trackOffX, trackOffY];
          } catch (prErr) {}
        } else {
          var savedTime = comp.time;
          try {
            posProp.setValue(restPos);
            try { comp.time = layerIn; } catch (ctErr) {}
            if (typeof layer.setParentWithJump === "function") {
              layer.setParentWithJump(trackLayer);
            } else {
              layer.parent = trackLayer;
            }
            var lp = posProp.value;
            if (lp instanceof Array && lp.length >= 2) {
              restPos = use3D
                ? [lp[0], lp[1], (lp.length >= 3 ? lp[2] : 0)]
                : [lp[0], lp[1]];
            }
          } catch (prErr2) {
            try { layer.parent = trackLayer; } catch (prErr3) {}
          } finally {
            try { comp.time = savedTime; } catch (ctErr2) {}
          }
        }
      }

      var fromPos = use3D
        ? [restPos[0] + fX, restPos[1] + fY, restPos[2]]
        : [restPos[0] + fX, restPos[1] + fY];
      var outPos = outMode === "slideUp"
        ? (use3D
            ? [restPos[0], restPos[1] - Math.max(24, Math.abs(fY) * 0.7), restPos[2]]
            : [restPos[0], restPos[1] - Math.max(24, Math.abs(fY) * 0.7)])
        : fromPos;

      if (fX !== 0 || fY !== 0 || (outMode === "slideUp" && hasOut)) {
        ktAnimateProp(posProp, tInStart, tInEnd, tOutStart, tOutEnd, fromPos, restPos, outPos, hasOut && (outMode === "mirror" || outMode === "slideUp"), hasHold, outInf, inInf, true);
        if (animStyle === "full" && data.useExpressions && anim.useOvershoot) {
          posProp.expression = ktOvershootExpression(anim.overshootAmount);
        }
      } else {
        posProp.setValue(restPos);
      }

      var fromScaleVal = use3D ? [fScale, fScale, 100] : [fScale, fScale];
      var restScaleVal = use3D ? [100, 100, 100] : [100, 100];
      if (fScale !== 100) {
        ktAnimateProp(scaleProp, tInStart, tInEnd, tOutStart, tOutEnd, fromScaleVal, restScaleVal, fromScaleVal, hasOut && outMode === "mirror", hasHold, outInf, inInf, false);
        if (animStyle === "full" && data.useExpressions && anim.useOvershoot) {
          scaleProp.expression = ktOvershootExpression(anim.overshootAmount);
        }
      } else {
        scaleProp.setValue(restScaleVal);
      }

      if (fRot !== 0 && rotProp) {
        ktAnimateProp(rotProp, tInStart, tInEnd, tOutStart, tOutEnd, fRot, 0, fRot, hasOut && outMode === "mirror", hasHold, outInf, inInf, false);
      }

      if (use3D && rotXProp && fRotX !== 0) {
        ktAnimateProp(rotXProp, tInStart, tInEnd, tOutStart, tOutEnd, fRotX, 0, -fRotX, hasOut && outMode === "mirror", hasHold, outInf, inInf, false);
      }

      if (fOp < 100 || (outMode !== "none" && hasOut)) {
        ktAnimateProp(opProp, tInStart, tInEnd, tOutStart, tOutEnd, fOp, 100, 0, hasOut && outMode !== "none", hasHold, outInf, inInf, false);
      } else {
        opProp.setValue(100);
      }

      if (fTrack !== 0) {
        try {
          var animators = layer.property("ADBE Text Properties").property("ADBE Text Animators");
          var trAnimator = animators.addProperty("ADBE Text Animator");
          trAnimator.name = "SSUB_Tracking";
          var trProps = trAnimator.property("ADBE Text Animator Properties");
          var trackAmt = trProps.addProperty("ADBE Text Tracking Amount");
          ktAnimateProp(trackAmt, tInStart, tInEnd, tOutStart, tOutEnd, fTrack, 0, fTrack, false, false, outInf, inInf, false);
        } catch (trErr) {}
      }

      // Use in-place ADBE Text Skew instead of ADBE Geometry2 so bottom subtitles never get flung sideways!
      if (fSkew !== 0) {
        try {
          var skAnims = layer.property("ADBE Text Properties").property("ADBE Text Animators");
          var skAnimator = skAnims.addProperty("ADBE Text Animator");
          skAnimator.name = "SSUB_Skew";
          var skProps = skAnimator.property("ADBE Text Animator Properties");
          var skAmt = skProps.addProperty("ADBE Text Skew");
          ktAnimateProp(skAmt, tInStart, tInEnd, tOutStart, tOutEnd, fSkew, 0, fSkew, false, false, outInf, inInf, false);
        } catch (skErr) {}
      }

      if (fBlur > 0) {
        try {
          var fx = layer.property("ADBE Effect Parade");
          var blurFx = fx.addProperty("ADBE Gaussian Blur 2");
          blurFx.name = "SSUB_Blur";
          var blurAmt = blurFx.property("ADBE Gaussian Blur 2-0001");
          ktAnimateProp(blurAmt, tInStart, tInEnd, tOutStart, tOutEnd, fBlur * 2.0, 0, fBlur * 2.0, false, false, outInf, inInf, false);
        } catch (blErr) {}
      }

      if (data.subShadow) {
        try {
          var shFx = layer.property("ADBE Effect Parade").addProperty("ADBE Drop Shadow");
          shFx.name = "SSUB_Shadow";
          shFx.property("ADBE Drop Shadow-0002").setValue(165); // Opacity
          shFx.property("ADBE Drop Shadow-0004").setValue(6);   // Distance
          shFx.property("ADBE Drop Shadow-0005").setValue(14);  // Softness
        } catch (shErr) {}
      }

      if (data.subBgBox) {
        try {
          var boxLayer = comp.layers.addShape();
          boxLayer.name = "SSUB_BG_" + (i + 1);
          boxLayer.inPoint = layerIn;
          boxLayer.outPoint = layerOut;
          var bContents = boxLayer.property("ADBE Root Vectors Group");
          var bGrp = bContents.addProperty("ADBE Vector Group");
          var bVecs = bGrp.property("ADBE Vectors Group");
          var bRect = bVecs.addProperty("ADBE Vector Shape - Rect");
          var bFill = bVecs.addProperty("ADBE Vector Graphic - Fill");
          bFill.property("ADBE Vector Fill Color").setValue([0.04, 0.04, 0.06]);
          bFill.property("ADBE Vector Fill Opacity").setValue(72);
          bRect.property("ADBE Vector Rect Roundness").setValue(16);
          bRect.property("ADBE Vector Rect Size").expression =
            "var s = thisComp.layer(" + '"' + ktEsc(layer.name) + '"' + ");" +
            "var r = s.sourceRectAtTime(time, false);" +
            "[Math.max(40, r.width + 44), Math.max(24, r.height + 22)];";
          var bTf = boxLayer.property("ADBE Transform Group");
          bTf.property("ADBE Position").expression =
            "var s = thisComp.layer(" + '"' + ktEsc(layer.name) + '"' + ");" +
            "s.transform.position.value;";
          bTf.property("ADBE Opacity").expression =
            "var s = thisComp.layer(" + '"' + ktEsc(layer.name) + '"' + ");" +
            "s.transform.opacity.value;";
          if (trackLayer) {
            try {
              if (use3D) boxLayer.threeDLayer = true;
              boxLayer.parent = trackLayer;
            } catch (bprErr) {}
          }
          boxLayer.moveAfter(layer);
        } catch (bgErr) {}
      }

      if (animStyle === "full" && anim.maskReveal) {
        try {
          var rect = layer.sourceRectAtTime(layerIn, false);
          var maskLayer = comp.layers.addShape();
          maskLayer.name = "SSUB_Mask_" + (i + 1);
          maskLayer.inPoint = layerIn;
          maskLayer.outPoint = layerOut;
          if (trackLayer) {
            try {
              if (use3D) maskLayer.threeDLayer = true;
              maskLayer.parent = trackLayer;
            } catch (mprErr) {}
          }
          var contents = maskLayer.property("ADBE Root Vectors Group");
          var shapeGrp = contents.addProperty("ADBE Vector Group");
          var vectors = shapeGrp.property("ADBE Vectors Group");
          var rectPath = vectors.addProperty("ADBE Vector Shape - Rect");
          rectPath.property("ADBE Vector Rect Size").setValue([
            Math.max(40, rect.width + 80),
            Math.max(40, rect.height + 36)
          ]);
          vectors.addProperty("ADBE Vector Graphic - Fill");
          maskLayer.property("ADBE Transform Group").property("ADBE Position").setValue(restPos);
          maskLayer.moveBefore(layer);
          layer.trackMatteType = TrackMatteType.ALPHA;
          maskLayer.enabled = false;
        } catch (mkErr) {}
      }

      createdLayers.push(layer.name);
    }

    var msg = "OK: " + saerL(lang, "Создано слоёв: ", "Created layers: ") + createdLayers.length + " (" + comp.name + ")";
    if (trackLayer) {
      msg += " → " + trackLayer.name;
    }
    return msg;
  } catch (err) {
    return "ERR: " + err.toString();
  } finally {
    app.endUndoGroup();
  }
}

/* ---- Subtitle layer helpers ---- */
function ktSubsLayers() {
  var comp = ktGetComp(), out = [], i, L, kind, sel = 0;
  if (!comp) {
    return ktStringify({ ok: false, error: "NO_COMP" });
  }
  for (i = 1; i <= comp.numLayers; i++) {
    L = comp.layer(i);
    kind = "";
    try {
      if (L.source instanceof CompItem) { kind = "comp"; }
      else if (L.hasAudio) { kind = L.hasVideo ? "video" : "audio"; }
    } catch (e) { kind = ""; }
    if (!kind) { continue; }
    var hasFile = false;
    var fPath = "";
    try {
      if (L.source && L.source.file && L.source.file.exists) {
        hasFile = true;
        fPath = L.source.file.fsName;
      }
    } catch (fe) {}
    if (L.selected && !sel) { sel = L.index; }
    out.push({
      index: L.index,
      name: L.name,
      kind: kind,
      selected: !!L.selected,
      hasFile: hasFile,
      path: fPath,
      startTime: Number(L.startTime.toFixed(3)),
      stretch: Number(L.stretch),
      inPoint: Number(L.inPoint.toFixed(3)),
      outPoint: Number(L.outPoint.toFixed(3))
    });
  }
  return ktStringify({ ok: true, comp: comp.name, selected: sel, layers: out });
}

function ktSubsSelect(json) {
  var d, comp, i;
  try { d = ktParse(json); } catch (e) { return ktStringify({ ok: false, error: "BAD_PAYLOAD" }); }
  comp = ktGetComp();
  if (!comp) { return ktStringify({ ok: false, error: "NO_COMP" }); }
  for (i = 1; i <= comp.numLayers; i++) {
    comp.layer(i).selected = (i === d.index);
  }
  return ktStringify({ ok: true });
}

function ktSubsSource() {
  var comp = ktGetComp(), layers, L = null, i, f;
  if (!comp) { return ktStringify({ ok: false, error: "NO_COMP" }); }
  layers = comp.selectedLayers;
  function usable(l) {
    try { return l.hasAudio && l.source && l.source.file && l.source.file.exists; }
    catch (e) { return false; }
  }
  for (i = 0; i < layers.length && !L; i++) { if (usable(layers[i])) { L = layers[i]; } }
  for (i = 1; i <= comp.numLayers && !L; i++) { if (usable(comp.layer(i))) { L = comp.layer(i); } }
  if (!L) { return ktStringify({ ok: false, error: "NO_AUDIO" }); }
  f = L.source.file;
  return ktStringify({
    ok: true,
    path: f.fsName,
    name: L.name,
    startTime: L.startTime,
    stretch: L.stretch,
    inPoint: L.inPoint,
    outPoint: L.outPoint,
    width: comp.width,
    height: comp.height,
    fps: comp.frameRate
  });
}

function ktSubsSources() {
  var comp = ktGetComp(), out = [], i, L, f;
  if (!comp) { return ktStringify({ ok: false, error: "NO_COMP" }); }
  function usable(l) {
    try { return l.hasAudio && l.source && l.source.file && l.source.file.exists; }
    catch (e) { return false; }
  }
  var sel = comp.selectedLayers || [];
  var mode = "selected";
  for (i = 0; i < sel.length; i++) {
    if (usable(sel[i])) {
      L = sel[i];
      f = L.source.file;
      out.push({
        index: L.index,
        name: L.name,
        path: f.fsName,
        startTime: Number(L.startTime.toFixed(3)),
        stretch: Number(L.stretch),
        inPoint: Number(L.inPoint.toFixed(3)),
        outPoint: Number(L.outPoint.toFixed(3))
      });
    }
  }
  if (!out.length) {
    mode = "all";
    for (i = 1; i <= comp.numLayers; i++) {
      L = comp.layer(i);
      if (usable(L)) {
        f = L.source.file;
        out.push({
          index: L.index,
          name: L.name,
          path: f.fsName,
          startTime: Number(L.startTime.toFixed(3)),
          stretch: Number(L.stretch),
          inPoint: Number(L.inPoint.toFixed(3)),
          outPoint: Number(L.outPoint.toFixed(3))
        });
      }
    }
  }
  if (!out.length) { return ktStringify({ ok: false, error: "NO_AUDIO" }); }
  out.sort(function (a, b) { return a.inPoint - b.inPoint; });
  return ktStringify({
    ok: true,
    mode: mode,
    layers: out,
    width: comp.width,
    height: comp.height,
    fps: comp.frameRate
  });
}

function ktGenerateFromJson(jsonString) {
  try {
    var data = ktParse(jsonString);
    return ktBuildFromPayload(data);
  } catch (e) {
    return "ERR: JSON parse — " + e.toString();
  }
}

function ktGetSelectedPosition() {
  var comp = ktGetComp();
  if (!comp) return ktStringify({ ok: false, error: "NO_COMP" });
  var sel = comp.selectedLayers;
  if (!sel || !sel.length) return ktStringify({ ok: false, error: "NO_SEL" });
  try {
    var pos = sel[0].property("ADBE Transform Group").property("ADBE Position").value;
    var xPct = Math.max(0, Math.min(100, (pos[0] / comp.width) * 100));
    var yPct = Math.max(0, Math.min(100, (pos[1] / comp.height) * 100));
    return ktStringify({
      ok: true,
      name: sel[0].name,
      xPct: Number(xPct.toFixed(1)),
      yPct: Number(yPct.toFixed(1)),
      isVertical: comp.height > comp.width
    });
  } catch (e) {
    return ktStringify({ ok: false, error: String(e) });
  }
}

function ktInspectTrackLayer(L, comp) {
  var isNull = false, is3D = false, hasKeys = false, isCamera = false;
  var xPct = 50, yPct = 50;
  try { isNull = !!L.nullLayer; } catch (e0) {}
  try { is3D = !!L.threeDLayer; } catch (e1) {}
  try { isCamera = (L instanceof CameraLayer); } catch (e2) {}
  try {
    var tf = L.property("ADBE Transform Group");
    if (tf) {
      var pp = tf.property("ADBE Position");
      var sp = tf.property("ADBE Scale");
      var rp = tf.property("ADBE Rotate Z");
      if (pp) {
        if (pp.numKeys > 0 || (pp.expressionEnabled && pp.expression)) hasKeys = true;
        var pv = pp.value;
        if (pv instanceof Array && pv.length >= 2 && comp.width > 0 && comp.height > 0) {
          xPct = Number(Math.max(0, Math.min(100, (pv[0] / comp.width) * 100)).toFixed(1));
          yPct = Number(Math.max(0, Math.min(100, (pv[1] / comp.height) * 100)).toFixed(1));
        }
      }
      if (!hasKeys && sp && sp.numKeys > 0) hasKeys = true;
      if (!hasKeys && rp && rp.numKeys > 0) hasKeys = true;
    }
  } catch (e3) {}
  var score = (isNull ? 4 : 0) + (hasKeys ? 2 : 0) + (is3D ? 1 : 0);
  return {
    index: L.index,
    name: L.name,
    isNull: isNull,
    is3D: is3D,
    hasKeys: hasKeys,
    isCamera: isCamera,
    xPct: xPct,
    yPct: yPct,
    _score: score
  };
}

function ktTrackTargets() {
  var comp = ktGetComp();
  if (!comp) return ktStringify({ ok: false, error: "NO_COMP" });
  var list = [];
  for (var i = 1; i <= comp.numLayers; i++) {
    var L = comp.layer(i);
    if (!L || String(L.name).indexOf("SSUB_") === 0) continue;
    try { if (L instanceof LightLayer) continue; } catch (le) {}
    try { if (L instanceof CameraLayer) continue; } catch (ce) {}
    list.push(ktInspectTrackLayer(L, comp));
  }
  list.sort(function (a, b) {
    if (b._score !== a._score) return b._score - a._score;
    return a.index - b.index;
  });
  for (var j = 0; j < list.length; j++) {
    delete list[j]._score;
  }
  return ktStringify({ ok: true, comp: comp.name, layers: list });
}

function ktGetSelectedTrackTarget() {
  var comp = ktGetComp();
  if (!comp) return ktStringify({ ok: false, error: "NO_COMP" });
  var sel = comp.selectedLayers;
  if (!sel || !sel.length) return ktStringify({ ok: false, error: "NO_SEL" });
  var L = sel[0];
  if (String(L.name).indexOf("SSUB_") === 0) {
    return ktStringify({ ok: false, error: "SSUB_LAYER" });
  }
  try {
    if (L instanceof CameraLayer || L instanceof LightLayer) {
      return ktStringify({ ok: false, error: "UNSUPPORTED_LAYER" });
    }
  } catch (e) {}
  var info = ktInspectTrackLayer(L, comp);
  delete info._score;
  info.ok = true;
  return ktStringify(info);
}

function ktGetSelectedMediaInfo(lang) {
  var raw = ktSubsSource();
  try {
    var o = ktParse(raw);
    if (!o.ok) {
      if (o.error === "NO_COMP") {
        return ktStringify({ error: saerL(lang, "Откройте композицию в After Effects.", "Open a composition in After Effects.") });
      }
      return ktStringify({ error: saerL(lang, "В композиции нет аудио/видео слоя с файлом на диске.", "No audio/video layer with a file on disk found.") });
    }
    return raw;
  } catch (e) {
    return ktStringify({ error: String(e) });
  }
}
`;

  if (standalone) {
    return `${coreFunctions}
// Auto-run payload exported from SSUB Studio
var SSUB_EXPORT_PAYLOAD = ${jsonPayload};
var ktResult = ktBuildFromPayload(SSUB_EXPORT_PAYLOAD);
alert(ktResult);
`;
  }

  return coreFunctions;
}

export function generateCepIndexHtml(config: ExtensionConfig): string {
  return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>${config.panelName}</title>
  <link rel="stylesheet" href="./style.css" />
</head>
<body>
<div class="app" id="root">
  <!-- Header -->
  <div class="header">
    <div class="profile-btn" title="${config.panelName} v${config.version}">
      <span class="prof-name">${config.panelName}</span>
      <span class="prof-ver">v${config.version}</span>
    </div>
    <button class="icon-btn" id="settingsBtn" type="button" title="Настройки" aria-label="Настройки">
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
        <path d="M2 4.5h6M12 4.5h2M2 11.5h2M8 11.5h6"/>
        <circle cx="10" cy="4.5" r="1.9"/>
        <circle cx="6" cy="11.5" r="1.9"/>
      </svg>
    </button>
    <div class="nav-pills" id="navPills">
      <button class="nav-pill on" data-view="auto" id="navAutoPill" type="button">Авто</button>
      <button class="nav-pill" data-view="presets" id="navPresetsPill" type="button">Пресеты</button>
      <button class="nav-pill" data-view="layers" id="navLayersPill" type="button">Слои</button>
      <button class="nav-pill nav-pill-beta" data-view="beta" id="navBetaPill" type="button" title="Тестовая ветка: настройка анимации из браузерной студии">Тест</button>
    </div>
  </div>

  <!-- Settings Popover -->
  <div class="settings-bar hidden" id="settingsBar">
    <div class="row-between">
      <div class="row" style="gap:3px">
        <button type="button" class="icon-btn" id="langRuBtn">RU</button>
        <button type="button" class="icon-btn" id="langEnBtn">EN</button>
      </div>
      <button type="button" class="icon-btn" id="closeSettingsBtn">Готово</button>
    </div>
    <div class="set-group">
      <div class="row-between">
        <span class="lbl-sm" id="setScaleLbl">Размер кнопок</span>
        <div class="row" style="gap:4px">
          <b id="setScaleVal" class="mono-val">100%</b>
          <button type="button" class="icon-btn" id="setScaleReset" style="min-height:20px;padding:1px 6px;font-size:10px">100%</button>
        </div>
      </div>
      <div class="size-row">
        <button type="button" class="icon-btn size-step" id="setScaleMinus">−</button>
        <input type="range" id="setScaleRange" min="60" max="200" step="5" value="100" />
        <button type="button" class="icon-btn size-step" id="setScalePlus">+</button>
      </div>
    </div>
    <label class="chk-row">
      <span id="lblCreateComp">Создавать новую композицию</span>
      <input type="checkbox" id="chkCreateComp" />
    </label>
    <label class="chk-row">
      <span id="lblCloseGaps">Без пробелов между субтитрами</span>
      <input type="checkbox" id="chkCloseGaps" checked />
    </label>
    <div class="row-between set-group">
      <span class="lbl-sm" id="lblPosMode">Позиция</span>
      <select id="posModeSel" style="width:auto;min-height:26px;padding:2px 8px;font-size:11px">
        <option value="center" id="optPosCenter">В одном месте (центр)</option>
        <option value="bottom" id="optPosBottom">В одном месте (внизу)</option>
        <option value="stack" id="optPosStack">Стопкой</option>
        <option value="row" id="optPosRow">В строку</option>
      </select>
    </div>
    <div class="row-between set-group">
      <span class="lbl-sm" id="lblTheme">Цвет панели</span>
      <select id="themeModeSel" style="width:auto;min-height:26px;padding:2px 8px;font-size:11px">
        <option value="auto" id="optThemeAuto">Авто (из AE)</option>
        <option value="dark" id="optThemeDark">AE Тёмный</option>
      </select>
    </div>
  </div>

  <!-- VIEW 1: AUTO SUBTITLES -->
  <div class="view" id="viewAuto">
    <!-- Engine Auto-Detection & Auto-Downloader Card -->
    <div class="card engine-card" id="engineCard">
      <div class="row-between">
        <span class="field-lbl" id="engineTitle">Движок субтитров</span>
        <div class="row" style="gap:4px">
          <button id="openEngineDirBtn" class="icon-btn" type="button" title="Открыть папку движка и моделей" style="min-height:24px;padding:2px 6px;font-size:11px">📂</button>
          <button id="installEngineBtn" class="icon-btn" type="button" style="min-height:24px;padding:2px 8px;font-size:11px">Проверить</button>
        </div>
      </div>
      <div class="lbl-sm" id="engineStatusText">Проверка установленных файлов...</div>
      <div class="prog-row hidden" id="progWrap">
        <div class="prog-track">
          <div class="prog-bar" id="progBar"></div>
        </div>
        <button id="cancelJobBtn" class="icon-btn cancel-btn" type="button" title="Остановить">⏹</button>
      </div>
      <div class="prog-detail hidden" id="progDetail"></div>
    </div>

    <!-- AE Multi-Layer Composition Picker (supports cut montages) -->
    <div class="card">
      <div class="row-between">
        <span class="field-lbl" id="lblMedia">Слои в After Effects</span>
        <div class="row" style="gap:4px">
          <button id="refreshLayersBtn" class="icon-btn" type="button" title="Обновить список слоёв" style="min-height:24px;padding:2px 6px;font-size:11px">↻</button>
          <button id="pickAllAeBtn" class="icon-btn" type="button" title="Выбрать / снять все слои" style="min-height:24px;padding:2px 7px;font-size:11px">Все</button>
          <button id="grabAeBtn" class="icon-btn" type="button" title="Взять выделенные слои из AE" style="min-height:24px;padding:2px 8px;font-size:11px">Взять из AE</button>
        </div>
      </div>
      <div class="ae-layer-list" id="aeLayerList">
        <div class="ae-layer-empty" id="aeLayerEmpty">— Откройте композицию в AE —</div>
      </div>
      <div class="lbl-sm" id="aeSelectedSummary">Выбрано слоёв: 0</div>
      <input id="mediaPath" type="text" placeholder="Или укажите путь к одному файлу вручную..." />
    </div>

    <div class="card">
      <span class="field-lbl" id="lblEngine">Режим распознавания</span>
      <select id="engineSelect">
        <option value="local-whisper">Локальный Whisper (автозагрузка файлов)</option>
        <option value="http-server">Сторонний сервер (HTTP /v1/audio/transcriptions)</option>
      </select>

      <div id="localOpts" class="row-2">
        <label class="field">
          <span class="lbl-sm" id="lblModel">Модель</span>
          <select id="whisperModel">
            <option value="tiny">tiny (~75 MB)</option>
            <option value="base">base (~145 MB)</option>
            <option value="small" selected>small (~480 MB)</option>
            <option value="medium">medium (~1.5 GB)</option>
            <option value="large-v3">large-v3 (~3 GB)</option>
          </select>
        </label>
        <label class="field">
          <span class="lbl-sm" id="lblLang">Язык</span>
          <select id="whisperLang">
            <option value="auto">Авто</option>
            <option value="ru">Русский</option>
            <option value="en">English</option>
            <option value="uk">Українська</option>
            <option value="de">Deutsch</option>
            <option value="es">Español</option>
            <option value="kk">Қазақша</option>
          </select>
        </label>
      </div>

      <div id="serverOpts" class="field hidden">
        <span class="lbl-sm" id="lblServerUrl">URL сервера</span>
        <input id="serverUrl" type="text" value="http://localhost:8000/v1/audio/transcriptions" />
      </div>

      <div class="row-3">
        <label class="field">
          <span class="lbl-sm" id="lblMode">Режим</span>
          <select id="cueMode">
            <option value="phrases">Фразами</option>
            <option value="words">По 1 слову</option>
          </select>
        </label>
        <label class="field">
          <span class="lbl-sm" id="lblMaxWords">Слов</span>
          <input id="maxWords" type="number" min="1" max="12" value="4" />
        </label>
        <label class="field">
          <span class="lbl-sm" id="lblMaxChars">Букв</span>
          <input id="maxChars" type="number" min="4" max="60" value="26" />
        </label>
      </div>

      <div class="field" style="gap:4px">
        <div class="row-between">
          <span class="lbl-sm" id="lblWordsQuick">Слов в одном слое</span>
          <span class="lbl-sm mono-val" id="wordsQuickHint">4</span>
        </div>
        <div class="chip-row" id="wordsQuickRow">
          <button type="button" class="chip-btn words-chip" data-words="1">1</button>
          <button type="button" class="chip-btn words-chip" data-words="2">2</button>
          <button type="button" class="chip-btn words-chip" data-words="3">3</button>
          <button type="button" class="chip-btn words-chip on" data-words="4">4</button>
          <button type="button" class="chip-btn words-chip" data-words="5">5</button>
          <button type="button" class="chip-btn words-chip" data-words="6">6</button>
        </div>
      </div>

      <button id="transcribeBtn" class="icon-btn primary" type="button" style="min-height:32px">Распознать и создать субтитры</button>
    </div>

    <div class="card">
      <span class="field-lbl" id="lblImport">Импорт из стороннего проекта</span>
      <input id="importFileInput" type="file" accept=".srt,.vtt,.ass,.json" />
      <span class="lbl-sm" id="lblImportHint">Поддерживаются .SRT, .VTT, .ASS и Whisper .JSON</span>
    </div>
  </div>

  <!-- VIEW 2: PRESETS (.it Saer grid + live browser-style preview) -->
  <div class="view hidden" id="viewPresets">
    <div class="card preset-preview-card">
      <div class="row-between">
        <span class="lbl-sm" id="presetPreviewName">Наведите на пресет для просмотра</span>
        <button id="presetReplayBtn" class="icon-btn" type="button" style="min-height:22px;padding:1px 7px;font-size:10.5px">▶</button>
      </div>
      <div class="beta-preview" id="presetPreviewBox">
        <span class="beta-preview-text" id="presetPreviewText">Кинетика</span>
      </div>
      <div class="row-between" style="gap:6px">
        <span class="lbl-sm" id="lblAnimStyle">Стиль в AE</span>
        <select id="animStyleSel" style="width:auto;min-height:25px;padding:2px 8px;font-size:11px">
          <option value="simple" id="optStyleSimple">Простая (как в пресете)</option>
          <option value="fade" id="optStyleFade">Только плавный Fade</option>
          <option value="full" id="optStyleFull">Полная кинетика</option>
        </select>
      </div>
      <div class="field" style="gap:4px">
        <div class="row-between">
          <span class="lbl-sm" id="lblAnimSpeed">Скорость анимации</span>
          <span class="lbl-sm mono-val" id="animSpeedVal">1×</span>
        </div>
        <div class="chip-row" id="speedPresetRow">
          <button type="button" class="chip-btn speed-chip" data-speed="0.5">0.5×</button>
          <button type="button" class="chip-btn speed-chip" data-speed="0.75">0.75×</button>
          <button type="button" class="chip-btn speed-chip on" data-speed="1">1×</button>
          <button type="button" class="chip-btn speed-chip" data-speed="1.25">1.25×</button>
          <button type="button" class="chip-btn speed-chip" data-speed="1.5">1.5×</button>
          <button type="button" class="chip-btn speed-chip" data-speed="2">2×</button>
        </div>
      </div>
    </div>
    <div class="sec-bar" id="presetCats"></div>
    <div class="mods">
      <span id="modHint">Наведите — превью · Клик — ко всем</span>
      <div class="mod-keys">
        <span class="mod-k" id="kActive">Пресеты</span>
      </div>
    </div>
    <div class="grid" id="presetGrid"></div>
  </div>

  <!-- VIEW 3: LAYERS + INTERACTIVE POSITION PICKER + READABILITY STYLES -->
  <div class="view hidden" id="viewLayers">
    <div class="card pos-card">
      <div class="row-between">
        <span class="field-lbl" id="lblSubPos">Позиция субтитров</span>
        <div class="row" style="gap:4px">
          <button id="posAspectBtn" class="icon-btn" type="button" style="min-height:22px;padding:1px 6px;font-size:10px" title="Переключить формат экрана 16:9 / 9:16">16:9</button>
          <button id="grabPosAeBtn" class="icon-btn" type="button" style="min-height:22px;padding:1px 7px;font-size:10px" title="Взять координаты Position выбранного слоя в AE">Из AE</button>
        </div>
      </div>
      <div class="pos-picker-row">
        <div class="pos-stage" id="posStage" title="Кликните или перетащите точку, где будут появляться субтитры">
          <div class="pos-safe"></div>
          <div class="pos-dot" id="posDot"></div>
          <span class="pos-sample" id="posSample">Субтитры</span>
        </div>
        <div class="pos-side">
          <div class="pos-grid" id="posGrid">
            <button type="button" class="pos-cell" data-xp="18" data-yp="15" title="Сверху слева">↖</button>
            <button type="button" class="pos-cell" data-xp="50" data-yp="15" title="Сверху по центру">↑</button>
            <button type="button" class="pos-cell" data-xp="82" data-yp="15" title="Сверху справа">↗</button>
            <button type="button" class="pos-cell" data-xp="18" data-yp="50" title="Слева по центру">←</button>
            <button type="button" class="pos-cell" data-xp="50" data-yp="50" title="По центру">·</button>
            <button type="button" class="pos-cell" data-xp="82" data-yp="50" title="Справа по центру">→</button>
            <button type="button" class="pos-cell" data-xp="18" data-yp="82" title="Снизу слева">↙</button>
            <button type="button" class="pos-cell on" data-xp="50" data-yp="82" title="Снизу по центру">↓</button>
            <button type="button" class="pos-cell" data-xp="82" data-yp="82" title="Снизу справа">↘</button>
          </div>
          <div class="pos-xy">
            <label class="field"><span class="lbl-sm">X%</span><input id="posXInput" type="number" min="0" max="100" step="1" value="50" /></label>
            <label class="field"><span class="lbl-sm">Y%</span><input id="posYInput" type="number" min="0" max="100" step="1" value="82" /></label>
          </div>
        </div>
      </div>
      <div class="style-toggles">
        <label class="style-chip"><input type="checkbox" id="chkSubShadow" checked /><span id="lblSubShadow">Тень</span></label>
        <label class="style-chip"><input type="checkbox" id="chkSubStroke" /><span id="lblSubStroke">Обводка</span></label>
        <label class="style-chip"><input type="checkbox" id="chkSubBgBox" /><span id="lblSubBgBox">Плашка</span></label>
      </div>
    </div>

    <div class="card track-card" id="trackCard">
      <div class="row-between">
        <span class="field-lbl" id="lblTrackHead">Привязка к трекингу (персонажу)</span>
        <div class="row" style="gap:4px">
          <button id="refreshTrackBtn" class="icon-btn" type="button" style="min-height:22px;padding:1px 6px;font-size:10px" title="Обновить список треков из AE">↻</button>
          <button id="grabTrackAeBtn" class="icon-btn" type="button" style="min-height:22px;padding:1px 7px;font-size:10px" title="Взять выделенный Null / слой из After Effects">Из AE</button>
        </div>
      </div>
      <select id="trackTargetSel">
        <option value="">— Без привязки —</option>
      </select>
      <div class="track-row">
        <select id="trackModeSel">
          <option value="snap" id="optTrackSnap">В точку трека + сдвиг</option>
          <option value="parent" id="optTrackParent">Сохранить позицию (Parent)</option>
        </select>
        <label class="field track-off"><span class="lbl-sm" id="lblTrackOffX">X px</span><input id="trackOffX" type="number" step="5" value="0" /></label>
        <label class="field track-off"><span class="lbl-sm" id="lblTrackOffY">Y px</span><input id="trackOffY" type="number" step="5" value="-110" /></label>
      </div>
      <div class="track-meta">
        <label class="check-row" style="margin:0">
          <input type="checkbox" id="chkTrackMatch3D" checked />
          <span id="lblTrackMatch3D">3D (Camera Tracker)</span>
        </label>
        <span class="lbl-sm" id="trackHint">Mocha · Lockdown · Null</span>
      </div>
    </div>

    <div class="row-between" style="padding:0 2px">
      <span class="field-lbl" id="lblLayersHead">Текстовые слои</span>
      <span class="lbl-sm mono-val" id="layerCountLbl">0</span>
    </div>
    <div class="regroup-bar">
      <span class="lbl-sm" id="lblLayerWords">Слов в слое</span>
      <div class="chip-row" id="layerWordsRow">
        <button type="button" class="chip-btn layer-words-chip" data-words="1">1</button>
        <button type="button" class="chip-btn layer-words-chip" data-words="2">2</button>
        <button type="button" class="chip-btn layer-words-chip" data-words="3">3</button>
        <button type="button" class="chip-btn layer-words-chip on" data-words="4">4</button>
        <button type="button" class="chip-btn layer-words-chip" data-words="5">5</button>
        <button type="button" class="chip-btn layer-words-chip" data-words="6">6</button>
      </div>
    </div>
    <div class="layer-tools">
      <button id="closeGapsBtn" class="icon-btn tool-btn" type="button" title="Убрать пробелы между субтитрами (стык в стык)">Стык</button>
      <button id="shiftMinusBtn" class="icon-btn tool-btn" type="button" title="Сдвинуть все субтитры раньше на 0.1с">−0.1с</button>
      <button id="shiftPlusBtn" class="icon-btn tool-btn" type="button" title="Сдвинуть все субтитры позже на 0.1с">+0.1с</button>
      <button id="toggleCapsBtn" class="icon-btn tool-btn" type="button" title="Переключить ВЕРХНИЙ / обычный регистр">CAPS</button>
      <button id="exportSrtBtn" class="icon-btn tool-btn" type="button" title="Сохранить субтитры в файл .SRT">.SRT</button>
      <button id="clearLayersBtn" class="icon-btn tool-btn tool-danger" type="button" title="Очистить список слоёв">✕</button>
    </div>
    <div id="layerList" class="layer-list"></div>
  </div>

  <!-- VIEW 4: BETA ANIMATION INSPECTOR (ported from browser studio) -->
  <div class="view hidden" id="viewBeta">
    <!-- Branch notice + target switcher + mini preview -->
    <div class="card beta-card">
      <div class="row-between">
        <div class="row" style="gap:6px">
          <span class="beta-badge" id="betaBadge">BETA</span>
          <span class="field-lbl" id="betaTitle">Настройка анимации</span>
        </div>
        <button id="betaPlayBtn" class="icon-btn" type="button" style="min-height:24px;padding:2px 8px;font-size:11px">▶ Тест</button>
      </div>

      <div class="beta-preview" id="betaPreviewBox">
        <span class="beta-preview-text" id="betaPreviewText">Кинетика</span>
        <button type="button" class="beta-preview-hint hidden" id="betaPreviewHint"></button>
        <div class="beta-preview-bar" id="betaPreviewBar"></div>
      </div>

      <label class="field">
        <span class="lbl-sm" id="betaTargetLbl">Цель настройки</span>
        <select id="betaTargetSel">
          <option value="__all__">Все слои (текущий стиль)</option>
        </select>
      </label>

      <div class="row-between" style="gap:6px">
        <span class="lbl-sm" id="lblBetaSpeed">Скорость</span>
        <select id="betaSpeedSel" style="width:auto;min-height:25px;padding:2px 8px;font-size:11px">
          <option value="0.5">0.5× — медленно</option>
          <option value="0.75">0.75× — плавно</option>
          <option value="1" selected>1× — обычно</option>
          <option value="1.25">1.25× — бодро</option>
          <option value="1.5">1.5× — быстро</option>
          <option value="2">2× — очень быстро</option>
        </select>
      </div>

      <div class="row-3">
        <button id="betaApplyAllBtn" class="icon-btn" type="button" style="min-height:26px;font-size:11px">Ко всем</button>
        <button id="betaRandomBtn" class="icon-btn" type="button" style="min-height:26px;font-size:11px" title="Случайная плавная анимация">🎲 Рандом</button>
        <button id="betaResetBtn" class="icon-btn" type="button" style="min-height:26px;font-size:11px">Сброс</button>
      </div>
    </div>

    <!-- Per-layer geometry & timing (only when specific layer is picked) -->
    <div class="card hidden" id="betaLayerCard">
      <span class="field-lbl" id="betaLayerHead">Выбранный слой</span>
      <input id="bLayerText" type="text" placeholder="Текст слоя..." />
      <div class="row-2">
        <label class="field">
          <span class="lbl-sm">In Point (с)</span>
          <input id="bLayerIn" type="number" step="0.05" min="0" />
        </label>
        <label class="field">
          <span class="lbl-sm">Out Point (с)</span>
          <input id="bLayerOut" type="number" step="0.05" min="0.1" />
        </label>
      </div>
      <div class="row-3">
        <label class="field">
          <span class="lbl-sm">Поз. X %</span>
          <input id="bLayerPosX" type="number" step="1" />
        </label>
        <label class="field">
          <span class="lbl-sm">Поз. Y %</span>
          <input id="bLayerPosY" type="number" step="1" />
        </label>
        <label class="field">
          <span class="lbl-sm">Кегль px</span>
          <input id="bLayerSize" type="number" min="16" max="400" step="2" />
        </label>
      </div>
    </div>

    <!-- Entry / Exit timing & Sliders -->
    <div class="card">
      <span class="field-lbl" id="betaAnimHead">Параметры анимации входа</span>
      <div class="row-2">
        <label class="field">
          <span class="lbl-sm" id="bLblInDur">Вход (с)</span>
          <input id="bInDur" type="number" step="0.05" min="0.05" max="4" />
        </label>
        <label class="field">
          <span class="lbl-sm" id="bLblOutDur">Выход (с)</span>
          <input id="bOutDur" type="number" step="0.05" min="0" max="4" />
        </label>
      </div>
      <label class="field">
        <span class="lbl-sm" id="bLblOutMode">Поведение выхода</span>
        <select id="bOutMode">
          <option value="mirror">Зеркальный откат</option>
          <option value="slideUp">Уход вверх</option>
          <option value="fade">Плавное затухание</option>
          <option value="none">Без анимации выхода</option>
        </select>
      </label>

      <div class="b-slider">
        <div class="row-between"><span class="lbl-sm" id="bLblFromX">Смещение X</span><span class="mono-val" id="bValFromX">0px</span></div>
        <input id="bFromX" type="range" min="-300" max="300" step="2" value="0" />
      </div>
      <div class="b-slider">
        <div class="row-between"><span class="lbl-sm" id="bLblFromY">Смещение Y</span><span class="mono-val" id="bValFromY">60px</span></div>
        <input id="bFromY" type="range" min="-250" max="250" step="2" value="60" />
      </div>
      <div class="b-slider">
        <div class="row-between"><span class="lbl-sm" id="bLblFromScale">Масштаб старта</span><span class="mono-val" id="bValFromScale">100%</span></div>
        <input id="bFromScale" type="range" min="10" max="220" step="2" value="100" />
      </div>
      <div class="b-slider">
        <div class="row-between"><span class="lbl-sm" id="bLblFromRot">Поворот Z</span><span class="mono-val" id="bValFromRot">0°</span></div>
        <input id="bFromRot" type="range" min="-90" max="90" step="1" value="0" />
      </div>
      <div class="b-slider">
        <div class="row-between"><span class="lbl-sm" id="bLblFromRotX">3D поворот X</span><span class="mono-val" id="bValFromRotX">0°</span></div>
        <input id="bFromRotX" type="range" min="-120" max="120" step="2" value="0" />
      </div>
      <div class="b-slider">
        <div class="row-between"><span class="lbl-sm" id="bLblFromOp">Непрозрачность</span><span class="mono-val" id="bValFromOp">0%</span></div>
        <input id="bFromOp" type="range" min="0" max="100" step="5" value="0" />
      </div>
      <div class="b-slider">
        <div class="row-between"><span class="lbl-sm" id="bLblFromTrack">Трекинг</span><span class="mono-val" id="bValFromTrack">0.00em</span></div>
        <input id="bFromTrack" type="range" min="-0.2" max="0.6" step="0.02" value="0" />
      </div>
      <div class="b-slider">
        <div class="row-between"><span class="lbl-sm" id="bLblFromBlur">Размытие</span><span class="mono-val" id="bValFromBlur">0px</span></div>
        <input id="bFromBlur" type="range" min="0" max="32" step="1" value="0" />
      </div>
      <div class="b-slider">
        <div class="row-between"><span class="lbl-sm" id="bLblFromSkew">Наклон (Skew)</span><span class="mono-val" id="bValFromSkew">0°</span></div>
        <input id="bFromSkew" type="range" min="-45" max="45" step="1" value="0" />
      </div>

      <div class="set-group">
        <label class="chk-row"><span id="bLblMask">Маска снизу</span><input type="checkbox" id="bMaskReveal" /></label>
        <label class="chk-row"><span id="bLbl3D">3D слой в AE</span><input type="checkbox" id="bIs3D" /></label>
        <label class="chk-row"><span id="bLblMBlur">Motion Blur</span><input type="checkbox" id="bMotionBlur" /></label>
        <label class="chk-row"><span id="bLblOver">Overshoot (пружина)</span><input type="checkbox" id="bUseOver" /></label>
      </div>
      <div class="b-slider hidden" id="bOverAmtWrap">
        <div class="row-between"><span class="lbl-sm" id="bLblOverAmt">Сила отскока</span><span class="mono-val" id="bValOverAmt">20%</span></div>
        <input id="bOverAmt" type="range" min="0.05" max="0.6" step="0.02" value="0.2" />
      </div>
    </div>

    <!-- Interactive Cubic-Bezier Speed Graph (ported from BezierEditor.tsx) -->
    <div class="card">
      <div class="row-between">
        <span class="field-lbl" id="bBezierHead">Кривая скорости</span>
        <span class="mono-val lbl-sm" id="bEaseReadout">Out 16% · In 70%</span>
      </div>
      <div class="bezier-box">
        <svg id="bezierSvg" viewBox="0 0 200 128" class="bezier-svg">
          <rect x="18" y="26" width="164" height="84" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="1" />
          <line x1="18" y1="68" x2="182" y2="68" stroke="rgba(255,255,255,0.06)" stroke-dasharray="3 3" />
          <line x1="100" y1="26" x2="100" y2="110" stroke="rgba(255,255,255,0.06)" stroke-dasharray="3 3" />
          <line x1="18" y1="110" x2="182" y2="26" stroke="rgba(255,255,255,0.1)" stroke-width="1" stroke-dasharray="2 3" />
          <line id="bzStem1" x1="18" y1="110" x2="44" y2="26" stroke="#1473e6" stroke-width="1.3" opacity="0.85" />
          <line id="bzStem2" x1="182" y1="26" x2="67" y2="26" stroke="#f59e0b" stroke-width="1.3" opacity="0.85" />
          <path id="bzCurve" d="M 18 110 C 44 26, 67 26, 182 26" fill="none" stroke="#ececee" stroke-width="2.2" stroke-linecap="round" />
          <circle cx="18" cy="110" r="3" fill="#a2a3a8" />
          <circle cx="182" cy="26" r="3" fill="#a2a3a8" />
          <circle id="bzHandle1" cx="44" cy="26" r="7" fill="#232427" stroke="#1473e6" stroke-width="2" class="bz-handle" />
          <circle id="bzHandle2" cx="67" cy="26" r="7" fill="#232427" stroke="#f59e0b" stroke-width="2" class="bz-handle" />
        </svg>
        <div class="mono-val lbl-sm" id="bBezierCss" style="margin-top:4px">cubic-bezier(0.16, 1, 0.3, 1)</div>
      </div>
      <div class="row-4" id="bzQuickRow">
        <button type="button" class="bz-quick" data-bz="0.16,1,0.3,1">Smooth</button>
        <button type="button" class="bz-quick" data-bz="0.12,0.98,0.2,1">Snappy</button>
        <button type="button" class="bz-quick" data-bz="0.42,0,0.22,1">Balanced</button>
        <button type="button" class="bz-quick" data-bz="0.22,1.35,0.36,1">Overshoot</button>
      </div>
    </div>

    <!-- Save custom preset -->
    <div class="card">
      <span class="field-lbl" id="bSaveHead">Сохранить как пресет</span>
      <div class="row">
        <input id="bNewPresetName" type="text" placeholder="Название пресета..." />
        <button id="bSavePresetBtn" class="icon-btn primary" type="button" style="min-height:30px">Сохранить</button>
      </div>
    </div>
  </div>

  <!-- Footer -->
  <button id="buildBtn" class="icon-btn primary" type="button" style="min-height:34px;flex-shrink:0">Создать слои в After Effects</button>
  <div class="footer">
    <span id="msg">Готово</span>
    <span id="cnt">0</span>
  </div>
</div>

<div class="err-toast" id="errToast"></div>

<script src="./js/CSInterface.js"></script>
<script src="./js/main.js"></script>
</body>
</html>`;
}

export function generateCepStyleCss(): string {
  return `/* SSUB — CEP Panel Styles */
:root {
  color-scheme: dark;
  --bg: #1b1c1e;
  --header-bg: #232427;
  --surface: #2c2d31;
  --surface-hover: #3a3b40;
  --input-bg: #131416;
  --opt-bg: #232427;
  --opt-fg: #ececee;
  --sub-bg: #1b1c1e;
  --border: rgba(255,255,255,0.08);
  --text: #ececee;
  --muted: #a2a3a8;
  --accent: #1473e6;
  --accent-hover: #2680eb;
  --slider-track: rgba(255,255,255,0.12);
  --veil: rgba(140,140,140,0.14);
  --soft: rgba(38,128,235,0.2);
  --pop: 0 12px 32px rgba(0,0,0,0.45);
}

* { box-sizing: border-box; margin: 0; padding: 0; }
html, body {
  height: 100%;
  background: var(--bg);
  color: var(--text);
  font: 12px/1.4 "Segoe UI", Tahoma, sans-serif;
  user-select: none;
  overflow: hidden;
  -webkit-font-smoothing: antialiased;
}

.app { display: flex; flex-direction: column; height: 100%; padding: 8px; gap: 8px; }
button { font-family: inherit; }
button:disabled { opacity: 0.5; cursor: not-allowed; }
button:focus-visible, input[type="checkbox"]:focus-visible { outline: 2px solid var(--accent-hover); outline-offset: 1px; }

.header { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; flex-shrink: 0; }
.profile-btn {
  flex: 1;
  min-width: 0;
  height: 30px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  background: var(--surface);
  border: 0;
  border-radius: 8px;
  padding: 0 10px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text);
}
.prof-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.prof-ver { font-family: Consolas, monospace; font-size: 11px; color: var(--muted); flex-shrink: 0; }

.nav-pills {
  order: 5;
  flex: 1 0 100%;
  display: flex;
  gap: 2px;
  background: var(--input-bg);
  border-radius: 8px;
  padding: 3px;
}
.nav-pill {
  flex: 1;
  background: transparent;
  border: 0;
  color: var(--muted);
  border-radius: 6px;
  padding: 4px 8px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: color .14s, background .14s;
}
.nav-pill:hover { color: var(--text); }
.nav-pill.on { background: var(--surface-hover); color: var(--text); box-shadow: 0 1px 2px rgba(0,0,0,0.22); }

.icon-btn {
  min-height: 28px;
  background: var(--surface);
  border: 1px solid transparent;
  color: var(--text);
  border-radius: 7px;
  padding: 4px 10px;
  cursor: pointer;
  font-weight: 600;
  font-size: 12px;
  white-space: nowrap;
  flex-shrink: 0;
  transition: background .14s, transform .12s;
}
.icon-btn:hover:not(:disabled) { background: var(--surface-hover); }
.icon-btn:active:not(:disabled) { transform: scale(0.97); }
.icon-btn.primary { background: var(--accent); color: #fff; }
.icon-btn.primary:hover:not(:disabled) { background: var(--accent-hover); }
.icon-btn.on { background: var(--soft); border-color: var(--accent-hover); color: var(--text); }
#settingsBtn { width: 30px; height: 30px; padding: 0; display: flex; align-items: center; justify-content: center; border-radius: 8px; }
#settingsBtn svg { width: 16px; height: 16px; display: block; }

input, select, textarea {
  background: var(--input-bg);
  border: 1px solid var(--border);
  border-radius: 7px;
  color: var(--text);
  padding: 5px 9px;
  min-height: 30px;
  font: inherit;
  width: 100%;
  outline: none;
  transition: border-color .14s, box-shadow .14s;
}
input:hover, select:hover, textarea:hover { border-color: var(--veil); }
input:focus, select:focus, textarea:focus { border-color: var(--accent-hover); box-shadow: 0 0 0 2px var(--soft); }
select { color-scheme: dark; }
select option, select optgroup { background-color: var(--opt-bg, #232427); color: var(--opt-fg, #ececee); padding: 4px 8px; }
select option:checked { background-color: #1473e6; color: #ffffff; }
input::placeholder { color: var(--muted); }
input[type="file"] { padding: 4px 6px; font-size: 11px; }
.layer-tools { display: flex; gap: 4px; flex-shrink: 0; }
.tool-btn { flex: 1; min-height: 24px; padding: 2px 6px; font-size: 10.5px; font-weight: 600; }
.tool-danger:hover:not(:disabled) { background: rgba(236,93,107,0.22); color: #fda4af; }

input[type="range"] { -webkit-appearance: none; appearance: none; width: 100%; height: 18px; min-height: 0; padding: 0; border: 0; background: transparent; cursor: pointer; box-shadow: none; }
input[type="range"]::-webkit-slider-runnable-track { height: 4px; border-radius: 999px; background: var(--slider-track); }
input[type="range"]::-webkit-slider-thumb { -webkit-appearance: none; appearance: none; width: 13px; height: 13px; border-radius: 50%; background: var(--accent-hover); border: 2px solid var(--bg); box-shadow: 0 0 0 1px rgba(255,255,255,0.22), 0 2px 5px rgba(0,0,0,0.4); margin-top: -4.5px; }

.settings-bar {
  background: var(--header-bg);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 9px;
  flex-shrink: 0;
  box-shadow: var(--pop);
}
.set-group { border-top: 1px solid var(--border); padding-top: 7px; display: flex; flex-direction: column; gap: 5px; }
.row-between.set-group { flex-direction: row; }
.size-row { display: flex; align-items: center; gap: 6px; }
.size-step { width: 28px; min-height: 24px; padding: 0; display: grid; place-items: center; font-size: 13px; }
.mono-val { font-family: Consolas, monospace; font-size: 11px; }

.chk-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 22px; font-size: 12px; color: var(--text); cursor: pointer; }
.chk-row input[type="checkbox"] {
  -webkit-appearance: none;
  appearance: none;
  position: relative;
  flex: none;
  width: 30px;
  height: 18px;
  min-height: 0;
  border: 0;
  border-radius: 9px;
  padding: 0;
  background: var(--slider-track);
  cursor: pointer;
  transition: background .14s;
}
.chk-row input[type="checkbox"]::before {
  content: "";
  position: absolute;
  top: 3px;
  left: 3px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 2px rgba(0,0,0,0.35);
  transition: transform .14s;
}
.chk-row input[type="checkbox"]:checked { background: var(--accent); }
.chk-row input[type="checkbox"]:checked::before { transform: translateX(12px); }

.view { flex: 1; overflow-y: auto; min-height: 0; display: flex; flex-direction: column; gap: 8px; scrollbar-width: thin; }
.view::-webkit-scrollbar, .grid::-webkit-scrollbar, .layer-list::-webkit-scrollbar { width: 6px; }
.view::-webkit-scrollbar-thumb, .grid::-webkit-scrollbar-thumb, .layer-list::-webkit-scrollbar-thumb { background: rgba(140,140,140,0.38); border-radius: 6px; }

.card { background: var(--header-bg); border: 1px solid var(--border); border-radius: 10px; padding: 10px; display: flex; flex-direction: column; gap: 7px; }
.engine-card.ready { border-color: rgba(74,222,128,0.28); }
.engine-card.missing { border-color: rgba(245,158,11,0.38); }
.prog-row { display: flex; align-items: center; gap: 6px; width: 100%; }
.prog-track { flex: 1; height: 5px; border-radius: 999px; background: var(--input-bg); overflow: hidden; }
.prog-bar { height: 100%; width: 0%; background: var(--accent-hover); border-radius: 999px; transition: width .2s ease; }
.cancel-btn { min-height: 22px; padding: 1px 6px; font-size: 10px; flex-shrink: 0; }
.cancel-btn:hover:not(:disabled) { background: rgba(236,93,107,0.25); color: #fda4af; }
.prog-detail { font-family: Consolas, monospace; font-size: 10.5px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.row { display: flex; gap: 6px; align-items: center; }
.row-between { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
.row-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.row-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
.field { display: flex; flex-direction: column; gap: 4px; }
.field-lbl { font-size: 12px; font-weight: 600; color: var(--text); }
.lbl-sm { font-size: 11px; color: var(--muted); }

.mods { display: flex; align-items: center; justify-content: space-between; font-size: 11px; color: var(--muted); padding: 0 2px; flex-shrink: 0; }
.mod-k { padding: 1px 7px; border-radius: 5px; background: var(--surface); color: var(--text); font-size: 11px; }

.sec-bar { display: flex; align-items: center; gap: 3px; overflow-x: auto; flex-shrink: 0; }
.sec-tab {
  background: transparent;
  border: 0;
  color: var(--muted);
  border-radius: 7px;
  padding: 4px 9px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}
.sec-tab:hover { color: var(--text); background: var(--surface); }
.sec-tab.on { background: var(--surface-hover); color: var(--text); }

.grid {
  flex: 1;
  overflow-y: auto;
  min-height: 0;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(var(--btn-w, 124px), 1fr));
  gap: 6px;
  align-content: start;
  padding: 1px;
}
.preset-preview-card { padding: 8px; gap: 6px; flex-shrink: 0; }
.it {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 6px;
  min-height: var(--btn-h, 54px);
  background: var(--surface);
  border: 1px solid transparent;
  border-radius: 9px;
  padding: 7px 8px;
  color: var(--text);
  cursor: pointer;
  text-align: left;
  min-width: 0;
  transition: border-color .14s, background .14s, box-shadow .14s, transform .12s;
}
.it:hover { border-color: var(--veil); box-shadow: inset 0 0 0 100px var(--veil); }
.it:active { transform: scale(0.97); }
.it.on { background: var(--soft); border-color: var(--accent-hover); }
.it-top { display: flex; align-items: center; gap: 7px; min-width: 0; }
.it-bot { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.it-curve-wrap { display: flex; align-items: center; gap: 5px; min-width: 0; }
.it-curve { width: 28px; height: 18px; border-radius: 4px; background: var(--input-bg); padding: 1px; flex: none; display: block; }
.it-check { color: #4b9cf5; font-size: 11px; font-weight: 700; flex: none; }
.it .ico {
  width: var(--btn-ico, 22px);
  height: var(--btn-ico, 22px);
  border-radius: 6px;
  display: grid;
  place-items: center;
  flex: none;
  font-weight: 700;
  font-size: 11px;
}
.it .lbl { flex: 1; min-width: 0; font-size: var(--btn-font, 11.5px); font-weight: 600; line-height: 1.2; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.it .sub { display: block; font-size: 10px; color: var(--muted); font-family: Consolas, monospace; }

.ae-layer-list {
  display: flex;
  flex-direction: column;
  gap: 3px;
  max-height: 118px;
  overflow-y: auto;
  background: var(--input-bg);
  border: 1px solid var(--border);
  border-radius: 7px;
  padding: 4px;
  scrollbar-width: thin;
}
.ae-layer-list::-webkit-scrollbar { width: 5px; }
.ae-layer-list::-webkit-scrollbar-thumb { background: rgba(140,140,140,0.38); border-radius: 6px; }
.ae-layer-empty { font-size: 11px; color: var(--muted); text-align: center; padding: 8px 4px; }
.ae-layer-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px;
  border-radius: 6px;
  cursor: pointer;
  background: transparent;
  transition: background .12s;
  min-width: 0;
}
.ae-layer-row:hover { background: var(--surface); }
.ae-layer-row.on { background: var(--soft); }
.ae-layer-row.no-file { opacity: 0.45; cursor: not-allowed; }
.ae-layer-row input[type="checkbox"] {
  width: 14px;
  height: 14px;
  min-height: 0;
  padding: 0;
  margin: 0;
  accent-color: var(--accent);
  cursor: pointer;
  flex: none;
}
.ae-layer-name {
  flex: 1;
  min-width: 0;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ae-layer-time {
  font-family: Consolas, monospace;
  font-size: 10px;
  color: var(--muted);
  flex-shrink: 0;
}

.layer-list { display: flex; flex-direction: column; gap: 5px; flex: 1; overflow-y: auto; }
.layer-item {
  display: grid;
  grid-template-columns: 1fr 50px 50px 26px;
  gap: 5px;
  align-items: center;
  background: var(--header-bg);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 5px 6px;
}
.layer-item input { min-height: 26px; padding: 2px 4px; font-size: 10.5px; font-family: Consolas, monospace; }
.layer-item-text { font-weight: 600; font-size: 11.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.layer-edit-btn {
  width: 26px;
  height: 26px;
  border-radius: 6px;
  border: 1px solid transparent;
  background: var(--surface);
  color: var(--muted);
  cursor: pointer;
  display: grid;
  place-items: center;
  font-size: 12px;
  padding: 0;
}
.layer-edit-btn:hover { background: var(--surface-hover); color: var(--text); }

/* Beta Animation Inspector */
.nav-pill-beta.on { color: #fbbf24; box-shadow: inset 0 0 0 1px rgba(245,158,11,0.35); }
.beta-card { border-color: rgba(245,158,11,0.28); }
.beta-badge {
  font-family: Consolas, monospace;
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.04em;
  color: #fbbf24;
  background: rgba(245,158,11,0.16);
  border: 1px solid rgba(245,158,11,0.35);
  border-radius: 5px;
  padding: 1px 5px;
}
.beta-preview {
  position: relative;
  height: 68px;
  border-radius: 8px;
  background: var(--input-bg);
  border: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  perspective: 420px;
  -webkit-perspective: 420px;
}
.beta-preview-text {
  display: inline-block;
  font-size: 20px;
  font-weight: 700;
  color: var(--text);
  white-space: nowrap;
  will-change: transform, opacity, filter;
  transform-origin: center center;
  -webkit-transform-origin: center center;
  -webkit-font-smoothing: antialiased;
}
.beta-preview-bar {
  position: absolute;
  left: 0;
  bottom: 0;
  height: 2px;
  width: 0%;
  background: var(--accent);
  opacity: 0.85;
  pointer-events: none;
}
.beta-preview-hint {
  position: absolute;
  top: 4px;
  right: 5px;
  border: 1px solid rgba(245,158,11,0.45);
  background: rgba(245,158,11,0.14);
  color: #fbbf24;
  border-radius: 4px;
  font-size: 9px;
  font-weight: 600;
  padding: 1px 5px;
  cursor: pointer;
}
.beta-preview-hint:hover { background: rgba(245,158,11,0.25); }
.track-card { gap: 7px; }
.track-row { display: grid; grid-template-columns: 1fr 56px 56px; gap: 5px; align-items: end; }
.track-off input { min-height: 26px; padding: 2px 4px; font-size: 11px; text-align: center; }
.track-meta { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.chip-row { display: grid; grid-template-columns: repeat(6, 1fr); gap: 4px; }
.chip-btn {
  min-height: 24px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--input-bg);
  color: var(--muted);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  padding: 0 2px;
  transition: background .12s, color .12s, border-color .12s;
}
.chip-btn:hover { color: var(--text); border-color: var(--border-hi); }
.chip-btn.on { background: var(--accent); border-color: var(--accent); color: #fff; }
.regroup-bar { display: grid; grid-template-columns: auto 1fr; align-items: center; gap: 8px; padding: 0 2px; }
.pos-card { gap: 8px; }
.pos-picker-row { display: flex; gap: 8px; align-items: stretch; }
.pos-stage {
  position: relative;
  flex: 1;
  aspect-ratio: 16 / 9;
  min-height: 76px;
  max-height: 112px;
  border-radius: 7px;
  background: var(--input-bg);
  border: 1px solid var(--border);
  overflow: hidden;
  cursor: crosshair;
  user-select: none;
}
.pos-stage.vertical {
  flex: 0 0 68px;
  aspect-ratio: 9 / 16;
  height: 112px;
}
.pos-safe {
  position: absolute;
  inset: 10%;
  border: 1px dashed rgba(255,255,255,0.12);
  pointer-events: none;
  border-radius: 3px;
}
.pos-dot {
  position: absolute;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--accent);
  border: 2px solid #fff;
  transform: translate(-50%, -50%);
  box-shadow: 0 0 0 3px rgba(20,115,230,0.3);
  pointer-events: none;
}
.pos-sample {
  position: absolute;
  transform: translate(-50%, -50%);
  font-size: 9px;
  font-weight: 700;
  color: rgba(255,255,255,0.92);
  white-space: nowrap;
  pointer-events: none;
  padding: 1px 4px;
  border-radius: 3px;
  text-shadow: 0 1px 3px rgba(0,0,0,0.85);
}
.pos-side { display: flex; flex-direction: column; gap: 5px; width: 96px; flex-shrink: 0; }
.pos-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 3px; }
.pos-cell {
  min-height: 22px;
  border-radius: 5px;
  border: 1px solid var(--border);
  background: var(--input-bg);
  color: var(--muted);
  font-size: 11px;
  cursor: pointer;
  padding: 0;
}
.pos-cell:hover { color: var(--text); border-color: var(--border-hi); }
.pos-cell.on { background: var(--accent); border-color: var(--accent); color: #fff; }
.pos-xy { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; }
.pos-xy input { min-height: 24px; padding: 2px 4px; font-size: 11px; text-align: center; }
.style-toggles { display: grid; grid-template-columns: repeat(3, 1fr); gap: 5px; }
.style-chip {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 25px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--input-bg);
  font-size: 11px;
  color: var(--muted);
  cursor: pointer;
  user-select: none;
}
.style-chip input { margin: 0; width: 12px; height: 12px; accent-color: var(--accent); }
.style-chip:hover { border-color: var(--border-hi); color: var(--text); }
.b-slider { display: flex; flex-direction: column; gap: 2px; }
.bezier-box {
  background: var(--input-bg);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 6px;
}
.bezier-svg { width: 100%; height: 126px; display: block; touch-action: none; }
.bz-handle { cursor: grab; }
.bz-handle:active { cursor: grabbing; }
.row-4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 4px; }
.bz-quick {
  background: var(--surface);
  border: 1px solid transparent;
  color: var(--muted);
  border-radius: 6px;
  padding: 4px 2px;
  font-size: 10px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background .12s, color .12s, border-color .12s;
}
.bz-quick:hover { color: var(--text); background: var(--surface-hover); }
.bz-quick.on { background: var(--soft); border-color: var(--accent-hover); color: var(--text); }

.footer { display: flex; align-items: center; justify-content: space-between; font-size: 11px; color: var(--muted); padding: 0 2px; gap: 8px; flex-shrink: 0; }
#msg { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#cnt { flex-shrink: 0; font-family: Consolas, monospace; }

.err-toast {
  position: fixed;
  left: 8px;
  right: 8px;
  bottom: 8px;
  z-index: 95;
  background: #3b2611;
  border: 1px solid rgba(245,158,11,0.45);
  color: #fde68a;
  border-radius: 9px;
  padding: 8px 10px;
  font-size: 11.5px;
  display: none;
  word-break: break-word;
  cursor: pointer;
  box-shadow: var(--pop);
}
.hidden { display: none !important; }
`;
}

export function generateCepMainJs(): string {
  return `(function () {
  var cs = new CSInterface();
  var SSUB_HOST_VER = ${PLUGIN_HOST_VERSION};
  var PREF_KEY = "ssub_prefs_v4";
  var WIN_PY_ZIP_URL = "https://www.python.org/ftp/python/3.11.9/python-3.11.9-embed-amd64.zip";
  var GET_PIP_URL = "https://bootstrap.pypa.io/get-pip.py";

  var CUSTOM_PRESETS_KEY = "ssub_custom_presets_v1";
  var LEGACY_CUSTOM_PRESETS_KEY = "kinetictype_custom_presets_v1";
  var state = {
    lang: "ru",
    themeMode: "auto",
    btnScale: 100,
    createComp: false,
    closeGaps: true,
    autoArrange: "bottom",
    posXPct: 50,
    posYPct: 82,
    posVertical: false,
    animStyle: "simple",
    animSpeed: 1,
    wordsPerLayer: 4,
    baseWords: [],
    subShadow: true,
    subStroke: false,
    subBgBox: false,
    project: null,
    presets: [],
    customPresets: [],
    activePresetId: "",
    activeCat: "all",
    layers: [],
    aeLayers: [],
    selectedAeIndices: {},
    layerMeta: { startTime: 0, stretch: 100, inPoint: 0, outPoint: 0 },
    engineBusy: false,
    transcribeBusy: false,
    jobCancelled: false,
    activeChild: null,
    engineReady: false,
    modelCached: false,
    pythonExe: "",
    betaTarget: "__all__",
    betaPreviewRaf: 0,
    betaPreviewTimer: 0,
    betaPreviewDebounce: 0,
    presetPreviewRaf: 0,
    presetPreviewTimer: 0,
    lastPreviewPresetId: "",
    trackTargets: [],
    trackLayerIndex: 0,
    trackLayerName: "",
    trackMode: "snap",
    trackOffX: 0,
    trackOffY: -110,
    trackMatch3D: true
  };

  var CAT_COLORS = {
    editorial: { bg: "rgba(38,128,235,0.22)", fg: "#60a5fa", glyph: "Aa" },
    kinetic: { bg: "rgba(56,189,248,0.2)", fg: "#38bdf8", glyph: "K" },
    scale: { bg: "rgba(167,139,250,0.22)", fg: "#c4b5fd", glyph: "S" },
    slide: { bg: "rgba(74,222,128,0.18)", fg: "#4ade80", glyph: "→" },
    type: { bg: "rgba(245,158,11,0.18)", fg: "#fbbf24", glyph: "T" }
  };

  function el(id) {
    return document.getElementById(id);
  }

  function t(ru, en) {
    return state.lang === "en" ? en : ru;
  }

  function setStatus(msg) {
    el("msg").textContent = msg;
  }

  var toastTimer = null;
  function showToast(text) {
    var box = el("errToast");
    box.textContent = text;
    box.style.display = "block";
    box.onclick = function () { box.style.display = "none"; };
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      box.style.display = "none";
    }, 5200);
  }

  function setProgress(pct, detail, show) {
    var wrap = el("progWrap");
    var bar = el("progBar");
    var det = el("progDetail");
    if (!show) {
      wrap.classList.add("hidden");
      det.classList.add("hidden");
      return;
    }
    wrap.classList.remove("hidden");
    det.classList.remove("hidden");
    if (typeof pct === "number") {
      bar.style.width = Math.max(0, Math.min(100, Math.round(pct))) + "%";
    }
    if (detail !== undefined) {
      det.textContent = String(detail);
    }
  }

  function setEngineUi(mode, statusText, btnText, btnPrimary) {
    var card = el("engineCard");
    card.classList.toggle("ready", mode === "ready");
    card.classList.toggle("missing", mode === "missing");
    el("engineStatusText").textContent = statusText;
    var btn = el("installEngineBtn");
    btn.textContent = btnText;
    btn.classList.toggle("primary", !!btnPrimary);
  }

  function savePrefs() {
    try {
      localStorage.setItem(PREF_KEY, JSON.stringify({
        lang: state.lang,
        themeMode: state.themeMode,
        btnScale: state.btnScale,
        createComp: state.createComp,
        closeGaps: state.closeGaps,
        autoArrange: state.autoArrange,
        posXPct: state.posXPct,
        posYPct: state.posYPct,
        posVertical: state.posVertical,
        animStyle: state.animStyle,
        animSpeed: state.animSpeed,
        wordsPerLayer: state.wordsPerLayer,
        subShadow: state.subShadow,
        subStroke: state.subStroke,
        subBgBox: state.subBgBox,
        trackMode: state.trackMode,
        trackOffX: state.trackOffX,
        trackOffY: state.trackOffY,
        trackMatch3D: state.trackMatch3D,
        activePresetId: state.activePresetId
      }));
    } catch (e) {}
  }

  function loadPrefs() {
    try {
      var raw = localStorage.getItem(PREF_KEY);
      if (!raw) return;
      var p = JSON.parse(raw);
      if (p.lang === "en" || p.lang === "ru") state.lang = p.lang;
      if (p.themeMode === "dark" || p.themeMode === "auto") state.themeMode = p.themeMode;
      if (typeof p.btnScale === "number") state.btnScale = Math.max(60, Math.min(200, p.btnScale));
      if (typeof p.createComp === "boolean") state.createComp = p.createComp;
      if (typeof p.closeGaps === "boolean") state.closeGaps = p.closeGaps;
      if (p.autoArrange === "center" || p.autoArrange === "bottom" || p.autoArrange === "stack" || p.autoArrange === "row" || p.autoArrange === "custom") state.autoArrange = p.autoArrange;
      if (typeof p.posXPct === "number") state.posXPct = Math.max(0, Math.min(100, p.posXPct));
      if (typeof p.posYPct === "number") state.posYPct = Math.max(0, Math.min(100, p.posYPct));
      if (typeof p.posVertical === "boolean") state.posVertical = p.posVertical;
      if (p.animStyle === "simple" || p.animStyle === "fade" || p.animStyle === "full") state.animStyle = p.animStyle;
      if (typeof p.animSpeed === "number" && isFinite(p.animSpeed) && p.animSpeed > 0) state.animSpeed = Math.max(0.25, Math.min(4, p.animSpeed));
      if (typeof p.wordsPerLayer === "number" && isFinite(p.wordsPerLayer)) state.wordsPerLayer = Math.max(1, Math.min(12, Math.round(p.wordsPerLayer)));
      if (typeof p.subShadow === "boolean") state.subShadow = p.subShadow;
      if (typeof p.subStroke === "boolean") state.subStroke = p.subStroke;
      if (typeof p.subBgBox === "boolean") state.subBgBox = p.subBgBox;
      if (p.trackMode === "snap" || p.trackMode === "parent") state.trackMode = p.trackMode;
      if (typeof p.trackOffX === "number" && isFinite(p.trackOffX)) state.trackOffX = p.trackOffX;
      if (typeof p.trackOffY === "number" && isFinite(p.trackOffY)) state.trackOffY = p.trackOffY;
      if (typeof p.trackMatch3D === "boolean") state.trackMatch3D = p.trackMatch3D;
      if (typeof p.activePresetId === "string" && p.activePresetId) state.activePresetId = p.activePresetId;
    } catch (e) {}
  }

  function syncPosUi() {
    var x = Math.max(0, Math.min(100, Number(state.posXPct) || 0));
    var y = Math.max(0, Math.min(100, Number(state.posYPct) || 0));
    state.posXPct = x;
    state.posYPct = y;
    var dot = el("posDot");
    var sample = el("posSample");
    var stage = el("posStage");
    if (stage) stage.classList.toggle("vertical", !!state.posVertical);
    if (el("posAspectBtn")) el("posAspectBtn").textContent = state.posVertical ? "9:16" : "16:9";
    if (dot) { dot.style.left = x + "%"; dot.style.top = y + "%"; }
    if (sample) {
      sample.style.left = x + "%";
      sample.style.top = Math.max(8, y - 10) + "%";
      sample.style.background = state.subBgBox ? "rgba(10,10,14,0.75)" : "transparent";
      sample.style.textShadow = state.subShadow ? "0 1px 3px rgba(0,0,0,0.9)" : "none";
      sample.style.webkitTextStroke = state.subStroke ? "0.6px #000" : "0";
    }
    if (el("posXInput")) el("posXInput").value = String(Math.round(x));
    if (el("posYInput")) el("posYInput").value = String(Math.round(y));
    document.querySelectorAll(".pos-cell").forEach(function (btn) {
      var bx = Number(btn.getAttribute("data-xp"));
      var by = Number(btn.getAttribute("data-yp"));
      btn.classList.toggle("on", Math.abs(bx - x) < 3 && Math.abs(by - y) < 3);
    });
    if (el("chkSubShadow")) el("chkSubShadow").checked = !!state.subShadow;
    if (el("chkSubStroke")) el("chkSubStroke").checked = !!state.subStroke;
    if (el("chkSubBgBox")) el("chkSubBgBox").checked = !!state.subBgBox;
    if (el("animStyleSel")) el("animStyleSel").value = state.animStyle;
  }

  function applyBtnSize() {
    var s = state.btnScale / 100;
    var root = document.documentElement.style;
    root.setProperty("--btn-w", Math.round(124 * s) + "px");
    root.setProperty("--btn-h", Math.round(38 * s) + "px");
    root.setProperty("--btn-font", (11.5 * Math.max(0.85, Math.min(1.25, s))).toFixed(1) + "px");
    root.setProperty("--btn-ico", Math.round(22 * Math.max(0.82, Math.min(1.3, s))) + "px");
    el("setScaleVal").textContent = state.btnScale + "%";
    el("setScaleRange").value = String(state.btnScale);
  }

  function applyLang() {
    el("navAutoPill").textContent = t("Авто", "Auto");
    el("navPresetsPill").textContent = t("Пресеты", "Presets");
    el("navLayersPill").textContent = t("Слои", "Layers");
    el("navBetaPill").textContent = t("Тест", "Beta");
    el("langRuBtn").classList.toggle("on", state.lang === "ru");
    el("langEnBtn").classList.toggle("on", state.lang === "en");
    el("closeSettingsBtn").textContent = t("Готово", "Done");
    el("setScaleLbl").textContent = t("Размер кнопок", "Button size");
    el("lblCreateComp").textContent = t("Создавать новую композицию", "Create new composition");
    el("lblCloseGaps").textContent = t("Без пробелов между субтитрами", "Close gaps between subtitles");
    el("lblPosMode").textContent = t("Позиция", "Position");
    el("optPosCenter").textContent = t("В одном месте (центр)", "Same spot (center)");
    el("optPosBottom").textContent = t("В одном месте (внизу)", "Same spot (bottom)");
    el("optPosStack").textContent = t("Стопкой", "Stacked");
    el("optPosRow").textContent = t("В строку", "Row");
    el("lblTheme").textContent = t("Цвет панели", "Panel theme");
    el("optThemeAuto").textContent = t("Авто (из AE)", "Auto (from AE)");
    el("optThemeDark").textContent = t("AE Тёмный", "AE Dark");
    if (el("closeGapsBtn")) el("closeGapsBtn").textContent = t("Стык", "Snap");
    if (el("lblSubPos")) el("lblSubPos").textContent = t("Позиция субтитров", "Subtitle position");
    if (el("grabPosAeBtn")) el("grabPosAeBtn").textContent = t("Из AE", "From AE");
    if (el("posSample")) el("posSample").textContent = t("Субтитры", "Subtitles");
    if (el("lblSubShadow")) el("lblSubShadow").textContent = t("Тень", "Shadow");
    if (el("lblSubStroke")) el("lblSubStroke").textContent = t("Обводка", "Stroke");
    if (el("lblSubBgBox")) el("lblSubBgBox").textContent = t("Плашка", "Box");
    if (el("lblTrackHead")) el("lblTrackHead").textContent = t("Привязка к трекингу (персонажу)", "Attach to track (character)");
    if (el("grabTrackAeBtn")) el("grabTrackAeBtn").textContent = t("Из AE", "From AE");
    if (el("optTrackSnap")) el("optTrackSnap").textContent = t("В точку трека + сдвиг", "Snap to track + offset");
    if (el("optTrackParent")) el("optTrackParent").textContent = t("Сохранить позицию (Parent)", "Keep position (Parent)");
    if (el("lblTrackOffX")) el("lblTrackOffX").textContent = "X px";
    if (el("lblTrackOffY")) el("lblTrackOffY").textContent = "Y px";
    if (el("lblTrackMatch3D")) el("lblTrackMatch3D").textContent = t("3D (Camera Tracker)", "3D (Camera Tracker)");
    if (el("lblAnimStyle")) el("lblAnimStyle").textContent = t("Стиль в AE", "AE style");
    if (el("lblAnimSpeed")) el("lblAnimSpeed").textContent = t("Скорость анимации", "Animation speed");
    if (el("lblBetaSpeed")) el("lblBetaSpeed").textContent = t("Скорость", "Speed");
    if (el("optStyleSimple")) el("optStyleSimple").textContent = t("Простая (как в пресете)", "Simple (match preset)");
    if (el("optStyleFade")) el("optStyleFade").textContent = t("Только плавный Fade", "Fade only");
    if (el("optStyleFull")) el("optStyleFull").textContent = t("Полная кинетика", "Full kinetic");
    if (el("lblWordsQuick")) el("lblWordsQuick").textContent = t("Слов в одном слое", "Words per layer");
    if (el("lblLayerWords")) el("lblLayerWords").textContent = t("Слов в слое", "Words/layer");
    el("engineTitle").textContent = t("Движок субтитров", "Subtitle engine");
    el("lblMedia").textContent = t("Слои в After Effects", "After Effects layers");
    el("pickAllAeBtn").textContent = t("Все", "All");
    el("grabAeBtn").textContent = t("Взять из AE", "Grab from AE");
    updateAeSelectedSummary();
    el("lblEngine").textContent = t("Режим распознавания", "Transcription engine");
    el("lblModel").textContent = t("Модель", "Model");
    el("lblLang").textContent = t("Язык", "Language");
    el("lblServerUrl").textContent = t("URL сервера", "Server URL");
    el("lblMode").textContent = t("Режим", "Mode");
    el("lblMaxWords").textContent = t("Слов", "Words");
    el("lblMaxChars").textContent = t("Букв", "Chars");
    el("transcribeBtn").textContent = t("Распознать и создать субтитры", "Transcribe & generate subtitles");
    el("lblImport").textContent = t("Импорт из стороннего проекта", "Import external subtitles");
    el("lblImportHint").textContent = t("Поддерживаются .SRT, .VTT, .ASS и Whisper .JSON", "Supports .SRT, .VTT, .ASS and Whisper .JSON");
    el("modHint").textContent = t("Наведите — превью · Клик — ко всем", "Hover — preview · Click — apply all");
    if (!state.lastPreviewPresetId && el("presetPreviewName")) {
      el("presetPreviewName").textContent = t("Наведите на пресет для просмотра", "Hover a preset to preview");
    }
    if (el("presetPreviewText") && !state.layers.length) {
      el("presetPreviewText").textContent = t("Кинетика", "Kinetic");
    }
    el("kActive").textContent = t("Пресеты", "Presets");
    el("lblLayersHead").textContent = t("Текстовые слои", "Text layers");
    el("betaTitle").textContent = t("Настройка анимации", "Animation settings");
    el("betaPlayBtn").textContent = t("▶ Тест", "▶ Preview");
    el("betaTargetLbl").textContent = t("Цель настройки", "Target");
    el("betaApplyAllBtn").textContent = t("Ко всем", "To all");
    el("betaRandomBtn").textContent = t("🎲 Рандом", "🎲 Random");
    el("betaResetBtn").textContent = t("Сброс", "Reset");
    el("betaLayerHead").textContent = t("Выбранный слой", "Selected layer");
    el("betaAnimHead").textContent = t("Параметры анимации входа", "Entry animation");
    el("bLblInDur").textContent = t("Вход (с)", "In (s)");
    el("bLblOutDur").textContent = t("Выход (с)", "Out (s)");
    el("bLblOutMode").textContent = t("Поведение выхода", "Exit behavior");
    el("bLblFromX").textContent = t("Смещение X", "Offset X");
    el("bLblFromY").textContent = t("Смещение Y", "Offset Y");
    el("bLblFromScale").textContent = t("Масштаб старта", "Start scale");
    el("bLblFromRot").textContent = t("Поворот Z", "Rotation Z");
    el("bLblFromRotX").textContent = t("3D поворот X", "3D Rotate X");
    el("bLblFromOp").textContent = t("Непрозрачность", "Opacity");
    el("bLblFromTrack").textContent = t("Трекинг", "Tracking");
    el("bLblFromBlur").textContent = t("Размытие", "Blur");
    el("bLblFromSkew").textContent = t("Наклон (Skew)", "Skew");
    el("bLblMask").textContent = t("Маска снизу", "Mask wipe");
    el("bLbl3D").textContent = t("3D слой в AE", "3D layer in AE");
    el("bLblMBlur").textContent = t("Motion Blur", "Motion Blur");
    el("bLblOver").textContent = t("Overshoot (пружина)", "Overshoot (spring)");
    el("bLblOverAmt").textContent = t("Сила отскока", "Bounce amount");
    el("bBezierHead").textContent = t("Кривая скорости", "Speed curve");
    el("bSaveHead").textContent = t("Сохранить как пресет", "Save as preset");
    el("bSavePresetBtn").textContent = t("Сохранить", "Save");
    el("buildBtn").textContent = t("Создать слои в After Effects", "Build layers in After Effects");
    renderPresetCats();
    refreshBetaTargetOptions();
  }

  function applyTheme(bgHex) {
    var root = document.documentElement.style;
    if (state.themeMode === "dark" || !bgHex) {
      root.setProperty("color-scheme", "dark");
      root.setProperty("--bg", "#1b1c1e");
      root.setProperty("--header-bg", "#232427");
      root.setProperty("--surface", "#2c2d31");
      root.setProperty("--surface-hover", "#3a3b40");
      root.setProperty("--input-bg", "#131416");
      root.setProperty("--opt-bg", "#232427");
      root.setProperty("--opt-fg", "#ececee");
      root.setProperty("--sub-bg", "#1b1c1e");
      root.setProperty("--border", "rgba(255,255,255,0.08)");
      root.setProperty("--text", "#ececee");
      root.setProperty("--muted", "#a2a3a8");
      return;
    }
    var r = bgHex.r, g = bgHex.g, b = bgHex.b;
    var lum = (0.299 * r + 0.587 * g + 0.114 * b);
    function rgb(dr, dg, db) {
      return "rgb(" + Math.max(0, Math.min(255, Math.round(r + dr))) + "," +
        Math.max(0, Math.min(255, Math.round(g + dg))) + "," +
        Math.max(0, Math.min(255, Math.round(b + db))) + ")";
    }
    var isLight = lum > 130;
    root.setProperty("color-scheme", isLight ? "light" : "dark");
    root.setProperty("--bg", rgb(0, 0, 0));
    root.setProperty("--header-bg", rgb(isLight ? -10 : 8, isLight ? -10 : 8, isLight ? -10 : 8));
    root.setProperty("--surface", rgb(isLight ? -18 : 16, isLight ? -18 : 16, isLight ? -18 : 16));
    root.setProperty("--surface-hover", rgb(isLight ? -28 : 28, isLight ? -28 : 28, isLight ? -28 : 28));
    root.setProperty("--input-bg", rgb(isLight ? 10 : -10, isLight ? 10 : -10, isLight ? 10 : -10));
    root.setProperty("--opt-bg", isLight ? "#f4f4f6" : "#232427");
    root.setProperty("--opt-fg", isLight ? "#1b1c1e" : "#ececee");
    root.setProperty("--sub-bg", rgb(0, 0, 0));
    root.setProperty("--border", isLight ? "rgba(0,0,0,0.12)" : "rgba(255,255,255,0.08)");
    root.setProperty("--text", isLight ? "#1b1c1e" : "#ececee");
    root.setProperty("--muted", isLight ? "#525358" : "#a2a3a8");
  }

  function syncAeHostTheme() {
    if (state.themeMode === "dark") {
      applyTheme(null);
      return;
    }
    var env = cs.getHostEnvironment();
    if (env && env.appSkinInfo && env.appSkinInfo.panelBackgroundColor && env.appSkinInfo.panelBackgroundColor.color) {
      applyTheme(env.appSkinInfo.panelBackgroundColor.color);
    } else {
      applyTheme(null);
    }
  }

  function ensureHostLoaded(cb) {
    cs.evalScript("typeof SSUB_HOST_VER === 'number' ? SSUB_HOST_VER : 0", function (ver) {
      if (parseInt(ver, 10) >= SSUB_HOST_VER) {
        cb(true);
        return;
      }
      var extPath = cs.getExtensionPath();
      if (!extPath) {
        cb(false);
        return;
      }
      var hostFile = extPath.replace(/\\\\/g, "/") + "/jsx/host.jsx";
      cs.evalScript('$.evalFile("' + hostFile + '")', function () {
        cb(true);
      });
    });
  }

  /* ======================================================================
   * Node.js Self-Bootstrapping Auto-Downloader for Subtitle Engine
   * ====================================================================== */
  function getNode() {
    if (typeof require === "undefined") return null;
    try {
      return {
        fs: require("fs"),
        path: require("path"),
        os: require("os"),
        cp: require("child_process"),
        https: require("https"),
        http: require("http")
      };
    } catch (e) {
      return null;
    }
  }

  function getEnginePaths() {
    var n = getNode();
    if (!n) return null;
    var base, legacyBase;
    if (process.platform === "win32") {
      var appData = process.env.APPDATA || n.path.join(n.os.homedir(), "AppData", "Roaming");
      base = n.path.join(appData, "SSUB", "engine");
      legacyBase = n.path.join(appData, "KineticTypeCEP", "engine");
    } else if (process.platform === "darwin") {
      var macSup = n.path.join(n.os.homedir(), "Library", "Application Support");
      base = n.path.join(macSup, "SSUB", "engine");
      legacyBase = n.path.join(macSup, "KineticTypeCEP", "engine");
    } else {
      var linData = n.path.join(n.os.homedir(), ".local", "share");
      base = n.path.join(linData, "SSUB", "engine");
      legacyBase = n.path.join(linData, "KineticTypeCEP", "engine");
    }
    try {
      if (!n.fs.existsSync(base) && n.fs.existsSync(legacyBase)) {
        base = legacyBase;
      }
    } catch (e) {}
    var isWin = process.platform === "win32";
    var extPath = cs.getExtensionPath() || "";
    var scriptCandidate = n.path.resolve(extPath, "scripts", "transcribe_whisper.py");
    return {
      root: base,
      venvDir: n.path.join(base, "venv"),
      venvPy: isWin ? n.path.join(base, "venv", "Scripts", "python.exe") : n.path.join(base, "venv", "bin", "python"),
      portableDir: n.path.join(base, "python"),
      portablePy: n.path.join(base, "python", "python.exe"),
      modelsDir: n.path.join(base, "models"),
      tmpDir: n.path.join(base, "tmp"),
      scriptPath: scriptCandidate
    };
  }

  function ensureDir(dirPath) {
    var n = getNode();
    if (!n) return;
    try {
      n.fs.mkdirSync(dirPath, { recursive: true });
    } catch (e) {
      if (!n.fs.existsSync(dirPath)) {
        var parent = n.path.dirname(dirPath);
        if (parent && parent !== dirPath) ensureDir(parent);
        try { n.fs.mkdirSync(dirPath); } catch (e2) {}
      }
    }
  }

  function parseLastJson(text) {
    var lines = String(text || "").split(/\\r?\\n/).map(function (s) { return s.trim(); }).filter(Boolean);
    for (var i = lines.length - 1; i >= 0; i--) {
      if (lines[i].charAt(0) === "{") {
        try { return JSON.parse(lines[i]); } catch (e) {}
      }
    }
    try { return JSON.parse(String(text || "").trim()); } catch (e2) { return null; }
  }

  function killProcessTree(child) {
    if (!child) return;
    try {
      if (process.platform === "win32" && child.pid) {
        var n = getNode();
        if (n && n.cp) {
          try {
            n.cp.spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
              stdio: "ignore",
              windowsHide: true
            });
          } catch (e1) {}
        }
      }
      child.kill("SIGKILL");
    } catch (e2) {
      try { child.kill(); } catch (e3) {}
    }
  }

  function buildSafeEnv(extraEnv) {
    var env = {};
    var src = (typeof process !== "undefined" && process.env) ? process.env : {};
    Object.keys(src).forEach(function (k) { env[k] = src[k]; });
    env.PYTHONUNBUFFERED = "1";
    env.PYTHONIOENCODING = "utf-8";
    env.KMP_DUPLICATE_LIB_OK = "TRUE";
    env.TOKENIZERS_PARALLELISM = "false";
    env.HF_HUB_DISABLE_PROGRESS_BARS = "1";
    env.HF_HUB_DISABLE_TELEMETRY = "1";
    if (extraEnv) {
      Object.keys(extraEnv).forEach(function (k) { env[k] = extraEnv[k]; });
    }
    return env;
  }

  function runCmd(cmd, args, opts, onLine, cb) {
    var n = getNode();
    opts = opts || {};
    var idleTimeoutMs = opts.idleTimeoutMs || 0;
    var totalTimeoutMs = opts.totalTimeoutMs || 0;
    var spawnOpts = {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      env: buildSafeEnv(opts.env)
    };
    if (opts.cwd) spawnOpts.cwd = opts.cwd;

    var child;
    try {
      child = n.cp.spawn(cmd, args, spawnOpts);
    } catch (e) {
      cb(e, "", String(e));
      return;
    }
    state.activeChild = child;
    var done = false;
    var idleTimer = null;
    var totalTimer = null;

    function clearTimers() {
      if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
      if (totalTimer) { clearTimeout(totalTimer); totalTimer = null; }
    }

    function finish(e, o, er) {
      if (done) return;
      done = true;
      clearTimers();
      if (state.activeChild === child) state.activeChild = null;
      cb(e, o, er);
    }

    function resetIdle() {
      if (!idleTimeoutMs || done) return;
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(function () {
        if (done) return;
        killProcessTree(child);
        finish(new Error("TIMEOUT_IDLE"), out, err);
      }, idleTimeoutMs);
    }

    if (totalTimeoutMs > 0) {
      totalTimer = setTimeout(function () {
        if (done) return;
        killProcessTree(child);
        finish(new Error("TIMEOUT_TOTAL"), out, err);
      }, totalTimeoutMs);
    }
    resetIdle();

    var out = "";
    var err = "";
    var errBuf = "";
    if (child.stdout) {
      child.stdout.on("data", function (chunk) {
        resetIdle();
        out += chunk.toString("utf8");
      });
    }
    if (child.stderr) {
      child.stderr.on("data", function (chunk) {
        resetIdle();
        var s = chunk.toString("utf8");
        err += s;
        errBuf += s;
        var lines = errBuf.split(/\\r?\\n|\\r/);
        errBuf = lines.pop() || "";
        lines.forEach(function (ln) {
          if (ln && onLine) onLine(ln);
        });
      });
    }
    child.on("error", function (e) {
      finish(e, out, err);
    });
    child.on("close", function (code) {
      if (errBuf && onLine) onLine(errBuf);
      if (state.jobCancelled) finish(new Error("CANCELLED"), out, err);
      else if (code === 0) finish(null, out, err);
      else finish(new Error("Exit code " + code + ": " + (err || out).slice(-300)), out, err);
    });
  }

  function testPython(exe, cb) {
    runCmd(exe, ["-c", "import sys; print(sys.executable)"], {}, null, function (err, stdout) {
      if (err || !stdout.trim()) cb(null);
      else cb(stdout.trim().split(/\\r?\\n/)[0].trim());
    });
  }

  function findCandidatePythons() {
    var n = getNode();
    var p = getEnginePaths();
    var list = [];
    if (n.fs.existsSync(p.venvPy)) list.push(p.venvPy);
    if (process.platform === "win32" && n.fs.existsSync(p.portablePy)) list.push(p.portablePy);
    if (process.platform === "darwin") {
      list.push("/opt/homebrew/bin/python3", "/usr/local/bin/python3", "/Library/Frameworks/Python.framework/Versions/3.12/bin/python3", "/Library/Frameworks/Python.framework/Versions/3.11/bin/python3", "/usr/bin/python3", "python3");
    } else if (process.platform === "win32") {
      list.push("python", "python3");
    } else {
      list.push("python3", "python");
    }
    return list;
  }

  function findWorkingPython(candidates, idx, cb) {
    if (idx >= candidates.length) {
      cb(null);
      return;
    }
    var exe = candidates[idx];
    testPython(exe, function (resolved) {
      if (resolved) cb(exe);
      else findWorkingPython(candidates, idx + 1, cb);
    });
  }

  function downloadFile(url, destPath, onProgress, cb, redirects) {
    var n = getNode();
    redirects = redirects || 0;
    if (redirects > 6) {
      cb(new Error("Too many redirects"));
      return;
    }
    var lib = url.indexOf("https://") === 0 ? n.https : n.http;
    var req = lib.get(url, function (res) {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        var nextUrl = res.headers.location;
        if (nextUrl.indexOf("http") !== 0) {
          var u = url.match(/^https?:\\/\\/[^/]+/);
          nextUrl = (u ? u[0] : "") + nextUrl;
        }
        downloadFile(nextUrl, destPath, onProgress, cb, redirects + 1);
        return;
      }
      if (res.statusCode !== 200) {
        cb(new Error("HTTP " + res.statusCode + " (" + url + ")"));
        return;
      }
      var total = parseInt(res.headers["content-length"] || "0", 10) || 0;
      var received = 0;
      var file = n.fs.createWriteStream(destPath);
      res.on("data", function (chunk) {
        received += chunk.length;
        if (onProgress && total > 0) {
          onProgress(Math.round((received / total) * 100), received, total);
        }
      });
      res.pipe(file);
      file.on("finish", function () {
        file.close(function () { cb(null); });
      });
      file.on("error", function (e) {
        try { n.fs.unlinkSync(destPath); } catch (e2) {}
        cb(e);
      });
    });
    req.on("error", function (e) {
      cb(e);
    });
  }

  function installPortablePythonWin(paths, cb) {
    var n = getNode();
    ensureDir(paths.tmpDir);
    ensureDir(paths.portableDir);
    var zipPath = n.path.join(paths.tmpDir, "python-embed.zip");
    var getPipPath = n.path.join(paths.tmpDir, "get-pip.py");

    setProgress(5, t("Скачивание Python 3.11...", "Downloading Python 3.11..."), true);
    downloadFile(WIN_PY_ZIP_URL, zipPath, function (pct, rec, tot) {
      var mb = (rec / 1048576).toFixed(1) + "/" + (tot / 1048576).toFixed(1) + " MB";
      setProgress(5 + pct * 0.25, "Python 3.11: " + mb, true);
    }, function (dlErr) {
      if (dlErr) { cb(dlErr); return; }
      setProgress(32, t("Распаковка Python...", "Extracting Python..."), true);
      var psCmd = 'Expand-Archive -LiteralPath "' + zipPath + '" -DestinationPath "' + paths.portableDir + '" -Force';
      runCmd("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psCmd], {}, null, function (exErr) {
        if (exErr) { cb(exErr); return; }
        // Enable site-packages in python311._pth
        try {
          var pthFile = n.path.join(paths.portableDir, "python311._pth");
          if (n.fs.existsSync(pthFile)) {
            var content = n.fs.readFileSync(pthFile, "utf8");
            content = content.replace(/#\\s*import site/g, "import site");
            if (content.indexOf("Lib\\\\site-packages") === -1 && content.indexOf("Lib/site-packages") === -1) {
              content += "\\nLib\\\\site-packages\\n";
            }
            n.fs.writeFileSync(pthFile, content, "utf8");
          }
        } catch (e) {}

        setProgress(38, t("Скачивание pip...", "Downloading pip..."), true);
        downloadFile(GET_PIP_URL, getPipPath, null, function (pipDlErr) {
          if (pipDlErr) { cb(pipDlErr); return; }
          setProgress(42, t("Установка pip...", "Installing pip..."), true);
          runCmd(paths.portablePy, [getPipPath, "--no-warn-script-location"], {}, null, function (pipErr) {
            if (pipErr) { cb(pipErr); return; }
            cb(null, paths.portablePy);
          });
        });
      });
    });
  }

  function checkEngineStatus(cb) {
    var n = getNode();
    if (!n) {
      state.engineReady = false;
      state.modelCached = false;
      setEngineUi("missing", t("Node.js отключён в manifest.xml", "Node.js disabled in manifest.xml"), t("Ошибка", "Error"), false);
      if (cb) cb(false);
      return;
    }

    var paths = getEnginePaths();
    var model = el("whisperModel").value;
    findWorkingPython(findCandidatePythons(), 0, function (py) {
      if (!py) {
        state.pythonExe = "";
        state.engineReady = false;
        state.modelCached = false;
        setEngineUi(
          "missing",
          t("Python и Whisper не найдены — плагин скачает их сам", "Python & Whisper not found — plugin will download them"),
          t("Скачать движок", "Download engine"),
          true
        );
        if (cb) cb(false);
        return;
      }

      state.pythonExe = py;
      runCmd(py, [paths.scriptPath, "--check", "--model", model, "--models-dir", paths.modelsDir], {}, null, function (err, stdout) {
        try {
          var info = JSON.parse((stdout || "").trim());
          state.engineReady = !!info.ok;
          state.modelCached = !!info.modelCached;
          if (info.ok && info.modelCached) {
            setEngineUi(
              "ready",
              t("Готово · " + info.engine + " · модель " + model, "Ready · " + info.engine + " · model " + model),
              t("Проверить", "Recheck"),
              false
            );
          } else if (info.ok && !info.modelCached) {
            setEngineUi(
              "missing",
              t("Движок установлен · модель " + model + " будет скачана", "Engine ready · model " + model + " will be downloaded"),
              t("Скачать модель", "Download model"),
              true
            );
          } else {
            setEngineUi(
              "missing",
              t("Не установлен faster-whisper — нажмите «Скачать»", "faster-whisper missing — click Download"),
              t("Скачать движок", "Download engine"),
              true
            );
          }
          if (cb) cb(state.engineReady && state.modelCached);
        } catch (e) {
          state.engineReady = false;
          state.modelCached = false;
          setEngineUi(
            "missing",
            t("Требуется установка движка субтитров", "Subtitle engine installation required"),
            t("Скачать движок", "Download engine"),
            true
          );
          if (cb) cb(false);
        }
      });
    });
  }

  function installFasterWhisperAndModel(targetPy, model, paths, cb) {
    setProgress(48, t("Установка faster-whisper и зависимостей...", "Installing faster-whisper..."), true);
    var pipPct = 50;
    runCmd(
      targetPy,
      ["-m", "pip", "install", "--upgrade", "--no-warn-script-location", "pip", "faster-whisper"],
      {},
      function (line) {
        if (/downloading|collecting|installing/i.test(line)) {
          pipPct = Math.min(78, pipPct + 2);
          setProgress(pipPct, line.slice(0, 56), true);
        }
      },
      function (pipErr) {
        if (pipErr) { cb(pipErr); return; }
        downloadModelOnly(targetPy, model, paths, cb);
      }
    );
  }

  function downloadModelOnly(targetPy, model, paths, cb) {
    ensureDir(paths.modelsDir);
    setProgress(80, t("Скачивание модели " + model + "...", "Downloading model " + model + "..."), true);
    runCmd(
      targetPy,
      [paths.scriptPath, "--download-model", model, "--models-dir", paths.modelsDir],
      {},
      function (line) {
        try {
          var ev = JSON.parse(line);
          if (ev.type === "progress") {
            var p = typeof ev.pct === "number" ? 80 + ev.pct * 0.19 : 88;
            setProgress(p, ev.detail || ev.stage, true);
          }
        } catch (e) {
          if (line.trim()) setProgress(86, line.trim().slice(0, 56), true);
        }
      },
      function (dlErr, stdout) {
        if (dlErr) { cb(dlErr); return; }
        try {
          var res = JSON.parse((stdout || "").trim());
          if (!res.ok) { cb(new Error(res.error || "Model download failed")); return; }
        } catch (e) {}
        setProgress(100, t("Все файлы движка готовы!", "All engine files ready!"), true);
        cb(null);
      }
    );
  }

  function ensureEngineReady(model, cb) {
    if (state.engineBusy) {
      showToast(t("Подождите, идёт загрузка...", "Please wait, download in progress..."));
      return;
    }
    var n = getNode();
    if (!n) {
      cb(new Error(t("Node.js отключён в manifest.xml.", "Node.js is disabled in manifest.xml.")));
      return;
    }

    var paths = getEnginePaths();
    ensureDir(paths.root);
    ensureDir(paths.modelsDir);

    state.engineBusy = true;
    el("installEngineBtn").disabled = true;
    el("transcribeBtn").disabled = true;

    function finish(err) {
      state.engineBusy = false;
      el("installEngineBtn").disabled = false;
      el("transcribeBtn").disabled = false;
      if (err) {
        setProgress(0, "", false);
        showToast(err.message || String(err));
        setStatus(t("Ошибка установки", "Install error"));
        cb(err);
      } else {
        checkEngineStatus(function () {
          setTimeout(function () { setProgress(0, "", false); }, 1400);
          cb(null, state.pythonExe);
        });
      }
    }

    // Already have working faster-whisper? Just ensure the requested model is downloaded
    if (state.engineReady && state.pythonExe) {
      if (state.modelCached) {
        finish(null);
      } else {
        setStatus(t("Скачивание модели " + model + "...", "Downloading model " + model + "..."));
        downloadModelOnly(state.pythonExe, model, paths, finish);
      }
      return;
    }

    setStatus(t("Подготовка и скачка движка...", "Preparing & downloading engine..."));
    setProgress(4, t("Поиск Python...", "Checking Python..."), true);

    findWorkingPython(findCandidatePythons(), 0, function (foundPy) {
      if (!foundPy) {
        if (process.platform === "win32") {
          installPortablePythonWin(paths, function (pyErr, portableExe) {
            if (pyErr) { finish(pyErr); return; }
            state.pythonExe = portableExe;
            installFasterWhisperAndModel(portableExe, model, paths, finish);
          });
        } else {
          finish(new Error(t(
            "Python 3 не найден. Установите python3 (python.org или Homebrew: brew install python), затем повторите.",
            "Python 3 not found. Install python3 (python.org or brew install python), then retry."
          )));
        }
        return;
      }

      // If using system Python (not our venv/portable), create isolated venv
      if (foundPy === paths.venvPy || foundPy === paths.portablePy) {
        state.pythonExe = foundPy;
        installFasterWhisperAndModel(foundPy, model, paths, finish);
        return;
      }

      setProgress(22, t("Создание изолированного окружения...", "Creating isolated environment..."), true);
      runCmd(foundPy, ["-m", "venv", paths.venvDir], {}, null, function (venvErr) {
        var targetPy = (!venvErr && n.fs.existsSync(paths.venvPy)) ? paths.venvPy : foundPy;
        state.pythonExe = targetPy;
        installFasterWhisperAndModel(targetPy, model, paths, finish);
      });
    });
  }

  /* ======================================================================
   * AE Multi-Layer Picker & Cut-Aware Timing Mapper
   * ====================================================================== */
  function getCheckedAeSources() {
    return state.aeLayers.filter(function (L) {
      return L.hasFile && state.selectedAeIndices[L.index];
    }).sort(function (a, b) {
      return a.inPoint - b.inPoint;
    });
  }

  function updateAeSelectedSummary() {
    var picked = getCheckedAeSources();
    var sumEl = el("aeSelectedSummary");
    if (!sumEl) return;
    if (!picked.length) {
      sumEl.textContent = t("Выбрано слоёв: 0 (выберите нарезку или укажите файл ниже)", "Selected layers: 0");
      return;
    }
    var uniq = {};
    picked.forEach(function (L) { uniq[String(L.path).toLowerCase()] = true; });
    var fileCount = Object.keys(uniq).length;
    if (picked.length === 1) {
      sumEl.textContent = t("Выбран: ", "Selected: ") + picked[0].name + " (" + picked[0].inPoint.toFixed(1) + "s–" + picked[0].outPoint.toFixed(1) + "s)";
      el("mediaPath").value = picked[0].path || "";
      state.layerMeta = {
        startTime: Number(picked[0].startTime) || 0,
        stretch: Number(picked[0].stretch) || 100,
        inPoint: Number(picked[0].inPoint) || 0,
        outPoint: Number(picked[0].outPoint) || 0
      };
    } else {
      sumEl.textContent = t(
        "Выбрано слоёв: " + picked.length + " · уникальных файлов: " + fileCount,
        "Selected layers: " + picked.length + " · unique files: " + fileCount
      );
      el("mediaPath").value = picked[0].path || "";
    }
  }

  function renderAeLayerList(errCode) {
    var box = el("aeLayerList");
    if (!box) return;
    box.innerHTML = "";
    if (!state.aeLayers.length) {
      var empty = document.createElement("div");
      empty.className = "ae-layer-empty";
      empty.textContent = errCode === "NO_COMP"
        ? t("— Откройте композицию в AE —", "— Open a composition in AE —")
        : t("— Нет аудио/видео слоёв —", "— No audio/video layers —");
      box.appendChild(empty);
      updateAeSelectedSummary();
      return;
    }
    state.aeLayers.forEach(function (L) {
      var row = document.createElement("label");
      row.className = "ae-layer-row" + (state.selectedAeIndices[L.index] ? " on" : "") + (!L.hasFile ? " no-file" : "");
      var chk = document.createElement("input");
      chk.type = "checkbox";
      chk.checked = !!state.selectedAeIndices[L.index];
      chk.disabled = !L.hasFile;
      chk.addEventListener("change", function () {
        if (chk.checked) state.selectedAeIndices[L.index] = true;
        else delete state.selectedAeIndices[L.index];
        row.classList.toggle("on", chk.checked);
        updateAeSelectedSummary();
      });
      var name = document.createElement("span");
      name.className = "ae-layer-name";
      var tag = L.kind === "audio" ? "🔊 " : (L.kind === "video" ? "🎬 " : "▣ ");
      name.textContent = tag + L.index + ". " + L.name;
      name.title = L.hasFile ? (L.path + " (" + L.inPoint.toFixed(2) + "s–" + L.outPoint.toFixed(2) + "s)") : t("Нет файла на диске", "No file on disk");
      var tm = document.createElement("span");
      tm.className = "ae-layer-time";
      tm.textContent = L.inPoint.toFixed(1) + "–" + L.outPoint.toFixed(1) + "s";
      row.appendChild(chk);
      row.appendChild(name);
      row.appendChild(tm);
      box.appendChild(row);
    });
    updateAeSelectedSummary();
  }

  function refreshAeLayers(autoSelectFromAe) {
    ensureHostLoaded(function () {
      cs.evalScript("ktSubsLayers()", function (res) {
        try {
          var info = JSON.parse(res || "{}");
          if (!info.ok || !info.layers || !info.layers.length) {
            state.aeLayers = [];
            state.selectedAeIndices = {};
            renderAeLayerList(info.error);
            return;
          }
          state.aeLayers = info.layers;
          if (autoSelectFromAe) {
            var nextSel = {};
            var anySel = false;
            info.layers.forEach(function (L) {
              if (L.selected && L.hasFile) {
                nextSel[L.index] = true;
                anySel = true;
              }
            });
            if (!anySel) {
              var first = info.layers.filter(function (L) { return L.hasFile; })[0];
              if (first) nextSel[first.index] = true;
            }
            state.selectedAeIndices = nextSel;
          } else {
            var kept = {};
            info.layers.forEach(function (L) {
              if (L.hasFile && state.selectedAeIndices[L.index]) kept[L.index] = true;
            });
            state.selectedAeIndices = kept;
          }
          renderAeLayerList("");
        } catch (e) {
          state.aeLayers = [];
          renderAeLayerList("ERR");
        }
      });
    });
  }

  function grabSelectedSource(silent) {
    ensureHostLoaded(function () {
      cs.evalScript("ktSubsSources()", function (res) {
        try {
          var info = JSON.parse(res || "{}");
          if (!info.ok || !info.layers || !info.layers.length) {
            if (!silent) {
              var msg = info.error === "NO_COMP"
                ? t("Откройте композицию в After Effects.", "Open a composition in After Effects.")
                : t("В композиции нет аудио/видео слоя с файлом на диске.", "No audio/video layer with a file on disk.");
              showToast(msg);
              setStatus(msg);
            }
            return;
          }
          var nextSel = {};
          info.layers.forEach(function (L) { nextSel[L.index] = true; });
          state.selectedAeIndices = nextSel;
          refreshAeLayers(false);
          setStatus(
            info.layers.length === 1
              ? (t("Слой: ", "Layer: ") + info.layers[0].name)
              : (t("Взято слоёв из AE: ", "Grabbed AE layers: ") + info.layers.length)
          );
        } catch (e) {
          if (!silent) showToast(t("Не удалось получить слои AE.", "Failed to read AE layers."));
        }
      });
    });
  }

  function mapToCompTime(mediaSec, meta) {
    var m = meta || state.layerMeta;
    var stretchFactor = Math.abs(m.stretch || 100) / 100;
    return Number((m.startTime + mediaSec * stretchFactor).toFixed(3));
  }

  function clipCuesToLayer(rawCues, layerMeta) {
    var out = [];
    var lo = Number(layerMeta.inPoint);
    var hi = Number(layerMeta.outPoint);
    var useBounds = isFinite(lo) && isFinite(hi) && hi > lo;
    rawCues.forEach(function (c) {
      var st = mapToCompTime(Number(c.startTime) || 0, layerMeta);
      var en = mapToCompTime(Number(c.endTime) || 0, layerMeta);
      if (en <= st) return;
      if (useBounds) {
        if (en <= lo + 0.04 || st >= hi - 0.04) return;
        st = Math.max(lo, st);
        en = Math.min(hi, en);
        if (en - st < 0.08) return;
      }
      out.push({
        text: String(c.text || "").trim(),
        startTime: Number(st.toFixed(3)),
        endTime: Number(en.toFixed(3))
      });
    });
    return out;
  }

  function parseSrt(raw) {
    var blocks = raw.replace(/\\r\\n/g, "\\n").trim().split(/\\n{2,}/);
    var out = [];
    function toSec(s) {
      var parts = s.trim().replace(",", ".").split(":");
      if (parts.length === 3) return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
      if (parts.length === 2) return Number(parts[0]) * 60 + Number(parts[1]);
      return Number(parts[0]) || 0;
    }
    blocks.forEach(function (blk) {
      var lines = blk.split("\\n").map(function (l) { return l.trim(); }).filter(Boolean);
      var idx = lines.findIndex(function (l) { return l.indexOf("-->") !== -1; });
      if (idx === -1) return;
      var pair = lines[idx].split("-->");
      var st = toSec(pair[0]);
      var en = toSec(pair[1].split(" ")[0]);
      var text = lines.slice(idx + 1).join(" ").trim();
      if (text && en > st) out.push({ text: text, startTime: st, endTime: en });
    });
    return out;
  }

  function getActivePreset() {
    for (var i = 0; i < state.presets.length; i++) {
      if (state.presets[i].id === state.activePresetId) return state.presets[i];
    }
    return state.presets[0] || null;
  }

  function closeLayerGaps(layers, bounds) {
    if (!layers || !layers.length) return layers || [];
    layers.sort(function (a, b) { return a.inPoint - b.inPoint; });
    if (bounds && isFinite(bounds.lo) && isFinite(bounds.hi) && bounds.hi > bounds.lo) {
      if (Math.abs(layers[0].inPoint - bounds.lo) <= 0.65) {
        layers[0].inPoint = Number(bounds.lo.toFixed(3));
      }
      var last = layers[layers.length - 1];
      if (last.outPoint < bounds.hi && (bounds.hi - last.outPoint) <= 0.65) {
        last.outPoint = Number(bounds.hi.toFixed(3));
      }
    }
    for (var i = 0; i < layers.length - 1; i++) {
      var nextIn = layers[i + 1].inPoint;
      if (nextIn > layers[i].inPoint + 0.08) {
        layers[i].outPoint = Number(nextIn.toFixed(3));
      } else {
        layers[i].outPoint = Number((layers[i].inPoint + 0.08).toFixed(3));
      }
    }
    layers.forEach(function (L, idx) { L.index = idx; });
    return layers;
  }

  function extractWordTimings(items) {
    var words = [];
    (items || []).forEach(function (it) {
      var text = String(it.text || "").trim();
      if (!text) return;
      var parts = text.split(/\\s+/).filter(Boolean);
      if (!parts.length) return;
      var st = Number(it.inPoint !== undefined ? it.inPoint : it.startTime) || 0;
      var en = Number(it.outPoint !== undefined ? it.outPoint : it.endTime);
      if (!isFinite(en) || en <= st) en = st + 0.3 * parts.length;
      var totalChars = parts.reduce(function (acc, w) { return acc + Math.max(1, w.length); }, 0);
      var cursor = st;
      parts.forEach(function (w, wi) {
        var share = (Math.max(1, w.length) / totalChars) * (en - st);
        var wEnd = wi === parts.length - 1 ? en : (cursor + share);
        words.push({
          text: w,
          startTime: Number(cursor.toFixed(3)),
          endTime: Number(Math.max(cursor + 0.04, wEnd).toFixed(3))
        });
        cursor = wEnd;
      });
    });
    return words;
  }

  function syncWordsAndSpeedUi() {
    var w = Math.max(1, Math.min(12, parseInt(state.wordsPerLayer, 10) || 4));
    state.wordsPerLayer = w;
    if (el("maxWords")) el("maxWords").value = String(w);
    if (el("cueMode")) el("cueMode").value = (w === 1) ? "words" : "phrases";
    if (el("wordsQuickHint")) el("wordsQuickHint").textContent = w === 1 ? t("1 (по слову)", "1 (word)") : String(w);
    document.querySelectorAll(".words-chip, .layer-words-chip").forEach(function (btn) {
      btn.classList.toggle("on", parseInt(btn.getAttribute("data-words"), 10) === w);
    });
    var sp = (isFinite(Number(state.animSpeed)) && Number(state.animSpeed) > 0) ? Number(state.animSpeed) : 1;
    state.animSpeed = sp;
    if (el("animSpeedVal")) el("animSpeedVal").textContent = sp + "×";
    if (el("betaSpeedSel")) el("betaSpeedSel").value = String(sp);
    document.querySelectorAll(".speed-chip").forEach(function (btn) {
      btn.classList.toggle("on", Math.abs(parseFloat(btn.getAttribute("data-speed")) - sp) < 0.01);
    });
  }

  function regroupLayersByWords(nWords) {
    var n = Math.max(1, Math.min(12, parseInt(nWords, 10) || 4));
    state.wordsPerLayer = n;
    syncWordsAndSpeedUi();
    savePrefs();
    var src = (state.baseWords && state.baseWords.length)
      ? state.baseWords
      : extractWordTimings(state.layers);
    if (!src.length) return;
    if (!state.baseWords || !state.baseWords.length) {
      state.baseWords = src.slice();
    }
    var groups = [];
    for (var i = 0; i < src.length; i += n) {
      var chunk = src.slice(i, i + n);
      groups.push({
        text: chunk.map(function (c) { return c.text; }).join(" "),
        startTime: chunk[0].startTime,
        endTime: chunk[chunk.length - 1].endTime
      });
    }
    var preset = getActivePreset();
    var presetAnim = preset ? ensureAnimDefaults(preset.anim) : ensureAnimDefaults({});
    var baseColor = state.project ? state.project.colorRgb : [1, 1, 1];
    var baseSize = state.project ? state.project.fontSize : 96;
    var built = groups.map(function (g, idx) {
      return {
        text: g.text,
        index: idx,
        inPoint: Number(g.startTime.toFixed(3)),
        outPoint: Number(Math.max(g.startTime + 0.08, g.endTime).toFixed(3)),
        posX: 0,
        posY: 0,
        color: baseColor,
        fontSize: baseSize,
        visible: true,
        anim: JSON.parse(JSON.stringify(presetAnim))
      };
    });
    if (state.closeGaps) {
      built = closeLayerGaps(built, null);
    }
    state.layers = built;
    renderLayers();
    setStatus(t("Слов в слое: " + n + " (слоёв: " + built.length + ")", "Words/layer: " + n + " (layers: " + built.length + ")"));
  }

  function cuesToLayers(cues, useCompMap, clipBounds) {
    var preset = getActivePreset();
    var presetAnim = preset ? ensureAnimDefaults(preset.anim) : ensureAnimDefaults({});
    var baseColor = state.project ? state.project.colorRgb : [1, 1, 1];
    var baseSize = state.project ? state.project.fontSize : 96;
    var built = cues.map(function (c, i) {
      var st = useCompMap ? mapToCompTime(c.startTime) : Number(c.startTime.toFixed(3));
      var en = useCompMap ? mapToCompTime(c.endTime) : Number(c.endTime.toFixed(3));
      if (en <= st) en = Number((st + 0.25).toFixed(3));
      return {
        text: c.text,
        index: i,
        inPoint: st,
        outPoint: en,
        posX: 0,
        posY: 0,
        color: baseColor,
        fontSize: baseSize,
        visible: true,
        anim: JSON.parse(JSON.stringify(presetAnim))
      };
    });
    if (state.closeGaps) {
      built = closeLayerGaps(built, clipBounds || null);
    }
    state.layers = built;
    state.baseWords = extractWordTimings(built);
    renderLayers();
  }

  function renderPresetCats() {
    var bar = el("presetCats");
    bar.innerHTML = "";
    var cats = [
      { id: "all", label: t("Все", "All") },
      { id: "editorial", label: t("Editorial", "Editorial") },
      { id: "kinetic", label: t("Кинетика", "Kinetic") },
      { id: "scale", label: t("Масштаб", "Scale") },
      { id: "slide", label: t("Сдвиг", "Slide") },
      { id: "type", label: t("Типографика", "Type") }
    ];
    cats.forEach(function (c) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "sec-tab" + (state.activeCat === c.id ? " on" : "");
      btn.textContent = c.label;
      btn.addEventListener("click", function () {
        state.activeCat = c.id;
        renderPresetCats();
        renderPresets();
      });
      bar.appendChild(btn);
    });
  }

  function animateTextNode(node, animObj, rafKey, opts) {
    if (!node) return;
    var timerKey = rafKey + "Timer";
    if (state[rafKey]) {
      try { cancelAnimationFrame(state[rafKey]); } catch (e0) {}
      state[rafKey] = 0;
    }
    if (state[timerKey]) {
      clearTimeout(state[timerKey]);
      state[timerKey] = 0;
    }
    var a = ensureAnimDefaults(animObj);
    var speed = (isFinite(Number(state.animSpeed)) && Number(state.animSpeed) > 0)
      ? Math.max(0.25, Math.min(4, Number(state.animSpeed)))
      : 1;
    var inMs = Math.max(100, Math.min(3500, ((isFinite(a.inDuration) && a.inDuration > 0 ? a.inDuration : 0.6) / speed) * 1000));
    var includeOut = !!(opts && opts.includeOut && a.outMode !== "none" && a.outDuration > 0.02);
    var holdMs = includeOut ? Math.round(420 / Math.max(0.7, Math.min(1.6, speed))) : 0;
    var outMs = includeOut ? Math.max(90, Math.min(2600, (a.outDuration / speed) * 1000)) : 0;
    var totalMs = inMs + holdMs + outMs;
    var bar = (opts && opts.barEl) ? opts.barEl : null;
    var t0 = Date.now();
    var lastFrameAt = t0;
    var runToken = (state[rafKey + "_tok"] || 0) + 1;
    state[rafKey + "_tok"] = runToken;

    function resetRest() {
      node.style.opacity = "1";
      node.style.filter = "none";
      node.style.webkitFilter = "none";
      node.style.letterSpacing = "0em";
      node.style.transform = "none";
      node.style.webkitTransform = "none";
      node.style.clipPath = "none";
      node.style.webkitClipPath = "none";
      if (bar) bar.style.width = "0%";
    }

    function applyProgress(pRaw, isOutPhase) {
      var p = clampNum(pRaw, 0, 1);
      var eased = evalBezierPreview(p, a.bezier);
      if (!isFinite(eased)) eased = p;
      if (!isOutPhase && a.useOvershoot && a.overshootAmount > 0 && p < 1) {
        var env = Math.sin(p * Math.PI) * Math.exp(-3.2 * p);
        eased += Math.sin(p * Math.PI * 2.4) * env * a.overshootAmount * 0.55;
      }
      var inv = isOutPhase ? eased : (1 - eased);
      var val = isOutPhase ? (1 - eased) : eased;
      var tx = (isFinite(a.fromX) ? a.fromX : 0) * 0.22 * inv;
      var ty = (isFinite(a.fromY) ? a.fromY : 0) * 0.22 * inv;
      if (isOutPhase && a.outMode === "slideUp") {
        tx = 0;
        ty = -Math.max(12, Math.abs(a.fromY || 40) * 0.2) * eased;
      }
      var fSc = isFinite(a.fromScale) ? a.fromScale : 100;
      var sc = (isOutPhase && a.outMode !== "mirror") ? 1 : (fSc + (100 - fSc) * val) / 100;
      var rz = (isOutPhase && a.outMode !== "mirror") ? 0 : (isFinite(a.fromRotation) ? a.fromRotation : 0) * inv;
      var rx = (isOutPhase && a.outMode !== "mirror") ? 0 : (isFinite(a.fromRotateX) ? a.fromRotateX : 0) * inv;
      var sk = (isOutPhase && a.outMode !== "mirror") ? 0 : (isFinite(a.fromSkewX) ? a.fromSkewX : 0) * inv;
      var fOp = isFinite(a.fromOpacity) ? a.fromOpacity : 0;
      var op = isOutPhase
        ? clampNum(1 - eased, 0, 1)
        : clampNum((fOp + (100 - fOp) * clampNum(val, 0, 1.15)) / 100, 0, 1);
      var bl = (isOutPhase && a.outMode !== "mirror") ? 0 : Math.max(0, (isFinite(a.fromBlur) ? a.fromBlur : 0) * 0.35 * inv);
      var tr = (isOutPhase && a.outMode !== "mirror") ? 0 : ((isFinite(a.fromTracking) ? a.fromTracking : 0) / 1000) * inv;
      var tfStr = "translate3d(" + tx.toFixed(1) + "px," + ty.toFixed(1) + "px,0) scale(" + sc.toFixed(3) + ") rotate(" + rz.toFixed(1) + "deg) rotateX(" + rx.toFixed(1) + "deg) skewX(" + sk.toFixed(1) + "deg)";
      var flStr = bl > 0.15 ? "blur(" + bl.toFixed(1) + "px)" : "none";
      node.style.opacity = op.toFixed(3);
      node.style.filter = flStr;
      node.style.webkitFilter = flStr;
      node.style.letterSpacing = tr.toFixed(3) + "em";
      node.style.transform = tfStr;
      node.style.webkitTransform = tfStr;
      if (a.maskReveal && !isOutPhase) {
        var bottomClip = Math.max(0, Math.min(100, inv * 100)).toFixed(1);
        var cp = "inset(0% 0% " + bottomClip + "% 0%)";
        node.style.clipPath = cp;
        node.style.webkitClipPath = cp;
      } else {
        node.style.clipPath = "none";
        node.style.webkitClipPath = "none";
      }
    }

    function step() {
      if (state[rafKey + "_tok"] !== runToken) return;
      if (state[timerKey]) {
        clearTimeout(state[timerKey]);
        state[timerKey] = 0;
      }
      var now = Date.now();
      lastFrameAt = now;
      var elapsed = now - t0;
      if (bar) {
        bar.style.width = Math.min(100, (elapsed / totalMs) * 100).toFixed(1) + "%";
      }
      if (elapsed < inMs) {
        applyProgress(elapsed / inMs, false);
      } else if (elapsed < inMs + holdMs) {
        applyProgress(1, false);
      } else if (elapsed < totalMs) {
        applyProgress((elapsed - inMs - holdMs) / Math.max(1, outMs), true);
      } else {
        resetRest();
        return;
      }
      if (typeof requestAnimationFrame === "function") {
        state[rafKey] = requestAnimationFrame(step);
      }
      // Fallback timer guarantees completion even if After Effects throttles rAF
      state[timerKey] = setTimeout(function () {
        if (state[rafKey + "_tok"] === runToken && (Date.now() - lastFrameAt) >= 40) {
          step();
        }
      }, 60);
    }

    // Immediate frame-0 paint so change is instantly noticeable
    applyProgress(0, false);
    if (bar) bar.style.width = "0%";
    if (typeof requestAnimationFrame === "function") {
      state[rafKey] = requestAnimationFrame(step);
    }
    state[timerKey] = setTimeout(function () {
      if (state[rafKey + "_tok"] === runToken && (Date.now() - lastFrameAt) >= 40) {
        step();
      }
    }, 60);
  }

  function playPresetPreview(preset) {
    if (!preset) return;
    state.lastPreviewPresetId = preset.id;
    var lbl = el("presetPreviewName");
    var txt = el("presetPreviewText");
    var base = ensureAnimDefaults(preset.anim);
    var previewAnim = base;
    if (state.animStyle === "fade") {
      previewAnim = Object.assign({}, base, {
        fromX: 0, fromY: 0, fromScale: 100, fromRotation: 0, fromRotateX: 0,
        fromTracking: 0, fromBlur: 0, fromSkewX: 0, fromOpacity: 0, useOvershoot: false
      });
    } else if (state.animStyle === "simple") {
      previewAnim = Object.assign({}, base, {
        fromX: Math.max(-24, Math.min(24, Math.round(base.fromX * 0.25))),
        fromY: Math.max(-36, Math.min(36, Math.round(base.fromY * 0.35))),
        fromScale: base.fromScale < 100 ? Math.max(82, base.fromScale) : Math.min(115, base.fromScale),
        fromRotation: 0,
        fromRotateX: 0,
        fromSkewX: 0,
        fromTracking: Math.max(-40, Math.min(60, Math.round(base.fromTracking * 0.5))),
        fromBlur: Math.min(6, base.fromBlur),
        useOvershoot: false
      });
    }
    var styleTag = state.animStyle === "fade" ? " · Fade" : (state.animStyle === "simple" ? " · " + t("простая", "simple") : " · " + t("полная", "full"));
    var effDur = Number(previewAnim.inDuration || 0.45) / (Math.max(0.25, Number(state.animSpeed) || 1));
    if (lbl) lbl.textContent = preset.name + " · " + effDur.toFixed(2) + "s" + (state.animSpeed !== 1 ? " (" + state.animSpeed + "×)" : "") + styleTag;
    if (txt) {
      var sample = state.layers[0] ? String(state.layers[0].text || "").slice(0, 22) : t("Субтитры", "Subtitles");
      txt.textContent = sample || t("Субтитры", "Subtitles");
      animateTextNode(txt, previewAnim, "presetPreviewRaf");
    }
  }

  function renderPresets() {
    var grid = el("presetGrid");
    grid.innerHTML = "";
    var list = state.activeCat === "all"
      ? state.presets
      : state.presets.filter(function (p) { return p.category === state.activeCat; });

    list.forEach(function (preset) {
      var col = CAT_COLORS[preset.category] || CAT_COLORS.editorial;
      var a = ensureAnimDefaults(preset.anim);
      var isActive = preset.id === state.activePresetId;
      var card = document.createElement("button");
      card.type = "button";
      card.className = "it" + (isActive ? " on" : "");
      var dur = Number(a.inDuration || 0.45).toFixed(2) + "s";

      var top = document.createElement("div");
      top.className = "it-top";

      var ico = document.createElement("span");
      ico.className = "ico";
      ico.style.background = col.bg;
      ico.style.color = col.fg;
      ico.textContent = col.glyph;

      var lbl = document.createElement("span");
      lbl.className = "lbl";
      lbl.textContent = preset.name;
      top.appendChild(ico);
      top.appendChild(lbl);

      var bot = document.createElement("div");
      bot.className = "it-bot";

      var curveWrap = document.createElement("div");
      curveWrap.className = "it-curve-wrap";
      var bz = a.bezier || [0.16, 1, 0.3, 1];
      var cy1 = Math.max(0, Math.min(1, bz[1]));
      var cy2 = Math.max(0, Math.min(1, bz[3]));
      var svgNS = "http://www.w3.org/2000/svg";
      var svg = document.createElementNS(svgNS, "svg");
      svg.setAttribute("viewBox", "0 0 28 18");
      svg.setAttribute("class", "it-curve");
      var path = document.createElementNS(svgNS, "path");
      path.setAttribute("d", "M 2 15 C " + (2 + bz[0] * 24).toFixed(1) + " " + (15 - cy1 * 12).toFixed(1) + ", " + (2 + bz[2] * 24).toFixed(1) + " " + (15 - cy2 * 12).toFixed(1) + ", 26 3");
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", isActive ? "#4b9cf5" : "#a2a3a8");
      path.setAttribute("stroke-width", "1.8");
      path.setAttribute("stroke-linecap", "round");
      svg.appendChild(path);

      var sub = document.createElement("span");
      sub.className = "sub";
      sub.textContent = dur;
      curveWrap.appendChild(svg);
      curveWrap.appendChild(sub);
      bot.appendChild(curveWrap);

      if (isActive) {
        var chk = document.createElement("span");
        chk.className = "it-check";
        chk.textContent = "✓";
        bot.appendChild(chk);
      }

      card.appendChild(top);
      card.appendChild(bot);
      card.addEventListener("mouseenter", function () {
        playPresetPreview(preset);
      });
      card.addEventListener("click", function () {
        state.activePresetId = preset.id;
        var normAnim = ensureAnimDefaults(preset.anim);
        state.layers.forEach(function (l) {
          l.anim = JSON.parse(JSON.stringify(normAnim));
        });
        savePrefs();
        renderPresets();
        syncBetaFromCurrent();
        playPresetPreview(preset);
        setStatus(t("Пресет: ", "Preset: ") + preset.name);
      });
      grid.appendChild(card);
    });
  }

  function renderLayers() {
    var list = el("layerList");
    list.innerHTML = "";
    var count = String(state.layers.length);
    el("layerCountLbl").textContent = count;
    el("cnt").textContent = count;
    state.layers.forEach(function (layer, idx) {
      var row = document.createElement("div");
      row.className = "layer-item";
      var name = document.createElement("div");
      name.className = "layer-item-text";
      name.textContent = (idx + 1) + ". " + layer.text;
      var inInput = document.createElement("input");
      inInput.type = "number";
      inInput.step = "0.05";
      inInput.value = layer.inPoint;
      inInput.addEventListener("change", function () {
        layer.inPoint = parseFloat(inInput.value) || 0;
      });
      var outInput = document.createElement("input");
      outInput.type = "number";
      outInput.step = "0.05";
      outInput.value = layer.outPoint;
      outInput.addEventListener("change", function () {
        layer.outPoint = parseFloat(outInput.value) || layer.inPoint + 0.5;
      });
      var editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "layer-edit-btn";
      editBtn.title = t("Настроить анимацию слоя (Тест)", "Edit layer animation (Beta)");
      editBtn.textContent = "⚙";
      editBtn.addEventListener("click", function () {
        state.betaTarget = String(idx);
        refreshBetaTargetOptions();
        syncBetaFromCurrent();
        switchView("beta");
      });
      row.appendChild(name);
      row.appendChild(inInput);
      row.appendChild(outInput);
      row.appendChild(editBtn);
      list.appendChild(row);
    });
    refreshBetaTargetOptions();
  }

  function switchView(name) {
    document.querySelectorAll(".nav-pill").forEach(function (btn) {
      btn.classList.toggle("on", btn.getAttribute("data-view") === name);
    });
    el("viewAuto").classList.toggle("hidden", name !== "auto");
    el("viewPresets").classList.toggle("hidden", name !== "presets");
    el("viewLayers").classList.toggle("hidden", name !== "layers");
    el("viewBeta").classList.toggle("hidden", name !== "beta");
    if (name === "presets") {
      var previewPreset = state.presets.find(function (p) { return p.id === (state.lastPreviewPresetId || state.activePresetId); }) || state.presets[0];
      if (previewPreset) playPresetPreview(previewPreset);
    }
    if (name === "layers") {
      refreshTrackTargets(true);
    }
    if (name === "beta") {
      refreshBetaTargetOptions();
      syncBetaFromCurrent();
      updateBetaModeHint();
      setTimeout(function () { playBetaPreview(); }, 25);
    }
  }

  /* ======================================================================
   * BETA TAB: Browser Animation Inspector & Bezier Editor
   * ====================================================================== */
  function clampNum(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }

  function bzToAeEase(bz) {
    var x1 = bz[0], y1 = bz[1], x2 = bz[2], y2 = bz[3];
    var outInfluence = clampNum(Math.round(x1 * 100), 1, 100);
    var inInfluence = clampNum(Math.round((1 - x2) * 100), 1, 100);
    var outSpeed = Number((x1 > 0.01 ? (y1 / x1) * 0.25 : 0).toFixed(2));
    var inSpeed = Number((1 - x2 > 0.01 ? ((1 - y2) / (1 - x2)) * 0.25 : 0).toFixed(2));
    return { outInfluence: outInfluence, inInfluence: inInfluence, outSpeed: outSpeed, inSpeed: inSpeed };
  }

  function ensureAnimDefaults(a) {
    var d = a || {};
    var bz = (Array.isArray(d.bezier) && d.bezier.length === 4) ? d.bezier.slice() : [0.16, 1, 0.3, 1];
    return {
      fromX: Number(d.fromX) || 0,
      fromY: Number(d.fromY) || 0,
      fromScale: d.fromScale !== undefined ? Number(d.fromScale) : 100,
      fromRotation: Number(d.fromRotation) || 0,
      fromRotateX: Number(d.fromRotateX) || 0,
      fromOpacity: d.fromOpacity !== undefined ? Number(d.fromOpacity) : 0,
      fromTracking: Number(d.fromTracking) || 0,
      fromBlur: Number(d.fromBlur) || 0,
      fromSkewX: Number(d.fromSkewX) || 0,
      maskReveal: !!d.maskReveal,
      is3D: !!d.is3D,
      inDuration: d.inDuration !== undefined ? Number(d.inDuration) : 0.6,
      outDuration: d.outDuration !== undefined ? Number(d.outDuration) : 0.4,
      outMode: d.outMode || "mirror",
      bezier: bz,
      outInfluence: d.outInfluence !== undefined ? d.outInfluence : bzToAeEase(bz).outInfluence,
      inInfluence: d.inInfluence !== undefined ? d.inInfluence : bzToAeEase(bz).inInfluence,
      outSpeed: d.outSpeed !== undefined ? d.outSpeed : bzToAeEase(bz).outSpeed,
      inSpeed: d.inSpeed !== undefined ? d.inSpeed : bzToAeEase(bz).inSpeed,
      useOvershoot: !!d.useOvershoot,
      overshootAmount: d.overshootAmount !== undefined ? Number(d.overshootAmount) : 0.2,
      motionBlur: !!d.motionBlur
    };
  }

  function getBetaTargetIndex() {
    if (state.betaTarget === "__all__") return -1;
    var i = parseInt(state.betaTarget, 10);
    if (isNaN(i) || i < 0 || i >= state.layers.length) return -1;
    return i;
  }

  function getBetaAnimRef() {
    var idx = getBetaTargetIndex();
    if (idx >= 0 && state.layers[idx]) {
      state.layers[idx].anim = ensureAnimDefaults(state.layers[idx].anim);
      return state.layers[idx].anim;
    }
    var preset = getActivePreset();
    if (preset) {
      preset.anim = ensureAnimDefaults(preset.anim);
      return preset.anim;
    }
    if (state.layers[0]) {
      state.layers[0].anim = ensureAnimDefaults(state.layers[0].anim);
      return state.layers[0].anim;
    }
    return ensureAnimDefaults(null);
  }

  function updateBetaModeHint() {
    var hint = el("betaPreviewHint");
    if (!hint) return;
    var a = getBetaAnimRef();
    var needsFull = !!(a.is3D || a.maskReveal || a.useOvershoot || Math.abs(a.fromRotation || 0) > 0 || Math.abs(a.fromSkewX || 0) > 0 || Math.abs(a.fromRotateX || 0) > 0);
    if (state.animStyle !== "full" && needsFull) {
      hint.classList.remove("hidden");
      hint.textContent = t("В AE: «" + (state.animStyle === "fade" ? "Fade" : "Простая") + "» → Полная", "AE: " + state.animStyle + " → Full");
    } else {
      hint.classList.add("hidden");
    }
  }

  function scheduleBetaPreview(delayMs, opts) {
    if (state.betaPreviewDebounce) clearTimeout(state.betaPreviewDebounce);
    state.betaPreviewDebounce = setTimeout(function () {
      state.betaPreviewDebounce = 0;
      playBetaPreview(opts);
    }, delayMs || 85);
  }

  function commitBetaAnimPatch(patch, opts) {
    var idx = getBetaTargetIndex();
    var targetList = [];
    if (idx >= 0 && state.layers[idx]) {
      targetList.push(state.layers[idx]);
    } else {
      var preset = getActivePreset();
      if (preset) {
        preset.anim = ensureAnimDefaults(preset.anim);
        Object.keys(patch).forEach(function (k) { preset.anim[k] = patch[k]; });
        if (patch.bezier) {
          var e0 = bzToAeEase(patch.bezier);
          preset.anim.outInfluence = e0.outInfluence;
          preset.anim.inInfluence = e0.inInfluence;
          preset.anim.outSpeed = e0.outSpeed;
          preset.anim.inSpeed = e0.inSpeed;
        }
      }
      targetList = state.layers;
    }
    targetList.forEach(function (L) {
      L.anim = ensureAnimDefaults(L.anim);
      Object.keys(patch).forEach(function (k) { L.anim[k] = patch[k]; });
      if (patch.bezier) {
        var e1 = bzToAeEase(patch.bezier);
        L.anim.outInfluence = e1.outInfluence;
        L.anim.inInfluence = e1.inInfluence;
        L.anim.outSpeed = e1.outSpeed;
        L.anim.inSpeed = e1.inSpeed;
      }
    });
    updateBetaReadouts();
    updateBetaModeHint();
    if (opts && opts.live) {
      scheduleBetaPreview(90, opts);
    } else {
      playBetaPreview(opts);
    }
  }

  function refreshBetaTargetOptions() {
    var sel = el("betaTargetSel");
    if (!sel) return;
    var prev = state.betaTarget;
    sel.innerHTML = "";
    var allOpt = document.createElement("option");
    allOpt.value = "__all__";
    allOpt.textContent = t("Все слои (текущий стиль)", "All layers (current style)");
    sel.appendChild(allOpt);
    state.layers.forEach(function (L, idx) {
      var opt = document.createElement("option");
      opt.value = String(idx);
      opt.textContent = "#" + (idx + 1) + " · " + String(L.text || "").slice(0, 26);
      sel.appendChild(opt);
    });
    if (prev !== "__all__") {
      var pi = parseInt(prev, 10);
      if (isNaN(pi) || pi < 0 || pi >= state.layers.length) {
        state.betaTarget = "__all__";
      }
    }
    sel.value = state.betaTarget;
  }

  function renderBezierSvg(bz) {
    var W = 200, H = 128, padX = 18, padTop = 26, padBottom = 18;
    var innerW = W - padX * 2, innerH = H - padTop - padBottom;
    function sx(nx) { return padX + nx * innerW; }
    function sy(ny) { return padTop + (1 - ny) * innerH; }
    var x1 = bz[0], y1 = bz[1], x2 = bz[2], y2 = bz[3];
    var cx1 = sx(x1), cy1 = sy(y1), cx2 = sx(x2), cy2 = sy(y2);
    el("bzStem1").setAttribute("x2", String(cx1));
    el("bzStem1").setAttribute("y2", String(cy1));
    el("bzStem2").setAttribute("x2", String(cx2));
    el("bzStem2").setAttribute("y2", String(cy2));
    el("bzHandle1").setAttribute("cx", String(cx1));
    el("bzHandle1").setAttribute("cy", String(cy1));
    el("bzHandle2").setAttribute("cx", String(cx2));
    el("bzHandle2").setAttribute("cy", String(cy2));
    el("bzCurve").setAttribute("d", "M " + sx(0) + " " + sy(0) + " C " + cx1 + " " + cy1 + ", " + cx2 + " " + cy2 + ", " + sx(1) + " " + sy(1));
    var ae = bzToAeEase(bz);
    el("bEaseReadout").textContent = "Out " + ae.outInfluence + "% · In " + ae.inInfluence + "%";
    el("bBezierCss").textContent = "cubic-bezier(" + x1 + ", " + y1 + ", " + x2 + ", " + y2 + ")";
    document.querySelectorAll(".bz-quick").forEach(function (btn) {
      var parts = btn.getAttribute("data-bz").split(",").map(Number);
      var match = Math.abs(parts[0] - x1) < 0.01 && Math.abs(parts[1] - y1) < 0.01 && Math.abs(parts[2] - x2) < 0.01 && Math.abs(parts[3] - y2) < 0.01;
      btn.classList.toggle("on", match);
    });
  }

  function updateBetaReadouts() {
    var a = getBetaAnimRef();
    el("bValFromX").textContent = Math.round(a.fromX) + "px";
    el("bValFromY").textContent = Math.round(a.fromY) + "px";
    el("bValFromScale").textContent = Math.round(a.fromScale) + "%";
    el("bValFromRot").textContent = Math.round(a.fromRotation) + "°";
    el("bValFromRotX").textContent = Math.round(a.fromRotateX) + "°";
    el("bValFromOp").textContent = Math.round(a.fromOpacity) + "%";
    el("bValFromTrack").textContent = (a.fromTracking / 1000).toFixed(2) + "em";
    el("bValFromBlur").textContent = Math.round(a.fromBlur) + "px";
    el("bValFromSkew").textContent = Math.round(a.fromSkewX) + "°";
    el("bOverAmtWrap").classList.toggle("hidden", !a.useOvershoot);
    el("bValOverAmt").textContent = Math.round((a.overshootAmount || 0.2) * 100) + "%";
    renderBezierSvg(a.bezier);
  }

  function syncBetaFromCurrent() {
    var idx = getBetaTargetIndex();
    var layerCard = el("betaLayerCard");
    if (idx >= 0 && state.layers[idx]) {
      var L = state.layers[idx];
      layerCard.classList.remove("hidden");
      el("bLayerText").value = L.text || "";
      el("bLayerIn").value = L.inPoint;
      el("bLayerOut").value = L.outPoint;
      el("bLayerPosX").value = L.posX || 0;
      el("bLayerPosY").value = L.posY || 0;
      el("bLayerSize").value = L.fontSize || 96;
      el("betaPreviewText").textContent = String(L.text || t("Кинетика", "Kinetic")).slice(0, 22);
    } else {
      layerCard.classList.add("hidden");
      var sample = state.layers[0] ? String(state.layers[0].text || "").slice(0, 22) : t("Кинетика", "Kinetic");
      el("betaPreviewText").textContent = sample || t("Кинетика", "Kinetic");
    }
    var a = getBetaAnimRef();
    el("bInDur").value = a.inDuration;
    el("bOutDur").value = a.outDuration;
    el("bOutMode").value = a.outMode;
    el("bFromX").value = a.fromX;
    el("bFromY").value = a.fromY;
    el("bFromScale").value = a.fromScale;
    el("bFromRot").value = a.fromRotation;
    el("bFromRotX").value = a.fromRotateX;
    el("bFromOp").value = a.fromOpacity;
    el("bFromTrack").value = (a.fromTracking / 1000).toFixed(2);
    el("bFromBlur").value = a.fromBlur;
    el("bFromSkew").value = a.fromSkewX;
    el("bMaskReveal").checked = !!a.maskReveal;
    el("bIs3D").checked = !!a.is3D;
    el("bMotionBlur").checked = !!a.motionBlur;
    el("bUseOver").checked = !!a.useOvershoot;
    el("bOverAmt").value = a.overshootAmount;
    updateBetaReadouts();
  }

  function evalBezierPreview(tVal, bz) {
    var arr = (Array.isArray(bz) && bz.length === 4) ? bz : [0.16, 1, 0.3, 1];
    var x1 = isFinite(Number(arr[0])) ? Number(arr[0]) : 0.16;
    var y1 = isFinite(Number(arr[1])) ? Number(arr[1]) : 1;
    var x2 = isFinite(Number(arr[2])) ? Number(arr[2]) : 0.3;
    var y2 = isFinite(Number(arr[3])) ? Number(arr[3]) : 1;
    var x = clampNum(tVal, 0, 1);
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    function cx(u) { return ((1 - 3 * x2 + 3 * x1) * u + (3 * x2 - 6 * x1)) * u * u + 3 * x1 * u; }
    function cy(u) { return ((1 - 3 * y2 + 3 * y1) * u + (3 * y2 - 6 * y1)) * u * u + 3 * y1 * u; }
    function dx(u) { return (3 * (1 - 3 * x2 + 3 * x1) * u + 2 * (3 * x2 - 6 * x1)) * u + 3 * x1; }
    var u = x;
    for (var i = 0; i < 6; i++) {
      var err = cx(u) - x;
      if (Math.abs(err) < 0.0001) break;
      var d = dx(u);
      if (Math.abs(d) < 0.00001) break;
      u -= err / d;
    }
    var out = cy(clampNum(u, 0, 1));
    return isFinite(out) ? out : x;
  }

  function playBetaPreview(opts) {
    var node = el("betaPreviewText");
    if (!node) return;
    if (state.betaPreviewDebounce) {
      clearTimeout(state.betaPreviewDebounce);
      state.betaPreviewDebounce = 0;
    }
    var a = getBetaAnimRef();
    var bar = el("betaPreviewBar");
    animateTextNode(node, a, "betaPreviewRaf", {
      includeOut: !!(opts && opts.includeOut),
      barEl: bar
    });
  }

  function loadCustomPresets() {
    try {
      var raw = localStorage.getItem(CUSTOM_PRESETS_KEY) || localStorage.getItem(LEGACY_CUSTOM_PRESETS_KEY);
      if (raw) {
        var arr = JSON.parse(raw);
        if (Array.isArray(arr)) state.customPresets = arr;
      }
    } catch (e) {}
  }

  function saveCustomPresets() {
    try {
      localStorage.setItem(CUSTOM_PRESETS_KEY, JSON.stringify(state.customPresets));
    } catch (e) {}
  }

  function computeBucketClipRange(bucketLayers) {
    if (!bucketLayers || !bucketLayers.length) return null;
    var minLo = Infinity;
    var maxHi = -Infinity;
    for (var i = 0; i < bucketLayers.length; i++) {
      var lay = bucketLayers[i];
      if (lay.manualOnly) return null;
      var inP = Number(lay.inPoint);
      var outP = Number(lay.outPoint);
      var st = Number(lay.startTime) || 0;
      var stretch = Math.abs(Number(lay.stretch) || 100) / 100;
      if (!isFinite(inP) || !isFinite(outP) || outP <= inP || stretch <= 0.001) return null;
      var mLo = Math.max(0, (inP - st) / stretch);
      var mHi = Math.max(mLo, (outP - st) / stretch);
      if (mLo < minLo) minLo = mLo;
      if (mHi > maxHi) maxHi = mHi;
    }
    if (!isFinite(minLo) || !isFinite(maxHi) || maxHi <= minLo) return null;
    return {
      start: Number(Math.max(0, minLo - 0.15).toFixed(3)),
      end: Number((maxHi + 0.15).toFixed(3))
    };
  }

  function transcribeFileOnceLocal(mediaPath, model, lang, mode, maxWords, maxChars, clipRange, labelPrefix, progressBase, progressSpan, cb) {
    var paths = getEnginePaths();
    var pyArgs = [
      "-u",
      paths.scriptPath,
      mediaPath,
      "--model", model,
      "--lang", lang,
      "--mode", mode,
      "--max-words", String(maxWords),
      "--max-chars", String(maxChars),
      "--models-dir", paths.modelsDir
    ];
    if (clipRange && isFinite(clipRange.start) && isFinite(clipRange.end) && clipRange.end > clipRange.start) {
      pyArgs.push("--clip-start", String(clipRange.start), "--clip-end", String(clipRange.end));
    }
    runCmd(
      state.pythonExe,
      pyArgs,
      { idleTimeoutMs: 60000, totalTimeoutMs: 600000 },
      function (line) {
        try {
          var ev = JSON.parse(line);
          if (ev.type === "progress") {
            var p = progressBase + (typeof ev.pct === "number" ? (ev.pct / 100) * progressSpan : progressSpan * 0.5);
            setProgress(p, (labelPrefix ? labelPrefix + " · " : "") + (ev.detail || ev.stage), true);
          }
        } catch (e) {}
      },
      function (err, stdout) {
        if (err && err.message === "CANCELLED") {
          cb(new Error("CANCELLED"), null);
          return;
        }
        if (err && err.message === "TIMEOUT_IDLE") {
          cb(new Error(t("Whisper перестал отвечать (60с). Попробуйте модель tiny/base или нажмите «Стоп».", "Whisper stopped responding (60s). Try model tiny/base.")), null);
          return;
        }
        if (err && err.message === "TIMEOUT_TOTAL") {
          cb(new Error(t("Превышен лимит времени распознавания (10 мин).", "Transcription timeout exceeded (10 min).")), null);
          return;
        }
        var parsed = parseLastJson(stdout);
        if (parsed) {
          if (parsed.error === "ENGINE_MISSING") {
            cb(new Error("ENGINE_MISSING"), null);
            return;
          }
          if (parsed.error) {
            cb(new Error(parsed.error), null);
            return;
          }
          cb(null, parsed.segments || []);
          return;
        }
        cb(err || new Error(t("Некорректный ответ Whisper.", "Invalid Whisper response.")), null);
      }
    );
  }

  function transcribeFileOnceHttp(mediaPath, serverUrl, lang, mode) {
    var n = getNode();
    var fileBuf = n.fs.readFileSync(mediaPath);
    var fd = new FormData();
    fd.append("file", new Blob([fileBuf]), n.path.basename(mediaPath));
    fd.append("model", "whisper-1");
    fd.append("response_format", "verbose_json");
    if (lang !== "auto") fd.append("language", lang);
    return fetch(serverUrl, { method: "POST", body: fd })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        var list = (data.words && mode === "words") ? data.words : (data.segments || []);
        return list.map(function (it) {
          return {
            text: String(it.word || it.text || "").trim(),
            startTime: Number(it.start) || 0,
            endTime: Number(it.end) || (Number(it.start) + 0.4)
          };
        }).filter(function (c) { return c.text && c.endTime > c.startTime; });
      });
  }

  function runBatchTranscription(sources, engine, model, lang, mode, maxWords, maxChars, serverUrl) {
    // Group cut layers by unique file path so we only transcribe each media file ONCE!
    var uniqueOrder = [];
    var uniqueMap = {};
    sources.forEach(function (src) {
      var key = String(src.path || "").toLowerCase();
      if (!key) return;
      if (!uniqueMap[key]) {
        uniqueMap[key] = { path: src.path, name: src.name, layers: [] };
        uniqueOrder.push(key);
      }
      uniqueMap[key].layers.push(src);
    });

    if (!uniqueOrder.length) {
      showToast(t("Не найдено файлов для распознавания.", "No media files found."));
      return;
    }

    if (state.transcribeBusy) {
      showToast(t("Распознавание уже идёт — нажмите ⏹ для остановки.", "Already transcribing — click ⏹ to stop."));
      return;
    }
    state.transcribeBusy = true;
    state.jobCancelled = false;
    var retriedInstall = false;
    el("transcribeBtn").disabled = true;
    var allCues = [];
    var totalFiles = uniqueOrder.length;

    function finishAll(err) {
      state.transcribeBusy = false;
      state.jobCancelled = false;
      el("transcribeBtn").disabled = false;
      if (err) {
        setProgress(0, "", false);
        if (err.message === "CANCELLED") {
          setStatus(t("Остановлено", "Cancelled"));
          return;
        }
        showToast(err.message || String(err));
        setStatus(t("Ошибка", "Error"));
        return;
      }
      allCues.sort(function (a, b) { return a.startTime - b.startTime; });
      if (!allCues.length) {
        setProgress(0, "", false);
        showToast(t("Речь на выбранных отрезках не обнаружена.", "No speech found in selected cuts."));
        return;
      }
      var clipBounds = null;
      var realSources = sources.filter(function (s) { return !s.manualOnly && isFinite(s.inPoint) && isFinite(s.outPoint) && s.outPoint > s.inPoint; });
      if (realSources.length) {
        clipBounds = {
          lo: Math.min.apply(null, realSources.map(function (s) { return Number(s.inPoint); })),
          hi: Math.max.apply(null, realSources.map(function (s) { return Number(s.outPoint); }))
        };
      }
      cuesToLayers(allCues, false, clipBounds);
      setProgress(100, t("Создано субтитров: " + allCues.length, "Generated: " + allCues.length), true);
      setTimeout(function () { setProgress(0, "", false); }, 1400);
      switchView("layers");
      setStatus(
        sources.length > 1
          ? t("Готово: " + allCues.length + " шт. (" + sources.length + " слоёв)", "Done: " + allCues.length + " cues (" + sources.length + " layers)")
          : t("Готово: ", "Done: ") + allCues.length
      );
    }

    function nextFile(fi) {
      if (state.jobCancelled) {
        finishAll(new Error("CANCELLED"));
        return;
      }
      if (fi >= totalFiles) {
        finishAll(null);
        return;
      }
      var bucket = uniqueMap[uniqueOrder[fi]];
      var prefix = totalFiles > 1 ? ((fi + 1) + "/" + totalFiles) : "";
      var basePct = (fi / totalFiles) * 95;
      var spanPct = 95 / totalFiles;

      if (engine === "http-server") {
        setStatus(t("Отправка в сервер Whisper ", "Sending to Whisper server ") + prefix + "...");
        setProgress(basePct + 2, bucket.name, true);
        transcribeFileOnceHttp(bucket.path, serverUrl, lang, mode)
          .then(function (segs) {
            bucket.layers.forEach(function (lay) {
              var clipped = lay.manualOnly
                ? segs.map(function (c) { return { text: c.text, startTime: c.startTime, endTime: c.endTime }; })
                : clipCuesToLayer(segs, lay);
              allCues = allCues.concat(clipped);
            });
            nextFile(fi + 1);
          })
          .catch(function (e) { finishAll(e); });
        return;
      }

      var clipRange = computeBucketClipRange(bucket.layers);
      setStatus(t("Распознавание ", "Transcribing ") + (prefix ? prefix + " · " : "") + "(" + model + ")...");
      transcribeFileOnceLocal(bucket.path, model, lang, mode, maxWords, maxChars, clipRange, prefix, basePct, spanPct, function (err, segs) {
        if (err && err.message === "ENGINE_MISSING") {
          if (retriedInstall) {
            finishAll(new Error(t("Не удалось запустить faster-whisper после установки. Проверьте интернет или откройте 📂.", "faster-whisper still missing after install.")));
            return;
          }
          retriedInstall = true;
          state.engineReady = false;
          ensureEngineReady(model, function (instErr) {
            if (instErr) finishAll(instErr);
            else nextFile(fi);
          });
          return;
        }
        if (err) {
          finishAll(err);
          return;
        }
        bucket.layers.forEach(function (lay) {
          var clipped = lay.manualOnly
            ? (segs || []).map(function (c) { return { text: c.text, startTime: Number(c.startTime) || 0, endTime: Number(c.endTime) || 0.4 }; })
            : clipCuesToLayer(segs || [], lay);
          allCues = allCues.concat(clipped);
        });
        nextFile(fi + 1);
      });
    }

    nextFile(0);
  }

  /* ---- Wire UI events ---- */
  document.querySelectorAll(".nav-pill").forEach(function (btn) {
    btn.addEventListener("click", function () {
      switchView(btn.getAttribute("data-view"));
    });
  });

  el("settingsBtn").addEventListener("click", function () {
    el("settingsBar").classList.toggle("hidden");
  });
  el("closeSettingsBtn").addEventListener("click", function () {
    el("settingsBar").classList.add("hidden");
  });
  el("langRuBtn").addEventListener("click", function () { state.lang = "ru"; savePrefs(); applyLang(); checkEngineStatus(); });
  el("langEnBtn").addEventListener("click", function () { state.lang = "en"; savePrefs(); applyLang(); checkEngineStatus(); });
  el("setScaleRange").addEventListener("input", function () {
    state.btnScale = parseInt(el("setScaleRange").value, 10) || 100;
    applyBtnSize(); savePrefs();
  });
  el("setScaleMinus").addEventListener("click", function () { state.btnScale = Math.max(60, state.btnScale - 10); applyBtnSize(); savePrefs(); });
  el("setScalePlus").addEventListener("click", function () { state.btnScale = Math.min(200, state.btnScale + 10); applyBtnSize(); savePrefs(); });
  el("setScaleReset").addEventListener("click", function () { state.btnScale = 100; applyBtnSize(); savePrefs(); });
  el("chkCreateComp").addEventListener("change", function () { state.createComp = el("chkCreateComp").checked; savePrefs(); });
  el("chkCloseGaps").addEventListener("change", function () {
    state.closeGaps = el("chkCloseGaps").checked;
    savePrefs();
    if (state.closeGaps && state.layers.length > 1) {
      closeLayerGaps(state.layers, null);
      renderLayers();
    }
  });
  el("posModeSel").addEventListener("change", function () {
    state.autoArrange = el("posModeSel").value;
    if (state.autoArrange === "bottom") { state.posXPct = 50; state.posYPct = 82; }
    else if (state.autoArrange === "center") { state.posXPct = 50; state.posYPct = 50; }
    syncPosUi();
    savePrefs();
  });
  el("animStyleSel").addEventListener("change", function () {
    state.animStyle = el("animStyleSel").value;
    savePrefs();
    var p = state.presets.filter(function (x) { return x.id === (state.lastPreviewPresetId || state.activePresetId); })[0] || getActivePreset();
    if (p) playPresetPreview(p);
  });
  function setGlobalAnimSpeed(sp) {
    var val = (isFinite(Number(sp)) && Number(sp) > 0) ? Math.max(0.25, Math.min(4, Number(sp))) : 1;
    state.animSpeed = val;
    syncWordsAndSpeedUi();
    savePrefs();
    var p = state.presets.filter(function (x) { return x.id === (state.lastPreviewPresetId || state.activePresetId); })[0] || getActivePreset();
    if (p && !el("viewPresets").classList.contains("hidden")) playPresetPreview(p);
    if (!el("viewBeta").classList.contains("hidden")) playBetaPreview({ includeOut: true });
    setStatus(t("Скорость анимации: ", "Animation speed: ") + val + "×");
  }
  document.querySelectorAll(".speed-chip").forEach(function (btn) {
    btn.addEventListener("click", function () {
      setGlobalAnimSpeed(parseFloat(btn.getAttribute("data-speed")));
    });
  });
  el("betaSpeedSel").addEventListener("change", function () {
    setGlobalAnimSpeed(parseFloat(el("betaSpeedSel").value));
  });
  document.querySelectorAll(".words-chip").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var n = parseInt(btn.getAttribute("data-words"), 10) || 4;
      state.wordsPerLayer = n;
      syncWordsAndSpeedUi();
      savePrefs();
      if (state.layers.length) regroupLayersByWords(n);
    });
  });
  document.querySelectorAll(".layer-words-chip").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var n = parseInt(btn.getAttribute("data-words"), 10) || 4;
      regroupLayersByWords(n);
    });
  });
  el("maxWords").addEventListener("change", function () {
    var n = Math.max(1, Math.min(12, parseInt(el("maxWords").value, 10) || 4));
    state.wordsPerLayer = n;
    syncWordsAndSpeedUi();
    savePrefs();
  });
  el("cueMode").addEventListener("change", function () {
    if (el("cueMode").value === "words") {
      state.wordsPerLayer = 1;
    } else if (state.wordsPerLayer === 1) {
      state.wordsPerLayer = 4;
    }
    syncWordsAndSpeedUi();
    savePrefs();
  });
  el("posAspectBtn").addEventListener("click", function () {
    state.posVertical = !state.posVertical;
    syncPosUi();
    savePrefs();
  });
  el("chkSubShadow").addEventListener("change", function () { state.subShadow = el("chkSubShadow").checked; syncPosUi(); savePrefs(); });
  el("chkSubStroke").addEventListener("change", function () { state.subStroke = el("chkSubStroke").checked; syncPosUi(); savePrefs(); });
  el("chkSubBgBox").addEventListener("change", function () { state.subBgBox = el("chkSubBgBox").checked; syncPosUi(); savePrefs(); });
  document.querySelectorAll(".pos-cell").forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.posXPct = Number(btn.getAttribute("data-xp"));
      state.posYPct = Number(btn.getAttribute("data-yp"));
      state.autoArrange = (state.posXPct === 50 && state.posYPct === 50) ? "center" : (state.posXPct === 50 && state.posYPct === 82 ? "bottom" : "custom");
      syncPosUi();
      savePrefs();
    });
  });
  el("posXInput").addEventListener("change", function () {
    state.posXPct = Math.max(0, Math.min(100, Number(el("posXInput").value) || 0));
    state.autoArrange = "custom";
    syncPosUi();
    savePrefs();
  });
  el("posYInput").addEventListener("change", function () {
    state.posYPct = Math.max(0, Math.min(100, Number(el("posYInput").value) || 0));
    state.autoArrange = "custom";
    syncPosUi();
    savePrefs();
  });
  (function wirePosStageDrag() {
    var stage = el("posStage");
    var dragging = false;
    function applyPoint(ev) {
      var rect = stage.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      state.posXPct = Math.round(Math.max(0, Math.min(100, ((ev.clientX - rect.left) / rect.width) * 100)));
      state.posYPct = Math.round(Math.max(0, Math.min(100, ((ev.clientY - rect.top) / rect.height) * 100)));
      state.autoArrange = "custom";
      syncPosUi();
    }
    stage.addEventListener("mousedown", function (ev) { dragging = true; applyPoint(ev); });
    window.addEventListener("mousemove", function (ev) { if (dragging) applyPoint(ev); });
    window.addEventListener("mouseup", function () { if (dragging) { dragging = false; savePrefs(); } });
  })();
  el("grabPosAeBtn").addEventListener("click", function () {
    ensureHostLoaded(function () {
      cs.evalScript("ktGetSelectedPosition()", function (raw) {
        try {
          var res = JSON.parse(raw);
          if (!res || !res.ok) {
            showToast(t("Выделите слой в After Effects.", "Select a layer in After Effects."));
            return;
          }
          state.posXPct = res.xPct;
          state.posYPct = res.yPct;
          state.posVertical = !!res.isVertical;
          state.autoArrange = "custom";
          syncPosUi();
          savePrefs();
          setStatus(t("Позиция взята: ", "Position grabbed: ") + res.xPct + "%, " + res.yPct + "%");
        } catch (e) {
          showToast(t("Не удалось прочитать позицию слоя.", "Failed to read layer position."));
        }
      });
    });
  });

  function syncTrackUi() {
    var modeSel = el("trackModeSel");
    var offX = el("trackOffX");
    var offY = el("trackOffY");
    var chk3D = el("chkTrackMatch3D");
    if (modeSel) modeSel.value = state.trackMode || "snap";
    if (offX) {
      offX.value = String(state.trackOffX || 0);
      offX.disabled = (state.trackMode === "parent");
    }
    if (offY) {
      offY.value = String(state.trackOffY !== undefined ? state.trackOffY : -110);
      offY.disabled = (state.trackMode === "parent");
    }
    if (chk3D) chk3D.checked = state.trackMatch3D !== false;
  }

  function renderTrackTargetOptions() {
    var sel = el("trackTargetSel");
    if (!sel) return;
    sel.innerHTML = "";
    var noneOpt = document.createElement("option");
    noneOpt.value = "";
    noneOpt.textContent = t("— Без привязки —", "— Not attached —");
    sel.appendChild(noneOpt);
    var matchedValue = "";
    (state.trackTargets || []).forEach(function (L) {
      var opt = document.createElement("option");
      opt.value = String(L.index);
      var badges = [];
      if (L.isNull) badges.push("Null");
      if (L.is3D) badges.push("3D");
      if (L.hasKeys) badges.push("●");
      var prefix = badges.length ? "[" + badges.join("·") + "] " : "";
      opt.textContent = prefix + "#" + L.index + " " + L.name;
      sel.appendChild(opt);
      if (state.trackLayerName && L.name === state.trackLayerName && (!matchedValue || L.index === state.trackLayerIndex)) {
        matchedValue = String(L.index);
      } else if (!matchedValue && state.trackLayerIndex && L.index === state.trackLayerIndex) {
        matchedValue = String(L.index);
      }
    });
    sel.value = matchedValue;
    if (!matchedValue && state.trackLayerIndex) {
      state.trackLayerIndex = 0;
      state.trackLayerName = "";
    }
  }

  function refreshTrackTargets(silent) {
    ensureHostLoaded(function () {
      cs.evalScript("ktTrackTargets()", function (raw) {
        try {
          var res = JSON.parse(raw);
          if (!res || !res.ok) {
            state.trackTargets = [];
            renderTrackTargetOptions();
            if (!silent) showToast(t("Откройте композицию в After Effects.", "Open a composition in After Effects."));
            return;
          }
          state.trackTargets = res.layers || [];
          renderTrackTargetOptions();
          if (!silent) {
            setStatus(t("Найдено трек-слоёв: ", "Track targets found: ") + state.trackTargets.length);
          }
        } catch (e) {
          if (!silent) showToast(t("Не удалось получить список треков.", "Failed to load track layers."));
        }
      });
    });
  }

  el("refreshTrackBtn").addEventListener("click", function () { refreshTrackTargets(false); });
  el("trackTargetSel").addEventListener("change", function () {
    var idx = parseInt(el("trackTargetSel").value, 10) || 0;
    var found = null;
    for (var i = 0; i < (state.trackTargets || []).length; i++) {
      if (state.trackTargets[i].index === idx) { found = state.trackTargets[i]; break; }
    }
    state.trackLayerIndex = found ? found.index : 0;
    state.trackLayerName = found ? found.name : "";
    if (found && found.is3D) {
      state.trackMatch3D = true;
      syncTrackUi();
    }
    setStatus(found
      ? t("Привязка к: ", "Attach to: ") + found.name
      : t("Привязка отключена", "Tracking detached"));
  });
  el("grabTrackAeBtn").addEventListener("click", function () {
    ensureHostLoaded(function () {
      cs.evalScript("ktGetSelectedTrackTarget()", function (raw) {
        try {
          var res = JSON.parse(raw);
          if (!res || !res.ok) {
            showToast(res && res.error === "SSUB_LAYER"
              ? t("Выделите трек/Null слой, а не субтитр SSUB.", "Select a track/Null layer, not an SSUB subtitle.")
              : t("Выделите Null или слой трекинга в AE.", "Select a Null or tracked layer in AE."));
            return;
          }
          state.trackLayerIndex = res.index;
          state.trackLayerName = res.name;
          if (res.is3D) state.trackMatch3D = true;
          syncTrackUi();
          refreshTrackTargets(true);
          setStatus(t("Выбран трек: ", "Track selected: ") + res.name + (res.is3D ? " [3D]" : ""));
        } catch (e) {
          showToast(t("Не удалось прочитать выбранный слой.", "Failed to read selected layer."));
        }
      });
    });
  });
  el("trackModeSel").addEventListener("change", function () {
    state.trackMode = el("trackModeSel").value === "parent" ? "parent" : "snap";
    syncTrackUi();
    savePrefs();
  });
  el("trackOffX").addEventListener("change", function () {
    state.trackOffX = Number(el("trackOffX").value) || 0;
    savePrefs();
  });
  el("trackOffY").addEventListener("change", function () {
    state.trackOffY = isFinite(Number(el("trackOffY").value)) ? Number(el("trackOffY").value) : -110;
    savePrefs();
  });
  el("chkTrackMatch3D").addEventListener("change", function () {
    state.trackMatch3D = !!el("chkTrackMatch3D").checked;
    savePrefs();
  });
  el("themeModeSel").addEventListener("change", function () { state.themeMode = el("themeModeSel").value; syncAeHostTheme(); savePrefs(); });

  el("cancelJobBtn").addEventListener("click", function () {
    state.jobCancelled = true;
    if (state.activeChild) {
      killProcessTree(state.activeChild);
    }
    setProgress(0, "", false);
    state.engineBusy = false;
    state.transcribeBusy = false;
    el("installEngineBtn").disabled = false;
    el("transcribeBtn").disabled = false;
    setStatus(t("Остановлено", "Cancelled"));
  });
  el("presetReplayBtn").addEventListener("click", function () {
    var target = state.presets.filter(function (p) { return p.id === state.lastPreviewPresetId; })[0] || getActivePreset();
    playPresetPreview(target);
  });

  el("whisperModel").addEventListener("change", function () { checkEngineStatus(); });
  el("installEngineBtn").addEventListener("click", function () {
    var model = el("whisperModel").value;
    if (state.engineReady && state.modelCached) {
      checkEngineStatus();
    } else {
      ensureEngineReady(model, function () {});
    }
  });

  el("engineSelect").addEventListener("change", function () {
    var isHttp = el("engineSelect").value === "http-server";
    el("localOpts").classList.toggle("hidden", isHttp);
    el("serverOpts").classList.toggle("hidden", !isHttp);
    el("engineCard").classList.toggle("hidden", isHttp);
  });

  el("refreshLayersBtn").addEventListener("click", function () { refreshAeLayers(false); });
  el("pickAllAeBtn").addEventListener("click", function () {
    var usable = state.aeLayers.filter(function (L) { return L.hasFile; });
    if (!usable.length) return;
    var allChecked = usable.every(function (L) { return !!state.selectedAeIndices[L.index]; });
    var next = {};
    if (!allChecked) usable.forEach(function (L) { next[L.index] = true; });
    state.selectedAeIndices = next;
    renderAeLayerList("");
  });
  el("grabAeBtn").addEventListener("click", function () {
    grabSelectedSource(false);
  });

  el("transcribeBtn").addEventListener("click", function () {
    var sources = getCheckedAeSources();
    if (!sources.length) {
      var manualPath = el("mediaPath").value.trim();
      if (!manualPath) {
        showToast(t("Выберите слои в списке или нажмите «Взять из AE».", "Select layers in the list or click Grab from AE."));
        return;
      }
      sources = [{
        index: 0,
        name: manualPath.split(/[\\\\/]/).pop() || manualPath,
        path: manualPath,
        startTime: state.layerMeta.startTime || 0,
        stretch: state.layerMeta.stretch || 100,
        inPoint: 0,
        outPoint: 0,
        manualOnly: true
      }];
    }

    var engine = el("engineSelect").value;
    var model = el("whisperModel").value;
    var lang = el("whisperLang").value;
    var mode = el("cueMode").value;
    var maxWords = parseInt(el("maxWords").value, 10) || 4;
    var maxChars = parseInt(el("maxChars").value, 10) || 26;
    var serverUrl = el("serverUrl").value.trim();

    if (engine === "local-whisper") {
      if (!state.engineReady || !state.modelCached || !state.pythonExe) {
        ensureEngineReady(model, function (err) {
          if (!err) runBatchTranscription(sources, engine, model, lang, mode, maxWords, maxChars, serverUrl);
        });
      } else {
        runBatchTranscription(sources, engine, model, lang, mode, maxWords, maxChars, serverUrl);
      }
      return;
    }

    var n = getNode();
    if (!n) {
      showToast(t("Node.js отключён в manifest.xml.", "Node.js is disabled in manifest.xml."));
      return;
    }
    runBatchTranscription(sources, engine, model, lang, mode, maxWords, maxChars, serverUrl);
  });

  el("importFileInput").addEventListener("change", function (ev) {
    var file = ev.target.files && ev.target.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var content = String(reader.result || "");
      var lower = file.name.toLowerCase();
      var cues = [];
      if (lower.endsWith(".json")) {
        try {
          var j = JSON.parse(content);
          var arr = Array.isArray(j) ? j : (j.words || j.segments || []);
          cues = arr.map(function (r) {
            return {
              text: String(r.text || r.word || "").trim(),
              startTime: Number(r.startTime !== undefined ? r.startTime : r.start) || 0,
              endTime: Number(r.endTime !== undefined ? r.endTime : r.end) || 0.5
            };
          }).filter(function (c) { return c.text && c.endTime > c.startTime; });
        } catch (e) {}
      } else {
        cues = parseSrt(content);
      }
      if (!cues.length) {
        showToast(t("Не удалось загрузить тайминги.", "Failed to load timings."));
        return;
      }
      cuesToLayers(cues, false);
      switchView("layers");
      setStatus(t("Импортировано: ", "Imported: ") + cues.length);
    };
    reader.readAsText(file, "utf-8");
  });

  el("buildBtn").addEventListener("click", function () {
    if (!state.layers.length) {
      showToast(t("Сначала создайте или импортируйте субтитры.", "Generate or import subtitles first."));
      return;
    }
    var normalizedLayers = state.layers.map(function (L) {
      return {
        text: L.text,
        index: L.index,
        inPoint: L.inPoint,
        outPoint: L.outPoint,
        posX: L.posX || 0,
        posY: L.posY || 0,
        color: L.color,
        fontSize: L.fontSize,
        visible: L.visible !== false,
        anim: ensureAnimDefaults(L.anim)
      };
    });
    var payload = {
      lang: state.lang,
      compName: state.project ? state.project.name : "SSUB_Subtitles",
      width: state.project ? state.project.width : 1920,
      height: state.project ? state.project.height : 1080,
      fps: state.project ? state.project.fps : 30,
      duration: Math.max.apply(null, normalizedLayers.map(function (l) { return l.outPoint; }).concat([4])),
      fontName: state.project ? state.project.aeFontName : "Manrope-Bold",
      fontSize: state.project ? state.project.fontSize : 96,
      autoArrange: state.autoArrange || "bottom",
      posPoint: { xPct: state.posXPct, yPct: state.posYPct },
      animStyle: state.animStyle || "simple",
      animSpeed: (isFinite(Number(state.animSpeed)) && Number(state.animSpeed) > 0) ? Number(state.animSpeed) : 1,
      subShadow: state.subShadow !== false,
      subStroke: !!state.subStroke,
      subBgBox: !!state.subBgBox,
      closeGaps: state.closeGaps !== false,
      lineGap: state.project ? state.project.lineGap : 1.2,
      letterGap: state.project ? state.project.letterGap : 0.72,
      createComp: state.createComp === true,
      centerAnchor: state.project ? state.project.centerAnchor : true,
      useExpressions: state.project ? state.project.useExpressions : true,
      track: (state.trackLayerIndex > 0 || state.trackLayerName) ? {
        layerIndex: state.trackLayerIndex,
        layerName: state.trackLayerName,
        mode: state.trackMode || "snap",
        offsetX: Number(state.trackOffX) || 0,
        offsetY: isFinite(Number(state.trackOffY)) ? Number(state.trackOffY) : -110,
        match3D: state.trackMatch3D !== false
      } : null,
      layers: normalizedLayers
    };

    var escaped = JSON.stringify(payload).replace(/\\\\/g, "\\\\\\\\").replace(/'/g, "\\\\'");
    setStatus(t("Создание слоёв в After Effects...", "Building layers in After Effects..."));
    ensureHostLoaded(function () {
      cs.evalScript("ktGenerateFromJson('" + escaped + "')", function (result) {
        if (String(result).indexOf("ERR:") === 0) {
          showToast(result);
        }
        setStatus(result || t("Готово", "Done"));
      });
    });
  });

  function applyLoadedProjectData(data) {
    state.project = data.comp;
    loadCustomPresets();
    var basePresets = (data.presets || []).map(function (p) {
      return { id: p.id, name: p.name, category: p.category, anim: ensureAnimDefaults(p.anim) };
    });
    state.presets = basePresets.concat(state.customPresets);
    var savedExists = state.presets.some(function (p) { return p.id === state.activePresetId; });
    if (!savedExists) {
      state.activePresetId = state.presets[0] ? state.presets[0].id : "";
    }
    state.layers = (data.layers || []).map(function (l) {
      l.anim = ensureAnimDefaults(l.anim);
      return l;
    });
    el("chkCreateComp").checked = state.createComp;
    el("chkCloseGaps").checked = state.closeGaps;
    el("posModeSel").value = state.autoArrange;
    renderPresetCats();
    renderPresets();
    renderLayers();
    syncBetaFromCurrent();
  }

  function loadInitialData() {
    var n = getNode();
    if (n) {
      try {
        var jsonPath = n.path.resolve(cs.getExtensionPath() || "", "presets.json");
        if (n.fs.existsSync(jsonPath)) {
          applyLoadedProjectData(JSON.parse(n.fs.readFileSync(jsonPath, "utf8")));
          setStatus(t("Готово к работе", "Ready"));
          return;
        }
      } catch (e) {}
    }
    fetch("./presets.json")
      .then(function (res) { return res.json(); })
      .then(function (data) {
        applyLoadedProjectData(data);
        setStatus(t("Готово к работе", "Ready"));
      })
      .catch(function () {
        setStatus(t("Готово", "Ready"));
      });
  }

  /* ---- Wire Beta Animation Inspector events ---- */
  el("betaTargetSel").addEventListener("change", function () {
    state.betaTarget = el("betaTargetSel").value;
    syncBetaFromCurrent();
    updateBetaModeHint();
    playBetaPreview();
  });
  el("betaPlayBtn").addEventListener("click", function () { playBetaPreview({ includeOut: true }); });
  el("betaPreviewHint").addEventListener("click", function () {
    state.animStyle = "full";
    if (el("animStyleSel")) el("animStyleSel").value = "full";
    savePrefs();
    updateBetaModeHint();
    playBetaPreview();
    setStatus(t("Режим AE: Полная кинетика", "AE style: Full kinetic"));
  });
  el("betaApplyAllBtn").addEventListener("click", function () {
    var src = JSON.parse(JSON.stringify(getBetaAnimRef()));
    state.layers.forEach(function (L) { L.anim = JSON.parse(JSON.stringify(src)); });
    var preset = getActivePreset();
    if (preset) preset.anim = JSON.parse(JSON.stringify(src));
    setStatus(t("Анимация применена ко всем слоям", "Applied to all layers"));
    playBetaPreview();
  });
  el("betaResetBtn").addEventListener("click", function () {
    var preset = getActivePreset();
    if (!preset) return;
    var base = ensureAnimDefaults(preset.anim);
    var idx = getBetaTargetIndex();
    if (idx >= 0 && state.layers[idx]) state.layers[idx].anim = base;
    else state.layers.forEach(function (L) { L.anim = JSON.parse(JSON.stringify(base)); });
    syncBetaFromCurrent();
    updateBetaModeHint();
    playBetaPreview();
  });

  el("bLayerText").addEventListener("input", function () {
    var idx = getBetaTargetIndex();
    if (idx >= 0 && state.layers[idx]) {
      state.layers[idx].text = el("bLayerText").value;
      el("betaPreviewText").textContent = el("bLayerText").value.slice(0, 22) || t("Кинетика", "Kinetic");
      renderLayers();
      scheduleBetaPreview(140);
    }
  });
  el("bLayerIn").addEventListener("change", function () {
    var idx = getBetaTargetIndex();
    if (idx >= 0 && state.layers[idx]) {
      var v = Math.max(0, parseFloat(el("bLayerIn").value) || 0);
      state.layers[idx].inPoint = v;
      state.layers[idx].outPoint = Math.max(v + 0.15, state.layers[idx].outPoint);
      el("bLayerOut").value = state.layers[idx].outPoint;
      renderLayers();
      playBetaPreview();
    }
  });
  el("bLayerOut").addEventListener("change", function () {
    var idx = getBetaTargetIndex();
    if (idx >= 0 && state.layers[idx]) {
      state.layers[idx].outPoint = Math.max(state.layers[idx].inPoint + 0.15, parseFloat(el("bLayerOut").value) || 0.5);
      renderLayers();
      playBetaPreview({ includeOut: true });
    }
  });
  el("bLayerPosX").addEventListener("change", function () {
    var idx = getBetaTargetIndex();
    if (idx >= 0 && state.layers[idx]) {
      state.layers[idx].posX = parseFloat(el("bLayerPosX").value) || 0;
      playBetaPreview();
    }
  });
  el("bLayerPosY").addEventListener("change", function () {
    var idx = getBetaTargetIndex();
    if (idx >= 0 && state.layers[idx]) {
      state.layers[idx].posY = parseFloat(el("bLayerPosY").value) || 0;
      playBetaPreview();
    }
  });
  el("bLayerSize").addEventListener("change", function () {
    var idx = getBetaTargetIndex();
    if (idx >= 0 && state.layers[idx]) {
      state.layers[idx].fontSize = clampNum(parseFloat(el("bLayerSize").value) || 96, 16, 400);
      playBetaPreview();
    }
  });

  el("bInDur").addEventListener("change", function () { commitBetaAnimPatch({ inDuration: clampNum(parseFloat(el("bInDur").value) || 0.4, 0.05, 4) }); });
  el("bOutDur").addEventListener("change", function () { commitBetaAnimPatch({ outDuration: clampNum(parseFloat(el("bOutDur").value) || 0, 0, 4) }, { includeOut: true }); });
  el("bOutMode").addEventListener("change", function () { commitBetaAnimPatch({ outMode: el("bOutMode").value }, { includeOut: true }); });

  [
    ["bFromX", "fromX", 1],
    ["bFromY", "fromY", 1],
    ["bFromScale", "fromScale", 1],
    ["bFromRot", "fromRotation", 1],
    ["bFromRotX", "fromRotateX", 1],
    ["bFromOp", "fromOpacity", 1],
    ["bFromTrack", "fromTracking", 1000],
    ["bFromBlur", "fromBlur", 1],
    ["bFromSkew", "fromSkewX", 1],
    ["bOverAmt", "overshootAmount", 1]
  ].forEach(function (spec) {
    function applySlider(live) {
      var patch = {};
      var raw = parseFloat(el(spec[0]).value);
      patch[spec[1]] = spec[2] === 1000 ? Math.round((raw || 0) * 1000) : (isNaN(raw) ? 0 : raw);
      commitBetaAnimPatch(patch, { live: live });
    }
    el(spec[0]).addEventListener("input", function () { applySlider(true); });
    el(spec[0]).addEventListener("change", function () { applySlider(false); });
  });

  [
    ["bMaskReveal", "maskReveal"],
    ["bIs3D", "is3D"],
    ["bMotionBlur", "motionBlur"],
    ["bUseOver", "useOvershoot"]
  ].forEach(function (spec) {
    el(spec[0]).addEventListener("change", function () {
      var patch = {};
      patch[spec[1]] = !!el(spec[0]).checked;
      commitBetaAnimPatch(patch);
    });
  });

  /* ---- Interactive SVG Bezier handles (mouse-based for all CSXS versions) ---- */
  var draggingBz = null;
  function updateBzFromClient(clientX, clientY, which, live) {
    var svg = el("bezierSvg");
    var rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    var px = ((clientX - rect.left) / rect.width) * 200;
    var py = ((clientY - rect.top) / rect.height) * 128;
    var nx = Number(clampNum((px - 18) / 164, 0.02, 0.98).toFixed(2));
    var ny = Number(clampNum(1 - (py - 26) / 84, -0.35, 1.45).toFixed(2));
    var cur = getBetaAnimRef().bezier.slice();
    if (which === "p1") { cur[0] = nx; cur[1] = ny; }
    else { cur[2] = nx; cur[3] = ny; }
    commitBetaAnimPatch({ bezier: cur }, { live: !!live });
  }
  el("bzHandle1").addEventListener("mousedown", function (e) { e.preventDefault(); draggingBz = "p1"; });
  el("bzHandle2").addEventListener("mousedown", function (e) { e.preventDefault(); draggingBz = "p2"; });
  window.addEventListener("mousemove", function (e) {
    if (!draggingBz) return;
    updateBzFromClient(e.clientX, e.clientY, draggingBz, true);
  });
  window.addEventListener("mouseup", function () {
    if (draggingBz) {
      draggingBz = null;
      playBetaPreview();
    }
  });
  document.querySelectorAll(".bz-quick").forEach(function (btn) {
    btn.addEventListener("click", function () {
      var parts = btn.getAttribute("data-bz").split(",").map(Number);
      commitBetaAnimPatch({ bezier: parts });
    });
  });

  el("bSavePresetBtn").addEventListener("click", function () {
    var name = el("bNewPresetName").value.trim();
    if (!name) {
      showToast(t("Введите название пресета.", "Enter a preset name."));
      return;
    }
    var newPreset = {
      id: "custom-" + Date.now(),
      name: name,
      category: "kinetic",
      anim: JSON.parse(JSON.stringify(getBetaAnimRef()))
    };
    state.customPresets.push(newPreset);
    saveCustomPresets();
    state.presets.push(newPreset);
    state.activePresetId = newPreset.id;
    el("bNewPresetName").value = "";
    renderPresets();
    setStatus(t("Пресет сохранён: ", "Saved preset: ") + name);
  });

  /* ---- Power-user extras: Open engine folder, SRT export, timing shift, CAPS, Randomize, Ctrl+Enter ---- */
  el("openEngineDirBtn").addEventListener("click", function () {
    var n = getNode();
    var p = getEnginePaths();
    if (!n || !p) {
      showToast(t("Недоступно без Node.js.", "Unavailable without Node.js."));
      return;
    }
    ensureDir(p.root);
    try {
      if (process.platform === "win32") n.cp.spawn("explorer", [p.root], { detached: true });
      else if (process.platform === "darwin") n.cp.spawn("open", [p.root], { detached: true });
      else n.cp.spawn("xdg-open", [p.root], { detached: true });
      setStatus(t("Открыта папка движка", "Opened engine folder"));
    } catch (e) {
      showToast(p.root);
    }
  });

  function formatSrtTs(sec) {
    var s = Math.max(0, Number(sec) || 0);
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var ss = Math.floor(s % 60);
    var ms = Math.round((s - Math.floor(s)) * 1000);
    if (ms === 1000) { ms = 0; ss += 1; }
    function pad(v, w) { var str = String(v); while (str.length < w) str = "0" + str; return str; }
    return pad(h, 2) + ":" + pad(m, 2) + ":" + pad(ss, 2) + "," + pad(ms, 3);
  }

  function shiftAllLayers(delta) {
    if (!state.layers.length) return;
    state.layers.forEach(function (L) {
      var dur = Math.max(0.15, (Number(L.outPoint) || 0.5) - (Number(L.inPoint) || 0));
      L.inPoint = Number(Math.max(0, (Number(L.inPoint) || 0) + delta).toFixed(3));
      L.outPoint = Number((L.inPoint + dur).toFixed(3));
    });
    renderLayers();
    setStatus(t("Сдвиг тайминга: ", "Timing shifted: ") + (delta > 0 ? "+" : "") + delta.toFixed(1) + "s");
  }

  el("shiftMinusBtn").addEventListener("click", function () { shiftAllLayers(-0.1); });
  el("shiftPlusBtn").addEventListener("click", function () { shiftAllLayers(0.1); });

  var capsUpper = false;
  el("toggleCapsBtn").addEventListener("click", function () {
    if (!state.layers.length) return;
    capsUpper = !capsUpper;
    state.layers.forEach(function (L) {
      if (capsUpper) {
        if (L._origText === undefined) L._origText = L.text;
        L.text = String(L.text || "").toUpperCase();
      } else {
        L.text = L._origText !== undefined ? L._origText : String(L.text || "").toLowerCase();
      }
    });
    el("toggleCapsBtn").classList.toggle("on", capsUpper);
    renderLayers();
    syncBetaFromCurrent();
    setStatus(capsUpper ? t("Регистр: ВЕРХНИЙ", "Case: UPPER") : t("Регистр: обычный", "Case: normal"));
  });

  el("exportSrtBtn").addEventListener("click", function () {
    if (!state.layers.length) {
      showToast(t("Нет слоёв для экспорта SRT.", "No layers to export."));
      return;
    }
    var srt = state.layers.map(function (L, idx) {
      return (idx + 1) + "\\n" + formatSrtTs(L.inPoint) + " --> " + formatSrtTs(L.outPoint) + "\\n" + String(L.text || "");
    }).join("\\n\\n") + "\\n";
    var blob = new Blob([srt], { type: "text/plain;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "subtitles_ssub.srt";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    setStatus(t("Экспортирован файл .SRT", "Exported .SRT file"));
  });

  el("closeGapsBtn").addEventListener("click", function () {
    if (state.layers.length < 2) {
      showToast(t("Нужно минимум 2 слоя.", "Need at least 2 layers."));
      return;
    }
    closeLayerGaps(state.layers, null);
    renderLayers();
    setStatus(t("Пробелы между субтитрами убраны", "Gaps closed between subtitles"));
  });

  el("clearLayersBtn").addEventListener("click", function () {
    state.layers = [];
    renderLayers();
    syncBetaFromCurrent();
    setStatus(t("Список слоёв очищен", "Layer list cleared"));
  });

  el("betaRandomBtn").addEventListener("click", function () {
    var curves = [
      [0.16, 1, 0.3, 1],
      [0.12, 0.98, 0.2, 1],
      [0.22, 1.32, 0.36, 1],
      [0.34, 0.02, 0.18, 1]
    ];
    var outs = ["mirror", "slideUp", "fade"];
    var pick = function (arr) { return arr[Math.floor(Math.random() * arr.length)]; };
    var useSlide = Math.random() > 0.35;
    var patch = {
      fromX: useSlide && Math.random() > 0.65 ? Math.round((Math.random() * 2 - 1) * 90) : 0,
      fromY: useSlide ? Math.round((Math.random() > 0.25 ? 1 : -1) * (24 + Math.random() * 72)) : 0,
      fromScale: Math.random() > 0.4 ? Math.round(70 + Math.random() * 55) : 100,
      fromRotation: Math.random() > 0.65 ? Math.round((Math.random() * 2 - 1) * 14) : 0,
      fromRotateX: Math.random() > 0.72 ? Math.round((Math.random() > 0.5 ? 1 : -1) * (25 + Math.random() * 45)) : 0,
      fromOpacity: Math.random() > 0.25 ? 0 : 100,
      fromTracking: Math.random() > 0.6 ? Math.round((Math.random() * 0.28) * 1000) : 0,
      fromBlur: Math.random() > 0.45 ? Math.round(4 + Math.random() * 14) : 0,
      fromSkewX: Math.random() > 0.75 ? Math.round((Math.random() * 2 - 1) * 18) : 0,
      inDuration: Number((0.35 + Math.random() * 0.55).toFixed(2)),
      outDuration: Number((0.25 + Math.random() * 0.35).toFixed(2)),
      outMode: pick(outs),
      bezier: pick(curves).slice(),
      useOvershoot: Math.random() > 0.65,
      overshootAmount: Number((0.14 + Math.random() * 0.2).toFixed(2)),
      motionBlur: Math.random() > 0.4,
      is3D: false
    };
    if (patch.fromRotateX !== 0) patch.is3D = true;
    commitBetaAnimPatch(patch);
    syncBetaFromCurrent();
    setStatus(t("Случайная анимация сгенерирована", "Random animation generated"));
  });

  window.addEventListener("keydown", function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      el("buildBtn").click();
    }
  });

  loadPrefs();
  el("themeModeSel").value = state.themeMode;
  el("chkCreateComp").checked = state.createComp;
  el("chkCloseGaps").checked = state.closeGaps;
  el("posModeSel").value = state.autoArrange;
  syncPosUi();
  syncTrackUi();
  syncWordsAndSpeedUi();
  applyBtnSize();
  applyLang();
  syncAeHostTheme();
  cs.addEventListener("com.adobe.csxs.events.ThemeColorChanged", syncAeHostTheme);
  loadInitialData();
  refreshAeLayers(true);
  refreshTrackTargets(true);
  checkEngineStatus();
})();
`;
}

export function generatePresetsJson(
  comp: CompSettings,
  layers: TextLayerItem[],
  presets: KineticPreset[],
  sourceText: string,
  config: ExtensionConfig
): string {
  const fontObj = FONT_OPTIONS.find((f) => f.id === comp.fontFamily) || FONT_OPTIONS[0];
  const convertAnim = (anim: TextLayerItem['animation']) => {
    const ease = bezierToAeEase(anim.bezier);
    return {
      fromX: anim.fromX,
      fromY: anim.fromY,
      fromScale: anim.fromScale,
      fromRotation: anim.fromRotation,
      fromRotateX: anim.fromRotateX,
      fromOpacity: anim.fromOpacity,
      fromTracking: Math.round(anim.fromTracking * 1000),
      fromBlur: anim.fromBlur,
      fromSkewX: anim.fromSkewX,
      maskReveal: anim.maskReveal,
      is3D: anim.is3D,
      inDuration: Number(anim.inDuration.toFixed(3)),
      outDuration: Number(anim.outDuration.toFixed(3)),
      outMode: anim.outMode,
      bezier: [...anim.bezier],
      outInfluence: ease.outInfluence,
      inInfluence: ease.inInfluence,
      outSpeed: ease.outSpeed,
      inSpeed: ease.inSpeed,
      useOvershoot: anim.useOvershoot,
      overshootAmount: anim.overshootAmount,
      motionBlur: anim.motionBlur,
    };
  };

  return JSON.stringify(
    {
      pluginName: config.panelName,
      version: config.version,
      hostApiVersion: PLUGIN_HOST_VERSION,
      sourceText,
      comp: {
        name: comp.name,
        width: comp.width,
        height: comp.height,
        fps: comp.fps,
        duration: comp.duration,
        aeFontName: fontObj.aeFontName,
        fontSize: comp.fontSize,
        colorRgb: hexToAeRgb(comp.textColor),
        autoArrange: comp.autoArrange,
        lineGap: comp.lineGap,
        letterGap: comp.letterGap,
        createComp: config.createComp,
        centerAnchor: config.centerAnchor,
        useExpressions: config.useExpressions,
      },
      presets: presets.map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category,
        anim: convertAnim(p.animation),
      })),
      layers: layers.map((l) => ({
        text: l.text,
        index: l.index,
        inPoint: Number(l.startTime.toFixed(3)),
        outPoint: Number(l.endTime.toFixed(3)),
        posX: l.posX,
        posY: l.posY,
        color: hexToAeRgb(l.color || comp.textColor),
        fontSize: Math.round(comp.fontSize * (l.fontSizeScale || 1)),
        visible: l.visible,
        anim: convertAnim(l.animation),
      })),
    },
    null,
    2
  );
}

export function generateMitLicense(config: ExtensionConfig): string {
  const year = new Date().getFullYear();
  const holder = (config.author || config.panelName || 'SSUB').trim();
  return `MIT License

Copyright (c) ${year} ${holder} Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;
}

export function generateInstallBat(config: ExtensionConfig): string {
  const folderName = sanitizeId(config.extensionId).replace(/\./g, '_');
  const lines = [
    '@echo off',
    'chcp 65001 >nul',
    'setlocal EnableExtensions',
    '',
    `set "EXT_NAME=${config.panelName}"`,
    `set "EXT_FOLDER=${folderName}"`,
    'set "TARGET_DIR=C:\\Program Files (x86)\\Common Files\\Adobe\\CEP\\extensions\\%EXT_FOLDER%"',
    'set "SCRIPT_DIR=%~dp0"',
    'set "SILENT=0"',
    'if /I "%~1"=="/silent" set "SILENT=1"',
    'if /I "%~1"=="-s" set "SILENT=1"',
    '',
    ':: Auto-elevate to Administrator if needed',
    'net session >nul 2>&1',
    'if %errorlevel% neq 0 (',
    `    echo [${config.panelName}] Запрос прав администратора...`,
    '    if "%SILENT%"=="1" (',
    '        powershell -NoProfile -Command "Start-Process -FilePath \'%~f0\' -ArgumentList \'/silent\' -Verb RunAs"',
    '    ) else (',
    '        powershell -NoProfile -Command "Start-Process -FilePath \'%~f0\' -Verb RunAs"',
    '    )',
    '    exit /b',
    ')',
    '',
    ':: Detect source folder containing CSXS\\manifest.xml',
    'set "SRC_DIR="',
    'if exist "%SCRIPT_DIR%CSXS\\manifest.xml" (',
    '    set "SRC_DIR=%SCRIPT_DIR%"',
    ') else if exist "%SCRIPT_DIR%%EXT_FOLDER%\\CSXS\\manifest.xml" (',
    '    set "SRC_DIR=%SCRIPT_DIR%%EXT_FOLDER%\\"',
    ')',
    '',
    'if "%SILENT%"=="1" goto :do_install',
    '',
    'cls',
    'echo ================================================================',
    `echo   %EXT_NAME% v${config.version} — Установщик для Adobe After Effects`,
    'echo   Made with AI  ^|  MIT License',
    'echo ================================================================',
    'echo.',
    'if defined SRC_DIR (',
    '    echo   Найден пакет: %SRC_DIR%',
    ') else (',
    '    echo   [!] Папка %EXT_FOLDER% с CSXS\\manifest.xml не найдена рядом.',
    ')',
    'echo   Целевая папка: %TARGET_DIR%',
    'echo.',
    'echo   [1] Установить / обновить %EXT_NAME% + включить PlayerDebugMode',
    'echo   [2] Удалить %EXT_NAME% (модели Whisper останутся)',
    'echo   [3] Только включить PlayerDebugMode',
    'echo   [0] Выход',
    'echo.',
    'set /p "CHOICE=Выберите действие [1]: "',
    'if "%CHOICE%"=="" set "CHOICE=1"',
    'if "%CHOICE%"=="1" goto :do_install',
    'if "%CHOICE%"=="2" goto :do_uninstall',
    'if "%CHOICE%"=="3" goto :do_debug_only',
    'if "%CHOICE%"=="0" exit /b 0',
    'goto :do_install',
    '',
    ':do_debug_only',
    'call :enable_debug',
    'echo.',
    'echo [OK] PlayerDebugMode включён для CSXS.9 - CSXS.15.',
    'echo Перезапустите After Effects.',
    'echo.',
    'pause',
    'exit /b 0',
    '',
    ':do_uninstall',
    'echo.',
    `echo [${config.panelName}] Удаление %TARGET_DIR%...`,
    'if exist "%TARGET_DIR%" (',
    '    rmdir /s /q "%TARGET_DIR%"',
    '    echo [OK] Плагин удалён. Кэш Whisper в %%APPDATA%%\\SSUB\\engine сохранён.',
    ') else (',
    '    echo [i] Папка плагина не найдена — нечего удалять.',
    ')',
    'echo.',
    'pause',
    'exit /b 0',
    '',
    ':do_install',
    'echo.',
    'if not defined SRC_DIR (',
    '    echo [ОШИБКА] Не найдена папка %EXT_FOLDER% или файл CSXS\\manifest.xml.',
    `    echo Распакуйте весь архив ${config.panelName}_v*.zip и запустите install_ssub.bat из него.`,
    '    echo.',
    '    if "%SILENT%"=="0" pause',
    '    exit /b 1',
    ')',
    '',
    'call :enable_debug',
    '',
    `echo [${config.panelName}] Копирование файлов плагина...`,
    'if exist "%TARGET_DIR%" rmdir /s /q "%TARGET_DIR%"',
    'mkdir "%TARGET_DIR%" >nul 2>&1',
    'xcopy "%SRC_DIR%*" "%TARGET_DIR%\\" /E /I /Y /Q >nul',
    'if %errorlevel% neq 0 (',
    '    echo [ОШИБКА] Не удалось скопировать файлы. Закройте After Effects и повторите попытку.',
    '    echo.',
    '    if "%SILENT%"=="0" pause',
    '    exit /b 1',
    ')',
    '',
    'echo [OK] %EXT_NAME% успешно установлен!',
    'echo [OK] Путь: %TARGET_DIR%',
    'echo [OK] PlayerDebugMode включён для CSXS.9 - CSXS.15.',
    'echo.',
    'echo Дальнейшие шаги:',
    'echo   1. Перезапустите Adobe After Effects.',
    'echo   2. Откройте: Window ^> Extensions ^> %EXT_NAME%',
    'echo   3. На вкладке "Авто" нажмите "Скачать движок" при первом запуске.',
    'echo.',
    'if "%SILENT%"=="0" pause',
    'exit /b 0',
    '',
    ':enable_debug',
    `echo [${config.panelName}] Включение PlayerDebugMode...`,
    'for %%V in (9 10 11 12 13 14 15) do (',
    '    reg add "HKCU\\Software\\Adobe\\CSXS.%%V" /t REG_SZ /v PlayerDebugMode /d 1 /f >nul 2>&1',
    ')',
    'exit /b 0',
    '',
  ];
  return lines.join('\r\n');
}

export function generateInstallReadme(config: ExtensionConfig): string {
  const folderName = sanitizeId(config.extensionId).replace(/\./g, '_');
  return `# ${config.panelName} v${config.version} (Adobe After Effects CEP Extension)

![Version](https://img.shields.io/badge/version-${config.version}-2680eb)
![After Effects](https://img.shields.io/badge/After%20Effects-2020--2026%2B-9999ff)
![License](https://img.shields.io/badge/license-MIT-4ade80)
![Made with AI](https://img.shields.io/badge/made%20with-AI-f59e0b)

> **🤖 Сделано с помощью ИИ / Built with AI:** весь проект (интерфейс панели, ExtendScript-ядро, установщик и документация) создан с помощью искусственного интеллекта.

## Быстрая установка на Windows (1 клик)

1. Распакуйте весь архив \`${config.panelName}_v${config.version}.zip\`.
2. Запустите **\`install_ssub.bat\`** (скрипт сам запросит права администратора).
3. Нажмите **\`1\`** — плагин скопируется в \`Adobe/CEP/extensions/${folderName}\`, а \`PlayerDebugMode\` включится для \`CSXS.9–CSXS.15\`.
4. Перезапустите After Effects и откройте **Window → Extensions → ${config.panelName}**.

## Ручная установка

### 1. Скопируйте папку плагина
Перенесите папку \`${folderName}\` в директорию расширений Adobe CEP:

- **macOS**: \`/Library/Application Support/Adobe/CEP/extensions/${folderName}\`
- **Windows**: \`C:\\Program Files (x86)\\Common Files\\Adobe\\CEP\\extensions\\${folderName}\`

### 2. Включите режим отладки неподписанных расширений (PlayerDebugMode)

**macOS (Terminal):**
\`\`\`bash
defaults write com.adobe.CSXS.10 PlayerDebugMode 1
defaults write com.adobe.CSXS.11 PlayerDebugMode 1
defaults write com.adobe.CSXS.12 PlayerDebugMode 1
defaults write com.adobe.CSXS.13 PlayerDebugMode 1
defaults write com.adobe.CSXS.14 PlayerDebugMode 1
\`\`\`

**Windows (CMD):**
\`\`\`cmd
reg add HKCU\\Software\\Adobe\\CSXS.10 /t REG_SZ /v PlayerDebugMode /d 1 /f
reg add HKCU\\Software\\Adobe\\CSXS.11 /t REG_SZ /v PlayerDebugMode /d 1 /f
reg add HKCU\\Software\\Adobe\\CSXS.12 /t REG_SZ /v PlayerDebugMode /d 1 /f
reg add HKCU\\Software\\Adobe\\CSXS.13 /t REG_SZ /v PlayerDebugMode /d 1 /f
reg add HKCU\\Software\\Adobe\\CSXS.14 /t REG_SZ /v PlayerDebugMode /d 1 /f
\`\`\`

## Возможности
- **Автономный локальный Whisper** — при первом запуске панель сама скачает portable Python, \`faster-whisper\` и модель в \`%APPDATA%\\SSUB\\engine\` (Windows) или \`~/Library/Application Support/SSUB/engine\` (macOS).
- **Слов в одном слое (\`1–6\`)** — быстрый выбор и мгновенная переразбивка готовых субтитров без повторного распознавания.
- **Скорость анимации (\`0.5×–2×\`)** — работает в предпросмотре пресетов, вкладке «Тест» и в After Effects.
- **Позиция и читаемость** — по умолчанию снизу (\`50%, 82%\`), перетаскивание на сцене \`16:9 / 9:16\`, сетка \`3×3\`, кнопка **«Из AE»**, тень, обводка и авто-подложка.
- **Привязка к трекингу (персонажу)** — поддержка **3D Camera Tracker**, **Mocha AE**, **Lockdown** и **Null**.
- **Вкладка «Тест» (Beta)** — настройка входа/выхода, всех слайдеров анимации, маски снизу, 3D, Motion Blur, Overshoot и кривой Bezier с автоповтором предпросмотра.
- **Версионирование** — SemVer (\`version.json\` и \`CHANGELOG.md\`).

## Лицензия
Распространяется по лицензии **[MIT License](LICENSE)**. Проект создан с помощью ИИ и предоставляется «как есть» (AS IS).
`;
}

export async function downloadCepZipBundle(
  comp: CompSettings,
  layers: TextLayerItem[],
  presets: KineticPreset[],
  sourceText: string,
  config: ExtensionConfig,
  changelog: VersionEntry[] = PLUGIN_CHANGELOG,
  buildHash = ''
): Promise<string> {
  const zip = new JSZip();
  const folderName = sanitizeId(config.extensionId).replace(/\./g, '_');
  const safePanelName = config.panelName.replace(/[^a-zA-Z0-9_-]+/g, '_') || 'SSUB';
  const root = zip.folder(folderName);
  if (!root) throw new Error('Failed to create zip folder');

  const readmeContent = generateInstallReadme(config);
  const licenseContent = generateMitLicense(config);
  const installBatContent = generateInstallBat(config);

  // Put 1-click installer, README, and LICENSE at ZIP root for GitHub Releases & easy unzipping
  zip.file('install_ssub.bat', installBatContent);
  zip.file('README.md', readmeContent);
  zip.file('LICENSE', licenseContent);

  root.file('CSXS/manifest.xml', generateManifestXml(config));
  root.file('.debug', generateDebugXml(config));
  root.file('index.html', generateCepIndexHtml(config));
  root.file('style.css', generateCepStyleCss());
  root.file('js/CSInterface.js', generateCSInterfaceJs());
  root.file('js/main.js', generateCepMainJs());
  root.file('jsx/host.jsx', generateHostScriptJsx(comp, layers, config, false));
  root.file('presets.json', generatePresetsJson(comp, layers, presets, sourceText, config));
  root.file('version.json', generateVersionJson(config, changelog, buildHash));
  root.file('CHANGELOG.md', generateChangelogMd(config, changelog));
  root.file('scripts/transcribe_whisper.py', generateTranscribeWhisperPy());
  root.file('scripts/install_whisper.bat', generateInstallWhisperBat());
  root.file('scripts/install_whisper.sh', generateInstallWhisperSh());
  root.file('README.md', readmeContent);
  root.file('LICENSE', licenseContent);

  const blob = await zip.generateAsync({ type: 'blob' });
  const filename = `${safePanelName}_v${config.version}.zip`;
  triggerDownload(blob, filename);
  return filename;
}

export function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadTextFile(content: string, filename: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  triggerDownload(blob, filename);
}

export function sanitizeJsxEscapeHelper(str: string): string {
  return escapeJsxString(str);
}
