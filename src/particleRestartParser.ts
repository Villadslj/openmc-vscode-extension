import * as fs from 'fs';
import * as path from 'path';
import {
    withH5File, readAttr, readDataset, asNumber, asNumberArray, asString, formatVersion, versionAtLeast
} from './h5util';
import { legacyToPdg, pdgName } from './particles';
import { SummaryParser, SummarySurface } from './summaryParser';
import { nearestSurfaces, SurfaceDistance, Vec3 } from './surfaceDistance';

/**
 * Contents of an OpenMC particle restart file (particle_<batch>_<id>.h5),
 * written for every lost particle. The position, direction, energy, weight and
 * time are the particle's *source* state, which lets `openmc --restart` replay
 * its history; the location where it was lost is not stored.
 */
export interface ParticleRestartData {
    filePath: string;
    fileName: string;
    filetype?: string;
    version?: string;
    openmcVersion?: string;
    gitSha1?: string;
    currentBatch?: number;
    generationsPerBatch?: number;
    currentGeneration?: number;
    nParticles?: number;
    runMode?: string;
    id?: number;
    /** Raw `type` value from the file. */
    typeCode?: number;
    /** PDG number (legacy codes are converted). */
    pdg?: number;
    particle: string;
    legacyType: boolean;
    weight?: number;
    /** Energy in eV. */
    energy?: number;
    xyz?: Vec3;
    uvw?: Vec3;
    /** Time in seconds. */
    time?: number;
}

export interface LostParticleScan {
    directory: string;
    files: string[];
    particles: ParticleRestartData[];
    errors: Array<{ file: string; message: string }>;
    /** True when more files than `maxFiles` were found. */
    truncated: boolean;
}

export const PARTICLE_RESTART_PATTERN = /^particle_.*\.h5$/i;

function vec3(value: any): Vec3 | undefined {
    const v = asNumberArray(value);
    return v && v.length >= 3 ? [v[0], v[1], v[2]] : undefined;
}

export function parseParticleRestartFile(file: any, filePath: string): ParticleRestartData {
    const versionRaw = readAttr(file, 'version');
    // Version 2.1 switched the particle type from OpenMC's legacy codes to PDG numbers.
    const legacyType = versionRaw !== undefined && !versionAtLeast(versionRaw, 2, 1);
    const typeCode = asNumber(readDataset(file, 'type'));
    const pdg = typeCode === undefined ? undefined : (legacyType ? legacyToPdg(typeCode) : typeCode);
    return {
        filePath,
        fileName: path.basename(filePath),
        filetype: asString(readAttr(file, 'filetype')),
        version: formatVersion(versionRaw),
        openmcVersion: formatVersion(readAttr(file, 'openmc_version')),
        gitSha1: asString(readAttr(file, 'git_sha1')),
        currentBatch: asNumber(readDataset(file, 'current_batch')),
        generationsPerBatch: asNumber(readDataset(file, 'generations_per_batch')),
        currentGeneration: asNumber(readDataset(file, 'current_generation')),
        nParticles: asNumber(readDataset(file, 'n_particles')),
        runMode: asString(readDataset(file, 'run_mode')),
        id: asNumber(readDataset(file, 'id')),
        typeCode,
        pdg,
        particle: pdg === undefined ? 'unknown' : pdgName(pdg),
        legacyType,
        weight: asNumber(readDataset(file, 'weight')),
        energy: asNumber(readDataset(file, 'energy')),
        xyz: vec3(readDataset(file, 'xyz')),
        uvw: vec3(readDataset(file, 'uvw')),
        time: asNumber(readDataset(file, 'time'))
    };
}

export async function parseParticleRestart(filePath: string): Promise<ParticleRestartData> {
    return withH5File(filePath, file => parseParticleRestartFile(file, filePath));
}

/** Lists particle_*.h5 files in a directory, sorted naturally (batch, then id). */
export async function findParticleRestartFiles(directory: string): Promise<string[]> {
    const entries = await fs.promises.readdir(directory, { withFileTypes: true });
    return entries
        .filter(e => e.isFile() && PARTICLE_RESTART_PATTERN.test(e.name))
        .map(e => e.name)
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
        .map(name => path.join(directory, name));
}

export async function scanLostParticles(
    directory: string,
    maxFiles = 5000,
    onProgress?: (done: number, total: number) => void
): Promise<LostParticleScan> {
    const all = await findParticleRestartFiles(directory);
    const files = all.slice(0, maxFiles);
    const particles: ParticleRestartData[] = [];
    const errors: Array<{ file: string; message: string }> = [];
    for (let i = 0; i < files.length; i++) {
        try {
            particles.push(await parseParticleRestart(files[i]));
        } catch (error) {
            errors.push({ file: path.basename(files[i]), message: error instanceof Error ? error.message : String(error) });
        }
        if (onProgress && (i % 50 === 49 || i === files.length - 1)) {
            onProgress(i + 1, files.length);
        }
    }
    return { directory, files, particles, errors, truncated: all.length > files.length };
}

/** Looks for summary.h5 next to the given file or directory. */
export function findSiblingSummary(fileOrDirectory: string, isDirectory = false): string | undefined {
    const directory = isDirectory ? fileOrDirectory : path.dirname(fileOrDirectory);
    const candidate = path.join(directory, 'summary.h5');
    return fs.existsSync(candidate) ? candidate : undefined;
}

export interface NearestSurfaceInfo extends SurfaceDistance {
    type: string;
    boundaryType?: string;
    name?: string;
}

/** Loads the CSG surfaces from a summary file (empty list if it cannot be read). */
export async function loadSummarySurfaces(summaryPath: string): Promise<SummarySurface[]> {
    const summary = await new SummaryParser().parseFile(summaryPath);
    return summary.surfaces;
}

export function nearestSurfaceInfo(surfaces: SummarySurface[], p: Vec3, count = 5): NearestSurfaceInfo[] {
    const byId = new Map(surfaces.map(s => [s.id, s]));
    return nearestSurfaces(surfaces, p, count).map(d => {
        const s = byId.get(d.surfaceId);
        return { ...d, type: s?.type ?? '', boundaryType: s?.boundaryType, name: s?.name };
    });
}
