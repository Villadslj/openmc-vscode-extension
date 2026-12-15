import {
    withH5File, getNode, groupKeys, readAttr, readDataset, asNumber, asNumberArray,
    asString, asStringArray, formatVersion, idFromKey, isDataset, toPlain
} from './h5util';

export interface SummaryCell {
    id: number;
    name?: string;
    universe?: number;
    fillType: 'material' | 'universe' | 'lattice' | 'unknown';
    /** Material IDs (one per instance for distributed materials); -1 means void. */
    materials?: number[];
    fillUniverse?: number;
    lattice?: number;
    temperature?: number[];
    densityMultiplier?: number[];
    translation?: number[];
    rotation?: number[];
    region?: string;
    geomType?: string;
    /** Surface IDs referenced by the region expression. */
    regionSurfaces: number[];
}

export interface SummarySurface {
    id: number;
    name?: string;
    type: string;
    coefficients: number[];
    coefficientNames: string[];
    boundaryType?: string;
    albedo?: number;
    periodicSurfaceId?: number;
    geomType?: string;
}

export interface SummaryUniverse {
    id: number;
    cells: number[];
    geomType?: string;
    filename?: string;
}

export interface SummaryLattice {
    id: number;
    name?: string;
    type: string;
    pitch?: number[];
    outer?: number;
    lowerLeft?: number[];
    dimension?: number[];
    center?: number[];
    nRings?: number;
    nAxial?: number;
    orientation?: string;
    /** Universe IDs as stored in the file, shape [nz, ny, nx]; -1 marks unused hex positions. */
    universes: number[];
    universesShape: number[];
}

export interface SummaryNuclideDensity {
    name: string;
    density: number;
}

export interface SummaryMaterial {
    id: number;
    name?: string;
    atomDensity?: number;
    volume?: number;
    temperature?: number;
    depletable?: boolean;
    nuclides: SummaryNuclideDensity[];
    macroscopics: string[];
    sabNames: string[];
}

export interface SummaryData {
    info: {
        filetype?: string;
        version?: string;
        openmcVersion?: string;
        gitSha1?: string;
        dateAndTime?: string;
    };
    cells: SummaryCell[];
    surfaces: SummarySurface[];
    universes: SummaryUniverse[];
    lattices: SummaryLattice[];
    materials: SummaryMaterial[];
    nuclides: { name: string; awr?: number }[];
    macroscopics: string[];
    tallies: { id: number; name?: string }[];
    /** Universes that are not used as a fill anywhere (normally just the root universe). */
    rootUniverses: number[];
    warnings: string[];
}

/** Names of the coefficients stored for each OpenMC surface type. */
export const SURFACE_COEFFICIENTS: Record<string, string[]> = {
    'x-plane': ['x0'],
    'y-plane': ['y0'],
    'z-plane': ['z0'],
    'plane': ['a', 'b', 'c', 'd'],
    'x-cylinder': ['y0', 'z0', 'r'],
    'y-cylinder': ['x0', 'z0', 'r'],
    'z-cylinder': ['x0', 'y0', 'r'],
    'sphere': ['x0', 'y0', 'z0', 'r'],
    'x-cone': ['x0', 'y0', 'z0', 'r2'],
    'y-cone': ['x0', 'y0', 'z0', 'r2'],
    'z-cone': ['x0', 'y0', 'z0', 'r2'],
    'quadric': ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'j', 'k'],
    'x-torus': ['x0', 'y0', 'z0', 'a', 'b', 'c'],
    'y-torus': ['x0', 'y0', 'z0', 'a', 'b', 'c'],
    'z-torus': ['x0', 'y0', 'z0', 'a', 'b', 'c']
};

/** Extracts the surface IDs referenced by a CSG region expression such as "-1 2 (3 | ~4)". */
export function regionSurfaceIds(region: string | undefined): number[] {
    if (!region) {
        return [];
    }
    const ids = new Set<number>();
    const re = /[+-]?\d+/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(region)) !== null) {
        ids.add(Math.abs(Number(match[0])));
    }
    return Array.from(ids).sort((a, b) => a - b);
}

function sortById<T extends { id: number }>(items: T[]): T[] {
    return items.sort((a, b) => a.id - b.id);
}

function optionalString(value: any): string | undefined {
    const s = asString(value);
    return s ? s : undefined;
}

export class SummaryParser {
    async parseFile(filePath: string): Promise<SummaryData> {
        return withH5File(filePath, file => this.parse(file));
    }

    /** Parses an already opened summary file (also used for nearest-surface lookups). */
    parse(file: any): SummaryData {
        const warnings: string[] = [];
        const data: SummaryData = {
            info: {
                filetype: optionalString(readAttr(file, 'filetype')),
                version: formatVersion(readAttr(file, 'version')),
                openmcVersion: formatVersion(readAttr(file, 'openmc_version')),
                gitSha1: optionalString(readAttr(file, 'git_sha1')),
                dateAndTime: optionalString(readAttr(file, 'date_and_time'))
            },
            cells: [],
            surfaces: [],
            universes: [],
            lattices: [],
            materials: [],
            nuclides: [],
            macroscopics: [],
            tallies: [],
            rootUniverses: [],
            warnings
        };

        const geometry = getNode(file, 'geometry');
        if (geometry) {
            data.cells = this.readCells(getNode(geometry, 'cells'), warnings);
            data.surfaces = this.readSurfaces(getNode(geometry, 'surfaces'), warnings);
            data.universes = this.readUniverses(getNode(geometry, 'universes'));
            data.lattices = this.readLattices(getNode(geometry, 'lattices'), warnings);
        } else {
            warnings.push('No /geometry group was found in this file.');
        }
        data.materials = this.readMaterials(getNode(file, 'materials'), warnings);

        const nuclides = getNode(file, 'nuclides');
        if (nuclides) {
            const names = asStringArray(readDataset(nuclides, 'names'));
            const awrs = asNumberArray(readDataset(nuclides, 'awrs')) ?? [];
            data.nuclides = names.map((name, i) => ({ name, awr: awrs[i] }));
        }
        const macros = getNode(file, 'macroscopics');
        if (macros) {
            data.macroscopics = asStringArray(readDataset(macros, 'names'));
        }
        const tallies = getNode(file, 'tallies');
        for (const key of groupKeys(tallies)) {
            const id = idFromKey(key);
            if (id === undefined || !key.startsWith('tally')) {
                continue;
            }
            data.tallies.push({ id, name: optionalString(readDataset(getNode(tallies, key), 'name')) });
        }
        sortById(data.tallies);

        data.rootUniverses = this.findRootUniverses(data);
        return data;
    }

    private readCells(group: any, warnings: string[]): SummaryCell[] {
        const cells: SummaryCell[] = [];
        for (const key of groupKeys(group)) {
            const id = idFromKey(key);
            if (id === undefined) {
                continue;
            }
            try {
                const g = getNode(group, key);
                const fill = (asString(readDataset(g, 'fill_type')) ?? '').toLowerCase();
                const region = optionalString(readDataset(g, 'region'));
                const cell: SummaryCell = {
                    id,
                    name: optionalString(readDataset(g, 'name')),
                    universe: asNumber(readDataset(g, 'universe')),
                    fillType: fill === 'material' || fill === 'universe' || fill === 'lattice' ? fill : 'unknown',
                    region,
                    geomType: optionalString(readDataset(g, 'geom_type')),
                    regionSurfaces: regionSurfaceIds(region)
                };
                if (cell.fillType === 'material') {
                    cell.materials = asNumberArray(readDataset(g, 'material'));
                    cell.temperature = asNumberArray(readDataset(g, 'temperature'));
                    cell.densityMultiplier = asNumberArray(readDataset(g, 'density_mult'));
                } else if (cell.fillType === 'universe') {
                    cell.fillUniverse = asNumber(readDataset(g, 'fill'));
                    cell.translation = asNumberArray(readDataset(g, 'translation'));
                    cell.rotation = asNumberArray(readDataset(g, 'rotation'));
                } else if (cell.fillType === 'lattice') {
                    cell.lattice = asNumber(readDataset(g, 'lattice'));
                }
                cells.push(cell);
            } catch (e) {
                warnings.push(`Could not read cell ${id}: ${e instanceof Error ? e.message : String(e)}`);
            }
        }
        return sortById(cells);
    }

    private readSurfaces(group: any, warnings: string[]): SummarySurface[] {
        const surfaces: SummarySurface[] = [];
        for (const key of groupKeys(group)) {
            const id = idFromKey(key);
            if (id === undefined) {
                continue;
            }
            try {
                const g = getNode(group, key);
                const type = (asString(readDataset(g, 'type')) ?? 'unknown').toLowerCase();
                const coefficients = asNumberArray(readDataset(g, 'coefficients')) ?? [];
                const names = SURFACE_COEFFICIENTS[type] ?? coefficients.map((_, i) => `c${i}`);
                surfaces.push({
                    id,
                    name: optionalString(readDataset(g, 'name')),
                    type,
                    coefficients,
                    coefficientNames: names,
                    boundaryType: optionalString(readDataset(g, 'boundary_type')),
                    albedo: asNumber(readDataset(g, 'albedo')),
                    periodicSurfaceId: asNumber(readDataset(g, 'periodic_surface_id')),
                    geomType: optionalString(readDataset(g, 'geom_type'))
                });
            } catch (e) {
                warnings.push(`Could not read surface ${id}: ${e instanceof Error ? e.message : String(e)}`);
            }
        }
        return sortById(surfaces);
    }

    private readUniverses(group: any): SummaryUniverse[] {
        const universes: SummaryUniverse[] = [];
        for (const key of groupKeys(group)) {
            const id = idFromKey(key);
            if (id === undefined) {
                continue;
            }
            const g = getNode(group, key);
            universes.push({
                id,
                cells: asNumberArray(readDataset(g, 'cells')) ?? [],
                geomType: optionalString(readDataset(g, 'geom_type')),
                filename: optionalString(readDataset(g, 'filename'))
            });
        }
        return sortById(universes);
    }

    private readLattices(group: any, warnings: string[]): SummaryLattice[] {
        const lattices: SummaryLattice[] = [];
        for (const key of groupKeys(group)) {
            const id = idFromKey(key);
            if (id === undefined) {
                continue;
            }
            try {
                const g = getNode(group, key);
                const universesDs = getNode(g, 'universes');
                let universes: number[] = [];
                let universesShape: number[] = [];
                if (isDataset(universesDs)) {
                    universes = asNumberArray(toPlain(universesDs.value)) ?? [];
                    universesShape = (universesDs.shape as number[]).slice();
                }
                lattices.push({
                    id,
                    name: optionalString(readDataset(g, 'name')),
                    type: (asString(readDataset(g, 'type')) ?? 'unknown').toLowerCase(),
                    pitch: asNumberArray(readDataset(g, 'pitch')),
                    outer: asNumber(readDataset(g, 'outer')),
                    lowerLeft: asNumberArray(readDataset(g, 'lower_left')),
                    dimension: asNumberArray(readDataset(g, 'dimension')),
                    center: asNumberArray(readDataset(g, 'center')),
                    nRings: asNumber(readDataset(g, 'n_rings')),
                    nAxial: asNumber(readDataset(g, 'n_axial')),
                    orientation: optionalString(readDataset(g, 'orientation')),
                    universes,
                    universesShape
                });
            } catch (e) {
                warnings.push(`Could not read lattice ${id}: ${e instanceof Error ? e.message : String(e)}`);
            }
        }
        return sortById(lattices);
    }

    private readMaterials(group: any, warnings: string[]): SummaryMaterial[] {
        const materials: SummaryMaterial[] = [];
        for (const key of groupKeys(group)) {
            const id = idFromKey(key);
            if (id === undefined || !key.startsWith('material')) {
                continue;
            }
            try {
                const g = getNode(group, key);
                const names = asStringArray(readDataset(g, 'nuclides'));
                const densities = asNumberArray(readDataset(g, 'nuclide_densities')) ?? [];
                const depletable = asNumber(readAttr(g, 'depletable'));
                materials.push({
                    id,
                    name: optionalString(readDataset(g, 'name')),
                    atomDensity: asNumber(readDataset(g, 'atom_density')),
                    volume: asNumber(readAttr(g, 'volume')),
                    temperature: asNumber(readAttr(g, 'temperature')),
                    depletable: depletable === undefined ? undefined : depletable !== 0,
                    nuclides: names.map((name, i) => ({ name, density: densities[i] })),
                    macroscopics: asStringArray(readDataset(g, 'macroscopics')),
                    sabNames: asStringArray(readDataset(g, 'sab_names'))
                });
            } catch (e) {
                warnings.push(`Could not read material ${id}: ${e instanceof Error ? e.message : String(e)}`);
            }
        }
        return sortById(materials);
    }

    private findRootUniverses(data: SummaryData): number[] {
        const used = new Set<number>();
        for (const cell of data.cells) {
            if (cell.fillUniverse !== undefined) {
                used.add(cell.fillUniverse);
            }
        }
        for (const lattice of data.lattices) {
            for (const u of lattice.universes) {
                used.add(u);
            }
            if (lattice.outer !== undefined && lattice.outer >= 0) {
                used.add(lattice.outer);
            }
        }
        return data.universes.map(u => u.id).filter(id => !used.has(id));
    }
}
