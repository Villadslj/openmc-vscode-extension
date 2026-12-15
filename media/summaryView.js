/* Webview script for the OpenMC summary.h5 viewer. */
(function () {
    'use strict';
    const data = window.OPENMC_DATA;
    const esc = OpenMC.escapeHtml;
    const fmt = OpenMC.fmt;
    const tables = {};
    let compositionChart = null;

    // ------------------------------------------------------------------
    // Lookup maps and reverse relationships
    // ------------------------------------------------------------------
    function byId(list) {
        const map = new Map();
        list.forEach(function (item) { map.set(item.id, item); });
        return map;
    }
    const cells = byId(data.cells);
    const surfaces = byId(data.surfaces);
    const materials = byId(data.materials);
    const universes = byId(data.universes);
    const lattices = byId(data.lattices);

    function pushMap(map, key, value) {
        if (!map.has(key)) map.set(key, []);
        const list = map.get(key);
        if (list.indexOf(value) === -1) list.push(value);
    }
    const cellsBySurface = new Map();
    const cellsByMaterial = new Map();
    const cellsByFillUniverse = new Map();
    const cellsByLattice = new Map();
    const latticesByUniverse = new Map();
    const materialsByNuclide = new Map();
    data.cells.forEach(function (c) {
        (c.regionSurfaces || []).forEach(function (s) { pushMap(cellsBySurface, s, c.id); });
        (c.materials || []).forEach(function (m) { pushMap(cellsByMaterial, m, c.id); });
        if (c.fillUniverse !== undefined) pushMap(cellsByFillUniverse, c.fillUniverse, c.id);
        if (c.lattice !== undefined) pushMap(cellsByLattice, c.lattice, c.id);
    });
    data.lattices.forEach(function (l) {
        (l.universes || []).forEach(function (u) { if (u >= 0) pushMap(latticesByUniverse, u, l.id); });
        if (l.outer !== undefined && l.outer >= 0) pushMap(latticesByUniverse, l.outer, l.id);
    });
    data.materials.forEach(function (m) {
        (m.nuclides || []).forEach(function (n) { pushMap(materialsByNuclide, n.name, m.id); });
    });

    // ------------------------------------------------------------------
    // Link helpers
    // ------------------------------------------------------------------
    function link(kind, id, label) {
        return '<a class="link" data-goto="' + kind + ':' + esc(String(id)) + '">' + esc(label === undefined ? String(id) : label) + '</a>';
    }
    function materialLink(id) {
        if (id === -1) return '<span class="badge">void</span>';
        const m = materials.get(id);
        return link('material', id, m && m.name ? id + ' (' + m.name + ')' : String(id));
    }
    function links(kind, ids, max) {
        if (!ids || ids.length === 0) return '<span class="note">none</span>';
        const limit = max || 50;
        let html = ids.slice(0, limit).map(function (id) {
            return kind === 'material' ? materialLink(id) : link(kind, id);
        }).join(', ');
        if (ids.length > limit) html += ' … (' + (ids.length - limit) + ' more)';
        return html;
    }
    function regionHtml(region) {
        if (!region) return '<span class="note">(everywhere)</span>';
        return '<span class="region">' + esc(region).replace(/([+-]?)(\d+)/g, function (_, sign, id) {
            return sign + link('surface', id);
        }) + '</span>';
    }
    function fillHtml(c) {
        if (c.fillType === 'material') {
            if (!c.materials || c.materials.length === 0) return '<span class="note">material</span>';
            let html = c.materials.map(materialLink).join(', ');
            if (c.nInstances > 1) html += ' <span class="note">(' + c.nInstances + ' instances)</span>';
            return html;
        }
        if (c.fillType === 'universe') return 'universe ' + link('universe', c.fillUniverse);
        if (c.fillType === 'lattice') return 'lattice ' + link('lattice', c.lattice);
        return '<span class="note">unknown</span>';
    }
    function rangeText(r, unit) {
        if (!r) return '';
        return (r[0] === r[1] ? fmt(r[0]) : fmt(r[0]) + ' – ' + fmt(r[1])) + (unit ? ' ' + unit : '');
    }
    function vec(values) {
        return values && values.length ? '(' + values.map(function (v) { return fmt(v); }).join(', ') + ')' : '-';
    }
    function detailGrid(rows) {
        return '<div class="detail-grid">' + rows.filter(function (r) { return r[1] !== undefined && r[1] !== null && r[1] !== ''; })
            .map(function (r) { return '<div class="k">' + esc(r[0]) + '</div><div>' + r[1] + '</div>'; }).join('') + '</div>';
    }

    // ------------------------------------------------------------------
    // Tables
    // ------------------------------------------------------------------
    const tableSpecs = {
        'tab-cells': {
            rows: data.cells,
            columns: [
                { key: 'id', label: 'ID', numeric: true, render: function (c) { return link('cell', c.id); } },
                { key: 'name', label: 'Name' },
                { key: 'universe', label: 'Universe', numeric: true, render: function (c) { return c.universe === undefined ? '' : link('universe', c.universe); } },
                { key: 'fillType', label: 'Fill type' },
                {
                    key: 'fill', label: 'Fill', render: fillHtml,
                    text: function (c) {
                        if (c.fillType === 'material') return (c.materials || []).map(function (m) { const mm = materials.get(m); return m === -1 ? 'void' : m + (mm && mm.name ? ' ' + mm.name : ''); }).join(' ');
                        if (c.fillType === 'universe') return 'universe ' + c.fillUniverse;
                        if (c.fillType === 'lattice') return 'lattice ' + c.lattice;
                        return '';
                    }
                },
                { key: 'temperature', label: 'Temperature (K)', numeric: true, text: function (c) { return rangeText(c.temperatureRange); }, sortValue: function (c) { return c.temperatureRange ? c.temperatureRange[0] : NaN; } },
                { key: 'region', label: 'Region', render: function (c) { return regionHtml(c.region); } }
            ],
            rowId: function (c) { return c.id; },
            detail: cellDetail,
            csv: function () {
                return {
                    headers: ['id', 'name', 'universe', 'fill_type', 'fill', 'temperature_K', 'region'],
                    rows: data.cells.map(function (c) {
                        return [c.id, c.name || '', c.universe, c.fillType,
                            c.fillType === 'material' ? (c.materials || []).join(' ') : (c.fillType === 'universe' ? c.fillUniverse : c.lattice),
                            rangeText(c.temperatureRange), c.region || ''];
                    })
                };
            }
        },
        'tab-surfaces': {
            rows: data.surfaces,
            columns: [
                { key: 'id', label: 'ID', numeric: true, render: function (s) { return link('surface', s.id); } },
                { key: 'name', label: 'Name' },
                { key: 'type', label: 'Type' },
                { key: 'boundaryType', label: 'Boundary' },
                {
                    key: 'coefficients', label: 'Coefficients',
                    text: function (s) { return s.coefficients.map(function (v, i) { return (s.coefficientNames[i] || 'c' + i) + '=' + fmt(v); }).join(', '); }
                },
                { key: 'usedBy', label: 'Cells', numeric: true, text: function (s) { return (cellsBySurface.get(s.id) || []).length; } }
            ],
            rowId: function (s) { return s.id; },
            detail: surfaceDetail,
            csv: function () {
                return {
                    headers: ['id', 'name', 'type', 'boundary_type', 'coefficients'],
                    rows: data.surfaces.map(function (s) { return [s.id, s.name || '', s.type, s.boundaryType || '', s.coefficients.join(' ')]; })
                };
            }
        },
        'tab-materials': {
            rows: data.materials,
            columns: [
                { key: 'id', label: 'ID', numeric: true, render: function (m) { return link('material', m.id); } },
                { key: 'name', label: 'Name' },
                { key: 'atomDensity', label: 'Atom density (atom/b-cm)', numeric: true, text: function (m) { return fmt(m.atomDensity); } },
                { key: 'nNuclides', label: 'Nuclides', numeric: true, text: function (m) { return m.nuclides.length; } },
                { key: 'temperature', label: 'Temperature (K)', numeric: true, text: function (m) { return m.temperature === undefined ? '' : fmt(m.temperature); } },
                { key: 'volume', label: 'Volume (cm³)', numeric: true, text: function (m) { return m.volume === undefined ? '' : fmt(m.volume); } },
                { key: 'depletable', label: 'Depletable', text: function (m) { return m.depletable === undefined ? '' : (m.depletable ? 'yes' : 'no'); } },
                { key: 'sab', label: 'S(α,β)', text: function (m) { return (m.sabNames || []).join(', '); } },
                { key: 'usedBy', label: 'Cells', numeric: true, text: function (m) { return (cellsByMaterial.get(m.id) || []).length; } }
            ],
            rowId: function (m) { return m.id; },
            detail: materialDetail,
            csv: function () {
                const rows = [];
                data.materials.forEach(function (m) {
                    m.nuclides.forEach(function (n) { rows.push([m.id, m.name || '', n.name, n.density]); });
                });
                return { headers: ['material_id', 'material_name', 'nuclide', 'atom_density_atom_per_b_cm'], rows: rows };
            }
        },
        'tab-universes': {
            rows: data.universes,
            columns: [
                { key: 'id', label: 'ID', numeric: true, render: function (u) { return link('universe', u.id) + (data.rootUniverses.indexOf(u.id) !== -1 ? ' <span class="badge">root</span>' : ''); } },
                { key: 'nCells', label: 'Cells', numeric: true, text: function (u) { return u.cells.length; } },
                { key: 'cells', label: 'Cell IDs', render: function (u) { return links('cell', u.cells, 20); } },
                { key: 'geomType', label: 'Geometry' },
                {
                    key: 'usedBy', label: 'Used by',
                    render: function (u) {
                        const parts = [];
                        const c = cellsByFillUniverse.get(u.id);
                        const l = latticesByUniverse.get(u.id);
                        if (c) parts.push('cells ' + links('cell', c, 10));
                        if (l) parts.push('lattices ' + links('lattice', l, 10));
                        return parts.join('; ');
                    },
                    text: function (u) { return ((cellsByFillUniverse.get(u.id) || []).length + (latticesByUniverse.get(u.id) || []).length) + ''; }
                }
            ],
            rowId: function (u) { return u.id; },
            detail: universeDetail,
            csv: function () {
                return {
                    headers: ['id', 'cells', 'geom_type'],
                    rows: data.universes.map(function (u) { return [u.id, u.cells.join(' '), u.geomType || '']; })
                };
            }
        },
        'tab-lattices': {
            rows: data.lattices,
            columns: [
                { key: 'id', label: 'ID', numeric: true, render: function (l) { return link('lattice', l.id); } },
                { key: 'name', label: 'Name' },
                { key: 'type', label: 'Type' },
                { key: 'size', label: 'Size', text: latticeSize },
                { key: 'pitch', label: 'Pitch (cm)', text: function (l) { return vec(l.pitch); } },
                { key: 'outer', label: 'Outer universe', render: function (l) { return l.outer !== undefined && l.outer >= 0 ? link('universe', l.outer) : ''; } }
            ],
            rowId: function (l) { return l.id; },
            detail: latticeDetail,
            csv: function () {
                return {
                    headers: ['id', 'name', 'type', 'size', 'pitch', 'outer'],
                    rows: data.lattices.map(function (l) { return [l.id, l.name || '', l.type, latticeSize(l), (l.pitch || []).join(' '), l.outer]; })
                };
            }
        },
        'tab-nuclides': {
            rows: data.nuclides.concat((data.macroscopics || []).map(function (n) { return { name: n, macroscopic: true }; })),
            columns: [
                { key: 'name', label: 'Nuclide', render: function (n) { return link('nuclide', n.name, n.name) + (n.macroscopic ? ' <span class="badge">macroscopic</span>' : ''); } },
                { key: 'awr', label: 'Atomic weight ratio', numeric: true, text: function (n) { return n.awr === undefined ? '' : fmt(n.awr, 7); } },
                { key: 'materials', label: 'Materials', render: function (n) { return links('material', materialsByNuclide.get(n.name) || [], 15); }, text: function (n) { return (materialsByNuclide.get(n.name) || []).join(' '); } }
            ],
            rowId: function (n) { return n.name; },
            detail: nuclideDetail,
            csv: function () {
                return { headers: ['nuclide', 'awr'], rows: data.nuclides.map(function (n) { return [n.name, n.awr]; }) };
            }
        },
        'tab-tallies': {
            rows: data.tallies,
            columns: [
                { key: 'id', label: 'ID', numeric: true },
                { key: 'name', label: 'Name' }
            ],
            rowId: function (t) { return t.id; },
            csv: function () { return { headers: ['id', 'name'], rows: data.tallies.map(function (t) { return [t.id, t.name || '']; }) }; }
        }
    };

    function latticeSize(l) {
        if (l.type === 'hexagonal') return (l.nRings || '?') + ' rings × ' + (l.nAxial || 1) + ' axial';
        return (l.dimension || []).join(' × ');
    }

    // ------------------------------------------------------------------
    // Detail panels
    // ------------------------------------------------------------------
    function showDetail(tabId, html) {
        const el = document.getElementById(tabId + '-detail');
        if (el) {
            el.innerHTML = html ? '<div class="detail-panel">' + html + '</div>' : '';
            if (html) el.scrollIntoView({ block: 'nearest' });
        }
    }

    function cellDetail(id) {
        const c = cells.get(Number(id));
        if (!c) return '';
        return '<h3>Cell ' + c.id + (c.name ? ' — ' + esc(c.name) : '') + '</h3>' + detailGrid([
            ['Universe', c.universe === undefined ? '' : link('universe', c.universe)],
            ['Fill', fillHtml(c)],
            ['Temperature', rangeText(c.temperatureRange, 'K')],
            ['Density multiplier', rangeText(c.densityMultiplierRange)],
            ['Translation', c.translation ? vec(c.translation) + ' cm' : ''],
            ['Rotation', c.rotation ? vec(c.rotation) : ''],
            ['Geometry type', esc(c.geomType || '')],
            ['Region', regionHtml(c.region)],
            ['Surfaces in region', c.regionSurfaces.length ? links('surface', c.regionSurfaces) : '']
        ]);
    }

    function surfaceDetail(id) {
        const s = surfaces.get(Number(id));
        if (!s) return '';
        return '<h3>Surface ' + s.id + (s.name ? ' — ' + esc(s.name) : '') + '</h3>' + detailGrid([
            ['Type', esc(s.type)],
            ['Boundary condition', esc(s.boundaryType || '')],
            ['Albedo', s.albedo === undefined ? '' : fmt(s.albedo)],
            ['Periodic partner', s.periodicSurfaceId === undefined ? '' : link('surface', s.periodicSurfaceId)],
            ['Coefficients', s.coefficients.map(function (v, i) { return esc(s.coefficientNames[i] || 'c' + i) + ' = ' + fmt(v, 8); }).join('<br>')],
            ['Used in cells', links('cell', cellsBySurface.get(s.id) || [], 100)]
        ]);
    }

    function materialDetail(id) {
        const m = materials.get(Number(id));
        if (!m) return '';
        const total = m.nuclides.reduce(function (sum, n) { return sum + (isFinite(n.density) ? n.density : 0); }, 0);
        const sorted = m.nuclides.slice().sort(function (a, b) { return b.density - a.density; });
        let html = '<h3>Material ' + m.id + (m.name ? ' — ' + esc(m.name) : '') + '</h3>' + detailGrid([
            ['Atom density', m.atomDensity === undefined ? '' : fmt(m.atomDensity) + ' atom/b-cm'],
            ['Temperature', m.temperature === undefined ? '' : fmt(m.temperature) + ' K'],
            ['Volume', m.volume === undefined ? '' : fmt(m.volume) + ' cm³'],
            ['Depletable', m.depletable === undefined ? '' : (m.depletable ? 'yes' : 'no')],
            ['S(α,β) tables', esc((m.sabNames || []).join(', '))],
            ['Macroscopic data', esc((m.macroscopics || []).join(', '))],
            ['Used in cells', links('cell', cellsByMaterial.get(m.id) || [], 100)]
        ]);
        if (sorted.length > 0) {
            html += '<h3>Composition (' + sorted.length + ' nuclides)</h3>';
            html += '<div class="controls"><label>Chart: <select id="compScale"><option value="linear">Linear</option><option value="logarithmic">Logarithmic</option></select></label>' +
                '<button class="action" id="compPng">Export PNG</button></div>';
            html += '<div class="chart-container"><div class="chart-wrapper" style="height: ' + (120 + 24 * Math.min(sorted.length, 30)) + 'px"><canvas id="compChart"></canvas></div>' +
                (sorted.length > 30 ? '<div class="note">Chart shows the 30 most abundant nuclides.</div>' : '') + '</div>';
            html += '<div class="table-container"><table><thead><tr><th>Nuclide</th><th>Atom density (atom/b-cm)</th><th>Atom fraction</th></tr></thead><tbody>';
            sorted.forEach(function (n) {
                html += '<tr><td>' + link('nuclide', n.name, n.name) + '</td><td class="num">' + OpenMC.fmtExp(n.density, 5) + '</td><td class="num">' +
                    (total > 0 ? (100 * n.density / total).toPrecision(5) + ' %' : '-') + '</td></tr>';
            });
            html += '</tbody></table></div>';
        }
        setTimeout(function () { drawComposition(m, sorted, total); }, 0);
        return html;
    }

    function drawComposition(m, sorted, total) {
        const canvas = document.getElementById('compChart');
        if (!canvas) return;
        const top = sorted.slice(0, 30);
        const scaleSelect = document.getElementById('compScale');
        function draw() {
            if (compositionChart) compositionChart.destroy();
            compositionChart = new Chart(canvas, {
                type: 'bar',
                data: {
                    labels: top.map(function (n) { return n.name; }),
                    datasets: [{
                        label: 'Atom fraction (%)',
                        data: top.map(function (n) { return total > 0 ? 100 * n.density / total : 0; }),
                        backgroundColor: OpenMC.color(0, 0.6),
                        borderColor: OpenMC.color(0)
                    }]
                },
                options: {
                    indexAxis: 'y',
                    responsive: true,
                    maintainAspectRatio: false,
                    animation: false,
                    plugins: { legend: { display: false }, title: { display: true, text: 'Material ' + m.id + ' composition (atom %)' } },
                    scales: {
                        x: { type: scaleSelect.value, title: { display: true, text: 'Atom fraction (%)' } },
                        y: { ticks: { autoSkip: false } }
                    }
                }
            });
        }
        scaleSelect.addEventListener('change', draw);
        document.getElementById('compPng').addEventListener('click', function () {
            OpenMC.exportCanvasPng(canvas, data.fileName.replace(/\.h5$/, '') + '-material-' + m.id + '-composition');
        });
        draw();
    }

    function universeDetail(id) {
        const u = universes.get(Number(id));
        if (!u) return '';
        return '<h3>Universe ' + u.id + (data.rootUniverses.indexOf(u.id) !== -1 ? ' <span class="badge">root</span>' : '') + '</h3>' + detailGrid([
            ['Geometry type', esc(u.geomType || '')],
            ['Filename', esc(u.filename || '')],
            ['Cells', links('cell', u.cells, 200)],
            ['Fills cells', links('cell', cellsByFillUniverse.get(u.id) || [], 100)],
            ['Used in lattices', links('lattice', latticesByUniverse.get(u.id) || [], 100)]
        ]);
    }

    function latticeDetail(id) {
        const l = lattices.get(Number(id));
        if (!l) return '';
        const counts = new Map();
        l.universes.forEach(function (u) { if (u >= 0) counts.set(u, (counts.get(u) || 0) + 1); });
        const unique = Array.from(counts.keys()).sort(function (a, b) { return a - b; });
        let html = '<h3>Lattice ' + l.id + (l.name ? ' — ' + esc(l.name) : '') + '</h3>' + detailGrid([
            ['Type', esc(l.type)],
            ['Size', esc(latticeSize(l))],
            ['Pitch', vec(l.pitch) + ' cm'],
            ['Lower left', l.lowerLeft ? vec(l.lowerLeft) + ' cm' : ''],
            ['Center', l.center ? vec(l.center) + ' cm' : ''],
            ['Orientation', esc(l.orientation || '')],
            ['Outer universe', l.outer !== undefined && l.outer >= 0 ? link('universe', l.outer) : 'none'],
            ['Filled into cells', links('cell', cellsByLattice.get(l.id) || [], 100)],
            ['Universes used', unique.map(function (u) { return link('universe', u) + ' ×' + counts.get(u); }).join(', ')]
        ]);
        const shape = l.universesShape || [];
        if (shape.length === 3 && shape[1] * shape[2] <= 2500) {
            const nz = shape[0], ny = shape[1], nx = shape[2];
            html += '<h3>Universe map</h3>';
            if (nz > 1) {
                html += '<div class="controls"><label>Axial level: <select id="latLevel">';
                for (let k = 0; k < nz; k++) html += '<option value="' + k + '">' + (k + 1) + '</option>';
                html += '</select></label></div>';
            }
            html += '<div id="latGrid" class="table-container"></div>';
            html += '<div class="note">' + (l.type === 'hexagonal'
                ? 'Hexagonal lattice stored on a skewed square grid as in the HDF5 file; faded cells are unused positions.'
                : 'Rows are shown top to bottom with increasing y going up, matching the OpenMC input ordering.') + '</div>';
            setTimeout(function () {
                function drawLevel(k) {
                    let grid = '<table class="lattice-grid">';
                    for (let j = 0; j < ny; j++) {
                        grid += '<tr>';
                        for (let i = 0; i < nx; i++) {
                            const u = l.universes[k * nx * ny + j * nx + i];
                            grid += u < 0 ? '<td class="unused">·</td>' : '<td>' + link('universe', u) + '</td>';
                        }
                        grid += '</tr>';
                    }
                    document.getElementById('latGrid').innerHTML = grid + '</table>';
                }
                const sel = document.getElementById('latLevel');
                if (sel) sel.addEventListener('change', function () { drawLevel(Number(sel.value)); });
                drawLevel(0);
            }, 0);
        } else if (shape.length === 3) {
            html += '<div class="note">Lattice is too large to display as a grid (' + shape.join(' × ') + ').</div>';
        }
        return html;
    }

    function nuclideDetail(name) {
        const mats = materialsByNuclide.get(name) || [];
        let html = '<h3>Nuclide ' + esc(name) + '</h3>';
        if (mats.length === 0) return html + '<div class="note">Not used in any material.</div>';
        html += '<table><thead><tr><th>Material</th><th>Atom density (atom/b-cm)</th></tr></thead><tbody>';
        mats.forEach(function (id) {
            const m = materials.get(id);
            const entry = m.nuclides.filter(function (n) { return n.name === name; })[0];
            html += '<tr><td>' + materialLink(id) + '</td><td class="num">' + OpenMC.fmtExp(entry ? entry.density : NaN, 5) + '</td></tr>';
        });
        return html + '</tbody></table>';
    }

    // ------------------------------------------------------------------
    // Navigation
    // ------------------------------------------------------------------
    const kindToTab = {
        cell: 'tab-cells', surface: 'tab-surfaces', material: 'tab-materials',
        universe: 'tab-universes', lattice: 'tab-lattices', nuclide: 'tab-nuclides'
    };

    function goTo(kind, id) {
        const tabId = kindToTab[kind];
        if (!tabId || !tables[tabId]) return;
        OpenMC.activateTab(tabId);
        const spec = tableSpecs[tabId];
        const filter = document.querySelector('.table-filter[data-table="' + tabId + '"]');
        tables[tabId].reveal(id);
        if (filter && !tables[tabId].filterText) filter.value = '';
        showDetail(tabId, spec.detail ? spec.detail(id) : '');
    }

    document.addEventListener('click', function (event) {
        const target = event.target.closest ? event.target.closest('[data-goto]') : null;
        if (target) {
            event.preventDefault();
            const value = target.getAttribute('data-goto');
            const idx = value.indexOf(':');
            goTo(value.slice(0, idx), value.slice(idx + 1));
            return;
        }
        const exportButton = event.target.closest ? event.target.closest('[data-export]') : null;
        if (exportButton) {
            const tabId = exportButton.getAttribute('data-export');
            const spec = tableSpecs[tabId];
            if (spec && spec.csv) {
                const out = spec.csv();
                OpenMC.exportCsv(data.fileName.replace(/\.h5$/, '') + '-' + tabId.replace('tab-', ''), out.headers, out.rows);
            }
        }
    });

    document.addEventListener('DOMContentLoaded', init);
    if (document.readyState !== 'loading') init();

    let initialised = false;
    function init() {
        if (initialised) return;
        initialised = true;
        OpenMC.setupChartDefaults();
        OpenMC.initTabs();
        Object.keys(tableSpecs).forEach(function (tabId) {
            const container = document.getElementById(tabId + '-table');
            if (!container) return;
            const spec = tableSpecs[tabId];
            tables[tabId] = new OpenMC.DataTable({
                container: container,
                columns: spec.columns,
                rows: spec.rows,
                rowId: spec.rowId,
                maxRows: 500,
                emptyMessage: 'Nothing to show.'
            });
        });
        document.querySelectorAll('.table-filter').forEach(function (input) {
            input.addEventListener('input', function () {
                const table = tables[input.getAttribute('data-table')];
                if (table) table.setFilter(input.value);
            });
        });
    }
})();
