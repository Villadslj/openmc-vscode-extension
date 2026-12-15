import { withH5File, readAttr, asString, groupKeys } from './h5util';
import { isMcplFile } from './mcplReader';

export type OpenMCFileKind =
    | 'statepoint'
    | 'depletion'
    | 'summary'
    | 'particleRestart'
    | 'source'
    | 'weightWindows'
    | 'mcpl'
    | 'unknown';

export interface DetectedFile {
    kind: OpenMCFileKind;
    /** Value of the root "filetype" attribute, when present. */
    filetype?: string;
}

export const FILE_KIND_LABELS: Record<OpenMCFileKind, string> = {
    statepoint: 'statepoint',
    depletion: 'depletion results',
    summary: 'summary',
    particleRestart: 'particle restart (lost particle)',
    source: 'source',
    weightWindows: 'weight windows',
    mcpl: 'MCPL particle',
    unknown: 'unknown'
};

/** Maps the OpenMC "filetype" attribute to a viewer kind. */
export function kindFromFiletype(filetype: string): OpenMCFileKind {
    const value = filetype.trim().toLowerCase();
    if (value.includes('depletion')) {
        return 'depletion';
    }
    switch (value) {
        case 'statepoint':
            return 'statepoint';
        case 'summary':
            return 'summary';
        case 'particle restart':
            return 'particleRestart';
        case 'source':
            return 'source';
        case 'weight_windows':
            return 'weightWindows';
        default:
            return 'unknown';
    }
}

/** Guesses the kind from the root group layout for files without a "filetype" attribute. */
export function kindFromRootKeys(keys: string[]): OpenMCFileKind {
    const has = (k: string) => keys.includes(k);
    if (has('number') && has('nuclides') && has('materials')) {
        return 'depletion';
    }
    if (has('tallies') || has('n_batches') || has('k_combined')) {
        return 'statepoint';
    }
    if (has('weight_windows')) {
        return 'weightWindows';
    }
    if (has('geometry') && has('materials')) {
        return 'summary';
    }
    if (has('xyz') && has('uvw') && has('energy') && has('current_batch')) {
        return 'particleRestart';
    }
    if (has('source_bank')) {
        return 'source';
    }
    return 'unknown';
}

/** Determines which viewer should be used for a file, based on its contents. */
export async function detectFileKind(filePath: string): Promise<DetectedFile> {
    if (await isMcplFile(filePath)) {
        return { kind: 'mcpl' };
    }
    try {
        return await withH5File(filePath, file => {
            const filetype = asString(readAttr(file, 'filetype'));
            if (filetype) {
                const kind = kindFromFiletype(filetype);
                if (kind !== 'unknown') {
                    return { kind, filetype };
                }
            }
            return { kind: kindFromRootKeys(groupKeys(file)), filetype };
        });
    } catch (e) {
        return { kind: 'unknown' };
    }
}
