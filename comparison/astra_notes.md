# Thrones of Ash — Astra / Vesper v2

**Pass 1 · Put the pieces on the ground.** Measured each pose’s actual base instead of aligning atlas rectangles. Spires, thrones, hosts and battle ranks now use terrain-height anchors, tight contact shadows and softer shadows cast away from the sun. Raised the darkest water and slope colors, framed the capital more closely and simplified Setup, the map inspector, Muster and battle controls.

**Pass 2 · Blend the edges.** Replaced uniform bases with broken patches of local earth, moss, sand, snow or ash. Reflected terrain color into the lower sprites and softened their highlights and contours. Traced feet, hooves and masonry for contact shading. Removed map count plates and reduced combat effects so formations read clearly.

**Pass 3 · Fit hillsides and camera movement.** Graded small building plots directly into the terrain mesh, feathering back into the slope before calculating lighting and picking. Let soil show through the lowest edges, softened side-on shadows during orbit and lightened banner outlines and HUD lettering.

**Verification.** Reviewed all six 1440 × 900 captures plus enlarged battle and site details. The final War Table, including HUD, had a minimum Pillow grayscale value of 24/255 and zero pixels below 20. Captures and the full `tests\test_game.py` suite passed on port 8193 with zero console or page errors. Combat rules and scale are unchanged: 288 × 128 tiles, tile size 4, 840 units per side.
