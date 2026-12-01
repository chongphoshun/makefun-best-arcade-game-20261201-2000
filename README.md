# STARFORGE HARVEST

[![make.fun · best-arcade-game-20261201-2000](https://make.fun/badge/best-arcade-game-20261201-2000.svg)](https://make.fun/bounty/best-arcade-game-20261201-2000?utm_source=github&utm_medium=readme&utm_campaign=best-arcade-game-20261201-2000)
[![rank](https://make.fun/badge/best-arcade-game-20261201-2000/chongphoshun/makefun-best-arcade-game-20261201-2000/rank.svg)](https://make.fun/bounty/best-arcade-game-20261201-2000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-arcade-game-20261201-2000)
[![reward](https://make.fun/badge/best-arcade-game-20261201-2000/chongphoshun/makefun-best-arcade-game-20261201-2000/reward.svg)](https://make.fun/bounty/best-arcade-game-20261201-2000?utm_source=github&utm_medium=readme&utm_campaign=best-arcade-game-20261201-2000)
[![license: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)
[![node](https://img.shields.io/badge/node-%3E%3D22-brightgreen)](https://nodejs.org)

An original wave-based arcade catcher, built for the [make.fun bounty **"Make the best arcade game"**](https://make.fun/c/best-arcade-game-20261201-2000) (`best-arcade-game-20261201-2000`, $100 prize pool, top 50 share).

## The game

You pilot a lone harvester ship through a falling starfield. Scoop the star
shards, dodge the mines and hunter drones. Every shard you catch in a row
feeds the combo multiplier (up to x8); every shard you let hit the deck
breaks it. Three hulls, escalating waves, one final score.

- **Move:** mouse or arrow keys / WASD
- **Catch:** gold and cyan star shards — 10 points × combo multiplier
- **Dodge:** spiked mines and weaving hunter drones — one hit costs a hull
- **Waves:** each cleared wave (catch the quota) is faster, denser, and pays a bonus
- **Game over:** shows your final score, wave reached, and best combo — press **R** to fly again

HUD, always on screen: big score dead-center on top, three heart hulls in the
top-left corner, wave number and live combo multiplier in the top-right, plus
a thin wave-progress bar under the strip.

## Play it

Static files, no build step, no network request:

```sh
node serve.ts            # or any static server rooted at game/
# open http://localhost:8080
```

Or open `game/index.html` directly in desktop Chrome. Screenshots are
deterministic: `game/index.html?shot=1&seed=7` … `?shot=4&seed=7` freeze the
four judging scenes (wave 1, mid-wave combo, wave-6 surge, game over).

## Hand-in

`main.ts` (Node 22, standard library only) copies `game/` and `screenshots/`
to `/output` (or `$MAKEFUN_OUTPUT_DIR`) and writes `output/dossier.json`
with the vendored make.fun library in `vendor/makefun-game.ts`:

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Files

- `game/index.html` — page shell, 1280×480 canvas
- `game/game.js` — the whole game: rendering, physics, waves, HUD, sound
- `screenshots/` — 4 real renders of the game's own code (1280×480)
- `main.ts` — hand-in program
- `vendor/makefun-game.ts` — kit copy, unchanged
- `serve.ts` — tiny static server for local playtests
