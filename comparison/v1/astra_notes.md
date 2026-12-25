# Thrones of Ash — Vesper

**Art direction.** The world is at dusk. Brass catches the last light, steel holds a blue edge, and the sky behind the commander is stained with smoke. I wanted the player to recognize a particular soldier on a plinth, in a roster, on the map and in a melee. Painted figures do that work. The interface stays quiet: obsidian surfaces, fine brass rules, warm ivory text and an unmistakable gold action button.

## 1 · Sprites and spires

- Relit all 72 unit and 10 spire frames with warmer highlights, cooler shadows, local sharpening and dark contours. Preserved the original atlas coordinates and dimensions. The frame cache still shares poses and palettes.
- Valen’s blue-cloaked, unplumed Man-at-Arms now reads as infantry beside a barded Oathbound lancer and a red-plumed Castellan. The first two are new compositions made from the supplied painted cutouts. Other repeated archetypes get veteran colors, officer standards or a mage’s nimbus where appropriate. The simulation still uses its original unit definitions.
- The same heraldic pennant appears on owned spires and host tokens. Local glows and dark foot shadows give fire, death and verdant thrones different pools of light without obscuring their architecture.

## 2 · War Table

- Deep navy water transitions through a turquoise shelf, sounding lines and broken foam. Slanting light separates the warm ridges from pine shadows, snow, peat and volcanic seams.
- Hand-bent, broken tracks follow actual province connections. Border color washes, gold selection edges and restrained label backplates preserve the relief. Roads are a visual guide, not a movement bonus.
- Province names and garrison ticks avoid the Inspector, host dock, camera tools, chronicle and End Turn button. Offscreen garrisons no longer leave strength badges behind. Army plates have more room; the redundant map badge is gone. The Inspector fits its contents, and host names wrap rather than disappearing under the troop count.

## 3 · Setup, Muster and interface

- A newly painted mountain pass, ranks of spears, eclipsed sun, faction banner and engraved basalt dais frame the commander. The right pane shows complete starting-host names, the realm’s passive and its special currency. Its controls compact for shorter desktop displays.
- Muster gives each painted figure more space and keeps all six order slots visible. The equipment ledger reads the selected unit’s damage type, weapon reach or range, ammunition, armor piercing/negation, armor, shield and parry, traits and magic paths. Select the War Priest to see the multi-path treatment.
- Consistent resource icons, inset selections, navigation symbols and type hierarchy connect the gallery, Inspector, dialogs and battle bars.

## 4 · Tactical battle

- Retained the simple top scoreboard and bottom playback strip. Cohort standards, distinct flag cuts and matching scoreboard swatches separate the two armies. Close views show contact shadows, weapon flashes and grid squares. **Grid** can be toggled without changing the camera.
- One compact morale notice replaces repeated rout labels. Routine damage numbers stay off the field; zooming in reveals at most three spaced, high-value notices. The battle log remains available.
- No balance or battle-size changes: 288 × 128 squares, tile size 4, 840 per side.

## Verification

The shared port-8193 capture produced six 1440 × 900 images, each visually checked against its baseline: `console_errors=0`, `page_errors=0`. The harness starts a fresh campaign, so province names and geography vary by run. The two battle images use round 14, with the grid off and on respectively.

The existing sprite regression passed, including 16 portraits at 192 × 192. Additional browser checks exercised all factions’ setup layouts, the eight Valen Muster cards at 1440 × 900, 1366 × 768 and 1280 × 720, both map inclinations, the major dialogs, all camera buttons and Skip to Result. The epic replay opened with 1,680 entities. The optional Python art tools reproduce the seven generated images byte for byte.

## If adopted

1. Commission a distinct skyline and pennant device for each realm, beginning with the Pale Shroud and Thorn. Preserve the existing silhouette and text safe areas.
2. Add a color-vision preset and a player-controlled feedback density setting for replay analysis.
3. Pin a campaign seed in the comparison harness and add a late-game siege with multiple stacked armies as a label-density stress test.
