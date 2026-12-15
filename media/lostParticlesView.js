/* Webview script for the folder-wide lost particle overview. */
(function () {
    'use strict';
    const data = window.OPENMC_DATA;
    const rows = data.rows;
    const esc = OpenMC.escapeHtml;
    const fmt = OpenMC.fmt;
    let scatter = null;
    let table = null;

    rows.forEach(function (r, i) { r.index = i; });

    function countBy(key) {
        const counts = new Map();
        rows.forEach(function (r) {
            const k = r[key] === undefined || r[key] === null ? 'unknown' : r[key];
            counts.set(k, (counts.get(k) || 0) + 1);
        });
        return Array.from(counts.entries()).sort(function (a, b) { return b[1] - a[1]; });
    }

    function countTable(elementId, header, entries, labelFn) {
        const el = document.getElementById(elementId);
        if (!el) return;
        const shown = entries.slice(0, 15);
        let html = '<table><thead><tr><th>' + esc(header) + '</th><th>Count</th><th>Fraction</th></tr></thead><tbody>';
        shown.forEach(function (e) {
            html += '<tr><td>' + (labelFn ? labelFn(e[0]) : esc(String(e[0]))) + '</td><td class="num">' + e[1] +
                '</td><td class="num">' + (100 * e[1] / rows.length).toFixed(1) + ' %</td></tr>';
        });
        html += '</tbody></table>';
        if (entries.length > shown.length) html += '<div class="note">' + (entries.length - shown.length) + ' more not shown.</div>';
        el.innerHTML = html;
    }

    function surfaceLabel(id) {
        if (id === 'unknown') return 'unknown';
        const r = rows.filter(function (row) { return row.nearestSurface === id; })[0];
        return esc(String(id)) + (r && r.nearestType ? ' <span class="note">' + esc(r.nearestType) + '</span>' : '') +
            (r && r.nearestBoundary ? ' <span class="badge">' + esc(r.nearestBoundary) + '</span>' : '');
    }

    function axes() {
        const plane = document.getElementById('plane').value;
        return { a: plane[0], b: plane[1] };
    }

    function groupKey(r, colorBy) {
        if (colorBy === 'batch') return r.batch === undefined ? 'unknown' : 'batch ' + r.batch;
        if (colorBy === 'surface') return r.nearestSurface === undefined ? 'unknown' : 'surface ' + r.nearestSurface;
        return r.particle;
    }

    function drawScatter() {
        const ax = axes();
        const colorBy = document.getElementById('colorBy').value;
        const groups = new Map();
        rows.forEach(function (r) {
            const x = r[ax.a], y = r[ax.b];
            if (!isFinite(x) || !isFinite(y)) return;
            const key = groupKey(r, colorBy);
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push({ x: x, y: y, index: r.index });
        });
        const keys = Array.from(groups.keys()).sort(function (a, b) { return String(a).localeCompare(String(b), undefined, { numeric: true }); });
        if (scatter) scatter.destroy();
        scatter = OpenMC.scatterChart(document.getElementById('scatter'), keys.map(function (k, i) {
            return { label: k, points: groups.get(k), colorIndex: i };
        }), {
            xLabel: ax.a + ' (cm)',
            yLabel: ax.b + ' (cm)',
            pointRadius: rows.length > 2000 ? 2 : 3.5,
            alpha: 0.7,
            tooltip: function (ctx) {
                const r = rows[ctx.raw.index];
                return r.file + ' — ' + r.particle + ', (' + fmt(r.x, 4) + ', ' + fmt(r.y, 4) + ', ' + fmt(r.z, 4) + ') cm';
            },
            onClick: function (event, elements) {
                if (!elements || elements.length === 0) return;
                const el = elements[0];
                const point = scatter.data.datasets[el.datasetIndex].data[el.index];
                if (point && table) table.reveal(rows[point.index].file);
            }
        });
    }

    function drawEnergy() {
        const h = OpenMC.histogram(rows.map(function (r) { return r.energy; }), { nBins: Math.min(60, Math.max(10, Math.ceil(Math.sqrt(rows.length)))), log: true });
        const canvas = document.getElementById('energy');
        if (!h) {
            canvas.parentElement.innerHTML = '<div class="note">No energies available.</div>';
            return;
        }
        OpenMC.histogramChart(canvas, h.edges, h.counts, { xLabel: 'Energy (eV)', yLabel: 'Lost particles', logX: true });
    }

    const columns = [
        { key: 'file', label: 'File', render: function (r) { return '<a class="link" data-open="' + esc(r.file) + '">' + esc(r.file) + '</a>'; } },
        { key: 'batch', label: 'Batch', numeric: true },
        { key: 'id', label: 'ID', numeric: true },
        { key: 'particle', label: 'Particle' },
        { key: 'energy', label: 'Energy (eV)', numeric: true, text: function (r) { return OpenMC.fmtExp(r.energy, 4); } },
        { key: 'weight', label: 'Weight', numeric: true, text: function (r) { return fmt(r.weight, 4); } },
        { key: 'x', label: 'x (cm)', numeric: true, text: function (r) { return fmt(r.x, 5); } },
        { key: 'y', label: 'y (cm)', numeric: true, text: function (r) { return fmt(r.y, 5); } },
        { key: 'z', label: 'z (cm)', numeric: true, text: function (r) { return fmt(r.z, 5); } },
        { key: 'dir', label: 'Direction', text: function (r) { return '(' + fmt(r.u, 3) + ', ' + fmt(r.v, 3) + ', ' + fmt(r.w, 3) + ')'; } }
    ];
    if (data.hasSurfaces) {
        columns.push({
            key: 'nearestSurface', label: 'Nearest surface', numeric: true,
            render: function (r) { return r.nearestSurface === undefined ? '' : surfaceLabel(r.nearestSurface); },
            text: function (r) { return r.nearestSurface === undefined ? '' : r.nearestSurface + ' ' + (r.nearestType || '') + ' ' + (r.nearestBoundary || ''); },
            sortValue: function (r) { return r.nearestSurface === undefined ? NaN : r.nearestSurface; }
        });
        columns.push({
            key: 'nearestDistance', label: 'Distance (cm)', numeric: true,
            text: function (r) { return r.nearestDistance === undefined ? '' : fmt(r.nearestDistance, 4) + (r.nearestApprox ? ' ≈' : ''); },
            sortValue: function (r) { return r.nearestDistance === undefined ? NaN : r.nearestDistance; }
        });
    }

    function exportCsv() {
        const headers = ['file', 'batch', 'generation', 'id', 'particle', 'energy_eV', 'weight', 'time_s', 'x_cm', 'y_cm', 'z_cm', 'u', 'v', 'w'];
        if (data.hasSurfaces) headers.push('nearest_surface', 'nearest_surface_type', 'nearest_boundary', 'nearest_distance_cm');
        const out = rows.map(function (r) {
            const row = [r.file, r.batch, r.generation, r.id, r.particle, r.energy, r.weight, r.time, r.x, r.y, r.z, r.u, r.v, r.w];
            if (data.hasSurfaces) row.push(r.nearestSurface, r.nearestType, r.nearestBoundary, r.nearestDistance);
            return row;
        });
        OpenMC.exportCsv('lost-particles-' + data.directory, headers, out);
    }

    function init() {
        OpenMC.setupChartDefaults();
        countTable('typeCounts', 'Particle', countBy('particle'));
        countTable('batchCounts', 'Batch', countBy('batch'));
        if (data.hasSurfaces) countTable('surfaceCounts', 'Surface', countBy('nearestSurface'), surfaceLabel);
        table = new OpenMC.DataTable({
            container: 'table',
            columns: columns,
            rows: rows,
            rowId: function (r) { return r.file; },
            maxRows: 1000,
            sortKey: null
        });
        document.getElementById('filter').addEventListener('input', function (e) { table.setFilter(e.target.value); });
        document.getElementById('exportCsv').addEventListener('click', exportCsv);
        document.getElementById('plane').addEventListener('change', drawScatter);
        document.getElementById('colorBy').addEventListener('change', drawScatter);
        document.getElementById('scatterPng').addEventListener('click', function () {
            OpenMC.exportCanvasPng('scatter', 'lost-particles-' + data.directory + '-' + document.getElementById('plane').value);
        });
        document.getElementById('energyPng').addEventListener('click', function () {
            OpenMC.exportCanvasPng('energy', 'lost-particles-' + data.directory + '-energy');
        });
        document.addEventListener('click', function (event) {
            const target = event.target.closest ? event.target.closest('[data-open]') : null;
            if (target) {
                event.preventDefault();
                OpenMC.post({ command: 'openParticleFile', fileName: target.getAttribute('data-open') });
            }
        });
        drawScatter();
        drawEnergy();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
