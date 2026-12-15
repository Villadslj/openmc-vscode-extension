import * as vscode from 'vscode';
import * as path from 'path';
import { FileRenderer } from './editorRouter';
import {
    parseWeightWindows, WeightWindowsData, WeightWindowSet, BoundQuantity, meshDims3,
    extractSlice, extractProfile, extractSpectrum
} from './weightWindowsParser';
import { escapeHtml, renderPage, renderErrorPage } from './webviewCommon';

/** JSON cannot carry NaN; unset bounds are sent as null. */
function nanToNull(values: number[]): Array<number | null> {
    return values.map(v => (Number.isFinite(v) ? v : null));
}

function clampInt(value: unknown, min: number, max: number): number {
    const n = Math.floor(Number(value));
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : min;
}

/** Viewer for OpenMC weight_windows.h5 files. */
export class WeightWindowsEditorProvider implements FileRenderer {
    constructor(private readonly context: vscode.ExtensionContext) {}

    async render(uri: vscode.Uri, panel: vscode.WebviewPanel): Promise<void> {
        let data: WeightWindowsData;
        try {
            data = await parseWeightWindows(uri.fsPath);
        } catch (error) {
            panel.webview.html = renderErrorPage(
                'Error Loading Weight Windows',
                error instanceof Error ? error.message : String(error),
                'Please ensure the file is a valid OpenMC weight_windows.h5 file.'
            );
            return;
        }

        const meshes = new Map(data.meshes.map(m => [m.id, m]));
        const sets = new Map(data.sets.map(s => [s.id, s]));
        const subscription = panel.webview.onDidReceiveMessage(message => {
            if (!message || typeof message !== 'object') {
                return;
            }
            const set = sets.get(Number(message.setId));
            if (!set) {
                return;
            }
            const dims = meshDims3(set.meshId === undefined ? undefined : meshes.get(set.meshId), set.nElements);
            const group = clampInt(message.group, 0, set.nEnergyGroups - 1);
            if (message.command === 'wwSlice') {
                const quantity: BoundQuantity = ['lower', 'upper', 'ratio'].includes(message.quantity) ? message.quantity : 'lower';
                const plane = ['xy', 'xz', 'yz'].includes(message.plane) ? message.plane : 'xy';
                const slice = extractSlice(set, dims, group, quantity, plane, Number(message.slice) || 0);
                panel.webview.postMessage({
                    command: 'wwSliceResult',
                    requestId: message.requestId,
                    slice: { ...slice, values: slice.values.map(nanToNull) }
                });
            } else if (message.command === 'wwProfile') {
                const axis = clampInt(message.axis, 0, 2);
                const ijk = Array.isArray(message.ijk) ? message.ijk : [0, 0, 0];
                const fixed: [number, number, number] = [
                    clampInt(ijk[0], 0, dims[0] - 1),
                    clampInt(ijk[1], 0, dims[1] - 1),
                    clampInt(ijk[2], 0, dims[2] - 1)
                ];
                const profile = extractProfile(set, dims, group, axis, fixed);
                const element = fixed[0] + dims[0] * (fixed[1] + dims[1] * fixed[2]);
                const spectrum = extractSpectrum(set, element);
                panel.webview.postMessage({
                    command: 'wwProfileResult',
                    requestId: message.requestId,
                    ijk: fixed,
                    axis,
                    profile: { lower: nanToNull(profile.lower), upper: nanToNull(profile.upper) },
                    spectrum: { lower: nanToNull(spectrum.lower), upper: nanToNull(spectrum.upper) }
                });
            }
        });
        panel.onDidDispose(() => subscription.dispose());

        panel.webview.html = this.getContent(data, uri, panel.webview);
    }

    private getContent(data: WeightWindowsData, uri: vscode.Uri, webview: vscode.Webview): string {
        const fileName = path.basename(uri.fsPath);
        const meshes = new Map(data.meshes.map(m => [m.id, m]));
        // Bounds stay on the extension side; the webview requests slices on demand.
        const sets = data.sets.map((s: WeightWindowSet) => {
            const { lower, upper, warnings, ...meta } = s;
            const mesh = s.meshId === undefined ? undefined : meshes.get(s.meshId);
            return { ...meta, dims: meshDims3(mesh, s.nElements) };
        });
        const infoItems: Array<[string, string | undefined]> = [
            ['File', uri.fsPath],
            ['File type', data.filetype],
            ['Format version', data.version],
            ['Weight window sets', String(data.sets.length)],
            ['Meshes', String(data.meshes.length)]
        ];

        const body = `
    <h1>Weight Windows: ${escapeHtml(fileName)}</h1>
    <div class="section">
        <h2>General Information</h2>
        <div class="info-grid">
            ${infoItems.filter(([, v]) => v !== undefined).map(([label, value]) => `<div class="info-item"><div class="info-label">${escapeHtml(label)}</div><div class="info-value">${escapeHtml(String(value))}</div></div>`).join('')}
        </div>
        ${data.warnings.map(w => `<div class="warning">${escapeHtml(w)}</div>`).join('')}
        ${data.sets.length === 0 ? '<div class="warning">The file contains no weight window sets.</div>' : ''}
    </div>
    ${data.sets.length ? `
    <div class="section">
        <h2>Weight Window Set</h2>
        <div class="controls">
            <label>Set: <select id="setSelect">${data.sets.map(s => `<option value="${s.id}">ID ${s.id} — ${escapeHtml(s.particleType)}</option>`).join('')}</select></label>
        </div>
        <div class="info-grid" id="setInfo"></div>
        <h3>Energy groups</h3>
        <div id="groupTable"></div>
    </div>
    <div class="section">
        <h2>Bounds Map</h2>
        <div class="controls">
            <label>Energy group: <select id="groupSelect"></select></label>
            <label>Show: <select id="quantitySelect">
                <option value="lower">Lower bound</option>
                <option value="upper">Upper bound</option>
                <option value="ratio">Upper / lower ratio</option>
            </select></label>
            <label>Plane: <select id="planeSelect"></select></label>
            <label><span id="sliceLabel">Slice</span>: <input type="range" id="sliceRange" min="0" max="0" value="0"> <span id="sliceValue"></span></label>
            <label>Colour scale: <select id="scaleSelect"><option value="logarithmic">Log</option><option value="linear">Linear</option></select></label>
            <button class="action" id="resetZoom">Reset zoom</button>
            <button class="action" id="exportSliceCsv">Export CSV</button>
            <button class="action" id="exportSlicePng">Export PNG</button>
        </div>
        <div class="heatmap-layout">
            <div class="heatmap-canvas-wrapper">
                <canvas id="heatmap" class="heatmap-canvas"></canvas>
                <div class="heatmap-tooltip" id="heatmapTooltip"></div>
            </div>
            <div class="heatmap-stats" id="sliceStats"></div>
        </div>
        <div class="note">Grey cells have no weight window (bound ≤ 0, written as -1 by OpenMC). Scroll to zoom; click a cell to plot profiles through it.</div>
    </div>
    <div class="section">
        <h2>Profiles</h2>
        <div class="controls">
            <label>Along axis: <select id="profileAxis"></select></label>
            <label><input type="checkbox" id="profileLog" checked> Log y</label>
            <span id="profileLocation" class="note"></span>
            <button class="action" id="exportProfileCsv">Export CSV</button>
        </div>
        <div class="chart-grid">
            <div class="chart-container"><div class="chart-wrapper"><canvas id="profileChart"></canvas></div></div>
            <div class="chart-container"><div class="chart-wrapper"><canvas id="spectrumChart"></canvas></div></div>
        </div>
    </div>` : ''}`;

        return renderPage({
            webview,
            extensionPath: this.context.extensionPath,
            title: 'OpenMC Weight Windows Viewer',
            body,
            includeMeshView: true,
            data: { fileName, sets, meshes: data.meshes },
            viewScripts: ['weightWindowsView.js']
        });
    }
}
