import { SummarySurface } from './summaryParser';

export type Vec3 = [number, number, number];

export interface SurfaceDistance {
    surfaceId: number;
    /** Distance from the point to the surface (cm). */
    distance: number;
    /** True when the distance is a first-order estimate rather than exact. */
    approximate: boolean;
    /** Side of the surface the point lies on ("+" or "-"), following OpenMC's sense convention. */
    sense: '+' | '-';
}

// Axis permutations: [axial, first transverse, second transverse]
const AXES: Record<string, [number, number, number]> = {
    x: [0, 1, 2],
    y: [1, 0, 2],
    z: [2, 0, 1]
};

/** Evaluates OpenMC's implicit surface function f(r); f < 0 is the "-" side. */
export function evaluateSurface(surface: SummarySurface, p: Vec3): number {
    const c = surface.coefficients;
    const [x, y, z] = p;
    const type = surface.type;
    switch (type) {
        case 'x-plane': return x - c[0];
        case 'y-plane': return y - c[0];
        case 'z-plane': return z - c[0];
        case 'plane': return c[0] * x + c[1] * y + c[2] * z - c[3];
        case 'x-cylinder': return (y - c[0]) ** 2 + (z - c[1]) ** 2 - c[2] ** 2;
        case 'y-cylinder': return (x - c[0]) ** 2 + (z - c[1]) ** 2 - c[2] ** 2;
        case 'z-cylinder': return (x - c[0]) ** 2 + (y - c[1]) ** 2 - c[2] ** 2;
        case 'sphere': return (x - c[0]) ** 2 + (y - c[1]) ** 2 + (z - c[2]) ** 2 - c[3] ** 2;
        case 'x-cone':
        case 'y-cone':
        case 'z-cone': {
            const [a, t1, t2] = AXES[type[0]];
            const d = [x - c[0], y - c[1], z - c[2]];
            return d[t1] ** 2 + d[t2] ** 2 - c[3] * d[a] ** 2;
        }
        case 'quadric': {
            const [A, B, C, D, E, F, G, H, J, K] = c;
            return x * (A * x + D * y + G) + y * (B * y + E * z + H) + z * (C * z + F * x + J) + K;
        }
        case 'x-torus':
        case 'y-torus':
        case 'z-torus': {
            const [a, t1, t2] = AXES[type[0]];
            const d = [x - c[0], y - c[1], z - c[2]];
            const [, , , A, B, C] = c;
            const rho = Math.sqrt(d[t1] ** 2 + d[t2] ** 2);
            return d[a] ** 2 / (B * B) + (rho - A) ** 2 / (C * C) - 1;
        }
        default:
            return NaN;
    }
}

function numericGradientNorm(surface: SummarySurface, p: Vec3): number {
    const h = Math.max(1e-6, 1e-6 * Math.max(Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2])));
    let sum = 0;
    for (let i = 0; i < 3; i++) {
        const plus: Vec3 = [p[0], p[1], p[2]];
        const minus: Vec3 = [p[0], p[1], p[2]];
        plus[i] += h;
        minus[i] -= h;
        const g = (evaluateSurface(surface, plus) - evaluateSurface(surface, minus)) / (2 * h);
        sum += g * g;
    }
    return Math.sqrt(sum);
}

/** Distance from (t, rho) with rho >= 0 to the double cone rho = k|t| (exact). */
function coneDistance(t: number, rho: number, k: number): number {
    const norm = Math.sqrt(1 + k * k);
    let best = Infinity;
    for (const sign of [1, -1]) {
        const dt = sign / norm;
        const dr = k / norm;
        const proj = t * dt + rho * dr;
        const dist = proj <= 0
            ? Math.sqrt(t * t + rho * rho)
            : Math.sqrt((t - proj * dt) ** 2 + (rho - proj * dr) ** 2);
        best = Math.min(best, dist);
    }
    return best;
}

/** Computes the distance from a point to a surface (exact where a closed form is available). */
export function surfaceDistance(surface: SummarySurface, p: Vec3): SurfaceDistance | undefined {
    const c = surface.coefficients;
    const f = evaluateSurface(surface, p);
    if (!isFinite(f)) {
        return undefined;
    }
    const sense: '+' | '-' = f < 0 ? '-' : '+';
    const [x, y, z] = p;
    const type = surface.type;
    let distance: number | undefined;
    let approximate = false;

    switch (type) {
        case 'x-plane':
        case 'y-plane':
        case 'z-plane':
            distance = Math.abs(f);
            break;
        case 'plane': {
            const n = Math.sqrt(c[0] ** 2 + c[1] ** 2 + c[2] ** 2);
            distance = n > 0 ? Math.abs(f) / n : undefined;
            break;
        }
        case 'x-cylinder':
            distance = Math.abs(Math.hypot(y - c[0], z - c[1]) - Math.abs(c[2]));
            break;
        case 'y-cylinder':
            distance = Math.abs(Math.hypot(x - c[0], z - c[1]) - Math.abs(c[2]));
            break;
        case 'z-cylinder':
            distance = Math.abs(Math.hypot(x - c[0], y - c[1]) - Math.abs(c[2]));
            break;
        case 'sphere':
            distance = Math.abs(Math.hypot(x - c[0], y - c[1], z - c[2]) - Math.abs(c[3]));
            break;
        case 'x-cone':
        case 'y-cone':
        case 'z-cone': {
            const [a, t1, t2] = AXES[type[0]];
            const d = [x - c[0], y - c[1], z - c[2]];
            const k = Math.sqrt(Math.max(0, c[3]));
            distance = coneDistance(d[a], Math.hypot(d[t1], d[t2]), k);
            break;
        }
        case 'x-torus':
        case 'y-torus':
        case 'z-torus': {
            const [a, t1, t2] = AXES[type[0]];
            const d = [x - c[0], y - c[1], z - c[2]];
            const [, , , A, B, C] = c;
            if (Math.abs(B - C) <= 1e-12 * Math.max(Math.abs(B), Math.abs(C), 1)) {
                // Circular cross section: distance to the tube is exact.
                const rho = Math.hypot(d[t1], d[t2]);
                distance = Math.abs(Math.hypot(d[a], rho - A) - Math.abs(B));
            }
            break;
        }
        default:
            break;
    }

    if (distance === undefined) {
        // First-order estimate |f| / |grad f|, accurate close to the surface.
        const g = numericGradientNorm(surface, p);
        if (!(g > 0) || !isFinite(g)) {
            return undefined;
        }
        distance = Math.abs(f) / g;
        approximate = true;
    }
    return { surfaceId: surface.id, distance, approximate, sense };
}

/** Returns the `count` surfaces closest to a point, nearest first. */
export function nearestSurfaces(surfaces: SummarySurface[], p: Vec3, count = 5): SurfaceDistance[] {
    const results: SurfaceDistance[] = [];
    for (const surface of surfaces) {
        if (surface.geomType && surface.geomType !== 'csg') {
            continue;
        }
        const d = surfaceDistance(surface, p);
        if (d && isFinite(d.distance)) {
            results.push(d);
        }
    }
    results.sort((a, b) => a.distance - b.distance);
    return results.slice(0, count);
}
