import {
    withH5File, getNode, isGroup, groupKeys, readAttr, readDataset, asNumber, asNumberArray, asString,
    formatVersion, idFromKey
} from './h5util';
import { MeshInfo } from './statepointParser';

/** Mesh used by a weight window set, normalised to three axes. */
export interface WeightWindowMesh extends MeshInfo {
    name?: string;
    /** Axis names, e.g. ["x", "y", "z"] or ["r", "φ", "z"]. */
    axisNames: [string, string, string];
    /** Axis units, e.g. ["cm", "cm", "cm"] or ["cm", "rad", "cm"]. */
    axisUnits: [string, string, string];
    origin?: number[];
    /** Number of mesh elements (product of the dimension). */
    nElements: number;
    /** False for unstructured meshes or meshes that could not be read. */
    structured: boolean;
}

export interface BoundStats {
    min: number;
    max: number;
    mean: number;
    /** Smallest value above zero (useful for log colour scales). */
    minPositive: number;
}

export interface WeightWindowGroupStats {
    energyLow: number;
    energyHigh: number;
    nSet: number;
    lower: BoundStats;
}

export interface WeightWindowSet {
    id: number;
    meshId?: number;
    particleType: string;
    /** Energy group boundaries (eV), n_groups + 1 values. */
    energyBounds: number[];
    nEnergyGroups: number;
    nElements: number;
    /** Lower bounds in [group][element] order, element index = i + nx*(j + ny*k). */
    lower: number[];
    upper: number[];
    survivalRatio?: number;
    maxLowerBoundRatio?: number;
    maxSplit?: number;
    weightCutoff?: number;
    /** Number of (group, element) entries with a lower bound > 0. */
    nSet: number;
    /** Number of entries that are unset (-1 / ≤ 0). */
    nUnset: number;
    lowerStats: BoundStats;
    upperStats: BoundStats;
    ratioStats: BoundStats;
    groups: WeightWindowGroupStats[];
    warnings: string[];
}

export interface WeightWindowsData {
    filetype?: string;
    version?: string;
    sets: WeightWindowSet[];
    meshes: WeightWindowMesh[];
    warnings: string[];
}

const GRID_AXES: Record<string, { names: [string, string, string]; units: [string, string, string]; grids: [string, string, string] }> = {
    rectilinear: { names: ['x', 'y', 'z'], units: ['cm', 'cm', 'cm'], grids: ['x_grid', 'y_grid', 'z_grid'] },
    cylindrical: { names: ['r', 'φ', 'z'], units: ['cm', 'rad', 'cm'], grids: ['r_grid', 'phi_grid', 'z_grid'] },
    spherical: { names: ['r', 'θ', 'φ'], units: ['cm', 'rad', 'rad'], grids: ['r_grid', 'theta_grid', 'phi_grid'] }
};

function emptyStats(): BoundStats {
    return { min: NaN, max: NaN, mean: NaN, minPositive: NaN };
}

/** Statistics over values > 0 (OpenMC marks unset bounds with -1). */
export function boundStats(values: ArrayLike<number>, start = 0, end = values.length): BoundStats & { n: number } {
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;
    let n = 0;
    for (let i = start; i < end; i++) {
        const v = values[i];
        if (!(v > 0) || !Number.isFinite(v)) {
            continue;
        }
        if (v < min) { min = v; }
        if (v > max) { max = v; }
        sum += v;
        n++;
    }
    if (n === 0) {
        return { ...emptyStats(), n: 0 };
    }
    return { min, max, mean: sum / n, minPositive: min, n };
}

export function readMesh(meshGroup: any, id: number): WeightWindowMesh {
    const rawType = asString(readDataset(meshGroup, 'type'))?.toLowerCase();
    const type = rawType || 'regular';
    const name = asString(readDataset(meshGroup, 'name')) || undefined;
    const base = { id, type, name };

    if (type === 'regular') {
        const dimension = asNumberArray(readDataset(meshGroup, 'dimension')) ?? [];
        const lowerLeft = asNumberArray(readDataset(meshGroup, 'lower_left'));
        let upperRight = asNumberArray(readDataset(meshGroup, 'upper_right'));
        let width = asNumberArray(readDataset(meshGroup, 'width'));
        if (lowerLeft && !upperRight && width) {
            upperRight = lowerLeft.map((v, i) => v + width![i] * (dimension[i] ?? 1));
        }
        if (lowerLeft && upperRight && !width) {
            width = lowerLeft.map((v, i) => (upperRight![i] - v) / (dimension[i] || 1));
        }
        const nElements = dimension.reduce((a, b) => a * b, 1);
        return {
            ...base,
            dimension,
            lowerLeft,
            upperRight,
            width,
            axisNames: ['x', 'y', 'z'],
            axisUnits: ['cm', 'cm', 'cm'],
            nElements: dimension.length ? nElements : 0,
            structured: dimension.length > 0
        };
    }

    const axes = GRID_AXES[type];
    if (axes) {
        const grids = axes.grids.map(g => asNumberArray(readDataset(meshGroup, g)) ?? []);
        const dimension = grids.map(g => Math.max(0, g.length - 1));
        return {
            ...base,
            grids,
            dimension,
            origin: asNumberArray(readDataset(meshGroup, 'origin')),
            axisNames: axes.names,
            axisUnits: axes.units,
            nElements: dimension.reduce((a, b) => a * b, 1),
            structured: dimension.every(d => d > 0)
        };
    }

    // Unstructured (or unknown) mesh: element count from the volumes dataset when present.
    const volumes = getNode(meshGroup, 'volumes');
    const nElements = volumes?.shape ? Number(volumes.shape[0]) : 0;
    return {
        ...base,
        axisNames: ['x', 'y', 'z'],
        axisUnits: ['cm', 'cm', 'cm'],
        nElements,
        structured: false
    };
}

function flatBounds(group: any, name: string): { values: number[]; shape: number[] } {
    const node = getNode(group, name);
    if (!node) {
        return { values: [], shape: [] };
    }
    const shape: number[] = Array.isArray(node.shape) ? node.shape.map(Number) : [];
    const raw = node.value;
    const values = raw && typeof raw.length === 'number' && !Array.isArray(raw)
        ? Array.from(raw as ArrayLike<number>, Number)
        : (asNumberArray(readDataset(group, name)) ?? []);
    return { values, shape };
}

/** Reorders bounds stored as (element, group) into (group, element). */
function toGroupMajor(values: number[], shape: number[], nGroups: number, nElements: number): number[] {
    if (shape.length >= 2 && shape[0] !== nGroups && shape[shape.length - 1] === nGroups) {
        const out = new Array(values.length);
        for (let m = 0; m < nElements; m++) {
            for (let e = 0; e < nGroups; e++) {
                out[e * nElements + m] = values[m * nGroups + e];
            }
        }
        return out;
    }
    return values;
}

export function readWeightWindowSet(group: any, id: number, meshes: Map<number, WeightWindowMesh>): WeightWindowSet {
    const warnings: string[] = [];
    const meshId = asNumber(readDataset(group, 'mesh'));
    const energyBounds = asNumberArray(readDataset(group, 'energy_bounds')) ?? [];
    const nEnergyGroups = Math.max(1, energyBounds.length - 1);
    const lowerRaw = flatBounds(group, 'lower_ww_bounds');
    const upperRaw = flatBounds(group, 'upper_ww_bounds');
    const mesh = meshId === undefined ? undefined : meshes.get(meshId);
    let nElements = mesh?.nElements || 0;
    if (!nElements || nElements * nEnergyGroups !== lowerRaw.values.length) {
        if (mesh && nElements) {
            warnings.push(`Weight window ${id}: expected ${nElements * nEnergyGroups} bounds (${nEnergyGroups} groups × ${nElements} elements) but found ${lowerRaw.values.length}.`);
        }
        nElements = Math.floor(lowerRaw.values.length / nEnergyGroups);
    }
    const lower = toGroupMajor(lowerRaw.values, lowerRaw.shape, nEnergyGroups, nElements);
    const upper = toGroupMajor(upperRaw.values, upperRaw.shape, nEnergyGroups, nElements);

    const lowerStats = boundStats(lower);
    const upperStats = boundStats(upper);
    const ratios: number[] = [];
    for (let i = 0; i < lower.length; i++) {
        if (lower[i] > 0 && upper[i] > 0) {
            ratios.push(upper[i] / lower[i]);
        }
    }
    const groups: WeightWindowGroupStats[] = [];
    for (let e = 0; e < nEnergyGroups; e++) {
        const s = boundStats(lower, e * nElements, (e + 1) * nElements);
        groups.push({
            energyLow: energyBounds[e] ?? NaN,
            energyHigh: energyBounds[e + 1] ?? NaN,
            nSet: s.n,
            lower: { min: s.min, max: s.max, mean: s.mean, minPositive: s.minPositive }
        });
    }
    if (meshId !== undefined && !mesh) {
        warnings.push(`Weight window ${id}: mesh ${meshId} was not found in the file.`);
    }
    const strip = (s: BoundStats & { n: number }): BoundStats => ({ min: s.min, max: s.max, mean: s.mean, minPositive: s.minPositive });
    return {
        id,
        meshId,
        particleType: asString(readDataset(group, 'particle_type')) ?? 'unknown',
        energyBounds,
        nEnergyGroups,
        nElements,
        lower,
        upper,
        survivalRatio: asNumber(readDataset(group, 'survival_ratio')),
        maxLowerBoundRatio: asNumber(readDataset(group, 'max_lower_bound_ratio')),
        maxSplit: asNumber(readDataset(group, 'max_split')),
        weightCutoff: asNumber(readDataset(group, 'weight_cutoff')),
        nSet: lowerStats.n,
        nUnset: lower.length - lowerStats.n,
        lowerStats: strip(lowerStats),
        upperStats: strip(upperStats),
        ratioStats: strip(boundStats(ratios)),
        groups,
        warnings
    };
}

export function parseWeightWindowsFile(file: any): WeightWindowsData {
    const warnings: string[] = [];
    const meshes = new Map<number, WeightWindowMesh>();
    const meshesGroup = getNode(file, 'meshes');
    if (isGroup(meshesGroup)) {
        for (const key of groupKeys(meshesGroup)) {
            const node = getNode(meshesGroup, key);
            if (!isGroup(node)) {
                continue;
            }
            const id = asNumber(readAttr(node, 'id')) ?? idFromKey(key);
            if (id === undefined) {
                continue;
            }
            try {
                meshes.set(id, readMesh(node, id));
            } catch (error) {
                warnings.push(`Could not read mesh ${id}: ${error instanceof Error ? error.message : String(error)}`);
            }
        }
    }

    const sets: WeightWindowSet[] = [];
    const wwGroup = getNode(file, 'weight_windows');
    if (!isGroup(wwGroup)) {
        throw new Error('The file has no "weight_windows" group.');
    }
    for (const key of groupKeys(wwGroup)) {
        const node = getNode(wwGroup, key);
        if (!isGroup(node)) {
            continue;
        }
        const id = idFromKey(key);
        if (id === undefined) {
            continue;
        }
        try {
            const set = readWeightWindowSet(node, id, meshes);
            warnings.push(...set.warnings);
            sets.push(set);
        } catch (error) {
            warnings.push(`Could not read weight window ${id}: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
    sets.sort((a, b) => a.id - b.id);
    return {
        filetype: asString(readAttr(file, 'filetype')),
        version: formatVersion(readAttr(file, 'version')),
        sets,
        meshes: Array.from(meshes.values()).sort((a, b) => a.id - b.id),
        warnings
    };
}

export async function parseWeightWindows(filePath: string): Promise<WeightWindowsData> {
    return withH5File(filePath, file => parseWeightWindowsFile(file));
}

export type BoundQuantity = 'lower' | 'upper' | 'ratio';

/** Mesh dimensions padded to three axes; falls back to a 1D element list. */
export function meshDims3(mesh: WeightWindowMesh | undefined, nElements: number): [number, number, number] {
    const d = mesh?.structured ? (mesh.dimension ?? []) : [];
    const dims: [number, number, number] = [d[0] ?? nElements, d[1] ?? 1, d[2] ?? 1];
    return dims[0] * dims[1] * dims[2] === nElements ? dims : [nElements, 1, 1];
}

function boundValue(set: WeightWindowSet, quantity: BoundQuantity, index: number): number {
    const lo = set.lower[index];
    const up = set.upper[index];
    if (quantity === 'lower') {
        return lo > 0 ? lo : NaN;
    }
    if (quantity === 'upper') {
        return up > 0 ? up : NaN;
    }
    return lo > 0 && up > 0 ? up / lo : NaN;
}

export interface BoundSlice {
    /** values[b][a]; NaN where the window is unset. */
    values: number[][];
    nA: number;
    nB: number;
    axisA: number;
    axisB: number;
}

const PLANE_AXES: Record<string, [number, number, number]> = {
    xy: [0, 1, 2],
    xz: [0, 2, 1],
    yz: [1, 2, 0]
};

/** Extracts a 2D slice of the bounds for one energy group. */
export function extractSlice(
    set: WeightWindowSet,
    dims: [number, number, number],
    group: number,
    quantity: BoundQuantity,
    plane: 'xy' | 'xz' | 'yz',
    sliceIndex: number
): BoundSlice {
    const [axisA, axisB, axisC] = PLANE_AXES[plane] ?? PLANE_AXES.xy;
    const nA = dims[axisA];
    const nB = dims[axisB];
    const c = Math.max(0, Math.min(dims[axisC] - 1, Math.floor(sliceIndex)));
    const offset = Math.max(0, Math.min(set.nEnergyGroups - 1, group)) * set.nElements;
    const values: number[][] = [];
    const ijk = [0, 0, 0];
    for (let b = 0; b < nB; b++) {
        const row: number[] = new Array(nA);
        for (let a = 0; a < nA; a++) {
            ijk[axisA] = a;
            ijk[axisB] = b;
            ijk[axisC] = c;
            row[a] = boundValue(set, quantity, offset + ijk[0] + dims[0] * (ijk[1] + dims[1] * ijk[2]));
        }
        values.push(row);
    }
    return { values, nA, nB, axisA, axisB };
}

/** Bounds along one mesh axis through the element (i, j, k). */
export function extractProfile(
    set: WeightWindowSet,
    dims: [number, number, number],
    group: number,
    axis: number,
    ijk: [number, number, number]
): { lower: number[]; upper: number[] } {
    const lower: number[] = [];
    const upper: number[] = [];
    const offset = Math.max(0, Math.min(set.nEnergyGroups - 1, group)) * set.nElements;
    const idx = ijk.map((v, i) => Math.max(0, Math.min(dims[i] - 1, Math.floor(v))));
    for (let n = 0; n < dims[axis]; n++) {
        idx[axis] = n;
        const flat = offset + idx[0] + dims[0] * (idx[1] + dims[1] * idx[2]);
        lower.push(boundValue(set, 'lower', flat));
        upper.push(boundValue(set, 'upper', flat));
    }
    return { lower, upper };
}

/** Bounds for every energy group at one mesh element. */
export function extractSpectrum(set: WeightWindowSet, element: number): { lower: number[]; upper: number[] } {
    const lower: number[] = [];
    const upper: number[] = [];
    for (let e = 0; e < set.nEnergyGroups; e++) {
        lower.push(boundValue(set, 'lower', e * set.nElements + element));
        upper.push(boundValue(set, 'upper', e * set.nElements + element));
    }
    return { lower, upper };
}
