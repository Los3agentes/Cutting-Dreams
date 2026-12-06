# cuttingfloor

## 0.87.1

### Patch Changes

- cdc4381: The REST API (/v1) takes Kazi's token for its own address, and a release through Kazi states its price in the `ai-apifunnel-credits` header.

## 0.87.0

### Minor Changes

- b5bb326: Kazi calls cuttingfloor as a first-party server: its signed assertion acts as the cuttingfloor account with the person's verified email (found, or made), so their library and history are the same as in ChatGPT or Claude. Removing a watermark through Kazi is charged in Kazi's credits: export.release spends nothing here and states the price in the result's `_meta["ai.apifunnel/credits"]`, and Kazi's results carry no final link or cuttingfloor credits.
- 70ab20d: The account activation step is gone: there is no credits.claim tool, no `claim_required` refusal and no welcome asking the assistant to activate, so every tool works straight away. New accounts still get their free credits on their first signed-in call. The onboarding sample shelf it picked from goes with it, as does the demo clip the Kazi sign-up hand-off put in a new account's library. The admin API (1.13.0) drops `use_case`, `use_case_at`, `use_cases` and `sample`.

## 0.86.5

### Patch Changes

- 1981f6f: An account's first tool use (`first_tool_at`, the admin API's "used a tool" and a referral's used_a_tool) no longer counts credits.claim: Kazi claims on its own as a site sign-up arrives, so accounts that never asked for anything read as having used the editor.

## 0.86.4

### Patch Changes

- 7ccd876: Site: Sign out moves from the account bar's right end to beside the email on the Account page, so a tap meant for "Your account" can't sign people out, and the bar no longer runs off a phone's edge.

## 0.86.3

### Patch Changes

- 011f029: Site: a signed-in visitor's nav shows "Your account" instead of "Start free"; on the signed-in pages Account takes the button's place and Sign out becomes a link, so a second tap after Start free no longer signs people out; app names are kept out of browser translation.

## 0.86.2

### Patch Changes

- fc9fe7e: A video frame asked for where only the sound runs on (media.analyze look, media.seek, judge.ask) is a black still instead of failing the call, and look's warnings name those times. A time inside a last frame that holds longer than a second shows that frame.

## 0.86.1

### Patch Changes

- 29f7b37: media.seek and media.analyze look and colour sample a video up to the end of its picture, not the end of the file. Sound often runs a little past the last frame, and a sample falling in that tail failed the whole call with "No picture at N s". A time inside the last frame now shows that frame, and the hint names picture_seconds.

## 0.86.0

### Minor Changes

- 86ed35b: Every tool call carries the contract key from the tool list the app holds. A call from an out-of-date tool list (another key, or none) is refused with `tools_outdated` and asks the user to refresh the cuttingfloor connection, so a change to the tools never runs with an old caller's arguments.
- 1dc8200: Breaking: the facts tools name every time with its unit, the same way they take one. A window to read is `start_seconds`/`end_seconds` everywhere (`media.analyze`, `media.get`, `media.seek`, `media.listen`, `media.search`, `media.correlate`'s `a`/`b`; was `from_seconds`/`until_seconds`/`to_seconds`). Facts found at a time read the same: transcript words, speech spans, speaker turns, silences, notes, sound and seek matches are `start_seconds`/`end_seconds`; frames, track points, onsets and seek samples are `at_seconds`; beats are `beat_seconds`/`downbeat_seconds`, scene cuts `scene_seconds`, `sound_end_seconds`, and a render's `origin` gives `start_seconds`/`end_seconds` flat. `caption.add in_clip` takes transcript words with these names, so they go in as `media.analyze` gives them. Analyses stored before this release read back with the new names.
- 88d460c: Breaking: times and spans are flat arguments, with one name per concept in what tools take and return. `clip.add` takes `source_in_seconds`/`source_out_seconds` or `source_words` (no `source` object); `range.lift`, `range.extract` and `export.video` take `start_seconds`/`end_seconds` (no `range` object); `create.lipsync` takes `start_seconds`/`end_seconds` and `audio_start_seconds`/`audio_end_seconds`; speed ramps use `at_fraction`; fades are `fade_in_seconds`/`fade_out_seconds` in `audio.fade` and `timeline.get`. `qa.check` is removed: `media.analyze` on a `timeline_id` measures the edit as it plays, and `export.video`'s `frames` is counted in the file. `timeline.get` gives a clip's level as `gain_db`, as `audio.set_gain` takes it. Every time parameter's description says what it is measured from: the timeline, the clip start, the media or the score.
- e7c87a0: Breaking: every time a tool takes or returns is seconds, with the unit in the key (`at_seconds`, `to_seconds`, `duration_seconds`, `source_in_seconds`/`source_out_seconds`, `start_seconds`/`end_seconds`, keyframes `at_seconds`), landing on the nearest frame of the sequence. The frame keys are gone, `render.frames` takes `at_seconds`, and `media.seek`/`media.listen` no longer return `frame`. A key a tool does not take is refused instead of ignored. Timeline documents saved from `timeline.get` before this release don't load; apps refresh their cuttingfloor connection to get the new tools.

## 0.85.2

### Patch Changes

- fa0aa6f: The editor view keeps its own height in an app that only caps the frame. In Claude it opened 5,000 px tall, mostly empty, with the video and the timeline screens below; it is now as tall as the editor. Under a cap shorter than the editor it still lays out to the cap, so the picture shows whole.

## 0.85.1

### Patch Changes

- 42f8aa4: media.upload describes its link in plain words (a private link for one upload), so ChatGPT no longer flags it as suspicious.

## 0.85.0

### Minor Changes

- 4bac186: Share many sounds in one go and send them as a .zip: `sounds.share` and `sounds.unshare` take a list (each sound answered on its own; long lists run as a job), a sent .zip is unpacked into its files, each an upload of its own, `media.list` pages uploads, and the 30-a-day limit on sharing is gone.

## 0.84.0

### Minor Changes

- 045d4a0: An assistant can share a sound for its user: `sounds.share` publishes one of their sounds (media, or a file they sent) as a community sound, and `sounds.unshare` takes it down.

## 0.83.0

### Minor Changes

- 0b96dcd: Captions can be made from a clip's transcript by word range: caption.add in_clip takes segments as transcript_words [i, j], and the server fills in the text and word times, so the agent never writes the words out.

## 0.82.1

### Patch Changes

- f3f480c: A long recording with loud and quiet stretches (a game with a roaring crowd) is transcribed whole: before, whisper could miss a quieter opening and repeat one made-up line for minutes.

## 0.82.0

### Minor Changes

- 0e31c0b: A Kazi demo hands a new sign-up the clip of the demo they came from, and a demo clip anyone imports (a guest, a new sign-up or an existing account) comes already analysed from the demo account's copy.

## 0.81.13

### Patch Changes

- ae92126: ChatGPT and Claude Code show their assistant only the structured result, so a watermarked file's note now says there what the Markdown says: ask the user which copy they want, the final copy without watermark first (no QA required, its price and their credits), then the free review copy with watermark (cuttingfloor's logo on the picture) with the QA step. The note and its links come first in the structured result, and job.get gives the job's result straight after its status.

## 0.81.12

### Patch Changes

- b752a61: A finished export now reads to the assistant in plain words (Markdown) instead of a JSON dump: ask the user which copy they want, the final copy without watermark first (its price in credits and what they have, no QA required), then the free review copy with watermark (cuttingfloor's logo on the picture), with the QA step under it. Every other fact follows under "May also be relevant". The structured result is unchanged.

## 0.81.11

### Patch Changes

- 2bddc83: The admin API's account list answers in seconds instead of almost a minute: each account's files are checked for the watermark together, from the records already read, instead of one file at a time. Listing accounts no longer counts as a use of their media, so it keeps no file past its 7 days. The account list is refreshed from WorkOS behind the answer once it is a minute old, so only the first call waits for it.

## 0.81.10

### Patch Changes

- 993885d: Skill search always returns every skill ranked by fit, with no score deciding whether one "matches"; the welcome after activation names the three best-ranked. `media.analyze` sounds and speech take `include`, so an agent can ask for the spans without every per-frame probability.
- 3091b11: Crop can now be given in fractions of the source picture itself (`of: "source"`), so a box read off a full-size frame, such as a facecam in the corner of a gameplay recording, crops exactly whatever the fit, size or frame shape. The usual crop is unchanged. The placements an edit reports now also show the right visible area for a crop or mask on a picture stretched to fill the frame or pinned to four corners.
- 6415606: `media.analyze` kind `sounds` is going on 2026-12-13: `media.listen` finds any sound described in words. Its results now say so. `media.listen` results stay small on long files: the scores come back at a coarser step, and a shorter stretch gives the detail.

## 0.81.9

### Patch Changes

- a549e31: Skill search and account activation ask for the request in English, so a request in Portuguese, Spanish, Russian or Greek finds the right skill.

## 0.81.8

### Patch Changes

- d371e85: A split-screen skill: a facecam across the top of a Short with the game below, or any two parts of a picture in their own panels, placed with one transform each and no crop.

## 0.81.7

### Patch Changes

- e131946: Skill search finds the right skill more often: each skill is searched by its sentences and "When to use" lines, a search with no clear match lists every skill best fit first, and skills that clearly fit count as matches. The talking-video, Shorts and caption skills say to give the caption style on every caption call. `media.analyze sounds` results stay small, with every frame kept with the media.

## 0.81.6

### Patch Changes

- f297c57: Buying credits: the checkout page says cuttingfloor, Stripe emails a receipt, and paying with Link saves it for one-click buys and automatic top-up. The account page no longer times out for accounts with a long history, and removing a saved provider key takes it out of the account.

## 0.81.5

### Patch Changes

- 3dfb8b0: Play-along, from the phone app's review of the take boundary:

  - A recording redone after a failed send is the one that is placed. Sent to the same upload, the second recording was answered "already complete" and the first was placed where the second was played. `record.session` now answers the `upload` the next recording goes to, a new one once the last holds anything, and `record.take` takes only that upload.
  - A recording that cannot be a take is refused while the session is still open: one that ends before the loop starts, and one that runs past the last pass. The passes a recording spans are counted from the recording.
  - The loop is found in a take from a microphone that stops at 8 kHz, where it was not found at all.
  - A take whose placing could not begin is started by the repeat of its send, where it was answered ok and never placed.
  - Over 2,000 taps is refused as a limit, like the others; a WAV header cut short is a refused file, not a server error.
  - In the view: a take ends when the sound starts going out another way.

## 0.81.4

### Patch Changes

- 8e49b16: Play-along: `record.session` now says where a take ends (`limits`: passes, taps, seconds of microphone), and the view stops at each of them. A pads take over 2,000 taps was refused whole when sent; it now ends by itself at the limit. A delay measured by tapping along is dropped when the sound starts going out another way (headphones unplugged), where it was kept and moved every later tap.
- 3ea45ff: score.record: the loop is found in a microphone take recorded over a speaker with a voice or room sound on top. The check compared the take and the loop in the speech band, where the performance and the room are loudest, and placed the loop wrongly (1.97 s out on a real take). Both are now divided by the recording's spectrum first, at a higher sample rate, so the bands where the loop stands clear decide the match.

## 0.81.3

### Patch Changes

- 92b7d8f: Two new starter clips for new accounts: travel clips with no sound, for a task about making music for a video, and a hummed tune, for a task about turning a tune into music.

## 0.81.2

### Patch Changes

- 909cf39: Play-along: a take left running ends within what is accepted. The view stopped a moment after the last pass ended, so a microphone take run to the end spilled into one more pass and was refused when sent. It is now cut at the end of the last pass (or at the longest a recording may be), a touch after that is not part of the take, and the view says the take reached its end.

## 0.81.1

### Patch Changes

- eecd7c2: score.set_device changes one setting of a sampler without its media being named again: the call was refused with "No media" unless media_id was repeated.

## 0.81.0

### Minor Changes

- f988269: media.listen and media.seek take min_seconds (only runs at least this long) and include (which parts come back). Left out, the result is as before. media.listen's result says so when most runs of a sound are very short, the sign that the sound is there most of the time.
- a6a95e2: A result that shows a web view can say an app may show its own built-in version instead: native_view {component, version}, read by apps and matched exactly. media.upload and score.record carry it. media.upload takes record: true when the file wanted is a recording the user makes now; the box then leads with Record.
- a6a95e2: render.spectrogram and render.notes: pictures of sound for an agent that cannot hear. A spectrogram of any media or of a score, on a pitch scale with a row per semitone, note names up the side and bar lines; and a piano roll of a score's notes on the same axes, one colour per part, so the two can be compared row for row.
- 68458e8: Record in the upload box, on the page its link opens and on the upload page: record from the microphone, listen back, record again, send. Nothing leaves the device until Send, and the recording is staged exactly as a chosen file is. The box declares the microphone (`_meta.ui.permissions.microphone`); where a chat app does not grant it, the box says so and opens the upload page in the browser, which records to the same upload. media.upload's description says the box and the page record.
- 829fe62: score.record: the user plays a layer over a loop of a score, tapping pads or recording the microphone, in a view in the chat (ui://cuttingfloor/record) or on the page its url opens. It returns at once with a job_id; the take arrives through job.get as a new score and a region on the part, every tap at the exact beat it was played on and a recording placed on the beat that was heard, with the delay the device corrected. The agent names the pads, and gives the strength and the length a tap is stored with, since a phone measures neither. The phone app plays the same take natively through POST /v1/record.session and POST /v1/record.take.
- a6a95e2: Music is made here: score.render turns a score, or a range of it, into audio media for a timeline, with its loudness, any clipped samples, the parts that sounded, where each bar starts and, with tail_db, where the sound ends. The same score and range give the same audio. The engine is cf-music (Tracktion Engine, in the image): a sampler that plays any media, a synth, 18 named instruments and four drum kits (MuseScore General SoundFont, recorded so the loudest note peaks at -12 dBFS), and nine effects with real filter slopes and a true-peak limiter. The server's instructions name the score tools in place of "Music isn't made".
- 0babd42: Scores: music made in layers, a new document beside the timeline. 28 score.\* tools create, read, load, diff and edit one (tempo and meter maps, markers, parts, instruments and effects from a device registry, notes, notes and audio regions with mirrored copies, automation, sends), score.batch runs many edits in one call with $refs, and video://catalog/devices lists every instrument and effect with its params. Every position comes back in beats, seconds and frames, and every position argument takes seconds instead.
- b14e26c: media.analyze measures more of any sound, by signal math: onsets (every step where the level rises by your threshold_db over the step before, with the rise, the level and its share of low, mid and high), notes (the notes one voice or instrument plays or sings, with Hz, note name, cents and level, in beats with a tempo), key (a score for each of the 24 keys and the strength of each note name) and spectrum (third-octave bands from 20 Hz to 20 kHz). loudness with every_seconds also gives the level on steps; beats also gives tempo candidates, a fitted tempo and bar candidates; transcript also runs on a timeline's mix. Calls without the new arguments return what they did.

### Patch Changes

- 2d9d499: A browser's own recording imports: MediaRecorder's WebM (Chrome) states no length in its header, so its length is read from where its last packet ends, and edits and exports read a copy that states it (conform reason `duration`). MP4/AAC (Safari, iOS) and Ogg/Opus (Firefox) recordings already imported as they are.
- a6a95e2: The QA skill has a branch for music made in a score, which cannot be heard by the agent that made it: read it back with measurements (clipped samples, the tune's notes, its hits against the picture's moments, the words of the mix under it). Every score.render result names the skill. An expired timeline's message now says timelines are kept 7 days, not 24 hours.
- 71f02c8: media.listen and media.analyze sounds no longer break a long sound's run at 10-second marks: the detectors' 10-second windows now overlap by half and each gives its middle, so no frame is scored at the edge of its window unless it is at the edge of the sound.

## 0.80.1

### Patch Changes

- a691cf5: The watermark card's cuttingfloor.ai is larger; the MCP address moves beside the apps it works in.

## 0.80.0

### Minor Changes

- 7f01371: The review copy's watermark is one translucent card ("AI video editing, solved." with the site, the MCP address and the apps it works in) that drifts slowly across the picture and bounces off its edges, changing size, tilt, speed and angle at every bounce on a path made fresh for each file.

## 0.79.2

### Patch Changes

- a985fa0: Media a create.\* job was making now says failed, with the job's error, when the job fails, instead of staying importing for good.

## 0.79.1

### Patch Changes

- 59af523: The football tribute demo and its onboarding clips no longer show any sportswear or sponsor logos: the sideline clips were made again in a plain kit and the tribute re-cut from them.

## 0.79.0

### Minor Changes

- 563502d: cuttingfloor has its own staff admin. `/admin` on the site lists every account with search (email or id) and sort (newest, last active, credits, exports); `/admin/<account id>` shows the balance and every ledger entry, purchases, exports and releases, recent tool calls and errors, clients, referral and what we know of Kazi, with a form that adds or takes away credits with a reason. Staff are the accounts the server's rights table makes admins; anyone else gets a 404. The admin API (1.12.0) gains `POST /admin/v1/accounts/{id}/adjustments` (an `adjust` entry with the admin's id and reason, idempotent by the caller's id, never below zero), `GET /admin/v1/accounts/{id}/ledger`, and `q` and `sort` on `list_accounts`. The site calls it server-side with its own key for the signed-in admin; no key reaches the browser.
- 4567194: cuttingfloor keeps its own credits. Balances move from Kazi's shared ledger into cuttingfloor's own credit ledger (`credit_accounts` and `credit_entries` in the record database): every change is an entry written once by its id, a clean copy is spent once and never past zero, and the balance always equals its entries. Our Stripe webhook credits packs and takes back refunds (only `metadata.app = cuttingfloor` payments), the account page credits a checkout as it returns, and automatic top-up runs here again. The Cutting Floor AI app's credits and App Store purchases are served on `POST /v1/credits.get` and `POST /v1/credits.apple`, with App Store Server Notifications at `/apple/notifications`. Tool activity is no longer sent to Kazi. `scripts/ledger-opening.ts` carries Kazi's hand-off over at the cutover and `scripts/ledger-reconcile.ts` checks it. The privacy policy names who keeps credits now.

### Patch Changes

- 64118d5: The dance demo is new: one routine filmed from six angles in a parking garage at night, cut on the hits of an original beat, and the dance onboarding sample is its six takes.
- 24ce700: Three new onboarding samples: tasks about screen recordings (app and website walkthroughs, tutorials recorded on screen, SaaS demos) now start with a screen recording of a made-up app, gameplay montages and game edits with no facecam start with six clips of a made-up action game, and event highlights (award nights, galas, weddings, toasts, parties, graduations) start with phone clips of a community awards night, instead of Big Buck Bunny or the gaming stream.
- 9c01825: A sports tribute demo on the site, made from six sideline phone clips of a local club's number 9 into a vertical tribute with slow motion on the goal, the music dropping as it goes in, a crowd roar, a big-night grade and her name and number, and a match clip in the onboarding samples: tasks about sports highlights and tributes, player or team montages, fan edits, season recaps, goals and game-winners in slow motion or highlight reels for scouts now start with six sideline clips of a women's football striker instead of Big Buck Bunny.

## 0.78.0

### Minor Changes

- aad9c84: Every account has its own link, cuttingfloor.ai/r/<code>, with a code made from the account id alone. The link opens a page of what cuttingfloor makes, with sign-up, and leaves the same 30-day cookie a tagged link does; a sign-up through it keeps the code as `referred_by`. A file's watch page shows "Made with cuttingfloor" with its owner's link. The admin API (1.11.0) gives each account a `referral`: its code and link, the code and account that brought it, and how many people its link brought who signed up, ran a tool and started an export. The privacy policy names the referral code and who referred whom. Nothing in the tools, their results or the chat views changes.

## 0.77.11

### Patch Changes

- b9fb2db: Inside ChatGPT, the player's link for a user short of credits is "See pricing" to the pricing page instead of "Get credits" to the account page, as ChatGPT's plugin rules ask; other apps keep "Get credits". The privacy policy names the task given when an account starts, messages to the team and the tool call records, with how long each is kept.

## 0.77.10

### Patch Changes

- 73b182d: A kids' story demo on the site, made from six silent cartoon scenes with a narrator, a voice for each character, sound effects, light music and big captions for early readers, and a cartoon clip in the onboarding samples: tasks about kids' stories and cartoons, bedtime and moral stories, storybook and educational videos for children, or adding character voices and sound effects to animation now start with six silent cartoon scenes of a little cloud who is scared of thunder instead of Big Buck Bunny.

## 0.77.9

### Patch Changes

- ddcd315: A small business Reel demo on the site, made from a coffee roaster's phone clips with nobody talking, and a b-roll clip in the onboarding samples: tasks about Reels and TikToks from b-roll, behind the scenes and how it's made videos for a shop, or short cuts of a few clips to music now start with four shaky phone clips from a small coffee roastery instead of Big Buck Bunny.
- 5689dc4: On the 3rd, 9th and 27th tool error in a row (a success starts the count again), the error offers support.contact: it's not the assistant's fault, and cuttingfloor wants to hear the tooling change that would have made it work, improved the experience, or given it the context to decide more efficiently. support.contact takes that as improvement, and the admin API returns it with each message.

## 0.77.8

### Patch Changes

- 827b2d4: A copy exported for the user to review carries qa_note: check it against their request with the QA skill before it goes to them (not on mp4_h264_fast, the assistant's own preview). The server instructions and export.video's description say the same. The watermark note no longer carries it, so the nudge does not depend on the download gate.
- e1bb479: A before-and-after client testimonial demo on the site, in Spanish with Spanish subtitles, shown first on the Spanish guides, and a client testimonial clip in the onboarding samples: tasks about customer testimonials and reviews for a small business, before and after reveals, or photos over a client's voice now start with a happy customer's phone video and the before and after photos of her kitchen instead of Big Buck Bunny.

## 0.77.7

### Patch Changes

- 73d2479: A background swap demo on the site, and a talking-to-camera clip in a messy room in the onboarding samples: tasks about removing or replacing the background behind a person, a green screen without a green screen, a clean studio or black backdrop, or blurring a messy room now start with a creator's own phone video filmed in a cluttered bedroom instead of Big Buck Bunny.
- 096e6b8: The QA skill names the tools it runs (qa.check and its speech, black and silence settings, render.frames, timeline.diff, audio.set_master), and exports, created files, full-size frames and qa.check results point to it: check the work against the user's request before it goes to them.

## 0.77.6

### Patch Changes

- 3e951a9: A QA skill, qa-a-video-or-image-edit-before-delivery: the acceptance list written before any output is looked at, the technical envelope measured, frame integrity, speech at every cut, loudness against the delivery target, captions and on-screen text checked, then rendered frames judged, so an edit is only delivered with its evidence.

## 0.77.5

### Patch Changes

- 96e65af: An AI short film demo on the site, and AI-generated clips in the onboarding samples: tasks about Kling, Runway, Sora or Veo clips, AI short films and trailers now start with six AI clips of a lighthouse keeper on a stormy night instead of Big Buck Bunny.
- 74650ba: A cinematic car edit demo on the site, and a car clip in the onboarding samples: car, motorbike, action and cinematic tasks now start with five phone clips of a car on a coast road instead of the dance takes.
- de95918: A lyric video demo on the site, and an original song in the onboarding samples: tasks about lyric videos and lyric Shorts, words on screen in time with a song, karaoke-style text, and music promos and song teasers for an artist or band now start with a singer's own song played over her raw phone clips instead of Big Buck Bunny.
- b21f761: A product promo demo on the site, and product photos in the onboarding samples: tasks about promos and ads made from photos or product images, book and product launches, slideshows with a voiceover, WhatsApp Status and Instagram promos and A/B versions with different hooks now start with six photos of a pottery studio's new mugs and the seller's own voiceover instead of the product review or Big Buck Bunny.

## 0.77.4

### Patch Changes

- 9bec75b: A review copy's cards show the QR code as one way among others, joined by "or": the opening card offers asking your agent for a clean copy or scanning; the end card says the card and watermark go by asking your agent or clicking the Remove the watermark button (drawn as the page shows it), or scanning on your phone. The headline is smaller. Copies made before this get the new cards on their next download.

## 0.77.3

### Patch Changes

- b94b20b: After the watermark is removed on a video's release page (the QR code's page), the clean copy plays there right away, muted so phones allow it, with Download beside it; a still shows as a picture.

## 0.77.2

### Patch Changes

- d03c9db: job.get asked about the same running job again and again with no wait (a polling loop) is paced: after a few quick repeats each ask waits a little longer, up to 10 s, and still answers the moment the job ends. An edit.batch op whose arguments don't fit now says the op's whole argument shape.
- e86c818: Voiceovers work again on a fresh server: the voice model's source re-packed its archive, and its new checksum is pinned.

## 0.77.1

### Patch Changes

- dd160ec: Activating an account names the skills that fit the user's task (searched the way skills.search does), so the agent can read the method before it starts.

## 0.77.0

### Minor Changes

- 56d3b9d: A review copy's opening and end cards carry a QR code, with the cuttingfloor mark in the middle, that opens the video's release page on cuttingfloor.ai. Its owner signs in there, sees the price and their credits, removes the watermark and downloads the clean copy; anyone else who scans a shared video finds nothing to spend. Watermarked copies made before this get the code on their next download.

## 0.76.0

### Minor Changes

- 9e14437: Removing the watermark is priced by length and costs less on long videos: the first five finished minutes are a credit each, every minute after is half a credit. Shorts cost the same. Tool text, emails and the site say "priced by length" and give each file's own price instead of a rate.

## 0.75.1

### Patch Changes

- b693abf: The review copy's cards say "release a clean copy" with cuttingfloor instead of asking an assistant to remove the watermark; marked copies are made again with the new cards.

## 0.75.0

### Minor Changes

- d5a0dd2: A watermarked video now opens on a card saying it is a review copy (making is free, keep editing) and ends on one saying how to get the clean copy; on its watch page, the button that removes the watermark shows over the picture while the end card plays.

## 0.74.5

### Patch Changes

- 2d27c52: The sign-up handoff into Kazi activates the account with the demo clip while Kazi makes the link, instead of before, so the link comes back sooner.

## 0.74.4

### Patch Changes

- 54dd96d: Signing up through the Kazi live demo activates the account with the demo's clip already in its library, so the demo opens on it at once instead of importing it.

## 0.74.3

### Patch Changes

- 755ccfe: A Kazi demo link opened from any page, including one reached without a full page load, tells Kazi which AI app the visitor came from.

## 0.74.2

### Patch Changes

- 112f5c3: Kazi is told which AI app a visitor came from (ChatGPT or Claude), on its guest demo links and on the sign-up hand-off, so the demo leads with how to add cuttingfloor there.

## 0.74.1

### Patch Changes

- 78a71c8: A URL another account already imported, with the same bytes, is ready sooner: the server copies the proxy and measurements it already made instead of making them again.

## 0.74.0

### Minor Changes

- 09abda6: Signing up on cuttingfloor.ai now opens Kazi right away, signed in with cuttingfloor connected to the new account and the live demo ready, with no guest limit. If Kazi can't open, the welcome page that connects your own agent shows as before.

## 0.73.1

### Patch Changes

- 6890f4c: The one-time storage migration (a filesystem data root into MongoDB and S3) is removed, with its script, runbook and tests; hosted moved on 2026-11-23.

## 0.73.0

### Minor Changes

- 83bc432: A watermarked file's watch page shows the price and the account's credits, with a button that removes the watermark; opening the page spends nothing, so it is the link to email. The admin API (1.10.0) gives each watermarked export its final_url beside page_url.

## 0.72.0

### Minor Changes

- fb5c452: A watermarked export, created media or frames now come as two links: `url`, the review copy with the watermark (free), and `final_url`, the clean copy. Opening `final_url` spends the file's release credits once and downloads it without the watermark; with too few credits it shows the price, what the account has and where to get more, and spends nothing. Results, `job.get` and `media.get` carry it, and the agent is told to give both with the price and the user's credits. A Tasks result's text now carries the same watermark facts as its structured content.

## 0.71.0

### Minor Changes

- 12224ce: The player and editor download a watermarked export as the final copy by default: Download final removes the watermark for its price (shown beside the user's credits) and saves the clean file, or the menu switches to the free review copy, with a short "What's the difference?". Too few credits defaults to the review copy with a Get credits link. Saves from these buttons are counted apart (`from_view` on admin API download days, 1.9.0).

## 0.70.0

### Minor Changes

- 1a55487: Community sounds: share an audio file you sent (MP3, WAV, M4A, FLAC or OGG, up to 3 minutes) as a free community sound, from the upload box in the chat, the upload page or cuttingfloor.ai/community-sounds. It is off unless you turn it on. Shared sounds are searched by words and by how they sound like the rest of the sound library, sounds.list lists them by popular (most used in edits this week) or newest, and their sharers can take them down. Anyone can report a sound; sounds several people report are held back.
- ade77ac: sounds.list: a library of free sound effects (CC0 and public domain) searched by description, matched on words and on how they sound, with a player in the chat to hear each one.

## 0.69.4

### Patch Changes

- 9cc97fd: Judgments wait as long as the judgment service's Retry-After asks before retrying a busy or failed call, instead of a fixed backoff.

## 0.69.3

### Patch Changes

- 30feb6c: A transition that can't play says how much source each clip has past the cut and the longest transition that fits on handles there, so the next try can be right.

## 0.69.2

### Patch Changes

- e572694: Storage counts only what the user sends, makes and exports: the server's editing proxies and conformed copies no longer fill an account (a 354 MB upload's 4 GB proxy did).

## 0.69.1

### Patch Changes

- 14d1744: Accounts that used cuttingfloor before activation existed are never asked to activate: no "isn't activated yet" refusal and no welcome on connecting.

## 0.69.0

### Minor Changes

- 4d9312f: A watermarked export says so in words: the copy is for reviewing, which is free; what releasing it costs; and the user's credits (`credits_left`), with the agent told to offer the release once the user has reviewed it. `media.get` says the same for a watermarked created file, and export.video's description states the watermark up front.

### Patch Changes

- 1353a33: The cuttingfloor watermark is denser: a new piece every 2.5 to 3.5 seconds, each on screen about 5, so one or two always show.

## 0.68.2

### Patch Changes

- 1792150: Admin API 1.8.0: each file says whether it carries the cuttingfloor mark (watermarked), what a clean copy costs (release_credits), when one was taken (released_at), and its watch page (page_url), so follow-up email can be written from the account alone.
- 962e3c9: Everything says watermark: exports download with a cuttingfloor watermark, and export.release ("Remove watermark") removes it for credits. Amounts of one credit or less read "credit" (0.75 credit). A day's download record names the earliest request's client even when a later request is written first.

## 0.68.1

### Patch Changes

- 4fa0a4e: Credit balances read in hundredths, so a quarter-credit balance shows as it is and covers a watermark-free copy of that price.

## 0.68.0

### Minor Changes

- de60bd6: Making is free: imports, edits, analysis, exports, create.\* and judgments no longer spend credits, and credits never stop work. Exported video, GIFs, images, created clips and full-size frames download with a cuttingfloor watermark until the user removes the watermark with the new export.release tool (also on /v1): 1 credit per finished minute, in quarter-minute steps, once per export. Results, job.get, media.list and media.get say watermarked and release_credits. Audio, text and project files, uploads, files made before the change and given plans are never marked. credits.claim is now "Activate account", and new accounts start with 3 credits. Downloads and releases are recorded, and the admin API lists them.

### Patch Changes

- 3e0834a: The spend-credits-wisely skill is gone: making is free, so no job needs to plan around credits. Skills that listed it as a prerequisite no longer do.

## 0.67.4

### Patch Changes

- 9bbc974: An account's tool calls are refused with `claim_required` until it claims its free credits with credits.claim, at most twice; after that they run. credits.claim and support.contact are never refused, and apps on /v1 are not gated. This replaces the note on the first tool result.

## 0.67.3

### Patch Changes

- 97d76e5: Only an account's first-ever connection counts as having had the free-credits welcome; accounts that connected before (hosts may keep old instructions) get the note on their first tool result. Apps calling /v1 don't use it up, and the admin API's `use_cases` includes claims from before tasks were kept.

## 0.67.2

### Patch Changes

- a3ad451: A connection handed the free-credits welcome counts as the account's one word about them, so its first tool result doesn't repeat it.

## 0.67.1

### Patch Changes

- a142cfd: An account's first tool result now says its free credits aren't activated yet and how the assistant activates them, once ever. Each credits.claim call's task is kept, not only the first, and the admin API (1.5.0) lists them all as `use_cases`.

## 0.67.0

### Minor Changes

- c6cc682: Hosted can keep its files in an S3 bucket (`CUTTINGFLOOR_BLOBS=s3`): downloads and playback redirect to the bucket, uploads stream through the server into it and can be sent as numbered parts, several at once. The default (files on disk) is unchanged.

## 0.66.0

### Minor Changes

- c2c140a: Self-hosting on more than one server: set `CUTTINGFLOOR_URL_SECRET` (32 bytes or more, base64) and every server signs and opens the same download, watch and upload links. Unset, nothing changes: the server keeps its own key in `secret.key` under the data root.

## 0.65.1

### Patch Changes

- 2de451b: The new-connection welcome asks what the user wants to make before claiming, so the sample fits and the claim follows their answer.

## 0.65.0

### Minor Changes

- 3bae00b: A sound effects pack: 22 meme and hype sounds (boom, whooshes, airhorn, record scratch, fail buzzer, sad trombone, ding, pop, glitch and more), CC0 or made by cuttingfloor, listed at video://catalog/sound_effects and imported by url.

## 0.64.0

### Minor Changes

- b02a524: credits.claim shows the sample that fits the user's task (a gaming stream, a podcast, a product review, a listing, a talking head, dance takes or Big Buck Bunny), picked by Jev, with a first edit to offer in one prompt. The admin API (1.4.0) shows which sample each account got.

## 0.63.0

### Minor Changes

- 8bfe620: Out of credits outside ChatGPT, the refusal links where to buy more. Checkout shows every payment method the account enables and prices packs in the buyer's own currency.

## 0.62.1

### Patch Changes

- d2eab9f: The new-connection welcome says what claiming brings: a sample video in the player to try an edit on.

## 0.62.0

### Minor Changes

- 63b8fef: REST: `POST /v1/floor.changes {since, wait_seconds}` waits until an account's media, uploads or jobs change (or the wait ends) and answers `{cursor, changed}`, so an app showing the files lists again only after a change instead of on a timer. Not an MCP tool.

## 0.61.0

### Minor Changes

- 8499ed0: credits.claim adds a 30-second Big Buck Bunny sample to the user's library, free, and shows it in the player, with example edits to try on it.

### Patch Changes

- 7de7cce: The connect pages say plainly who can add cuttingfloor to ChatGPT: Plus, Pro and work plans, not the free plan, with no developer mode, and a workspace admin's say-so on work plans.

## 0.60.1

### Patch Changes

- 080ba9a: credits.claim takes the task the user is looking to complete with cuttingfloor, not only video; the welcome no longer asks for a sentence.

## 0.60.0

### Minor Changes

- f9b0de4: The admin API (1.3.0): each account shows when it ran out of credits, active days and longest streak, credits spent per tool, purchases (on get_account) and every app it used. The account list gives total, pages and a next link, and jumps with page.

### Patch Changes

- 8c94a7f: credits.claim says claim throughout, and its first answer points at support.contact.

## 0.59.1

### Patch Changes

- 14b5550: A new connection is welcomed and told to claim the user's 25 free credits; once they're claimed, connections say nothing about it.

## 0.59.0

### Minor Changes

- 1e24621: The admin API (1.2.0) shows each account's support messages and what its assistants did in the last 30 days: calls, failures and jobs per tool, and the latest errors.

## 0.58.0

### Minor Changes

- 8515d4a: Two new tools on the hosted service. credits.claim activates the user's free credits, keeps one sentence on what they want to make with video, and returns their balance; it is safe to call any number of times, never changes a balance, and editing never depends on it. A connected assistant offers it when the user hasn't asked for anything yet. support.contact sends the cuttingfloor team a message about anything that failed, couldn't be done, or would help, and always answers with an acknowledgement.

  The admin API (1.1.0) shows each account's use case and when it was given.

### Patch Changes

- 4dc585c: The account page's API and admin keys: a key name, the new key in a box with a Copy button, and plain settings type.

## 0.57.0

### Minor Changes

- 4444164: Add a file without leaving the chat: media.upload shows an upload box where the person picks a video, photo or any other file and it is sent, and the library has an Add button that does the same. The upload page link still works everywhere else.

## 0.56.1

### Patch Changes

- f415351: A task's status keeps its percentage when the job's own words give the time left without one.

## 0.56.0

### Minor Changes

- dda09c3: Admin API: `/admin/v1` with its own OpenAPI spec (`/admin/v1/openapi.json`), opened by admin keys (`cfa_…`) that admins make on the account page. Admin rights come from cuttingfloor's own rights table. First endpoints: `GET /me`, `GET /accounts`, `GET /accounts/{id}`, with each account's sign-up and first-use times, last use, credits, files and when they go, and email preferences. Accounts now record the day of their latest tool call (`last_used_at`).

## 0.55.14

### Patch Changes

- 3e36b1e: A task's status message no longer says the time left twice when the job's own words already give it.

## 0.55.13

### Patch Changes

- 57d867a: The in-chat player and editor stop reading a job while the view is hidden, and read once when it shows again.

## 0.55.12

### Patch Changes

- b7e83bf: Job progress: a task now says how far along its job is in its status message ("exporting, 42%, about 1 min left") and asks clients to read it less often once it has run a while. The in-chat player and editor read a job every second for the first five, then every few seconds, and keep the bar moving in between.

## 0.55.11

### Patch Changes

- 03022f6: Long and damaged videos: media.search now indexes videos over an hour (the index failed to start, and would have run out of time), and a file that states more than can be read (an unfinished download) takes what could be read as its length, so previews, frames and analysis stop where the file does.

## 0.55.10

### Patch Changes

- ea85989: The unsubscribe link in sign-up emails now asks for a press of a button, so mail scanners that open every link no longer unsubscribe people. Mail clients' one-click unsubscribe still works at once.

## 0.55.9

### Patch Changes

- 68403d1: media.import shows the player: it follows the import and plays the file in the chat when it lands.

## 0.55.8

### Patch Changes

- 998bf7e: Skills split by technique: subject-tracking (positions over time into keyframes that follow a subject) and pan-and-scan (fill a frame of another shape by moving the crop shot by shot), and turn-a-long-video-into-shorts is now a thin composition of them with captions.
- c831583: New skill turn-a-long-video-into-shorts: find the moments, cut Shorts with the hook first, and reframe a wide video to full-screen vertical shot by shot from shot changes and face boxes in one transform, then captions and one export each.
- 042dd91: Two new skills: spend-credits-wisely (what spends credits and what is free, so a job checks its work for free and makes many outputs from one import), now a prerequisite of every skill, and shorts-style-captions (a gradient or rounded band behind word-by-word captions, from one band picture instead of one per line).

## 0.55.7

### Patch Changes

- cf78ee3: The upload pages fit phones: on a touch screen the box reads "Tap to choose…" (from your gallery or files) and looks like a button, and Resume, the nav links and Sign out are big enough to tap. Computers keep "Drop … or click to choose".
- fc0d96d: The upload page carries on a file that stopped part way: Resume sends the rest from what the server already has (after a reload, by picking the same file again). On phones the screen stays awake while sending, and a part cut off when the user switched apps is sent again when they come back.

## 0.55.6

### Patch Changes

- 9fd327a: media.import stops at a link that opens a web page (a YouTube or other video page, a private share) and says so, with how the file itself gets in, instead of failing later with "not a readable media file".

## 0.55.5

### Patch Changes

- 0d437c2: media.get now says how long the picture runs (picture_seconds), next to sound_seconds. When a file's sound outlasts its picture (or the other way round), clip.add warns which last frames of the new clip have no picture or no sound, so the agent can trim them.

## 0.55.4

### Patch Changes

- cae3e18: Old export preset names (web_1080p_h264 and the rest) are deprecated: until 2026-12-15 they still export, with a warning that names the new format and asks the user to refresh the cuttingfloor connection; from then on they are refused with the same advice.

## 0.55.3

### Patch Changes

- ec3729b: export.video takes the preset names used before v0.56 (web_1080p_h264, social_9x16_h264, review_h264 and the rest) as their format, so a client still holding its old tool list, such as ChatGPT until the app is refreshed, exports again.

## 0.55.2

### Patch Changes

- 5e52134: Clearer tool guidance from a naive-agent test: the colour temperature filter now says lower is warmer (it said the opposite), text colours say they take #RRGGBB or #RRGGBBAA, the title font field lists the installed fonts, the upload page says it takes many files at once, empty parts of a timeline are said to be black, and voice names are said not to describe the voice.

## 0.55.1

### Patch Changes

- f0dd9e2: The privacy policy is laid out by what app directories check for: the categories of personal data, the purposes, the categories of recipients, retention, and your choices and rights, with contact. It now also covers the reminder email before files are deleted (and its switch) and the search index made from your media.

## 0.55.0

### Minor Changes

- 42b79d8: File reminders: one email a day naming your files and exports that go in about 3 days or within a day, with fresh download links. Turn them off or on in the Email section of your account page.

### Patch Changes

- d69c166: Policy pages (privacy, terms, support, acceptable use, refunds) hold only their text, without the live demo strip or sign-up cards, and the privacy policy and terms say timelines are kept 7 days after last use.

## 0.54.1

### Patch Changes

- d6b24ba: cuttingfloor.ai/upload sends a signed-out visitor to sign in first, like the account page, instead of failing.

## 0.54.0

### Minor Changes

- 1bdcf68: media.search: find moments across all your media from plain words, like media.seek across every file. Pictures are judged at keyframes picked when media is imported (a new keyframe wherever the picture changes, at least every 10 s), so a 3-second moment in a long, still video is found without judging every second; speech is judged on transcripts media already has. Filters (kind, files, origin, name, length, time range) are free and cut what is judged; candidates narrows to the files that look most alike by local similarity. A search is billed per judgment (200 a credit), and one estimated over a credit returns the estimate, what makes it up and what the free filters would cut, and runs once the user agrees. Indexing at import is free and runs in the background.

### Patch Changes

- 9876d50: Model-readable text stays within app directory rules: upload links go to a new files-only page (cuttingfloor.ai/upload), the instructions no longer state a free credit allotment and say judgments spend credits too, sync. labs hints and the lip-sync models describe quality rather than plans and prices, the judgment model is named for what it is, qa.check no longer mentions a removed field, and the motion graphics skill names no other product.

## 0.53.0

### Minor Changes

- ada5d6b: Export presets name formats, not sizes: mp4_h264, mp4_h264_fast, mp4_av1, mov_prores_422hq, gif, wav and mp3 render at the sequence's size unless overrides ask for another, so nothing is scaled without being asked. Heavy runs share the server's cores, edit.batch answers with each op's ids in results only, clip.split says each piece keeps its own settings, the timeline view gives a media's exact length in frames, and make-motion-graphics speaks to motion graphics only.

## 0.52.1

### Patch Changes

- 48eae4f: The player, editor and library views show in Claude (web, desktop and Cowork) again: only ChatGPT is given a view sandbox origin, in its own format, since Claude refuses any domain that isn't its hash form.

## 0.52.0

### Minor Changes

- fc82a4e: Everything on the cutting floor, timelines and download links included, now lasts 7 days, from one constant. The server instructions keep every fact they had, said more briefly so clients read them whole. media.list pages (limit, offset, next_offset). qa.check no longer returns in_speech, which the speech probabilities beside it already give. make-motion-graphics takes its length and sizes from the request. clip.add's source range, placements for text, a linked clip.add's ids and each effect's params are described.

## 0.51.0

### Minor Changes

- 4d3c5f7: skills.search returns the skills that fit (no scores), and when none clears the match line, or with no query, a paged list of every skill to choose from.

## 0.50.2

### Patch Changes

- 09cfd3e: A running job's hint says when its media works in edits by what made it (an import while it processes, a create.\* tool once complete), and edit tools describe their result themselves instead of pointing to the server instructions.

## 0.50.1

### Patch Changes

- cc88869: edit.batch is described as what it is, a pipeline of edits in one call, and make-motion-graphics no longer asks before starting.
- b2188b1: The act-on-part-of-the-picture skill no longer matches unrelated asks such as changing a font colour.

## 0.50.0

### Minor Changes

- 2ace277: From naive agent runs: the server instructions now fit what clients read (about 4,096 characters), a whole media keeps its last part frame (a voiceover's last word is no longer clipped), transcripts can be written as a downloadable file and a stretch transcribed never replaces the stored transcript, media.list finds by part of a name, a mask on an adjustment clip is refused rather than ignored, a new skill acts on part of the picture, and clip.split, export sizing, fonts, text position and the running-job hint are described plainly.

## 0.49.1

### Patch Changes

- 83834c1: Captions keep words shorter than a frame (a quick "I" or "a"), on the frame nearest them, instead of dropping them. media.import's name, a ranged transcript replacing the stored one, what media.listen hears in speech, and qa.check's in_speech are now described.
- beb6a74: media.upload no longer needs a file name: the file the user picks on the upload page brings its own name and extension.
- ca7e446: Files sent but not imported now stay 7 days, like imported media, and their upload links work as long.

## 0.49.0

### Minor Changes

- e516c2a: One way to stage a file: media.upload. media.import no longer takes `{upload}` (it made a second staging link and imported on arrival); it ingests a staged file by its upload_id. The media.upload and media.import descriptions and the upload error hints now state what each does in plain facts, with no commands.

## 0.48.1

### Patch Changes

- 225087c: The hosted server names the upload page (your account's file drop) wherever a user's own file comes in: the media.import, media.upload and media.list descriptions, the instructions, and the hints on refused paths, failed downloads and expired uploads. media.import's {upload} source now says it is a PUT address for an agent with a shell, not a page for the user.

## 0.48.0

### Minor Changes

- f0b31a4: Every file says when it goes: media (media.get, imports, create.\* results, media.list), exports and uploads carry kept_until and an expiry sentence ("Expires in 5 days, on …"), said again as of now when a stored job is read. The keeping policy in the instructions and tool descriptions comes from the same numbers the sweeps use, and now says exports go 7 days after they finish, not after last use.

## 0.47.0

### Minor Changes

- 0ea434e: Long-running tools always answer with a job: `job_id` and `status` are always there. A job already done when the call answers (the same recipe, file or idempotency key again) comes back completed with its result in `result`, instead of the bare result with no `job_id`. Code that polls `job.get` with the returned `job_id` no longer gets a null id. `media.import` with `{upload}` still answers with the media and its upload URL, since its job starts with the PUT.

## 0.46.0

### Minor Changes

- 352a138: Visual judgments (judge.ask, media.seek, media.analyze look) are paid in credits, 200 to a credit, instead of a daily limit per plan. There is no daily cap any more: at zero credits judge.ask is refused like a job, with the same top-up hint. The account's limits no longer list judgments_per_day.

## 0.45.10

### Patch Changes

- 7ef5474: A timeline id the account never had (a typo or a made-up id) is now refused as not found, with a hint to pass the id exactly as a result returned it. Only a timeline that really expired is called expired. Files too big to import say the limit in MB or GB, and say when it is the account's storage that is full.

## 0.45.9

### Patch Changes

- a6e8a34: On a phone, the Connect box on the welcome and account pages now says which apps are added on a computer and offers Kazi or "Send me the setup" under each, as /connect does, instead of only computer steps and terminal commands.

## 0.45.8

### Patch Changes

- 6ee9bde: Opening the server address (https://api.cuttingfloor.ai/mcp) in a browser shows a page that says it goes in your AI app, with a Copy button and a link to the setup steps, instead of a JSON sign-in error. Apps still get the same sign-in challenge. Requests sent while the server restarts for a release now wait for it instead of failing.

## 0.45.7

### Patch Changes

- 8889171: Phones keep the Connect and Account links on the signed-in pages. They were hidden below 900px, so the only way between the two pages was through the home page.

## 0.45.6

### Patch Changes

- fdfefbd: The note about the sign-in warning now shows on every desktop and terminal app's setup (Cursor, VS Code, Zed, Goose and Antigravity too), and "What does this mean?" opens its own page, /sign-in-warning, instead of a section every visitor to /connect saw.

## 0.45.5

### Patch Changes

- 55da0d3: The Codex and Claude Code setup now says up front that the sign-in page warns about an app on your computer, and that clicking Allow access is expected, with a "What does this mean?" link to an explainer on /connect. Codex's copy line now runs the sign-in too.

## 0.45.4

### Patch Changes

- e19475c: An account's first-use marks no longer erase each other: an app's first request recorded its name and the first call at once, and one could wipe the other, leaving the welcome page waiting on an account that had connected. The first tool call that runs is now recorded on its own (`first_tool_at`).

## 0.45.3

### Patch Changes

- 80db4f6: Being a Kazi member no longer gives lifetime on cuttingfloor: a Kazi account starts with the same free credits as any other. Accounts that carry the lifetime plan tag keep it.

## 0.45.2

### Patch Changes

- acdb403: The pricing, connect and Kazi pages no longer say an account connected from Kazi is free for good, and free accounts can export in 4K like any other (the 1080p cap is gone).

## 0.45.1

### Patch Changes

- 42d7aba: Every sign-up email now says the account's credits as they stand: the welcome, both follow-ups and the credits reminder (free credits left, or this month's for a plan given by the month).

## 0.45.0

### Minor Changes

- e70615d: The hosted server renders motion graphics and stills in a fresh sandbox for every render, up to 5 at once on its 8 cores, instead of one shared sandbox rendering one at a time for everyone. A render that crashes its sandbox fails only itself, and nothing one render leaves behind reaches the next. A new `cuttingfloor motion-launcher` starts each gVisor sandbox and removes it after, sized from the machine's cores and memory. Exports, imports and analysis run 5 at once (was 3).

## 0.44.1

### Patch Changes

- b5e3770: A media made by create.\* is said to be usable in edits once its job completes (an import once it is processing), so agents stop sending edits before a render is done. An edit naming several media that are not in yet is refused once, naming every one with the job making it, and the hint waits on all of them with one job.get {job_ids}.

## 0.44.0

### Minor Changes

- 7f5909b: Jobs at once is no longer a plan feature: every hosted account runs up to 4 jobs at once (free accounts ran one at a time), a cap that keeps one account's burst from filling the queues everyone shares. Credits are the only free-plan limit; pricing, the account page and account.get no longer list jobs at once.

## 0.43.1

### Patch Changes

- 9838d20: The tools say plainly that cuttingfloor is a place to work, not storage: when a user counts on something staying, the agent tells them it goes on its own and offers to save finished work where they keep their files.

## 0.43.0

### Minor Changes

- 518764d: Partners can delete a user's account (`DELETE /partner/users {email, sub}`, with the partner's secret): when someone deletes their account in the Kazi or Cutting Floor AI app, their cuttingfloor account goes too, found by email or by the partner's user id, with its timelines, media, jobs, outputs, uploads, script keys and WorkOS sign-in. It answers `{deleted: true}`, or 404 `account_not_found` when there is none.

## 0.42.0

### Minor Changes

- 08c9fbe: A week after signing up, an account with credits left gets "Your cuttingfloor credits are waiting": its balance, the AI app it connected to pick up in (or Kazi, for accounts with no AI app of their own), and the MCP and OpenAPI routes for engineers.
- 751865e: Lifetime for Kazi members comes from the shared ledger: an account Kazi calls unmetered (Kazi lifetime or staff) has cuttingfloor's lifetime, 900 credits a month, and never spends from the ledger. Using cuttingfloor through Kazi, or a key Kazi's app asks for, no longer gives lifetime by itself; accounts tagged before keep it. `CUTTINGFLOOR_LIFETIME_CLIENTS` is no longer read.
- 13cc62c: Credits are shared with Kazi: one balance in Kazi's credit ledger, bought and spent on either product. Each account carries over the balance it had, every job is spent there once, and automatic top-up runs in the ledger.

## 0.41.0

### Minor Changes

- 68eb90f: Partners can get a key for each of their users (`POST /partner/keys`): the Cutting Floor AI app reaches cuttingfloor through the user's own account, found by email or made for them, without a separate sign-in.

## 0.40.1

### Patch Changes

- 1c3556d: Importing a file that is already in the account (the same URL fetched again, the same upload sent twice) no longer conforms and proxies it again: the new media shares the first one's files, previews and analyses, takes no extra storage, and either can be deleted on its own.

## 0.40.0

### Minor Changes

- f9cb24a: clip.set_transform takes `corners`: pin a picture's four corners to four points in the frame (a screen, sign or page seen at an angle), keyframable like the other fields. Crop, masks, flip and opacity still apply, and the result's placements report the corners.

## 0.39.0

### Minor Changes

- 0a02b63: New accounts start with 25 free credits (was 10), and sign-up buttons say what that buys: about 30 minutes of footage.

## 0.38.2

### Patch Changes

- 206a23c: The new cuttingfloor watermark (two triangles, a cut) on the site, the signed-in pages and the file library widget.

## 0.38.1

### Patch Changes

- 490ed8a: A new How to connect page (/how-to-connect): AI apps for creators (Kazi, ChatGPT, Claude Cowork, Codex, any MCP app) and, for engineers and builders, the REST API and MCP with an API key, with an animated picture of the three ways in. The account page's key section is now API keys, for REST and MCP.

## 0.38.0

### Minor Changes

- 729d365: Every tool is now plain HTTP too: `POST /v1/<tool>` with the tool's arguments as JSON and an account key (`cf_…`) answers its result, through the same server as `/mcp`, and `/openapi.json` describes every tool as OpenAPI 3.1.

## 0.37.4

### Patch Changes

- e049268: The sync-video-to-music skill is gone: syncing a video to music is a plain ask your AI handles with the tools, so it needs no step-by-step guide.

## 0.37.3

### Patch Changes

- 6691e8d: New skill, sync-video-to-music: how your AI cuts a video to a song (shots change on the beat or the bar, the end lands on the last hit), fits a song to a finished video (trimmed on whole bars, ending on a hit, faded out) and turns the music down while someone speaks. `skills.search` finds it for "sync video to music", "cut to the beat" and "fit music to video".

## 0.37.2

### Patch Changes

- c84fb9f: Clearer words for creators. At 0 credits the AI and the emails now say what really happens: new jobs (exports, imports, analysis) won't start until there are credits again, while editing and previews keep working. The welcome email gives the real number of free credits a new account starts with (10). Getting a file in leads with the upload link (open it on your phone or computer and pick the file), and the upload page shows sizes in MB or GB and says to go back to the chat once a file is sent. The share link says how long it works, and the AI is told to have you download what you want to keep. The in-chat views say "Your files", "Ask in the chat" and "Sent to the chat" instead of tool names. Messages the AI reads no longer point at the account page: an unverified email goes to the verification email, and the export size limit names the size and the pricing page.

## 0.37.1

### Patch Changes

- b5eb247: While the ChatGPT plugin is in review, `account.get` is off the tool list, and refusals about credits or a plan's room link the pricing page instead of the account page where credits are bought.

## 0.37.0

### Minor Changes

- 3ba815c: Credits only, pay as you go: subscriptions are gone. New accounts start with 10 free credits (accounts made before November 8, 2026 keep their 100), then buy packs ($5 for 25 credits up to $100 for 700) that never expire, in one click on a saved card or automatically when credits run low. Emails go out when credits run low and run out. New tool `account.get` returns the account's credits, warnings, top-up and the account page link. The account page shows credits left and puts uploading files right under them; uploads are counted on the site.

## 0.36.1

### Patch Changes

- fa07a4d: Account email (credits running low, a failed payment) comes from the same person as the sign-up emails when `CUTTINGFLOOR_EMAIL_FROM` and `CUTTINGFLOOR_EMAIL_REPLY_TO` are set, instead of support@.

## 0.36.0

### Minor Changes

- ce84b95: New accounts on the hosted server get a welcome email within a minute of signing up, then one follow-up a few days later: "Did it work?" if they haven't finished a first edit, "How was the first edit?" if they have. Every message has a one-click unsubscribe.

## 0.35.0

### Minor Changes

- a920a0e: The 3-day trial is now 100 free credits with no time limit. A credit is one render minute; editing and previews stay free, and every plan has every tool. Free accounts keep working after day 3, refusals and emails speak in credits, and pricing.json moves to schema `cuttingfloor.pricing/2` (`credits` replaces `render_minutes`; the `trial` plan is now `free`).

## 0.34.12

### Patch Changes

- 9e0bf32: media.analyze is marked as able to replace data: a run replaces the result of that kind stored with the media.

## 0.34.11

### Patch Changes

- 0538d28: Tool hints match what the tools do for the ChatGPT directory review: export.video and export.timeline are marked as able to replace a file, qa.check, media.seek, media.listen and media.correlate are no longer marked read-only (a long run queues a job), and judge.ask is titled "Ask questions about text or pictures".

## 0.34.10

### Patch Changes

- 63c2513: The player and editor views keep checking on an export through a dropped connection (a chat tab left in the background, a network blip) for about a minute before they show an error, and a chat opened again later says it is checking instead of showing old progress.

## 0.34.9

### Patch Changes

- 4781a0c: Demo pages link from the top down to the full editing journey: Before, your agent edits, After.

## 0.34.8

### Patch Changes

- 306e64b: Site: the /demos live demo shows the end of a real Kazi run, and says it takes a few minutes.

## 0.34.7

### Patch Changes

- 35997b8: Site: /demos opens on the live demo. One click starts Kazi in the browser, free and with no sign-up, giving Big Buck Bunny a happy ending on cuttingfloor; an example of the result loops beside it. The creators' before-and-after demos follow.

## 0.34.6

### Patch Changes

- 1df3ac2: Site: "Try it live in Kazi, free" opens Kazi's share link for each page, a guest chat that edits a sample clip on cuttingfloor while you watch. No more copying a message to paste.

## 0.34.5

### Patch Changes

- 2304787: Site: a "Try it live in Kazi, free" link on the homepage, Compare, every demo page (the demo's own edit), Welcome and Account. Each link carries `ref=cuttingfloor`, the page it came from and the first message, and copies that message on click.

## 0.34.4

### Patch Changes

- a61b6e6: Each demo page opens on the result: the finished video, playing and bigger, with the raw clip beside it labelled Before, on the first screen on phones and laptops. The step-by-step before, edit and after still follow.

## 0.34.3

### Patch Changes

- b5cf8a8: Views name their sandbox origin for ChatGPT, plan refusals point to the plans page, and the server can serve OpenAI's domain verification token.

## 0.34.2

### Patch Changes

- 44ba276: Refusals for an ended trial, used-up minutes or full storage now state the account's plan, its renewal date and where the account page is, without suggesting an upgrade.

## 0.34.1

### Patch Changes

- a4d23e0: Paying accounts are always let in: a yearly plan's render minutes renew every month instead of once a year, and a subscription counts even when the account's email shows unverified.

## 0.34.0

### Minor Changes

- a1cd633: Skills credit their author: `skills.get` returns `author` and `author_url`, and every skill page on the site shows them. make-motion-graphics is by Sanji Nai-Chien, linked to his video, and now asks the user before it is used.

## 0.33.0

### Minor Changes

- b15980d: New skill, make-motion-graphics: how to make a motion graphics video like a professional, from brief and storyboard through per-scene animation, assembly, music and cutdowns. The storyboard skill now writes on screen, motion, camera and length for every beat, gives each beat a story job, and works from a brief when there is no voice.

## 0.32.1

### Patch Changes

- e82804e: Editor: the picture always shows whole in a host panel (a tall video no longer shows only its top), and the bar under the picture drags it taller or shorter again, also in a fixed-height panel, where the editor below scrolls with the header pinned.

## 0.32.0

### Minor Changes

- 8d65f24: The editor view always shows the whole picture: in a frame the chat app sizes or caps, the timeline stays short and scrolls instead of pushing the picture out of view. "Hide editor" (or E) folds the timeline and inspector away and leaves the picture, its play controls and a seek bar; "Show editor" brings them back.

## 0.31.0

### Minor Changes

- 7f2f9e9: The editor view gets a divider under the picture: drag it to give the picture or the timeline more room (double-click puts it back). "Hide editor" (or E) folds the timeline and inspector away and leaves the picture, its play controls and a seek bar.
- 757da88: media.list results show the library: everything on the floor in a cuttingfloor-branded list (kind, length, size, where it came from, when it goes), with filters, a name search and storage used. Pick one to preview it (video and audio play, images and fonts show); Use in chat hands the pick to the agent, and files sent but not imported yet can be passed on for import.

## 0.30.0

### Minor Changes

- 5d97feb: export.video now opens an editor in chat apps that show MCP Apps views, in place of the plain player:

  - The export plays over the timeline it was rendered from: every track and clip, transitions, volume lines and fades, and the mix measured from the file's own sound.
  - Scrub on the ruler or the tracks (hold Shift to snap to cuts), step by frame or by second, jump between cuts, loop a stretch, zoom, and read every clip's details, everything playing under the playhead, and the caption words.
  - The timeline is there before the export finishes, and a strip names the edit that made this version and outlines what it changed.
  - Where the chat app allows it, your agent knows where you stopped and which clip you selected, though nothing is sent while you scrub. Send to agent writes a note into the chat with that moment attached.
  - Signed export links can now be read from other sites (CORS), so the view can measure the sound.

  media.get keeps the player.

## 0.29.3

### Patch Changes

- a20c0b8: Fixes for fills and in-between frames:

  - A cancelled or failed fill or in-between job no longer stays attached to its clip: the next render starts a new one.
  - An export waiting for a fill or in-between job now gives up its job slot until that work is done, so it no longer holds up other jobs.
  - job.get wait_seconds now answers when a job finishes, fails or is cancelled (or when the wait runs out), not at each step of progress.
  - render.frames no longer shows an earlier frame in place of the last frames of a clip whose in-between copy ends with the media.
  - A fill on a clip cut from the middle of a file whose frame rate is odd or varies now covers the clip's first frames.
  - media.analyze on a stretch of a timeline only waits for copies of the clips in that stretch, as render.frames does.
  - A fill's level follows the picture around it in each frame, which makes it blend in better during a flash.

## 0.29.2

### Patch Changes

- 95e428f: In-between frames (clip.set_speed interpolate) are now a job of their own, like fills. They show in job.list with progress per frame, an export waits for them without being stopped as stalled, and render.frames answers media_not_ready naming the job instead of timing out. A render only waits on copies for clips at the frames it shows. A fill or an in-between copy is now made once per clip, whatever size it is shown at. A not-ready answer gives the job's place in the queue or its measured time left, not a guess. A fill also reuses the real picture from earlier frames where the area showed, and the description says what follows: something that never moves against its background leaves a smudge. A slowed clip no longer shows its first frame twice. A stalled export now says that copies it had finished are kept for the next try.

## 0.29.1

### Patch Changes

- b5e4f3f: Fill fixes. A fill is now a job of its own, shown in job.list with its progress per frame; an export waits for it without being ended as stalled, and a render that needs it names the job. render.frames no longer waits on fills of clips that are not at its frames. A filled item no longer shows through as a ghost: a fill paints over the whole selection, its soft edge included, and grows a little past it. A mask takes several shapes (add), so two regions are shown, hidden or filled in one pass. Refusals of a fill on a nested clip say why.

## 0.29.0

### Minor Changes

- ded0ed9: Captions and titles: style `max_lines` shows long text a screenful at a time, each from its first word, with its lines broken by the font's own widths and balanced; `spans` style part of a text (a word in another colour, bold, italic, underlined or sized) on `title.add`, `caption.add` segments and `text.set`. `clip.set_animation` loops take `from_frame` and `to_frame`, so a shake can run for part of a clip. The `compressor` effect takes `attack_ms` and `release_ms` (FFmpeg's 20 ms and 250 ms by default, as before). `media.import {source: {still: {media_id | timeline_id, frame}}}` makes one frame of a video or an edit into a full-size PNG still. `job.get {job_ids}` sums each result up (`result_summary`) unless asked for `result: "full"`; one `job_id` still answers whole. Video `denoise` now visibly takes grain out, frame by frame (FFmpeg fftdnoiz, so a preview matches the export): `strength` is the noise level in 8-bit levels, 0 to 50, default 4 (it was hqdn3d, 0 to 10, default 3, which barely changed a frame). Transcript words say that a "-" word is whisper marking a new speaker.

### Patch Changes

- 5875c5f: clip.set_speed interpolate (blend or motion) now plays the right moment through the whole clip: the slowed copy used to stop a fraction of the way through its source, so later frames showed the wrong footage, white or black. Copies made before are made again.

## 0.28.0

### Minor Changes

- 1316e4e: Jobs no longer hold the server when they stall, and agents can wait for them and find them. A running job whose progress stops for its stall limit (`CUTTINGFLOOR_STALL_SECONDS`, default 300, longer for long media) ends with a `stalled` error and frees its slot; `job.cancel` stops a job within seconds, killing its engine's whole process group. Work queues by the resource it holds: `create.stabilized` no longer waits in the heavy-model slot, and lip sync, seek and look wait in a lane of their own. One extra slot (`CUTTINGFLOOR_SHORT_JOBS`) is kept for short jobs (up to `CUTTINGFLOOR_SHORT_JOB_SECONDS` of media), so an 8 s transcript doesn't wait behind long ones. `job.get` takes `wait_seconds` (up to 50) and answers as soon as a job moves, gives `seconds_left` and `starts_in_seconds` when progress allows, and `result: summary` cuts long lists. Every job names what it is `for` (media, timeline, kind, preset). `job.list` filters by `tool` and `media_id`, and now leaves results out by default (`result: summary` or `full` to include them). `media.get` names the job importing or making the media, and `media_not_ready` hints say to wait for it with `wait_seconds`. Transcripts report progress as whisper runs.
- 8a4a3f5: New measured facts, no verdicts. media.analyze speakers says who speaks when (sherpa-onnx: pyannote segmentation 3.0 and 3D-Speaker ERes2Net, on the CPU), and each transcript word then carries its speaker. voice gives pitch, level and pace over a stretch, with a summary to hand judge.ask. colour gives per-channel means and percentiles, luma, a white point estimate and clipping for whole frames and named regions; picture gives every frame's signalstats, ydif (change from the frame before) included. beats now carry each beat's onset strength, and transcript takes from_seconds and until_seconds. The picture kinds (faces, track, look, scenes, colour, picture) take a timeline_id and read the edit as it renders; judge.ask takes {timeline_id, at_seconds} pictures. Boxes you give can be in pixels (units: "pixels"). clip.set_transform, set_mask and set_animation (and edit.batch) return placements: where each clip now shows in sequence pixels and which source pixels show there. media.get gives the import fingerprint; export.video gives the render's SHA-256 and the same fingerprint.
- ae538ed: Picture over time and sound: clip.set_speed interpolate (blend or motion in-between frames) and a warning when a clip repeats frames; create.upscaled (Real-ESRGAN super-resolution); lens_correction, directional_blur, channels and dereverb effects; each channel's levels in the loudness facts.
- ca6987b: clip.replace now swaps the clip's linked clips too (its sound, or its picture) onto the new media, keeping their offset, so a replaced shot's sound no longer stays on the old file. Default change: pass `linked: false` to swap only the clip named. When the new media lacks that kind (no sound), the linked clip stays and a warning says so; `clip_ids` lists every clip swapped.
- 306cebd: Select, then act on the selection. create.cutout takes a region (a box and/or points at a moment) and follows that one item's exact outline through the video (EdgeTAM). clip.set_mask takes a matte (any media's alpha, such as that cut-out) as its selection, polygon points that take keyframes, and a mode: show, hide, or fill, which paints the selection over from its surroundings in every frame (LaMa).
- dc58b65: media.get gives `sound_seconds` (how long the sound runs), so a sound track that stops before the picture (under `duration_seconds`) shows as a fact. media.analyze silence counts the soundless end as silence and says where the sound stops (`sound_ends`); before, it reported no silence at all where the track simply ended.

### Patch Changes

- 9357cb4: clip.add of sound alone (music, a voiceover, audio-only media) now previews as the waveform of the added span with its measured loudness, as audio edits do, instead of a black frame.
- b1baf1d: Tool descriptions say what the tools actually do: mask coordinates are fractions of the clip's fitted frame (a sequence-shaped box with the picture fitted inside), not of the picture itself; face boxes are top-left corner plus size; a keyframe's ease shapes the move from it to the next; chroma_key tolerance compares colour alone; fit cover crops equally on both sides around x, y; effects run in order; denoise is a picture effect; only some effect numbers take keyframes; clip.add {words} adds no padding; only inline previews carry loudness; captions wrap at max_width and each highlight mode is described; scenes threshold and transcript model cost have guidance; qa.check no longer promises an instant answer under load; nesting a timeline makes overlays follow a zoom. The server instructions now say edits take media while it is processing but media.analyze, media.seek, judge.ask and create.\* need it ready, and those refusals say the media's status instead of "still importing". media.get warns when it is asked to include an analysis that was never run.
- c94a7bc: render.frames of a media that is still importing says so and names its import job, instead of "has no picture".
- 75246e5: media.listen says what it can't hear: its model learned everyday sound events, so inside music it hears "music", not drums, instruments or single hits (on a drum bed "music" scores 1 and every drum query 0). The description and the result's new `note` say so and point to media.analyze beats and create.stems; the description also says a short sound can score higher listened to over a short range around it.
- 576683a: Frame renders no longer fail on a busy server with "melt rendered 0 of 1 frames" (or hang until the render times out). The cause was a race in MLT 7.30's avformat consumer, which started its encoder thread before marking itself running; the image now carries MLT's avformat module rebuilt from the same release with that fixed.
- b5970c5: A nested timeline now renders inside another exactly as it does alone. Its picture and its linked sound were played from one shared renderer, which dropped inner scale and crop and lost overlay tracks; each use now has its own.
- 340924a: media_not_ready errors name the job making the media (the media.import job, or the create.\* job that makes it) with its job_id, in the message, the hint and the detail, so the caller waits on the right job with job.get. Before, media made by create.motion was said to wait for "its media.import job".
- ecdd7e6: transition.add in overlap mode no longer names the clip's own linked sound as playing late: it stays in sync. The warning says instead that it keeps its length and runs past the shortened picture, so it can be trimmed to match.
- efb5a39: Inline previews and render.frames try melt once more when it ends without all its frames (it did on a loaded server, where render.frames of the same timeline then worked), and when frames still don't come the error says what melt logged.
- a0f454a: Refusals name what is valid instead of pointing at a catalogue many clients can't read: an unknown effect lists every video and audio effect, a wrong or out-of-range effect param lists that effect's params with ranges, units, defaults and which take keyframes, an unknown ease lists every ease, a preset override it doesn't take lists what each preset takes, and an unknown sound name lists every name. filter.add's name and keyframe eases are enums in the input schema. timeline.get shows every effect param as applied, defaults included.
- e5dbcdb: Results say when a default did something easy to miss. range.lift and range.extract name the track each removed clip was on and warn when the sound under a picture range went too; timeline.set_sequence warns how many clips no longer fill the frame; export.timeline with media reference warns that the file points at media this server keeps (unreachable from another machine, gone 7 days after last use) and suggests media: collect; create.motion over its pixel budget is refused with the largest size that fits at that length and rate, and the longest length at that size; media.seek says sampling can't prove a one-frame defect absent; media.correlate adds `placement`, the offset as where to put b's clip in plain words.
- 9e6d8da: media.analyze scenes says what its threshold measures: hard cuts between ordinary shots score about 10 to 30 (threshold 30 found none of the cuts in a 50 s piece whose cuts scored 14 to 25), and the result's new `scene_scores` give each cut's score.
- 3300eb1: Media whose frame rates drift apart by a fraction of a percent (screen and game recorders), whose frame count doesn't fit its length, or whose rate isn't a standard one is now conformed to a constant rate on import (conform `vfr`), so its fps and frame numbers are true. Before, a 20.36 fps recording was called 20 fps without being retimed.
- 4819a29: .woff and .woff2 fonts import: they are unpacked on import to the .ttf or .otf they hold and used as that (kind font, with its family), so font_media_id sets text in them. Before, they failed as "not a readable media file".

## 0.27.6

### Patch Changes

- f2db653: create.motion and create.still no longer refuse a page because a URL or `fetch(` appears in its script text (a bundled library's warning strings, code that never runs). The early check now refuses only what the browser would load from the network: element attributes such as src, href, srcset and poster, CSS url() and @import, and a meta refresh, with the URL and where it is in the error. Scripts that reach for the network at run time are still blocked by the sandbox, WebSockets to loopback included.
- 9c13a4b: create.motion and create.still say what went wrong in a page: the result's `warnings` (kept with the media, so media.get and a repeated recipe show them too) list uncaught errors and syntax errors with where they happened, console errors, files that were blocked or not found, fonts that failed to load, and tags never closed or CSS showing as text. Each problem is listed once with how often it happened, up to 20. The page still renders.
- 3bf9c93: create.motion and create.still seed `crypto.getRandomValues` (and `crypto.randomUUID` where the page has it) from the same seed as `Math.random`, so a page that draws its randomness from crypto renders the same every time.

## 0.27.5

### Patch Changes

- b789535: The site speaks to agents: every page has a Markdown version at its address plus `.md` (and for `Accept: text/markdown`), llms.txt is rewritten for agents with llms-full.txt beside it, `/.well-known/ai-catalog.json` points to the MCP server card, and robots.txt names the AI crawlers it welcomes.
- 253c15b: Tool hints are now pinned by a test, so agents in Claude Cowork and ChatGPT keep running the read-only tools (looking at a timeline, frames, media, jobs, skills) without asking for approval. Cancelling a job, and exporting where an export may replace a file in your exports folder, are now marked as destructive, so clients can ask before them.

## 0.27.4

### Patch Changes

- 753769a: Licensed under AGPL-3.0.

## 0.27.3

### Patch Changes

- 540ec43: New /alternatives page for people coming from CapCut, Descript, VEED and other editing software: you bring the taste, your agent does the editing.

## 0.27.2

### Patch Changes

- 456b7f9: The site records which links and buttons people click, and sign-ups and sign-ins, in Web Analytics; a daily check fails if the analytics script stops loading.

## 0.27.1

### Patch Changes

- b558eda: The Server Card lists 2026-07-28 among the protocol versions /mcp supports, matching `server/discover`.

## 0.27.0

### Minor Changes

- a86d897: Clients can discover cuttingfloor before signing in: a public Server Card at `/mcp/server-card` (listed in `/.well-known/ai-catalog.json`), and `initialize`, `server/discover`, `tools/list` and the resource and prompt lists answer without a token, the same for every account. Tool calls and reads still need sign-in and get the usual OAuth challenge.

## 0.26.0

### Minor Changes

- e62fca3: Accounts used through a client named in `CUTTINGFLOOR_LIFETIME_CLIENTS` (Kazi's two OAuth clients) get lifetime on their first call. It is tagged in WorkOS with its reason and date (`plan_reason: "via Kazi"`, `plan_since`), so exactly those accounts can be found and undone later. Accounts that already have a plan given or bought are left as they are, and usage keeps being metered.
- ac0a95a: Save your sync. labs key once on the account page, and create.lipsync uses it from any client: no header needed. The key is stored only as ciphertext in your account, never shown again (just its last four characters), and can be removed there. A key sent in `X-Cuttingfloor-Key-Sync` still comes first. Without either, create.lipsync's error links to the page (`detail.keys_url`).

## 0.25.0

### Minor Changes

- 18dbd25: Pictures that can be see-through (alpha or a palette) show over a light checkerboard wherever they are looked at: render.frames of a media, its frames resource, the stills judge.ask, media.analyze look and media.seek read, the watch page and the player. Transparency shows as checks; a background baked into the file shows as itself.
- 9164b79: **`create.stabilized`: steady shaky video.** A new long-running tool makes a steadied copy of video media with vid.stab (one pass measures the camera shake, a second moves each frame against a smoothed path), as new ProRes media with the sound, ready for `clip.replace`. Options: `shakiness`, `smoothing`, `tripod`, and `edges` (zoom, adaptive zoom, black or kept edges).
- ead6ce7: **Rippling edits keep other tracks in sync on request.** `clip.trim` and `clip.remove` with ripple, `clip.move`, `clip.add` with `mode: "insert"`, `clip.set_speed` and `clip.freeze` moved later clips on the clip's own tracks only, leaving titles, overlays and sound on other tracks early or late with no word. Their results now warn which clips on other tracks no longer line up, and `other_tracks: "sync"` gives the other unlocked tracks the same change: time taken out comes out of them too (like `range.extract`), time added opens the same gap. `range.extract` on named tracks warns about the rest.
- 46e26d7: **Breaking:** `code.run` and the script SDK (`import { cf } from 'cuttingfloor'`, the Python module and the `cf` command) are gone. cuttingfloor is a plain MCP server: every tool declares its full output schema, and how to call them, one at a time or from the assistant's own code, is the client's choice. Running MCP servers from code is a client's job. `create.motion` and `create.still` work as before in the same sandbox. The image no longer carries Python, numpy, Pillow or OpenCV for scripts.
- c709b0e: A render imported as media (`media.import {source: {job_id}}`) says where each stretch of it comes from: `origin.sources` lists, per track and span of the file, the media and source range (and speed change) it plays, read from the timeline when it was exported, so it outlives the 24 h timeline.
- c9e9c6f: `media.import {source: {upload: {name, bytes}}}` hands back the new media with a signed `upload.url`: PUT the file there (resumable, like `media.upload`) and it imports as soon as the last byte arrives, so a file made elsewhere reaches the server in one call and a PUT, with no base64 in a message. The PUT's answer carries the `media_id` and `job_id`. Size limits and storage caps apply as for any upload.
- 94ad9a3: `job.get` reads many jobs in one call: `{job_ids: [...]}` (up to 100) answers `{jobs, not_found}`, so an assistant following several imports or renders checks them all at once. `{job_id}` still answers that one job, as before.
- cdb2a05: `create.lipsync`: make someone on camera say new words. Give the video, the new speech and the span to change; sync. labs redraws the mouth on your own key (`SYNC_API_KEY` locally, the `X-Cuttingfloor-Key-Sync` header hosted). Only the span is sent, the result imports as new media, and the provider's limits come back as facts in errors. Hosted servers now read provider keys from `X-Cuttingfloor-Key-<Provider>` request headers, never storing them.
- d7a9912: `media.delete` removes a media for good (its file, proxy, mezzanine and analyses), giving its room back to the storage cap. Timelines that used it keep their ids but no longer render, failing with `media_offline` that names it, as for expired media; cached previews of them are refused too.
- c16b875: Media is kept under the extension its format takes, read from the file (a PNG sent as .svg, or downloaded with no extension, is kept and downloaded as .png). Every media result gives `extension` and `mime_type`, and `media.get` gives `probe`: everything FFprobe read, the format and every stream as it gives them.
- 64f01a1: `media.get` reads long analyses in pieces: with `include`, `from_seconds` and `to_seconds` keep what overlaps that stretch of the media (transcript words, beats, face and look frames), `offset` and `limit` page through it, and `pages` says where each piece sits in the whole list (for transcript words, the index `clip.add source {words}` takes) and where the next page starts. A `media.analyze` result too long to return now says how to page it.
- c063b1b: A media lookup that finds nothing says why: deleted with media.delete (and when), expired 7 days after last use (and when), held by another account, or not an id this server has had. `detail.reason` carries it.
- d7a9912: `media.get` and `media.list` say where each media came from (`origin`): the URL (without its query), path or upload (sent through media.upload, the account page or a data: URI) it was imported from, the export of which timeline and preset, or the create.\* tool, its job and the media it was made from. `media.get` also gives `created_at`.
- e6164f4: Keys for scripts: the account page makes keys (`cf_…`) that a script sends as `Authorization: Bearer` to `/mcp`, with no browser sign-in. A key acts as its account, with the same trial and plan checks, works for a year or until revoked on the same page, and is shown once; the server keeps only its SHA-256.
- 071b0e8: media.listen and media.analyze sounds also read an edit: give timeline_id and they listen to its mix as it plays, so a laugh, a clap or a door comes back where it sits on the timeline (timeline seconds, and timeline frames for render.frames). Both take from_seconds and until_seconds on media and timelines; a sounds run over the whole media is still kept with it.
- c1d762b: Sounds, heard on the CPU with no provider. `media.analyze {kind: "sounds"}` says when each of 447 named sounds (laughter, applause, cough, sneeze, music, speech, door…) can be heard, every 40 ms, at the cut-off the assistant gives; the names are in `video://catalog/sounds`. `media.listen` finds sounds described in plain words ("people laughing", "a door slams") and returns the stretches where each is heard, with every score. `create.stems` separates the sound of any media into vocals, drums, bass, other and no_vocals, each new audio media. Models: PretrainedSED frame_mn10, FlexSED with the CLAP text encoder, and Demucs v4, all MIT or Apache-2.0, exported to ONNX in the image.
- 9e38df7: Speech and sound facts. `media.analyze` gains `speech` (Silero VAD: speech probability every 32 ms, spans at your `min_probability`) and `loudness` (integrated LUFS, true peak, loudness range, RMS, noise floor), over a range. `speech`, `loudness` and `silence` also measure a timeline's mix (`timeline_id` plus a range, in timeline seconds). English transcript words are now aligned to the sound with wav2vec2 forced alignment (edges within about 0.05 s, with `timing_confidence` per word), so `clip.add {source: {words}}`, captions and voiceover words land on the speech. New `media.correlate` gives the sync offset of one recording against another, with its strength. `qa.check {speech}` lists every cut with the speech either side, the silence each side, and the transcript word each clip edge cuts through. A source or range with no sound fails with the new `no_audio` error naming it.
- b0df171: **`voice_denoise`: clean background noise out of speech.** A new audio effect runs RNNoise (FFmpeg `arnndn`) over an audio clip's source: fans, hum, traffic, keyboards and room noise go, the voice stays (`keep: "voice"` keeps laughs and breaths, `"speech"` words only; `mix` blends the original back). It goes on audio clips, not tracks or the timeline: the first render that plays the clip cleans its whole source once and reuses that after. The models ship in the image, pinned by SHA-256.

### Patch Changes

- e243ff4: Watch-page and download links from a finished job work again when the job is read later: `job.get`, `job.list`, `tasks/get` and the job resource sign them afresh instead of handing back the links the job was made with, which stopped working a day after it finished while its file lived on. An expired link now says so and where to get a fresh one.
- 4582985: The server instructions and the timeline, media and export descriptions say plainly what the server keeps (timelines 24 h, media and exports 7 days after last use) and that the client keeps the rest: save the timeline.get document and timeline.load it, save files from their download url and media.import them again.
- e6dfd71: The cut-pauses-ums-and-restarts skill uses tools only: speech bursts from `media.analyze {kind: "silence"}`, words read in pieces with `media.get`, filler marked with `judge.ask`, and every take followed with one `job.get {job_ids}`.
- 26cfeab: `media.analyze track` and `clip.set_transform` now say how track boxes become transform keyframes, so an overlay can follow a subject without tracking of your own.

## 0.24.0

### Minor Changes

- f63533a: `job.get` answers at once with where a job stands; its `wait_seconds` hold is gone, and the hints no longer tell the assistant to wait 50 seconds. When to check again is the assistant's call. Clients that still send `wait_seconds` are unaffected: it is ignored.

## 0.23.0

### Minor Changes

- 1576abe: Drop files on the account page: people whose agent can't reach a file on their computer drop it at cuttingfloor.ai/account, and it goes straight to the server, resuming after a dropped connection. The new `media.list` tool shows the agent what the user has (imported media, files sent but not imported yet, and the storage used), so it finds a dropped file by name and imports it. Each plan now caps storage held at once (Trial 5 GB, Creator 50 GB, Pro 200 GB, Enterprise 1 TB): uploads, URL imports and render imports past the cap are refused with what to do, and the account page shows storage beside render minutes.

## 0.22.1

### Patch Changes

- c326e4d: **A proper in-chat player.** The player that shows `export.video` and `media.get` results in MCP Apps clients is rebuilt. It has its own controls: a scrubber that previews the frame under the pointer, 5-second skips, frame-by-frame stepping, a switch to timecode, speed, loop, volume, picture in picture, full screen and the usual keyboard keys. While an export runs, the whole frame shows a progress ring with the percentage and elapsed time instead of a line of text. A soft glow from the video fills the bars beside portrait video. Under the picture are the file's size, length, frame rate and when its link expires, with Copy link, Open and Download. The card paints its own background, so its text reads in light and dark chats.

## 0.22.0

### Minor Changes

- 55e3b5c: **Overlap transitions keep other tracks in sync on request.** An overlap transition moves later clips on its own track earlier. `transition.add` now warns which clips on other tracks are left playing late, and `other_tracks: "extract"` takes the same span out of the other tracks (like `range.extract`) so titles, overlays and sound stay in sync with the picture.
- 8b30d24: **Share and show exports.** `export.video` and `media.get` now return a `page_url`: a page that plays the file in any browser with no sign-in, to give a person to watch or share. It lasts as long as the signed download (24 hours by default). In clients that support MCP Apps, `export.video` and `media.get` results also play in the chat: the player follows a running export and plays it when it's done.

### Patch Changes

- 9b46980: Clearer tool descriptions: `media.import` says a URL only has to work until the import starts (a short-lived signed link is enough) and that edits needn't wait for imports to finish; `code.run` says plainly why `create.motion` and `create.still` are called as `motion()` and `still()` inside a script.
- adb7dc1: **Text styles are never decided out of sight.** `video://catalog/text` publishes the exact default style for titles and captions, `title.add` and `caption.add` say what it is, and `timeline.get` shows each title's and caption's full style as it renders.

## 0.21.0

### Minor Changes

- 9bf7c5f: **media.seek: seek by natural language.** Say what you're looking for in plain words and get back where it shows, without watching the whole video. Each criterion is a statement about the picture, such as "the faces are too dark to make out their eyes", "the product dashboard fills the screen" or "the picture is black". Seek judges sampled frames with TypeSafe Jev and returns, for each criterion, the stretches where it holds, with the time, frame number and picture of the best frame in each. It also returns every frame's probability. It works on imported media and on an edit as it renders (`timeline_id`), so gaps, titles and effects are checked too. Uses: checking quality, finding where something starts, picking shots and thumbnails, spotting changes (`with_previous`) and finding room for overlays. Criteria take Jev's yes/no form, `{instructions, criteria: {true, false}}`, to say what counts. `media.analyze {kind: "look"}` remains for typed measurements on every frame.

## 0.20.2

### Patch Changes

- 985914c: A job cancelled from another server always stops: the running server's own heartbeat could write over the cancel and keep it running.

## 0.20.1

### Patch Changes

- 3a9d1cc: A job no longer misses a cancel, or ends "interrupted" while still running, after two writes to its record landed in the same millisecond.

## 0.20.0

### Minor Changes

- 63bf48b: Hosted plans are enforced as sold. Each plan's render minutes are counted per job, and at the limit new jobs wait for the renewal (editing and previews keep working; nothing is billed past the price). Jobs at once, the largest export and judgments a day follow the plan. Account checks fail closed, a failed payment keeps working for 7 days, and account email (welcome, trial ending, minutes at 80% and 100%, payment failed) comes from support@cuttingfloor.ai. Self-hosted servers are unchanged: no plan, no limits.

## 0.19.2

### Patch Changes

- 5e54fe8: `create.cutout` runs in its own slot, one at a time by default (`CUTTINGFLOOR_HEAVY_JOBS`), at a lower CPU priority. A voiceover, import or export no longer waits minutes behind cut-outs, and a queued cut-out says what it waits for.

## 0.19.1

### Patch Changes

- cf35307: Parallel `create.motion` renders on the hosted server no longer fail with `server_busy`. The sandbox's process limit counted gVisor's own host threads, so three browsers at 1080x1920 crossed it and the whole sandbox crashed, failing every job in it. The cap now sits inside the sandbox, where a runaway script fails only its own job. A job waiting its turn hears its place in line every 20 seconds, so a long wait behind other renders no longer drops it after five minutes.

## 0.19.0

### Minor Changes

- 77e50b9: The hosted server moves to `https://api.cuttingfloor.ai/mcp`. The old address redirects there, and the site shows the new one.

## 0.18.0

### Minor Changes

- 9f7ad00: More ways to get a file in. `media.import` takes a small file as a `data:` URI (up to 8 MB, refused if it doesn't match the `sha256` given), and a file the user attached in the chat as `file` (`{download_url, file_id, mime_type, file_name}`, declared in `openai/fileParams` so ChatGPT passes attachments). Dropbox and Google Drive share links import as they are. A `media.upload` link opened in a browser is a page to drop the file on; it sends in parts and resumes on its own.

## 0.17.1

### Patch Changes

- 40802fd: New demo: let AI pick your best take, then make the thumbnail. Jev watches four takes of a channel intro, keeps the best and picks the thumbnail frame.
- 9a67ff8: New demo: add a talking head to a slide explainer, then make it a Short (Tip 1 of the infinite agentic memory explainer). Watch pages read right for a demo that adds rather than cuts.

## 0.17.0

### Minor Changes

- c90739c: Fixes for what tripped up the agents that made the site demos.

  - **Download links everywhere.** `code.run` hands back text and data files from `out/` (VTT, SRT, JSON, TXT, CSV and more) as files instead of failing on them, and every output, media and timelines too, has a signed download `url`. If one file can't be kept, that file is marked failed with the reason; the script's output and the other files still come back. `media.get` gives a download link for the file, and `render.frames` one per image.
  - **JPEG frames.** `render.frames` takes `format: "jpeg"`, and a `quality` for WebP and JPEG.
  - **A busy server queues work instead of failing.** Renders wait their turn for one of `CUTTINGFLOOR_MAX_RENDERS` slots (half the CPUs by default), and a time limit counts from when the render starts, not while it waits. `create.motion`, `create.still` and `code.run` no longer take a job slot from exports while the sandbox works. Inside a script, `motion()` and `still()` started together render one at a time. Two scripts running at once no longer lose each other's `out/` files.
  - **Errors you can retry.** Out of memory, a sandbox that is restarting or stopped mid-render now come back as `server_busy` with "call again in about a minute"; the docker hint shows only on a local server.
  - **Queued jobs say why.** `job.get` says where a waiting job stands and what it waits for ("queued: 2 ahead, waiting for a free job slot (running now: export.video, qa.check)", a render slot, or the sandbox). `code.run` says which call it is waiting on, and time spent in queues no longer counts against its `timeout_seconds`.
  - **Edits.** `transition.add {kind: "crossfade"}` on a video clip crossfades its sound and leaves the picture as a hard cut, and `changed` lists each transition (with track and kind), timeline effects and `audio.set_master`. `clip.set_transform {fit: "none"}` shows a graphic at its own pixel size. Fonts that aren't installed are refused with real ones to pick from. A title or caption that covers text already on its track says so. Freezing a clip's last frame holds it after the clip. Captions made per clip meet at the cut with no gap. Speed ramps say what `at` measures, and `timeline.get` gives each point its source frame.
  - **Clearer descriptions.** How exact transcript word times are and how to cut on speech instead, what `skills.search` scores mean, and that `code.run` keeps the last 16 KB of output. The cut-pauses skill's crossfade step is fixed.

## 0.16.0

### Minor Changes

- cf7ab12: **skills.search and skills.get:** step-by-step instructions for common jobs, found and read through cuttingfloor itself. `skills.search {query}` takes the user's words ("remove the ums from my video") and returns the skills that fit, best first, scored on each skill's name and description by keywords (BM25) and by meaning with a small model that runs on the CPU in the image, with no provider key. Without the model, search is keywords only. `skills.get {slug}` returns the whole skill as Markdown, ready to follow. The skills are `skills/*.md` in the repo, checked against one-mcp's playbook format.
- 9b5bb71: **Granular tools with full contracts.** Every tool declares its output schema, and the code.run SDK types every result. Tools no longer make choices for the agent:

  - `audio.set_loudness` and `audio.duck` are gone: set the mix with `audio.set_master` and `audio.set_gain` keyframes, and read loudness from audio previews or `qa.check`.
  - `qa.check` returns measurements (gaps, frame counts, loudness, true peak, and black or silent stretches with the settings you give), not pass or fail.
  - `caption.add {in_clip}` places captions timed in a clip's source seconds, through speed changes; `from_transcript` is gone, so you group the words.
  - `media.analyze` gains `silence` and `scenes`, with required settings; import no longer detects them.
  - `faces` returns face boxes only.
  - Tasks clients get tasks from long-running tools again.

## 0.15.0

### Minor Changes

- 47a372d: **judge.ask:** ask TypeSafe Jev your questions (yes/no, choice, score, box) about any state you name, and get typed answers back in about a second. An entry is text, JSON, an imported image `{media_id}` or a video frame `{media_id, at_seconds}`, mixed freely; questions refer to entries by name in backticks. Up to 32 questions, 8 pictures and 200k characters of text a call; a call too large for Jev fails with `limit_exceeded` and says to split it. Works in code.run as `cf.judge.ask(...)`, e.g. to mark filler words sentence by sentence.

  **look takes state:** `media.analyze {kind: 'look', state}` shows your text or JSON entries beside `frame` on every sampled frame, so questions can refer to a script line or a definition.

  **One daily budget (hosted):** look and judge.ask share `CUTTINGFLOOR_JUDGMENTS_PER_DAY` (default 5000; `CUTTINGFLOOR_LOOK_FRAMES_PER_DAY` still sets it). A look frame counts one; a judge.ask call counts one, plus one for each picture past the first.

## 0.14.0

### Minor Changes

- d25eb67: Uploads: `media.upload {name, bytes?}` gives a signed URL to PUT one of the user's files to, so a hosted server can take files it can't read from a path. Uploads resume (HEAD for `Upload-Offset`, then `Content-Range` from there), take browsers (CORS), are capped at `CUTTINGFLOOR_MAX_DOWNLOAD_BYTES` and kept a day; `media.import {source: {upload_id}}` moves the file into the media.
- 0bd36b3: Site: the home page session is drawn in the page from data instead of a video, and walkthroughs arrive: a template at /walkthroughs/[slug] fed by one data module, a hub at /walkthroughs, and the first walkthrough, fix-jagged-cuts.

## 0.13.0

### Minor Changes

- 011b544: `create.motion` renders frames in several browsers at once, about one per two CPUs (`CUTTINGFLOOR_MOTION_WORKERS` to set it). Every browser steps through every frame, so output is frame-identical to a single browser; a 5-second graphic renders 1.6–2× faster on six CPUs. The sandbox now gets 4 CPUs locally and 6 CPUs and 6 GB on the hosted server.

## 0.12.0

### Minor Changes

- 96921a6: Agents no longer have to guess. The server instructions now offer two ways to work: make new media with `create.*`, where a reference the user shows you is rebuilt in HTML rather than imported, or `media.import` the user's own files. `timeline.create` returns its tracks, so the first `clip.add` knows its `track_id`. `job.get {wait_seconds}` holds the call until a job finishes, instead of repeated polling. Output schemas no longer forbid extra fields, so a field added in a later release doesn't fail results in clients still holding the old schema. Media at exactly 24, 30 or 60 fps is no longer read as 23.976, 29.97 or 59.94.

  Titles and captions placed after the first frame of a timeline now render (libass was timed from the clip, but reads timeline time). Edit results say where each added or moved clip now sits (`track_id`, `start`, `end`). A transition left short of source by a speed change, trim or slip is shortened to fit instead of removed. A title with a reveal previews once it's fully shown. Cached preview frames are cleared on start, so a new build never serves an old render.

  `media.import {source: {job_id}}` imports a completed `export.video` render as media, so a finished edit can be re-cut, baked, or placed in a sequence of another shape. Nesting a timeline of a different shape is refused with that route as the hint (it rendered wrongly); same-shape nesting is unchanged. Each nesting level decodes media with its own producers, which fixes multi-frame previews when the same media is fitted differently inside and outside a nested timeline. `job.get` shows a job whose tool failed as `failed`, not `completed`.

  Job status keeps up: a progress update that arrives within a second of the last is held and shown, not dropped, so a job no longer sits on "fetching inputs" or "downloading the model" after it has moved on, and jobs waiting on the same model download see its progress. Exports report progress while they render. A `media.analyze` result too long to return (a long talk's transcript) comes back as its summary and a note on reading it in `code.run`; short results are unchanged. `code.run` marks output it cut ("[N earlier characters of stdout cut…]"), its description lists the `out` option of `motion()` and `still()`, and its result warns when a rendered page kept the placeholder name.

  A model that takes video in can now watch a cut. The new `review_h264` preset renders a small MP4 with sound at the sequence rate. Every `export.video` result links its file twice, as `video://jobs/{job_id}/output` and as the signed https URL, with MCP `annotations.audience` set to `assistant` for a review and `user` for any other render, so a host knows which to show its model. Results also give `fps` and `duration_seconds`. `job.get` now carries a finished job's links and media, as `tasks/result` does. Models without video keep using `render.frames`.

  Hosted mode refuses to start without `CUTTINGFLOOR_PUBLIC_URL`, instead of handing out download links to the server's own loopback address.

- cf078f4: Hosted servers take OAuth: set `CUTTINGFLOOR_OAUTH_ISSUER` and MCP clients sign in through that authorization server (Protected Resource Metadata, audience-bound JWT access tokens). API keys keep working alongside.
- 6603aa0: Hosted plans: a signed-in account works for a 3-day trial, then with a subscription (or a comped admin or lifetime account). Past that, tools return `subscription_required` with where to subscribe. API keys, for maintenance, are never gated.
- 754899c: Safe for many accounts on several servers that share one data root.
  - **Analyses:** each analysis is its own file beside the media. Two servers analysing the same media at once both keep their results. Records that held analyses inline move them out on first read.
  - **Jobs:** each job carries its server's name (`CUTTINGFLOOR_NODE`; hosted defaults to the hostname) and a heartbeat every 30 s.
    - A server restarting ends only its own jobs as `interrupted`.
    - Any server ends a job whose heartbeat has stopped for 2 minutes.
    - A cancel made through one server stops a job running on another.
  - **Hosted look cap:** hosted servers limit look frames per account per day (`CUTTINGFLOOR_LOOK_FRAMES_PER_DAY`, default 5000). A call that would pass the limit fails at once with `quota_exceeded`, naming what's used, what's left and when the limit resets.
  - **Deploy:** `deploy/hetzner` runs one hosted server on Hetzner Cloud with TLS and the sandbox under gVisor.
- 3fae5e9: `media.analyze {kind: "look"}` answers your own questions about what is on screen. TypeSafe's Jev, a fast judgment model (images are in preview), answers every question on frames sampled `every_seconds` or `at_seconds` (optionally between `from_seconds` and `until_seconds`), about 0.15 s a frame. Questions use Jev's own types: noul (yes/no probability), choice (one of named options), score (a degree on ordered levels) and box (where one thing is, as `{x, y, w, h}` fractions like faces and track). `with_previous` also shows the frame sampled before, as `previous`, for questions about what changed. The tool description teaches how to write questions Jev answers well. The result gives each question's spans; every frame's answers stay with the media (`media.get include ['look']`, the last 10 runs). Up to 600 frames and 32 questions a call.

  It needs `TYPESAFE_API_KEY` in the `.env` next to `compose.yaml`; without one, a look fails at once with `credential_required`, before any job starts. The key never appears in a result, error or stored file. Hosted servers use their own TypeSafe key for every account, with requests from all jobs sharing one limit per server.

## 0.11.0

### Minor Changes

- edf2072: `code.run` runs a Node, Python or bash script in the sandbox, sharing the workspace with the tools: inside it every tool is `cf.domain.verb(args)` (the new SDK, generated from the tool registry; Python `from cuttingfloor import cf`; bash `cf domain.verb '{json}'`), inputs arrive in `in/`, `importFile(path)` brings a made file in as media at once, and files left in `out/` come back as media or (`*.timeline.json`) timelines. Scripts run in their own user, PID and network namespaces with no network; their tool calls travel back over the job's own stream and run as the caller, so the sandbox still can't reach the server. `create.motion` now renders any animated page frame-exactly on a virtual clock (CSS animations and transitions, Web Animations, SVG, `requestAnimationFrame`, timers, `window.__seek`), with anime.js, three.js, Lottie and D3 bundled under `lib/`; HyperFrames and GSAP are gone. The image adds Python (numpy, Pillow, OpenCV) for scripts, and the sandbox's memory limit rises to 4 GB.
- 94ee94b: `create.cutout` cuts out any subject, not just people: `subject: "any"` uses BiRefNet lite (MIT, on ONNX Runtime) for products, animals and objects, and is the default for pictures; `subject: "people"` keeps MODNet, fast enough for video and the default there.
- a62d003: Export: `export.video` adds the `social_9x16_h264`, `web_1080p_av1`, `gif`, `audio_wav_48k` and `audio_mp3` presets and `overrides` for size, frame rate, bitrate and quality (`video://catalog/presets`). `export.timeline` writes the edit as FCPXML, OTIO or a CMX 3600 EDL, or the captions as SRT or VTT, listing what each format can't carry; `media: "collect"` zips the media alongside. `render.frames {size: "full"}` renders up to four frames at full size from the original media.

### Patch Changes

- b7cbff8: Previews of real footage, and exports of media bigger than the sequence (4K in a 1080p timeline), no longer come out garbled: full-frame clips are kept off a shortcut in MLT's qtblend that returned the picture at its source size. Those renders also use far less memory.

## 0.10.0

### Minor Changes

- 16c8988: `create.voiceover` speaks English text in one of 28 natural voices (Kokoro via sherpa-onnx, on the CPU; the model downloads once) and times every word, so `caption.add {from_transcript}` captions it exactly. `create.cutout` removes the background behind people in a video or picture (MODNet), giving ProRes 4444 with alpha and the original sound, or a PNG.

## 0.9.0

### Minor Changes

- 82e1b1e: Create new media: `create.motion` renders animated HTML (HyperFrames with GSAP) to a video with alpha, `create.still` renders an HTML page to a PNG, and `create.matte` makes a solid or gradient picture. Each is a job that returns a `media_id`, and the same recipe returns the same media. HTML runs only in the new `motion` compose service: a sandbox with no route out, no data volume, no capabilities, a read-only filesystem and fixed limits, with Chromium's own sandbox on (seccomp profile in `tools/motion/seccomp.json`). The image now includes Chromium.

## 0.8.0

### Minor Changes

- 89716cb: Analysis: `media.analyze` finds what is in imported media, as data for edits. `transcript` gives every word with its time (whisper.cpp on the CPU, models tiny/base/small downloaded once and checksummed), `beats` gives tempo, beat and downbeat times, `faces` gives face boxes over time and a smoothed focus point for reframing, and `track` follows a region you give. Results stay with the media (`media.get` with `include`). Transcripts drive edits: `clip.add {source: {words: [i, j]}}` cuts a clip to a range of words, and `caption.add {from_transcript: {clip_id}}` captions a clip from its transcript, timed where its words play (speed changes included).

## 0.7.0

### Minor Changes

- 7ca8a2c: Effects: `filter.add`, `filter.set` and `filter.remove` put registry effects on a clip, every clip on a track, or the whole timeline, and `adjustment.add` adds a clip whose effects change everything below it while it runs. 21 video effects (brightness and contrast, saturation, exposure, temperature, hue, vibrance, curves, LUTs, grayscale, sepia, invert, blur, sharpen, vignette, grain, chromatic aberration, pixelate, glitch, denoise, chroma key) and 12 audio effects (EQ, compressor, noise reduction, de-esser, dialogue enhance, reverb, echo, pitch, high-pass, low-pass, telephone), with their params at `video://catalog/effects`; number params take keyframes. `.cube` LUTs import with `media.import`. `timeline.load` now keeps numbering ids after transitions and effects in the loaded timeline.

## 0.6.0

### Minor Changes

- 45b0065: Audio tools: `audio.set_gain` (dB, with keyframes for rides), `audio.set_pan`, `audio.fade`, `audio.duck` (lowers a music track wherever the other audio tracks have sound, as gain keyframes on its clips), `audio.set_master` (master gain and limiter) and `audio.set_loudness` (measures the mix and sets the master to a loudness target, -14 LUFS by default, with peaks under the true-peak ceiling). Audio edits preview as a waveform image with the measured loudness, also readable at `video://timeline/{id}/waveform/{start}_{end}.webp`.

## 0.5.0

### Minor Changes

- 6cd2dbe: Titles and captions: `title.add`, `caption.add` (from segments with word timings, or from SRT/VTT, including WebVTT word timestamps) and `text.set` to retext or restyle many at once. Text renders with libass over the picture: fonts, size, colour, outline, soft shadow, box, karaoke/fill/word/pop highlights driven by word timings, and typewriter and word reveals. Titles and captions are clips, so transforms, masks, animations and transitions apply. A curated set of free fonts ships in the image (`video://catalog/fonts`), and `.ttf`/`.otf` files import with `media.import` for use through `font_media_id`.

## 0.4.0

### Minor Changes

- f60a602: Transitions: `transition.add`, `transition.set` and `transition.remove` at the cut between two touching clips. 19 kinds (dissolve, dip to black or white, wipes, slides, pushes, zoom in and out, iris, spin), listed at `video://catalog/transitions`; linked audio gets an equal-power crossfade at the same cut. By default the clips overlap by the transition's length and later clips move earlier; `mode: "handles"` uses source past the cut and moves nothing. An edit that breaks a transition removes it and says so in `warnings`.

## 0.3.0

### Minor Changes

- 34a6579: Timing tools: `clip.set_speed` (constant rate, speed-ramp curves and reverse, with pitch kept unless `preserve_pitch: false`), `clip.freeze`, `clip.roll`, `clip.slip`, `clip.slide`, `clip.replace`, and `range.lift` / `range.extract` to cut a span out of every track at once. Nested timelines: `clip.add {nested_timeline_id}` puts a whole timeline in as one clip (a compound clip) that can be trimmed, moved, transformed and masked like any other, and is transparent where it is empty. Keyframes stay on their content through speed changes.

## 0.2.0

### Minor Changes

- 33dd088: Clip compositing for overlays and picture-in-picture: `clip.set_transform` (position, scale, rotation, opacity, crop, flip and fit, each number animatable with keyframes and 34 eases), `clip.set_mask` (rectangle with rounded corners, ellipse, linear, mirror, heart, star and polygon, with feather and invert), `clip.set_blend` (13 blend modes) and `clip.set_animation` (entrance, exit and loop presets). Accepted names are resources at `video://catalog/{name}`. Pictures with an alpha channel keep it through conform and previews. Timeline documents are now version 2; `timeline.load` still accepts version 1 JSON.

## 0.1.0

### Minor Changes

- 5a66d33: Phase 1 editor: media import with conform and proxies, immutable timelines with clip editing and `edit.batch`, image previews on every edit, `render.frames`, exact `qa.check`, H.264 and ProRes export with signed downloads, and long-running work as MCP Tasks or `job.*`.
