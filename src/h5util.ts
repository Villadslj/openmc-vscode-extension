import * as path from 'path';

/**
 * Shared access to h5wasm. The Node build mounts the host filesystem through
 * Emscripten's NODERAWFS, so files are read directly from disk (no full copy
 * into memory) and large datasets can be read in slices.
 */
let modulePromise: Promise<any> | undefined;

export function loadH5wasm(): Promise<any> {
    if (!modulePromise) {
        modulePromise = (async () => {
            const mod: any = await import('h5wasm/node');
            await mod.ready;
            return mod;
        })();
        modulePromise.catch(() => {
            modulePromise = undefined;
        });
    }
    return modulePromise;
}

export async function openH5File(filePath: string): Promise<any> {
    const h5 = await loadH5wasm();
    const absolute = path.resolve(filePath);
    if (process.platform !== 'win32') {
        return new h5.File(absolute, 'r');
    }
    // Emscripten only recognises paths starting with "/" as absolute, so a
    // Windows path such as "C:\\data\\file.h5" would be joined onto the cwd.
    // Opening the basename from the file's own directory avoids that; the cwd
    // is restored synchronously, before any other code can observe it.
    const previous = process.cwd();
    process.chdir(path.dirname(absolute));
    try {
        return new h5.File(path.basename(absolute), 'r');
    } finally {
        process.chdir(previous);
    }
}

export async function withH5File<T>(filePath: string, fn: (file: any) => T | Promise<T>): Promise<T> {
    const file = await openH5File(filePath);
    try {
        return await fn(file);
    } finally {
        try {
            file.close();
        } catch (e) {
            // Ignore close errors
        }
    }
}

/** Converts h5wasm values (typed arrays, BigInts, nested arrays) to plain JS values. */
export function toPlain(value: any): any {
    if (value === undefined || value === null) {
        return value;
    }
    if (typeof value === 'bigint') {
        return Number(value);
    }
    if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
        return Array.from(value as unknown as ArrayLike<number | bigint>, v => typeof v === 'bigint' ? Number(v) : v);
    }
    if (Array.isArray(value)) {
        return value.map(toPlain);
    }
    if (typeof value === 'string') {
        return value.replace(/\0+$/, '');
    }
    return value;
}

function unwrapScalar(value: any): any {
    return Array.isArray(value) && value.length === 1 ? value[0] : value;
}

export function getNode(parent: any, name: string): any {
    if (!parent || typeof parent.get !== 'function') {
        return undefined;
    }
    try {
        const node = parent.get(name);
        return node ?? undefined;
    } catch (e) {
        return undefined;
    }
}

export function isGroup(node: any): boolean {
    return !!node && typeof node.keys === 'function' && !Array.isArray(node.shape);
}

export function isDataset(node: any): boolean {
    return !!node && Array.isArray(node.shape);
}

export function groupKeys(node: any): string[] {
    if (!isGroup(node)) {
        return [];
    }
    try {
        return node.keys();
    } catch (e) {
        return [];
    }
}

export function attrNames(node: any): string[] {
    try {
        return node && node.attrs ? Object.keys(node.attrs) : [];
    } catch (e) {
        return [];
    }
}

/** Reads an attribute; single-element arrays are unwrapped to scalars. */
export function readAttr(node: any, name: string): any {
    try {
        const attrs = node?.attrs;
        if (!attrs || attrs[name] === undefined) {
            return undefined;
        }
        let value = attrs[name];
        if (value && typeof value === 'object' && 'value' in value) {
            value = value.value;
        }
        return unwrapScalar(toPlain(value));
    } catch (e) {
        return undefined;
    }
}

/** Reads a whole dataset; single-element arrays are unwrapped to scalars. */
export function readDataset(parent: any, name: string): any {
    const ds = getNode(parent, name);
    if (!isDataset(ds)) {
        return undefined;
    }
    try {
        return unwrapScalar(toPlain(ds.value));
    } catch (e) {
        return undefined;
    }
}

export function asNumber(value: any): number | undefined {
    if (value === undefined || value === null || value === '') {
        return undefined;
    }
    const n = Number(Array.isArray(value) ? value[0] : value);
    return isNaN(n) ? undefined : n;
}

export function asNumberArray(value: any): number[] | undefined {
    if (value === undefined || value === null) {
        return undefined;
    }
    const raw = Array.isArray(value) ? value.flat(Infinity) : [value];
    const numbers = raw.map((v: any) => Number(v));
    return numbers.some((v: number) => isNaN(v)) ? undefined : numbers;
}

export function asString(value: any): string | undefined {
    if (value === undefined || value === null) {
        return undefined;
    }
    if (Array.isArray(value)) {
        return value.map(v => String(v).trim()).join(', ');
    }
    return String(value).trim();
}

export function asStringArray(value: any): string[] {
    if (value === undefined || value === null) {
        return [];
    }
    const raw = Array.isArray(value) ? value.flat(Infinity) : [value];
    return raw.map((v: any) => String(v).trim()).filter((v: string) => v.length > 0);
}

export function formatVersion(value: any): string | undefined {
    if (value === undefined || value === null) {
        return undefined;
    }
    return Array.isArray(value) ? value.join('.') : String(value);
}

/** Compares a version attribute (e.g. [18, 2]) against a minimum version. */
export function versionAtLeast(value: any, major: number, minor: number): boolean {
    const v = asNumberArray(value);
    if (!v || v.length < 2) {
        return false;
    }
    return v[0] > major || (v[0] === major && v[1] >= minor);
}

/** Splits an OpenMC "<prefix> <id>" or "<prefix>_<id>" group name into its numeric ID. */
export function idFromKey(key: string): number | undefined {
    const match = /(-?\d+)\s*$/.exec(key);
    return match ? Number(match[1]) : undefined;
}
