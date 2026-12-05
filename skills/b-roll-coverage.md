---
name: b-roll-coverage
description: B-roll coverage with cuttingfloor - cover a spoken track with footage so that every line of a narration, or every topic of a conversation between two hosts, plays over footage of what is being talked about (the person named, the action described, the number quoted), chosen from anywhere in the footage instead of taken in its own order. Use for a narrated recap, an analysis or podcast-style video over footage, a documentary or explainer with a voiceover, or when someone says the picture does not match what is being said, "show him when we talk about him" or "the video is not synced".
version: 1
type: playbook
source: system
author: Ken Wiltshire
related: shot-logging:prerequisite, speed-ramping:related, how-to-qa-a-video-or-image-edit-before-delivery:related
---

# B-roll coverage

The spoken track drives the timing and the picture illustrates it. The paper edit, a table of what is said, the footage under it and why it fits, is written and checked before anything goes on the timeline, and the timeline is built from that table. The technique ends with two things: the timeline and its paper edit.

## When to use
- A recorded narration or conversation, and footage to put under it.

## Prerequisites
- The cuttingfloor MCP server is connected.
- A shot log of the footage (shot-logging).
- The spoken track with its word times: `media.analyze` `transcript` on the recording, or on the timeline that holds it when it was laid out from several files.

## Steps
1. The assistant should split the spoken track into beats from its word times. A beat is a stretch about one thing: in a narration, a sentence or clause; in a conversation, a topic, which may run across several turns of both voices. Each beat starts and ends in a pause between words, on a frame.
2. The assistant should write what each beat needs on screen in one short phrase: a person, an action, a fact (a number on a scoreboard, a figure on a slide) or a mood (a crowd, a reaction).
3. The assistant should find candidates for each beat, in this order: the log's words (a name or the word for the action marks a window from about 5 s before to 5 s after it), then the log's labels (close shots first), then `media.seek` in plain words. Footage comes from anywhere; its own order matters only when a beat is about the order. Each stretch of footage is used once.
4. The assistant should vet the candidates by eye on `render.frames` sheets of the media, 8 or 9 frames a sheet so on-screen text can be read. Text on screen is the proof of who and when: a name caption, a score or clock graphic, lettering on clothing. In edited footage the words can run several seconds ahead of or behind the picture they describe, so the words narrow the search and the picture decides.
5. The assistant should write the paper edit as a table: beat, track time, media, source time, what is on screen, why it matches. Track time is written as a line of the spoken track plus an offset into it (the line's start from its word times), and each clip runs until the next row starts. A re-recorded or retimed voice then needs only the new line times: the picture is rebuilt from the same table and stays in sync. A beat with nothing that shows it gets the closest true picture (the same person at another moment, the reaction to it, a graphic made from the fact), marked as a stand-in.
6. The assistant should build the picture from the table with `edit.batch` (up to 200 edits a call): a `clip.add {at_seconds, source_in_seconds, source_out_seconds}` per row, on the timeline that already holds the spoken track, or on a new one with the spoken track added on its own audio track. Where a beat describes one action, the clip is placed so the action lands on the word that names it, and a run of beats about one action stays on one continuous clip. The picture track has no gaps: where the voice pauses between files or around a sound bite, the clip before runs on to the next one.
7. The assistant should check the cut against the table: `render.frames` of the timeline at the start, middle and end of every clip, each compared with its beat. A clip whose picture does not show what is said is moved with `clip.replace {media_id, source_in_seconds}` and checked again.
8. The assistant should turn the footage's own sound down under the voice (`audio.set_gain`) until speech in it cannot be made out, about 20 dB under the voice, checked the way the QA skill measures a voice against the rest of the mix.

## Decision table
| Situation | The assistant should |
|---|---|
| A beat names someone who appears only in wide shots | Use the wide shot the words place them in, or a close shot of them from another moment |
| A beat quotes a number | Use footage whose on-screen graphic shows that number |
| The footage contradicts a number in the user's script or recording | Keep the true picture and report the line to the user |
| A beat is longer than its best shot | Add more footage of the same subject |
| Two hosts go back and forth on one subject | Hold the picture on the subject; change it when the subject changes |
| A line tells the viewer what to watch ("freeze it", "slow it down", "run that back", "look at his feet") | The picture does it on that word: a freeze (`clip.set_speed` at about 0.05) or slow motion (speed-ramping) from the line's start, a rewind (`reverse`) then the play again, and a push-in on the thing named (`clip.set_transform` scale and position keyframes across the clip) |
| A line quotes a number or a person off screen | A text card on a video track above the picture (`title.add`), from the line that says it, held while it is said |
| Several source files | Cast from all of them; the media is a column of the table |

## Required behavior
- Every clip on the picture track traces back to a row of the paper edit.
- Every row of the paper edit was looked at on a frame sheet before it was built.
- A stand-in is marked as a stand-in in the table.
