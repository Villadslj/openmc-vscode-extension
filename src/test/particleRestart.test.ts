import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as path from 'path';
import {
    parseParticleRestart, scanLostParticles, findSiblingSummary, loadSummarySurfaces, nearestSurfaceInfo
} from '../particleRestartParser';
import { legacyToPdg, particleName, pdgName } from '../particles';
import { fixture, assertClose } from './fixtures';

test('parses a PDG particle restart file', async () => {
    const p = await parseParticleRestart(fixture('lost', 'particle_10_42.h5'));
    assert.equal(p.filetype, 'particle restart');
    assert.equal(p.legacyType, false);
    assert.equal(p.pdg, 2112);
    assert.equal(p.particle, 'neutron');
    assert.equal(p.currentBatch, 10);
    assert.equal(p.id, 42);
    assert.equal(p.runMode, 'fixed source');
    assert.deepEqual(p.xyz, [9.5, 0, 0]);
    assertClose(p.energy!, 2e6);
});

test('converts legacy particle codes in old restart files', async () => {
    const p = await parseParticleRestart(fixture('lost', 'particle_3_7.h5'));
    assert.equal(p.legacyType, true);
    assert.equal(p.typeCode, 1);
    assert.equal(p.pdg, 22);
    assert.equal(p.particle, 'photon');
});

test('scans a folder of lost particles and finds nearest surfaces', async () => {
    const dir = fixture('lost');
    const scan = await scanLostParticles(dir);
    assert.deepEqual(scan.files.map(f => path.basename(f)), ['particle_3_7.h5', 'particle_10_42.h5']);
    assert.equal(scan.particles.length, 2);
    assert.equal(scan.errors.length, 0);
    assert.equal(scan.truncated, false);

    const limited = await scanLostParticles(dir, 1);
    assert.equal(limited.particles.length, 1);
    assert.equal(limited.truncated, true);

    const summary = findSiblingSummary(dir, true);
    assert.equal(summary, path.join(dir, 'summary.h5'));
    assert.equal(findSiblingSummary(fixture('lost', 'particle_3_7.h5')), summary);
    const surfaces = await loadSummarySurfaces(summary!);
    const nearest = nearestSurfaceInfo(surfaces, scan.particles[1].xyz!, 2);
    assert.equal(nearest[0].surfaceId, 2);
    assert.equal(nearest[0].boundaryType, 'vacuum');
    assertClose(nearest[0].distance, 0.5);
    const nearestPlane = nearestSurfaceInfo(surfaces, scan.particles[0].xyz!, 1)[0];
    assert.equal(nearestPlane.surfaceId, 3);
    assertClose(nearestPlane.distance, 0.1);
});

test('names particles', () => {
    assert.equal(legacyToPdg(0), 2112);
    assert.equal(legacyToPdg(3), -11);
    assert.equal(particleName(2, true), 'electron');
    assert.equal(pdgName(1000922350), 'U235');
    assert.equal(pdgName(1000952421), 'Am242_m1');
});
