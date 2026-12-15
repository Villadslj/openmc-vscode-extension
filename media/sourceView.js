/* Webview script for the OpenMC source / MCPL viewer. */
(function () {
    'use strict';
    const data = window.OPENMC_DATA;
    const esc = OpenMC.escapeHtml;
    const fmt = OpenMC.fmt;
    const baseName = data.fileName.replace(/\.(h5|mcpl|mcpl\.gz)$/i, '');
    let histChart = null;
    let scatter = null;
    let rowsTable = null;

    const QUANTITIES = {
        x: { label: 'x', unit: 'cm' },
        y: { label: 'y', unit: 'cm' },
        z: { label: 'z', unit: 'cm' },
        u: { label: 'u', unit: '' },
        v: { label: 'v', unit: '' },
        w: { label: 'w (μ)', unit: '' },
        energy: { label: 'Energy', unit: 'eV' },
        time: { label: 'Time', unit: 's' },
        weight: { label: 'Weight', unit: '' }
    };
    const HIST_LABELS = {
        energy: 'Energy (eV)', mu: 'Direction cosine w (μ)', time: 'Time (s)', weight: 'Weight',
        x: 'x (cm)', y: 'y (cm)', z: 'z (cm)'
    };

    function statsTable() {
        let html = '<div class="table-container"><table><thead><tr><th>Quantity</th><th>Unit</th><th>Min</th><th>Max</th><th>Mean</th><th>Std. dev.</th><th>Weighted mean</th></tr></thead><tbody>';
        Object.keys(QUANTITIES).forEach(function (key) {
            const s = data.stats[key];
            const q = QUANTITIES[key];
            html += '<tr><td>' + esc(q.label) + '</td><td>' + esc(q.unit) + '</td>' +
                [s.min, s.max, s.mean, s.std, s.weightedMean].map(function (v) { return '<td class="num">' + fmt(v, 6) + '</td>'; }).join('') + '</tr>';
        });
        html += '</tbody></table></div>';
        document.getElementById('statsTable').innerHTML = html;
    }

    function countTable(id, header, entries) {
        const el = document.getElementById(id);
        if (!el) return;
        const total = data.nParticles || 1;
        const totalWeight = data.totalWeight || 1;
        const shown = entries.slice(0, 50);
        let html = '<div class="table-container"><table><thead><tr><th>' + esc(header) + '</th><th>Count</th><th>Fraction</th><th>Weight</th><th>Weight fraction</th></tr></thead><tbody>';
        shown.forEach(function (e) {
            html += '<tr><td>' + esc(e.key) + '</td><td class="num">' + e.count.toLocaleString() + '</td><td class="num">' +
                (100 * e.count / total).toFixed(2) + ' %</td><td class="num">' + fmt(e.weight, 6) + '</td><td class="num">' +
                (100 * e.weight / totalWeight).toFixed(2) + ' %</td></tr>';
        });
        html += '</tbody></table></div>';
        if (entries.length > shown.length) html += '<div class="note">' + (entries.length - shown.length) + ' more not shown.</div>';
        el.innerHTML = html;
    }

    function currentHistogram() {
        const key = document.getElementById('histQuantity').value;
        const weighted = document.getElementById('histWeighted').checked && key !== 'weight';
        const perUnit = document.getElementById('histPerUnit').checked;
        const h = data.histograms[key];
        const raw = weighted ? h.weights : h.counts;
        const values = raw.map(function (v, i) {
            if (!perUnit) return v;
            const lo = h.edges[i], hi = h.edges[i + 1];
            const width = key === 'energy' ? Math.log(hi / lo) : hi - lo;
            return width > 0 ? v / width : v;
        });
        let yLabel = weighted ? 'Weight' : 'Particles';
        if (perUnit) yLabel += key === 'energy' ? ' per unit lethargy' : ' per unit ' + (HIST_LABELS[key].match(/\(([^)]+)\)/) || [, 'x'])[1];
        return { key: key, edges: h.edges, values: values, yLabel: yLabel, skipped: h.skipped, weighted: weighted };
    }

    function drawHistogram() {
        const h = currentHistogram();
        if (histChart) histChart.destroy();
        histChart = null;
        const note = document.getElementById('histNote');
        const canvas = document.getElementById('histChart');
        if (h.edges.length === 0) {
            note.textContent = 'No data to plot.';
            canvas.style.display = 'none';
            return;
        }
        canvas.style.display = '';
        histChart = OpenMC.histogramChart(canvas, h.edges, h.values, {
            label: h.yLabel,
            xLabel: HIST_LABELS[h.key],
            yLabel: h.yLabel,
            logX: h.key === 'energy',
            logY: document.getElementById('histLogY').checked
        });
        const notes = [];
        if (h.key === 'weight') notes.push('Weight histograms are unweighted particle counts.');
        if (h.skipped > 0) notes.push(h.skipped.toLocaleString() + ' particles fall outside the plotted range' + (h.key === 'energy' ? ' (non-positive energy)' : '') + '.');
        notes.push('Histograms include all ' + data.nParticles.toLocaleString() + ' particles read.');
        note.textContent = notes.join(' ');
    }

    function exportHistogram() {
        const h = currentHistogram();
        const rows = h.values.map(function (v, i) { return [h.edges[i], h.edges[i + 1], v]; });
        OpenMC.exportCsv(baseName + '-' + h.key + '-histogram', ['bin_low', 'bin_high', h.yLabel.toLowerCase().replace(/\s+/g, '_')], rows,
            [data.fileName + ': ' + HIST_LABELS[h.key] + (h.weighted ? ' (weighted)' : '')]);
    }

    function drawScatter() {
        const plane = document.getElementById('scatterPlane').value;
        const colorBy = document.getElementById('scatterColor').value;
        const radius = Number(document.getElementById('pointSize').value);
        const sample = data.sample;
        const xKey = plane[0];
        const yKey = plane[1] === 'E' ? 'energy' : plane[1];
        const groups = new Map();
        const labelFor = function (i) {
            if (colorBy === 'type') return data.particleTypes[sample.type[i]] ? data.particleTypes[sample.type[i]].key : 'unknown';
            if (colorBy === 'surface') return 'surface ' + sample.surfId[i];
            return 'particles';
        };
        for (let i = 0; i < sample.x.length; i++) {
            const x = sample[xKey][i], y = sample[yKey][i];
            if (!isFinite(x) || !isFinite(y) || (yKey === 'energy' && y <= 0)) continue;
            const label = labelFor(i);
            if (!groups.has(label)) groups.set(label, []);
            groups.get(label).push({ x: x, y: y });
        }
        const labels = Array.from(groups.keys()).sort(function (a, b) { return groups.get(b).length - groups.get(a).length; });
        if (scatter) scatter.destroy();
        scatter = OpenMC.scatterChart(document.getElementById('scatterChart'), labels.slice(0, 20).map(function (l, i) {
            return { label: l + ' (' + groups.get(l).length.toLocaleString() + ')', points: groups.get(l), colorIndex: i };
        }), {
            xLabel: xKey + ' (cm)',
            yLabel: yKey === 'energy' ? 'Energy (eV)' : yKey + ' (cm)',
            pointRadius: radius,
            alpha: sample.x.length > 20000 ? 0.35 : 0.6
        });
        if (yKey === 'energy') {
            scatter.options.scales.y.type = 'logarithmic';
            scatter.update();
        }
    }

    function initRowsTable() {
        const columns = [
            { key: 'index', label: '#', numeric: true },
            { key: 'particle', label: 'Particle', text: function (r) { return r.particle; } },
            { key: 'energy', label: 'Energy (eV)', numeric: true, text: function (r) { return OpenMC.fmtExp(r.energy, 5); } },
            { key: 'x', label: 'x (cm)', numeric: true, text: function (r) { return fmt(r.x, 6); } },
            { key: 'y', label: 'y (cm)', numeric: true, text: function (r) { return fmt(r.y, 6); } },
            { key: 'z', label: 'z (cm)', numeric: true, text: function (r) { return fmt(r.z, 6); } },
            { key: 'u', label: 'u', numeric: true, text: function (r) { return fmt(r.u, 5); } },
            { key: 'v', label: 'v', numeric: true, text: function (r) { return fmt(r.v, 5); } },
            { key: 'w', label: 'w', numeric: true, text: function (r) { return fmt(r.w, 5); } },
            { key: 'time', label: 'Time (s)', numeric: true, text: function (r) { return fmt(r.time, 5); } },
            { key: 'weight', label: 'Weight', numeric: true, text: function (r) { return fmt(r.weight, 6); } }
        ];
        if (data.hasSurfId) columns.push({ key: 'surfId', label: 'Surface', numeric: true });
        if (data.hasDelayedGroup) columns.push({ key: 'delayedGroup', label: 'Delayed group', numeric: true });
        if (data.hasUserflags) columns.push({ key: 'userflags', label: 'User flags', text: function (r) { return r.userflags === undefined ? '' : '0x' + (r.userflags >>> 0).toString(16); } });
        const rows = data.firstRows.map(function (r, i) {
            return Object.assign({ index: i + 1 }, r);
        });
        rowsTable = new OpenMC.DataTable({ container: 'rowsTable', columns: columns, rows: rows, rowId: function (r) { return r.index; }, maxRows: 1000 });
        document.getElementById('rowFilter').addEventListener('input', function (e) { rowsTable.setFilter(e.target.value); });
        document.getElementById('rowsCsv').addEventListener('click', function () {
            const headers = ['index', 'pdg', 'particle', 'energy_eV', 'x_cm', 'y_cm', 'z_cm', 'u', 'v', 'w', 'time_s', 'weight'];
            if (data.hasSurfId) headers.push('surf_id');
            if (data.hasDelayedGroup) headers.push('delayed_group');
            if (data.hasUserflags) headers.push('userflags');
            OpenMC.exportCsv(baseName + '-particles', headers, rows.map(function (r) {
                const out = [r.index, r.pdg, r.particle, r.energy, r.x, r.y, r.z, r.u, r.v, r.w, r.time, r.weight];
                if (data.hasSurfId) out.push(r.surfId);
                if (data.hasDelayedGroup) out.push(r.delayedGroup);
                if (data.hasUserflags) out.push(r.userflags);
                return out;
            }), data.firstRows.length < data.nParticles ? ['First ' + data.firstRows.length + ' of ' + data.nParticles + ' particles in ' + data.fileName] : undefined);
        });
    }

    function init() {
        OpenMC.setupChartDefaults();
        OpenMC.initTabs(function (tab) {
            if (tab === 'tab-pos' && !scatter) drawScatter();
            if (tab === 'tab-dist' && !histChart) drawHistogram();
        });
        statsTable();
        countTable('typeTable', 'Particle', data.particleTypes);
        countTable('surfaceTable', 'Surface ID', data.surfaces);
        countTable('delayedTable', 'Delayed group', data.delayedGroups);
        initRowsTable();
        ['histQuantity', 'histWeighted', 'histLogY', 'histPerUnit'].forEach(function (id) {
            document.getElementById(id).addEventListener('change', drawHistogram);
        });
        ['scatterPlane', 'scatterColor', 'pointSize'].forEach(function (id) {
            document.getElementById(id).addEventListener('change', drawScatter);
        });
        document.getElementById('histCsv').addEventListener('click', exportHistogram);
        document.getElementById('histPng').addEventListener('click', function () {
            OpenMC.exportCanvasPng('histChart', baseName + '-' + document.getElementById('histQuantity').value + '-histogram');
        });
        document.getElementById('scatterPng').addEventListener('click', function () {
            OpenMC.exportCanvasPng('scatterChart', baseName + '-' + document.getElementById('scatterPlane').value);
        });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
