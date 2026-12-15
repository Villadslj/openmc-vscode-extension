import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import {
    parseWeightWindows, meshDims3, extractSlice, extractProfile, extractSpectrum
} from '../weightWindowsParser';
import { fixture, assertClose } from './fixtures';

test('parses weight_windows.h5', async () => {
    const data = await parseWeightWindows(fixture('weight_windows.h5'));
    assert.equal(data.filetype, 'weight_windows');
    assert.equal(data.sets.length, 2);
    assert.equal(data.meshes.length, 2);

    const [set1, set2] = data.sets;
    assert.equal(set1.particleType, 'neutron');
    assert.equal(set1.nEnergyGroups, 2);
    assert.equal(set1.nElements, 12);
    assert.equal(set1.nUnset, 1);
    assert.equal(set1.maxSplit, 10);
    assertClose(set1.lowerStats.min, 0.01);
    assertClose(set1.ratioStats.max, 5);
    const mesh1 = data.meshes.find(m => m.id === set1.meshId);
    assert.deepEqual(meshDims3(mesh1, set1.nElements), [3, 2, 2]);

    const mesh2 = data.meshes.find(m => m.id === set2.meshId)!;
    assert.equal(set2.particleType, 'photon');
    assert.deepEqual(mesh2.axisNames, ['r', 'φ', 'z']);
    assert.deepEqual(meshDims3(mesh2, set2.nElements), [2, 1, 2]);
    assert.deepEqual(meshDims3(undefined, 7), [7, 1, 1]);
});

test('slices, profiles and spectra index the mesh correctly', async () => {
    const data = await parseWeightWindows(fixture('weight_windows.h5'));
    const set = data.sets[0];
    const dims: [number, number, number] = [3, 2, 2];
    // lower[e, m] = (e + 1) * (m + 1) / 100 with m = i + 3 * (j + 2 * k)
    const lower = (e: number, i: number, j: number, k: number) => (e + 1) * (i + 3 * (j + 2 * k) + 1) / 100;

    const xy = extractSlice(set, dims, 0, 'lower', 'xy', 1);
    assert.equal(xy.nA, 3);
    assert.equal(xy.nB, 2);
    assertClose(xy.values[1][2], lower(0, 2, 1, 1));

    const xz = extractSlice(set, dims, 1, 'upper', 'xz', 0);
    assert.equal(xz.nB, 2);
    assertClose(xz.values[1][1], 5 * lower(1, 1, 0, 1));

    // Element 5 (i=2, j=1, k=0) is unset in group 1.
    const unset = extractSlice(set, dims, 1, 'ratio', 'xy', 0);
    assert.ok(Number.isNaN(unset.values[1][2]));
    assertClose(unset.values[0][0], 5);

    const profile = extractProfile(set, dims, 0, 2, [1, 1, 0]);
    assert.equal(profile.lower.length, 2);
    assertClose(profile.lower[1], lower(0, 1, 1, 1));
    assertClose(profile.upper[0], 5 * lower(0, 1, 1, 0));

    const spectrum = extractSpectrum(set, 5);
    assertClose(spectrum.lower[0], 0.06);
    assert.ok(Number.isNaN(spectrum.lower[1]));
    assert.ok(Number.isNaN(spectrum.upper[1]));
});
