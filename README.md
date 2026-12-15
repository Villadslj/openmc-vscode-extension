# OpenMC VSCode Extension

A Visual Studio Code extension for inspecting OpenMC output files. It provides a user-friendly interface to view tallies, meshes and simulation results from statepoint files, and also inspects `summary.h5`, depletion results, lost-particle restart files, source files (`source.h5`, `surface_source.h5` and MCPL) and `weight_windows.h5`.

## Features

- **Statepoint File Viewer**: Open and inspect OpenMC statepoint files (`.h5`, `.hdf5`)
- **General Information Display**: View simulation parameters, batch information, and runtime data
- **Interactive Tally Inspection**: Click on tallies to view detailed information including:
  - Spectrum visualization with multiple chart types (line, bar, scatter)
  - Logarithmic and linear scale options for both axes
  - Error bars visualization (±σ)
  - Energy-dependent axis labels when energy filters are present
  - Detailed filter information (energy bins, cell IDs, mesh associations)
  - Results data table with mean, standard deviation, and relative error
- **2D Mesh Slice Histograms**: View mesh tallies as a 2D heatmap with:
  - Selectable coordinate plane (XY, XZ, YZ) and slice index along the remaining axis
  - Score, nuclide and energy/other filter bin selection
  - Optional normalization by mesh element volume
  - A user-defined scale factor (normalization constant)
  - Parent-nuclide selection by isotope name, including a combined view that sums all parents
  - Independent dose and time units, allowing combinations such as pSv/s, mSv/h or Sv/s
  - Zoom controls and mouse-wheel zoom for inspecting dense meshes
  - Linear or logarithmic colour scale with colour bar, plus hover tooltips showing coordinates, value, σ and relative error
  - Coordinate-aware 1D line profiles through 1D, 2D or 3D meshes
- **Mesh Visualization**: Examine mesh definitions including dimensions and spatial bounds
- **Summary Statistics**: View key simulation metrics like k-effective and entropy
- **Depletion Results Viewer**: Open and inspect OpenMC depletion results files (e.g. `depletion_results.h5`) to see:
  - Overview: format version, number of time steps, total depletion time, materials, nuclides and tracked reactions
  - Time step table with time (s and days), k-effective ± σ, source rate and depletion (wall-clock) time
  - k-effective evolution chart
  - Material composition at any time step (atoms, atom density in atom/b-cm, and atom fraction)
  - Nuclide search in both the composition table and the evolution chart — filter by element (`Pu`), mass number (`137`) or full name (`Cs137`), and combine several terms
  - Evolution chart that overlays multiple nuclides at once, with an optional logarithmic axis
  - Combined-material composition and evolution views that sum inventories across all materials or mesh voxels
  - Per-nuclide activity in Bq using half-lives from the depletion chain configured by `OPENMC_CHAIN_FILE`, with a bundled simplified ENDF/B-VIII.1 chain as a fallback
  - Sortable material-composition columns and a **Show all** action for inspecting the complete depletion nuclide inventory
  - Total activity for the selected depletion material or combined material inventory
- **Summary Viewer** (`summary.h5`):
  - General information (versions, creation date, root universe) and counts
  - Filterable, sortable tables of cells, surfaces, materials, universes, lattices, nuclides and tallies, each with CSV export
  - Cross-linked detail panels: jump from a cell to its surfaces, fill material/universe/lattice and parent universe, or see every cell that uses a surface, material or universe
  - Distributed cells show their number of instances and the distinct materials, temperature and density-multiplier ranges
  - Material composition chart (linear/log, PNG export) and nuclide table with atom densities and atom fractions
  - Lattice universe counts and per-axial-level universe grids
- **Lost Particle Viewer** (`particle_*.h5`):
  - Particle type, ID, batch/generation, run mode and the stored source state (position, direction, energy, weight, time)
  - The nearest surfaces to the particle with boundary conditions, when a `summary.h5` is present in the same folder
  - One-click copy of the `openmc --restart <file>` command
  - **Folder view** of every lost particle in a directory: counts by particle type, batch and nearest surface, a position scatter plot (XY/XZ/YZ, coloured by type, batch or surface), an energy histogram, and a filterable table that opens individual files
  - Note: OpenMC writes the particle's *source* state to the restart file so the history can be replayed; the location where it was lost is not stored
- **Source Viewer** (`source.h5`, `surface_source.h5` from `surf_source_write`, MCPL `.mcpl` / `.mcpl.gz`):
  - Statistics computed from every particle in the file (min/max/mean/σ and weighted mean of position, direction, energy, time and weight), streamed in chunks with a cancellable progress notification
  - Counts and weights by particle type, by surface ID (surface sources) and by delayed group
  - Histograms of energy, μ, time, weight and position, optionally weighted, per unit or per unit lethargy, with log axes and CSV/PNG export
  - Position and position–energy scatter plots of a random sample (up to 100 000 particles) coloured by particle type or surface
  - A table of the first 1000 particles with CSV export
  - MCPL format versions 2 and 3 (single or double precision, gzip-compressed, universal PDG code/weight, user flags, header comments and blobs); MCPL units are converted to OpenMC units (MeV → eV, ms → s)
  - Older source files that use OpenMC's legacy particle codes are detected from the file version
- **Weight Windows Viewer** (`weight_windows.h5`):
  - Every weight window set with its particle type, mesh (regular, rectilinear, cylindrical, spherical or unstructured), energy groups, survival ratio, max split and weight cutoff
  - Per-group statistics of the lower bounds and the number of unset windows
  - Heatmap of lower bounds, upper bounds or the upper/lower ratio for any energy group, plane and slice, with linear/log colour scale, zoom and CSV/PNG export; unset windows (bound ≤ 0) are shown in grey
  - Click a mesh element to plot the bounds along any mesh axis through it and across all energy groups
- **Content Detection**: every viewer reads the file's `filetype` attribute (or MCPL magic word) and shows the right view regardless of the file name
- **User-Friendly Interface**: Clean, VSCode-themed interface with organized sections

## Installation

### From VSIX
1. Download the `.vsix` file
2. Open VSCode
3. Go to Extensions view (Ctrl+Shift+X)
4. Click the "..." menu at the top
5. Select "Install from VSIX..."
6. Choose the downloaded `.vsix` file

### From Source
```bash
# Clone the repository
git clone https://github.com/Villadslj/openmc-vscode-extension.git
cd openmc-vscode-extension

# Install dependencies
npm install

# Compile the extension
npm run compile

# Package the extension (optional)
npm run package
```

## Usage

### Opening Any OpenMC File

- Run **OpenMC: Open File (auto-detect)** from the Command Palette, or right-click an `.h5`, `.mcpl` or `.mcpl.gz` file in the Explorer and choose **OpenMC: Open File (auto-detect)**. The file type is detected from its contents.
- Files with OpenMC's default names open in the matching viewer automatically:

| File | Viewer |
| --- | --- |
| `summary*.h5` | OpenMC Summary Viewer |
| `particle_*.h5` | OpenMC Lost Particle Viewer |
| `*source*.h5`, `*.mcpl`, `*.mcpl.gz` | OpenMC Source Viewer |
| `weight_windows*.h5` | OpenMC Weight Windows Viewer |
| `*depletion*.h5` | OpenMC Depletion Results Viewer |
| any other `.h5` | "Open With..." → OpenMC Viewer (auto-detect) |

- **OpenMC: Open Source File** opens a source file dialog filtered to `.h5`, `.mcpl` and `.mcpl.gz`.
- **OpenMC: Show Lost Particles in Folder** (Command Palette, or right-click a folder or a `particle_*.h5` file) summarises all lost particles in a directory. The lost-particle viewer also has a button for this.

### Opening Statepoint Files

There are two ways to open statepoint files:

1. **Command Palette Method**:
   - Press `Ctrl+Shift+P` (Windows/Linux) or `Cmd+Shift+P` (Mac)
   - Type "OpenMC: Open Statepoint File"
   - Select your `.h5` or `.hdf5` file

2. **File Explorer Method**:
   - Right-click on an `.h5` file in the VSCode file explorer
   - Select "Open With..."
   - Choose "OpenMC Viewer (auto-detect)"

### Opening Depletion Results Files

1. **Command Palette Method**:
   - Press `Ctrl+Shift+P` (Windows/Linux) or `Cmd+Shift+P` (Mac)
   - Type "OpenMC: Open Depletion Results File"
   - Select your `depletion_results.h5` file

2. **File Explorer Method**:
   - Files whose name contains `depletion` (e.g. `depletion_results.h5`) open in the depletion viewer directly
   - For other names, right-click the `.h5` file, select "Open With..." and choose "OpenMC Viewer (auto-detect)" — depletion files are detected from their contents and shown in the depletion viewer automatically

### Filtering Nuclides

Both the **Material Composition** table and the **Nuclide Evolution** chart have a search box:

| Query | Matches |
| --- | --- |
| `Pu` | every plutonium isotope (element symbol prefix) |
| `137` | every nuclide with mass number 137 (`Cs137`, `Ba137`, `Xe137`, …) |
| `Cs137` | that nuclide and its metastable states |
| `Am242_m1` | only that metastable state |
| `U235 Pu239 Cs137` | any of the listed nuclides (terms are separated by spaces or commas) |

In **Nuclide Evolution**, tick any number of nuclides to overlay them on the chart, use **Add matching** to add the current search results in one go, and remove a nuclide by clicking the `×` on its chip.

Both **Material Composition** and **Nuclide Evolution** include a **Combined (all materials)** option. It sums atom inventories across every material or activation-mesh voxel. Combined atom density uses the sum of all material volumes and is unavailable if any included volume is missing.

The **Activity (Bq)** column uses the depletion chain XML referenced by `OPENMC_CHAIN_FILE` when available. If the variable is missing, unreadable or does not match the result nuclides, the viewer falls back to a bundled simplified ENDF/B-VIII.1 chain containing 3,820 nuclides and their half-lives. The viewer reports when this fallback is active because the calculation's exact chain remains the authoritative source. Nuclides without a `half_life` attribute in the selected chain are treated as stable.

The material-composition table reads nuclides directly from the depletion result `/nuclides` index, including activation products that do not have neutron transport cross sections. Click any column header to sort ascending or descending. The default sort is activity descending when chain data is available, otherwise atoms descending. Use **Show all** to remove the display row limit.

The 1D mesh profile and 2D mesh heatmap can export their current numerical values as CSV or save the rendered plot as a PNG through the VS Code Save dialog.

### Viewing Information

Once a statepoint file is opened, you'll see:

- **General Information**: Simulation parameters, version, number of particles, batches, etc.
- **Tallies**: List of all tallies with their properties and results (click to see detailed view)
- **Meshes**: Details about mesh definitions used in the simulation
- **Summary Statistics**: Key results like k-effective value

### Tally Detail View

Click on any tally to open a detailed modal view with:

- **Basic Information**: Tally ID, name, estimator type, and number of score bins
- **Scores and Nuclides**: Lists of score types and nuclides being tracked
- **Filter Details**: Information about filters applied to the tally, including:
  - Energy filter bins (in eV)
  - Cell filter IDs
  - Mesh filter associations
- **Spectrum Visualization**: Interactive chart with controls for:
  - Chart type (line, bar, scatter)
  - Y-axis scale (logarithmic/linear)
  - X-axis scale (logarithmic/linear)
  - Error bars toggle
- **Mesh Slice (2D)**: Shown for tallies with a mesh filter (regular or rectilinear meshes with at least two axes of more than one element):
  - **Plane**: choose XY, XZ or YZ; only planes with more than one element on both axes are offered
  - **Slice**: choose the index along the remaining axis, labelled with its physical coordinate range
  - **Filter/nuclide/score selectors**: shown whenever the tally has more than one bin for them, so a single 2D field is displayed
  - **Normalize by volume**: divides each bin by its mesh element volume (cm³), area (cm²), or length (cm); enabled by default for recognized dose tallies
  - **Scale factor**: an arbitrary multiplier applied after normalization (invalid input falls back to 1); for dose-rate units this is interpreted as the source rate in particles/s
  - **Parent nuclide**: select an isotope by name or combine all parent-nuclide bins
  - **Dose and time units**: choose the dose magnitude (pSv, nSv, µSv, mSv or Sv) and time denominator (s, min, h or day) independently
  - **Zoom**: use the zoom buttons or mouse wheel over the heatmap; reset restores the full mesh
  - **Colour scale**: linear or logarithmic, with a colour bar and min/max readout; non-positive bins are greyed out on a logarithmic scale
  - Hover any cell for its indices, physical centre coordinates, value, standard deviation and relative error
- **Mesh Line Profile (1D)**:
  - Choose X, Y or Z as the profile axis and select an index/coordinate on each remaining mesh axis
  - Uses the same parent-nuclide combination, nuclide, score, volume normalization, scale factor, and dose/time unit controls as the 2D view
  - Works for 1D meshes as well as lines through 2D and 3D meshes
  - The accompanying results table shows mesh index, physical coordinate and bounds, mean, standard deviation, and relative error for the selected line instead of ambiguous flattened mesh-bin numbers
- **Results Data Table**: Non-mesh tallies retain the general bin table; mesh tallies use the coordinate-aware line-profile table

## Requirements

- Visual Studio Code 1.108.0 or higher
- Node.js 18 or higher (only needed to build from source)
- OpenMC output files in HDF5 format, or MCPL particle files

## Extension Settings

This extension does not add any VSCode settings at this time.

## Known Issues

- Large statepoint files may take some time to load
- Some advanced OpenMC features may not be fully displayed yet
- The summary viewer does not draw the geometry; use `openmc-plotter` or `openmc.Universe.plot` for that
- Nearest-surface distances for general quadrics and tori with elliptical cross sections are first-order estimates (marked ≈)

## Development

### Building
```bash
npm run compile
```

### Testing
```bash
npm test
```

The tests use Node's built-in test runner and the small fixture files in `tests/fixtures/`. To regenerate
the fixtures (requires `h5py` and `numpy`):

```bash
python3 tests/generate_fixtures.py
```

### Packaging
```bash
npm run package
```

### Running in Development
1. Open the project in VSCode
2. Run `npm install` if you have not already
3. Press F5 to launch the **Run Extension** configuration in a new Extension Development Host window
4. Test the extension with sample statepoint files

The `F5` launch compiles the extension first via the `npm: compile` task. Use `npm run watch` in a
terminal if you prefer incremental rebuilds while the host window stays open.

## Contributing

Contributions are welcome! Please feel free to submit issues and pull requests.

## License

MIT

## Credits

This extension uses:
- [h5wasm](https://github.com/usnistgov/h5wasm) for reading HDF5 files
- VSCode Extension API

## Support

For issues and feature requests, please visit the [GitHub repository](https://github.com/Villadslj/openmc-vscode-extension).
