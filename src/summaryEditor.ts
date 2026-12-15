import * as vscode from 'vscode';
import * as path from 'path';
import { FileRenderer } from './editorRouter';
import { SummaryParser, SummaryData, SummaryCell } from './summaryParser';
import { escapeHtml, renderPage, renderErrorPage } from './webviewCommon';

/** Cell data sent to the webview; per-instance arrays are condensed to keep the payload small. */
interface CellPayload extends Omit<SummaryCell, 'materials' | 'temperature' | 'densityMultiplier'> {
    materials?: number[];
    nInstances?: number;
    temperatureRange?: [number, number];
    densityMultiplierRange?: [number, number];
}

function range(values: number[] | undefined): [number, number] | undefined {
    if (!values || values.length === 0) {
        return undefined;
    }
    let min = Infinity;
    let max = -Infinity;
    for (const v of values) {
        if (v < min) { min = v; }
        if (v > max) { max = v; }
    }
    return [min, max];
}

export function condenseCell(cell: SummaryCell): CellPayload {
    const { materials, temperature, densityMultiplier, ...rest } = cell;
    const payload: CellPayload = { ...rest };
    if (materials) {
        payload.materials = Array.from(new Set(materials));
        payload.nInstances = materials.length;
    }
    payload.temperatureRange = range(temperature);
    payload.densityMultiplierRange = range(densityMultiplier);
    return payload;
}

export class SummaryEditorProvider implements FileRenderer {
    constructor(private readonly context: vscode.ExtensionContext) {}

    async render(uri: vscode.Uri, panel: vscode.WebviewPanel): Promise<void> {
        try {
            const data = await new SummaryParser().parseFile(uri.fsPath);
            panel.webview.html = this.getContent(data, uri, panel.webview);
        } catch (error) {
            panel.webview.html = renderErrorPage(
                'Error Loading Summary File',
                error instanceof Error ? error.message : String(error),
                'Please ensure the file is a valid OpenMC summary.h5 file.'
            );
        }
    }

    private getContent(data: SummaryData, uri: vscode.Uri, webview: vscode.Webview): string {
        const info = data.info;
        const infoItems: Array<[string, string | undefined]> = [
            ['File', uri.fsPath],
            ['File type', info.filetype],
            ['Format version', info.version],
            ['OpenMC version', info.openmcVersion],
            ['Git SHA1', info.gitSha1],
            ['Created', info.dateAndTime],
            ['Root universe', data.rootUniverses.length ? data.rootUniverses.join(', ') : undefined]
        ];
        const counts: Array<[string, number, string]> = [
            ['Cells', data.cells.length, 'tab-cells'],
            ['Surfaces', data.surfaces.length, 'tab-surfaces'],
            ['Materials', data.materials.length, 'tab-materials'],
            ['Universes', data.universes.length, 'tab-universes'],
            ['Lattices', data.lattices.length, 'tab-lattices'],
            ['Nuclides', data.nuclides.length, 'tab-nuclides']
        ];
        if (data.tallies.length > 0) {
            counts.push(['Tallies', data.tallies.length, 'tab-tallies']);
        }

        const body = `
    <h1>OpenMC Summary: ${escapeHtml(path.basename(uri.fsPath))}</h1>
    <div class="section">
        <h2>General Information</h2>
        <div class="info-grid">
            ${infoItems.filter(([, v]) => v !== undefined && v !== '').map(([label, value]) => `
            <div class="info-item"><div class="info-label">${escapeHtml(label)}</div><div class="info-value">${escapeHtml(String(value))}</div></div>`).join('')}
            ${counts.map(([label, n]) => `
            <div class="info-item"><div class="info-label">${escapeHtml(label)}</div><div class="info-value">${n}</div></div>`).join('')}
        </div>
        ${data.warnings.map(w => `<div class="warning">${escapeHtml(w)}</div>`).join('')}
    </div>
    <div class="section">
        <div class="tabs">
            ${counts.map(([label, n, id], i) => `<button data-tab="${id}"${i === 0 ? ' class="active"' : ''}>${escapeHtml(label)} (${n})</button>`).join('')}
        </div>
        ${counts.map(([label, , id], i) => `
        <div class="tab-panel${i === 0 ? ' active' : ''}" id="${id}">
            <div class="controls">
                <label>Filter: <input type="search" class="table-filter" data-table="${id}" placeholder="Search ${escapeHtml(label.toLowerCase())}..." size="40"></label>
                <button class="action" data-export="${id}">Export CSV</button>
            </div>
            <div id="${id}-table"></div>
            <div id="${id}-detail"></div>
        </div>`).join('')}
    </div>`;

        const payload = {
            fileName: path.basename(uri.fsPath),
            cells: data.cells.map(condenseCell),
            surfaces: data.surfaces,
            universes: data.universes,
            lattices: data.lattices,
            materials: data.materials,
            nuclides: data.nuclides,
            macroscopics: data.macroscopics,
            tallies: data.tallies,
            rootUniverses: data.rootUniverses
        };

        return renderPage({
            webview,
            extensionPath: this.context.extensionPath,
            title: 'OpenMC Summary Viewer',
            body,
            data: payload,
            viewScripts: ['summaryView.js'],
            styles: `
        .detail-panel { margin-top: 15px; padding: 12px; background: var(--vscode-editor-background); border-radius: 5px; border-left: 3px solid var(--vscode-textLink-foreground); }
        .detail-panel h3 { margin-top: 0; }
        .detail-grid { display: grid; grid-template-columns: max-content 1fr; gap: 4px 16px; }
        .detail-grid .k { color: var(--vscode-descriptionForeground); }
        .region { font-family: var(--vscode-editor-font-family, monospace); overflow-wrap: anywhere; }
        .lattice-grid { border-collapse: collapse; width: auto; font-family: var(--vscode-editor-font-family, monospace); font-size: 0.85em; }
        .lattice-grid td { border: 1px solid var(--vscode-panel-border); padding: 2px 5px; text-align: center; }
        .lattice-grid td.unused { opacity: 0.3; }
`
        });
    }
}
