---
name: shot-logging
description: Shot logging with cuttingfloor - turn long footage (a broadcast, an event, an interview, a stream, raw camera footage) into a shot log, one row per shot of a few seconds with its times, the words spoken over it, the shot size and the answers to whatever the job needs to know about what is on screen, so a later edit finds footage by what it shows instead of by where it sits in the file. Use before covering a voice track with footage, before cutting a reel or clips out of long footage, when someone asks to catalog, index, label, tag or log footage or to "chop the film into snippets", or when an edit keeps showing the wrong person or moment.
version: 1
type: playbook
source: system
author: Ken Wiltshire
---

# Shot logging

A shot log is a table of the footage: one row per shot, each holding facts about what is on screen and what is said over it. An edit is then a lookup, not a walk through the file. The log records what is there; whether a row gets used is the edit's decision, so one log serves a narration, a podcast, a reel or a Short.

## When to use
- Long footage, and one or more edits that have to find particular people, things or moments in it.

## Prerequisites
- The cuttingfloor MCP server is connected and the footage is imported.
- The job's questions about the picture, if it has any beyond shot size (which side fills the shot, whether play is live, speaker or slide).

## Steps
1. The assistant should start the two analyses the log is built from, together: `media.analyze` `scenes {threshold: 10}` and `transcript {model: "small"}`, since names are a log's search keys and the default model garbles or drops more of them. One `job.get {job_ids}` waits for both.
2. The assistant should make the rows in its own arithmetic: one per shot between scene cuts, any shot longer than about 5 s split into pieces of 3 to 5 s. Each row has an id, its media, a start and an end in media seconds, and the transcript words whose middle falls inside it. Footage with no speech has rows with no words.
3. The assistant should write the picture questions as `choice` questions, each with an option for "none of these": shot size always (close on one subject, a few subjects, wide, or no subject at all: a crowd, a graphic or text card), then the job's own. Whatever a question depends on (which colours a side wears, what a product looks like) is read first from a frame where it is named on screen, with `render.frames`, and given in `state`. It is read, never assumed: one wrong assumption mislabels every row.
4. The assistant should label the rows with `media.analyze` `look`: `at_seconds` holding the middle of each row, up to 600 rows a call, the same questions and `state` on every call. A long result comes back as spans; `media.get {include: ["look"]}` has every frame's answers.
5. The assistant should assemble the log as JSON or CSV: id, media, start, end, words, shot size and each of the job's answers. It is the assistant's working document for the edits that follow.

## Decision table
| Situation | The assistant should |
|---|---|
| A `look` answer has low confidence | Reword the question to say what shows, or read that frame with `render.frames` |
| A name or a number is needed for a row | Read it on a `render.frames` sheet of 8 or 9 frames when an edit picks the row; a `look` answer does not read small text or numbers on a wide shot |
| Several source files | One log, with the media on every row |
| No speech in the footage | Rows without words; add the questions the edit will search by, and find moments later with `media.seek` in plain words |

## Required behavior
- Labels are facts about the footage ("wide, play live, the home side"), never uses ("filler", "highlight", "worth keeping").
- A label says only what one frame can show: the shot size, who or what fills it, text on screen. What happens in a row is read from its words by the edit that uses it.
- Every row keeps its source times, so an edit can still run in the footage's own order.
