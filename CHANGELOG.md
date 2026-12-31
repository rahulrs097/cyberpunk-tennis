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
Keep it minimal: three or four lines for a release, however big it is.

Each pull request that changes the game adds its lines under **Unreleased**
and runs `npm run bump patch` (or `minor`, `major`) before it merges, so
every merge is a release. The bump moves the lines under the new version,
updates `package.json` and `index.html`, and rewrites `js/news.js`, the copy
the game shows. When it reaches `main`, GitHub Actions tags it `vX.Y.Z` and
makes a GitHub release from the same notes.

## Unreleased

## 1.18.5 - 2026-12-31

- Tired players lose less pace and running speed, so long sets stay quick.

## 1.18.4 - 2026-12-31

- Lobs are timed like any other shot: finish the slow swipe as the ball reaches you.
- Lobs fly lower and faster.
- Swipe a lob early and it flies long; late and it drops short, easy to smash.

## 1.18.3 - 2026-12-30

- The CPU Philosopher no longer plays drop shots from the baseline: he steps into the court for them.

## 1.18.2 - 2026-12-29

- The ball no longer passes through parked cars: a car stops it dead. It bounces off the low wall round the roof.
- A ball that clears the wall drops off the roof instead of bouncing on thin air.

## 1.18.1 - 2026-12-29

- Aces are back: players no longer lunge at a serve.

## 1.18.0 - 2026-12-29

- Concrete 3D is now played late in the afternoon, with a low sun, long shadows and the city by day. Rain 3D stays at night.
- Its court is a deeper blue, so the ball stands out.
- Fixed a small stutter early in the first rally in the 3D themes.

## 1.17.3 - 2026-12-29

- The score on the billboard no longer sometimes sits too high, over the games.

## 1.17.2 - 2026-12-29

- On a lunge or a full stretch, the racket now really reaches the ball.
- Lunges are deeper, and followed by one more step the same way before running home, instead of a freeze.

## 1.17.1 - 2026-12-29

- Players lunge for a ball just out of reach, then stop to get their feet back before running again.
- A ball met at the very end of your reach comes off the frame.

## 1.17.0 - 2026-12-29

- With the scoreboard off (Zen), both players' stamina shows as lights down each end of the billboard.

## 1.16.2 - 2026-12-29

- When the scoreboard is hidden, the 1P button and Record move up to the top corner.

## 1.16.1 - 2026-12-29

- The Cyberpunk sky has one moon again. In first person on an upright phone, turning round used to show three.
- Online, the player who joins now has the moon in front of them too.

## 1.16.0 - 2026-12-28

- The Cyberpunk court is redrawn to match the players: a new skyline, rooftop, cars, lamps, net and a charcoal court where the neon stands out.
- The ball and the billboard's lettering on that court are drawn too, in ink and flat colour.
- The Octopus and the Philosopher are redrawn on the Cyberpunk court, with the same look, footwork and strokes as the 3D players.
- Their racket now meets the ball, they leap into jumping shots, and the lamps throw their shadows on the court.
- On the menu, the player you pick rallies with a real ball.
- Players in 2D and 3D ease in and out of a run instead of snapping upright.

## 1.15.0 - 2026-12-28

- The tutorial has a new lesson for the jumping shot, and you can practise it too.

## 1.14.1 - 2026-12-28

- A ball just out of reach can now be touched at full stretch: dug back if close, framed out if not.
- Players miss more at full stretch, so fewer points end in clean winners.
- The CPU attacks a little more, and Octopus goes for bigger passing shots.

## 1.14.0 - 2026-12-28

- The menu shows how many players are online and how many online matches are in play, under Quick match.

## 1.13.0 - 2026-12-27

- Tiebreak trophies can be won in any set's tiebreak, and one-set trophies in each set of a best of 3.

## 1.12.6 - 2026-12-27

- Automove recovers to where real players stand after a shot.
- Returners stand further in for second serves that have been coming in slower.
- The CPU comes to the net when real players do: off short balls and slices, after a first serve, and behind some drop shots. The Octopus now comes in too, but rarely.
- Players slow to a stop when the ball is going out or the point is over, instead of running back.

## 1.12.5 - 2026-12-27

- Timing is judged by how far the ball is from your racket, not by milliseconds: slow balls are easier to time and fast ones rush you more.
- Hitting hard now pays off a little more, because it rushes the other player.
- There's no limit: the faster the serve, the harder it is to get back.

## 1.12.4 - 2026-12-27

- Jumping shots are easier to land than a power shot off the same ball: they have the normal timing window, and a mistimed one goes less far off, since you swing down through the ball as in a smash.

## 1.12.3 - 2026-12-26

- A jumping shot keeps its full power however tired you are.
- Jump with less stamina than it costs and you're out of breath: you can't move for a second after landing.
- The CPU's jumping shots no longer come off soft and floaty.

## 1.12.2 - 2026-12-26

- The record button is a clear red "Record" button.
- 1P/3P and Record sit in a row under the scoreboard, top left, and the scoreboard gets the room it needs for a three-set score.
- Settings has tabs: Play, HUD, Display, Sound and More.
- HUD settings: the camera button, the record button and the position ring at the players' feet each get their own switch (the position ring used to go with the timing circle). Zen turns them all off, so only pause is left. The record button is off unless you turn it on.

## 1.12.1 - 2026-12-26

- The tutorial's finger now swipes at the speed a drive needs, so copying it no longer plays a lob.
- Copying the finger on a serve lands it in the box, and on other shots sends the ball where the finger points.
- The finger no longer comes back after a ball that was out of reach or too awkward to make.

## 1.12.0 - 2026-12-26

- Philosopher can jump into his forehand and Octopus into his backhand: swipe hard at a high, slow ball when you're set.
- A jumping shot is faster but harder to time, and you can't move until you've landed.
- The CPU jumps on high, slow balls into the open court, so soft rallies end sooner.

## 1.11.0 - 2026-12-26

- 3D players swing like real pros, built from motion capture, each with their own style.
- New 3D one-handed backhand, slices, serve and smash, and a toss you don't hit is caught.
- The racket never goes behind a 3D player's back, also when reaching for a low ball at their feet.
- Settings > About has a Credits page for the sounds, art, code and motion data the game uses.

## 1.10.4 - 2026-12-26

- Fast swipes read as fast even when the game is busy drawing, so full pace and overhits are easier to reach.

## 1.10.3 - 2026-12-25

- Recorded clips save as normal video files, so the gallery shows their length and YouTube takes them.
- The end-of-match result and stats show in a recorded clip, and the record button can be stopped there.

## 1.10.2 - 2026-12-25

- Recorded clips are sharper: they keep the game's full picture size, up to 1080p.

## 1.10.1 - 2026-12-25

- Recorded clips show the court in the 3D themes too, not just sound.

## 1.10.0 - 2026-12-25

- Record a clip with the red button by pause: it saves a video of the court with all the game's sound, which phone screen recorders miss.

## 1.9.5 - 2026-12-25

- 3D players keep the racket in front of them: no more racket behind the back on serves, smashes or missed balls.

## 1.9.4 - 2026-12-25

- A serve swiped down now goes the way you swipe, like a smash, as a slice serve.

## 1.9.3 - 2026-12-25

- The ball gets smaller all the way to the far end in the chase view, instead of seeming to grow.

## 1.9.2 - 2026-12-25

- Settings no longer scrolls sideways on narrow phones.
- The update notice on the menu is one line, so the menu fits the screen.

## 1.9.0 - 2026-12-25

- Players, cars and the real ball are lit by the court's own lamps in the 3D themes, and Concrete 3D has a softer night.
- Players are reflected in Rain 3D's puddles, at Balanced graphics and up.
- The real ball is a more natural felt yellow in the 3D themes.
- Rain 3D's rain sound is steadier in Firefox on Android.

## 1.8.2 - 2026-12-25

- Switching off the timing circle also hides the rings under the players.
- The announcer talks in Zen too: only its own switch turns it off.

## 1.8.1 - 2026-12-24

- Smoother storms in Rain 3D, above all at the first lightning strike.
- The music and the 3D court take less work to play and draw.

## 1.8.0 - 2026-12-24

- An announcer now calls out each achievement as it goes up on the billboard.
- The announcer is also the umpire: it calls outs, faults and the score after each point.
- Thunder drops under the announcer so you can always hear it.
- Turn the announcer off in Settings > Audio. It stays quiet in the Zen style.

## 1.7.1 - 2026-12-24

- Fixed big white blobs blocking the view when playing online from the far end of a 3D court.

## 1.7.0 - 2026-12-24

- Settings has a Style choice: Cyberpunk, or Zen for a clear screen and calm music.
- Hints, the scoreboard and the timing circle each have their own switch.
- Music can be Cyberpunk, Zen or off.

## 1.6.0 - 2026-12-24

- Max now draws the 3D courts at your phone's full resolution, and Sharp at 75%, so Sharp looks like the old Max.
- Lighter 3D drawing, so the extra pixels cost less.
- Fixed the whole screen blinking at Sharp graphics on some phones.
- Fixed the lamps and string lights sometimes not glowing.

## 1.5.1 - 2026-12-24

- In the storm, a winner on the ball cam now cracks the thunder right as you hit it.

## 1.5.0 - 2026-12-24

- Golden Set is now its own trophy for any set won without dropping a point, with new Golden Tiebreak and Golden Match trophies for the other formats.

## 1.4.0 - 2026-12-24

- Lifelike players in the 3D courts, lit by the court's lamps.
- New parked cars, from sports cars to pickups.
- The lamps cast the 3D players' shadows. Auto graphics drops them if your phone needs it.

## 1.3.0 - 2026-12-22

- Rebalanced shots: swing early and they go long, late and they hit the net.
- Smarter CPU opponents, with more variety in how they play.
- Better play at the net.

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
