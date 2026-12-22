# Changelog

Every release of the game, newest first. The version is in `package.json`
and shows in Settings > About. Versions are `MAJOR.MINOR.PATCH`:

- **PATCH** (1.0.0 → 1.0.1): fixes and small tweaks.
- **MINOR** (1.0.0 → 1.1.0): a new feature, mode, setting or theme.
- **MAJOR** (1.0.0 → 2.0.0): a change that breaks online play between old and
  new builds, or wipes saved progress.

Each pull request that changes the game adds a line under **Unreleased**.
To release, run `npm run bump patch` (or `minor`, `major`): it moves those
lines under the new version and updates `package.json` and `index.html`.
When that reaches `main`, GitHub Actions tags it `vX.Y.Z` and makes a GitHub
release from its notes.

## Unreleased

## 1.1.0 - 2026-12-22

- Timing now changes how high the ball goes. Swipe early and it flies long,
  swipe late and it drops into the net. The further off you are, the worse it
  gets, and a falling ball is harder to time.
- Topspin is safer: it forgives a mistimed swipe more than a flat, fast shot.
- Octopus stands further back and runs faster. Philosopher stands a little
  further back, and plays fewer drop shots as the CPU.
- The CPU has been rebalanced at Chill, Club and Pro.
- A small fix that keeps both phones in step in online matches.

## 1.0.0 - 2026-12-22

The first numbered version: the game as it stands on 22 December 2026.

- Octopus and Philosopher, swipe to hit and tap to move, with Automove on by
  default.
- CPU at Chill, Club and Pro, with tiebreak, one-set and best-of-three
  matches, and Resume after leaving a CPU match.
- Online play by room code or Quick match, through the Cloudflare relay.
- Tutorial and Practice for every shot.
- Neon, Concrete 3D and Rain 3D themes, Auto/Smooth/Balanced/Sharp/Max
  graphics, chase and first-person cameras, zen mode.
- Cardboard VR with a second phone as a swipe pad.
- Achievements, stats and match history.
- Installable app with offline CPU play and background updates; Android app on
  Google Play.
