import * as vscode from 'vscode';
import * as path from 'path';
import { detectFileKind, OpenMCFileKind, FILE_KIND_LABELS } from './fileTypes';
import { configureWebview, registerExportHandler, renderErrorPage, renderLoadingPage } from './webviewCommon';

/** Renders one kind of OpenMC file into a webview panel. */
export interface FileRenderer {
    render(uri: vscode.Uri, panel: vscode.WebviewPanel): Promise<void>;
}

export type RendererRegistry = Partial<Record<OpenMCFileKind, FileRenderer>>;

/**
 * Custom editor that inspects the file contents (MCPL magic word or the HDF5
 * "filetype" attribute) and hands the panel to the matching renderer. Every
 * OpenMC viewer is registered with this provider, so opening a file with any
 * of them shows the right view; `fallbackKind` is used when the contents are
 * not recognised.
 */
export class OpenMCEditorProvider implements vscode.CustomReadonlyEditorProvider {
    constructor(
        private readonly context: vscode.ExtensionContext,
        private readonly renderers: RendererRegistry,
        private readonly fallbackKind: OpenMCFileKind
    ) {}

    async openCustomDocument(uri: vscode.Uri): Promise<vscode.CustomDocument> {
        return { uri, dispose: () => {} };
    }

    async resolveCustomEditor(
        document: vscode.CustomDocument,
        webviewPanel: vscode.WebviewPanel
    ): Promise<void> {
        configureWebview(webviewPanel.webview, this.context.extensionPath);
        const exportSubscription = registerExportHandler(webviewPanel.webview, path.dirname(document.uri.fsPath));
        webviewPanel.onDidDispose(() => exportSubscription.dispose());
        webviewPanel.webview.html = renderLoadingPage(`Loading ${path.basename(document.uri.fsPath)}…`);

        let kind: OpenMCFileKind = 'unknown';
        try {
            kind = (await detectFileKind(document.uri.fsPath)).kind;
        } catch (e) {
            kind = 'unknown';
        }
        const renderer = this.renderers[kind] ?? this.renderers[this.fallbackKind];
        if (!renderer) {
            webviewPanel.webview.html = renderErrorPage(
                'Unsupported File',
                `No viewer is available for "${path.basename(document.uri.fsPath)}" (${FILE_KIND_LABELS[kind]} file).`
            );
            return;
        }
        try {
            await renderer.render(document.uri, webviewPanel);
        } catch (error) {
            webviewPanel.webview.html = renderErrorPage(
                'Error Loading File',
                error instanceof Error ? error.message : String(error)
            );
        }
    }
}
