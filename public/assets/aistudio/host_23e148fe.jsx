// WaveTools host script (ExtendScript, ES3). ASCII only on purpose:
// all user-visible text lives in the panel; this file returns codes + numbers.
//
// Public API (called from the panel through CSInterface.evalScript, always
// receives ONE argument: a JSON string, returns a JSON string):
//   WaveTools.apply(json)   - apply a curve to the selected keyframes
//   WaveTools.bounce(json)  - add a bounce expression to the selected properties
//   WaveTools.anchor(json)  - move the anchor point of selected layers (position is compensated)
//   WaveTools.applyPreset(json) - apply an .ffx animation preset to the selected layers
//   WaveTools.savePresetDialog(json) - open AE's "Save Animation Preset" dialog
//   WaveTools.findRecentPreset(json) - newest saved .ffx in the User Presets folders
//   WaveTools.inspect(json) - report current selection (properties / keys)

var WaveTools = (function () {

    var MIN_INF = 0.1;
    var MAX_INF = 100;

    /* ------------------------------------------------------------ JSON */

    function esc(s) {
        return String(s)
            .replace(/\\/g, "\\\\").replace(/"/g, "\\\"")
            .replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t");
    }

    function stringify(v) {
        var t = typeof v, i, parts, k;
        if (v === null || v === undefined) { return "null"; }
        if (t === "number") { return isFinite(v) ? String(v) : "null"; }
        if (t === "boolean") { return v ? "true" : "false"; }
        if (t === "string") { return "\"" + esc(v) + "\""; }
        if (v instanceof Array) {
            parts = [];
            for (i = 0; i < v.length; i++) { parts.push(stringify(v[i])); }
            return "[" + parts.join(",") + "]";
        }
        parts = [];
        for (k in v) {
            if (v.hasOwnProperty(k)) { parts.push("\"" + esc(k) + "\":" + stringify(v[k])); }
        }
        return "{" + parts.join(",") + "}";
    }

    function parse(s) { return eval("(" + s + ")"); }

    function fail(code, detail) {
        return stringify({ ok: false, error: code, detail: detail || "" });
    }

    function errText(e) {
        return String(e) + (e && e.line ? " (line " + e.line + ")" : "");
    }

    /* ------------------------------------------------------ selection */

    function getComp() {
        var c = (app.project) ? app.project.activeItem : null;
        if (c && (c instanceof CompItem)) { return c; }
        return null;
    }

    function selectedLeafProps(comp) {
        var sp = comp.selectedProperties, out = [], i, p;
        for (i = 0; i < sp.length; i++) {
            p = sp[i];
            if (p.propertyType === PropertyType.PROPERTY) { out.push(p); }
        }
        return out;
    }

    function isCurveCapable(p) {
        var t = p.propertyValueType;
        return t === PropertyValueType.OneD ||
            t === PropertyValueType.TwoD ||
            t === PropertyValueType.ThreeD ||
            t === PropertyValueType.TwoD_SPATIAL ||
            t === PropertyValueType.ThreeD_SPATIAL ||
            t === PropertyValueType.COLOR;
    }

    function sortedSelectedKeys(p) {
        var raw = p.selectedKeys, out = [], i;
        for (i = 0; i < raw.length; i++) { out.push(raw[i]); }
        out.sort(function (a, b) { return a - b; });
        return out;
    }

    /* ------------------------------------------------------- helpers */

    function clampInf(v) {
        if (v < MIN_INF) { return MIN_INF; }
        if (v > MAX_INF) { return MAX_INF; }
        return v;
    }

    // Average speed of segment a -> b, per easing dimension.
    // Spatial properties: one value (path-length approximated by the chord).
    function avgSpeeds(p, a, b, nd) {
        var vA = p.keyValue(a), vB = p.keyValue(b);
        var dt = p.keyTime(b) - p.keyTime(a);
        var out = [], d, s;
        if (dt <= 0) { return null; }
        if (typeof vA === "number") { return [(vB - vA) / dt]; }
        if (p.isSpatial) {
            s = 0;
            for (d = 0; d < vA.length; d++) { s += (vB[d] - vA[d]) * (vB[d] - vA[d]); }
            return [Math.sqrt(s) / dt];
        }
        for (d = 0; d < nd; d++) {
            out.push((d < vA.length) ? (vB[d] - vA[d]) / dt : 0);
        }
        return out;
    }

    function makeEases(p, a, b, inf, spd, nd) {
        var avg = avgSpeeds(p, a, b, nd), arr = [], d, k;
        if (!avg) { return null; }
        for (d = 0; d < nd; d++) {
            k = (d < avg.length) ? d : 0;
            arr.push(new KeyframeEase(spd * avg[k], clampInf(inf)));
        }
        return arr;
    }

    function allZero(arr) {
        var i;
        for (i = 0; i < arr.length; i++) { if (Math.abs(arr[i]) > 1e-9) { return false; } }
        return true;
    }

    function sameArr(a, b) {
        var i;
        if (!a || !b || a.length !== b.length) { return false; }
        for (i = 0; i < a.length; i++) { if (Math.abs(a[i] - b[i]) > 1e-6) { return false; } }
        return true;
    }

    // Changing interpolation type on a spatial property can touch spatial
    // tangents. Snapshot them and restore only if they actually changed.
    function snapSpatial(p, i) {
        if (!p.isSpatial) { return null; }
        try {
            return {
                tin: p.keyInSpatialTangent(i), tout: p.keyOutSpatialTangent(i),
                auto: p.keySpatialAutoBezier(i), cont: p.keySpatialContinuous(i)
            };
        } catch (e) { return null; }
    }

    function restoreSpatial(p, i, s) {
        if (!s) { return; }
        try {
            if (!sameArr(p.keyInSpatialTangent(i), s.tin) || !sameArr(p.keyOutSpatialTangent(i), s.tout)) {
                p.setSpatialTangentsAtKey(i, s.tin, s.tout);
                p.setSpatialAutoBezierAtKey(i, s.auto);
                p.setSpatialContinuousAtKey(i, s.cont);
            }
        } catch (e) { /* leave as is */ }
    }

    /* --------------------------------------------------------- apply */

    function applyKey(p, i, doIn, doOut, curve, warn) {
        var inType = p.keyInInterpolationType(i);
        var outType = p.keyOutInterpolationType(i);
        var want = KeyframeInterpolationType.BEZIER;   // keys are always Easy Ease (Bezier)
        var newIn = doIn ? want : inType;
        var newOut = doOut ? want : outType;
        var snap = snapSpatial(p, i);
        var curIn, curOut, arrIn, arrOut, nd;

        if (newIn !== inType || newOut !== outType) {
            p.setInterpolationTypeAtKey(i, newIn, newOut);
        }

        {
            curIn = p.keyInTemporalEase(i);
            curOut = p.keyOutTemporalEase(i);
            arrIn = curIn;
            arrOut = curOut;
            if (doIn) {
                nd = curIn.length;
                arrIn = makeEases(p, i - 1, i, curve.inInf, curve.inSpd, nd);
                if (!arrIn) { warn("ZERO_DURATION"); arrIn = curIn; }
                else if (allZero([].concat(avgSpeeds(p, i - 1, i, nd)))) { warn("SAME_VALUES"); }
            }
            if (doOut) {
                nd = curOut.length;
                arrOut = makeEases(p, i, i + 1, curve.outInf, curve.outSpd, nd);
                if (!arrOut) { warn("ZERO_DURATION"); arrOut = curOut; }
            }
            p.setTemporalEaseAtKey(i, arrIn, arrOut);

            // setTemporalEaseAtKey may flip an untouched Linear/Hold side to Bezier: restore.
            if (p.keyInInterpolationType(i) !== newIn || p.keyOutInterpolationType(i) !== newOut) {
                p.setInterpolationTypeAtKey(i, newIn, newOut);
            }
        }
        restoreSpatial(p, i, snap);
    }

    function applyToProp(p, sel, curve, warn) {
        var n = p.numKeys, isSel = {}, j, i, hasPrev, hasNext, doOut, doIn, done = 0;

        for (j = 0; j < sel.length; j++) { isSel[sel[j]] = true; }

        for (j = 0; j < sel.length; j++) {
            i = sel[j];
            hasPrev = !!isSel[i - 1];
            hasNext = !!isSel[i + 1];
            // Run of selected keys: every segment between neighbours gets the curve.
            // Isolated key: shape both its handles using the neighbouring segments.
            doOut = hasNext || (!hasPrev && i < n);
            doIn = hasPrev || (!hasNext && i > 1);
            if (!doOut && !doIn) { warn("NO_NEIGHBOR"); continue; }
            applyKey(p, i, doIn, doOut, curve, warn);
            done++;
        }
        if (p.isSpatial) { warn("SPATIAL_APPROX"); }
        return done;
    }

    function apply(json) {
        var d, comp, props, p, i, sel, targets = [], result, warnings = {}, keys = 0, skipped = 0, curve;

        function warn(code) { warnings[code] = (warnings[code] || 0) + 1; }

        try { d = parse(json); } catch (e) { return fail("BAD_PAYLOAD", errText(e)); }

        comp = getComp();
        if (!comp) { return fail("NO_COMP"); }

        props = selectedLeafProps(comp);
        if (props.length === 0) { return fail("NO_PROPS"); }
        for (i = 0; i < props.length; i++) {
            p = props[i];
            if (p.numKeys < 1) { continue; }
            if (!isCurveCapable(p)) { skipped++; continue; }
            sel = sortedSelectedKeys(p);
            if (sel.length > 0) { targets.push({ prop: p, keys: sel }); }
        }
        if (targets.length === 0) {
            return fail(skipped > 0 ? "UNSUPPORTED" : "NO_KEYS", String(skipped));
        }

        curve = d.curve;
        app.beginUndoGroup("WaveTools: Apply Curve");
        try {
            for (i = 0; i < targets.length; i++) {
                keys += applyToProp(targets[i].prop, targets[i].keys, curve, warn);
            }
            if (skipped > 0) { warnings.UNSUPPORTED = skipped; }
            result = stringify({ ok: true, props: targets.length, keys: keys, warn: warnings });
        } catch (e2) {
            result = fail("EXCEPTION", errText(e2));
        } finally {
            app.endUndoGroup();
        }
        return result;
    }

    /* -------------------------------------------------------- bounce */

    function lastKeyHasNoVelocity(p) {
        var n = p.numKeys, e, i;
        try {
            if (p.keyInInterpolationType(n) !== KeyframeInterpolationType.BEZIER) {
                return p.keyInInterpolationType(n) === KeyframeInterpolationType.HOLD;
            }
            e = p.keyInTemporalEase(n);
            for (i = 0; i < e.length; i++) { if (Math.abs(e[i].speed) > 1e-6) { return false; } }
            return true;
        } catch (err) { return false; }
    }

    function bounce(json) {
        var d, comp, props, i, p, ready = [], conflicts = [], unsupported = 0, fewKeys = 0;
        var targets, applied = 0, weak = 0, errors = 0, result, cur;

        try { d = parse(json); } catch (e) { return fail("BAD_PAYLOAD", errText(e)); }
        if (!d.expression) { return fail("BAD_PAYLOAD", "no expression"); }

        comp = getComp();
        if (!comp) { return fail("NO_COMP"); }

        props = selectedLeafProps(comp);
        if (props.length === 0) { return fail("NO_PROPS"); }

        for (i = 0; i < props.length; i++) {
            p = props[i];
            if (!p.canSetExpression) { unsupported++; continue; }
            if (p.numKeys < 2) { fewKeys++; continue; }
            cur = p.expression;
            if (cur && cur !== d.expression) { conflicts.push(p); } else { ready.push(p); }
        }

        if (d.dryRun) {
            return stringify({
                ok: true, dry: true, total: props.length, ready: ready.length,
                conflicts: conflicts.length, unsupported: unsupported, fewKeys: fewKeys
            });
        }

        targets = ready.concat(d.replace ? conflicts : []);
        if (targets.length === 0) {
            return stringify({
                ok: false, error: "NO_TARGETS", unsupported: unsupported,
                fewKeys: fewKeys, conflicts: conflicts.length
            });
        }

        app.beginUndoGroup("WaveTools: Add Bounce");
        try {
            for (i = 0; i < targets.length; i++) {
                p = targets[i];
                p.expression = d.expression;
                p.expressionEnabled = true;
                if (p.expressionError && p.expressionError !== "") { errors++; continue; }
                if (lastKeyHasNoVelocity(p)) { weak++; }
                applied++;
            }
            result = stringify({
                ok: true, applied: applied, weak: weak, errors: errors,
                unsupported: unsupported, fewKeys: fewKeys,
                keptExisting: d.replace ? 0 : conflicts.length
            });
        } catch (e2) {
            result = fail("EXCEPTION", errText(e2));
        } finally {
            app.endUndoGroup();
        }
        return result;
    }

    /* -------------------------------------------------------- anchor */

    function rad(deg) { return deg * Math.PI / 180; }

    function rotX(v, a) { var c = Math.cos(rad(a)), s = Math.sin(rad(a)); return [v[0], v[1] * c - v[2] * s, v[1] * s + v[2] * c]; }
    function rotY(v, a) { var c = Math.cos(rad(a)), s = Math.sin(rad(a)); return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]; }
    function rotZ(v, a) { var c = Math.cos(rad(a)), s = Math.sin(rad(a)); return [v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2]]; }

    function setVal(prop, t, val) {
        if (prop.numKeys > 0) { prop.setValueAtTime(t, val); } else { prop.setValue(val); }
    }

    function val(prop, t) { return prop.valueAtTime(t, false); }

    // Moves the anchor point to (ax, ay) = 0 / 0.5 / 1 of the layer bounds and
    // compensates the position, so the layer does not move on screen.
    function anchorLayer(L, t, ax, ay) {
        var tr, anc, pos, scl, r, three, a, na, s, v, p, np, rx, ry, rz, o, pp;
        try {
            tr = L.property("ADBE Transform Group");
            anc = tr.property("ADBE Anchor Point");
            scl = tr.property("ADBE Scale");
            pos = tr.property("ADBE Position");
            r = L.sourceRectAtTime(t, false);
        } catch (e) { return false; }
        if (!anc || !scl || !r) { return false; }
        three = !!L.threeDLayer;
        a = val(anc, t);
        na = [r.left + ax * r.width, r.top + ay * r.height, three ? a[2] : 0];
        s = val(scl, t);
        v = [(na[0] - a[0]) * s[0] / 100, (na[1] - a[1]) * s[1] / 100, 0];
        if (three) {
            o = val(tr.property("ADBE Orientation"), t);
            v = rotX(v, o[0]); v = rotY(v, o[1]); v = rotZ(v, o[2]);
            v = rotX(v, val(tr.property("ADBE Rotate X"), t));
            v = rotY(v, val(tr.property("ADBE Rotate Y"), t));
            v = rotZ(v, val(tr.property("ADBE Rotate Z"), t));
        } else {
            v = rotZ(v, val(tr.property("ADBE Rotate Z"), t));
        }
        try {
            if (pos.dimensionsSeparated) {
                pp = [tr.property("ADBE Position_0"), tr.property("ADBE Position_1")];
                setVal(pp[0], t, val(pp[0], t) + v[0]);
                setVal(pp[1], t, val(pp[1], t) + v[1]);
                if (three) { pp = tr.property("ADBE Position_2"); setVal(pp, t, val(pp, t) + v[2]); }
            } else {
                p = val(pos, t);
                np = three ? [p[0] + v[0], p[1] + v[1], p[2] + v[2]] : [p[0] + v[0], p[1] + v[1]];
                setVal(pos, t, np);
            }
            setVal(anc, t, three ? na : [na[0], na[1]]);
        } catch (e2) { return false; }
        return true;
    }

    function anchor(json) {
        var d, comp, layers, i, n = 0, result;
        try { d = parse(json); } catch (e) { return fail("BAD_PAYLOAD", errText(e)); }
        comp = getComp();
        if (!comp) { return fail("NO_COMP"); }
        layers = comp.selectedLayers;
        if (!layers || layers.length === 0) { return fail("NO_LAYERS"); }
        app.beginUndoGroup("WaveTools: Anchor Point");
        try {
            for (i = 0; i < layers.length; i++) {
                if (anchorLayer(layers[i], comp.time, d.ax, d.ay)) { n++; }
            }
            result = stringify({ ok: true, layers: n });
        } catch (e3) {
            result = fail("EXCEPTION", errText(e3));
        } finally {
            app.endUndoGroup();
        }
        return result;
    }

    /* ------------------------------------------------- animation preset */

    // Applies an .ffx animation preset to every selected layer (one undo step).
    function applyPreset(json) {
        var d, comp, layers, i, f, ok = 0, failed = 0, result;
        try { d = parse(json); } catch (e) { return fail("BAD_PAYLOAD", errText(e)); }
        if (!d.path) { return fail("BAD_PAYLOAD", "no path"); }
        f = new File(d.path);
        if (!f.exists) { return fail("NO_FILE", d.path); }
        comp = getComp();
        if (!comp) { return fail("NO_COMP"); }
        layers = comp.selectedLayers;
        if (!layers || layers.length === 0) { return fail("NO_LAYERS"); }
        app.beginUndoGroup("WaveTools: Text Preset");
        try {
            for (i = 0; i < layers.length; i++) {
                try { layers[i].applyPreset(f); ok++; } catch (e1) { failed++; }
            }
            result = stringify({ ok: ok > 0, applied: ok, failed: failed });
        } catch (e2) {
            result = fail("EXCEPTION", errText(e2));
        } finally {
            app.endUndoGroup();
        }
        return result;
    }

    // Opens After Effects' own "Save Animation Preset" dialog for the selected layer / properties.
    // (There is no scripting method that writes an .ffx; 3075 is the menu command id of that dialog.)
    function savePresetDialog() {
        var comp = getComp();
        if (!comp) { return fail("NO_COMP"); }
        if (comp.selectedLayers.length === 0 && comp.selectedProperties.length === 0) { return fail("NO_SELECTION"); }
        try { app.executeCommand(cmdId(["Save Animation Preset...", "Save Animation Preset\u2026", "Сохранить набор настроек анимации...", "Сохранить набор настроек анимации\u2026"]) || 3075); } catch (e) { return fail("EXCEPTION", errText(e)); }
        return stringify({ ok: true });
    }

    // Newest .ffx written after `since` (ms since 1970) in After Effects' "User Presets" folders.
    function findRecentPreset(json) {
        var d, roots = [], i, j, k, best = null, bestT = 0, dirs, f, files, sub, t;
        try { d = parse(json); } catch (e) { return fail("BAD_PAYLOAD", errText(e)); }
        function addAdobe(base) {
            var a = new Folder(base + "/Adobe"), subs, n;
            if (!a.exists) { return; }
            subs = a.getFiles();
            for (n = 0; n < subs.length; n++) {
                if (subs[n] instanceof Folder && String(subs[n].name).indexOf("After Effects") === 0) { roots.push(subs[n]); }
            }
        }
        addAdobe(Folder.myDocuments.fsName);
        addAdobe(Folder.userData.fsName);
        for (i = 0; i < roots.length; i++) {
            dirs = [roots[i]];
            sub = roots[i].getFiles();
            for (j = 0; j < sub.length; j++) { if (sub[j] instanceof Folder) { dirs.push(sub[j]); } }
            for (j = 0; j < dirs.length; j++) {
                f = new Folder(dirs[j].fsName + "/User Presets");
                if (!f.exists) { if (String(dirs[j].name) === "User Presets") { f = dirs[j]; } else { continue; } }
                files = f.getFiles("*.ffx");
                for (k = 0; k < files.length; k++) {
                    t = files[k].modified ? files[k].modified.getTime() : 0;
                    if (t >= d.since && t > bestT) { best = files[k]; bestT = t; }
                }
            }
        }
        return stringify({ ok: true, path: best ? best.fsName : "" });
    }

    /* ------------------------------------------------------- inspect */

    function inspect() {
        var comp, props, i, p, nProps = 0, nKeys = 0, k;
        try {
            comp = getComp();
            if (!comp) { return stringify({ ok: true, comp: false, props: 0, keys: 0 }); }
            props = selectedLeafProps(comp);
            for (i = 0; i < props.length; i++) {
                p = props[i];
                if (p.numKeys < 1) { continue; }
                k = p.selectedKeys.length;
                if (k > 0) { nProps++; nKeys += k; }
            }
            return stringify({ ok: true, comp: true, props: nProps, keys: nKeys, selected: props.length });
        } catch (e) {
            return fail("EXCEPTION", errText(e));
        }
    }


    /* ------------------------------------------------------- subtitles */

    // The audio for subtitles: the selected layer's source file (or the first audio layer of the comp).
    function subsSource(json) {
        var comp = getComp(), layers, L = null, i, f;
        if (!comp) { return fail("NO_COMP"); }
        layers = comp.selectedLayers;
        function usable(l) { try { return l.hasAudio && l.source && l.source.file && l.source.file.exists; } catch (e) { return false; } }
        for (i = 0; i < layers.length && !L; i++) { if (usable(layers[i])) { L = layers[i]; } }
        for (i = 1; i <= comp.numLayers && !L; i++) { if (usable(comp.layer(i))) { L = comp.layer(i); } }
        if (!L) { return fail("NO_AUDIO"); }
        f = L.source.file;
        return stringify({ ok: true, path: f.fsName, name: L.name, startTime: L.startTime, stretch: L.stretch,
            inPoint: L.inPoint, outPoint: L.outPoint, width: comp.width, height: comp.height });
    }

    // segs: [{ t0, t1, text }] in comp time. One text layer per phrase, centred, at y% of the height.
    function subsCreate(json) {
        var d, comp, i, sg, lay, td, prop, made = 0, anim = null, style = null, keepTime;
        try { d = parse(json); } catch (e) { return fail("BAD_PAYLOAD", errText(e)); }
        comp = getComp();
        if (!comp) { return fail("NO_COMP"); }
        if (!d.segs || !d.segs.length) { return fail("NO_TEXT"); }
        if (d.anim) { anim = new File(d.anim); if (!anim.exists) { anim = null; } }
        if (d.style) { style = new File(d.style); if (!style.exists) { style = null; } }
        keepTime = comp.time;
        app.beginUndoGroup("WaveTools: Subtitles");
        try {
            for (i = d.segs.length - 1; i >= 0; i--) {
                sg = d.segs[i];
                lay = comp.layers.addText(sg.text);
                lay.name = String(sg.text).replace(/[\r\n]+/g, " ");
                prop = lay.property("ADBE Text Properties").property("ADBE Text Document");
                td = prop.value;
                td.resetCharStyle();
                td.fontSize = d.fontSize || 80;
                td.applyFill = true;
                td.fillColor = d.color || [1, 1, 1];
                td.justification = ParagraphJustification.CENTER_JUSTIFY;
                prop.setValue(td);
                lay.property("ADBE Transform Group").property("ADBE Position").setValue([comp.width / 2, comp.height * (d.y || 85) / 100]);
                lay.inPoint = sg.t0;
                lay.outPoint = Math.max(sg.t1, sg.t0 + comp.frameDuration);
                if (style || anim) {
                    lay.selected = true;
                    comp.time = sg.t0;                       // presets put their keys at the current time
                    if (style) { try { lay.applyPreset(style); } catch (e1) {} }
                    if (anim) { try { lay.applyPreset(anim); } catch (e2) {} }
                    lay.selected = false;
                }
                made++;
            }
        } catch (e3) {
            app.endUndoGroup();
            return fail("EXCEPTION", errText(e3));
        }
        comp.time = keepTime;
        app.endUndoGroup();
        return stringify({ ok: true, made: made });
    }

    /* -------------------------------------------------------- counter */

    // d: { expression, duration, ease: 'ease'|'out'|'linear' }. Text layers get the slider "WT Counter"
    // (0 -> 100 over duration from the current time) and the expression on Source Text.
    // The counter changes width while counting. Two things keep it centred whatever the text settings are:
    // centre justification (point text grows equally to both sides) and an anchor point that always sits in
    // the horizontal middle of the text box (covers paragraph/box text and any leftover offsets).
    // Position is compensated once, so nothing jumps when Apply is pressed.
    function keepCentred(L, st, t) {
        var tr = L.property("ADBE Transform Group"), pos = tr.property("ADBE Position"), ap = tr.property("ADBE Anchor Point");
        var sc, r0, r1, td, p, a, cx0, k;
        try {
            st.expressionEnabled = false;
            r0 = L.sourceRectAtTime(t, false);
            a = ap.valueAtTime(t, false);
            if (ap.expression !== "" && ap.expressionEnabled) { a = [0, a[1]]; }   // old Wave Tools anchor expression
            cx0 = r0.left + r0.width / 2;                                        // visual centre now (layer space)
            td = st.value;
            if (td.justification !== ParagraphJustification.CENTER_JUSTIFY) {
                td.justification = ParagraphJustification.CENTER_JUSTIFY;
                if (st.numKeys > 0) { st.setValueAtTime(t, td); } else { st.setValue(td); }
            }
            r1 = L.sourceRectAtTime(t, false);
            if (ap.numKeys > 0) { for (k = ap.numKeys; k >= 1; k--) { ap.removeKey(k); } }
            ap.expression = "// Wave Tools counter: anchor in the middle of the text, so it stays centred\n" +
                "var r = sourceRectAtTime(time, false);\nvalue[0] = r.left + r.width / 2;\nvalue;";
            ap.expressionEnabled = true;
            // before: centre was at (cx0 - a[0]) from Position; after: exactly at Position -> move Position by that
            sc = tr.property("ADBE Scale").valueAtTime(t, false);
            if (!pos.dimensionsSeparated && pos.numKeys === 0) {
                p = pos.value; p[0] += (cx0 - a[0]) * sc[0] / 100; pos.setValue(p);
            }
        } catch (e) {}
    }

    function counter(json) {
        var d, comp, layers, i, L, fx, sl, st, t0, t1, done = 0, skipped = 0, k, inE, outE;
        try { d = parse(json); } catch (e) { return fail("BAD_PAYLOAD", errText(e)); }
        comp = getComp();
        if (!comp) { return fail("NO_COMP"); }
        layers = comp.selectedLayers;
        if (!layers || layers.length === 0) { return fail("NO_LAYERS"); }
        t0 = comp.time; t1 = t0 + Math.max(comp.frameDuration, Number(d.duration) || 2);
        app.beginUndoGroup("WaveTools: Counter");
        try {
            for (i = 0; i < layers.length; i++) {
                L = layers[i];
                st = null;
                try { st = L.property("ADBE Text Properties").property("ADBE Text Document"); } catch (e0) { st = null; }
                if (!st) { skipped++; continue; }
                fx = L.property("ADBE Effect Parade");
                sl = fx.property("WT Counter");
                if (!sl) { sl = fx.addProperty("ADBE Slider Control"); sl.name = "WT Counter"; }
                sl = sl.property(1);
                while (sl.numKeys > 0) { sl.removeKey(1); }
                sl.setValueAtTime(t0, 0);
                sl.setValueAtTime(t1, 100);
                if (d.ease === "linear") {
                    for (k = 1; k <= 2; k++) { sl.setInterpolationTypeAtKey(k, KeyframeInterpolationType.LINEAR); }
                } else {
                    inE = new KeyframeEase(0, d.ease === "out" ? 33.33 : 33.33);
                    outE = new KeyframeEase(0, d.ease === "out" ? 0.1 : 33.33);
                    sl.setTemporalEaseAtKey(1, [outE], [outE]);
                    sl.setTemporalEaseAtKey(2, [new KeyframeEase(0, d.ease === "out" ? 85 : 33.33)], [inE]);
                }
                keepCentred(L, st, comp.time);
                st.expression = String(d.expression);
                st.expressionEnabled = true;
                done++;
            }
        } catch (e1) {
            app.endUndoGroup();
            return fail("EXCEPTION", errText(e1));
        }
        app.endUndoGroup();
        if (!done) { return fail("NO_TEXT"); }
        return stringify({ ok: true, done: done, skipped: skipped });
    }

    /* ------------------------------------- subtitles: pick a layer from a list */

    // Layers of the active comp that can be transcribed (audio, or a pre-comp), top to bottom.
    function subsLayers(json) {
        var comp = getComp(), out = [], i, L, kind, sel = 0;
        if (!comp) { return fail("NO_COMP"); }
        for (i = 1; i <= comp.numLayers; i++) {
            L = comp.layer(i); kind = "";
            try {
                if (L.source instanceof CompItem) { kind = "comp"; }
                else if (L.hasAudio) { kind = L.hasVideo ? "video" : "audio"; }
            } catch (e) { kind = ""; }
            if (!kind) { continue; }
            if (L.selected && !sel) { sel = L.index; }
            out.push({ index: L.index, name: L.name, kind: kind, inPoint: L.inPoint, outPoint: L.outPoint });
        }
        return stringify({ ok: true, comp: comp.name, selected: sel, layers: out });
    }

    // Select only this layer (the subtitle engine works on the selection).
    function subsSelect(json) {
        var d, comp, i;
        try { d = parse(json); } catch (e) { return fail("BAD_PAYLOAD", errText(e)); }
        comp = getComp();
        if (!comp) { return fail("NO_COMP"); }
        for (i = 1; i <= comp.numLayers; i++) { comp.layer(i).selected = (i === d.index); }
        return stringify({ ok: true });
    }

    /* ------------------------------------------- shape layer from a layer's outline */

    function cmdId(names) {
        var i, id;
        for (i = 0; i < names.length; i++) { try { id = app.findMenuCommandId(names[i]); if (id) { return id; } } catch (e) {} }
        return 0;
    }

    // Masks of `src` -> one new shape layer (a filled path per mask), same transform/parent, so it sits exactly on top.
    function masksToShape(comp, src) {
        var masks = src.property("ADBE Mask Parade"), sh, root, i, grp, pth, fill, tr, str, n = masks.numProperties, k;
        sh = comp.layers.addShape();
        sh.name = src.name + " Shape";
        root = sh.property("ADBE Root Vectors Group");
        // all outlines in one group with an Even-Odd fill: holes (letters, rings) stay empty
        grp = root.addProperty("ADBE Vector Group");
        grp.name = "Outline";
        for (i = 1; i <= n; i++) {
            pth = grp.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Group");
            pth.name = masks.property(i).name;
            pth.property("ADBE Vector Shape").setValue(masks.property(i).property("ADBE Mask Shape").value);
        }
        fill = grp.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Fill");
        fill.property("ADBE Vector Fill Color").setValue([1, 1, 1, 1]);
        try { fill.property("ADBE Vector Fill Rule").setValue(2); } catch (eRule) {}
        // the same transform as the source -> mask coordinates (source layer space) land in the same place
        tr = ["ADBE Anchor Point", "ADBE Position", "ADBE Scale", "ADBE Rotate Z"];
        str = src.property("ADBE Transform Group"); 
        if (src.parent) { sh.parent = src.parent; }
        for (k = 0; k < tr.length; k++) {
            try { sh.property("ADBE Transform Group").property(tr[k]).setValue(str.property(tr[k]).value); } catch (e) {}
        }
        sh.moveBefore(src);
        sh.inPoint = src.inPoint; sh.outPoint = src.outPoint;
        for (i = n; i >= 1; i--) { masks.property(i).remove(); }
        return sh;
    }

    // optional: new shape layers become 3D with extrusion (needs the Advanced 3D / Cinema 4D renderer)
    function make3D(comp, layers, depth) {
        var i, r, g, rs;
        try {
            rs = comp.renderers || [];
            for (i = 0; i < rs.length; i++) { if (/advanced 3d/i.test(rs[i])) { r = rs[i]; } }
            if (!r) { for (i = 0; i < rs.length; i++) { if (/cinema 4d|c4d/i.test(rs[i])) { r = rs[i]; } } }
            if (r && comp.renderer !== r) { comp.renderer = r; }
        } catch (e) {}
        for (i = 0; i < layers.length; i++) {
            try {
                layers[i].threeDLayer = true;
                g = layers[i].property("ADBE Extrsn Options Group");
                if (g) { g.property("ADBE Extrsn Depth").setValue(depth); }
            } catch (e2) {}
        }
    }

    function shapeFromLayer(json) {
        var comp = getComp(), L, before, id, made, i, isText, isVector, d = {}, old = [], fresh = [];
        try { d = parse(json || "{}"); } catch (e0) { d = {}; }
        if (!comp) { return fail("NO_COMP"); }
        if (!comp.selectedLayers.length) { return fail("NO_LAYERS"); }
        L = comp.selectedLayers[0];
        for (i = 1; i <= comp.numLayers; i++) { comp.layer(i).selected = (comp.layer(i) === L); }
        isText = !!L.property("ADBE Text Properties");
        isVector = false;
        try { isVector = L.source && L.source.mainSource && L.source.mainSource.file && /\.(ai|eps|pdf|svg)$/i.test(L.source.mainSource.file.name); } catch (e) {}
        before = comp.numLayers;
        for (i = 1; i <= comp.numLayers; i++) { old.push(comp.layer(i)); }
        app.beginUndoGroup("WaveTools: Shape from Layer");
        try {
            if (isText) {
                id = cmdId(["Create Shapes from Text", "Создать фигуры из текста"]) || 3781;   // Layer > Create > Create Shapes from Text
                app.executeCommand(id);
            } else if (isVector) {
                id = cmdId(["Create Shapes from Vector Layer", "Создать фигуры из векторного слоя"]) || 3973;
                app.executeCommand(id);
            } else {
                // raster (video / png): After Effects' own Auto-trace (its dialog opens, press OK), then masks -> shape.
                // Auto-trace puts the masks on the layer itself or (with "Apply to new layer") on a new solid.
                var masksBefore = L.property("ADBE Mask Parade").numProperties, holder = null, j2, isNew;
                id = cmdId(["Auto-trace...", "Auto-Trace...", "Автотрассировка...", "Автотрассировка…"]);
                if (!id) { app.endUndoGroup(); return fail("NO_AUTOTRACE"); }
                app.executeCommand(id);
                for (i = 1; i <= comp.numLayers && !holder; i++) {
                    isNew = true;
                    for (j2 = 0; j2 < old.length; j2++) { if (old[j2] === comp.layer(i)) { isNew = false; break; } }
                    if (isNew) { try { if (comp.layer(i).property("ADBE Mask Parade").numProperties > 0) { holder = comp.layer(i); } } catch (e5) {} }
                }
                if (!holder && L.property("ADBE Mask Parade").numProperties > masksBefore) { holder = L; }
                if (!holder) { app.endUndoGroup(); return fail("CANCELLED"); }
                var shp = masksToShape(comp, holder);
                if (holder !== L) { shp.moveBefore(L); holder.remove(); }
                shp.name = L.name + " Shape";
            }
            if (d.threeD) {
                for (i = 1; i <= comp.numLayers; i++) {
                    var isOld = false, j;
                    for (j = 0; j < old.length; j++) { if (old[j] === comp.layer(i)) { isOld = true; break; } }
                    if (!isOld) { fresh.push(comp.layer(i)); }
                }
                make3D(comp, fresh, Number(d.depth) || 20);
            }
        } catch (e2) { app.endUndoGroup(); return fail("EXCEPTION", errText(e2)); }
        app.endUndoGroup();
        made = comp.numLayers - before;
        return stringify({ ok: made > 0, made: made, kind: isText ? "text" : (isVector ? "vector" : "raster") });
    }

    return { shapeFromLayer: shapeFromLayer, subsLayers: subsLayers, subsSelect: subsSelect, counter: counter, subsSource: subsSource, subsCreate: subsCreate, apply: apply, bounce: bounce, anchor: anchor, applyPreset: applyPreset, savePresetDialog: savePresetDialog, findRecentPreset: findRecentPreset, inspect: inspect, _stringify: stringify };
})();
