import * as vscode from 'vscode';
import * as path from 'path';
import { FileRenderer } from './editorRouter';
import {
    ParticleRestartData, parseParticleRestart, scanLostParticles, findSiblingSummary,
    loadSummarySurfaces, nearestSurfaceInfo, NearestSurfaceInfo, PARTICLE_RESTART_PATTERN, findParticleRestartFiles
} from './particleRestartParser';
import { SummarySurface } from './summaryParser';
import {
    configureWebview, registerExportHandler, escapeHtml, formatNumber, formatVector,
    renderPage, renderErrorPage, renderLoadingPage
} from './webviewCommon';

export const PARTICLE_RESTART_VIEW_TYPE = 'openmc.particleRestartViewer';
const NEAREST_SURFACE_COUNT = 5;

function infoItem(label: string, value: string | undefined): string {
    if (value === undefined || value === '') {
        return '';
    }
    return `<div class="info-item"><div class="info-label">${escapeHtml(label)}</div><div class="info-value">${escapeHtml(value)}</div></div>`;
}

function optionalNumber(value: number | undefined): string | undefined {
    return value === undefined ? undefined : String(value);
}

async function trySurfaces(summaryPath: string | undefined): Promise<{ surfaces?: SummarySurface[]; error?: string }> {
    if (!summaryPath) {
        return {};
    }
    try {
        return { surfaces: await loadSummarySurfaces(summaryPath) };
    } catch (error) {
        return { error: error instanceof Error ? error.message : String(error) };
    }
}

/** Opens a particle restart file in the particle restart viewer. */
async function openParticleFile(directory: string, fileName: unknown): Promise<void> {
    if (typeof fileName !== 'string' || path.basename(fileName) !== fileName || !PARTICLE_RESTART_PATTERN.test(fileName)) {
        return;
    }
    await vscode.commands.executeCommand('vscode.openWith', vscode.Uri.file(path.join(directory, fileName)), PARTICLE_RESTART_VIEW_TYPE);
}

function surfaceTable(nearest: NearestSurfaceInfo[]): string {
    if (nearest.length === 0) {
        return '<div class="note">No CSG surfaces found in summary.h5.</div>';
    }
    return `<div class="table-container"><table>
        <thead><tr><th>Surface</th><th>Name</th><th>Type</th><th>Boundary</th><th>Distance (cm)</th><th>Side</th></tr></thead>
        <tbody>${nearest.map(s => `<tr>
            <td class="num">${s.surfaceId}</td>
            <td>${escapeHtml(s.name ?? '')}</td>
            <td>${escapeHtml(s.type)}</td>
            <td>${s.boundaryType ? `<span class="badge">${escapeHtml(s.boundaryType)}</span>` : ''}</td>
            <td class="num">${formatNumber(s.distance, 5)}${s.approximate ? ' ≈' : ''}</td>
            <td>${s.sense}</td>
        </tr>`).join('')}</tbody></table></div>
        <div class="note">Distances marked ≈ are first-order estimates (|f| / |∇f|) for surfaces without a closed-form distance.</div>`;
}

const SOURCE_STATE_NOTE = `OpenMC stores the particle's <em>source</em> state (birth position, direction, energy) so the history can be replayed; the location where it was lost is not in the file. Replay it with <code>openmc --restart &lt;file&gt;</code> (optionally with verbose tracking) to see where it gets lost.`;

/** Viewer for a single particle restart (lost particle) file. */
export class ParticleRestartEditorProvider implements FileRenderer {
    constructor(private readonly context: vscode.ExtensionContext) {}

    async render(uri: vscode.Uri, panel: vscode.WebviewPanel): Promise<void> {
        let particle: ParticleRestartData;
        try {
            particle = await parseParticleRestart(uri.fsPath);
        } catch (error) {
            panel.webview.html = renderErrorPage(
                'Error Loading Particle Restart File',
                error instanceof Error ? error.message : String(error),
                'Please ensure the file is a valid OpenMC particle restart file (particle_*.h5).'
            );
            return;
        }

        const directory = path.dirname(uri.fsPath);
        const [siblings, surfaceResult] = await Promise.all([
            findParticleRestartFiles(directory).catch(() => [] as string[]),
            trySurfaces(findSiblingSummary(uri.fsPath))
        ]);

        const subscription = panel.webview.onDidReceiveMessage(message => {
            if (message?.command === 'showLostParticles') {
                vscode.commands.executeCommand('openmc.showLostParticles', vscode.Uri.file(directory));
            } else if (message?.command === 'copyRestartCommand') {
                vscode.env.clipboard.writeText(`openmc --restart ${JSON.stringify(uri.fsPath)}`);
                vscode.window.showInformationMessage('Restart command copied to the clipboard.');
            }
        });
        panel.onDidDispose(() => subscription.dispose());

        let surfaceSection = `<div class="note">Place the run's <code>summary.h5</code> next to this file to list the nearest surfaces and their boundary conditions.</div>`;
        if (surfaceResult.error) {
            surfaceSection = `<div class="warning">Could not read summary.h5: ${escapeHtml(surfaceResult.error)}</div>`;
        } else if (surfaceResult.surfaces && particle.xyz) {
            surfaceSection = surfaceTable(nearestSurfaceInfo(surfaceResult.surfaces, particle.xyz, NEAREST_SURFACE_COUNT));
        }

        const body = `
    <h1>Lost Particle: ${escapeHtml(particle.fileName)}</h1>
    <div class="section">
        <h2>Particle</h2>
        <div class="info-grid">
            ${infoItem('Particle', particle.particle)}
            ${infoItem('Particle ID', optionalNumber(particle.id))}
            ${infoItem('Batch', optionalNumber(particle.currentBatch))}
            ${infoItem('Generation', particle.currentGeneration === undefined ? undefined : `${particle.currentGeneration}${particle.generationsPerBatch ? ` of ${particle.generationsPerBatch}` : ''}`)}
            ${infoItem('Run mode', particle.runMode)}
            ${infoItem('Particles per batch', optionalNumber(particle.nParticles))}
        </div>
    </div>
    <div class="section">
        <h2>Source State</h2>
        <div class="info-grid">
            ${infoItem('Position (cm)', formatVector(particle.xyz))}
            ${infoItem('Direction', formatVector(particle.uvw))}
            ${infoItem('Energy (eV)', particle.energy === undefined ? undefined : formatNumber(particle.energy))}
            ${infoItem('Weight', particle.weight === undefined ? undefined : formatNumber(particle.weight))}
            ${infoItem('Time (s)', particle.time === undefined ? undefined : formatNumber(particle.time))}
        </div>
        <div class="note">${SOURCE_STATE_NOTE}</div>
        <div class="controls">
            <button class="action" id="copyRestart">Copy restart command</button>
            ${siblings.length > 1 ? `<button class="action primary" id="showAll">Show all ${siblings.length} lost particles in this folder</button>` : ''}
        </div>
    </div>
    <div class="section">
        <h2>Nearest Surfaces</h2>
        ${surfaceSection}
    </div>
    <div class="section">
        <h2>File Information</h2>
        <div class="info-grid">
            ${infoItem('File', uri.fsPath)}
            ${infoItem('File type', particle.filetype)}
            ${infoItem('Format version', particle.version)}
            ${infoItem('OpenMC version', particle.openmcVersion)}
            ${infoItem('Git SHA1', particle.gitSha1)}
            ${infoItem('Particle type code', particle.typeCode === undefined ? undefined : `${particle.typeCode}${particle.legacyType ? ' (legacy OpenMC code)' : ' (PDG)'}`)}
        </div>
    </div>`;

        panel.webview.html = renderPage({
            webview: panel.webview,
            extensionPath: this.context.extensionPath,
            title: 'OpenMC Lost Particle',
            body,
            includeChartJs: false,
            script: `
        (function () {
            const showAll = document.getElementById('showAll');
            if (showAll) showAll.addEventListener('click', function () { OpenMC.post({ command: 'showLostParticles' }); });
            document.getElementById('copyRestart').addEventListener('click', function () { OpenMC.post({ command: 'copyRestartCommand' }); });
        })();`
        });
    }
}

/** Builds the folder-wide lost particle overview panel. */
export async function showLostParticlesPanel(context: vscode.ExtensionContext, directory: string): Promise<void> {
    const panel = vscode.window.createWebviewPanel(
        'openmc.lostParticles',
        `Lost Particles: ${path.basename(directory)}`,
        vscode.ViewColumn.Active,
        { enableScripts: true, retainContextWhenHidden: true }
    );
    configureWebview(panel.webview, context.extensionPath);
    const exportSubscription = registerExportHandler(panel.webview, directory);
    const messageSubscription = panel.webview.onDidReceiveMessage(message => {
        if (message?.command === 'openParticleFile') {
            openParticleFile(directory, message.fileName);
        }
    });
    panel.onDidDispose(() => {
        exportSubscription.dispose();
        messageSubscription.dispose();
    });
    panel.webview.html = renderLoadingPage('Reading lost particle files…');

    try {
        const scan = await vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: 'Reading lost particle files', cancellable: false },
            progress => scanLostParticles(directory, 5000, (done, total) => {
                progress.report({ message: `${done} / ${total}` });
            })
        );
        if (scan.files.length === 0) {
            panel.webview.html = renderErrorPage(
                'No Lost Particles',
                `No particle_*.h5 files were found in ${directory}.`
            );
            return;
        }
        const summaryPath = findSiblingSummary(directory, true);
        const surfaceResult = await trySurfaces(summaryPath);
        const rows = scan.particles.map(p => {
            const nearest = surfaceResult.surfaces && p.xyz ? nearestSurfaceInfo(surfaceResult.surfaces, p.xyz, 1)[0] : undefined;
            return {
                file: p.fileName,
                batch: p.currentBatch,
                generation: p.currentGeneration,
                id: p.id,
                particle: p.particle,
                energy: p.energy,
                weight: p.weight,
                time: p.time,
                x: p.xyz?.[0], y: p.xyz?.[1], z: p.xyz?.[2],
                u: p.uvw?.[0], v: p.uvw?.[1], w: p.uvw?.[2],
                nearestSurface: nearest?.surfaceId,
                nearestDistance: nearest?.distance,
                nearestApprox: nearest?.approximate,
                nearestBoundary: nearest?.boundaryType,
                nearestType: nearest?.type
            };
        });
        const first = scan.particles[0];
        const runModes = Array.from(new Set(scan.particles.map(p => p.runMode).filter(Boolean)));
        const body = `
    <h1>Lost Particles in ${escapeHtml(path.basename(directory) || directory)}</h1>
    <div class="section">
        <h2>Overview</h2>
        <div class="info-grid">
            ${infoItem('Folder', directory)}
            ${infoItem('Lost particle files', `${scan.files.length}${scan.truncated ? ' (limit reached; more files exist)' : ''}`)}
            ${infoItem('Read successfully', String(scan.particles.length))}
            ${infoItem('Run mode', runModes.join(', '))}
            ${infoItem('Particles per batch', optionalNumber(first?.nParticles))}
            ${infoItem('OpenMC version', first?.openmcVersion)}
            ${infoItem('summary.h5', summaryPath ? (surfaceResult.error ? 'unreadable' : 'found') : 'not found')}
        </div>
        ${scan.errors.length ? `<div class="warning">${scan.errors.length} file(s) could not be read: ${escapeHtml(scan.errors.slice(0, 5).map(e => `${e.file} (${e.message})`).join('; '))}${scan.errors.length > 5 ? ' …' : ''}</div>` : ''}
        ${surfaceResult.error ? `<div class="warning">Could not read summary.h5: ${escapeHtml(surfaceResult.error)}</div>` : ''}
        <div class="note">${SOURCE_STATE_NOTE}</div>
        <div class="chart-grid">
            <div><h3>By particle type</h3><div id="typeCounts"></div></div>
            <div><h3>By batch</h3><div id="batchCounts"></div></div>
            ${surfaceResult.surfaces ? '<div><h3>By nearest surface</h3><div id="surfaceCounts"></div></div>' : ''}
        </div>
    </div>
    <div class="section">
        <h2>Source Positions</h2>
        <div class="controls">
            <label>Plane: <select id="plane"><option value="xy">XY</option><option value="xz">XZ</option><option value="yz">YZ</option></select></label>
            <label>Colour by: <select id="colorBy"><option value="particle">Particle type</option><option value="batch">Batch</option>${surfaceResult.surfaces ? '<option value="surface">Nearest surface</option>' : ''}</select></label>
            <button class="action" id="scatterPng">Export PNG</button>
        </div>
        <div class="chart-container"><div class="chart-wrapper" style="height: 500px"><canvas id="scatter"></canvas></div></div>
        <div class="note">Click a point to highlight the particle in the table.</div>
    </div>
    <div class="section">
        <h2>Energy Distribution</h2>
        <div class="controls"><button class="action" id="energyPng">Export PNG</button></div>
        <div class="chart-container"><div class="chart-wrapper"><canvas id="energy"></canvas></div></div>
    </div>
    <div class="section">
        <h2>Particles</h2>
        <div class="controls">
            <label>Filter: <input type="search" id="filter" placeholder="Search particles..." size="40"></label>
            <button class="action" id="exportCsv">Export CSV</button>
        </div>
        <div id="table"></div>
        <div class="note">Click a file name to open it.</div>
    </div>`;

        panel.webview.html = renderPage({
            webview: panel.webview,
            extensionPath: context.extensionPath,
            title: 'OpenMC Lost Particles',
            body,
            data: { directory: path.basename(directory), rows, hasSurfaces: !!surfaceResult.surfaces },
            viewScripts: ['lostParticlesView.js']
        });
    } catch (error) {
        panel.webview.html = renderErrorPage(
            'Error Reading Lost Particles',
            error instanceof Error ? error.message : String(error)
        );
    }
}
