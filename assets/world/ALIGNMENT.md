# Hybrid world map — terrain and castle alignment

## Source and coordinate system

- Master art: `assets/world/rise-world-master.webp` (1536×1152).
- Existing game world: 800×560 units.
- The source image is aspect-contained in the existing world bounds; it is not stretched.
- This produces a centered map rectangle of approximately x=26.67..773.33 and y=0..560.
- Castle, player, troop, and database coordinates are not rewritten by this feature.

## Runtime biome extraction

`js/worldtiles.js` builds a 800×560 classification mask from the same master image.
It separates ocean connected to the outer edge from inland water and classifies
snow/ice, dry desert, forest, rocky mountain, and grass/plains. This mask is used
for inspection and alignment auditing only at this stage; existing pathfinding
and gameplay terrain remain unchanged.

## Castle alignment audit

The existing deterministic castle slot generator is preserved. A local sampling
of the first 600 deterministic NPC castle positions against the master map
showed approximately 559 positions on non-water pixels and 41 on water/rivers
(about 93.2% non-water). The browser computes the authoritative per-session
report after the image loads and exposes it as:

`window.__RISE_MAP_ALIGNMENT__`

The report includes total sampled positions, land/water counts, biome pixel
counts, and up to 60 water/outside castle positions.

## Safety

- Preview is opt-in: `?worldmap=preview`.
- Without the query parameter, the procedural renderer remains active.
- No database migrations, worker changes, player saves, map slots, castle
  coordinates, or season data are changed.
- Do not enable this as the default map until water-position exceptions and
  pathfinding/terrain consistency have been reviewed.
