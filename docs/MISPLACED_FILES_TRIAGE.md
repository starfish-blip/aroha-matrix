# AROHA Misplaced & Generic-Named Files Triage Plan

## 1. Rename & Normalize Before Build Integration
- Bare `index` docs (`AROHA Dome 6x6 WebGl2`, `38.1 °C`, `285.31 Hz`, `1+1=2 (Separable)`) -> Consolidate into one clearly named spec/preset file; keep `1+1=2 (Separable)` label intact.
- `minimal_x5f_index.html` -> Rename to `aroha_starmaps13_minimal_checkin.html`; scope `localStorage` key away from generic `'aroha'`; wire Two-Mode & log hooks.
- `index.html` / `index (1).html` (`AROHA Resonant Node v0.9.3 FULL`) -> Keep one canonical named shell; remove duplicate tab copy; verify `./` relative paths.

## 2. Archive / Exclude From Active Build
- `canvas.html` (`neemwest` universal nav) -> Keep in archive/reference rather than active build unless explicitly ported.
- `source_*.html` & `Copy of source_*.html` -> Keep in archive; do not mix into active source folders.
- `node_modules` `index.js` / `index.d.ts` / `index.js.map` -> Exclude from project source files.

## 3. Build Adjustments Needed When Inserting Updated Modules
- Update entry paths/routes pointing to generic `index.html` filenames.
- Standardize event payloads and `localStorage` keys so modules do not collide.
- Route updates and prediction mismatches into the Change Log and Spelling/Prediction Assumption Log.