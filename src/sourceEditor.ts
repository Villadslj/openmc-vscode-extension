import * as vscode from 'vscode';
import * as path from 'path';
import { FileRenderer } from './editorRouter';
import { readSourceFile, SourceSummary } from './sourceParser';
import { pdgName } from './particles';
import { escapeHtml, formatNumber, renderPage, renderErrorPage, renderLoadingPage } from './webviewCommon';

const SAMPLE_SIZE = 100000;
const TABLE_ROWS = 1000;

/** Viewer for OpenMC source files (source.h5, surface_source.h5) and MCPL files. */
export class SourceEditorProvider implements FileRenderer {
    constructor(private readonly context: vscode.ExtensionContext) {}

    async render(uri: vscode.Uri, panel: vscode.WebviewPanel): Promise<void> {
        let disposed = false;
        const disposeSubscription = panel.onDidDispose(() => { disposed = true; });
        const fileName = path.basename(uri.fsPath);
        let summary: SourceSummary;
        try {
            summary = await vscode.window.withProgress(
                { location: vscode.ProgressLocation.Notification, title: `Reading ${fileName}`, cancellable: true },
                (progress, token) => {
                    let lastPercent = 0;
                    return readSourceFile(uri.fsPath, {
                        sampleSize: SAMPLE_SIZE,
                        tableRows: TABLE_ROWS,
                        onProgress: (read, total) => {
                            if (total > 0) {
                                const percent = Math.min(100, (100 * read) / total);
                                progress.report({ increment: percent - lastPercent, message: `${read.toLocaleString()} / ${total.toLocaleString()} particles` });
                                lastPercent = percent;
                            } else {
                                progress.report({ message: `${read.toLocaleString()} particles` });
                            }
                            if (!disposed && !token.isCancellationRequested) {
                                panel.webview.html = renderLoadingPage(`Reading ${fileName}: ${read.toLocaleString()}${total > 0 ? ` / ${total.toLocaleString()}` : ''} particles…`);
                            }
                            return !(disposed || token.isCancellationRequested);
                        }
                    });
                }
            );
        } catch (error) {
            disposeSubscription.dispose();
            if (!disposed) {
                panel.webview.html = renderErrorPage(
                    'Error Loading Source File',
                    error instanceof Error ? error.message : String(error),
                    'Supported formats: OpenMC source.h5 / surface_source.h5 (source_bank dataset) and MCPL (.mcpl, .mcpl.gz).'
                );
            }
            return;
        }
        disposeSubscription.dispose();
        if (disposed) {
            return;
        }
        panel.webview.html = this.getContent(summary, uri, panel.webview);
    }

    private getContent(s: SourceSummary, uri: vscode.Uri, webview: vscode.Webview): string {
        const infoItems: Array<[string, string]> = [
            ['File', uri.fsPath],
            ['Particles in file', s.declaredParticles.toLocaleString()],
            ['Particles read', s.nParticles.toLocaleString() + (s.stopped ? ' (stopped early)' : '')],
            ['Total weight', formatNumber(s.totalWeight)],
            ...s.info
        ];
        const warnings = [...s.warnings];
        if (s.stopped) {
            warnings.push('Reading was cancelled; statistics and plots only cover the particles read so far.');
        }
        const mcplSection = s.mcpl && (s.mcpl.comments.length > 0 || s.mcpl.blobs.length > 0) ? `
        <h3>MCPL Header</h3>
        ${s.mcpl.comments.length ? `<div class="table-container"><table><thead><tr><th>Comment</th></tr></thead><tbody>${s.mcpl.comments.map(c => `<tr><td style="white-space: pre-wrap">${escapeHtml(c)}</td></tr>`).join('')}</tbody></table></div>` : ''}
        ${s.mcpl.blobs.length ? `<div class="table-container"><table><thead><tr><th>Binary blob key</th><th>Size (bytes)</th></tr></thead><tbody>${s.mcpl.blobs.map(b => `<tr><td>${escapeHtml(b.key)}</td><td class="num">${b.length}</td></tr>`).join('')}</tbody></table></div>` : ''}` : '';

        const body = `
    <h1>Source File: ${escapeHtml(path.basename(uri.fsPath))}</h1>
    <div class="section">
        <h2>General Information</h2>
        <div class="info-grid">
            ${infoItems.map(([label, value]) => `<div class="info-item"><div class="info-label">${escapeHtml(label)}</div><div class="info-value">${escapeHtml(value)}</div></div>`).join('')}
        </div>
        ${warnings.map(w => `<div class="warning">${escapeHtml(w)}</div>`).join('')}
        ${mcplSection}
    </div>
    <div class="section">
        <div class="tabs">
            <button data-tab="tab-stats" class="active">Statistics</button>
            <button data-tab="tab-dist">Distributions</button>
            <button data-tab="tab-pos">Positions</button>
            <button data-tab="tab-table">Particles</button>
        </div>
        <div class="tab-panel active" id="tab-stats">
            <h3>Quantities</h3>
            <div id="statsTable"></div>
            <div class="chart-grid">
                <div><h3>Particle types</h3><div id="typeTable"></div></div>
                ${s.hasSurfId ? '<div><h3>Surfaces (surf_id)</h3><div id="surfaceTable"></div></div>' : ''}
                ${s.hasDelayedGroup && s.delayedGroups.some(d => d.key !== '0') ? '<div><h3>Delayed groups</h3><div id="delayedTable"></div></div>' : ''}
            </div>
        </div>
        <div class="tab-panel" id="tab-dist">
            <div class="controls">
                <label>Quantity: <select id="histQuantity">
                    <option value="energy">Energy</option>
                    <option value="mu">Direction cosine w (μ)</option>
                    <option value="time">Time</option>
                    <option value="weight">Weight</option>
                    <option value="x">x</option>
                    <option value="y">y</option>
                    <option value="z">z</option>
                </select></label>
                <label><input type="checkbox" id="histWeighted" checked> Weighted</label>
                <label><input type="checkbox" id="histLogY"> Log y</label>
                <label><input type="checkbox" id="histPerUnit"> Per unit (lethargy for energy)</label>
                <button class="action" id="histCsv">Export CSV</button>
                <button class="action" id="histPng">Export PNG</button>
            </div>
            <div class="chart-container"><div class="chart-wrapper" style="height: 420px"><canvas id="histChart"></canvas></div></div>
            <div class="note" id="histNote"></div>
        </div>
        <div class="tab-panel" id="tab-pos">
            <div class="controls">
                <label>Plot: <select id="scatterPlane">
                    <option value="xy">x–y</option>
                    <option value="xz">x–z</option>
                    <option value="yz">y–z</option>
                    <option value="xE">x–energy</option>
                    <option value="yE">y–energy</option>
                    <option value="zE">z–energy</option>
                </select></label>
                <label>Colour by: <select id="scatterColor">
                    <option value="type">Particle type</option>
                    ${s.hasSurfId ? '<option value="surface">Surface</option>' : ''}
                    <option value="none">None</option>
                </select></label>
                <label>Point size: <input type="range" id="pointSize" min="0.5" max="4" step="0.5" value="1"></label>
                <button class="action" id="scatterPng">Export PNG</button>
            </div>
            <div class="chart-container"><div class="chart-wrapper" style="height: 600px"><canvas id="scatterChart"></canvas></div></div>
            <div class="note">${s.sampleSize < s.nParticles
                ? `Showing a random sample of ${s.sampleSize.toLocaleString()} of ${s.nParticles.toLocaleString()} particles.`
                : `Showing all ${s.nParticles.toLocaleString()} particles.`}</div>
        </div>
        <div class="tab-panel" id="tab-table">
            <div class="controls">
                <label>Filter: <input type="search" id="rowFilter" placeholder="Search particles..." size="40"></label>
                <button class="action" id="rowsCsv">Export CSV</button>
            </div>
            <div id="rowsTable"></div>
            <div class="note">${s.firstRows.length < s.nParticles ? `Showing the first ${s.firstRows.length.toLocaleString()} particles in the file.` : ''}</div>
        </div>
    </div>`;

        return renderPage({
            webview,
            extensionPath: this.context.extensionPath,
            title: 'OpenMC Source Viewer',
            body,
            data: { ...s, fileName: path.basename(uri.fsPath), firstRows: s.firstRows.map(r => ({ ...r, particle: pdgName(r.pdg) })) },
            viewScripts: ['sourceView.js']
        });
    }
}
