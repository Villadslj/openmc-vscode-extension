import * as fs from 'fs';
import { pipeline } from 'stream';
import * as zlib from 'zlib';

/**
 * Minimal reader for MCPL particle files (format versions 2 and 3), following
 * the layout written by mcpl_core/src/mcpl.c from https://github.com/mctools/mcpl.
 * Both plain ".mcpl" and gzip-compressed ".mcpl.gz" files are supported.
 */

export interface McplBlobInfo {
    key: string;
    length: number;
}

export interface McplHeader {
    formatVersion: number;
    littleEndian: boolean;
    compressed: boolean;
    /** Particle count declared in the header (may be 0 for files that were not closed properly). */
    declaredParticles: number;
    /** Particle count to use for reading (recovered from the file size when possible). */
    nParticles: number;
    sourceName: string;
    comments: string[];
    blobs: McplBlobInfo[];
    userFlags: boolean;
    polarisation: boolean;
    singlePrecision: boolean;
    universalPdgCode: number;
    hasUniversalWeight: boolean;
    universalWeight: number;
    particleSize: number;
    headerSize: number;
    warnings: string[];
}

/** One MCPL particle in native MCPL units (MeV, cm, ms). */
export interface McplParticle {
    x: number;
    y: number;
    z: number;
    u: number;
    v: number;
    w: number;
    ekin: number;
    time: number;
    weight: number;
    pdgcode: number;
    userflags: number;
    polx: number;
    poly: number;
    polz: number;
}

const GZIP_MAGIC = [0x1f, 0x8b];
const MCPL_MAGIC = 'MCPL';

/** Pull-based byte reader over a (possibly gzip-compressed) file. */
class ByteReader {
    private iterator: AsyncIterator<Buffer>;
    private chunks: Buffer[] = [];
    private available = 0;
    private done = false;
    private stream: NodeJS.ReadableStream;
    private raw: fs.ReadStream;
    consumed = 0;

    constructor(filePath: string, compressed: boolean) {
        this.raw = fs.createReadStream(filePath, { highWaterMark: 1 << 20 });
        if (compressed) {
            const gunzip = zlib.createGunzip({ chunkSize: 1 << 20 });
            // pipeline forwards read errors to gunzip and tears both streams down together.
            pipeline(this.raw, gunzip, () => undefined);
            this.stream = gunzip;
        } else {
            this.stream = this.raw;
        }
        this.iterator = (this.stream as any)[Symbol.asyncIterator]();
    }

    /** Reads exactly n bytes, or fewer at end of file. */
    async read(n: number): Promise<Buffer> {
        while (this.available < n && !this.done) {
            const next = await this.iterator.next();
            if (next.done) {
                this.done = true;
                break;
            }
            const chunk: Buffer = Buffer.isBuffer(next.value) ? next.value : Buffer.from(next.value);
            this.chunks.push(chunk);
            this.available += chunk.length;
        }
        const take = Math.min(n, this.available);
        let out: Buffer;
        if (this.chunks.length === 1 && this.chunks[0].length === take) {
            out = this.chunks[0];
            this.chunks = [];
        } else {
            const all = this.chunks.length === 1 ? this.chunks[0] : Buffer.concat(this.chunks);
            out = all.subarray(0, take);
            this.chunks = take < all.length ? [all.subarray(take)] : [];
        }
        this.available -= take;
        this.consumed += take;
        return out;
    }

    close(): void {
        this.raw.destroy();
        const s: any = this.stream;
        try {
            if (typeof s.destroy === 'function') {
                s.destroy();
            }
        } catch (e) {
            // Ignore
        }
        try {
            if (this.iterator.return) {
                void this.iterator.return();
            }
        } catch (e) {
            // Ignore
        }
    }
}

function isGzipFile(filePath: string): boolean {
    const fd = fs.openSync(filePath, 'r');
    try {
        const buf = Buffer.alloc(2);
        const n = fs.readSync(fd, buf, 0, 2, 0);
        return n === 2 && buf[0] === GZIP_MAGIC[0] && buf[1] === GZIP_MAGIC[1];
    } finally {
        fs.closeSync(fd);
    }
}

/** Returns true when the file starts with the MCPL magic word (after gunzip if compressed). */
export async function isMcplFile(filePath: string): Promise<boolean> {
    try {
        const reader = new ByteReader(filePath, isGzipFile(filePath));
        try {
            const start = await reader.read(4);
            return start.length === 4 && start.toString('latin1') === MCPL_MAGIC;
        } finally {
            reader.close();
        }
    } catch (e) {
        return false;
    }
}

async function readExact(reader: ByteReader, n: number, what: string): Promise<Buffer> {
    const buf = await reader.read(n);
    if (buf.length !== n) {
        throw new Error(`Unexpected end of file while reading MCPL ${what}.`);
    }
    return buf;
}

async function readHeader(reader: ByteReader, filePath: string, compressed: boolean): Promise<McplHeader> {
    const start = await readExact(reader, 8, 'header');
    if (start.toString('latin1', 0, 4) !== MCPL_MAGIC) {
        throw new Error('Not an MCPL file (missing "MCPL" magic word).');
    }
    const formatVersion = Number(start.toString('latin1', 4, 7));
    if (formatVersion !== 2 && formatVersion !== 3) {
        throw new Error(`Unsupported MCPL format version ${start.toString('latin1', 4, 7)} (only versions 2 and 3 are supported).`);
    }
    const endian = String.fromCharCode(start[7]);
    if (endian !== 'L' && endian !== 'B') {
        throw new Error(`Unexpected MCPL endianness flag "${endian}".`);
    }
    const le = endian === 'L';
    const u32 = (b: Buffer, o: number) => le ? b.readUInt32LE(o) : b.readUInt32BE(o);

    const npBuf = await readExact(reader, 8, 'particle count');
    const declared = Number(le ? npBuf.readBigUInt64LE(0) : npBuf.readBigUInt64BE(0));

    const arr = await readExact(reader, 32, 'options');
    const nComments = u32(arr, 0);
    const nBlobs = u32(arr, 4);
    const userFlags = u32(arr, 8) !== 0;
    const polarisation = u32(arr, 12) !== 0;
    const singlePrecision = u32(arr, 16) !== 0;
    const universalPdgCode = le ? arr.readInt32LE(20) : arr.readInt32BE(20);
    const particleSize = u32(arr, 24);
    const hasUniversalWeight = u32(arr, 28) !== 0;

    let universalWeight = 0;
    if (hasUniversalWeight) {
        const w = await readExact(reader, 8, 'universal weight');
        universalWeight = le ? w.readDoubleLE(0) : w.readDoubleBE(0);
    }

    const readString = async (what: string): Promise<string> => {
        const len = u32(await readExact(reader, 4, what), 0);
        return (await readExact(reader, len, what)).toString('utf8');
    };

    const sourceName = await readString('source name');
    const comments: string[] = [];
    for (let i = 0; i < nComments; i++) {
        comments.push(await readString('comment'));
    }
    const blobKeys: string[] = [];
    for (let i = 0; i < nBlobs; i++) {
        blobKeys.push(await readString('blob key'));
    }
    const blobs: McplBlobInfo[] = [];
    for (let i = 0; i < nBlobs; i++) {
        const len = u32(await readExact(reader, 4, 'blob length'), 0);
        // Blob contents are not displayed; skip them in bounded pieces.
        let remaining = len;
        while (remaining > 0) {
            const piece = await reader.read(Math.min(remaining, 1 << 20));
            if (piece.length === 0) {
                throw new Error('Unexpected end of file while reading MCPL blob.');
            }
            remaining -= piece.length;
        }
        blobs.push({ key: blobKeys[i], length: len });
    }

    const fp = singlePrecision ? 4 : 8;
    const expectedSize = 7 * fp + (polarisation ? 3 * fp : 0) + (universalPdgCode ? 0 : 4)
        + (hasUniversalWeight ? 0 : fp) + (userFlags ? 4 : 0);
    if (particleSize !== expectedSize) {
        throw new Error(`Inconsistent MCPL particle size (${particleSize} bytes, expected ${expectedSize}).`);
    }

    const headerSize = reader.consumed;
    const warnings: string[] = [];
    let nParticles = declared;
    if (!compressed) {
        const available = Math.floor((fs.statSync(filePath).size - headerSize) / particleSize);
        if (declared === 0 && available > 0) {
            nParticles = available;
            warnings.push(`The MCPL header declares 0 particles (file was probably not closed properly); recovered ${available} particles from the file size.`);
        } else if (available < declared) {
            nParticles = available;
            warnings.push(`The MCPL header declares ${declared} particles but the file only contains ${available}; the file appears truncated.`);
        }
    } else if (declared === 0) {
        warnings.push('The MCPL header declares 0 particles. If the file was not closed properly, uncompress it and run "mcpltool --repair".');
    }

    return {
        formatVersion,
        littleEndian: le,
        compressed,
        declaredParticles: declared,
        nParticles,
        sourceName,
        comments,
        blobs,
        userFlags,
        polarisation,
        singlePrecision,
        universalPdgCode,
        hasUniversalWeight,
        universalWeight,
        particleSize,
        headerSize,
        warnings
    };
}

function unpackAdaptiveProjection(p0: number, p1: number, sign: number): [number, number, number] {
    if (Math.abs(p0) > 1) {
        const z = 1 / p0;
        return [sign * Math.sqrt(Math.max(0, 1 - (p1 * p1 + z * z))), p1, z];
    }
    if (Math.abs(p1) > 1) {
        const z = 1 / p1;
        return [p0, sign * Math.sqrt(Math.max(0, 1 - (p0 * p0 + z * z))), z];
    }
    return [p0, p1, sign * Math.sqrt(Math.max(0, 1 - (p0 * p0 + p1 * p1)))];
}

function unpackOctahedral(p0: number, p1: number): [number, number, number] {
    let x: number;
    let y: number;
    const z = 1 - Math.abs(p0) - Math.abs(p1);
    if (z < 0) {
        x = (1 - Math.abs(p1)) * (p0 >= 0 ? 1 : -1);
        y = (1 - Math.abs(p0)) * (p1 >= 0 ? 1 : -1);
    } else {
        x = p0;
        y = p1;
    }
    const n = 1 / Math.sqrt(x * x + y * y + z * z);
    return [x * n, y * n, z * n];
}

/** Decodes one particle record starting at `offset` in `buf`. */
export function decodeMcplParticle(buf: Buffer, offset: number, header: McplHeader): McplParticle {
    const le = header.littleEndian;
    const single = header.singlePrecision;
    let o = offset;
    const readFp = (): number => {
        const v = single
            ? (le ? buf.readFloatLE(o) : buf.readFloatBE(o))
            : (le ? buf.readDoubleLE(o) : buf.readDoubleBE(o));
        o += single ? 4 : 8;
        return v;
    };
    let polx = 0, poly = 0, polz = 0;
    if (header.polarisation) {
        polx = readFp();
        poly = readFp();
        polz = readFp();
    }
    const x = readFp();
    const y = readFp();
    const z = readFp();
    const p0 = readFp();
    const p1 = readFp();
    const p2 = readFp();
    const time = readFp();
    const weight = header.hasUniversalWeight ? header.universalWeight : readFp();
    let pdgcode = header.universalPdgCode;
    if (!pdgcode) {
        pdgcode = le ? buf.readInt32LE(o) : buf.readInt32BE(o);
        o += 4;
    }
    const userflags = header.userFlags ? (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o)) : 0;

    let ekin: number;
    let dir: [number, number, number];
    // The sign bit of the third packed value carries direction information.
    const negative = p2 < 0 || Object.is(p2, -0);
    if (header.formatVersion >= 3) {
        ekin = Math.abs(p2);
        dir = unpackAdaptiveProjection(p0, p1, negative ? -1 : 1);
    } else {
        dir = unpackOctahedral(p0, p1);
        ekin = Math.abs(p2);
        if (negative) {
            dir[2] = 0;
        }
    }
    return { x, y, z, u: dir[0], v: dir[1], w: dir[2], ekin, time, weight, pdgcode, userflags, polx, poly, polz };
}

export async function readMcplHeader(filePath: string): Promise<McplHeader> {
    const compressed = isGzipFile(filePath);
    const reader = new ByteReader(filePath, compressed);
    try {
        return await readHeader(reader, filePath, compressed);
    } finally {
        reader.close();
    }
}

/**
 * Streams all particles in batches. The callback may return `false` to stop
 * reading early (e.g. on cancellation).
 */
export async function streamMcplParticles(
    filePath: string,
    onBatch: (particles: McplParticle[], header: McplHeader) => boolean | void | Promise<boolean | void>,
    batchSize = 20000
): Promise<{ header: McplHeader; count: number; stopped: boolean }> {
    const compressed = isGzipFile(filePath);
    const reader = new ByteReader(filePath, compressed);
    try {
        const header = await readHeader(reader, filePath, compressed);
        let count = 0;
        // For compressed files with a 0 header count, still read what is there.
        const limit = compressed && header.declaredParticles === 0 ? Infinity : header.nParticles;
        while (count < limit) {
            const want = Math.min(batchSize, limit - count);
            const buf = await reader.read(want * header.particleSize);
            const n = Math.floor(buf.length / header.particleSize);
            if (n === 0) {
                break;
            }
            const particles: McplParticle[] = new Array(n);
            for (let i = 0; i < n; i++) {
                particles[i] = decodeMcplParticle(buf, i * header.particleSize, header);
            }
            count += n;
            if ((await onBatch(particles, header)) === false) {
                return { header, count, stopped: true };
            }
            if (n < want) {
                break;
            }
        }
        if (limit !== Infinity && count < limit) {
            header.warnings.push(`Only ${count} of ${limit} particles could be read; the file appears truncated.`);
        }
        if (limit === Infinity) {
            header.nParticles = count;
        }
        return { header, count, stopped: false };
    } finally {
        reader.close();
    }
}
