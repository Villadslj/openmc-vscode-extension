/* Webview script for the OpenMC weight_windows.h5 viewer. */
(function () {
    'use strict';
    const data = window.OPENMC_DATA;
    const esc = OpenMC.escapeHtml;
    const fmt = OpenMC.fmt;
    const baseName = data.fileName.replace(/\.h5$/i, '');
    const meshes = new Map(data.meshes.map(function (m) { return [m.id, m]; }));
    const QUANTITY_LABELS = { lower: 'Lower bound', upper: 'Upper bound', ratio: 'Upper / lower' };

    let requestCounter = 0;
    let pendingSlice = 0;
    let pendingProfile = 0;
    let heatState = null;
    let selected = { ijk: null };
    let profileChart = null;
    let spectrumChart = null;
    let lastProfile = null;

    function el(id) { return document.getElementById(id); }

    function currentSet() {
        const id = Number(el('setSelect').value);
        return data.sets.filter(function (s) { return s.id === id; })[0];
    }

    function currentMesh(set) {
        const mesh = set.meshId === undefined ? undefined : meshes.get(set.meshId);
        if (mesh && mesh.structured) return mesh;
        // Unstructured or missing mesh: plot by element index.
        return { id: set.meshId, type: 'index', dimension: set.dims, axisNames: ['element', '-', '-'], axisUnits: ['', '', ''], structured: false };
    }

    function axisName(mesh, axis) { return mesh.axisNames ? mesh.axisNames[axis] : ['x', 'y', 'z'][axis]; }
    function axisUnit(mesh, axis) { return mesh.axisUnits ? mesh.axisUnits[axis] : 'cm'; }

    function coordinate(mesh, set, axis, position) {
        if (!mesh.structured) return position;
        return OpenMCMesh.coordinateAt(mesh, axis, position, set.dims);
    }

    function energyLabel(set, g) {
        const lo = set.energyBounds[g], hi = set.energyBounds[g + 1];
        if (lo === undefined || hi === undefined) return 'group ' + (g + 1);
        return (g + 1) + ': ' + OpenMC.fmtExp(lo, 3) + ' – ' + OpenMC.fmtExp(hi, 3) + ' eV';
    }

    function statText(s) {
        return isFinite(s.min) ? fmt(s.min, 4) + ' – ' + fmt(s.max, 4) : 'none set';
    }

    // ------------------------------------------------------------------
    // Set information
    // ------------------------------------------------------------------
    function showSetInfo() {
        const set = currentSet();
        const mesh = set.meshId === undefined ? undefined : meshes.get(set.meshId);
        const total = set.nSet + set.nUnset;
        const items = [
            ['Particle', set.particleType],
            ['Mesh', mesh ? 'ID ' + mesh.id + (mesh.name ? ' (' + mesh.name + ')' : '') + ', ' + mesh.type : (set.meshId === undefined ? 'unknown' : 'ID ' + set.meshId + ' (not found)')],
            ['Mesh dimension', mesh && mesh.dimension ? mesh.dimension.join(' × ') : String(set.nElements)],
            ['Mesh elements', set.nElements.toLocaleString()],
            ['Energy groups', String(set.nEnergyGroups)],
            ['Energy range', set.energyBounds.length > 1 ? OpenMC.fmtExp(set.energyBounds[0], 3) + ' – ' + OpenMC.fmtExp(set.energyBounds[set.energyBounds.length - 1], 3) + ' eV' : 'n/a'],
            ['Windows set', set.nSet.toLocaleString() + ' of ' + total.toLocaleString() + (total ? ' (' + (100 * set.nSet / total).toFixed(1) + ' %)' : '')],
            ['Lower bounds', statText(set.lowerStats)],
            ['Upper bounds', statText(set.upperStats)],
            ['Upper / lower ratio', statText(set.ratioStats)],
            ['Survival ratio', set.survivalRatio === undefined ? '' : fmt(set.survivalRatio)],
            ['Max lower bound ratio', set.maxLowerBoundRatio === undefined ? '' : fmt(set.maxLowerBoundRatio)],
            ['Max split', set.maxSplit === undefined ? '' : String(set.maxSplit)],
            ['Weight cutoff', set.weightCutoff === undefined ? '' : OpenMC.fmtExp(set.weightCutoff, 3)]
        ];
        if (mesh && mesh.origin) items.splice(3, 0, ['Mesh origin', '(' + mesh.origin.map(function (v) { return fmt(v, 4); }).join(', ') + ') cm']);
        if (mesh && mesh.lowerLeft && mesh.upperRight) {
            items.splice(3, 0, ['Mesh bounds', '(' + mesh.lowerLeft.map(function (v) { return fmt(v, 4); }).join(', ') + ') → (' + mesh.upperRight.map(function (v) { return fmt(v, 4); }).join(', ') + ') cm']);
        }
        el('setInfo').innerHTML = items.filter(function (i) { return i[1] !== ''; }).map(function (i) {
            return '<div class="info-item"><div class="info-label">' + esc(i[0]) + '</div><div class="info-value">' + esc(i[1]) + '</div></div>';
        }).join('');

        let table = '<div class="table-container"><table><thead><tr><th>Group</th><th>E low (eV)</th><th>E high (eV)</th><th>Windows set</th><th>Lower min</th><th>Lower mean</th><th>Lower max</th></tr></thead><tbody>';
        set.groups.forEach(function (g, i) {
            table += '<tr><td class="num"><a class="link" data-group="' + i + '">' + (i + 1) + '</a></td><td class="num">' + OpenMC.fmtExp(g.energyLow, 4) +
                '</td><td class="num">' + OpenMC.fmtExp(g.energyHigh, 4) + '</td><td class="num">' + g.nSet.toLocaleString() +
                '</td><td class="num">' + fmt(g.lower.min, 4) + '</td><td class="num">' + fmt(g.lower.mean, 4) + '</td><td class="num">' + fmt(g.lower.max, 4) + '</td></tr>';
        });
        el('groupTable').innerHTML = table + '</tbody></table></div>';

        el('groupSelect').innerHTML = set.groups.map(function (g, i) { return '<option value="' + i + '">' + esc(energyLabel(set, i)) + '</option>'; }).join('');

        const m = currentMesh(set);
        const planes = set.dims[1] === 1 && set.dims[2] === 1 ? [['xy', axisName(m, 0)]] : [
            ['xy', axisName(m, 0) + '–' + axisName(m, 1)],
            ['xz', axisName(m, 0) + '–' + axisName(m, 2)],
            ['yz', axisName(m, 1) + '–' + axisName(m, 2)]
        ];
        el('planeSelect').innerHTML = planes.map(function (p) { return '<option value="' + p[0] + '">' + esc(p[1]) + '</option>'; }).join('');
        // Default to the plane with the most elements.
        if (planes.length === 3) {
            const sizes = { xy: set.dims[0] * set.dims[1], xz: set.dims[0] * set.dims[2], yz: set.dims[1] * set.dims[2] };
            el('planeSelect').value = Object.keys(sizes).sort(function (a, b) { return sizes[b] - sizes[a]; })[0];
        }
        el('profileAxis').innerHTML = [0, 1, 2].filter(function (a) { return set.dims[a] > 1 || a === 0; })
            .map(function (a) { return '<option value="' + a + '">' + esc(axisName(m, a)) + '</option>'; }).join('');
        selected.ijk = [Math.floor(set.dims[0] / 2), Math.floor(set.dims[1] / 2), Math.floor(set.dims[2] / 2)];
        heatState = null;
        updateSliceControl(true);
        requestSlice();
        requestProfile();
    }

    function sliceAxis() {
        return { xy: 2, xz: 1, yz: 0 }[el('planeSelect').value];
    }

    function updateSliceControl(reset) {
        const set = currentSet();
        const axis = sliceAxis();
        const n = set.dims[axis];
        const range = el('sliceRange');
        range.max = String(Math.max(0, n - 1));
        if (reset) range.value = String(Math.floor(n / 2));
        if (Number(range.value) > n - 1) range.value = String(n - 1);
        range.disabled = n <= 1;
        const m = currentMesh(set);
        el('sliceLabel').textContent = axisName(m, axis) + ' slice';
        const idx = Number(range.value);
        let text = (idx + 1) + ' / ' + n;
        if (m.structured) {
            const lo = OpenMCMesh.coordinateAt(m, axis, idx, set.dims);
            const hi = OpenMCMesh.coordinateAt(m, axis, idx + 1, set.dims);
            text += ' (' + OpenMCMesh.formatCoord(lo) + ' – ' + OpenMCMesh.formatCoord(hi) + ' ' + axisUnit(m, axis) + ')';
        }
        el('sliceValue').textContent = text;
    }

    // ------------------------------------------------------------------
    // Heatmap
    // ------------------------------------------------------------------
    function requestSlice() {
        const set = currentSet();
        pendingSlice = ++requestCounter;
        OpenMC.post({
            command: 'wwSlice',
            requestId: pendingSlice,
            setId: set.id,
            group: Number(el('groupSelect').value),
            quantity: el('quantitySelect').value,
            plane: el('planeSelect').value,
            slice: Number(el('sliceRange').value)
        });
    }

    function receiveSlice(message) {
        if (message.requestId !== pendingSlice) return;
        const slice = message.slice;
        const values = slice.values.map(function (row) { return row.map(function (v) { return v === null ? NaN : v; }); });
        const state = {
            values: values, nA: slice.nA, nB: slice.nB, axisA: slice.axisA, axisB: slice.axisB,
            colorScale: el('scaleSelect').value
        };
        OpenMCMesh.carryViewport(state, heatState);
        heatState = state;
        drawHeatmap();
        showSliceStats();
    }

    function drawHeatmap() {
        if (!heatState) return;
        const set = currentSet();
        const mesh = currentMesh(set);
        const quantity = el('quantitySelect').value;
        heatState.colorScale = el('scaleSelect').value;
        OpenMCMesh.drawHeatmap(el('heatmap'), heatState, {
            height: 480,
            tooltip: el('heatmapTooltip'),
            axisLabel: function (axis) {
                const unit = axisUnit(mesh, axis);
                return axisName(mesh, axis) + (unit ? ' (' + unit + ')' : '');
            },
            coordinateAt: function (axis, position) { return coordinate(mesh, set, axis, position); },
            tooltipText: function (a, b) {
                const ijk = elementIndex(a, b);
                const v = heatState.values[b][a];
                return '(' + ijk.map(function (i) { return i + 1; }).join(', ') + ') ' + QUANTITY_LABELS[quantity] + ': ' + (isFinite(v) ? OpenMC.fmtExp(v, 4) : 'not set');
            },
            onWheelZoom: function (factor, anchorA, anchorB) {
                if (OpenMCMesh.zoom(heatState, factor, anchorA, anchorB)) drawHeatmap();
            },
            onCellClick: function (a, b) {
                selected.ijk = elementIndex(a, b);
                requestProfile();
            }
        });
    }

    function elementIndex(a, b) {
        const ijk = selected.ijk ? selected.ijk.slice() : [0, 0, 0];
        ijk[heatState.axisA] = a;
        ijk[heatState.axisB] = b;
        ijk[sliceAxis()] = Number(el('sliceRange').value);
        return ijk;
    }

    function showSliceStats() {
        const range = OpenMCMesh.heatmapRange(heatState);
        let set = 0, unset = 0, sum = 0;
        heatState.values.forEach(function (row) {
            row.forEach(function (v) { if (isFinite(v)) { set++; sum += v; } else { unset++; } });
        });
        const quantity = QUANTITY_LABELS[el('quantitySelect').value];
        el('sliceStats').innerHTML = [
            '<div><strong>' + esc(quantity) + '</strong></div>',
            '<div>Elements: ' + (set + unset).toLocaleString() + '</div>',
            '<div>Set: ' + set.toLocaleString() + '</div>',
            '<div>Unset: ' + unset.toLocaleString() + '</div>',
            '<div>Min: ' + (set ? OpenMC.fmtExp(range.min, 4) : '-') + '</div>',
            '<div>Max: ' + (set ? OpenMC.fmtExp(range.max, 4) : '-') + '</div>',
            '<div>Mean: ' + (set ? OpenMC.fmtExp(sum / set, 4) : '-') + '</div>',
            set && range.min > 0 ? '<div>Max/min: ' + fmt(range.max / range.min, 4) + '</div>' : ''
        ].join('');
    }

    function exportSliceCsv() {
        if (!heatState) return;
        const set = currentSet();
        const mesh = currentMesh(set);
        const quantity = el('quantitySelect').value;
        const a = heatState.axisA, b = heatState.axisB;
        const headers = ['i_' + axisName(mesh, a), 'i_' + axisName(mesh, b)];
        if (mesh.structured) {
            headers.push(axisName(mesh, a) + '_low', axisName(mesh, a) + '_high', axisName(mesh, b) + '_low', axisName(mesh, b) + '_high');
        }
        headers.push(quantity);
        const rows = [];
        for (let jb = 0; jb < heatState.nB; jb++) {
            for (let ia = 0; ia < heatState.nA; ia++) {
                const row = [ia + 1, jb + 1];
                if (mesh.structured) {
                    row.push(coordinate(mesh, set, a, ia), coordinate(mesh, set, a, ia + 1), coordinate(mesh, set, b, jb), coordinate(mesh, set, b, jb + 1));
                }
                const v = heatState.values[jb][ia];
                row.push(isFinite(v) ? v : '');
                rows.push(row);
            }
        }
        const sliceIdx = Number(el('sliceRange').value);
        OpenMC.exportCsv(baseName + '-ww' + set.id + '-g' + (Number(el('groupSelect').value) + 1) + '-' + quantity + '-' + el('planeSelect').value + (sliceIdx + 1),
            headers, rows, [
                data.fileName + ', weight window ' + set.id + ' (' + set.particleType + ')',
                'Energy group ' + energyLabel(set, Number(el('groupSelect').value)),
                axisName(mesh, sliceAxis()) + ' slice index ' + (sliceIdx + 1),
                'Empty values: no weight window set'
            ]);
    }

    // ------------------------------------------------------------------
    // Profiles
    // ------------------------------------------------------------------
    function requestProfile() {
        const set = currentSet();
        pendingProfile = ++requestCounter;
        OpenMC.post({
            command: 'wwProfile',
            requestId: pendingProfile,
            setId: set.id,
            group: Number(el('groupSelect').value),
            axis: Number(el('profileAxis').value),
            ijk: selected.ijk
        });
    }

    function nullToNaN(list) { return list.map(function (v) { return v === null ? NaN : v; }); }

    function lineDataset(label, xs, ys, colorIndex, dashed) {
        return {
            label: label,
            data: xs.map(function (x, i) { return { x: x, y: isFinite(ys[i]) ? ys[i] : null }; }),
            borderColor: OpenMC.color(colorIndex),
            backgroundColor: OpenMC.color(colorIndex, 0.2),
            borderDash: dashed ? [5, 4] : undefined,
            stepped: 'middle',
            pointRadius: 2,
            spanGaps: false
        };
    }

    function receiveProfile(message) {
        if (message.requestId !== pendingProfile) return;
        const set = currentSet();
        const mesh = currentMesh(set);
        const axis = message.axis;
        selected.ijk = message.ijk;
        const lower = nullToNaN(message.profile.lower);
        const upper = nullToNaN(message.profile.upper);
        const xs = lower.map(function (_, n) { return mesh.structured ? coordinate(mesh, set, axis, n + 0.5) : n + 1; });
        const logY = el('profileLog').checked;
        const location = message.ijk.map(function (v, i) { return axisName(mesh, i) + '=' + (v + 1); });
        el('profileLocation').textContent = 'Through element (' + message.ijk.map(function (v) { return v + 1; }).join(', ') + ')';
        lastProfile = { axis: axis, xs: xs, lower: lower, upper: upper, ijk: message.ijk, spectrum: message.spectrum };

        if (profileChart) profileChart.destroy();
        profileChart = new Chart(el('profileChart'), {
            type: 'line',
            data: { datasets: [lineDataset('Lower bound', xs, lower, 0), lineDataset('Upper bound', xs, upper, 1, true)] },
            options: {
                responsive: true, maintainAspectRatio: false, animation: false, parsing: false,
                plugins: { title: { display: true, text: 'Along ' + axisName(mesh, axis) + ' — group ' + (Number(el('groupSelect').value) + 1) + ', ' + location.filter(function (_, i) { return i !== axis; }).join(', ') } },
                scales: {
                    x: { type: 'linear', title: { display: true, text: mesh.structured ? axisName(mesh, axis) + ' (' + axisUnit(mesh, axis) + ')' : 'element' } },
                    y: { type: logY ? 'logarithmic' : 'linear', title: { display: true, text: 'Weight' } }
                }
            }
        });

        if (spectrumChart) spectrumChart.destroy();
        spectrumChart = null;
        const specLower = nullToNaN(message.spectrum.lower);
        const specUpper = nullToNaN(message.spectrum.upper);
        if (set.energyBounds.length > 1) {
            // Step plot over energy group boundaries.
            const stepData = function (values) {
                const points = [];
                values.forEach(function (v, g) {
                    const y = isFinite(v) ? v : null;
                    points.push({ x: set.energyBounds[g], y: y }, { x: set.energyBounds[g + 1], y: y });
                });
                return points;
            };
            spectrumChart = new Chart(el('spectrumChart'), {
                type: 'line',
                data: {
                    datasets: [
                        { label: 'Lower bound', data: stepData(specLower), borderColor: OpenMC.color(0), pointRadius: 0, spanGaps: false },
                        { label: 'Upper bound', data: stepData(specUpper), borderColor: OpenMC.color(1), borderDash: [5, 4], pointRadius: 0, spanGaps: false }
                    ]
                },
                options: {
                    responsive: true, maintainAspectRatio: false, animation: false, parsing: false,
                    plugins: { title: { display: true, text: 'Energy dependence at element (' + message.ijk.map(function (v) { return v + 1; }).join(', ') + ')' } },
                    scales: {
                        x: { type: 'logarithmic', title: { display: true, text: 'Energy (eV)' } },
                        y: { type: logY ? 'logarithmic' : 'linear', title: { display: true, text: 'Weight' } }
                    }
                }
            });
        }
    }

    function exportProfileCsv() {
        if (!lastProfile) return;
        const set = currentSet();
        const mesh = currentMesh(set);
        const rows = lastProfile.xs.map(function (x, i) {
            return [i + 1, x, isFinite(lastProfile.lower[i]) ? lastProfile.lower[i] : '', isFinite(lastProfile.upper[i]) ? lastProfile.upper[i] : ''];
        });
        OpenMC.exportCsv(baseName + '-ww' + set.id + '-profile-' + axisName(mesh, lastProfile.axis), ['index', mesh.structured ? axisName(mesh, lastProfile.axis) + '_center' : 'element', 'lower_bound', 'upper_bound'], rows, [
            data.fileName + ', weight window ' + set.id + ' (' + set.particleType + ')',
            'Energy group ' + energyLabel(set, Number(el('groupSelect').value)),
            'Through element (' + lastProfile.ijk.map(function (v) { return v + 1; }).join(', ') + ')'
        ]);
    }

    // ------------------------------------------------------------------
    // Wiring
    // ------------------------------------------------------------------
    window.addEventListener('message', function (event) {
        const message = event.data;
        if (!message) return;
        if (message.command === 'wwSliceResult') receiveSlice(message);
        else if (message.command === 'wwProfileResult') receiveProfile(message);
    });

    function init() {
        if (!el('setSelect')) return;
        OpenMC.setupChartDefaults();
        el('setSelect').addEventListener('change', showSetInfo);
        el('groupSelect').addEventListener('change', function () { requestSlice(); requestProfile(); });
        el('quantitySelect').addEventListener('change', requestSlice);
        el('planeSelect').addEventListener('change', function () { updateSliceControl(true); requestSlice(); });
        el('sliceRange').addEventListener('input', function () { updateSliceControl(false); requestSlice(); });
        el('scaleSelect').addEventListener('change', drawHeatmap);
        el('resetZoom').addEventListener('click', function () { OpenMCMesh.resetZoom(heatState); drawHeatmap(); });
        el('exportSliceCsv').addEventListener('click', exportSliceCsv);
        el('exportSlicePng').addEventListener('click', function () {
            const set = currentSet();
            OpenMC.exportCanvasPng('heatmap', baseName + '-ww' + set.id + '-' + el('quantitySelect').value + '-' + el('planeSelect').value);
        });
        el('profileAxis').addEventListener('change', requestProfile);
        el('profileLog').addEventListener('change', function () { if (lastProfile) requestProfile(); });
        el('exportProfileCsv').addEventListener('click', exportProfileCsv);
        document.addEventListener('click', function (event) {
            const target = event.target.closest ? event.target.closest('[data-group]') : null;
            if (target) {
                event.preventDefault();
                el('groupSelect').value = target.getAttribute('data-group');
                requestSlice();
                requestProfile();
                el('heatmap').scrollIntoView({ block: 'center' });
            }
        });
        window.addEventListener('resize', function () { drawHeatmap(); });
        showSetInfo();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
