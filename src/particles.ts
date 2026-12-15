/** Particle-type helpers shared by the source, MCPL and particle-restart parsers. */

const PDG_NAMES: Record<number, string> = {
    2112: 'neutron',
    22: 'photon',
    11: 'electron',
    [-11]: 'positron',
    2212: 'proton',
    1000010020: 'deuteron',
    1000010030: 'triton',
    1000020030: 'helium-3',
    1000020040: 'alpha',
    [-2112]: 'antineutron',
    [-2212]: 'antiproton',
    13: 'muon',
    [-13]: 'antimuon',
    211: 'pion+',
    [-211]: 'pion-',
    111: 'pion0',
    12: 'electron neutrino',
    [-12]: 'electron antineutrino'
};

/** Particle codes used by OpenMC before PDG numbers were adopted. */
const LEGACY_NAMES: Record<number, string> = {
    0: 'neutron',
    1: 'photon',
    2: 'electron',
    3: 'positron'
};

const LEGACY_TO_PDG: Record<number, number> = {
    0: 2112,
    1: 22,
    2: 11,
    3: -11
};

const ELEMENT_SYMBOLS = [
    '', 'H', 'He', 'Li', 'Be', 'B', 'C', 'N', 'O', 'F', 'Ne', 'Na', 'Mg', 'Al', 'Si', 'P', 'S', 'Cl', 'Ar',
    'K', 'Ca', 'Sc', 'Ti', 'V', 'Cr', 'Mn', 'Fe', 'Co', 'Ni', 'Cu', 'Zn', 'Ga', 'Ge', 'As', 'Se', 'Br', 'Kr',
    'Rb', 'Sr', 'Y', 'Zr', 'Nb', 'Mo', 'Tc', 'Ru', 'Rh', 'Pd', 'Ag', 'Cd', 'In', 'Sn', 'Sb', 'Te', 'I', 'Xe',
    'Cs', 'Ba', 'La', 'Ce', 'Pr', 'Nd', 'Pm', 'Sm', 'Eu', 'Gd', 'Tb', 'Dy', 'Ho', 'Er', 'Tm', 'Yb', 'Lu',
    'Hf', 'Ta', 'W', 'Re', 'Os', 'Ir', 'Pt', 'Au', 'Hg', 'Tl', 'Pb', 'Bi', 'Po', 'At', 'Rn', 'Fr', 'Ra',
    'Ac', 'Th', 'Pa', 'U', 'Np', 'Pu', 'Am', 'Cm', 'Bk', 'Cf', 'Es', 'Fm', 'Md', 'No', 'Lr', 'Rf', 'Db',
    'Sg', 'Bh', 'Hs', 'Mt', 'Ds', 'Rg', 'Cn', 'Nh', 'Fl', 'Mc', 'Lv', 'Ts', 'Og'
];

/** Converts a legacy OpenMC particle code (0-3) to its PDG number. */
export function legacyToPdg(code: number): number {
    return LEGACY_TO_PDG[code] ?? code;
}

/** Human readable name for a PDG particle code, including nuclei (100ZZZAAAI). */
export function pdgName(code: number): string {
    if (PDG_NAMES[code] !== undefined) {
        return PDG_NAMES[code];
    }
    if (code > 1000000000 && code < 1100000000) {
        const iso = code % 10;
        const a = Math.floor(code / 10) % 1000;
        const z = Math.floor(code / 10000) % 1000;
        const symbol = ELEMENT_SYMBOLS[z] ?? `Z${z}`;
        return `${symbol}${a}${iso > 0 ? `_m${iso}` : ''}`;
    }
    return `PDG ${code}`;
}

/**
 * Name for a particle code as stored in an OpenMC file. `legacy` selects the
 * pre-PDG numbering used by older file format versions.
 */
export function particleName(code: number, legacy: boolean): string {
    if (legacy) {
        return LEGACY_NAMES[code] ?? `type ${code}`;
    }
    return pdgName(code);
}
