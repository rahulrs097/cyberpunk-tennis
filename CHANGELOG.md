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

- Mistimed shots now change the ball's height, never by chance: early flies
  long, late goes into the net, and a falling ball makes it worse. They drift
  sideways less, and topspin leaves more room for error than a flat, fast shot.
- Octopus waits 2.5 m behind the baseline and runs faster; Philosopher waits
  1 m behind and, as the CPU, plays fewer drop shots.
- Chill, Club and Pro retuned to match.
- Online, the guest's copy of the ball no longer stops counting bounces at 99.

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
