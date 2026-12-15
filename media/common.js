/* Shared helpers for OpenMC webviews. Exposes a global `OpenMC` object. */
(function (global) {
    'use strict';

    let vscodeApi = null;

    /** acquireVsCodeApi() may only be called once per webview, so cache it. */
    function api() {
        if (!vscodeApi && typeof acquireVsCodeApi === 'function') {
            vscodeApi = acquireVsCodeApi();
        }
        return vscodeApi;
    }

    function post(message) {
        const a = api();
        if (a) a.postMessage(message);
    }

    function escapeHtml(text) {
        return String(text === undefined || text === null ? '' : text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    function fmt(value, digits) {
        const d = digits || 5;
        if (value === undefined || value === null || typeof value !== 'number' || isNaN(value)) return '-';
        if (!isFinite(value)) return String(value);
        if (value === 0) return '0';
        if (Number.isInteger(value) && Math.abs(value) < 1e15) return String(value);
        const abs = Math.abs(value);
        return abs >= 1e-3 && abs < 1e6 ? String(Number(value.toPrecision(d))) : value.toExponential(d - 1);
    }

    function fmtExp(value, digits) {
        if (value === undefined || value === null || !isFinite(value)) return 'n/a';
        return Number(value).toExponential(digits === undefined ? 4 : digits);
    }

    function formatCoord(value) {
        if (!isFinite(value)) return 'n/a';
        const abs = Math.abs(value);
        if (abs !== 0 && (abs < 0.01 || abs >= 10000)) return value.toExponential(2);
        return value.toFixed(2);
    }

    function csvCell(value) {
        const text = String(value === undefined || value === null ? '' : value);
        return /[",\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
    }

    function safeFileName(name) {
        return String(name || 'openmc').replace(/[^a-z0-9._-]+/gi, '-').replace(/-+/g, '-');
    }

    /** Exports rows (arrays of cells) as CSV through the extension host. */
    function exportCsv(fileName, headers, rows, preamble) {
        const lines = [];
        (preamble || []).forEach(function (line) { lines.push('# ' + line); });
        lines.push(headers.map(csvCell).join(','));
        rows.forEach(function (row) { lines.push(row.map(csvCell).join(',')); });
        post({
            command: 'exportPlot',
            format: 'csv',
            fileName: safeFileName(fileName) + '.csv',
            data: lines.join('\n')
        });
    }

    function exportCanvasPng(canvasOrId, fileName) {
        const canvas = typeof canvasOrId === 'string' ? document.getElementById(canvasOrId) : canvasOrId;
        if (!canvas || typeof canvas.toDataURL !== 'function') return;
        post({
            command: 'exportPlot',
            format: 'png',
            fileName: safeFileName(fileName) + '.png',
            data: canvas.toDataURL('image/png')
        });
    }

    function setupChartDefaults() {
        if (typeof Chart === 'undefined') return;
        const styles = getComputedStyle(document.body);
        Chart.defaults.color = (styles.getPropertyValue('--vscode-foreground') || '#cccccc').trim() || '#cccccc';
        Chart.defaults.borderColor = (styles.getPropertyValue('--vscode-panel-border') || '#444444').trim() || '#444444';
    }

    const PALETTE = [
        '#36a2eb', '#ff6384', '#4bc0c0', '#ff9f40', '#9966ff', '#ffcd56',
        '#c9cbcf', '#2ecc71', '#e74c3c', '#8e44ad', '#16a085', '#d35400'
    ];

    function color(i, alpha) {
        const hex = PALETTE[i % PALETTE.length];
        if (alpha === undefined) return hex;
        const r = parseInt(hex.slice(1, 3), 16);
        const g = parseInt(hex.slice(3, 5), 16);
        const b = parseInt(hex.slice(5, 7), 16);
        return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
    }

    /** Wires up `.tabs button[data-tab]` / `.tab-panel#<id>` pairs. */
    function initTabs(onChange) {
        document.querySelectorAll('.tabs button[data-tab]').forEach(function (button) {
            button.addEventListener('click', function () {
                activateTab(button.getAttribute('data-tab'));
                if (onChange) onChange(button.getAttribute('data-tab'));
            });
        });
    }

    function activateTab(id) {
        document.querySelectorAll('.tabs button[data-tab]').forEach(function (b) {
            b.classList.toggle('active', b.getAttribute('data-tab') === id);
        });
        document.querySelectorAll('.tab-panel').forEach(function (p) {
            p.classList.toggle('active', p.id === id);
        });
    }

    /**
     * Sortable, filterable table.
     * columns: [{ key, label, numeric?, render?(row) -> html, text?(row) -> string, sortValue?(row) }]
     */
    function DataTable(options) {
        this.container = typeof options.container === 'string'
            ? document.getElementById(options.container) : options.container;
        this.columns = options.columns;
        this.rows = options.rows || [];
        this.maxRows = options.maxRows || 1000;
        this.rowId = options.rowId || null;
        this.filterText = '';
        this.sortKey = options.sortKey || null;
        this.sortAsc = options.sortAsc !== false;
        this.emptyMessage = options.emptyMessage || 'No entries.';
        this.highlighted = null;
        this.render();
    }

    DataTable.prototype.cellText = function (column, row) {
        if (column.text) return String(column.text(row));
        const value = row[column.key];
        if (Array.isArray(value)) return value.join(' ');
        return value === undefined || value === null ? '' : String(value);
    };

    DataTable.prototype.sortNumber = function (column, row) {
        if (column.sortValue) return column.sortValue(row);
        const value = row[column.key];
        if (typeof value === 'number') return value;
        if (column.text) {
            const text = String(column.text(row)).trim();
            return text === '' ? NaN : Number(text);
        }
        return value === undefined || value === null || value === '' ? NaN : value;
    };

    DataTable.prototype.setFilter = function (text) {
        this.filterText = String(text || '').trim().toLowerCase();
        this.render();
    };

    DataTable.prototype.setRows = function (rows) {
        this.rows = rows || [];
        this.render();
    };

    DataTable.prototype.visibleRows = function () {
        const self = this;
        let rows = this.rows;
        if (this.filterText) {
            const terms = this.filterText.split(/\s+/).filter(Boolean);
            rows = rows.filter(function (row) {
                const haystack = self.columns.map(function (c) { return self.cellText(c, row); }).join(' ').toLowerCase();
                return terms.every(function (t) { return haystack.indexOf(t) !== -1; });
            });
        }
        if (this.sortKey) {
            const column = this.columns.filter(function (c) { return c.key === self.sortKey; })[0];
            if (column) {
                const dir = this.sortAsc ? 1 : -1;
                rows = rows.slice().sort(function (a, b) {
                    if (column.numeric) {
                        const va = Number(self.sortNumber(column, a));
                        const vb = Number(self.sortNumber(column, b));
                        const na = isNaN(va), nb = isNaN(vb);
                        if (na || nb) return na === nb ? 0 : (na ? 1 : -1);
                        return (va - vb) * dir;
                    }
                    return self.cellText(column, a).localeCompare(self.cellText(column, b), undefined, { numeric: true }) * dir;
                });
            }
        }
        return rows;
    };

    DataTable.prototype.render = function () {
        if (!this.container) return;
        const self = this;
        const rows = this.visibleRows();
        let html = '<div class="table-container"><table><thead><tr>';
        this.columns.forEach(function (c) {
            const arrow = self.sortKey === c.key ? (self.sortAsc ? ' ▲' : ' ▼') : '';
            html += '<th class="sortable" data-key="' + escapeHtml(c.key) + '">' + escapeHtml(c.label) + arrow + '</th>';
        });
        html += '</tr></thead><tbody>';
        const shown = rows.slice(0, this.maxRows);
        shown.forEach(function (row) {
            const id = self.rowId ? String(self.rowId(row)) : null;
            const highlight = id !== null && id === self.highlighted;
            html += '<tr' + (id !== null ? ' data-row-id="' + escapeHtml(id) + '"' : '') + (highlight ? ' class="highlight"' : '') + '>';
            self.columns.forEach(function (c) {
                const content = c.render ? c.render(row) : escapeHtml(self.cellText(c, row));
                html += '<td' + (c.numeric ? ' class="num"' : '') + '>' + content + '</td>';
            });
            html += '</tr>';
        });
        if (shown.length === 0) {
            html += '<tr><td colspan="' + this.columns.length + '" class="empty-message">' + escapeHtml(this.emptyMessage) + '</td></tr>';
        }
        html += '</tbody></table></div>';
        if (rows.length > shown.length) {
            html += '<div class="note">Showing ' + shown.length + ' of ' + rows.length + ' rows.' +
                (this.filterText ? ' Refine the filter to narrow the list.' : ' Use the filter to narrow the list.') + '</div>';
        } else if (this.filterText) {
            html += '<div class="note">' + rows.length + ' of ' + this.rows.length + ' rows match the filter.</div>';
        }
        this.container.innerHTML = html;
        this.container.querySelectorAll('th.sortable').forEach(function (th) {
            th.addEventListener('click', function () {
                const key = th.getAttribute('data-key');
                if (self.sortKey === key) {
                    self.sortAsc = !self.sortAsc;
                } else {
                    self.sortKey = key;
                    self.sortAsc = true;
                }
                self.render();
            });
        });
    };

    /** Highlights a row by id and scrolls it into view, clearing the filter if it hides the row. */
    DataTable.prototype.reveal = function (id) {
        const self = this;
        this.highlighted = String(id);
        const visible = this.visibleRows().slice(0, this.maxRows).some(function (row) {
            return self.rowId && String(self.rowId(row)) === self.highlighted;
        });
        if (!visible) {
            this.filterText = '';
        }
        this.render();
        const rowsEls = this.container.querySelectorAll('tr[data-row-id]');
        for (let i = 0; i < rowsEls.length; i++) {
            if (rowsEls[i].getAttribute('data-row-id') === this.highlighted) {
                rowsEls[i].scrollIntoView({ block: 'center' });
                return rowsEls[i];
            }
        }
        return null;
    };

    /**
     * Step-style histogram chart from bin edges (n+1) and counts (n).
     * options: { label, xLabel, yLabel, logX, logY, title }
     */
    function histogramChart(canvas, edges, counts, options) {
        const opts = options || {};
        const logY = !!opts.logY;
        const data = [];
        for (let i = 0; i < counts.length; i++) {
            const y = logY && counts[i] <= 0 ? null : counts[i];
            data.push({ x: edges[i], y: y });
            data.push({ x: edges[i + 1], y: y });
        }
        return new Chart(canvas, {
            type: 'line',
            data: {
                datasets: [{
                    label: opts.label || 'Counts',
                    data: data,
                    borderColor: opts.color || color(0),
                    backgroundColor: opts.fillColor || color(0, 0.25),
                    fill: !logY,
                    pointRadius: 0,
                    borderWidth: 1.5,
                    spanGaps: false
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                parsing: false,
                animation: false,
                interaction: { intersect: false, mode: 'nearest', axis: 'x' },
                plugins: {
                    legend: { display: false },
                    title: { display: !!opts.title, text: opts.title },
                    tooltip: {
                        callbacks: {
                            label: function (ctx) {
                                const i = Math.floor(ctx.dataIndex / 2);
                                return '[' + fmt(edges[i], 4) + ', ' + fmt(edges[i + 1], 4) + '): ' + fmt(counts[i], 5);
                            }
                        }
                    }
                },
                scales: {
                    x: { type: opts.logX ? 'logarithmic' : 'linear', title: { display: !!opts.xLabel, text: opts.xLabel } },
                    y: { type: logY ? 'logarithmic' : 'linear', title: { display: true, text: opts.yLabel || 'Counts' }, beginAtZero: !logY }
                }
            }
        });
    }

    /**
     * Bins values into nBins equal-width (or log-width) bins.
     * Returns { edges, counts } or null if there are no usable values.
     */
    function histogram(values, options) {
        const opts = options || {};
        const nBins = opts.nBins || 50;
        const usable = values.filter(function (v) { return isFinite(v) && (!opts.log || v > 0); });
        if (usable.length === 0) return null;
        let min = Infinity, max = -Infinity;
        usable.forEach(function (v) { if (v < min) min = v; if (v > max) max = v; });
        let lo = opts.log ? Math.log10(min) : min;
        let hi = opts.log ? Math.log10(max) : max;
        if (hi <= lo) {
            const pad = opts.log ? 0.5 : (Math.abs(lo) > 0 ? Math.abs(lo) * 0.05 : 0.5);
            lo -= pad;
            hi += pad;
        }
        const edges = [];
        for (let i = 0; i <= nBins; i++) {
            const t = lo + (hi - lo) * i / nBins;
            edges.push(opts.log ? Math.pow(10, t) : t);
        }
        const counts = new Array(nBins).fill(0);
        usable.forEach(function (v) {
            const t = opts.log ? Math.log10(v) : v;
            let i = Math.floor((t - lo) / (hi - lo) * nBins);
            if (i >= nBins) i = nBins - 1;
            if (i < 0) i = 0;
            counts[i] += 1;
        });
        return { edges: edges, counts: counts };
    }

    /** Scatter chart. groups: [{ label, points: [{x, y}], colorIndex? }] */
    function scatterChart(canvas, groups, options) {
        const opts = options || {};
        return new Chart(canvas, {
            type: 'scatter',
            data: {
                datasets: groups.map(function (g, i) {
                    const c = g.colorIndex === undefined ? i : g.colorIndex;
                    return {
                        label: g.label,
                        data: g.points,
                        backgroundColor: color(c, opts.alpha || 0.5),
                        borderColor: color(c, 0.9),
                        pointRadius: g.pointRadius || opts.pointRadius || 1.5,
                        pointHoverRadius: 4
                    };
                })
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                parsing: false,
                animation: false,
                plugins: {
                    legend: { display: groups.length > 1 },
                    title: { display: !!opts.title, text: opts.title },
                    tooltip: {
                        callbacks: {
                            label: opts.tooltip || function (ctx) {
                                return ctx.dataset.label + ': (' + fmt(ctx.parsed.x, 4) + ', ' + fmt(ctx.parsed.y, 4) + ')';
                            }
                        }
                    }
                },
                onClick: opts.onClick,
                scales: {
                    x: { type: 'linear', title: { display: !!opts.xLabel, text: opts.xLabel } },
                    y: { type: 'linear', title: { display: !!opts.yLabel, text: opts.yLabel } }
                }
            }
        });
    }

    global.OpenMC = {
        api: api,
        post: post,
        escapeHtml: escapeHtml,
        fmt: fmt,
        fmtExp: fmtExp,
        formatCoord: formatCoord,
        csvCell: csvCell,
        safeFileName: safeFileName,
        exportCsv: exportCsv,
        exportCanvasPng: exportCanvasPng,
        setupChartDefaults: setupChartDefaults,
        color: color,
        initTabs: initTabs,
        activateTab: activateTab,
        DataTable: DataTable,
        histogram: histogram,
        histogramChart: histogramChart,
        scatterChart: scatterChart
    };
})(window);
