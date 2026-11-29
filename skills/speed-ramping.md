---
name: speed-ramping
description: Speed ramping with cuttingfloor - a shot plays in real time, ramps down into slow motion for only the instant that matters (the leap for the catch, the hang at the rim, the moment of impact), then snaps back to real time inside the same shot, used sparingly so it keeps its punch. Use for the hero moments of a highlight reel, sports, action or hype edit, or a trailer, or when someone says "slow-mo on the catch", "slow it down at the top", "speed ramp" or "slow motion, then back to normal".
version: 1
type: playbook
source: system
author: Ken Wiltshire
related: scoring-to-picture:related, nat-pops:related
---

# Speed ramping

A speed ramp is a slowdown inside a shot, not a slow shot: the approach plays in real time, the action ramps down into slow motion through its apex, and the shot snaps back to real time for the follow-through. The contrast between real time and slow motion is the whole effect, so ramps are rationed. A ramp on every play is just a slow reel, and the one moment that deserved it no longer stands out.

## When to use
- A highlight, sports, action or hype edit with a few spectacular moments: the receiver's leap for the catch, the dunk at the rim, the ball at the top of its arc, the hit, the dive, the finish line.

## Prerequisites
- The cuttingfloor MCP server is connected.
- The moment to ramp is chosen and in the cut, and its frames are known (`render.frames` through the action). Each ramp spends the contrast with real time, so a piece carries few of them.

## Steps
1. The assistant should find the slow-motion window to the frame: from just before the peak of the action (the takeoff, the release) to just after the payoff (the ball secured, through the net, the landing). That is usually half a second to a second and a half of source. Everything before it is the approach in real time; everything after is the return.
2. The assistant should ramp inside the clip with a speed curve on it (`clip.set_speed`): full speed through the approach, a short ease down (about 4 to 8 frames) to 25 to 40 % speed, held through the window, then a faster ramp back up to full speed so play resumes with a jolt. The curve is placed on the clip's new, longer length; `timeline.get` shows the frame each point lands on. A hard speed change (`clip.split` at the window's edges, a constant slow speed on the middle piece) is the harsher choice, for a deliberate jolt.
3. The assistant should keep the slow motion smooth. Footage slows cleanly on its own frames down to the sequence's frame rate divided by the source's (60 fps into a 30 fps sequence: 50 %). Slower than that, it should turn on motion interpolation so new frames are made from the movement, or slow less. Stuttering slow motion looks like a mistake, not a choice.
4. The assistant should land the ramp on the music: the apex frame on a beat or on the track's biggest hit (scoring-to-picture), and the return to real time on the next beat. The ramp makes the clip longer and moves every later cut, so their beats are checked again.
5. The assistant should treat the sound. Slowed sound smears, so the clip's own audio is off or ducked through the window and the music carries it. A whoosh can lead into the ramp, and the natural sound (the crowd, the impact) punches back in as real time returns (nat-pops). A call over the moment is kept at real speed on its own clip.
6. The assistant should check it in motion, not on stills: a quick preview export of the range, watched through the ramp, plus frames either side of the apex for stutter or warped limbs, and real time back before the cut.

## Decision table
| Situation | The assistant should |
|---|---|
| The climax, the play of the game | Ramp it deepest (about 25 % speed), with the music's biggest hit on the apex |
| Replay style | The moment in real time first, then again ramped, so the viewer feels the pace and then sees the detail |
| Source at the sequence's own frame rate | Slow it less (about 50 %), or turn on motion interpolation |

## Required behavior
- Each ramp sits on a moment chosen for it; the rest of the shot plays in real time.
- Slow motion covers only the apex; the shot starts and ends in real time.
- The slow part is smooth, and every voice plays at real speed.
- The apex lands on a beat or on the music's biggest hit, checked on the export.
