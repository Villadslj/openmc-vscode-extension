/*
 * Shared 2D mesh heatmap rendering for OpenMC webviews. Exposes a global
 * `OpenMCMesh` object. Used by the statepoint mesh-tally view and the weight
 * window viewer.
 *
 * Mesh objects follow the MeshInfo shape produced by the extension:
 *   { type, dimension: [nx, ny, nz], lowerLeft, upperRight, width, grids: [[...], [...], [...]] }
 *
 * Heatmap state objects hold:
 *   values[b][a], nA, nB, axisA, axisB, colorScale ('linear' | 'logarithmic'),
 *   zoom, centerA, centerB (the viewport, in element units) and `plot` (set when drawn).
 */
(function (global) {
    'use strict';

    // Viridis-like colour anchors (perceptually uniform, colour-blind friendly)
    const COLORMAP = [
        [68, 1, 84], [72, 40, 120], [62, 74, 137], [49, 104, 142],
        [38, 130, 142], [31, 158, 137], [53, 183, 121], [109, 205, 89],
        [180, 222, 44], [253, 231, 37]
    ];
    const MAX_ZOOM = 64;

    function formatCoord(value) {
        if (!isFinite(value)) return 'n/a';
        const abs = Math.abs(value);
        if (abs !== 0 && (abs < 0.01 || abs >= 10000)) return value.toExponential(2);
        return value.toFixed(2);
    }

    function meshDims(mesh) {
        const d = mesh.dimension || [];
        return [
            Number(d[0]) || 0,
            d.length > 1 ? (Number(d[1]) || 0) : 1,
            d.length > 2 ? (Number(d[2]) || 0) : 1
        ];
    }

    function elementWidth(mesh, axis, idx, dims) {
        if (mesh.grids && mesh.grids[axis] && mesh.grids[axis].length > idx + 1) {
            return mesh.grids[axis][idx + 1] - mesh.grids[axis][idx];
        }
        if (mesh.width && isFinite(mesh.width[axis])) {
            return mesh.width[axis];
        }
        if (mesh.lowerLeft && mesh.upperRight && isFinite(mesh.lowerLeft[axis]) && isFinite(mesh.upperRight[axis]) && dims[axis] > 0) {
            return (mesh.upperRight[axis] - mesh.lowerLeft[axis]) / dims[axis];
        }
        return NaN;
    }

    function elementLow(mesh, axis, idx, dims) {
        if (mesh.grids && mesh.grids[axis] && mesh.grids[axis].length > idx) {
            return mesh.grids[axis][idx];
        }
        if (mesh.lowerLeft && isFinite(mesh.lowerLeft[axis])) {
            const w = elementWidth(mesh, axis, idx, dims);
            if (isFinite(w)) return mesh.lowerLeft[axis] + idx * w;
        }
        return NaN;
    }

    function coordinateAt(mesh, axis, position, dims) {
        const bounded = Math.max(0, Math.min(dims[axis], position));
        if (bounded === dims[axis]) {
            const last = dims[axis] - 1;
            return elementLow(mesh, axis, last, dims) + elementWidth(mesh, axis, last, dims);
        }
        const idx = Math.floor(bounded);
        const low = elementLow(mesh, axis, idx, dims);
        const width = elementWidth(mesh, axis, idx, dims);
        return low + (bounded - idx) * width;
    }

    function heatmapRange(state) {
        let min = Infinity;
        let max = -Infinity;
        let minPositive = Infinity;
        for (let b = 0; b < state.nB; b++) {
            for (let a = 0; a < state.nA; a++) {
                const v = state.values[b][a];
                if (!isFinite(v)) continue;
                if (v < min) min = v;
                if (v > max) max = v;
                if (v > 0 && v < minPositive) minPositive = v;
            }
        }
        return { min: min, max: max, minPositive: minPositive };
    }

    function colorFor(fraction) {
        const f = Math.max(0, Math.min(1, fraction));
        const pos = f * (COLORMAP.length - 1);
        const lo = Math.floor(pos);
        const hi = Math.min(COLORMAP.length - 1, lo + 1);
        const t = pos - lo;
        const c = [0, 1, 2].map(function (i) {
            return Math.round(COLORMAP[lo][i] + (COLORMAP[hi][i] - COLORMAP[lo][i]) * t);
        });
        return 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')';
    }

    function normalizedValue(value, range, logScale) {
        if (!isFinite(value)) return null;
        if (logScale) {
            if (value <= 0 || !isFinite(range.minPositive)) return null;
            const lo = Math.log10(range.minPositive);
            const hi = Math.log10(range.max > 0 ? range.max : range.minPositive);
            if (hi <= lo) return 0.5;
            return (Math.log10(value) - lo) / (hi - lo);
        }
        if (range.max <= range.min) return 0.5;
        return (value - range.min) / (range.max - range.min);
    }

    function clampViewport(state) {
        const width = state.nA / state.zoom;
        const height = state.nB / state.zoom;
        state.centerA = Math.max(width / 2, Math.min(state.nA - width / 2, state.centerA));
        state.centerB = Math.max(height / 2, Math.min(state.nB - height / 2, state.centerB));
    }

    /** Zooms the viewport by `factor` around an anchor point (element units). Returns false if nothing changed. */
    function zoom(state, factor, anchorA, anchorB) {
        if (!state || !isFinite(factor) || factor <= 0) return false;
        const oldZoom = state.zoom || 1;
        const newZoom = Math.max(1, Math.min(MAX_ZOOM, oldZoom * factor));
        const oldWidth = state.nA / oldZoom;
        const oldHeight = state.nB / oldZoom;
        const newWidth = state.nA / newZoom;
        const newHeight = state.nB / newZoom;
        const targetA = isFinite(anchorA) ? anchorA : state.centerA;
        const targetB = isFinite(anchorB) ? anchorB : state.centerB;
        state.centerA = targetA + (state.centerA - targetA) * (newWidth / oldWidth);
        state.centerB = targetB + (state.centerB - targetB) * (newHeight / oldHeight);
        state.zoom = newZoom;
        clampViewport(state);
        return true;
    }

    function resetZoom(state) {
        if (!state) return;
        state.zoom = 1;
        state.centerA = state.nA / 2;
        state.centerB = state.nB / 2;
    }

    /** Keeps the zoom/centre of `previous` if it shows the same plane, otherwise resets it. */
    function carryViewport(state, previous) {
        const same = previous && previous.axisA === state.axisA && previous.axisB === state.axisB &&
            previous.nA === state.nA && previous.nB === state.nB;
        state.zoom = same ? previous.zoom : 1;
        state.centerA = same ? previous.centerA : state.nA / 2;
        state.centerB = same ? previous.centerB : state.nB / 2;
        return state;
    }

    function drawColorBar(ctx, margin, plotHeight, cssWidth, range, logScale, fg, border) {
        const barWidth = 16;
        const barX = cssWidth - margin.right + 20;
        const barY = margin.top;
        const steps = 64;
        for (let i = 0; i < steps; i++) {
            const fraction = i / (steps - 1);
            ctx.fillStyle = colorFor(fraction);
            const h = plotHeight / steps;
            ctx.fillRect(barX, barY + plotHeight - (i + 1) * h, barWidth, h + 1);
        }
        ctx.strokeStyle = border;
        ctx.strokeRect(barX, barY, barWidth, plotHeight);

        ctx.fillStyle = fg;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const lo = logScale ? range.minPositive : range.min;
        const hi = range.max;
        const labels = 5;
        for (let i = 0; i < labels; i++) {
            const f = i / (labels - 1);
            let value;
            if (logScale) {
                if (!isFinite(lo) || !isFinite(hi) || lo <= 0 || hi <= 0) {
                    value = NaN;
                } else {
                    value = Math.pow(10, Math.log10(lo) + f * (Math.log10(hi) - Math.log10(lo)));
                }
            } else {
                value = lo + f * (hi - lo);
            }
            const y = barY + plotHeight - f * plotHeight;
            ctx.fillText(isFinite(value) ? value.toExponential(2) : 'n/a', barX + barWidth + 4, y);
        }
    }

    function cellAt(state, canvas, event) {
        const rect = canvas.getBoundingClientRect();
        const x = event.clientX - rect.left;
        const y = event.clientY - rect.top;
        const plot = state.plot;
        if (!plot || x < plot.left || x > plot.left + plot.width || y < plot.top || y > plot.top + plot.height) {
            return null;
        }
        return {
            x: x,
            y: y,
            posA: plot.startA + (x - plot.left) / plot.cellW,
            posB: plot.endB - (y - plot.top) / plot.cellH
        };
    }

    function attachInteraction(canvas, state, view) {
        const tooltip = view.tooltip;
        canvas.onmousemove = function (event) {
            if (!tooltip) return;
            const hit = cellAt(state, canvas, event);
            if (!hit) {
                tooltip.style.display = 'none';
                return;
            }
            const a = Math.max(0, Math.min(state.nA - 1, Math.floor(hit.posA)));
            const b = Math.max(0, Math.min(state.nB - 1, Math.floor(hit.posB)));
            tooltip.textContent = view.tooltipText ? view.tooltipText(a, b) : String(state.values[b][a]);
            tooltip.style.display = 'block';
            tooltip.style.left = Math.min(hit.x + 12, canvas.clientWidth - 160) + 'px';
            tooltip.style.top = (hit.y + 12) + 'px';
        };
        canvas.onmouseleave = function () {
            if (tooltip) tooltip.style.display = 'none';
        };
        canvas.onwheel = function (event) {
            const hit = cellAt(state, canvas, event);
            if (!hit) return;
            event.preventDefault();
            if (view.onWheelZoom) {
                view.onWheelZoom(event.deltaY < 0 ? 1.25 : 0.8, hit.posA, hit.posB);
            }
        };
        canvas.onclick = function (event) {
            if (!view.onCellClick) return;
            const hit = cellAt(state, canvas, event);
            if (!hit) return;
            const a = Math.max(0, Math.min(state.nA - 1, Math.floor(hit.posA)));
            const b = Math.max(0, Math.min(state.nB - 1, Math.floor(hit.posB)));
            view.onCellClick(a, b);
        };
    }

    /**
     * Draws the heatmap.
     * view: {
     *   axisLabel(axis) -> string               label for the horizontal/vertical axis titles
     *   coordinateAt(axis, position) -> number  physical coordinate for a position in element units
     *   tooltip: HTMLElement                    tooltip element positioned inside the canvas wrapper
     *   tooltipText(a, b) -> string
     *   onWheelZoom(factor, anchorA, anchorB)
     *   onCellClick(a, b)
     *   height: number (css px, default 420)
     * }
     */
    function drawHeatmap(canvas, state, view) {
        const v = view || {};
        const wrapper = canvas.parentElement;
        const cssWidth = Math.max(360, wrapper ? wrapper.clientWidth : 600);
        const cssHeight = v.height || 420;
        const dpr = window.devicePixelRatio || 1;
        canvas.width = Math.round(cssWidth * dpr);
        canvas.height = Math.round(cssHeight * dpr);
        canvas.style.height = cssHeight + 'px';

        const ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, cssWidth, cssHeight);

        const styles = getComputedStyle(document.body);
        const fg = (styles.getPropertyValue('--vscode-foreground') || '#cccccc').trim();
        const border = (styles.getPropertyValue('--vscode-panel-border') || '#666666').trim();

        const margin = { left: 70, right: 100, top: 20, bottom: 50 };
        const plotWidth = Math.max(10, cssWidth - margin.left - margin.right);
        const plotHeight = Math.max(10, cssHeight - margin.top - margin.bottom);

        const range = heatmapRange(state);
        const logScale = state.colorScale === 'logarithmic';

        if (!state.zoom) resetZoom(state);
        clampViewport(state);
        const viewWidth = state.nA / state.zoom;
        const viewHeight = state.nB / state.zoom;
        const startA = state.centerA - viewWidth / 2;
        const endA = state.centerA + viewWidth / 2;
        const startB = state.centerB - viewHeight / 2;
        const endB = state.centerB + viewHeight / 2;
        const cellW = plotWidth / viewWidth;
        const cellH = plotHeight / viewHeight;

        ctx.font = '11px sans-serif';
        ctx.fillStyle = fg;
        ctx.strokeStyle = border;

        ctx.save();
        ctx.beginPath();
        ctx.rect(margin.left, margin.top, plotWidth, plotHeight);
        ctx.clip();
        for (let b = Math.floor(startB); b < Math.ceil(endB); b++) {
            if (b < 0 || b >= state.nB) continue;
            for (let a = Math.floor(startA); a < Math.ceil(endA); a++) {
                if (a < 0 || a >= state.nA) continue;
                const fraction = normalizedValue(state.values[b][a], range, logScale);
                // y is drawn bottom-up so the physical axis increases upwards
                const x = margin.left + (a - startA) * cellW;
                const y = margin.top + (endB - b - 1) * cellH;
                ctx.fillStyle = fraction === null ? 'rgba(128,128,128,0.25)' : colorFor(fraction);
                ctx.fillRect(x, y, Math.ceil(cellW) + 0.5, Math.ceil(cellH) + 0.5);
            }
        }
        ctx.restore();

        ctx.strokeStyle = border;
        ctx.strokeRect(margin.left, margin.top, plotWidth, plotHeight);

        const coordinate = v.coordinateAt || function (axis, position) { return position; };

        // Axis ticks in physical coordinates
        ctx.fillStyle = fg;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        const xTicks = Math.min(6, Math.max(1, Math.ceil(viewWidth)));
        for (let t = 0; t <= xTicks; t++) {
            const position = startA + t * viewWidth / xTicks;
            const x = margin.left + t * plotWidth / xTicks;
            ctx.beginPath();
            ctx.moveTo(x, margin.top + plotHeight);
            ctx.lineTo(x, margin.top + plotHeight + 4);
            ctx.stroke();
            ctx.fillText(formatCoord(coordinate(state.axisA, position)), x, margin.top + plotHeight + 6);
        }

        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        const yTicks = Math.min(6, Math.max(1, Math.ceil(viewHeight)));
        for (let t = 0; t <= yTicks; t++) {
            const position = startB + t * viewHeight / yTicks;
            const y = margin.top + plotHeight - t * plotHeight / yTicks;
            ctx.beginPath();
            ctx.moveTo(margin.left - 4, y);
            ctx.lineTo(margin.left, y);
            ctx.stroke();
            ctx.fillText(formatCoord(coordinate(state.axisB, position)), margin.left - 6, y);
        }

        const axisLabel = v.axisLabel || function (axis) { return 'Axis ' + axis; };
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(axisLabel(state.axisA), margin.left + plotWidth / 2, cssHeight - 2);
        ctx.save();
        ctx.translate(14, margin.top + plotHeight / 2);
        ctx.rotate(-Math.PI / 2);
        ctx.textBaseline = 'top';
        ctx.fillText(axisLabel(state.axisB), 0, 0);
        ctx.restore();

        drawColorBar(ctx, margin, plotHeight, cssWidth, range, logScale, fg, border);

        state.plot = {
            left: margin.left,
            top: margin.top,
            cellW: cellW,
            cellH: cellH,
            width: plotWidth,
            height: plotHeight,
            startA: startA,
            endB: endB
        };
        attachInteraction(canvas, state, v);
    }

    global.OpenMCMesh = {
        COLORMAP: COLORMAP,
        formatCoord: formatCoord,
        meshDims: meshDims,
        elementWidth: elementWidth,
        elementLow: elementLow,
        coordinateAt: coordinateAt,
        heatmapRange: heatmapRange,
        colorFor: colorFor,
        normalizedValue: normalizedValue,
        clampViewport: clampViewport,
        zoom: zoom,
        resetZoom: resetZoom,
        carryViewport: carryViewport,
        drawHeatmap: drawHeatmap
    };
})(window);
