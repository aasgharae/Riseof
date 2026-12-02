# Hybrid world map source asset

Place the supplied 4:3 master map image here as:

`assets/world/world-master.webp`

Recommended source: 1536×1152 or larger, WebP/JPEG, ideally under 1.5 MB.
Do not crop or stretch it. The renderer preserves its aspect ratio and contains it
inside the existing 800×560 world bounds.

The preview renderer divides the master image into a 3×3 grid of independent
runtime tiles. Tile boundaries are exact source-image boundaries, so rivers,
coastlines and mountain ridges continue without hand-painted seams.

Enable the safe preview with:

`?worldmap=preview`

Without the query parameter, the current procedural map remains unchanged.
If the source asset is absent, the preview gracefully falls back to procedural
terrain. This is deliberate: gameplay coordinates and castle placement must be
calibrated against the source map before it becomes the default live world.

Next integration stage:
1. Derive a terrain/biome mask from the master image.
2. Align valid land cells with existing NPC and player castle coordinates.
3. Validate paths, marches, sites and spawn positions.
4. Only then consider enabling the hybrid map by default.
