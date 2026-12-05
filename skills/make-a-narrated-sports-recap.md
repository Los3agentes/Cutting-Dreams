---
name: make-a-narrated-sports-recap
description: Make a narrated sports recap or a podcast-style game analysis with cuttingfloor - a voiceover, or two hosts in conversation, talking about a game, match, race or fight while footage of exactly what they are talking about plays under them, in any order the script needs. Use for a narrated game recap, a game analysis or breakdown video, "narrate the highlights", a sports podcast with clips under it, or commentary over footage of any sport.
version: 1
type: playbook
source: system
author: Ken Wiltshire
related: shot-logging:prerequisite, b-roll-coverage:prerequisite, make-a-highlight-reel:alternative, how-to-qa-a-video-or-image-edit-before-delivery:related
---

# Make a narrated sports recap

The techniques are their own skills: shot-logging for knowing what the footage holds, b-roll-coverage for putting the right footage under each line. This adds the questions, the order and what is particular to sport.

## When to use
- Footage of a game, match, race or fight, and a request for a video where a voice talks about it.

## Prerequisites
- The cuttingfloor MCP server is connected.
- The footage is imported, or reachable as a file.

## Steps
1. The assistant should ask, in one message and only for what the user hasn't said: which event it is (who played, and when), with names spelled; one narrator or two hosts, and the voices; the length; whether they have a script or a recording, or want one written. Then it works, filling any gap with its own choice.
2. The assistant should make a reference sheet: the participants, the mark that tells each one apart on screen in this sport (a shirt number and colours, or whatever that sport uses), the sport's own words for its events, which are the words the commentary uses, and the result. It holds every player's line from the official box score (minutes, scoring, shooting, the sport's other counting stats and plus-minus where the sport keeps it) and the play-by-play with its clock, so runs, lineups and the closing minutes can be told from the record. With web access it comes from the league's, teams' or organiser's own pages, with the official record and its times. Without it, the assistant asks the user for the participants and the result, and reads the rest from the footage: name captions for who is who, the score or clock graphic for when.
3. The assistant should log the footage (shot-logging) with two questions of its own: whether play is live, stopped, a celebration or reaction, or not play at all; and which side fills the shot, by colours read from a frame where a player's name is captioned.
4. The assistant should write the script, or check the user's, against the record and the footage. The script tells the individual story as well as the team totals: who played well and who hurt them, with each player's line and plus-minus, and the minutes in which a game turned with who was on the floor. A real person on tape (a press conference, an interview, a player on the court after the game) is a sound bite the script leaves a gap for: the voices stop and the clip plays with its own sound. The on-screen score or clock ties a moment of footage to the record, and a change in the score is the proof that a scoring play is in that stretch. A line the assistant wrote that the footage contradicts is corrected before any voice is made; a line in the user's script or recording is reported to them.
5. The assistant should make the spoken track: the user's recording, or `create.voiceover` (up to 5,000 characters a file). A longer narration, or two hosts with one file per turn, is laid in order on one audio track of the timeline the picture will be built on. Each file starts where the one before ends by its own length (`media.get` `duration_seconds`), and its line times come from `media.analyze` `transcript` on it: a voice generator's own timestamps leave out the laughs, sighs and pauses it adds, so a track placed by them overlaps and cuts off line endings. A sound bite sits in its gap between two files, its own sound brought up to the voices' loudness (measured as the QA skill does), and the footage's sound is turned down under the voices.
6. The assistant should cover the spoken track (b-roll-coverage).
7. The assistant should check the cut (the QA skill), then hand it over with its paper edit, the stand-ins named.

## Decision table
| Situation | The assistant should |
|---|---|
| Music carries the piece and no one narrates | make-a-highlight-reel |
| No official record can be read | Take times and scores from the on-screen graphic alone, and say so with the script |

## Required behavior
- The footage is logged before the script is final.
- No number is spoken that the record or the footage contradicts, unless the user was told.
- The cut is delivered with its paper edit.
