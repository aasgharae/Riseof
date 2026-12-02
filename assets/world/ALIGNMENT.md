# Hybrid world map — live terrain and automatic castle placement

## Source and coordinate system

- Master art: `assets/world/rise-world-master.webp` (1536×1152).
- Existing game world: 800×560 units.
- The source image is aspect-contained in the existing world bounds; it is not stretched or cropped.
- The same 800×560 raster mask drives both the rendered master map and gameplay terrain.

## Terrain integration

On startup, the client waits for the master image to load and builds a gameplay terrain array from its sampled biome mask:
- Ocean and inland water become impassable sea.
- Snow and rocky mountain pixels become mountain terrain.
- Desert pixels become sand.
- Forest and green plains become the corresponding forest/grass terrain.

If the image cannot load or the mask cannot be read, startup falls back to the original procedural terrain and renderer. No database migration is required.

## Automatic castle relocation

The existing seeded `placeCastles` generator now runs against the master-map gameplay terrain. It only returns legal land positions with its existing six-unit spacing rule. The deterministic list still uses the same seed and slot order.

- NPC castles `t0` through `t599` are re-aligned to the matching generated slots whenever an existing local save loads.
- Online player positions are derived from their existing `map_slot` values against the same corrected deterministic slot list. Their database slot IDs and player progress are not changed.
- The home position is derived from the same corrected slot list.
- Every client loads the same source image and uses the same seed, so the same map slot resolves to the same world coordinate for every player.

This means legacy NPC castles and existing online player castles are automatically placed on the master map's legal land slots without a bulk database coordinate update. The `map_slot` identity is preserved.

## Validation

The renderer exposes `window.__RISE_MAP_ALIGNMENT__` after state is populated. It reports positions by type and any water/outside exceptions. In normal operation, castle placement should yield zero water/outside positions; if the image mask or asset changes, this report exposes the mismatch.

## Safety and fallback

- The master map is enabled automatically only after the asset and mask load successfully.
- If loading fails, the procedural map remains active.
- No player IDs, map_slot values, player resources, armies, buildings, seasons, or database records are modified.
- Existing NPC progress and stats are retained; only their map coordinates are re-aligned to deterministic slots.
- Pathfinding and castle placement use the same derived terrain array as the master-map geography.
