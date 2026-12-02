# Hybrid world map — terrain and castle alignment

## Source and coordinate system

- Master art: `assets/world/rise-world-master.webp` (1536×1152).
- Existing game world: 800×560 units.
- The source image is aspect-contained in the existing world bounds; it is not stretched.
- This produces a centered map rectangle of approximately x=26.67..773.33 and y=0..560.
- Castle, player, troop, and database coordinates are not rewritten by this feature.

## Runtime biome extraction

`js/worldtiles.js` builds a lightweight 800×560 classification mask from the master image.
It separates ocean connected to the outer edge from inland water and classifies
snow/ice, dry desert, forest, rocky mountain, and grass/plains. The mask is used
for inspection and alignment auditing only; existing pathfinding and gameplay
terrain remain unchanged.

## Deterministic alignment baseline

The current deterministic generator creates 600 NPC castle positions and then
up to 995 additional reserved positions for real-player map slots after filtering
out positions too close to the home position. A local reproduction of the
existing seeded generator, sampled against the uploaded master art using the
same contain-fit coordinate transform, produced this baseline:

| Group | Positions | Water / outside | On land |
|---|---:|---:|---:|
| NPC castles | 600 | 40 | 560 (93.3%) |
| Reserved online slots | 995 | 59 | 936 (94.1%) |
| Total | 1,595 | 99 | 1,496 (93.8%) |

Biome counts for the 600 NPC castles: 114 dry/desert, 291 forest, 38 mountain,
7 snow/ice, 110 plains, and 40 water/outside.

These are an offline baseline estimate. The browser computes the live authoritative
classification after the master image loads, using the exact rendered 800×560 mask.

## Runtime audit and proposals

After the image loads, the renderer exposes the full report as
`window.__RISE_MAP_ALIGNMENT__`. It contains counts by point type, every water
or outside point, and a nearest-land proposal for each point where a safe candidate
was found within 18 world units while respecting 6-unit spacing from other
valid castles and earlier proposals.

In `?worldmap=preview` mode, affected positions receive a red ring; suggested
replacement positions receive a green dot and a dashed connector. The HUD shows
the land/water totals. These are diagnostics and proposals only — they do not
move castles or write any data.

## Safety

- Preview is opt-in: `?worldmap=preview`.
- Without the query parameter, the procedural renderer remains the default.
- No database migrations, worker changes, player saves, map slots, castle
  coordinates, or season data are changed.
- Do not enable this as the default map until the live report and every proposed
  relocation have been reviewed, and pathfinding/terrain consistency has been
  validated.
