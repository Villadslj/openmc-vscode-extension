# OpenMC VSCode Extension - Implementation Summary

## Overview
This VSCode extension provides viewers for OpenMC output files — statepoints, depletion results, `summary.h5`, lost-particle restart files, source files (`source.h5`, `surface_source.h5`, MCPL) and `weight_windows.h5` — so simulation results can be inspected directly within VSCode.

## Key Features Implemented

### 1. Custom Editors for OpenMC Files
- A content-detecting "OpenMC Viewer (auto-detect)" editor for any `.h5` file, plus default editors for the standard OpenMC file names (`summary*.h5`, `particle_*.h5`, `*source*.h5`, `*.mcpl`, `*.mcpl.gz`, `weight_windows*.h5`, `*depletion*.h5`)
- Commands and Explorer context menus to open files and to summarise lost particles in a folder
- Every renderer checks the file contents and falls back to the matching viewer if the name is misleading

### 2. Data Extraction and Parsing
- **HDF5 Parsing**: Uses h5wasm library for reading HDF5 files
- **General Information**: Extracts simulation metadata (version, batches, particles, k-effective)
- **Tallies**: Reads tally definitions including IDs, scores, filters, and results
- **Meshes**: Extracts mesh definitions with dimensions and spatial bounds
- **Summary Statistics**: Displays key simulation results

### 3. User Interface
- **VSCode Theme Integration**: Respects user's theme (dark/light mode)
- **Organized Sections**: Clean layout with expandable sections for different data types
- **Responsive Design**: Adapts to different screen sizes
- **Error Handling**: Graceful error messages for invalid files

### 4. Data Visualization
- **Chart.js Integration**: Bundled locally for security
- **Bar Charts**: Visualizes tally results (up to 100 data points)
- **2D Mesh Slice Heatmap**: Custom canvas renderer (no extra dependencies) for mesh tallies, with plane/slice selection, volume normalization, a user scale factor, linear/log colour scale, colour bar and hover tooltips
- **Scientific Notation**: Proper formatting for nuclear data
- **Interactive Charts**: Hover to see exact values

### 5. Security Features
- **Content Security Policy**: Strict CSP headers for webview
- **Local Dependencies**: No external CDN dependencies
- **Vulnerability Scanning**: Passed dependency and CodeQL checks
- **Zero Vulnerabilities**: All dependencies verified clean

## Technical Implementation

### Architecture
```
src/
├── extension.ts               # Activation, commands and custom editor registration
├── editorRouter.ts            # Custom editor that detects the file type and delegates to a renderer
├── fileTypes.ts               # Content-based file type detection (HDF5 `filetype` attribute, MCPL magic)
├── webviewCommon.ts           # Shared webview HTML shell, CSP, styles and error page
├── h5util.ts                  # Shared h5wasm (Node build) access and attribute/dataset helpers
├── statepointEditor.ts        # Statepoint renderer
├── statepointParser.ts        # Statepoint parsing
├── depletionEditor.ts         # Depletion results renderer
├── depletionParser.ts         # Depletion results parsing
├── summaryEditor.ts           # summary.h5 renderer (cross-linked geometry/material tables)
├── summaryParser.ts           # summary.h5 parsing (cells, surfaces, materials, universes, lattices)
├── lostParticleEditor.ts      # Particle restart file renderer and lost-particle folder panel
├── particleRestartParser.ts   # particle_*.h5 parsing and folder scanning
├── surfaceDistance.ts         # Nearest-surface distances for all OpenMC surface types
├── sourceEditor.ts            # Source file renderer with cancellable streamed statistics
├── sourceParser.ts            # source.h5 / surface_source.h5 / MCPL statistics, histograms and sampling
├── mcplReader.ts              # Streaming MCPL v2/v3 reader (plain or gzip)
├── particles.ts               # PDG / legacy particle code helpers
├── weightWindowsEditor.ts     # weight_windows.h5 renderer
├── weightWindowsParser.ts     # Weight window sets, meshes and bound indexing
└── test/                      # node:test unit tests (run with `npm test`)

media/
├── common.js                  # Shared webview helpers (tables, CSV/PNG export, formatting, heatmap)
├── meshView.js                # Statepoint mesh tally slice and profile views
├── summaryView.js
├── lostParticlesView.js
├── sourceView.js
└── weightWindowsView.js

tests/
├── generate_fixtures.py       # Writes small synthetic OpenMC/MCPL fixture files (h5py, numpy)
└── fixtures/                  # Generated fixtures used by the unit tests
```

Large data (source particles, weight window bounds) stays in the extension host. Webviews request
histograms, samples, slices and profiles through `postMessage`, so only the data being plotted is sent.

### Dependencies
- **h5wasm**: HDF5 file reading (WASM-based, cross-platform)
- **chart.js**: Data visualization (bundled, v4.4.7)
- **@types/vscode**: VSCode API types (v1.108.1)
- **typescript**: TypeScript compiler (v5.9.3)

### Build Process
1. TypeScript compilation: `npm run compile`
2. Package creation: `npm run package`
3. Output: `.vsix` file (~4MB with dependencies)

## Usage Instructions

### Installation
1. Download or build the `.vsix` file
2. Install in VSCode: `Extensions > Install from VSIX...`

### Opening Files
**Method 1 - Command Palette:**
- Press `Ctrl+Shift+P` / `Cmd+Shift+P`
- Type "OpenMC: Open Statepoint File"
- Select your statepoint file

**Method 2 - Context Menu:**
- Right-click an `.h5`, `.mcpl` or `.mcpl.gz` file in the explorer
- Select "OpenMC: Open File (auto-detect)", or "Open With..." → "OpenMC Viewer (auto-detect)"

### What You'll See
1. **General Information Section**: Simulation parameters and configuration
2. **Tallies Section**: List of all tallies with properties and charts
3. **Meshes Section**: Mesh definitions with dimensions
4. **Summary Statistics**: Key results like k-effective

## File Structure Example

OpenMC statepoint files typically contain:
```
statepoint.h5
├── attributes/
│   ├── version
│   ├── n_particles
│   ├── n_batches
│   └── k_combined
├── tallies/
│   ├── tally_1/
│   │   ├── results
│   │   ├── scores
│   │   └── filters/
│   └── tally_2/...
└── meshes/
    └── mesh_1/
        ├── dimension
        ├── lower_left
        └── upper_right
```

## Future Enhancements (Potential)
- 3D mesh visualization
- Export data to CSV/JSON
- Compare multiple statepoint files
- Custom plot types (line, scatter)
- Filter and search capabilities
- Advanced tally analysis tools

## Testing
- `npm test` compiles the extension and runs the `node:test` unit tests in `src/test/` against the
  fixtures in `tests/fixtures/` (parsers, MCPL decoding, file detection, nearest-surface distances,
  weight window indexing)
- Regenerate fixtures with `python3 tests/generate_fixtures.py`
- Also test with real OpenMC output files and with non-OpenMC HDF5 files for error handling

## Documentation Files
- **README.md**: User-facing documentation
- **EXAMPLE.md**: Guide for creating test files
- **CHANGELOG.md**: Version history
- **package.json**: Extension manifest and dependencies

## Compliance
✅ Security: No vulnerabilities found
✅ Code Quality: TypeScript with strict mode
✅ VSCode Standards: Follows extension best practices
✅ Licensing: MIT license, all dependencies properly attributed
