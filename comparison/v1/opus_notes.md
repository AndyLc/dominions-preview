# Thrones of Ash: Opus design notes

> **Needs a human look.** The image viewer rejected every image I tried to open during final
> review, so nobody has compared the final `opus_01..06` with `before_01..06` by eye. They
> were checked with DOM layout audits, pixel measurements and the test suite (results at the
> end). Those catch clipping, overlap, truncation, contrast and errors, but not taste. Please
> look through all six before choosing a direction.

## Vision: one war chronicle, one set of materials

Every screen should feel like a page or object from the same campaign chest: smoked iron
plates, thin antique-gilt edges, parchment ink and dyed house cloth.

- **Plate** holds information. Panels share one surface, edge and shadow.
- **Gilt** is kept for primary actions, rank and section titles.
- **Cloth** means ownership. The same swallow-tailed standard flies over hosts on the campaign
  map and regiments in battle.
- **Paint** stays painterly. No unit or spire became a flat vector icon.

## 1. Sprites and spires

- One finish for all painted figures: dark keyline, thin warm light from the upper left, and a
  shared ground shadow.
- 46 unit entries point to a more specific look. These reuse the painted masters with new
  materials, or use one of seven newly baked variants. `manifest.json` is unchanged.
- Man-at-Arms, Oathbound Knight and Iron Castellan used to be the same image. The Knight is now
  a mounted lancer, and the Castellan has his own painted variant.
- **Weakest pair:** Man-at-Arms and Castellan still share about 89% of their silhouette and
  differ mainly in color and detail.
- Spires have half-buried masonry at the base and fly the house standard.

## 2. Campaign map and War Table

- Sea with shelf, slope and abyss, engraved waterlines along the coast, and animated waves.
- Broken-up biome color, with ripples, peat pools and fissured basalt.
- Organic inked borders and house-color tint replace the straight pale Voronoi lines.
- Province labels try alternative positions and avoid each other and the interface.
- The host dock, map tilt button and End Turn no longer collide.
- Inspector and top bar rebuilt on the shared plate system.

## 3. Setup, Muster and interface

- **Setup:** a painted stage behind the leader, with the realm's spire and sky, a brass
  astrolabe, a house banner and a stone dais. Long unit names wrap instead of truncating.
- **Muster:** the empty area now shows weapon, range, damage type, armor, shield, natural
  protection, traits, magic paths and a short role note. Name casing is fixed.
- Magic, Realm and Menu use the same plates, type, buttons and SVG icons.
- No visible text below 12px in the audited views.

## 4. Battle

- Same simple layout: header, field, footer.
- The yellow `ROUT! / -7` text is gone. A few short plaques mark leader deaths and regiments
  breaking.
- Regiments carry standards, and ranks sit on a band of their realm's color.
- If two realms' colors are too close, the defender switches to contrasting cloth on the field,
  scoreboard and timeline.
- Header shows shield crests, counts and a balance-of-force bar. The timeline is notched at
  turning points.
- Camera presets and the grid toggle now sit in the footer in the same style.
- The battle log uses plain sentences and groups repeated entries.
- The field is darker than before (plains mean brightness 66, was 94) with more contrast.

## Verification

| Check | Result |
|---|---|
| Official capture, final code | `console_errors=0, page_errors=0`, six 1440x900 images |
| `tests/test_game.py`, final code | All passed, 0 console and 0 page errors |
| Combat balance | All six debug battles match the original, ignoring log text |
| Layout audit, 1440x900 and 1280x720 | No truncated, clipped, off-screen or overlapping text in Setup, War Table, four modals, battle, log and outcome |
| Map labels, 1440, 1280 and 1920 wide, normal and tilted | 0 label overlaps, none under End Turn, tilt button or host dock |
| Battle controls | Presets, grid, play/pause label and Replay work |
| Bright yellow pixels in the 2x battle | 0.022% before, 0.000% now |

Known limits:

- All rendering was tested in headless Chromium with software graphics, not on a real GPU.
  Frame rate was not measured.
- The snow battlefield is still much brighter than the others (mean 151; the rest are 43 to
  about 90). Darkening it made blue armies harder to separate from the ground, so I left it.

## Before merging

The main project changed after this sandbox was copied. At 11:57-11:58 on Dec 25,
`js/render/battleRenderer.js` and `js/render/mapRenderer.js` gained new camera drag and orbit
code (for example Shift-drag orbit on the campaign map). This sandbox does not have it, and
neither does `revamp_astra`. Merge those two files by hand: copying either sandbox over the
project would undo that work.

## Next steps if you pick this direction

1. Paint a unique Castellan master, then do the same for other realms' leaders.
2. Give each realm its own charge on the standard, used on the map, in battle and in menus.
3. Add seasons to the campaign map: snowline, harvest color and winter seas.
4. Turn the battle outcome into an illustrated chronicle page that is kept for the campaign.
5. Let battlefields show what happened there before: old standards, cairns and scorched earth.
6. Tune the snow battlefield separately, with darker trampled ground under the armies.
