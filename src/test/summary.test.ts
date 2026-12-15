import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { SummaryParser, regionSurfaceIds, SummarySurface } from '../summaryParser';
import { nearestSurfaces, evaluateSurface } from '../surfaceDistance';
import { fixture, assertClose } from './fixtures';

test('parses summary.h5', async () => {
    const data = await new SummaryParser().parseFile(fixture('summary.h5'));
    assert.equal(data.info.filetype, 'summary');
    assert.equal(data.cells.length, 4);
    assert.equal(data.surfaces.length, 4);
    assert.deepEqual(data.universes.map(u => u.id), [1, 2]);
    assert.deepEqual(data.rootUniverses, [1]);

    const [fuel, moderator, latticeCell, water] = data.cells;
    assert.equal(fuel.fillType, 'material');
    assert.deepEqual(fuel.materials, [1]);
    assert.deepEqual(fuel.regionSurfaces, [1]);
    assert.equal(moderator.fillType, 'universe');
    assert.equal(moderator.fillUniverse, 2);
    assert.equal(latticeCell.fillType, 'lattice');
    assert.equal(latticeCell.lattice, 5);
    assert.deepEqual(latticeCell.regionSurfaces, [2, 3, 4]);
    assert.deepEqual(water.materials, [2, -1, 2]);
    assert.deepEqual(water.temperature, [300, 300, 600]);

    const sphere = data.surfaces.find(s => s.id === 2)!;
    assert.equal(sphere.type, 'sphere');
    assert.equal(sphere.boundaryType, 'vacuum');
    assert.deepEqual(sphere.coefficientNames, ['x0', 'y0', 'z0', 'r']);

    const lattice = data.lattices[0];
    assert.equal(lattice.id, 5);
    assert.equal(lattice.outer, 2);
    assert.deepEqual(lattice.universesShape, [1, 2, 2]);
    assert.deepEqual(lattice.universes, [2, 2, 2, 2]);

    const uo2 = data.materials.find(m => m.id === 1)!;
    assert.equal(uo2.name, 'UO2');
    assert.equal(uo2.depletable, true);
    assertClose(uo2.volume!, 3.14159);
    assert.deepEqual(uo2.nuclides.map(n => n.name), ['U235', 'U238', 'O16']);
    const water2 = data.materials.find(m => m.id === 2)!;
    assert.deepEqual(water2.sabNames, ['c_H_in_H2O']);

    assert.equal(data.nuclides.length, 4);
    assertClose(data.nuclides.find(n => n.name === 'H1')!.awr!, 0.999167);
    assert.deepEqual(data.tallies, [{ id: 1, name: 'flux' }]);
});

test('extracts surface ids from region expressions', () => {
    assert.deepEqual(regionSurfaceIds('-2 (3 | ~4) +10 -3'), [2, 3, 4, 10]);
    assert.deepEqual(regionSurfaceIds(''), []);
    assert.deepEqual(regionSurfaceIds(undefined), []);
});

function surface(id: number, type: string, coefficients: number[]): SummarySurface {
    return { id, type, coefficients, coefficientNames: [] };
}

test('computes distances to surfaces', () => {
    const surfaces = [
        surface(1, 'z-cylinder', [0, 0, 1]),
        surface(2, 'sphere', [0, 0, 0, 10]),
        surface(3, 'z-plane', [5]),
        surface(4, 'x-plane', [-5])
    ];
    const nearest = nearestSurfaces(surfaces, [9.5, 0, 0], 4);
    assert.deepEqual(nearest.map(d => d.surfaceId), [2, 3, 1, 4]);
    assertClose(nearest[0].distance, 0.5);
    assert.equal(nearest[0].sense, '-');
    assertClose(nearest[2].distance, 8.5);
    assert.equal(nearest[2].sense, '+');
    assertClose(evaluateSurface(surfaces[3], [0, 0, 0]), 5);
});
