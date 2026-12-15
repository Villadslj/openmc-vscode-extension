import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { detectFileKind, kindFromFiletype, kindFromRootKeys } from '../fileTypes';
import { fixture } from './fixtures';

test('detects every fixture file kind', async () => {
    const expected: Array<[string[], string]> = [
        [['statepoint.10.h5'], 'statepoint'],
        [['depletion_results.h5'], 'depletion'],
        [['summary.h5'], 'summary'],
        [['lost', 'particle_10_42.h5'], 'particleRestart'],
        [['source.h5'], 'source'],
        [['surface_source.h5'], 'source'],
        [['legacy_source.h5'], 'source'],
        [['weight_windows.h5'], 'weightWindows'],
        [['particles_v3.mcpl'], 'mcpl'],
        [['particles_v3.mcpl.gz'], 'mcpl'],
        [['particles_v2.mcpl'], 'mcpl']
    ];
    for (const [parts, kind] of expected) {
        const detected = await detectFileKind(fixture(...parts));
        assert.equal(detected.kind, kind, parts.join('/'));
    }
});

test('maps filetype attributes and root keys', () => {
    assert.equal(kindFromFiletype('depletion results'), 'depletion');
    assert.equal(kindFromFiletype('particle restart'), 'particleRestart');
    assert.equal(kindFromFiletype('weight_windows'), 'weightWindows');
    assert.equal(kindFromFiletype('something else'), 'unknown');
    assert.equal(kindFromRootKeys(['source_bank']), 'source');
});
