import * as path from 'path';
import {
    withH5File, getNode, isDataset, readAttr, asString, formatVersion, versionAtLeast, toPlain
} from './h5util';
import { isMcplFile, streamMcplParticles, McplHeader } from './mcplReader';
import { legacyToPdg, pdgName } from './particles';

/** One source particle in OpenMC units (cm, eV, s). */
export interface SourceParticle {
    x: number;
    y: number;
    z: number;
    u: number;
    v: number;
    w: number;
    energy: number;
    time: number;
    weight: number;
    pdg: number;
    delayedGroup?: number;
    surfId?: number;
    userflags?: number;
}

export interface QuantityStats {
    min: number;
    max: number;
    mean: number;
    std: number;
    /** Weight-averaged mean. */
    weightedMean: number;
}

export interface HistogramData {
    edges: number[];
    counts: number[];
    weights: number[];
    /** Values outside the histogram (non-finite, or non-positive for log histograms). */
    skipped: number;
}

export interface CountEntry {
    key: string;
    count: number;
    weight: number;
}

export interface SourceSample {
    /** Indices of the sampled particles in file order. */
    x: number[];
    y: number[];
    z: number[];
    energy: number[];
    /** Index into `particleTypes`. */
    type: number[];
    surfId?: number[];
}

export interface SourceSummary {
    filePath: string;
    fileName: string;
    format: 'hdf5' | 'mcpl';
    /** HDF5 attributes / MCPL header info shown in the general section. */
    info: Array<[string, string]>;
    mcpl?: Pick<McplHeader, 'formatVersion' | 'sourceName' | 'comments' | 'blobs' | 'declaredParticles' | 'compressed'
        | 'userFlags' | 'polarisation' | 'singlePrecision' | 'universalPdgCode' | 'hasUniversalWeight' | 'universalWeight'>;
    /** Particles declared in the file. */
    declaredParticles: number;
    /** Particles actually read. */
    nParticles: number;
    totalWeight: number;
    stopped: boolean;
    warnings: string[];
    hasSurfId: boolean;
    hasDelayedGroup: boolean;
    hasUserflags: boolean;
    stats: Record<'x' | 'y' | 'z' | 'u' | 'v' | 'w' | 'energy' | 'time' | 'weight', QuantityStats>;
    histograms: Record<'energy' | 'time' | 'weight' | 'mu' | 'x' | 'y' | 'z', HistogramData>;
    particleTypes: CountEntry[];
    surfaces: CountEntry[];
    delayedGroups: CountEntry[];
    sample: SourceSample;
    sampleSize: number;
    firstRows: SourceParticle[];
}

export interface SourceReadOptions {
    /** Maximum number of particles kept for scatter plots (reservoir sampled). */
    sampleSize?: number;
    /** Number of particles shown in the table. */
    tableRows?: number;
    /** Particles read per chunk. */
    chunkSize?: number;
    /** Called after each chunk; return false to stop reading. */
    onProgress?: (read: number, total: number) => boolean | void;
}

const N_BINS = 100;

/**
 * Histogram whose range grows as data arrives: whenever a value falls outside,
 * the bin width doubles and adjacent bins are merged, so every particle is
 * binned in a single pass without knowing the range up front.
 */
export class AdaptiveHistogram {
    private lo = 0;
    private width = 0;
    private counts: number[] = [];
    private weights: number[] = [];
    private pending: Array<[number, number]> = [];
    private initialised = false;
    private skipped = 0;

    constructor(private readonly nBins = N_BINS, private readonly log = false, private readonly fixed?: [number, number]) {
        if (nBins % 2 !== 0) {
            throw new Error('AdaptiveHistogram needs an even number of bins');
        }
        if (fixed) {
            this.init(fixed[0], fixed[1]);
        }
    }

    add(value: number, weight: number): void {
        let v = value;
        if (this.log) {
            if (!(v > 0)) {
                this.skipped++;
                return;
            }
            v = Math.log10(v);
        }
        if (!Number.isFinite(v)) {
            this.skipped++;
            return;
        }
        if (!this.initialised) {
            this.pending.push([v, weight]);
            if (this.pending.length >= 2000) {
                this.flushPending();
            }
            return;
        }
        this.insert(v, weight);
    }

    private init(min: number, max: number): void {
        let lo = min;
        let hi = max;
        if (!(hi > lo)) {
            const pad = Math.abs(lo) > 0 ? Math.abs(lo) * 1e-3 : 1e-6;
            lo -= pad;
            hi += pad;
        }
        this.lo = lo;
        // Slightly enlarge so the maximum falls inside the last bin.
        this.width = (hi - lo) / this.nBins * (1 + 1e-9);
        this.counts = new Array(this.nBins).fill(0);
        this.weights = new Array(this.nBins).fill(0);
        this.initialised = true;
    }

    private flushPending(): void {
        if (this.pending.length === 0) {
            return;
        }
        let min = Infinity;
        let max = -Infinity;
        for (const [v] of this.pending) {
            if (v < min) { min = v; }
            if (v > max) { max = v; }
        }
        this.init(min, max);
        for (const [v, w] of this.pending) {
            this.insert(v, w);
        }
        this.pending = [];
    }

    private insert(v: number, weight: number): void {
        if (this.fixed) {
            let i = Math.floor((v - this.lo) / this.width);
            if (i < 0 || i >= this.nBins) {
                if (v === this.fixed[1]) {
                    i = this.nBins - 1;
                } else {
                    this.skipped++;
                    return;
                }
            }
            this.counts[i]++;
            this.weights[i] += weight;
            return;
        }
        // Grow the range until the value fits.
        for (let guard = 0; guard < 200; guard++) {
            const hi = this.lo + this.width * this.nBins;
            if (v >= this.lo && v < hi) {
                break;
            }
            this.grow(v < this.lo);
        }
        let i = Math.floor((v - this.lo) / this.width);
        if (i >= this.nBins) { i = this.nBins - 1; }
        if (i < 0) { i = 0; }
        this.counts[i]++;
        this.weights[i] += weight;
    }

    private grow(downward: boolean): void {
        const n = this.nBins;
        const counts = new Array(n).fill(0);
        const weights = new Array(n).fill(0);
        const offset = downward ? n : 0;
        for (let j = 0; j < n; j++) {
            const k = Math.floor((offset + j) / 2);
            counts[k] += this.counts[j];
            weights[k] += this.weights[j];
        }
        if (downward) {
            this.lo -= this.width * n;
        }
        this.width *= 2;
        this.counts = counts;
        this.weights = weights;
    }

    result(): HistogramData {
        if (!this.initialised) {
            this.flushPending();
        }
        if (!this.initialised) {
            return { edges: [], counts: [], weights: [], skipped: this.skipped };
        }
        let first = 0;
        let last = this.nBins - 1;
        if (!this.fixed) {
            while (first < last && this.counts[first] === 0) { first++; }
            while (last > first && this.counts[last] === 0) { last--; }
        }
        const edges: number[] = [];
        for (let i = first; i <= last + 1; i++) {
            const e = this.lo + i * this.width;
            edges.push(this.log ? Math.pow(10, e) : e);
        }
        return {
            edges,
            counts: this.counts.slice(first, last + 1),
            weights: this.weights.slice(first, last + 1),
            skipped: this.skipped
        };
    }
}

class RunningStats {
    private n = 0;
    private mean = 0;
    private m2 = 0;
    private wsum = 0;
    private wxsum = 0;
    private min = Infinity;
    private max = -Infinity;

    add(x: number, weight: number): void {
        if (!Number.isFinite(x)) {
            return;
        }
        this.n++;
        const delta = x - this.mean;
        this.mean += delta / this.n;
        this.m2 += delta * (x - this.mean);
        this.wsum += weight;
        this.wxsum += weight * x;
        if (x < this.min) { this.min = x; }
        if (x > this.max) { this.max = x; }
    }

    result(): QuantityStats {
        if (this.n === 0) {
            return { min: NaN, max: NaN, mean: NaN, std: NaN, weightedMean: NaN };
        }
        return {
            min: this.min,
            max: this.max,
            mean: this.mean,
            std: this.n > 1 ? Math.sqrt(this.m2 / (this.n - 1)) : 0,
            weightedMean: this.wsum !== 0 ? this.wxsum / this.wsum : NaN
        };
    }
}

/** Mulberry32: small deterministic PRNG so the scatter sample is reproducible. */
function prng(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function round(value: number, digits = 6): number {
    return Number.isFinite(value) ? Number(value.toPrecision(digits)) : value;
}

const STAT_KEYS = ['x', 'y', 'z', 'u', 'v', 'w', 'energy', 'time', 'weight'] as const;

/** Accumulates statistics, histograms, a reservoir sample and the first rows. */
export class SourceAccumulator {
    private count = 0;
    private totalWeight = 0;
    private readonly stats = Object.fromEntries(STAT_KEYS.map(k => [k, new RunningStats()])) as Record<typeof STAT_KEYS[number], RunningStats>;
    private readonly histograms = {
        energy: new AdaptiveHistogram(N_BINS, true),
        time: new AdaptiveHistogram(N_BINS),
        weight: new AdaptiveHistogram(N_BINS),
        mu: new AdaptiveHistogram(N_BINS, false, [-1, 1]),
        x: new AdaptiveHistogram(N_BINS),
        y: new AdaptiveHistogram(N_BINS),
        z: new AdaptiveHistogram(N_BINS)
    };
    private readonly types = new Map<number, CountEntry>();
    private readonly surfaces = new Map<number, CountEntry>();
    private readonly delayed = new Map<number, CountEntry>();
    private readonly reservoir: SourceParticle[] = [];
    private readonly firstRows: SourceParticle[] = [];
    private readonly random = prng(12345);
    hasSurfId = false;
    hasDelayedGroup = false;
    hasUserflags = false;

    constructor(private readonly sampleSize: number, private readonly tableRows: number) {}

    private bump(map: Map<number, CountEntry>, key: number, label: string, weight: number): void {
        let entry = map.get(key);
        if (!entry) {
            entry = { key: label, count: 0, weight: 0 };
            map.set(key, entry);
        }
        entry.count++;
        entry.weight += weight;
    }

    add(p: SourceParticle): void {
        this.count++;
        const wgt = p.weight;
        this.totalWeight += wgt;
        for (const key of STAT_KEYS) {
            this.stats[key].add(p[key], wgt);
        }
        this.histograms.energy.add(p.energy, wgt);
        this.histograms.time.add(p.time, wgt);
        this.histograms.weight.add(p.weight, 1);
        this.histograms.mu.add(p.w, wgt);
        this.histograms.x.add(p.x, wgt);
        this.histograms.y.add(p.y, wgt);
        this.histograms.z.add(p.z, wgt);
        this.bump(this.types, p.pdg, pdgName(p.pdg), wgt);
        if (p.surfId !== undefined) {
            this.bump(this.surfaces, p.surfId, String(p.surfId), wgt);
        }
        if (p.delayedGroup !== undefined) {
            this.bump(this.delayed, p.delayedGroup, String(p.delayedGroup), wgt);
        }
        if (this.firstRows.length < this.tableRows) {
            this.firstRows.push(p);
        }
        // Reservoir sampling (algorithm R).
        if (this.reservoir.length < this.sampleSize) {
            this.reservoir.push(p);
        } else {
            const j = Math.floor(this.random() * this.count);
            if (j < this.sampleSize) {
                this.reservoir[j] = p;
            }
        }
    }

    get particlesRead(): number {
        return this.count;
    }

    finish(base: Pick<SourceSummary, 'filePath' | 'fileName' | 'format' | 'info' | 'mcpl' | 'declaredParticles' | 'stopped' | 'warnings'>): SourceSummary {
        const sortEntries = (map: Map<number, CountEntry>) => Array.from(map.entries())
            .sort((a, b) => b[1].count - a[1].count || a[0] - b[0])
            .map(([, e]) => e);
        const particleTypes = sortEntries(this.types);
        const typeIndex = new Map(particleTypes.map((e, i) => [e.key, i]));
        const sample: SourceSample = { x: [], y: [], z: [], energy: [], type: [] };
        if (this.hasSurfId) {
            sample.surfId = [];
        }
        for (const p of this.reservoir) {
            sample.x.push(round(p.x));
            sample.y.push(round(p.y));
            sample.z.push(round(p.z));
            sample.energy.push(round(p.energy));
            sample.type.push(typeIndex.get(pdgName(p.pdg)) ?? 0);
            sample.surfId?.push(p.surfId ?? 0);
        }
        return {
            ...base,
            nParticles: this.count,
            totalWeight: this.totalWeight,
            hasSurfId: this.hasSurfId,
            hasDelayedGroup: this.hasDelayedGroup,
            hasUserflags: this.hasUserflags,
            stats: Object.fromEntries(STAT_KEYS.map(k => [k, this.stats[k].result()])) as SourceSummary['stats'],
            histograms: {
                energy: this.histograms.energy.result(),
                time: this.histograms.time.result(),
                weight: this.histograms.weight.result(),
                mu: this.histograms.mu.result(),
                x: this.histograms.x.result(),
                y: this.histograms.y.result(),
                z: this.histograms.z.result()
            },
            particleTypes,
            surfaces: sortEntries(this.surfaces),
            delayedGroups: sortEntries(this.delayed),
            sample,
            sampleSize: this.reservoir.length,
            firstRows: this.firstRows
        };
    }
}

function compoundMembers(ds: any): string[] {
    const members = ds?.metadata?.compound_type?.members;
    return Array.isArray(members) ? members.map((m: any) => String(m.name)) : [];
}

function triple(value: any): [number, number, number] {
    if (Array.isArray(value)) {
        return [Number(value[0]), Number(value[1]), Number(value[2])];
    }
    if (value && typeof value === 'object') {
        return [Number(value.x), Number(value.y), Number(value.z)];
    }
    return [NaN, NaN, NaN];
}

/** Converts one row of an OpenMC source_bank compound dataset. */
export function sourceBankRow(row: any[], index: Record<string, number>, legacyTypes: boolean): SourceParticle {
    const get = (name: string) => (index[name] === undefined ? undefined : row[index[name]]);
    const r = triple(get('r'));
    const u = triple(get('u'));
    const typeRaw = get('particle');
    const code = typeRaw === undefined ? 2112 : Number(typeRaw);
    const delayed = get('delayed_group');
    const surf = get('surf_id');
    const time = get('time');
    const wgt = get('wgt');
    return {
        x: r[0], y: r[1], z: r[2],
        u: u[0], v: u[1], w: u[2],
        energy: Number(get('E')),
        time: time === undefined ? 0 : Number(time),
        weight: wgt === undefined ? 1 : Number(wgt),
        pdg: legacyTypes ? legacyToPdg(code) : code,
        delayedGroup: delayed === undefined ? undefined : Number(delayed),
        surfId: surf === undefined ? undefined : Number(surf)
    };
}

async function readHdf5Source(filePath: string, options: Required<Omit<SourceReadOptions, 'onProgress'>> & Pick<SourceReadOptions, 'onProgress'>): Promise<SourceSummary> {
    return withH5File(filePath, async file => {
        const ds = getNode(file, 'source_bank');
        if (!isDataset(ds)) {
            throw new Error('The file has no "source_bank" dataset.');
        }
        const versionRaw = readAttr(file, 'version');
        // OpenMC switched source_bank particle codes to PDG numbers in statepoint/source version 18.2.
        const legacyTypes = !versionAtLeast(versionRaw, 18, 2);
        const members = compoundMembers(ds);
        const index: Record<string, number> = {};
        members.forEach((name, i) => { index[name] = i; });
        if (index.r === undefined || index.E === undefined) {
            throw new Error(`Unrecognised source_bank layout (fields: ${members.join(', ') || 'unknown'}).`);
        }
        const shape: number[] = Array.isArray(ds.shape) ? ds.shape.map(Number) : [];
        const total = shape.length > 0 ? shape[0] : 0;
        const acc = new SourceAccumulator(options.sampleSize, options.tableRows);
        acc.hasSurfId = index.surf_id !== undefined;
        acc.hasDelayedGroup = index.delayed_group !== undefined;
        let stopped = false;
        for (let start = 0; start < total; start += options.chunkSize) {
            const end = Math.min(total, start + options.chunkSize);
            const rows = toPlain(ds.slice([[start, end]])) as any[][];
            for (const row of rows) {
                acc.add(sourceBankRow(row, index, legacyTypes));
            }
            if (options.onProgress && options.onProgress(end, total) === false) {
                stopped = true;
                break;
            }
            // Yield so the extension host stays responsive on very large files.
            await new Promise(resolve => setImmediate(resolve));
        }
        const info: Array<[string, string]> = [];
        const filetype = asString(readAttr(file, 'filetype'));
        if (filetype) { info.push(['File type', filetype]); }
        const version = formatVersion(versionRaw);
        if (version) { info.push(['Format version', version]); }
        const openmcVersion = formatVersion(readAttr(file, 'openmc_version'));
        if (openmcVersion) { info.push(['OpenMC version', openmcVersion]); }
        info.push(['source_bank fields', members.join(', ')]);
        info.push(['Particle codes', legacyTypes ? 'legacy OpenMC codes (version < 18.2)' : 'PDG numbers']);
        const warnings: string[] = [];
        if (versionRaw === undefined) {
            warnings.push('The file has no version attribute; particle types were interpreted as legacy OpenMC codes.');
        }
        return acc.finish({
            filePath,
            fileName: path.basename(filePath),
            format: 'hdf5',
            info,
            declaredParticles: total,
            stopped,
            warnings
        });
    });
}

async function readMcplSource(filePath: string, options: Required<Omit<SourceReadOptions, 'onProgress'>> & Pick<SourceReadOptions, 'onProgress'>): Promise<SourceSummary> {
    let acc: SourceAccumulator | undefined;
    const result = await streamMcplParticles(filePath, (particles, header) => {
        if (!acc) {
            acc = new SourceAccumulator(options.sampleSize, options.tableRows);
            acc.hasUserflags = header.userFlags;
        }
        for (const p of particles) {
            acc.add({
                x: p.x, y: p.y, z: p.z,
                u: p.u, v: p.v, w: p.w,
                energy: p.ekin * 1e6,
                time: p.time * 1e-3,
                weight: p.weight,
                pdg: p.pdgcode,
                userflags: header.userFlags ? p.userflags : undefined
            });
        }
        if (options.onProgress) {
            return options.onProgress(acc.particlesRead, header.nParticles);
        }
        return undefined;
    }, options.chunkSize);
    const header = result.header;
    if (!acc) {
        acc = new SourceAccumulator(options.sampleSize, options.tableRows);
        acc.hasUserflags = header.userFlags;
    }
    const info: Array<[string, string]> = [
        ['Format', `MCPL version ${header.formatVersion}${header.compressed ? ' (gzip compressed)' : ''}`],
        ['Source name', header.sourceName || '(none)'],
        ['Byte order', header.littleEndian ? 'little-endian' : 'big-endian'],
        ['Precision', header.singlePrecision ? 'single' : 'double'],
        ['Polarisation', header.polarisation ? 'yes' : 'no'],
        ['User flags', header.userFlags ? 'yes' : 'no']
    ];
    if (header.universalPdgCode) {
        info.push(['Universal PDG code', `${header.universalPdgCode} (${pdgName(header.universalPdgCode)})`]);
    }
    if (header.hasUniversalWeight) {
        info.push(['Universal weight', String(header.universalWeight)]);
    }
    return acc.finish({
        filePath,
        fileName: path.basename(filePath),
        format: 'mcpl',
        info,
        mcpl: {
            formatVersion: header.formatVersion,
            sourceName: header.sourceName,
            comments: header.comments,
            blobs: header.blobs,
            declaredParticles: header.declaredParticles,
            compressed: header.compressed,
            userFlags: header.userFlags,
            polarisation: header.polarisation,
            singlePrecision: header.singlePrecision,
            universalPdgCode: header.universalPdgCode,
            hasUniversalWeight: header.hasUniversalWeight,
            universalWeight: header.universalWeight
        },
        declaredParticles: header.compressed && header.declaredParticles === 0 ? result.count : header.nParticles,
        stopped: result.stopped,
        warnings: header.warnings
    });
}

/** Reads an OpenMC HDF5 source file (source.h5, surface_source.h5) or an MCPL file. */
export async function readSourceFile(filePath: string, options: SourceReadOptions = {}): Promise<SourceSummary> {
    const resolved = {
        sampleSize: options.sampleSize ?? 100000,
        tableRows: options.tableRows ?? 1000,
        chunkSize: options.chunkSize ?? 50000,
        onProgress: options.onProgress
    };
    if (await isMcplFile(filePath)) {
        return readMcplSource(filePath, resolved);
    }
    return readHdf5Source(filePath, resolved);
}
