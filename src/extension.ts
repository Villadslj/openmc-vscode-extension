import * as vscode from 'vscode';
import * as path from 'path';
import { StatepointEditorProvider } from './statepointEditor';
import { DepletionEditorProvider } from './depletionEditor';
import { DepletionParser } from './depletionParser';
import { SummaryEditorProvider } from './summaryEditor';
import { ParticleRestartEditorProvider, showLostParticlesPanel } from './lostParticleEditor';
import { SourceEditorProvider } from './sourceEditor';
import { WeightWindowsEditorProvider } from './weightWindowsEditor';
import { OpenMCEditorProvider, RendererRegistry } from './editorRouter';
import { detectFileKind, OpenMCFileKind } from './fileTypes';

/** Custom editor view types and the file kind each one falls back to. */
export const VIEW_TYPES: Record<string, OpenMCFileKind> = {
    'openmc.statepointViewer': 'statepoint',
    'openmc.depletionViewer': 'depletion',
    'openmc.summaryViewer': 'summary',
    'openmc.particleRestartViewer': 'particleRestart',
    'openmc.sourceViewer': 'source',
    'openmc.weightWindowsViewer': 'weightWindows'
};

const KIND_TO_VIEW_TYPE: Partial<Record<OpenMCFileKind, string>> = {
    statepoint: 'openmc.statepointViewer',
    depletion: 'openmc.depletionViewer',
    summary: 'openmc.summaryViewer',
    particleRestart: 'openmc.particleRestartViewer',
    source: 'openmc.sourceViewer',
    mcpl: 'openmc.sourceViewer',
    weightWindows: 'openmc.weightWindowsViewer'
};

async function pickFile(openLabel: string, filters: Record<string, string[]>): Promise<vscode.Uri | undefined> {
    const result = await vscode.window.showOpenDialog({ canSelectMany: false, openLabel, filters });
    return result?.[0];
}

const HDF5_FILTERS = { 'HDF5 Files': ['h5', 'hdf5'], 'All Files': ['*'] };

/** Detects the file type and opens it with the matching OpenMC viewer. */
async function openWithDetectedViewer(uri: vscode.Uri): Promise<void> {
    let kind: OpenMCFileKind = 'unknown';
    try {
        kind = (await detectFileKind(uri.fsPath)).kind;
    } catch (error) {
        kind = 'unknown';
    }
    const viewType = KIND_TO_VIEW_TYPE[kind];
    if (!viewType) {
        vscode.window.showErrorMessage(
            `${path.basename(uri.fsPath)} was not recognised as an OpenMC file (statepoint, summary, depletion results, particle restart, source, MCPL or weight windows).`
        );
        return;
    }
    await vscode.commands.executeCommand('vscode.openWith', uri, viewType);
}

export function activate(context: vscode.ExtensionContext) {
    const renderers: RendererRegistry = {
        statepoint: new StatepointEditorProvider(context),
        depletion: new DepletionEditorProvider(context),
        summary: new SummaryEditorProvider(context),
        particleRestart: new ParticleRestartEditorProvider(context),
        source: new SourceEditorProvider(context),
        weightWindows: new WeightWindowsEditorProvider(context)
    };
    renderers.mcpl = renderers.source;

    // Every viewer inspects the file contents and shows the matching view, so a
    // file opened with the "wrong" editor (all are registered for *.h5
    // patterns) still renders correctly.
    for (const [viewType, fallbackKind] of Object.entries(VIEW_TYPES)) {
        context.subscriptions.push(
            vscode.window.registerCustomEditorProvider(viewType, new OpenMCEditorProvider(context, renderers, fallbackKind))
        );
    }

    context.subscriptions.push(
        vscode.commands.registerCommand('openmc.openFile', async (uri?: vscode.Uri) => {
            const target = uri instanceof vscode.Uri ? uri : await pickFile('Open OpenMC File', {
                'OpenMC Files': ['h5', 'hdf5', 'mcpl', 'gz'],
                'All Files': ['*']
            });
            if (target) {
                await openWithDetectedViewer(target);
            }
        }),

        vscode.commands.registerCommand('openmc.openStatepoint', async () => {
            const uri = await pickFile('Open Statepoint File', HDF5_FILTERS);
            if (uri) {
                await vscode.commands.executeCommand('vscode.openWith', uri, 'openmc.statepointViewer');
            }
        }),

        vscode.commands.registerCommand('openmc.openDepletionResults', async () => {
            const uri = await pickFile('Open Depletion Results File', HDF5_FILTERS);
            if (uri) {
                const isDepletion = await new DepletionParser().isDepletionFile(uri.fsPath);
                if (!isDepletion) {
                    vscode.window.showWarningMessage(
                        'The selected file does not look like an OpenMC depletion results file. Opening it anyway.'
                    );
                }
                await vscode.commands.executeCommand('vscode.openWith', uri, 'openmc.depletionViewer');
            }
        }),

        vscode.commands.registerCommand('openmc.openSourceFile', async () => {
            const uri = await pickFile('Open Source File', {
                'Source Files': ['h5', 'hdf5', 'mcpl', 'gz'],
                'All Files': ['*']
            });
            if (uri) {
                await vscode.commands.executeCommand('vscode.openWith', uri, 'openmc.sourceViewer');
            }
        }),

        vscode.commands.registerCommand('openmc.showLostParticles', async (uri?: vscode.Uri) => {
            let directory = uri instanceof vscode.Uri ? uri.fsPath : undefined;
            if (directory) {
                try {
                    const stat = await vscode.workspace.fs.stat(vscode.Uri.file(directory));
                    if (stat.type !== vscode.FileType.Directory) {
                        directory = path.dirname(directory);
                    }
                } catch (error) {
                    directory = undefined;
                }
            }
            if (!directory) {
                const picked = await vscode.window.showOpenDialog({
                    canSelectFiles: false,
                    canSelectFolders: true,
                    canSelectMany: false,
                    openLabel: 'Show Lost Particles',
                    defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri
                });
                directory = picked?.[0]?.fsPath;
            }
            if (directory) {
                await showLostParticlesPanel(context, directory);
            }
        })
    );
}

export function deactivate() {
    // Nothing to clean up; subscriptions are disposed by VS Code.
}
