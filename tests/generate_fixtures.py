#!/usr/bin/env python3
"""Generates the small test fixtures in tests/fixtures/.

The HDF5 files follow the layouts written by OpenMC (summary, particle
restart, source / surface source, weight windows, statepoint and depletion
results) and the MCPL files follow mcpl.c (formats 2 and 3). Only h5py and
numpy are required:

    python3 tests/generate_fixtures.py
"""
import gzip
import math
import os
import shutil
import struct

import h5py
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'fixtures')


def path(*parts):
    return os.path.join(OUT, *parts)


def string(group, name, value):
    group.create_dataset(name, data=np.bytes_(value))


# ---------------------------------------------------------------------------
# summary.h5
# ---------------------------------------------------------------------------
def write_summary(filename):
    with h5py.File(filename, 'w') as f:
        f.attrs['filetype'] = np.bytes_('summary')
        f.attrs['version'] = np.array([6, 1], dtype=np.int32)
        f.attrs['openmc_version'] = np.array([0, 15, 3], dtype=np.int32)
        f.attrs['git_sha1'] = np.bytes_('0123456789abcdef')
        f.attrs['date_and_time'] = np.bytes_('2025-01-01 12:00:00')

        geom = f.create_group('geometry')
        geom.attrs['n_cells'] = 4
        geom.attrs['n_surfaces'] = 4
        geom.attrs['n_universes'] = 2
        geom.attrs['n_lattices'] = 1

        surfaces = geom.create_group('surfaces')
        surface_specs = [
            (1, 'fuel outer', 'z-cylinder', [0.0, 0.0, 1.0], 'transmission'),
            (2, 'boundary', 'sphere', [0.0, 0.0, 0.0, 10.0], 'vacuum'),
            (3, '', 'z-plane', [5.0], 'reflective'),
            (4, 'left', 'x-plane', [-5.0], 'reflective'),
        ]
        for sid, name, stype, coeffs, bc in surface_specs:
            g = surfaces.create_group(f'surface {sid}')
            g.attrs['id'] = sid
            string(g, 'name', name)
            string(g, 'type', stype)
            string(g, 'geom_type', 'csg')
            g.create_dataset('coefficients', data=np.array(coeffs, dtype=float))
            string(g, 'boundary_type', bc)

        cells = geom.create_group('cells')

        def cell(cid, name, universe, fill_type, region):
            g = cells.create_group(f'cell {cid}')
            string(g, 'name', name)
            g.create_dataset('universe', data=np.int32(universe))
            string(g, 'fill_type', fill_type)
            string(g, 'geom_type', 'csg')
            if region:
                string(g, 'region', region)
            return g

        g = cell(1, 'fuel', 1, 'material', '-1')
        g.create_dataset('material', data=np.int32(1))
        g.create_dataset('temperature', data=np.array([900.0]))
        g.create_dataset('density_mult', data=np.array([1.0]))

        g = cell(2, 'moderator', 1, 'universe', '1 -2 -3 4')
        g.create_dataset('fill', data=np.int32(2))
        g.create_dataset('translation', data=np.array([1.0, 0.0, 0.0]))

        g = cell(3, 'lattice cell', 1, 'lattice', '-2 (3 | ~4)')
        g.create_dataset('lattice', data=np.int32(5))

        g = cell(4, 'water', 2, 'material', '')
        g.create_dataset('material', data=np.array([2, -1, 2], dtype=np.int32))
        g.create_dataset('temperature', data=np.array([300.0, 300.0, 600.0]))
        g.create_dataset('density_mult', data=np.array([1.0, 1.0, 0.5]))

        universes = geom.create_group('universes')
        for uid, cell_ids in [(1, [1, 2, 3]), (2, [4])]:
            g = universes.create_group(f'universe {uid}')
            g.create_dataset('cells', data=np.array(cell_ids, dtype=np.int32))
            string(g, 'geom_type', 'csg')

        lattices = geom.create_group('lattices')
        g = lattices.create_group('lattice 5')
        string(g, 'name', 'pin lattice')
        string(g, 'type', 'rectangular')
        g.create_dataset('pitch', data=np.array([1.26, 1.26]))
        g.create_dataset('outer', data=np.int32(2))
        g.create_dataset('dimension', data=np.array([2, 2], dtype=np.int32))
        g.create_dataset('lower_left', data=np.array([-1.26, -1.26]))
        # [nz, ny, nx]
        g.create_dataset('universes', data=np.array([[[2, 2], [2, 2]]], dtype=np.int32))

        mats = f.create_group('materials')
        mats.create_dataset('n_materials', data=np.int32(2))
        g = mats.create_group('material 1')
        g.attrs['depletable'] = np.int32(1)
        g.attrs['volume'] = 3.14159
        g.attrs['temperature'] = 900.0
        string(g, 'name', 'UO2')
        g.create_dataset('atom_density', data=0.0688)
        g.create_dataset('nuclides', data=np.array([b'U235', b'U238', b'O16']))
        g.create_dataset('nuclide_densities', data=np.array([7.0e-4, 2.2e-2, 4.6e-2]))

        g = mats.create_group('material 2')
        g.attrs['depletable'] = np.int32(0)
        string(g, 'name', 'water')
        g.create_dataset('atom_density', data=0.1)
        g.create_dataset('nuclides', data=np.array([b'H1', b'O16']))
        g.create_dataset('nuclide_densities', data=np.array([0.0667, 0.0333]))
        g.create_dataset('sab_names', data=np.array([b'c_H_in_H2O']))

        nuc = f.create_group('nuclides')
        nuc.attrs['n_nuclides'] = 4
        nuc.create_dataset('names', data=np.array([b'U235', b'U238', b'O16', b'H1']))
        nuc.create_dataset('awrs', data=np.array([233.0248, 236.0058, 15.8575, 0.999167]))

        tallies = f.create_group('tallies')
        g = tallies.create_group('tally 1')
        string(g, 'name', 'flux')


# ---------------------------------------------------------------------------
# particle restart files
# ---------------------------------------------------------------------------
def write_particle_restart(filename, version, ptype, batch, pid, xyz, uvw, energy):
    with h5py.File(filename, 'w') as f:
        f.attrs['filetype'] = np.bytes_('particle restart')
        f.attrs['version'] = np.array(version, dtype=np.int32)
        f.attrs['openmc_version'] = np.array([0, 15, 3], dtype=np.int32)
        f.create_dataset('current_batch', data=np.int32(batch))
        f.create_dataset('generations_per_batch', data=np.int32(1))
        f.create_dataset('current_generation', data=np.int32(1))
        f.create_dataset('n_particles', data=np.int64(1000))
        string(f, 'run_mode', 'fixed source')
        f.create_dataset('id', data=np.int64(pid))
        f.create_dataset('type', data=np.int32(ptype))
        f.create_dataset('weight', data=1.0)
        f.create_dataset('energy', data=energy)
        f.create_dataset('xyz', data=np.array(xyz, dtype=float))
        f.create_dataset('uvw', data=np.array(uvw, dtype=float))
        f.create_dataset('time', data=0.0)


# ---------------------------------------------------------------------------
# source files
# ---------------------------------------------------------------------------
POS = np.dtype([('x', '<f8'), ('y', '<f8'), ('z', '<f8')])
BANK_DTYPE = np.dtype([
    ('r', POS), ('u', POS), ('E', '<f8'), ('time', '<f8'), ('wgt', '<f8'),
    ('delayed_group', '<i4'), ('surf_id', '<i4'), ('particle', '<i4'),
])
LEGACY_BANK_DTYPE = np.dtype([
    ('r', POS), ('u', POS), ('E', '<f8'), ('wgt', '<f8'),
    ('delayed_group', '<i4'), ('particle', '<i4'),
])


def write_source(filename, n, surface=False):
    bank = np.zeros(n, dtype=BANK_DTYPE)
    for i in range(n):
        phi = 2 * math.pi * i / n
        bank[i]['r'] = (math.cos(phi) * 5.0, math.sin(phi) * 5.0, float(i % 10) - 5.0)
        mu = -1.0 + 2.0 * (i + 0.5) / n
        s = math.sqrt(1 - mu * mu)
        bank[i]['u'] = (s * math.cos(phi), s * math.sin(phi), mu)
        bank[i]['E'] = 10.0 ** (-2 + 9.0 * i / max(1, n - 1))
        bank[i]['time'] = 1e-9 * i
        bank[i]['wgt'] = 0.5 if i % 2 else 1.0
        bank[i]['delayed_group'] = 0
        bank[i]['surf_id'] = (1 if i % 3 else 2) if surface else 0
        bank[i]['particle'] = 22 if i % 4 == 0 else 2112
    with h5py.File(filename, 'w') as f:
        f.attrs['filetype'] = np.bytes_('source')
        f.attrs['version'] = np.array([18, 2], dtype=np.int32)
        f.create_dataset('source_bank', data=bank)


def write_legacy_source(filename):
    bank = np.zeros(4, dtype=LEGACY_BANK_DTYPE)
    for i in range(4):
        bank[i]['r'] = (float(i), 0.0, 0.0)
        bank[i]['u'] = (0.0, 0.0, 1.0)
        bank[i]['E'] = 1.0e6
        bank[i]['wgt'] = 1.0
        bank[i]['particle'] = i % 2  # legacy codes: 0 = neutron, 1 = photon
    with h5py.File(filename, 'w') as f:
        f.attrs['filetype'] = np.bytes_('source')
        f.attrs['version'] = np.array([17, 0], dtype=np.int32)
        f.create_dataset('source_bank', data=bank)


# ---------------------------------------------------------------------------
# weight windows
# ---------------------------------------------------------------------------
def write_weight_windows(filename):
    with h5py.File(filename, 'w') as f:
        f.attrs['filetype'] = np.bytes_('weight_windows')
        f.attrs['version'] = np.array([1, 0], dtype=np.int32)
        meshes = f.create_group('meshes')
        m = meshes.create_group('mesh 1')
        m.attrs['id'] = np.int32(1)
        string(m, 'type', 'regular')
        string(m, 'name', 'ww mesh')
        m.create_dataset('dimension', data=np.array([3, 2, 2], dtype=np.int32))
        m.create_dataset('lower_left', data=np.array([0.0, 0.0, 0.0]))
        m.create_dataset('upper_right', data=np.array([3.0, 4.0, 2.0]))
        m.create_dataset('width', data=np.array([1.0, 2.0, 1.0]))

        m = meshes.create_group('mesh 2')
        m.attrs['id'] = np.int32(2)
        string(m, 'type', 'cylindrical')
        m.create_dataset('r_grid', data=np.array([0.0, 1.0, 2.0]))
        m.create_dataset('phi_grid', data=np.array([0.0, 2 * math.pi]))
        m.create_dataset('z_grid', data=np.array([0.0, 5.0, 10.0]))
        m.create_dataset('origin', data=np.array([0.0, 0.0, 0.0]))
        meshes.attrs['n_meshes'] = np.int32(2)
        meshes.attrs['ids'] = np.array([1, 2], dtype=np.int32)

        wws = f.create_group('weight_windows')
        # Set 1: regular mesh (3 x 2 x 2 = 12 elements), 2 energy groups.
        # lower[e, m] = (e + 1) * (m + 1) / 100, element m = i + 3 * (j + 2 * k)
        lower = np.array([[(e + 1) * (m + 1) / 100.0 for m in range(12)] for e in range(2)])
        lower[1, 5] = -1.0  # unset window
        upper = np.where(lower > 0, lower * 5.0, -1.0)
        g = wws.create_group('weight_windows_1')
        g.create_dataset('mesh', data=np.int32(1))
        string(g, 'particle_type', 'neutron')
        g.create_dataset('energy_bounds', data=np.array([0.0, 1.0, 2.0e7]))
        g.create_dataset('lower_ww_bounds', data=lower)
        g.create_dataset('upper_ww_bounds', data=upper)
        g.create_dataset('survival_ratio', data=3.0)
        g.create_dataset('max_lower_bound_ratio', data=1.0)
        g.create_dataset('max_split', data=np.int32(10))
        g.create_dataset('weight_cutoff', data=1e-38)

        # Set 2: cylindrical mesh (2 x 1 x 2 = 4 elements), 1 group.
        g = wws.create_group('weight_windows_2')
        g.create_dataset('mesh', data=np.int32(2))
        string(g, 'particle_type', 'photon')
        g.create_dataset('energy_bounds', data=np.array([0.0, 1.0e8]))
        g.create_dataset('lower_ww_bounds', data=np.array([[0.1, 0.2, 0.3, 0.4]]))
        g.create_dataset('upper_ww_bounds', data=np.array([[0.5, 1.0, 1.5, 2.0]]))
        g.create_dataset('survival_ratio', data=3.0)
        g.create_dataset('max_lower_bound_ratio', data=1.0)
        g.create_dataset('max_split', data=np.int32(5))
        g.create_dataset('weight_cutoff', data=1e-38)
        wws.attrs['n_weight_windows'] = np.int32(2)
        wws.attrs['ids'] = np.array([1, 2], dtype=np.int32)


# ---------------------------------------------------------------------------
# minimal statepoint / depletion files (file type detection only)
# ---------------------------------------------------------------------------
def write_statepoint(filename):
    with h5py.File(filename, 'w') as f:
        f.attrs['filetype'] = np.bytes_('statepoint')
        f.attrs['version'] = np.array([18, 2], dtype=np.int32)
        f.create_dataset('n_batches', data=np.int32(10))
        f.create_group('tallies')


def write_depletion(filename):
    with h5py.File(filename, 'w') as f:
        f.attrs['filetype'] = np.bytes_('depletion results')
        f.attrs['version'] = np.array([1, 2], dtype=np.int32)
        f.create_dataset('number', data=np.zeros((1, 1, 1, 1)))
        f.create_group('nuclides')
        f.create_group('materials')


# ---------------------------------------------------------------------------
# MCPL (written following mcpl.c; only little-endian)
# ---------------------------------------------------------------------------
MCPL_PARTICLES = [
    # (pdg, x, y, z, ux, uy, uz, ekin [MeV], time [ms], weight, userflags)
    (2112, 1.0, 2.0, 3.0, 0.0, 0.0, 1.0, 2.0, 0.5, 1.0, 0x1),
    (22, -1.0, 0.5, 0.0, 0.6, 0.8, 0.0, 0.1, 0.0, 0.25, 0x2),
    (2112, 0.0, 0.0, -4.0, -0.8, 0.0, -0.6, 1e-8, 1.0, 2.0, 0x3),
    (11, 3.0, -3.0, 1.0, 0.36, -0.48, 0.8, 5.0, 2.0, 1.5, 0x0),
]


def pack_adaptproj(ux, uy, uz):
    """Adaptive projection packing (MCPL >= 3)."""
    ax, ay = abs(ux), abs(uy)
    if abs(uz) < max(ax, ay):
        invz = 1.0 / uz if uz != 0 else math.inf
        out = (invz, uy, ux) if ax >= ay else (ux, invz, uy)
    else:
        out = (ux, uy, uz)
    return out[0], out[1], math.copysign(1.0, out[2])


def pack_octahedral(ux, uy, uz):
    """Octahedral packing (MCPL 2)."""
    n = abs(ux) + abs(uy) + abs(uz)
    px, py = ux / n, uy / n
    if uz < 0:
        px, py = ((1 - abs(py)) * (1 if px >= 0 else -1), (1 - abs(px)) * (1 if py >= 0 else -1))
    return px, py


def mcpl_bytes(version, single_precision, universal_pdg=0, universal_weight=None, userflags=False,
               comments=(), blobs=(), particles=MCPL_PARTICLES, declared=None):
    fp = 'f' if single_precision else 'd'
    fps = 4 if single_precision else 8
    size = 7 * fps + (0 if universal_pdg else 4) + (0 if universal_weight is not None else fps) + (4 if userflags else 0)
    out = bytearray(b'MCPL' + f'{version:03d}'.encode() + b'L')
    out += struct.pack('<Q', len(particles) if declared is None else declared)
    out += struct.pack('<8I', len(comments), len(blobs), 1 if userflags else 0, 0,
                       1 if single_precision else 0, universal_pdg & 0xFFFFFFFF, size,
                       1 if universal_weight is not None else 0)
    if universal_weight is not None:
        out += struct.pack('<d', universal_weight)

    def wstr(s):
        b = s.encode() if isinstance(s, str) else s
        return struct.pack('<I', len(b)) + b

    out += wstr('generate_fixtures.py')
    for c in comments:
        out += wstr(c)
    for key, _ in blobs:
        out += wstr(key)
    for _, data in blobs:
        out += wstr(data)
    for pdg, x, y, z, ux, uy, uz, ekin, t, w, flags in particles:
        if version >= 3:
            a, b, sign = pack_adaptproj(ux, uy, uz)
            packed = (a, b, math.copysign(ekin, sign))
        else:
            assert uz != 0, 'MCPL 2 fixtures must avoid uz == 0'
            a, b = pack_octahedral(ux, uy, uz)
            packed = (a, b, ekin)
        out += struct.pack('<' + fp * 3, x, y, z)
        out += struct.pack('<' + fp * 3, *packed)
        out += struct.pack('<' + fp, t)
        if universal_weight is None:
            out += struct.pack('<' + fp, w)
        if not universal_pdg:
            out += struct.pack('<i', pdg)
        if userflags:
            out += struct.pack('<I', flags)
    return bytes(out)


def main():
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    os.makedirs(path('lost'))

    write_summary(path('summary.h5'))
    write_summary(path('lost', 'summary.h5'))
    # Version 2.1 uses PDG codes; 2.0 uses legacy OpenMC codes (1 = photon).
    write_particle_restart(path('lost', 'particle_10_42.h5'), [2, 1], 2112, 10, 42,
                           [9.5, 0.0, 0.0], [1.0, 0.0, 0.0], 2.0e6)
    write_particle_restart(path('lost', 'particle_3_7.h5'), [2, 0], 1, 3, 7,
                           [0.0, 0.0, 4.9], [0.0, 0.0, 1.0], 1.0e5)

    write_source(path('source.h5'), 200)
    write_source(path('surface_source.h5'), 30, surface=True)
    write_legacy_source(path('legacy_source.h5'))
    write_weight_windows(path('weight_windows.h5'))
    write_statepoint(path('statepoint.10.h5'))
    write_depletion(path('depletion_results.h5'))

    v3 = mcpl_bytes(3, False, userflags=True, comments=['test file', 'stat:sum:ekin:   1.0'],
                    blobs=[('meta', b'\x00\x01\x02')])
    with open(path('particles_v3.mcpl'), 'wb') as f:
        f.write(v3)
    with gzip.open(path('particles_v3.mcpl.gz'), 'wb') as f:
        f.write(v3)
    # Same particles with a 0 particle count in the header (file not closed properly).
    with open(path('particles_unclosed.mcpl'), 'wb') as f:
        f.write(mcpl_bytes(3, False, userflags=True, declared=0))
    v2_particles = [p for p in MCPL_PARTICLES if p[6] != 0]
    with open(path('particles_v2.mcpl'), 'wb') as f:
        f.write(mcpl_bytes(2, True, universal_pdg=2112, universal_weight=0.75, particles=v2_particles))


if __name__ == '__main__':
    main()
