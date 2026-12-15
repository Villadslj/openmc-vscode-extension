import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { readSourceFile, AdaptiveHistogram } from '../sourceParser';
import * as fs from 'node:fs';
import { isMcplFile, readMcplHeader, streamMcplParticles, McplParticle } from '../mcplReader';
import { fixture, assertClose } from './fixtures';

test('reads an OpenMC source.h5 in chunks', async () => {
    let progressCalls = 0;
    const s = await readSourceFile(fixture('source.h5'), {
        chunkSize: 64, sampleSize: 50, tableRows: 10, onProgress: () => { progressCalls++; }
    });
    assert.equal(s.format, 'hdf5');
    assert.equal(s.nParticles, 200);
    assert.equal(s.stopped, false);
    assert.ok(progressCalls >= 4);
    assertClose(s.totalWeight, 150);
    assert.deepEqual(s.particleTypes.map(t => [t.key, t.count]), [['neutron', 150], ['photon', 50]]);
    assertClose(s.stats.energy.min, 1e-2);
    assertClose(s.stats.energy.max, 1e7);
    assertClose(s.stats.weight.mean, 0.75);
    assert.equal(s.firstRows.length, 10);
    assert.equal(s.sample.x.length, 50);
    const histCount = s.histograms.energy.counts.reduce((a, b) => a + b, 0);
    assert.equal(histCount, 200);
});

test('counts surfaces in surface_source.h5', async () => {
    const s = await readSourceFile(fixture('surface_source.h5'));
    assert.equal(s.hasSurfId, true);
    assert.deepEqual(s.surfaces.map(e => [e.key, e.count]), [['1', 20], ['2', 10]]);
    assert.deepEqual(s.sample.surfId?.slice(0, 3), [2, 1, 1]);
});

test('converts legacy particle codes in old source files', async () => {
    const s = await readSourceFile(fixture('legacy_source.h5'));
    assert.deepEqual(s.particleTypes.map(t => [t.key, t.count]), [['photon', 2], ['neutron', 2]]);
    assert.equal(s.firstRows[0].time, 0);
});

const EXPECTED: Array<[number, number[], number[], number, number, number, number]> = [
    // pdg, position, direction, ekin [MeV], time [ms], weight, userflags
    [2112, [1, 2, 3], [0, 0, 1], 2.0, 0.5, 1.0, 1],
    [22, [-1, 0.5, 0], [0.6, 0.8, 0], 0.1, 0.0, 0.25, 2],
    [2112, [0, 0, -4], [-0.8, 0, -0.6], 1e-8, 1.0, 2.0, 3],
    [11, [3, -3, 1], [0.36, -0.48, 0.8], 5.0, 2.0, 1.5, 0]
];

function checkParticle(p: McplParticle, e: typeof EXPECTED[number], tol: number, checkWeightAndPdg = true) {
    assertClose(p.x, e[1][0], tol, 'x');
    assertClose(p.y, e[1][1], tol, 'y');
    assertClose(p.z, e[1][2], tol, 'z');
    assertClose(p.u, e[2][0], tol, 'u');
    assertClose(p.v, e[2][1], tol, 'v');
    assertClose(p.w, e[2][2], tol, 'w');
    assertClose(p.ekin, e[3], tol, 'ekin');
    assertClose(p.time, e[4], tol, 'time');
    if (checkWeightAndPdg) {
        assertClose(p.weight, e[5], tol, 'weight');
        assert.equal(p.pdgcode, e[0]);
        assert.equal(p.userflags, e[6]);
    }
}

async function readAll(file: string, batchSize?: number) {
    const particles: McplParticle[] = [];
    const result = await streamMcplParticles(file, batch => { particles.push(...batch); }, batchSize);
    return { ...result, particles };
}

test('reads MCPL v3 headers and particles (plain and gzip)', async () => {
    for (const name of ['particles_v3.mcpl', 'particles_v3.mcpl.gz']) {
        const header = await readMcplHeader(fixture(name));
        assert.equal(header.formatVersion, 3);
        assert.equal(header.compressed, name.endsWith('.gz'));
        assert.equal(header.nParticles, 4);
        assert.equal(header.sourceName, 'generate_fixtures.py');
        assert.deepEqual(header.comments, ['test file', 'stat:sum:ekin:   1.0']);
        assert.deepEqual(header.blobs, [{ key: 'meta', length: 3 }]);
        assert.equal(header.userFlags, true);

        const { particles, count, stopped } = await readAll(fixture(name), 3);
        assert.equal(count, 4);
        assert.equal(stopped, false);
        particles.forEach((p, i) => checkParticle(p, EXPECTED[i], 1e-12));
    }
});

test('recovers the particle count of unclosed MCPL files', async () => {
    const header = await readMcplHeader(fixture('particles_unclosed.mcpl'));
    assert.equal(header.declaredParticles, 0);
    assert.equal(header.nParticles, 4);
    const { particles } = await readAll(fixture('particles_unclosed.mcpl'));
    assert.equal(particles.length, 4);
});

test('reads single precision MCPL v2 with universal PDG code and weight', async () => {
    const { header, particles } = await readAll(fixture('particles_v2.mcpl'));
    assert.equal(header.formatVersion, 2);
    assert.equal(header.singlePrecision, true);
    assert.equal(header.universalPdgCode, 2112);
    assert.equal(header.universalWeight, 0.75);
    const expected = EXPECTED.filter(e => e[2][2] !== 0);
    assert.equal(particles.length, expected.length);
    particles.forEach((p, i) => {
        checkParticle(p, expected[i], 1e-6, false);
        assert.equal(p.pdgcode, 2112);
        assert.equal(p.weight, 0.75);
    });
});

test('converts MCPL units to OpenMC units', async () => {
    const s = await readSourceFile(fixture('particles_v3.mcpl'));
    assert.equal(s.format, 'mcpl');
    assert.equal(s.nParticles, 4);
    assertClose(s.firstRows[0].energy, 2e6);
    assertClose(s.firstRows[0].time, 5e-4);
    assertClose(s.totalWeight, 4.75);
    assert.equal(s.firstRows[1].userflags, 2);
    assert.deepEqual(s.particleTypes.map(t => t.key), ['neutron', 'electron', 'photon']);
});

test('adaptive histogram grows its range in a single pass', () => {
    const h = new AdaptiveHistogram(10);
    for (let i = 0; i < 3000; i++) {
        h.add(i, 1);
    }
    h.add(10000, 2);
    h.add(-500, 1);
    const r = h.result();
    assert.equal(r.counts.reduce((a, b) => a + b, 0), 3002);
    assertClose(r.weights.reduce((a, b) => a + b, 0), 3003);
    assert.equal(r.edges.length, r.counts.length + 1);
    assert.ok(r.edges[0] <= -500);
    assert.ok(r.edges[r.edges.length - 1] > 10000);

    const log = new AdaptiveHistogram(10, true);
    [1, 10, 100, -1, 0].forEach(v => log.add(v, 1));
    const lr = log.result();
    assert.equal(lr.skipped, 2);
    assert.equal(lr.counts.reduce((a, b) => a + b, 0), 3);
});

test('closes the file after reading gzip MCPL files', { skip: !fs.existsSync('/proc/self/fd') }, async () => {
    const file = fixture('particles_v3.mcpl.gz');
    const openCount = () => fs.readdirSync('/proc/self/fd').filter(fd => {
        try { return fs.readlinkSync(`/proc/self/fd/${fd}`) === file; } catch { return false; }
    }).length;
    for (let i = 0; i < 3; i++) {
        await isMcplFile(file);
        await readMcplHeader(file);
        await streamMcplParticles(file, () => undefined);
        await streamMcplParticles(file, () => false, 1);
    }
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(openCount(), 0);
});
