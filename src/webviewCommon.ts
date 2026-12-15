import * as vscode from 'vscode';
import * as path from 'path';

/** Configures a webview so it can load Chart.js and the shared scripts in media/. */
export function configureWebview(webview: vscode.Webview, extensionPath: string): void {
    webview.options = {
        enableScripts: true,
        localResourceRoots: [
            vscode.Uri.file(path.join(extensionPath, 'node_modules')),
            vscode.Uri.file(path.join(extensionPath, 'media'))
        ]
    };
}

export function sanitizeExportFileName(value: string, fallback: string): string {
    const name = path.basename(value).replace(/[^a-zA-Z0-9._-]+/g, '-');
    return name && name !== '.' && name !== '..' ? name : fallback;
}

export function decodePngDataUrl(value: string): Uint8Array {
    const prefix = 'data:image/png;base64,';
    if (!value.startsWith(prefix)) {
        throw new Error('invalid PNG data');
    }
    return Buffer.from(value.slice(prefix.length), 'base64');
}

/**
 * Handles `{ command: 'exportPlot', format: 'csv' | 'png', fileName, data }`
 * messages posted by webviews by asking for a destination and writing the file.
 */
export function registerExportHandler(webview: vscode.Webview, defaultDirectory: string): vscode.Disposable {
    return webview.onDidReceiveMessage(async message => {
        if (!message || message.command !== 'exportPlot') {
            return;
        }
        const format = message.format === 'png' ? 'png' : message.format === 'csv' ? 'csv' : undefined;
        if (!format || typeof message.data !== 'string') {
            void vscode.window.showErrorMessage('Could not export plot: invalid export data.');
            return;
        }
        const fallbackName = format === 'png' ? 'openmc-plot.png' : 'openmc-plot.csv';
        const suggestedName = sanitizeExportFileName(
            typeof message.fileName === 'string' ? message.fileName : fallbackName,
            fallbackName
        );
        const target = await vscode.window.showSaveDialog({
            defaultUri: vscode.Uri.file(path.join(defaultDirectory, suggestedName)),
            filters: format === 'png'
                ? { 'PNG image': ['png'] }
                : { 'CSV data': ['csv'] }
        });
        if (!target) {
            return;
        }
        try {
            const bytes = format === 'png'
                ? decodePngDataUrl(message.data)
                : Buffer.from(message.data, 'utf8');
            await vscode.workspace.fs.writeFile(target, bytes);
        } catch (error) {
            void vscode.window.showErrorMessage(
                `Could not export plot: ${error instanceof Error ? error.message : String(error)}`
            );
        }
    });
}

export function escapeHtml(unsafe: string): string {
    return String(unsafe)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

export function formatNumber(value: number | undefined | null, digits = 6): string {
    if (value === undefined || value === null || typeof value !== 'number' || isNaN(value)) {
        return '-';
    }
    if (!isFinite(value)) {
        return String(value);
    }
    if (value === 0) {
        return '0';
    }
    if (Number.isInteger(value) && Math.abs(value) < 1e15) {
        return String(value);
    }
    return Math.abs(value) >= 1e-3 && Math.abs(value) < 1e6
        ? Number(value.toPrecision(digits)).toString()
        : value.toExponential(Math.max(1, digits - 2));
}

export function formatVector(values: number[] | undefined, digits = 6): string {
    if (!values || values.length === 0) {
        return '-';
    }
    return '(' + values.map(v => formatNumber(v, digits)).join(', ') + ')';
}

/** Serialises data for embedding inside an inline <script> block. */
export function jsonForScript(value: unknown): string {
    return JSON.stringify(value)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
}

/** Shared CSS for all OpenMC webviews. */
export const BASE_STYLES = `
        body {
            font-family: var(--vscode-font-family);
            color: var(--vscode-foreground);
            background-color: var(--vscode-editor-background);
            padding: 20px;
            line-height: 1.6;
        }
        h1, h2, h3 {
            color: var(--vscode-editor-foreground);
            border-bottom: 1px solid var(--vscode-panel-border);
            padding-bottom: 8px;
        }
        h3 { border-bottom: none; padding-bottom: 0; }
        .section {
            margin-bottom: 30px;
            padding: 15px;
            background-color: var(--vscode-editor-inactiveSelectionBackground);
            border-radius: 5px;
        }
        .info-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
            gap: 12px;
            margin-top: 10px;
        }
        .info-item {
            padding: 10px;
            background-color: var(--vscode-editor-background);
            border-radius: 3px;
            overflow-wrap: anywhere;
        }
        .info-label {
            font-weight: bold;
            color: var(--vscode-textLink-foreground);
        }
        .info-value { margin-top: 5px; }
        table {
            width: 100%;
            border-collapse: collapse;
            margin-top: 10px;
            font-size: 0.9em;
        }
        th, td {
            padding: 5px 8px;
            text-align: left;
            border-bottom: 1px solid var(--vscode-panel-border);
            vertical-align: top;
        }
        th {
            background-color: var(--vscode-editor-background);
            font-weight: bold;
            position: sticky;
            top: 0;
        }
        th.sortable { cursor: pointer; user-select: none; }
        th.sortable:hover { color: var(--vscode-textLink-foreground); }
        td.num { font-family: var(--vscode-editor-font-family, monospace); white-space: nowrap; }
        tr.highlight td { background-color: var(--vscode-editor-findMatchHighlightBackground, rgba(255, 200, 0, 0.2)); }
        .table-container {
            max-height: 420px;
            overflow: auto;
            margin-top: 10px;
        }
        .empty-message {
            color: var(--vscode-descriptionForeground);
            font-style: italic;
            padding: 12px;
        }
        .note {
            color: var(--vscode-descriptionForeground);
            font-size: 0.85em;
            margin-top: 8px;
        }
        .warning {
            padding: 8px 12px;
            margin: 8px 0;
            border-left: 3px solid var(--vscode-editorWarning-foreground, #cca700);
            background-color: var(--vscode-editor-background);
        }
        a.link, button.link {
            color: var(--vscode-textLink-foreground);
            cursor: pointer;
            text-decoration: none;
            background: none;
            border: none;
            padding: 0;
            font: inherit;
        }
        a.link:hover, button.link:hover { text-decoration: underline; }
        .controls {
            display: flex;
            gap: 12px;
            margin: 10px 0;
            flex-wrap: wrap;
            align-items: center;
        }
        .controls label { display: flex; align-items: center; gap: 5px; }
        .controls select, .controls input {
            padding: 4px 8px;
            border-radius: 3px;
            border: 1px solid var(--vscode-panel-border);
            background-color: var(--vscode-input-background);
            color: var(--vscode-input-foreground);
        }
        .controls input[type="checkbox"] { padding: 0; }
        button.action {
            padding: 4px 10px;
            border-radius: 3px;
            border: 1px solid var(--vscode-button-border, transparent);
            background-color: var(--vscode-button-secondaryBackground);
            color: var(--vscode-button-secondaryForeground);
            cursor: pointer;
        }
        button.action:hover { background-color: var(--vscode-button-secondaryHoverBackground); }
        button.primary {
            background-color: var(--vscode-button-background);
            color: var(--vscode-button-foreground);
        }
        button.primary:hover { background-color: var(--vscode-button-hoverBackground); }
        .tabs { display: flex; gap: 4px; flex-wrap: wrap; margin-bottom: 10px; }
        .tabs button {
            padding: 6px 12px;
            border: 1px solid var(--vscode-panel-border);
            border-bottom: none;
            border-radius: 4px 4px 0 0;
            background: var(--vscode-editor-background);
            color: var(--vscode-foreground);
            cursor: pointer;
        }
        .tabs button.active {
            background: var(--vscode-editor-inactiveSelectionBackground);
            color: var(--vscode-textLink-foreground);
            font-weight: bold;
        }
        .tab-panel { display: none; }
        .tab-panel.active { display: block; }
        .chart-container {
            padding: 15px;
            background-color: var(--vscode-editor-background);
            border-radius: 5px;
            margin-top: 10px;
        }
        .chart-wrapper { position: relative; height: 320px; width: 100%; }
        .chart-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(380px, 1fr));
            gap: 12px;
        }
        .badge {
            display: inline-block;
            padding: 0 6px;
            margin: 1px 2px;
            border-radius: 8px;
            font-size: 0.85em;
            background-color: var(--vscode-badge-background);
            color: var(--vscode-badge-foreground);
        }
        code, .mono { font-family: var(--vscode-editor-font-family, monospace); }

        /* 2D heatmap (media/meshView.js) */
        .heatmap-layout {
            display: flex;
            gap: 15px;
            align-items: flex-start;
            flex-wrap: wrap;
        }
        .heatmap-canvas-wrapper {
            position: relative;
            flex: 1 1 420px;
            min-width: 320px;
        }
        .heatmap-canvas-wrapper canvas { width: 100%; display: block; }
        .heatmap-tooltip {
            position: absolute;
            pointer-events: none;
            display: none;
            padding: 6px 8px;
            font-size: 0.8em;
            font-family: monospace;
            white-space: pre;
            background-color: var(--vscode-editorHoverWidget-background, var(--vscode-editor-background));
            color: var(--vscode-editorHoverWidget-foreground, var(--vscode-foreground));
            border: 1px solid var(--vscode-panel-border);
            border-radius: 3px;
            z-index: 10;
        }
        .heatmap-stats {
            flex: 0 1 240px;
            font-size: 0.85em;
            font-family: monospace;
        }
        .heatmap-stats div { margin-bottom: 4px; }
`;

export interface PageOptions {
    webview: vscode.Webview;
    extensionPath: string;
    title: string;
    body: string;
    /** Inline script (runs after the shared scripts are loaded). */
    script?: string;
    styles?: string;
    includeChartJs?: boolean;
    includeMeshView?: boolean;
    /** Data exposed to the view scripts as `window.OPENMC_DATA`. */
    data?: unknown;
    /** Script files in media/ loaded at the end of the body. */
    viewScripts?: string[];
}

export function mediaUri(webview: vscode.Webview, extensionPath: string, ...segments: string[]): vscode.Uri {
    return webview.asWebviewUri(vscode.Uri.file(path.join(extensionPath, ...segments)));
}

/** Builds a complete webview HTML document with the shared styles and scripts. */
export function renderPage(options: PageOptions): string {
    const { webview, extensionPath } = options;
    const scripts: string[] = [];
    if (options.includeChartJs !== false) {
        scripts.push(mediaUri(webview, extensionPath, 'node_modules', 'chart.js', 'dist', 'chart.umd.js').toString());
    }
    scripts.push(mediaUri(webview, extensionPath, 'media', 'common.js').toString());
    if (options.includeMeshView) {
        scripts.push(mediaUri(webview, extensionPath, 'media', 'meshView.js').toString());
    }
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data:; script-src ${webview.cspSource} 'unsafe-inline'; style-src ${webview.cspSource} 'unsafe-inline';">
    <title>${escapeHtml(options.title)}</title>
    ${scripts.map(src => `<script src="${src}"></script>`).join('\n    ')}
    <style>${BASE_STYLES}${options.styles ?? ''}</style>
</head>
<body>
${options.body}
${options.data !== undefined ? `<script>window.OPENMC_DATA = ${jsonForScript(options.data)};</script>` : ''}
${(options.viewScripts ?? []).map(name => `<script src="${mediaUri(webview, extensionPath, 'media', name)}"></script>`).join('\n')}
${options.script ? `<script>\n${options.script}\n</script>` : ''}
</body>
</html>`;
}

export function renderErrorPage(title: string, message: string, hint?: string): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${escapeHtml(title)}</title>
    <style>
        body {
            font-family: var(--vscode-font-family);
            color: var(--vscode-foreground);
            background-color: var(--vscode-editor-background);
            padding: 20px;
        }
        .error-container {
            padding: 20px;
            background-color: var(--vscode-inputValidation-errorBackground);
            border: 1px solid var(--vscode-inputValidation-errorBorder);
            border-radius: 5px;
        }
        h1 { color: var(--vscode-errorForeground); }
        pre {
            background-color: var(--vscode-editor-background);
            padding: 10px;
            border-radius: 3px;
            overflow-x: auto;
            white-space: pre-wrap;
        }
    </style>
</head>
<body>
    <div class="error-container">
        <h1>${escapeHtml(title)}</h1>
        <pre>${escapeHtml(message)}</pre>
        ${hint ? `<p>${escapeHtml(hint)}</p>` : ''}
    </div>
</body>
</html>`;
}

export function renderLoadingPage(message: string): string {
    return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>Loading</title>
<style>body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 20px; }</style>
</head>
<body><p>${escapeHtml(message)}</p></body>
</html>`;
}
