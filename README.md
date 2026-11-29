# Wreck Yard — Physics Sandbox
[![make.fun · best-physics-sandbox-game-20261129-0300](https://make.fun/badge/best-physics-sandbox-game-20261129-0300.svg)](https://make.fun/bounty/best-physics-sandbox-game-20261129-0300?utm_source=github&utm_medium=readme&utm_campaign=best-physics-sandbox-game-20261129-0300)
[![rank](https://make.fun/badge/best-physics-sandbox-game-20261129-0300/zhuzihao130619-tech/physics-sandbox/rank.svg)](https://make.fun/bounty/best-physics-sandbox-game-20261129-0300/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-physics-sandbox-game-20261129-0300)
[![reward](https://make.fun/badge/best-physics-sandbox-game-20261129-0300/zhuzihao130619-tech/physics-sandbox/reward.svg)](https://make.fun/bounty/best-physics-sandbox-game-20261129-0300?utm_source=github&utm_medium=readme&utm_campaign=best-physics-sandbox-game-20261129-0300)

Entry for the MakeFUN bounty [**best-physics-sandbox-game-20261129-0300**](https://make.fun/bounty/best-physics-sandbox-game-20261129-0300) ($100, 50 places).

A physics sandbox built on Matter.js: stack boxes, span planks, roll wheels, then
smash it all with a wrecking ball, a bomb, or the catapult. Every point comes from knocking the
tower and bridge blocks off their starting spots — or take on a challenge and earn stars.

## Play offline

No network needed — everything is local static files.

```sh
# Option 1: just open it
open app/index.html        # or double-click it in a file manager

# Option 2: serve it locally
python3 -m http.server --directory app 8080
# then open http://localhost:8080
```

## Controls

| Input | Action |
|---|---|
| Mouse drag | Grab and throw bodies (wrecking ball included) |
| Mouse click | Place the selected build piece / select a body |
| `B` | Box tool |
| `C` | Ball tool |
| `P` | Plank tool |
| `W` | Wheel tool |
| `E` | Bomb tool — click the yard to detonate |
| `O` | Rope tool — click two anchors to tie a rope; click near a rope to cut it |
| `N` | Pin tool — click a body to freeze it in place; click again to unpin |
| `F` | Fire the catapult |
| `Delete` / `Backspace` | Remove the selected body |
| `Space` | Pause / resume |
| `R` | Reset the scene |
| `Esc` | Back to the select tool |

The toolbar also has gravity strength (0–2), gravity direction buttons, a 0-G
toggle, Pause, Reset scene, and Clear spawned. The catapult has angle (15–75°)
and power (5–30) sliders; the wind slider blows from −1 (full left) to +1
(full right), with quick-set buttons and a Calm button.

## Challenges

Three scored challenges, each with a target and a star rating (3 stars for
hitting the target, fewer for partial progress; finishing a challenge pays a
+50 bonus):

| Challenge | Goal |
|---|---|
| Topple the Tower | Knock 10 tower blocks off their spots |
| Break the Bridge | Knock 4 of the 5 bridge planks down |
| Domino Run | Topple 10 dominoes in the domino scene |

Pick one from the Challenges group — it loads the right scene and tracks
progress live. End challenge scores the stars earned so far; your best star
count per challenge is kept for the session.

## Scenes

The Scenes group swaps the yard without leaving the page:

- **Yard** — the default: 13-block tower, plank bridge, wrecking ball on a rope
- **Castle** — two block towers joined by a wall, with golden battlements
- **Seesaw** — a long plank balanced on a wedge, boxes on one end, a ball on the other
- **Domino Run** — twelve dominoes in a row, a starter ball, and a tower to finish on

## Features

- Matter.js rigid-body physics: boxes, balls, planks, high-friction wheels
- Pre-built scene: a 13-block tower, a plank bridge across two supports, and a
  heavy wrecking ball on a rope hanging from a crane arm
- Bomb tool with radial impulse, flash ring, and particle debris
- Rope tool: tie any two bodies together, or a body to a fixed point in the air
- Pin tool: freeze a body mid-air (purple, dashed outline) and unpin it later
- Catapult: adjustable angle and power, fires a heavy ball at the scene
- Wind control: steady sideways force on every loose body, with drifting gust markers
- Challenge mode: 3 challenges with targets, live progress, star ratings, result banner
- Knockdown counter and score (10 points per displaced block), live body count
  and FPS in the header
- Gravity strength slider, four directions, and zero-g toggle
- Deterministic opening scene — same layout on every load
- Fully offline: no CDN, fonts, or external requests

## Files

- `app/index.html` — page shell
- `app/style.css` — dark workshop theme
- `app/game.js` — the game (original code)
- `app/vendor/matter.min.js` — Matter.js 0.20.0 (MIT)
- `screenshots/` — Playwright renders of the game in action
- `shots.cjs` — the screenshot script
- `main.ts` — dossier builder (copies `app/` + `screenshots/` to the output dir)

## License

MIT — see `LICENSE`. Matter.js is MIT-licensed by Liam Brummitt.
