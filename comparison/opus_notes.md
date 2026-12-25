# Thrones of Ash: Opus design notes (v2)

> **The final images need a human look.** Image viewing did not work for me at the end of this
> pass: I could not even read a test image containing a random code. The final `opus_01..06`
> were checked by measurement, layout audit and the test suite, not by eye. My working notes
> record Pass 1, Pass 2 and early Pass 3 test shots as reviewed by eye, but I could not
> re-check that. Changes made without seeing the result are marked **(unseen)** below.

## Direction

Keep it simple, and make everything on the map stand in the map. Quiet charcoal panels, no
borders on surfaces, gold only for the main action and real rank.

## The three passes

**Pass 1: ground everything and lift the darks**
- Every building, altar and unit is seated in the terrain (see below).
- Shader darks lifted. The camera frames land instead of open sea.
- Setup, Inspector, host dock and Muster lost borders, ornament, pips and extra badges.
- Start-up fell from about 42 s to 0.18 s for the shadow step this pass had introduced.

**Pass 2: remove what still looked busy**
- Smeared slope texture fixed, and hollows tinted by biome.
- Spell rings and summon circles became soft light. Spells dim when many are cast at once.
- Forge and commander drawers list worn gear only. Modals and buttons lost borders and gradients.
- No official capture was taken for this pass. Its review used development shots.

**Pass 3: finish the terrain and the last loose ends**
- Cliffs facing the viewer have rock texture again instead of one flat brown **(unseen)**.
- Marsh pools are softer and lighter **(unseen)**.
- A new campaign opens on your capital. Before, it glided there from the middle of the map,
  which could leave the capital out of view for over 2 seconds on a slow machine.
- Tags of hosts hidden behind a panel no longer show; short label leader lines are gone **(unseen)**.
- "Continue Campaign" no longer competes with "Begin Campaign". The battle outcome card has one
  gold button **(unseen)**.
- Muster details are tighter on short screens **(unseen)**.

## How figures are grounded

- One position drives the figure, its shadow and its worn turf, so they always coincide.
- Buildings get a skirt of local soil, slush, sand or ash and a dark earth bank at the base.
- The terrain shader draws trodden earth, contact shade and a shadow cast away from the map's sun.
- Figures borrow their province's rendered ground colour for footing, bounce light and shadows.
- Battle units use the same method: contact shade, directional shadow and turf at the feet.

## Measurements

The campaign map is random each time, so War Table figures vary from shot to shot.

| War Table map area | Before | v1 | Final |
|---|---|---|---|
| Mean brightness (0-255) | 79.2 | 75.7 | 100.5 |
| Pixels darker than 18 | 1.02% | 5.11% | **0.0%** |
| Pixels darker than 28 | 6.76% | 14.9% | **0.0%** |

| Whole frame, pixels darker than 18 | Before | v1 | Final |
|---|---|---|---|
| Setup | 51.95% | 21.43% | 0.01% |
| War Table | 18.42% | 9.16% | 0.02% |
| Muster | 86.64% | 40.39% | 0.32% |
| Battle 2x | 7.67% | 2.32% | 0.0% |
| Battle close-up | 7.91% | 2.48% | 0.0% |

| Seating, 5 maps, 205 figures | Buildings | Units |
|---|---|---|
| Largest gap between base and ground | 0.74 px | 0.71 px |
| Ground brightness at the base, against the same ground empty (median) | 62% | 65% |
| Ground brightness on the shadow side (median) | 73% | 81% |

A few figures, mostly in forest, add almost no shade to the ground at their feet. Trees
covering that spot may be the reason; I did not confirm it.

Cliff texture (local contrast) rose from 2.3 to 8.1; flat ground is 8.8. Old and new were
measured on different random maps.

## Checks on the final code

| Check | Result |
|---|---|
| Official capture | `console_errors=0, page_errors=0` |
| `tests/test_game.py` | All passed, 0 console and 0 page errors |
| Layout, 1440x900, 1280x720, 1920x1080 | No truncated, clipped, off-screen or overlapping text; nothing below 12px |
| Map labels, same sizes, normal and tilted | 0 overlaps |
| Capital in clear view at start | 11 of 11 maps |
| Battle scale | 288x128 tiles, tile size 4, 840 per side. Rules files untouched in v2 |

## Known limits

- **One unexplained browser crash.** The tab crashed once at the battle outcome card during an
  audit. It did not recur in 12 more audits at that size or 24 back-to-back battles, and memory
  stayed flat. One of those audits reached the end without the usual clean-log line; I did not
  find out why.
- Everything ran in headless Chromium with software graphics. Frame rate on a real GPU is
  not measured.
- At 1280x720 the Muster detail pane still scrolls for some units.
- `opus_06_sprites.png` is a sprite sheet on a dark page, so it is still about 25% near-black.
- Man-at-Arms and Castellan still have similar silhouettes.

## Before merging

The live project has changed since this sandbox was copied. `js/render/battleRenderer.js` and
`js/render/mapRenderer.js` gained camera drag and orbit code at 11:57-11:58 on Dec 25, and were
modified again at 15:12. None of that is in this sandbox. Merge those two files by hand;
copying the sandbox over the project would undo that work.

## Next steps if you pick this direction

1. Paint a unique Castellan master, then other realms' leaders.
2. Give each realm its own charge on the standard, on the map and in battle.
3. Add seasons to the campaign map: snowline, harvest colour, winter seas.
4. Let battlefields show earlier fights: old standards, cairns, scorched earth.
