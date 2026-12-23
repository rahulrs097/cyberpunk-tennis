# Changelog

Every release of the game, newest first. The version is in `package.json`
and shows in Settings > About. Versions are `MAJOR.MINOR.PATCH`:

- **PATCH** (1.0.0 → 1.0.1): fixes and small tweaks.
- **MINOR** (1.0.0 → 1.1.0): a new feature, mode, setting or theme.
- **MAJOR** (1.0.0 → 2.0.0): a change that breaks online play between old and
  new builds, or wipes saved progress.

Players read these notes in the game (Settings > About > What's new, and a
notice on the menu after an update), so write each line for them: what they
will notice, in plain words, with no code names, file names or PR numbers.
One short sentence each, starting with what changed ("Slices stay lower").

Each pull request that changes the game adds its lines under **Unreleased**
and runs `npm run bump patch` (or `minor`, `major`) before it merges, so
every merge is a release. The bump moves the lines under the new version,
updates `package.json` and `index.html`, and rewrites `js/news.js`, the copy
the game shows. When it reaches `main`, GitHub Actions tags it `vX.Y.Z` and
makes a GitHub release from the same notes.

## Unreleased

## 1.3.0 - 2026-12-22

- Swipe early and the ball flies long; swipe late and it drops into the net.
- Topspin forgives a mistimed swipe more than a flat, fast shot.
- Octopus swings flatter, so a mistimed shot costs him less height than it
  costs Philosopher.
- When you have the CPU stretched, it gambles on a side and starts running
  before you hit. Hit behind it to catch it on the wrong foot.
- Octopus stands further back, runs faster and rallies with his backhand. Come
  to the net against him and he passes you hard and wide, or drops the ball at
  your feet.
- Octopus reads your habits better than Philosopher, so keep mixing it up.
- Rush in and meet the ball at your shoelaces, and the volley is slower and
  harder to time. Once you're set at the net, you can step up to it.
- Stretch Octopus and he floats the ball back instead of hitting the net.
- Philosopher's forehand kicks up higher, even at full pace.
- Philosopher is more creative as the CPU: he sneaks in to the net behind a
  heavy forehand, and mixes in drop shots and short angles.
- Octopus finishes points at the net too, instead of patting the ball back.
- With automove on, your player covers the passing angle between volleys.
- The CPU finds hard passing shots difficult to put away at the net.
- Chill, Club and Pro have been rebalanced.
- Both phones stay better in step in online matches.

## 1.2.1 - 2026-12-22

- Philosopher as the CPU finishes points at the net with wide volleys and
  smashes, instead of patting the ball back.

## 1.2.0 - 2026-12-22

- Cardboard VR is gone, along with its settings and the second-phone swipe pad. Your camera is back to Chase if VR was picked.

## 1.1.3 - 2026-12-22

- A ball that has stopped bouncing now rolls quietly, instead of making a long buzz of bounce sounds after a point or at the end of a match.

## 1.1.2 - 2026-12-22

- The rain in Rain 3D keeps a steady sound when the ball is hit or bounces.

## 1.1.1 - 2026-12-22

- Online, when both players pick the same character, messages say "You" and
  "Your opponent" instead of the character's name twice.

## 1.1.0 - 2026-12-22

- What's new shows what changed in each update. Tap a notice like this one on
  the menu, or find it any time in Settings.

## 1.0.0 - 2026-12-22

The first numbered version: the game as it stands on 22 December 2026.

- Play as Octopus or Philosopher: swipe to hit, tap to move, or let Automove
  run for you.
- Play the CPU at Chill, Club or Pro, in a tiebreak, one set or best of three,
  and pick up where you left off with Resume.
- Play online with a friend by room code, or anyone with Quick match.
- Learn every shot in the Tutorial, then drill them in Practice.
- Three courts (Cyberpunk, Concrete 3D and Rain 3D), two cameras and zen mode.
- Cardboard VR, with a second phone as the swipe pad.
- Trophies, stats and your match history.
- Install it as an app and play the CPU offline; updates download by
  themselves.
